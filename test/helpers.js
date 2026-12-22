import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.js';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function start(t, { dbFile = ':memory:', fetch, trustProxy = false } = {}) {
  const app = createApp({ root, port: 0, host: '127.0.0.1', dbFile, trustProxy }, { fetch });
  const port = await app.listen();
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  t.after(close);
  const base = `http://127.0.0.1:${port}`;

  function client(cookie = '') {
    const call = async (method, path, body, headers = {}) => {
      const res = await fetchReal(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      let data = text;
      try { data = JSON.parse(text); } catch { /* not json */ }
      return { status: res.status, data, headers: res.headers };
    };
    return {
      get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b = {}) => call('PUT', p, b), del: (p) => call('DELETE', p),
      ws: (path, headers = {}) => socket(`ws://127.0.0.1:${port}${path}`, { cookie, ...headers }),
      get cookie() { return cookie; },
    };
  }
  const admin = client();
  if (app.auth.setupCode) await admin.post('/api/setup', { code: app.auth.setupCode, name: 'Boss', password: 'password1' });
  return { app, base, port, client, admin, close };
}
const fetchReal = globalThis.fetch;

function socket(url, headers) {
  const ws = new WebSocket(url, { headers });
  const box = { ws, last: null, all: [], code: null };
  const wake = [];
  ws.on('message', (m) => { const msg = JSON.parse(m); box.all.push(msg); if (msg.t === 'state') box.last = msg; wake.splice(0).forEach((f) => f()); });
  ws.on('close', (code) => { box.code = code; wake.splice(0).forEach((f) => f()); });
  ws.on('error', () => {});
  box.until = async (test, ms = 2000) => {
    const end = Date.now() + ms;
    while (!test(box)) {
      if (Date.now() > end) throw new Error('Timed out waiting for the socket');
      await Promise.race([new Promise((ok) => wake.push(ok)), sleep(50)]);
    }
    return box.last;
  };
  let n = 0;
  box.cmd = async (op, args) => {
    const id = ++n;
    ws.send(JSON.stringify({ t: 'cmd', id, op, args }));
    await box.until(() => box.all.some((m) => m.t === 'ack' && m.id === id));
    return box.all.find((m) => m.t === 'ack' && m.id === id);
  };
  return box;
}

export const graphic = (state, id) => (state.show?.graphics ?? state.graphics).find((g) => g.id === id);
