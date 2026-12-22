// A WebSocket that reconnects by itself. The server sends a beat every few
// seconds, so silence means the line is dead even if the browser never noticed
// (a router reboot, a laptop waking up).
const SILENCE = 20_000;
const ANSWER = 8_000; // a new connection hears from the server at once, or not at all

/**
 * GET that gives up on a connection that died quietly and tries a fresh one.
 * Browsers happily reuse an old connection the network has since forgotten.
 */
export async function getAgain(url, tries = 3) {
  for (;;) {
    try { return await fetch(url, { signal: AbortSignal.timeout(6000) }); } catch (e) { if (!--tries) throw e; }
  }
}

/**
 * @param url address, or a function returning it
 * @param on { open(), message(msg), lost(), denied() }
 */
export function openLink(url, on) {
  let ws = null;
  let retry = 0;
  let timer = null;
  let heard = 0;
  let stopped = false;

  const later = (ms) => { clearTimeout(timer); timer = setTimeout(connect, ms); };

  function connect() {
    const mine = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${url}`);
    ws = mine;
    let since = Date.now();
    let over = false;
    let limit = ANSWER;
    const end = (denied) => {
      if (over) return;
      over = true;
      clearInterval(watch);
      if (stopped) return;
      if (denied) { on.denied(); return later(30_000); }
      on.lost();
      later(Math.min(5000, 300 * 2 ** retry++) * (0.7 + Math.random() * 0.6));
    };
    const watch = setInterval(() => {
      if (Date.now() - since < limit) return;
      // Closing a dead line can take minutes to be confirmed, so don't wait for it.
      end(false);
      mine.close();
    }, 2000);
    mine.onopen = () => { if (!over) on.open(); };
    mine.onmessage = (e) => {
      if (over) return;
      retry = 0;
      limit = SILENCE;
      heard = since = Date.now();
      const msg = JSON.parse(e.data);
      if (msg.t !== 'beat') on.message(msg);
    };
    mine.onclose = (e) => end(e.code === 4403 || e.code === 4404);
  }
  connect();

  return {
    /** When the server was last heard from, on this connection or an earlier one. */
    get heard() { return heard; },
    send(msg) {
      if (ws.readyState !== 1) return false;
      ws.send(JSON.stringify(msg));
      return true;
    },
    close() { stopped = true; clearTimeout(timer); ws.close(); },
  };
}
