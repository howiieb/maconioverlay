import test from 'node:test';
import assert from 'node:assert/strict';
import { start, sleep } from './helpers.js';
import { layerUrl } from '../server/iracing.js';

const svg = (n) => `<svg viewBox="0 0 100 100"><path d="M${n} 0L10 10L0 10z"/></svg>`;

test('hundreds of maps import, match and list quickly', async (t) => {
  const { admin } = await start(t);
  const csv = ['name,config,iracingId,length,category', ...Array.from({ length: 400 }, (_, i) => `Track ${i},${i % 2 ? 'Oval' : 'Road'},${1000 + i},1.${i},${i % 2 ? 'oval' : 'sports_car'}`)].join('\n');
  assert.deepEqual((await admin.post('/api/import/csv', { csv })).data, { created: 400, updated: 0, unchanged: 0 });
  assert.deepEqual((await admin.post('/api/import/csv', { csv })).data, { created: 0, updated: 0, unchanged: 400 });
  const items = Array.from({ length: 400 }, (_, i) => ({ label: i % 3 ? `${1000 + i}-folder` : `track-${i}-${i % 2 ? 'oval' : 'road'}.svg`, files: svg(i) }));
  const { data: matches } = await admin.post('/api/import/svg-match', { items: items.map(({ label }) => ({ label })) });
  assert.ok(matches.every((m) => m.trackId), 'every file found its track');
  const res = await admin.post('/api/import/svg', { items: items.map((x, i) => ({ ...x, trackId: matches[i].trackId })) });
  assert.deepEqual(res.data, { saved: 400, failed: [] });
  const at = performance.now();
  const { data } = await admin.get('/api/tracks');
  assert.ok(performance.now() - at < 500);
  assert.equal(data.filter((x) => x.hasMap).length, 401);
  assert.equal(data.find((x) => x.name === 'Track 2').category, 'road');
  assert.equal('svg' in data[0], false, 'the list stays light');
});

test('one bad file does not sink the rest, but one bad row stops a spreadsheet', async (t) => {
  const { admin } = await start(t);
  const { data } = await admin.post('/api/import/svg', { items: [{ label: 'good-track.svg', files: svg(1) }, { label: 'bad.svg', files: 'nope' }] });
  assert.equal(data.saved, 1);
  assert.equal(data.failed[0].label, 'bad.svg');
  const names = (await admin.get('/api/tracks')).data.map((x) => x.name);
  assert.ok(names.includes('good track') && !names.includes('bad'));
  const bad = await admin.post('/api/import/csv', { csv: 'name,length\nFine,1\n,2' });
  assert.match(bad.data.error, /Row 3/);
  assert.equal((await admin.get('/api/tracks')).data.some((x) => x.name === 'Fine'), false);
});

test('the exported spreadsheet comes back unchanged', async (t) => {
  const { admin } = await start(t);
  const { data: csv } = await admin.get('/api/tracks.csv');
  assert.match(csv, /18-20° \/ 4°/);
  assert.deepEqual((await admin.post('/api/import/csv', { csv })).data, { created: 0, updated: 0, unchanged: 1 });
});

test('duplicate names and IDs get a clear answer', async (t) => {
  const { admin } = await start(t);
  await admin.post('/api/tracks', { name: 'Daytona', config: 'Oval', iracingId: 5 });
  assert.match((await admin.post('/api/tracks', { name: 'daytona', config: 'oval' })).data.error, /already a track/);
  assert.match((await admin.post('/api/tracks', { name: 'Other', iracingId: 5 })).data.error, /iRacing ID/);
});

test('a backup restores into another server, maps included', async (t) => {
  const a = await start(t);
  await a.admin.post('/api/tracks', { name: 'Spa', svg: { active: svg(3), pitroad: svg(4) } });
  const { data: backup } = await a.admin.get('/api/library/backup');
  const b = await start(t);
  const r = await b.admin.post('/api/library/restore', backup);
  assert.deepEqual(r.data, { people: 0, created: 1, updated: 0, unchanged: 1 });
  const map = async (s) => { const spa = (await s.admin.get('/api/tracks')).data.find((x) => x.name === 'Spa'); return (await s.admin.get(`/api/tracks/${spa.id}/map`)).data; };
  assert.equal(await map(b), await map(a));
  backup.tracks[0] = { name: 'Evil', svg: '<g data-layer="track"><path d="M0 0L1 1" onclick="x"/><script>x</script></g>' };
  await b.admin.post('/api/library/restore', backup);
  assert.doesNotMatch(JSON.stringify((await b.admin.get('/api/library/backup')).data), /onclick|<script/);
});

