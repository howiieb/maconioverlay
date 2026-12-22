import { useState, useEffect, useRef, useCallback, getGuestKey } from './ui.js';

/**
 * Live link to one show. Returns the latest state, plus `send(op, args)`
 * which resolves with the result or rejects with a readable message.
 */
export function useShow(showId) {
  const [state, setState] = useState({ show: null, outputs: [], status: 'connecting' });
  const [library, setLibrary] = useState(0);
  const conn = useRef({ ws: null, waiting: new Map(), next: 1, offset: 0 });

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let timer;
    const c = conn.current;
    const connect = () => {
      const q = getGuestKey() ? `key=${encodeURIComponent(getGuestKey())}` : `show=${showId}`;
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/console?${q}`);
      c.ws = ws;
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'state') {
          retry = 0;
          c.offset = m.now - Date.now();
          c.build ??= m.build;
          setState({ show: m.show, outputs: m.outputs, status: 'live', stale: m.build !== c.build });
        } else if (m.t === 'outputs') setState((s) => ({ ...s, outputs: m.outputs }));
        else if (m.t === 'library') setLibrary((n) => n + 1);
        else if (m.t === 'ack') {
          const w = c.waiting.get(m.id);
          c.waiting.delete(m.id);
          if (m.error) w?.no(new Error(m.error));
          else w?.ok(m.result);
        }
      };
      ws.onclose = (e) => {
        c.waiting.forEach((w) => w.no(new Error('Lost the connection before that went through.')));
        c.waiting.clear();
        if (stopped) return;
        if (e.code === 4403 || e.code === 4404) return setState((s) => ({ ...s, show: null, status: 'denied' }));
        setState((s) => ({ ...s, status: s.show ? 'lost' : 'connecting' }));
        timer = setTimeout(connect, Math.min(5000, 300 * 2 ** retry++));
      };
    };
    connect();
    return () => { stopped = true; clearTimeout(timer); c.ws?.close(); };
  }, [showId]);

  const send = useCallback((op, args) => new Promise((ok, no) => {
    const c = conn.current;
    if (c.ws?.readyState !== 1) return no(new Error('Not connected right now. Trying to reconnect.'));
    const id = c.next++;
    c.waiting.set(id, { ok, no });
    c.ws.send(JSON.stringify({ t: 'cmd', id, op, args }));
  }), []);

  return { ...state, library, send, serverNow: () => Date.now() + conn.current.offset };
}

/** Local copy of a draft that types instantly and syncs in the background. */
export function useDraft(graphic, send, onError) {
  const [local, setLocal] = useState(null);
  const s = useRef({ patch: null, timer: null, inFlight: 0 }).current;

  const flush = useCallback(async () => {
    clearTimeout(s.timer);
    if (!s.patch) return;
    const data = s.patch;
    s.patch = null;
    s.inFlight++;
    try { await send('draft', { g: graphic.id, data }); } catch (e) { onError(e); }
    s.inFlight--;
    if (!s.inFlight && !s.patch) setLocal(null);
  }, [graphic.id]);

  useEffect(() => () => { flush(); }, [graphic.id]);

  const edit = (data) => {
    setLocal((l) => ({ ...(l ?? graphic.draft), ...data }));
    s.patch = { ...s.patch, ...data };
    clearTimeout(s.timer);
    s.timer = setTimeout(flush, 120);
  };
  return { draft: local ?? graphic.draft, edit, flush };
}
