import { html, render, useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from '/vendor/htm/standalone.module.js';
import { getAgain } from '/assets/link.js';

export { html, render, useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect };

// Set when the console was opened with a control link instead of an account.
let guestKey = null;
export const setGuestKey = (k) => { guestKey = k; };
export const getGuestKey = () => guestKey;

export async function api(method, path, body) {
  const url = guestKey ? `${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(guestKey)}` : path;
  let res;
  try {
    res = method === 'GET' ? await getAgain(url) : await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !guestKey && path !== '/api/login') signedOut();
  if (!res.ok) throw Object.assign(new Error(data.error || `The server answered with an error (${res.status}).`), { status: res.status });
  return data;
}

/** Ask the app to check whether this browser is still signed in. */
export const signedOut = () => dispatchEvent(new Event('signed-out'));

// ---------------------------------------------------------------- routing

export function go(path) {
  history.pushState(null, '', path);
  dispatchEvent(new Event('route'));
}
export function useRoute() {
  const [path, set] = useState(location.pathname);
  useEffect(() => {
    const on = () => set(location.pathname);
    addEventListener('popstate', on);
    addEventListener('route', on);
    return () => { removeEventListener('popstate', on); removeEventListener('route', on); };
  }, []);
  return path;
}
export const Link = ({ to, children, ...rest }) => html`<a href=${to} ...${rest} onClick=${(e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(to);
}}>${children}</a>`;

// ----------------------------------------------------------------- toasts

let pushToast = () => {};
export const toast = (text, opts = {}) => pushToast({ text, ...opts, id: Math.random() });
export const fail = (e) => toast(e.message, { bad: true });
/** Run something and report failure; resolves to undefined when it failed. */
export const attempt = async (fn, ok) => {
  try {
    const out = await fn();
    if (ok) toast(ok);
    return out ?? true;
  } catch (e) { fail(e); return undefined; }
};
export function Toasts() {
  const [list, set] = useState([]);
  const ref = useRef();
  // Open dialogs cover everything else, so go back on top of them each time.
  useEffect(() => {
    if (!ref.current.showPopover) return;
    if (ref.current.matches(':popover-open')) ref.current.hidePopover();
    if (list.length) ref.current.showPopover();
  }, [list]);
  pushToast = (t) => {
    set((l) => [...l.slice(-3), t]);
    setTimeout(() => set((l) => l.filter((x) => x.id !== t.id)), t.bad ? 8000 : t.action ? 7000 : 3000);
  };
  return html`<div class="toasts" role="status" popover="manual" ref=${ref}>${list.map((t) => html`<div key=${t.id} class=${`toast ${t.bad ? 'bad' : ''}`}>
    <span>${t.text}</span>
    ${t.action && html`<button class="link" onClick=${() => { t.action.run(); set((l) => l.filter((x) => x.id !== t.id)); }}>${t.action.label}</button>`}
  </div>`)}</div>`;
}

// ---------------------------------------------------------------- dialogs

export function Dialog({ title, onClose, children, wide, foot }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
    ref.current.querySelector('[autofocus]')?.focus();
  }, []);
  return html`<dialog ref=${ref} class=${wide ? 'wide' : ''} onCancel=${(e) => { e.preventDefault(); onClose(); }}
      onMouseDown=${(e) => e.target === ref.current && onClose()}>
    <div class="dialog">
      <header><h2>${title}</h2><button class="icon" aria-label="Close" onClick=${onClose}>✕</button></header>
      <div class="dialog-body">${children}</div>
      ${foot && html`<footer>${foot}</footer>`}
    </div>
  </dialog>`;
}

let askConfirm = () => {};
export const confirmThat = (title, detail, action) => new Promise((done) => askConfirm({ title, detail, action, done }));
export function Confirmer() {
  const [q, set] = useState(null);
  askConfirm = set;
  if (!q) return null;
  const end = (v) => { q.done(v); set(null); };
  return html`<${Dialog} title=${q.title} onClose=${() => end(false)} foot=${html`
    <button onClick=${() => end(false)}>Cancel</button><button class="danger" autofocus onClick=${() => end(true)}>${q.action}</button>`}>
    <p>${q.detail}</p>
  <//>`;
}

/** A button that opens a small panel, closing on outside click or Escape. */
export function Menu({ label, children, cls = '', align = 'left', title }) {
  const [open, set] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return;
    const away = (e) => !ref.current?.contains(e.target) && set(false);
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); set(false); } };
    addEventListener('pointerdown', away);
    addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc, true); };
  }, [open]);
  return html`<div class="menu" ref=${ref}>
    <button class=${cls} title=${title} aria-label=${title} aria-expanded=${open} onClick=${() => set(!open)}>${label}</button>
    ${open && html`<div class=${`menu-panel ${align}`}>${children(() => set(false))}</div>`}
  </div>`;
}

// ------------------------------------------------------------------ forms

export const Field = ({ label, hint, children, cls = '' }) => html`<label class=${`field ${cls}`}><span class="field-label">${label}</span>${children}${hint && html`<span class="hint">${hint}</span>`}</label>`;
export const Check = ({ label, checked, onChange }) => html`<label class="check"><input type="checkbox" checked=${checked} onChange=${(e) => onChange(e.target.checked)} /><span>${label}</span></label>`;
export const Choice = ({ value, options, onChange, label }) => html`<div class="choice" role="radiogroup" aria-label=${label}>
  ${options.map(([v, text]) => html`<button type="button" key=${v} role="radio" aria-checked=${v === value} onClick=${() => onChange(v)}>${text}</button>`)}</div>`;

/** Text box that keeps what's being typed even if a slower update arrives. */
export function Text({ value, onInput, ...rest }) {
  return html`<input type="text" ...${rest} value=${value ?? ''} onInput=${(e) => onInput(e.target.value)} />`;
}
/** Number box: commits as you type, or with `lazy` only once you've finished. */
export function Num({ value, onChange, min, max, step = 1, lazy, ...rest }) {
  const [draft, set] = useState(null);
  const commit = (raw) => {
    const n = parseFloat(raw);
    if (Number.isFinite(n)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
  };
  return html`<input type="number" inputmode="decimal" ...${rest} min=${min} max=${max} step=${step} value=${draft ?? value ?? ''}
    onInput=${(e) => { set(e.target.value); if (!lazy) commit(e.target.value); }}
    onChange=${(e) => lazy && commit(e.target.value)} onBlur=${() => set(null)} />`;
}

export async function copy(text, what = 'Link') {
  try { await navigator.clipboard.writeText(text); }
  catch {
    // Clipboard access needs https; OBS docks and plain-http servers lack it.
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  toast(`${what} copied`);
}

export const readFile = (file) => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => no(new Error(`Couldn't read ${file.name}.`));
  r.readAsText(file);
});

/** Excel saves plain CSV in the old Windows encoding, not UTF-8. */
export async function readSheet(file) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** Load something from the API, reloading when `deps` change. */
export function useApi(path, deps = []) {
  const [state, set] = useState({ data: null, error: null });
  const load = useCallback(() => api('GET', path).then((data) => set({ data, error: null }), (error) => set((s) => ({ ...s, error }))), [path]);
  useEffect(() => { load(); }, [path, ...deps]);
  return { ...state, reload: load };
}

export const Problem = ({ error, retry }) => html`<div class="problem"><p>${error.message}</p>${retry && html`<button onClick=${retry}>Try again</button>`}</div>`;