test('iRacing import: details, maps, failures, and no fetching from elsewhere', async (t) => {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url.href);
    if (url.pathname.includes('/2/') && url.pathname.endsWith('active.svg')) return new Response('gone', { status: 404 });
    if (url.pathname.endsWith('turns.svg')) return new Response('', { status: 403 });
    return new Response(svg(1));
  };
  const { admin } = await start(t, { fetch });
  await admin.post('/api/tracks', { name: 'Mine', iracingId: 1, banking: 'my own notes' });
  const row = (id, name, extra) => ({ track_id: id, track_name: name, config_name: 'Oval', location: 'Somewhere', category: 'oval', track_config_length: 2.5, corners_per_lap: 4, banking: '31 degrees', pit_road_speed_limit: 55, ...extra });
  const layers = { active: 'active.svg', pitroad: 'pitroad.svg', 'start-finish': 'start-finish.svg', turns: 'turns.svg', inactive: 'inactive.svg', background: 'background.svg' };
  const asset = (base) => ({ track_map: base, track_map_layers: layers });
  const body = {
    tracks: [row(1, 'Official name'), row(2, 'Broken map'), row(3, 'Evil map'), row(4, 'No asset')],
    assets: { 1: asset('https://members-assets.iracing.com/public/track-maps/1/'), 2: asset('https://members-assets.iracing.com/public/track-maps/2/'), 3: asset('http://169.254.169.254/latest/') },
  };
  const { data: job } = await admin.post('/api/import/iracing', body);
  assert.deepEqual([job.created, job.updated, job.total], [3, 1, 3]);
  let done;
  for (let i = 0; i < 40 && !(done = (await admin.get('/api/import/iracing')).data).done !== false && done.running; i++) await sleep(25);
  assert.equal(done.saved, 1);
  assert.deepEqual(done.failed.map((f) => f.label).sort(), ['Broken map Oval', 'Evil map Oval']);
  assert.ok(asked.every((u) => u.startsWith('https://members-assets.iracing.com/')));
  const mine = (await admin.get('/api/tracks')).data.find((x) => x.iracingId === 1);
  assert.deepEqual([mine.name, mine.banking, mine.lengthMi, mine.hasMap], ['Mine', 'my own notes', 2.5, true]);
  assert.match((await admin.post('/api/import/iracing', { tracks: { nope: 1 } })).data.error, /track\/get/);
});

test('map addresses are pinned to iRacing', () => {
  assert.ok(layerUrl('https://members-assets.iracing.com/a', 'b.svg').href.endsWith('/a/b.svg'));
  for (const [b, f] of [['https://iracing.com.evil.test/', 'a'], ['https://eviliracing.com/', 'a'], ['https://x.iracing.com/', '//evil.test/a'], ['https://x.iracing.com:8080/', 'a'], ['file:///etc/', 'passwd'], ['', 'a']]) assert.equal(layerUrl(b, f), null);
});

test('emptying a spreadsheet cell clears the detail; a missing column does not', async (t) => {
  const s = await start(t);
  const { data: track } = await s.admin.post('/api/tracks', { name: 'Test Oval', config: 'Oval', iracingId: 9001, banking: '99°', location: 'Here', turns: 4 });
  const now = async () => (await s.admin.get('/api/tracks')).data.find((x) => x.id === track.id);
  const r = await s.admin.post('/api/import/csv', { csv: 'iracingId,name,banking,turns\n9001,Test Oval,,\n' });
  assert.equal(r.data.updated, 1);
  assert.deepEqual([(await now()).banking, (await now()).turns, (await now()).location, (await now()).config], ['', null, 'Here', 'Oval']);
  await s.admin.post('/api/import/csv', { csv: 'iracingId,name,config\n,Test Oval,Oval\n' });
  assert.equal((await now()).iracingId, 9001);
});

test('the spreadsheet is marked as UTF-8 for Excel and still reads back', async (t) => {
  const s = await start(t);
  const res = await fetch(`${s.base}/api/tracks.csv`, { headers: { cookie: s.admin.cookie } });
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const back = await s.admin.post('/api/import/csv', { csv: bytes.toString('utf8') });
  assert.deepEqual([back.data.created, back.data.updated], [0, 0]);
});
