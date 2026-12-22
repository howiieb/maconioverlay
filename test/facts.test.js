import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { start, sleep } from './helpers.js';
import { factsFor, turnBanking, countTurns } from '../server/facts.js';
import { readTracks } from '../server/iracing.js';
import { groupByPlace, placeOf } from '../shared/places.js';

const labels = (...n) => `<svg><g id="active"><path d="M0 0L9 9L0 9z"/></g><g id="turns">${n.map((x) => `<text x="1" y="1">${x}</text>`).join('')}</g></svg>`;

test('the facts file is well formed', () => {
  const facts = JSON.parse(readFileSync(new URL('../seed/facts.json', import.meta.url), 'utf8'));
  const seen = new Set();
  for (const f of facts) {
    for (const n of [...f.names, ...(f.path ? [`path:${f.path}`] : [])]) { assert.ok(!seen.has(n), `${n} is listed twice`); seen.add(n); }
    if (f.opened) assert.match(f.opened, /^(18|19|20)\d\d$/, f.names[0]);
    for (const b of Object.values(f.banking ?? {})) assert.match(b, /^\d+(\.\d+)?(-\d+)?°( \/ \d+(\.\d+)?(-\d+)?°)*$/, f.names[0]);
    for (const n of Object.values(f.turns ?? {})) assert.ok(Number.isInteger(n) && n > 2, f.names[0]);
  }
});

test('facts are found by name or iRacing folder, for the right layout only', () => {
  const oval = { category: 'oval' };
  assert.deepEqual(factsFor({ ...oval, name: 'homestead-miami speedway', config: 'Oval' }), { opened: '1995', banking: '18-20°' });
  assert.equal(factsFor({ ...oval, name: 'Renamed', config: 'Oval', path: 'phoenix\\2021\\oval' }).banking, '8-9° / 10-11°');
  assert.equal(factsFor({ ...oval, name: 'Renamed', config: 'Oval', path: 'phoenix\\oval' }).banking, '11° / 9°');
  assert.equal(factsFor({ ...oval, name: '[Legacy] Phoenix Raceway - 2008', config: 'Oval' }).banking, '11° / 9°');
  assert.equal(factsFor({ ...oval, name: 'Charlotte Motor Speedway', config: 'Legends Oval' }).banking, undefined);
  assert.equal(factsFor({ category: 'road', name: 'Snetterton', config: '' }).turns, 13);
  assert.equal(factsFor({ category: 'road', name: '[Legacy] Silverstone Circuit - 2008', config: 'Grand Prix', path: 'silverstone\\gp' }).turns, undefined);
  assert.equal('banking' in factsFor({ category: 'road', name: 'Daytona International Speedway', config: 'Road Course' }), false);
  assert.deepEqual(factsFor({ ...oval, name: 'Rockingham Motor Speedway', path: 'homesteadish\\oval' }), {});
});

test("iRacing's banking text is cut down to the turns", () => {
  assert.equal(turnBanking('18 to 20 degrees in turns, 4 degrees on straights'), '18-20°');
  assert.equal(turnBanking('3 degrees on the frontstretch, 11.5° in corners'), '11.5°');
  assert.equal(turnBanking('31 degrees'), '31°');
  assert.equal(turnBanking('4 degrees on straights'), '');
  assert.equal(turnBanking(null), '');
});

test('corners are counted from the numbers on the map', () => {
  const layer = (...n) => `<g data-layer="track"><path/></g><g data-layer="turns">${n.map((x) => `<text x="1">${x}</text>`).join('')}</g>`;
  assert.equal(countTurns(layer(1, 2, 3, '<tspan>4</tspan>', 'Hairpin', '5a', '5b')), 5);
  assert.equal(countTurns(layer(1, 2, 19)), null, 'too many missing to trust');
  assert.equal(countTurns(layer()), null);
  assert.equal(countTurns(null), null);
});

