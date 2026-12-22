import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, sleep, graphic } from './helpers.js';

async function withShow(t, opts) {
  const s = await start(t, opts);
  const { data: { id } } = await s.admin.post('/api/shows', { name: 'Test' });
  const con = s.admin.ws(`/ws/console?show=${id}`);
  await con.until((b) => b.last);
  const out = s.client().ws(`/ws/output?key=${con.last.show.outputKey}`);
  await out.until((b) => b.last);
  return { ...s, id, con, out, keys: con.last.show };
}
const on = (state) => (state.show?.graphics ?? state.graphics).filter((g) => g.on).map((g) => g.id);

test('editing stays off air until taken, then until updated', async (t) => {
  const { con, out } = await withShow(t);
  await con.cmd('draft', { g: 'header', data: { text: 'Heat 2' } });
  await con.cmd('take', { g: 'header' });
  await out.until((b) => graphic(b.last, 'header').on);
  await con.cmd('draft', { g: 'header', data: { text: 'Heat 3' } });
  await con.until((b) => graphic(b.last, 'header').changed);
  await sleep(30);
  assert.equal(graphic(out.last, 'header').data.text, 'Heat 2');
  await con.cmd('update', { g: 'header' });
  await out.until((b) => graphic(b.last, 'header').data.text === 'Heat 3');
  assert.equal(graphic(con.last, 'header').changed, false);
});

test('graphics that would overlap make way, unless told not to', async (t) => {
  const { con } = await withShow(t);
  for (const g of ['talent', 'raceinfo', 'header']) await con.cmd('take', { g });
  assert.deepEqual(on(con.last), ['talent', 'raceinfo', 'header']);
  await con.cmd('take', { g: 'interview' });
  assert.deepEqual(on(con.last), ['raceinfo', 'header', 'interview']);
  await con.cmd('settings', { g: 'raceinfo', overlap: true });
  await con.cmd('take', { g: 'track' });
  assert.deepEqual(on(con.last), ['track', 'raceinfo']);
  await con.cmd('clear');
  assert.deepEqual(on(con.last), []);
});

test('auto-out fires, and taking it out by hand cancels it', async (t) => {
  const { con, app, id } = await withShow(t);
  await con.cmd('settings', { g: 'header', autoOut: 1 });
  await con.cmd('take', { g: 'header' });
  await con.until((b) => !graphic(b.last, 'header').on, 2500);
  await con.cmd('take', { g: 'header' });
  await con.cmd('out', { g: 'header' });
  await con.cmd('settings', { g: 'header', autoOut: 0 });
  await con.cmd('take', { g: 'header' });
  await sleep(1200);
  assert.equal(app.shows.get(id).state.graphics.find((g) => g.id === 'header').on, true);
});

test('a running countdown is not restarted by rewording it', async (t) => {
  const { con } = await withShow(t);
  await con.cmd('take', { g: 'countdown' });
  const { endsAt } = graphic(con.last, 'countdown');
  assert.ok(Math.abs(endsAt - Date.now() - 300_000) < 1000);
  await con.cmd('draft', { g: 'countdown', data: { label: 'Green flag in' } });
  await con.cmd('update', { g: 'countdown' });
  assert.equal(graphic(con.last, 'countdown').endsAt, endsAt);
  await con.cmd('addTime', { g: 'countdown', seconds: 60 });
  assert.equal(graphic(con.last, 'countdown').endsAt, endsAt + 60_000);
  await con.cmd('draft', { g: 'countdown', data: { seconds: 30 } });
  await con.cmd('update', { g: 'countdown' });
  assert.ok(graphic(con.last, 'countdown').endsAt < endsAt);
});

