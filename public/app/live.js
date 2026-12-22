import { useState, useEffect, useRef, useCallback, getGuestKey, fail, signedOut } from './ui.js';
import { openLink } from '/assets/link.js';

const offline = (text) => Object.assign(new Error(text), { offline: true });

/**
 * Live link to one show. Returns the latest state, plus:
 *   send(op, args)      resolves with the result or rejects with a readable message
 *   edit(id, patch)     change a draft: shows at once, syncs in the background
 *   draftOf(graphic)    the draft including anything not sent yet
 *   flush()             send waiting edits now; resolves when they've landed
 * Edits survive a lost connection, and always arrive before a later command.
 */
export function useShow(showId) {
  const [state, setState] = useState({ show: null, outputs: [], status: 'connecting' });
  const [library, setLibrary] = useState(0);
  const [, redraw] = useState(0);
  const c = useRef({ link: null, up: false, waiting: new Map(), next: 1, offset: 0, edits: new Map(), timer: null }).current;

  const raw = (op, args) => new Promise((ok, no) => {
    const id = c.next++;
    if (!c.up || !c.link.send({ t: 'cmd', id, op, args })) return no(offline('Not connected right now. Trying to reconnect.'));
    c.waiting.set(id, { ok, no });
  });

  const flush = useCallback(() => {
    clearTimeout(c.timer);
    if (!c.up) return Promise.resolve();
    const sent = [];
    for (const [g, e] of c.edits) {
      if (!e.unsent) continue;
      const data = e.unsent;
      e.unsent = null;
      e.sending++;
      sent.push(raw('draft', { g, data })
        .catch((err) => { if (err.offline) e.unsent = { ...data, ...e.unsent }; else fail(err); })
        .then(() => {
          e.sending--;
          if (e.sending || e.unsent) return;
          c.edits.delete(g);
          redraw((n) => n + 1);
        }));
    }
    return Promise.all(sent);
  }, []);

  const send = useCallback((op, args) => { flush(); return raw(op, args); }, []);

  const edit = useCallback((g, data) => {
    if (!c.edits.has(g)) c.edits.set(g, { local: {}, unsent: null, sending: 0 });
    const e = c.edits.get(g);
    e.local = { ...e.local, ...data };
    e.unsent = { ...e.unsent, ...data };
    redraw((n) => n + 1);
    clearTimeout(c.timer);
    c.timer = setTimeout(flush, 120);
  }, []);

  useEffect(() => {
    const drop = () => {
      c.up = false;
      c.waiting.forEach((w) => w.no(offline('Lost the connection before that went through.')));
      c.waiting.clear();
    };
    c.link = openLink(`/ws/console?${getGuestKey() ? `key=${encodeURIComponent(getGuestKey())}` : `show=${showId}`}`, {
      open() {},
      message(m) {
        if (m.t === 'state') {
          c.offset = m.now - Date.now();
          c.build ??= m.build;
          setState({ show: m.show, outputs: m.outputs, status: 'live', stale: m.build !== c.build });
          if (!c.up) {
            c.up = true;
            // The library may have changed while nobody was listening.
            setLibrary((n) => n + 1);
            flush();
          }
        } else if (m.t === 'outputs') setState((s) => ({ ...s, outputs: m.outputs }));
        else if (m.t === 'library') setLibrary((n) => n + 1);
        else if (m.t === 'ack') {
          const w = c.waiting.get(m.id);
          c.waiting.delete(m.id);
          if (m.error) w?.no(new Error(m.error));
          else w?.ok(m.result);
        }
      },
      lost() { drop(); setState((s) => ({ ...s, status: s.show ? 'lost' : 'connecting' })); },
      denied() { drop(); setState((s) => ({ ...s, show: null, status: 'denied' })); signedOut(); },
    });
    return () => { flush(); drop(); c.link.close(); };
  }, [showId]);

  const draftOf = (g) => (c.edits.has(g.id) ? { ...g.draft, ...c.edits.get(g.id).local } : g.draft);
  return { ...state, library, send, edit, flush, draftOf, editing: (id) => c.edits.has(id), serverNow: () => Date.now() + c.offset };
}
