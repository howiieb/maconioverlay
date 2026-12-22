import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

async function join(s, role, shows = []) {
  const { data } = await s.admin.post('/api/invites', { role, shows });
  const c = s.client();
  const name = `${role}${Math.random().toString(36).slice(2, 7)}`;
  assert.equal((await c.post('/api/invites/accept', { token: data.token, name, password: 'password1' })).status, 200);
  return Object.assign(c, { token: data.token, name, id: (await c.get('/api/me')).data.user.id });
}

test('first-run setup needs the code from the log, and only works once', async (t) => {
  const s = await start(t);
  assert.equal(s.app.auth.setupCode, null);
  assert.equal((await s.client().post('/api/setup', { code: 'x', name: 'Eve', password: 'password1' })).status, 409);
});

test('setup rejects a wrong code', async (t) => {
  const { createApp } = await import('../server/app.js');
  const { root } = await import('./helpers.js');
  const app = createApp({ root, port: 0, host: '127.0.0.1', dbFile: ':memory:' });
  t.after(() => app.close());
  await app.listen();
  await assert.rejects(app.auth.setup({ code: 'nope', name: 'Eve', password: 'password1' }), /doesn't match/);
  await assert.rejects(app.auth.setup({ name: 'Eve', password: 'password1' }), /doesn't match/);
});

test('invites work once and give access to just the chosen shows', async (t) => {
  const s = await start(t);
  const { data: a } = await s.admin.post('/api/shows', { name: 'A' });
  const { data: b } = await s.admin.post('/api/shows', { name: 'B' });
  const p = await join(s, 'producer', [a.id]);
  assert.deepEqual((await p.get('/api/shows')).data.map((x) => x.name), ['A']);
  assert.equal((await s.client().post('/api/invites/accept', { token: p.token, name: 'Again', password: 'password1' })).status, 404);
  assert.equal((await p.get(`/api/shows/${b.id}/members`)).status, 404);
  assert.equal((await p.del(`/api/shows/${b.id}`)).status, 404);
  assert.equal((await p.post('/api/shows', { name: 'Steal', copyFrom: b.id })).status, 404);
  const denied = p.ws(`/ws/console?show=${b.id}`);
  await denied.until((x) => x.code === 4403);
});

test('roles are enforced', async (t) => {
  const s = await start(t);
  const p = await join(s, 'producer');
  const e = await join(s, 'editor');
  assert.equal((await p.post('/api/tracks', { name: 'X' })).status, 403);
  assert.equal((await p.get('/api/library/backup')).status, 403);
  assert.equal((await e.post('/api/tracks', { name: 'X' })).status, 200);
  for (const c of [p, e]) {
    assert.equal((await c.post('/api/invites', { role: 'admin' })).status, 403);
    assert.equal((await c.put(`/api/users/${c.id}`, { role: 'admin' })).status, 403);
  }
  assert.equal((await s.client().get('/api/shows')).status, 401);
  const me = (await s.admin.get('/api/me')).data.user;
  assert.match((await s.admin.put(`/api/users/${me.id}`, { role: 'producer' })).data.error, /only admin/);
  assert.match((await s.admin.del(`/api/users/${me.id}`)).data.error, /only admin/);
});

test('losing access closes a console that is already open', async (t) => {
  const s = await start(t);
  const { data: a } = await s.admin.post('/api/shows', { name: 'A' });
  const p = await join(s, 'producer', [a.id]);
  const con = p.ws(`/ws/console?show=${a.id}`);
  await con.until((b) => b.last);
  await s.admin.del(`/api/shows/${a.id}/members/${p.id}`);
  await con.until((b) => b.code === 4403);
  const q = await join(s, 'producer', [a.id]);
  const con2 = q.ws(`/ws/console?show=${a.id}`);
  await con2.until((b) => b.last);
  await s.admin.del(`/api/users/${q.id}`);
  await con2.until((b) => b.code === 4403);
  assert.equal((await q.get('/api/shows')).status, 401);
});

test('other websites cannot act with a signed-in browser', async (t) => {
  const s = await start(t);
  const evil = { origin: 'https://evil.example' };
  assert.equal((await s.admin.post('/api/shows', { name: 'CSRF' }, evil)).status, 403);
  assert.equal((await s.admin.post('/api/shows', { name: 'OK' }, { origin: s.base })).status, 200);
  const ws = s.admin.ws('/ws/console?show=1', evil);
  await ws.until((b) => b.code === 4403);
});

test('password guessing is slowed, per address', async (t) => {
  const s = await start(t, { trustProxy: true });
  const guess = (ip, password) => s.client().post('/api/login', { name: 'Boss', password }, { 'x-forwarded-for': ip });
  for (let i = 0; i < 8; i++) assert.equal((await guess('1.1.1.1', 'wrong')).status, 401);
  assert.equal((await guess('1.1.1.1', 'password1')).status, 429);
  assert.equal((await guess('2.2.2.2', 'password1')).status, 200);
  // The client can prepend its own entries, but the proxy's is last.
  assert.equal((await guess('9.9.9.9, 1.1.1.1', 'password1')).status, 429);
});

test('changing a password signs out other devices only', async (t) => {
  const s = await start(t);
  const other = s.client();
  await other.post('/api/login', { name: 'boss', password: 'password1' });
  assert.equal((await s.admin.post('/api/password', { current: 'bad', next: 'password2' })).status, 403);
  assert.equal((await s.admin.post('/api/password', { current: 'password1', next: 'password2' })).status, 200);
  assert.equal((await other.get('/api/shows')).status, 401);
  assert.equal((await s.admin.get('/api/shows')).status, 200);
});

test('files outside the public folders are not served', async (t) => {
  const s = await start(t);
  for (const p of ['/assets/..%2fserver%2fdb.js', '/assets/%2e%2e/package.json', '/shared/..%2f..%2fetc%2fpasswd', '/assets/%00', '/assets//etc/passwd', '/assets/%zz']) {
    const r = await s.client().get(p);
    assert.ok(r.status === 404 || /<div id="app">/.test(r.data), p);
  }
  const app = await s.client().get('/show/1');
  assert.match(app.headers.get('content-security-policy'), /default-src 'self'/);
});

test('a burst of password guesses is limited too', async (t) => {
  const s = await start(t);
  const tries = await Promise.all(Array.from({ length: 30 }, () => s.client().post('/api/login', { name: 'Boss', password: 'wrong' })));
  assert.equal(tries.filter((r) => r.status === 401).length, 8);
  assert.equal(tries.filter((r) => r.status === 429).length, 22);
});