test('facts fill gaps on new tracks and leave typed or cleared details alone', async (t) => {
  const { admin } = await start(t);
  const add = async (body) => (await admin.post('/api/tracks', body)).data;
  const oval = await add({ name: 'Darlington Raceway', category: 'oval' });
  assert.deepEqual([oval.opened, oval.banking, oval.turns], ['1950', '25° / 23°', null]);
  assert.equal((await add({ name: 'Dover', category: 'oval', banking: 'steep' })).banking, 'steep');
  assert.equal((await add({ name: 'Mount Panorama', category: 'road' })).turns, 23);
  assert.equal((await add({ name: 'Somewhere', category: 'road', svg: labels(1, 2, 3, 4) })).turns, 4);
  assert.equal((await add({ name: 'Somewhere oval', category: 'oval', svg: labels(1, 2, 3, 4) })).turns, null);
  assert.equal((await admin.put(`/api/tracks/${oval.id}`, { banking: '' })).data.banking, '');
  assert.deepEqual((await admin.post('/api/tracks/facts')).data, { filled: 1 });
  assert.deepEqual((await admin.post('/api/tracks/facts')).data, { filled: 0 });
  await admin.post('/api/import/svg', { items: [{ label: 'talladega-superspeedway.svg', files: labels() }] });
  assert.equal((await admin.get('/api/tracks')).data.find((x) => /talladega/.test(x.name)).banking, '33°');
});

test("an iRacing import prefers the map's count, then the facts, then iRacing's", async (t) => {
  const maps = { 1: labels(1, 2, 3, 4, 5, 6), 2: labels('Hairpin'), 3: labels('Hairpin') };
  const { admin } = await start(t, { fetch: async (url) => new Response(maps[url.pathname.split('/')[1]]) });
  const row = (id, name, extra) => ({ track_id: id, track_name: name, config_name: 'N/A', category: 'road', corners_per_lap: 99, ...extra });
  const asset = (id) => ({ track_map: `https://members-assets.iracing.com/${id}/`, track_map_layers: { active: 'a.svg', turns: 't.svg' } });
  await admin.post('/api/import/iracing', {
    tracks: [row(1, 'Mapped'), row(2, 'Sandown'), row(3, 'Unknown'), row(4, 'No map'),
      row(5, 'New name', { category: 'oval', config_name: 'Oval', track_dirpath: 'talladega', banking: '1 degree', corners_per_lap: 4 }),
      row(6, 'Obscure', { category: 'dirt_oval', banking: '12 degrees in turns, 2 degrees on straights' })],
    assets: { 1: asset(1), 2: asset(2), 3: asset(3) },
  });
  for (let i = 0; i < 40 && (await admin.get('/api/import/iracing')).data.running; i++) await sleep(25);
  const got = Object.fromEntries((await admin.get('/api/tracks')).data.filter((x) => x.iracingId < 10).map((x) => [x.iracingId, [x.turns, x.banking]]));
  assert.deepEqual(got, { 1: [6, ''], 2: [13, ''], 3: [99, ''], 4: [99, ''], 5: [4, '33°'], 6: [99, '12°'] });
});

test('layouts are grouped under their track', () => {
  const track = (name, config, location = '') => ({ name, config, location });
  const groups = groupByPlace([
    track('[Legacy] Phoenix Raceway - 2008', 'Oval'), track('Homestead Miami Speedway', 'Open Wheel Oval'), track('Homestead Miami Speedway', 'Oval', 'Florida'), track('Homestead Miami Speedway', 'Road Course A'),
    track('Nürburgring Nordschleife', 'Touristenfahrten'), track('Nürburgring Grand-Prix-Strecke', 'Grand Prix'), track('Phoenix Raceway', 'Oval'), track('Slinger Speedway', ''),
  ]);
  assert.deepEqual(groups.map((g) => [g.name, g.tracks.map((t) => t.layout)]), [
    ['Homestead Miami Speedway', ['Oval', 'Open Wheel Oval', 'Road Course A']],
    ['Nürburgring', ['Nordschleife, Touristenfahrten', 'Grand-Prix-Strecke, Grand Prix']],
    ['Phoenix Raceway', ['Oval', 'Oval, 2008']],
    ['Slinger Speedway', ['Main layout']],
  ]);
  assert.equal(groups[0].location, 'Florida');
  assert.equal(placeOf(track('[Retired] - Lime Rock Park - 2008', 'Classic')).place, 'Lime Rock Park');
  assert.deepEqual(placeOf(track('[Legacy] Michigan International Speedway - 2009', '')), { place: 'Michigan International Speedway', layout: '2009' });
});

test('a layout iRacing lists twice comes in once, as the newer scan', () => {
  const row = (track_id, config_name) => ({ track_id, track_name: 'Sonoma Raceway', config_name });
  assert.deepEqual(readTracks([row(9, 'Cup'), row(500, 'cup'), row(48, 'Cup'), row(3, 'Long')]).map((t) => t.iracingId), [500, 3]);
});
