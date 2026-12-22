import { EventEmitter } from 'node:events';
import { UserError } from './errors.js';
import { factsFor, countTurns, isOval, turnBanking } from './facts.js';
import { normaliseTrackSvg, SvgError, layerFor } from './svg.js';
import { parseCsv, toCsv } from '../shared/csv.js';

export const CATEGORIES = ['oval', 'road', 'dirt_oval', 'dirt_road'];
const COLUMNS = {
  iracingId: 'iracing_id', name: 'name', config: 'config', location: 'location', category: 'category', opened: 'opened',
  lengthMi: 'length_mi', banking: 'banking', turns: 'turns', pitSpeed: 'pit_speed', direction: 'direction',
};
const LIST = `id, iracing_id iracingId, name, config, location, category, opened, length_mi lengthMi, banking, turns,
  pit_speed pitSpeed, direction, svg_version svgVersion, svg IS NOT NULL hasMap`;
const CSV_FIELDS = Object.keys(COLUMNS);

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const number = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const whole = (v) => (number(v) === null ? null : Math.round(number(v)));
const slug = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function cleanTrack(t, { partial = false } = {}) {
  const out = {};
  const has = (k) => !partial || t[k] !== undefined;
  if (has('iracingId')) out.iracingId = whole(t.iracingId);
  if (has('name')) {
    out.name = text(t.name, 100);
    if (!out.name) throw new UserError('Every track needs a name.');
  }
  for (const [k, max] of [['config', 100], ['location', 100], ['opened', 20], ['banking', 40]]) if (has(k)) out[k] = text(t[k], max);
  if (has('category')) {
    const c = slug(t.category).replace(/-/g, '_');
    // iRacing splits road into sports and formula car; the map doesn't care.
    out.category = CATEGORIES.includes(c) ? c : /road|sports|formula/.test(c) ? 'road' : '';
  }
  if (has('direction')) out.direction = ['cw', 'ccw'].includes(t.direction) ? t.direction : '';
  if (has('lengthMi')) out.lengthMi = number(t.lengthMi);
  if (has('turns')) out.turns = whole(t.turns);
  if (has('pitSpeed')) out.pitSpeed = whole(t.pitSpeed);
  return out;
}

const svgOrUserError = (input) => {
  try {
    return normaliseTrackSvg(input);
  } catch (e) {
    if (e instanceof SvgError) throw new UserError(e.message);
    throw e;
  }
};

