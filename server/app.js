import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { openDb } from './db.js';
import { createAuth } from './auth.js';
import { createLibrary } from './library.js';
import { createShows } from './shows.js';
import { createIracingImport } from './iracing.js';
import { UserError } from './errors.js';
import { seed } from './seed.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png',
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";
const COOKIE = 'maconi_session';

export function createApp(config, { fetch } = {}) {
  const db = openDb(config.dbFile);
  const auth = createAuth(db);
  const library = createLibrary(db);
  if (library.isEmpty()) seed(library, config.root);
  const shows = createShows(db, library);
  const iracing = createIracingImport(library, { fetch });

  const mounts = [
    ['/assets/', join(config.root, 'public')],
    ['/shared/', join(config.root, 'shared')],
    ['/vendor/htm/', join(config.root, 'node_modules/htm/preact')],
    ['/fonts/barlow-condensed/', join(config.root, 'node_modules/@fontsource/barlow-condensed/files')],
    ['/fonts/barlow/', join(config.root, 'node_modules/@fontsource/barlow/files')],
  ];
  const build = fingerprint([join(config.root, 'public'), join(config.root, 'shared')]);

  // ------------------------------------------------------------------ http

  const cookie = (req) => /(?:^|;\s*)maconi_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const forwarded = (req, name) => (config.trustProxy ? String(req.headers[`x-forwarded-${name}`] ?? '').split(',').at(-1).trim() : '');
  const isHttps = (req) => forwarded(req, 'proto') === 'https';
  const hostOf = (req) => forwarded(req, 'host') || req.headers.host;
  const ipOf = (req) => forwarded(req, 'for') || req.socket.remoteAddress;
  const sameOrigin = (req) => {
    const { origin } = req.headers;
    if (!origin) return true; // not a cross-site browser request
    try { return new URL(origin).host === hostOf(req); } catch { return false; }
  };

  function send(res, status, body, headers = {}) {
    const isText = typeof body === 'string' || Buffer.isBuffer(body);
    res.writeHead(status, {
      'content-type': isText ? 'text/plain; charset=utf-8' : 'application/json',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers,
    });
    res.end(isText ? body : JSON.stringify(body ?? { ok: true }));
  }

  async function sendFile(req, res, file, headers = {}) {
    let data;
    try { data = await readFile(file); } catch { return send(res, 404, 'Not found'); }
    const etag = `"${createHash('sha1').update(data).digest('base64url')}"`;
    const base = {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream', etag, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'cache-control': extname(file) === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache', ...headers,
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); return res.end(); }
    res.writeHead(200, base);
    res.end(data);
  }

  const page = (req, res, name) => sendFile(req, res, join(config.root, 'public', name), { 'content-security-policy': CSP });

  async function readBody(req, limit = 40_000_000) {
    const parts = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new UserError('That upload is too large. Try fewer files at once.', 413);
      parts.push(chunk);
    }
    if (!size) return {};
    try {
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      return body && typeof body === 'object' ? body : {};
    } catch { throw new UserError('That request was not valid JSON.'); }
  }

  const startSession = (req, res, { token, maxAge, user }) =>
    send(res, 200, { user }, { 'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}` });

  // Who may call a route.
  const OPEN = 'open', READER = 'reader', USER = 'user', EDITOR = 'editor', ADMIN = 'admin';
  const routes = [];
  const route = (method, pattern, access, handler) => {
    const names = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
    routes.push({ method, re, names, access, handler });
  };
  const idOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new UserError('Not found.', 404); return n; };
  const myShow = (c) => {
    const id = idOf(c.params.id);
    if (!shows.canUse(c.user, id)) throw new UserError("That show doesn't exist, or you don't have access to it.", 404);
    return id;
  };

  route('GET', '/api/me', OPEN, (c) => ({ user: c.user, needsSetup: !!auth.setupCode, build }));
  route('POST', '/api/setup', OPEN, async (c) => startSession(c.req, c.res, await auth.setup(await c.body())));
  route('POST', '/api/login', OPEN, async (c) => startSession(c.req, c.res, await auth.login(await c.body(), ipOf(c.req))));
  route('POST', '/api/logout', OPEN, (c) => {
    auth.logout(cookie(c.req));
    shows.accessChanged();
    send(c.res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
  });
  route('POST', '/api/password', USER, async (c) => { await auth.changePassword(c.user.id, await c.body(), cookie(c.req)); shows.accessChanged(); });
  route('GET', '/api/invites/check/:token', OPEN, (c) => auth.checkInvite(c.params.token));
  route('POST', '/api/invites/accept', OPEN, async (c) => startSession(c.req, c.res, await auth.acceptInvite(await c.body())));

  route('GET', '/api/invites', ADMIN, () => auth.invites());
  route('POST', '/api/invites', ADMIN, async (c) => auth.createInvite(await c.body()));
  route('DELETE', '/api/invites/:id', ADMIN, (c) => { auth.revokeInvite(idOf(c.params.id)); });
  route('GET', '/api/users', USER, () => auth.users());
  route('PUT', '/api/users/:id', ADMIN, async (c) => { auth.setRole(idOf(c.params.id), (await c.body()).role); shows.accessChanged(); });
  route('DELETE', '/api/users/:id', ADMIN, (c) => { auth.removeUser(idOf(c.params.id)); shows.accessChanged(); });

  route('GET', '/api/shows', USER, (c) => shows.listFor(c.user));
  route('POST', '/api/shows', USER, async (c) => {
    const body = await c.body();
    if (body.copyFrom && !shows.canUse(c.user, body.copyFrom)) throw new UserError("You don't have access to the show you're copying.", 404);
    return shows.create(c.user, body);
  });
  route('DELETE', '/api/shows/:id', USER, (c) => shows.remove(myShow(c)));
  route('POST', '/api/shows/:id/rotate/:which', USER, (c) => shows.rotate(myShow(c), c.params.which));
  route('GET', '/api/shows/:id/members', USER, (c) => shows.members(myShow(c)));
  route('PUT', '/api/shows/:id/members/:user', USER, (c) => shows.addMember(myShow(c), idOf(c.params.user)));
  route('DELETE', '/api/shows/:id/members/:user', USER, (c) => shows.removeMember(myShow(c), idOf(c.params.user)));

  route('GET', '/api/people', READER, () => library.people());
  route('POST', '/api/people', EDITOR, async (c) => library.savePerson(null, await c.body()));
  route('PUT', '/api/people/:id', EDITOR, async (c) => library.savePerson(idOf(c.params.id), await c.body()));
  route('DELETE', '/api/people/:id', EDITOR, (c) => library.deletePerson(idOf(c.params.id)));

  route('GET', '/api/tracks', READER, () => library.tracks());
  route('GET', '/api/tracks/:id/map', READER, (c) => {
    const row = library.trackSvg(idOf(c.params.id));
    if (!row?.svg) throw new UserError('No map for that track yet.', 404);
    // Addressed by version, so a browser never needs to ask twice.
    const pinned = c.url.searchParams.get('v') === String(row.v);
    send(c.res, 200, row.svg, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': pinned ? 'private, max-age=31536000, immutable' : 'no-store' });
  });
  route('POST', '/api/tracks', EDITOR, async (c) => library.saveTrack(null, await c.body()));
  route('PUT', '/api/tracks/:id', EDITOR, async (c) => library.saveTrack(idOf(c.params.id), await c.body()));
  route('DELETE', '/api/tracks/:id', EDITOR, (c) => library.deleteTrack(idOf(c.params.id)));
  route('GET', '/api/tracks.csv', USER, (c) => send(c.res, 200, library.csv(), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="tracks.csv"' }));
  route('POST', '/api/tracks/facts', EDITOR, () => library.fillAllFacts());
  route('POST', '/api/import/csv', EDITOR, async (c) => library.importCsv((await c.body()).csv));
  route('POST', '/api/import/svg-match', EDITOR, async (c) => library.matchSvgs((await c.body()).items ?? []));
  route('POST', '/api/import/svg', EDITOR, async (c) => library.importSvgs((await c.body()).items));
  route('GET', '/api/import/iracing', EDITOR, () => iracing.status() ?? { idle: true });
  route('POST', '/api/import/iracing', EDITOR, async (c) => iracing.start(await c.body()));
  route('GET', '/api/library/backup', EDITOR, (c) => send(c.res, 200, library.exportAll(), { 'content-disposition': `attachment; filename="maconi-library-${new Date().toISOString().slice(0, 10)}.json"` }));
  route('POST', '/api/library/restore', EDITOR, async (c) => library.importAll(await c.body(250_000_000)));

  // One URL per button, for Stream Deck, Touch Portal, curl and so on. GET is
  // allowed because the simplest of those can only open a web address.
  const trigger = (c) => {
    const show = shows.byControlKey(c.params.key);
    if (!show) throw new UserError('That control link is no longer valid.', 404);
    const { op, g } = c.params;
    if (!['take', 'out', 'toggle', 'update', 'clear'].includes(op)) throw new UserError('Use take, out, toggle, update or clear.', 404);
    shows.command(show.id, op, { g });
  };
  for (const method of ['GET', 'POST']) {
    route(method, '/trigger/:key/:op', OPEN, trigger);
    route(method, '/trigger/:key/:op/:g', OPEN, trigger);
  }

  function allowed(access, c) {
    if (access === OPEN) return true;
    if (access === READER) {
      const key = c.url.searchParams.get('key');
      return !!c.user || (!!key && !!(shows.byOutputKey(key) || shows.byControlKey(key)));
    }
    if (!c.user) return false;
    if (access === ADMIN) return c.user.role === 'admin';
    if (access === EDITOR) return c.user.role !== 'producer';
    return true;
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;

    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(path);
      if (!m) continue;
      const c = {
        req, res, url, user: auth.userFor(cookie(req)),
        params: Object.fromEntries(r.names.map((n, i) => { try { return [n, decodeURIComponent(m[i + 1])]; } catch { return [n, '']; } })),
        body: (limit) => readBody(req, limit),
      };
      if (req.method !== 'GET' && !path.startsWith('/trigger/') && !sameOrigin(req)) throw new UserError('Blocked: this request came from another site. If this server sits behind a proxy, the proxy must pass the original Host header along.', 403);
      if (!allowed(r.access, c)) throw new UserError(c.user ? "Your account isn't allowed to do that. Ask an admin." : 'Sign in to continue.', c.user ? 403 : 401);
      const out = await r.handler(c);
      if (!res.headersSent) send(res, 200, out);
      return;
    }
    if (path.startsWith('/api/') || path.startsWith('/trigger/')) throw new UserError('Not found.', 404);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new UserError('Not found.', 404);

    if (path === '/healthz') return send(res, 200, 'ok');
    if (path === '/favicon.ico') return sendFile(req, res, join(config.root, 'public/icon.svg'));
    for (const [prefix, dir] of mounts) {
      if (!path.startsWith(prefix)) continue;
      let rel;
      try { rel = normalize(decodeURIComponent(path.slice(prefix.length))); } catch { return send(res, 404, 'Not found'); }
      if (rel.startsWith('..') || rel.startsWith(sep) || rel.includes('\0')) return send(res, 404, 'Not found');
      return sendFile(req, res, join(dir, rel));
    }
    if (/^\/o\/[^/]+(\/[^/]+)?$/.test(path)) return page(req, res, 'overlay.html');
    return page(req, res, 'app.html');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!(e instanceof UserError)) console.error(e);
      if (res.headersSent) return res.destroy();
      send(res, e instanceof UserError ? e.status : 500, { error: e instanceof UserError ? e.message : 'Something went wrong on the server. The log has details.' });
    });
  });

  // ------------------------------------------------------------- websocket

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });
  const sockets = new Set();

  /** Work out what a socket may see; also used to re-check it later. */
  function identify(req) {
    const url = new URL(req.url, 'http://localhost');
    const key = url.searchParams.get('key');
    if (url.pathname === '/ws/output') {
      const show = shows.byOutputKey(key);
      return show && { role: 'output', showId: show.id };
    }
    if (url.pathname === '/ws/console') {
      if (key) {
        const show = shows.byControlKey(key);
        return show && { role: 'console', showId: show.id, guest: true };
      }
      if (!sameOrigin(req)) return null;
      const user = auth.userFor(cookie(req));
      const showId = Number(url.searchParams.get('show'));
      return shows.canUse(user, showId) ? { role: 'console', showId } : null;
    }
    return null;
  }

  const say = (ws, msg) => ws.readyState === 1 && ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));

  function outputsFor(showId) {
    return [...sockets].filter((s) => s.who.role === 'output' && s.who.showId === showId)
      .map((s) => ({ obs: !!s.info?.obs, solo: s.info?.solo ?? null, mode: s.info?.mode ?? 'live' }));
  }

  function outputsChanged(showId) {
    const outputs = outputsFor(showId);
    shows.setSources(showId, outputs.filter((o) => o.mode === 'scene' && o.solo).map((o) => o.solo));
    tellConsoles(showId, { t: 'outputs', outputs });
  }

  function broadcast(showId, only) {
    const show = shows.get(showId);
    if (!show) return;
    const now = Date.now();
    let forOutput, forConsole;
    for (const ws of only ? [only] : sockets) {
      if (ws.who.showId !== showId) continue;
      if (ws.who.role === 'output') say(ws, (forOutput ??= JSON.stringify({ t: 'state', build, now, ...shows.outputView(show) })));
      else say(ws, (forConsole ??= JSON.stringify({ t: 'state', build, now, show: shows.consoleView(show), outputs: outputsFor(showId) })));
    }
  }
  const tellConsoles = (showId, msg) => { for (const ws of sockets) if (ws.who.showId === showId && ws.who.role === 'console') say(ws, msg); };

  shows.events.on('change', (id) => broadcast(id));
  shows.events.on('gone', (id) => sockets.forEach((ws) => ws.who.showId === id && ws.close(4404, 'gone')));
  shows.events.on('access', () => sockets.forEach((ws) => { if (!identify(ws.req)) ws.close(4403, 'no access'); }));
  library.events.on('change', () => sockets.forEach((ws) => ws.who.role === 'console' && say(ws, { t: 'library' })));

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    let who = null;
    try { who = identify(req); } catch (e) { console.error(e); }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!who) return ws.close(4403, 'no access');
      Object.assign(ws, { who, req, alive: true });
      sockets.add(ws);
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => {});
      ws.on('close', () => {
        sockets.delete(ws);
        if (who.role === 'output') outputsChanged(who.showId);
      });
      ws.on('message', (raw) => onMessage(ws, raw));
      broadcast(who.showId, ws);
    });
  });

  function onMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (ws.who.role === 'output') {
      if (msg.t === 'hello') {
        ws.info = { obs: !!msg.obs, solo: typeof msg.solo === 'string' ? msg.solo.slice(0, 40) : null, mode: msg.mode === 'scene' ? 'scene' : 'live' };
        outputsChanged(ws.who.showId);
      } else if (msg.t === 'scene') shows.sceneChanged(ws.who.showId, msg.name);
      return;
    }
    if (msg.t !== 'cmd') return;
    try {
      if (!identify(ws.req)) return ws.close(4403, 'no access');
      const result = shows.command(ws.who.showId, msg.op, msg.args && typeof msg.args === 'object' ? msg.args : {});
      say(ws, { t: 'ack', id: msg.id, result });
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      say(ws, { t: 'ack', id: msg.id, error: e instanceof UserError ? e.message : 'Something went wrong on the server.' });
    }
  }

  // Also keeps idle connections open through reverse proxies.
  const heartbeat = setInterval(() => sockets.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  }), 25_000);
  // Browsers can't see pings. This is how a page knows the line is still alive.
  const beat = setInterval(() => sockets.forEach((ws) => say(ws, '{"t":"beat"}')), 8_000);

  return {
    server, auth, library, shows, build,
    listen: () => new Promise((ok, fail) => { server.once('error', fail); server.listen(config.port, config.host, () => ok(server.address().port)); }),
    async close() {
      clearInterval(heartbeat);
      clearInterval(beat);
      shows.flush();
      sockets.forEach((ws) => ws.terminate());
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
      db.close();
    },
  };
}

function fingerprint(dirs) {
  const hash = createHash('sha1');
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else hash.update(name).update(readFileSync(file));
    }
  };
  dirs.forEach(walk);
  return hash.digest('hex').slice(0, 12);
}