test('library edits reach drafts at once but on-air graphics only when updated', async (t) => {
  const { con, out, admin } = await withShow(t);
  const people = (await admin.get('/api/people')).data;
  const kirk = people.find((p) => p.name === 'Kirk Mills');
  await con.cmd('draft', { g: 'talent', data: { people: [{ personId: kirk.id, role: 'Analyst' }] } });
  await con.cmd('take', { g: 'talent' });
  await admin.put(`/api/people/${kirk.id}`, { name: 'Kirk Mills', social: '@new' });
  await con.until((b) => graphic(b.last, 'talent').changed);
  assert.equal(graphic(con.last, 'talent').next.people[0].social, '@new');
  assert.equal(graphic(out.last, 'talent').data.people[0].social, '@KirkAMills');
  await admin.del(`/api/people/${kirk.id}`);
  assert.equal(graphic(out.last, 'talent').data.people[0].name, 'Kirk Mills');
});

test('setups restore drafts, leave air alone, and can be undone', async (t) => {
  const { con } = await withShow(t);
  await con.cmd('draft', { g: 'header', data: { text: 'Week 1' } });
  await con.cmd('saveSetup', { name: 'Week 1' });
  await con.cmd('draft', { g: 'header', data: { text: 'Week 2' } });
  await con.cmd('add', { type: 'header' });
  await con.cmd('take', { g: 'header' });
  await con.cmd('loadSetup', { id: con.last.show.setups[0].id });
  const g = graphic(con.last, 'header');
  assert.deepEqual([g.draft.text, g.live.text, g.on, g.changed], ['Week 1', 'Week 2', true, true]);
  assert.ok(graphic(con.last, 'header-2'), 'graphics added since are kept');
  await con.cmd('undo');
  assert.equal(graphic(con.last, 'header').draft.text, 'Week 2');
  assert.match((await con.cmd('undo')).error, /Nothing to undo/);
});

test('add, duplicate, reorder, remove, undo the removal', async (t) => {
  const { con } = await withShow(t);
  const { result } = await con.cmd('add', { copyOf: 'raceinfo' });
  assert.equal(result.id, 'raceinfo-2');
  await con.cmd('move', { g: 'raceinfo-2', to: 0 });
  assert.equal(con.last.show.graphics[0].id, 'raceinfo-2');
  await con.cmd('take', { g: 'raceinfo-2' });
  assert.match((await con.cmd('remove', { g: 'raceinfo-2' })).error, /off air before/);
  await con.cmd('out', { g: 'raceinfo-2' });
  await con.cmd('remove', { g: 'raceinfo-2' });
  assert.equal(graphic(con.last, 'raceinfo-2'), undefined);
  await con.cmd('undo');
  assert.equal(con.last.show.graphics[0].id, 'raceinfo-2');
  assert.match((await con.cmd('add', { type: 'constructor' })).error, /Pick a kind/);
  assert.match((await con.cmd('nonsense')).error, /Unknown action/);
});

test('OBS scene changes run rules once, however many sources report them', async (t) => {
  const { con, out, keys, client } = await withShow(t);
  const second = client().ws(`/ws/output?key=${keys.outputKey}`);
  await second.until((b) => b.last);
  await con.cmd('scenes', { scenes: [{ scene: 'Intro', take: ['talent', 'raceinfo'], clear: true }, { scene: 'Race', take: [], clear: true }] });
  const scene = (name) => [out, second].forEach((s) => s.ws.send(JSON.stringify({ t: 'scene', name })));
  scene('intro');
  await con.until((b) => on(b.last).length === 2);
  const at = graphic(con.last, 'talent').takenAt;
  await sleep(50);
  assert.equal(graphic(con.last, 'talent').takenAt, at);
  scene('Race');
  await con.until((b) => on(b.last).length === 0);
  assert.deepEqual(con.last.show.knownScenes, ['intro', 'Race']);
  await con.cmd('scenes', { automation: false });
  scene('Intro');
  await sleep(80);
  assert.deepEqual(on(con.last), []);
});