export function createLibrary(db) {
  const events = new EventEmitter();
  const changed = () => events.emit('change');

  const rowToTrack = (r) => r && { ...r, hasMap: !!r.hasMap };
  const track = (id) => rowToTrack(db.get(`SELECT ${LIST} FROM tracks WHERE id = ?`, id)) ?? null;
  const person = (id) => db.get('SELECT id, name, social FROM people WHERE id = ?', id) ?? null;

  function guardDuplicate(fn) {
    try {
      return fn();
    } catch (e) {
      if (!/UNIQUE/.test(e.message)) throw e;
      throw new UserError(/iracing_id/.test(e.message)
        ? 'Another track already has that iRacing ID.'
        : 'There is already a track with that name and layout.', 409);
    }
  }
  const insertTrack = (t) => guardDuplicate(() => {
    const keys = Object.keys(t);
    const { lastInsertRowid } = db.run(
      `INSERT INTO tracks (${keys.map((k) => COLUMNS[k]).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...Object.values(t));
    return Number(lastInsertRowid);
  });
  const updateTrack = (id, t) => guardDuplicate(() => {
    const keys = Object.keys(t);
    if (keys.length) db.run(`UPDATE tracks SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, ...Object.values(t), id);
  });
  const setSvg = (id, svg) => {
    db.run('UPDATE tracks SET svg = ?, svg_version = svg_version + 1 WHERE id = ?', svg, id);
    fillTurns(id);
  };

  /** Corner count for a road course: the map's own numbering, then `fallback`. */
  function fillTurns(id, fallback) {
    const t = track(id);
    if (!t || t.turns || isOval(t)) return false;
    const turns = whole(countTurns(db.get('SELECT svg FROM tracks WHERE id = ?', id).svg) ?? fallback);
    if (turns) updateTrack(id, { turns });
    return !!turns;
  }

  /** Fill gaps from the built-in facts. Never touches what's already there. */
  function fillFacts(id) {
    const t = track(id);
    const { turns, ...known } = factsFor(t);
    const next = Object.fromEntries(Object.entries(known).filter(([k, v]) => v && !t[k]));
    updateTrack(id, next);
    return fillTurns(id, turns) || Object.keys(next).length > 0;
  }

  const byName = (name, config) => db.get('SELECT id FROM tracks WHERE name = ? AND config = ?', name, config)?.id;
  const byIracing = (n) => (n ? db.get('SELECT id FROM tracks WHERE iracing_id = ?', n)?.id : undefined);

  /** Create or update, and by default never overwrite something already filled in. */
  function upsert(t, { overwrite, clear = [] }) {
    const id = byIracing(t.iracingId) ?? byName(t.name, t.config ?? '');
    if (!id) return { id: insertTrack(t), created: true };
    const old = track(id);
    const next = Object.fromEntries(Object.entries(t).filter(([k, v]) => {
      const had = old[k] !== null && old[k] !== '';
      if (v === null || v === '') return had && clear.includes(k);
      return v !== old[k] && (overwrite || !had);
    }));
    updateTrack(id, next);
    return { id, updated: Object.keys(next).length > 0 };
  }

  function tally(results) {
    return {
      created: results.filter((r) => r.created).length,
      updated: results.filter((r) => r.updated).length,
      unchanged: results.filter((r) => !r.created && !r.updated).length,
    };
  }

  return {
    events,
    person,
    track,
    people: () => db.all('SELECT id, name, social FROM people ORDER BY name COLLATE NOCASE'),
    tracks: () => db.all(`SELECT ${LIST} FROM tracks ORDER BY name COLLATE NOCASE, config COLLATE NOCASE`).map(rowToTrack),
    trackSvg: (id) => db.get('SELECT svg, svg_version v FROM tracks WHERE id = ?', id),

    savePerson(id, p) {
      const name = text(p.name, 80);
      if (!name) throw new UserError('Enter a name.');
      const social = text(p.social, 80);
      if (id) db.run('UPDATE people SET name = ?, social = ? WHERE id = ?', name, social, id);
      else id = Number(db.run('INSERT INTO people (name, social) VALUES (?, ?)', name, social).lastInsertRowid);
      changed();
      return person(id);
    },
    deletePerson(id) { db.run('DELETE FROM people WHERE id = ?', id); changed(); },

    saveTrack(id, body) {
      const svg = body.svg ? svgOrUserError(body.svg) : null;
      let created = false;
      const saved = db.tx(() => {
        if (id && !track(id)) throw new UserError('That track has been deleted.', 404);
        if (id) updateTrack(id, cleanTrack(body, { partial: true }));
        else {
          id = insertTrack(cleanTrack(body));
          created = true;
        }
        if (svg) setSvg(id, svg);
        else if (body.svg === null) setSvg(id, null);
        // Only when new, so a detail cleared on purpose stays cleared.
        if (created) fillFacts(id);
        return track(id);
      });
      changed();
      return saved;
    },
    deleteTrack(id) { db.run('DELETE FROM tracks WHERE id = ?', id); changed(); },

    // Without the leading mark, Excel misreads accents and degree signs.
    csv: () => '\uFEFF' + toCsv([CSV_FIELDS, ...db.all(`SELECT ${LIST} FROM tracks ORDER BY name, config`).map((t) => CSV_FIELDS.map((f) => t[f]))]),

    importCsv(source) {
      const [head, ...rows] = parseCsv(String(source ?? ''));
      const fields = (head ?? []).map((h) => CSV_FIELDS.find((f) => slug(f).replace(/-/g, '') === slug(h).replace(/-/g, '')
        || slug(COLUMNS[f]) === slug(h)) ?? ({ length: 'lengthMi', layout: 'config' })[slug(h)]);
      if (!fields.includes('name')) throw new UserError('The first row needs column headings, including "name". Download the current list for an example.');
      const results = db.tx(() => rows.map((r, i) => {
        const raw = {};
        fields.forEach((f, c) => { if (f && r[c] !== undefined) raw[f] = r[c]; });
        // Emptying a cell is an edit too, but losing the iRacing ID would break later matching.
        const clear = Object.keys(raw).filter((f) => f !== 'iracingId' && !raw[f].trim());
        try {
          // A spreadsheet is a deliberate edit, so its values win.
          const r = upsert(cleanTrack(raw, { partial: true }), { overwrite: true, clear });
          if (r.created) fillFacts(r.id);
          return r;
        } catch (e) {
          if (e instanceof UserError) throw new UserError(`Row ${i + 2}: ${e.message} Nothing was imported.`);
          throw e;
        }
      }));
      changed();
      return tally(results);
    },

    /**
     * Match dropped files to tracks. Each item is one track's worth of files:
     * a single drawing, or a folder of iRacing layers.
     */
    matchSvgs(items) {
      const all = this.tracks();
      return items.map(({ label }) => {
        const s = slug(String(label).replace(/\.svg$/i, ''));
        const n = /^(\d+)(?:-|$)/.exec(s)?.[1];
        const hit = all.find((t) => n && t.iracingId === Number(n))
          ?? all.find((t) => slug(`${t.name} ${t.config}`) === s)
          ?? (() => {
            const same = all.filter((t) => slug(t.name) === s);
            return same.length === 1 ? same[0] : same.find((t) => !t.config);
          })();
        return { label, trackId: hit?.id ?? null, hasMap: !!hit?.hasMap };
      });
    },
    importSvgs(items) {
      if (!Array.isArray(items) || !items.length) throw new UserError('No SVG files to import.');
      const failed = [];
      let saved = 0;
      db.tx(() => {
        for (const item of items) {
          const label = text(item.label, 100);
          try {
            const svg = svgOrUserError(item.files);
            const known = item.trackId && track(item.trackId);
            const id = known ? item.trackId : insertTrack(cleanTrack({ name: label.replace(/\.svg$/i, '').replace(/^\d+[-_ ]+/, '').replace(/[-_]+/g, ' ').trim() || label }));
            setSvg(id, svg);
            if (!known) fillFacts(id);
            saved++;
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            failed.push({ label, reason: e.message });
          }
        }
      });
      changed();
      return { saved, failed };
    },

    upsertFromIracing(tracks) {
      const out = db.tx(() => tracks.map((t) => {
        const known = factsFor(t);
        return upsert(cleanTrack({
          ...t,
          opened: known.opened ?? '',
          banking: known.banking ?? (isOval(t) ? turnBanking(t.banking) : ''),
          // A road course's count waits for its map; see settleTurns.
          turns: isOval(t) ? t.turns : null,
        }, { partial: true }), { overwrite: false });
      }));
      changed();
      return { ...tally(out), ids: out.map((r) => r.id) };
    },
    storeLayers(id, files) {
      setSvg(id, svgOrUserError(files));
      changed();
    },
    /** Once the map has had its chance: the looked-up count, then iRacing's. */
    settleTurns(rows) {
      const filled = db.tx(() => rows.filter(({ id, track: t }) => track(id) && fillTurns(id, factsFor(t).turns ?? t.turns)));
      if (filled.length) changed();
    },
    fillAllFacts() {
      const filled = db.tx(() => db.all('SELECT id FROM tracks').filter(({ id }) => fillFacts(id)).length);
      if (filled) changed();
      return { filled };
    },

    exportAll: () => ({
      format: 'maconi-library', version: 1,
      people: db.all('SELECT name, social FROM people ORDER BY name'),
      tracks: db.all(`SELECT ${LIST}, svg FROM tracks ORDER BY name, config`).map(({ id, svgVersion, hasMap, ...t }) => t),
    }),
    importAll(data) {
      if (data?.format !== 'maconi-library' || !Array.isArray(data.people) || !Array.isArray(data.tracks)) {
        throw new UserError("That isn't a library backup from this app.");
      }
      const result = db.tx(() => {
        let people = 0;
        for (const p of data.people) {
          const name = text(p?.name, 80);
          if (!name || db.get('SELECT 1 FROM people WHERE name = ?', name)) continue;
          db.run('INSERT INTO people (name, social) VALUES (?, ?)', name, text(p.social, 80));
          people++;
        }
        const tracks = data.tracks.map((t) => {
          const r = upsert(cleanTrack(t ?? {}), { overwrite: false });
          if (t.svg && !track(r.id).hasMap) {
            // Re-check the markup: a backup file is as untrusted as any upload.
            setSvg(r.id, svgOrUserError(`<svg>${String(t.svg).replace(/data-layer=/g, 'id=')}</svg>`));
            r.updated = !r.created;
          }
          return r;
        });
        return { people, ...tally(tracks) };
      });
      changed();
      return result;
    },
    isEmpty: () => !db.get('SELECT 1 FROM tracks LIMIT 1') && !db.get('SELECT 1 FROM people LIMIT 1'),
  };
}

export { layerFor };
