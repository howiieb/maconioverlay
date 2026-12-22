// Imports the two payloads iRacing's Data API publishes about tracks:
//   /data/track/get     names, layouts, lengths, corners, pit speeds
//   /data/track/assets  where each layout's SVG map layers live
// The files can come from anyone with API access. The maps themselves are then
// fetched from the asset host named in the second file.
import { UserError } from './errors.js';

const LAYERS = ['active', 'pitroad', 'start-finish', 'turns', 'inactive'];
const WORKERS = 4;

/** Only ever fetch from iRacing: these URLs come out of an uploaded file. */
export function layerUrl(base, file) {
  let url;
  try {
    url = new URL(file, base.endsWith('/') ? base : `${base}/`);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && (url.hostname === 'iracing.com' || url.hostname.endsWith('.iracing.com')) && !url.port ? url : null;
}

export function readTracks(get) {
  if (!Array.isArray(get) || !get.length || !get[0]?.track_id || !get[0]?.track_name) {
    throw new UserError("The track list doesn't look like the response from /data/track/get.");
  }
  const list = get.map((t) => ({
    iracingId: t.track_id,
    name: t.track_name,
    path: t.track_dirpath,
    config: t.config_name && t.config_name !== 'N/A' ? t.config_name : '',
    location: t.location,
    category: t.category ?? (t.is_dirt ? 'dirt_' : '') + (t.is_oval ? 'oval' : 'road'),
    lengthMi: t.track_config_length,
    banking: t.banking,
    turns: t.corners_per_lap,
    pitSpeed: t.pit_road_speed_limit,
  }));
  // A rescanned track can be listed twice under one name. IDs only go up, so
  // the highest is the current one.
  const newest = new Map();
  for (const t of list) {
    const key = `${t.name}|${t.config}`.toLowerCase();
    if (!(newest.get(key)?.iracingId > t.iracingId)) newest.set(key, t);
  }
  return [...newest.values()];
}

export function createIracingImport(library, { fetch = globalThis.fetch } = {}) {
  let job = null;

  async function fetchMap(asset) {
    const files = {};
    for (const layer of LAYERS) {
      const name = asset.track_map_layers?.[layer];
      if (!name) continue;
      const url = layerUrl(asset.track_map, name);
      if (!url) throw new Error('map address is not on iracing.com');
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (!res.ok) {
        // Some layouts have no pit road or no turn labels; only the track itself is essential.
        if (layer !== 'active') continue;
        throw new Error(`iRacing answered ${res.status}`);
      }
      files[layer] = await res.text();
    }
    if (!files.active) throw new Error('no map published');
    return files;
  }

  async function run(queue) {
    const next = async () => {
      for (let item; (item = queue.shift()); ) {
        try {
          library.storeLayers(item.id, await fetchMap(item.asset));
          job.saved++;
        } catch (e) {
          job.failed.push({ label: item.name, reason: e.cause?.code ? `couldn't reach iRacing (${e.cause.code})` : e.message });
        }
        library.settleTurns([{ id: item.id, track: item.track }]);
        job.done++;
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, next));
    job.running = false;
  }

  return {
    status: () => job,
    start({ tracks, assets, replaceMaps }) {
      if (job?.running) throw new UserError('An iRacing import is already running.', 409);
      const list = readTracks(tracks);
      if (assets != null && (typeof assets !== 'object' || !Object.values(assets).some((a) => a?.track_map))) {
        throw new UserError("The assets file doesn't look like the response from /data/track/assets.");
      }
      const { ids, ...result } = library.upsertFromIracing(list);
      const queue = [];
      if (assets) {
        list.forEach((t, i) => {
          const asset = assets[t.iracingId];
          if (!asset?.track_map || (!replaceMaps && library.track(ids[i]).hasMap)) return;
          queue.push({ id: ids[i], asset, track: t, name: [t.name, t.config].filter(Boolean).join(' ') });
        });
      }
      const waiting = new Set(queue.map((q) => q.id));
      library.settleTurns(list.map((t, i) => ({ id: ids[i], track: t })).filter(({ id }) => !waiting.has(id)));
      job = { ...result, total: queue.length, done: 0, saved: 0, failed: [], running: queue.length > 0 };
      if (queue.length) run(queue);
      return job;
    },
  };
}