test('an output link cannot control anything', async (t) => {
  const { out, con, keys, client, admin } = await withShow(t);
  out.ws.send(JSON.stringify({ t: 'cmd', id: 1, op: 'take', args: { g: 'header' } }));
  out.ws.send('not json');
  out.ws.send('null');
  await sleep(60);
  assert.deepEqual(on(con.last), []);
  assert.equal((await client().get(`/trigger/${keys.outputKey}/take/header`)).status, 404);
  assert.equal(JSON.stringify(out.last).includes(keys.controlKey), false);
  assert.equal((await client().get(`/api/tracks/1/map?key=${keys.outputKey}`)).status, 200);
  assert.equal((await client().get('/api/tracks/1/map')).status, 401);
  assert.equal((await client().put(`/api/tracks/1?key=${keys.controlKey}`, { name: 'x' })).status, 401);
  assert.ok(admin);
});

test('trigger links work from a plain GET, and die when replaced', async (t) => {
  const { con, keys, client, admin, id } = await withShow(t);
  const deck = client();
  assert.equal((await deck.get(`/trigger/${keys.controlKey}/toggle/header`)).status, 200);
  await con.until((b) => graphic(b.last, 'header').on);
  await deck.get(`/trigger/${keys.controlKey}/clear`);
  await con.until((b) => !graphic(b.last, 'header').on);
  assert.equal((await deck.get(`/trigger/${keys.controlKey}/saveSetup`)).status, 404);
  const guest = client().ws(`/ws/console?key=${keys.controlKey}`);
  await guest.until((b) => b.last);
  await admin.post(`/api/shows/${id}/rotate/control`);
  await guest.until((b) => b.code === 4403);
  assert.equal((await deck.get(`/trigger/${keys.controlKey}/clear`)).status, 404);
});

test('everything survives a restart, including what is on air', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maconi-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = join(dir, 'x.db');
  const a = await withShow(t, { dbFile });
  await a.con.cmd('draft', { g: 'header', data: { text: 'Feature' } });
  await a.con.cmd('settings', { g: 'header', autoOut: 2 });
  await a.con.cmd('take', { g: 'header' });
  await a.close();
  const b = await start(t, { dbFile });
  assert.equal(b.app.auth.setupCode, null);
  const out = b.client().ws(`/ws/output?key=${a.keys.outputKey}`);
  await out.until((x) => x.last);
  assert.deepEqual([graphic(out.last, 'header').on, graphic(out.last, 'header').data.text], [true, 'Feature']);
  await out.until((x) => !graphic(x.last, 'header').on, 3000);
});

test("a graphic's own OBS source only changes when published", async (t) => {
  const { con, client, keys } = await withShow(t);
  const own = client().ws(`/ws/output?key=${keys.outputKey}`);
  await own.until((b) => b.last);
  own.ws.send(JSON.stringify({ t: 'hello', obs: true, solo: 'header', mode: 'scene' }));
  await con.until((b) => graphic(b.last, 'header').live);
  await con.cmd('draft', { g: 'header', data: { text: 'half typ' } });
  await sleep(30);
  assert.equal(graphic(own.last, 'header').data.text, 'Heat 1');
  await con.cmd('update', { g: 'header' });
  await own.until((b) => graphic(b.last, 'header').data.text === 'half typ');
  assert.equal(graphic(own.last, 'header').on, false);
});

test('a database that cannot be written does not stop the show', async (t) => {
  const { openDb } = await import('../server/db.js');
  const { createLibrary } = await import('../server/library.js');
  const { createShows } = await import('../server/shows.js');
  const db = openDb(':memory:');
  db.run("INSERT INTO users (name, pass, role, created) VALUES ('A', 'x', 'admin', 0)");
  const shows = createShows(db, createLibrary(db));
  const { id } = shows.create({ id: 1 }, { name: 'S' });
  const { run } = db;
  t.mock.method(console, 'error', () => {});
  db.run = () => { throw new Error('database or disk is full'); };
  shows.command(id, 'take', { g: 'header' });
  await sleep(500);
  assert.equal(console.error.mock.callCount(), 1);
  assert.equal(shows.get(id).state.graphics.find((g) => g.id === 'header').on, true);
  db.run = run;
  shows.flush();
  assert.match(db.get('SELECT state FROM shows WHERE id = ?', id).state, /"on":true/);
});
