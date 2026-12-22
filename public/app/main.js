import { html, render, useState, useEffect, useRef, api, fail, useApi, useRoute, go, Link, Toasts, Confirmer, Dialog, Field, Text, Menu, Problem, setGuestKey } from './ui.js';
import { useShow } from './live.js';
import { Console } from './console.js';
import { ShowSetup } from './setup.js';
import { TracksPage, PeoplePage } from './library.js';
import { Login, FirstRun, AcceptInvite, TeamPage, AccountPage } from './accounts.js';

const Brand = () => html`<${Link} to="/" class="brand"><i></i>Maconi<b>Graphics</b><//>`;

function TopBar({ me, route, onSignOut, children }) {
  const at = (p) => (route === p ? 'page' : undefined);
  return html`<header class="topbar"><${Brand} />${children}
    <span class="spacer"></span>
    <nav aria-label="Main"><${Link} to="/" aria-current=${at('/')}>Shows<//><${Link} to="/tracks" aria-current=${at('/tracks')}>Tracks<//><${Link} to="/people" aria-current=${at('/people')}>People<//>${me.role === 'admin' && html`<${Link} to="/team" aria-current=${at('/team')}>Team<//>`}</nav>
    <${Menu} label=${me.name} cls="quiet" align="right">${(close) => html`<button class="menu-item" onClick=${() => { close(); go('/account'); }}>Account</button><button class="menu-item" onClick=${onSignOut}>Sign out</button>`}<//>
  </header>`;
}

function ShowsPage() {
  const { data, error, reload } = useApi('/api/shows');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  if (error && !data) return html`<${Problem} error=${error} retry=${reload} />`;
  if (!data) return null;
  const create = async (e) => {
    e.preventDefault();
    try { const { id } = await api('POST', '/api/shows', { name, copyFrom: Number(from) || undefined }); go(`/show/${id}`); } catch (err) { fail(err); }
  };
  return html`<div class="page"><div class="page-head"><div><h1>Shows</h1><p>One for each series you broadcast. Each has its own output, look and saved setups.</p></div><button class="primary" onClick=${() => setAdding(true)}>New show</button></div>
    ${data.length ? html`<ul class="show-grid">${data.map((s) => html`<li key=${s.id}><${Link} to=${`/show/${s.id}`} style=${`--show:${s.accent}`}><strong>${s.name}</strong><span class=${s.onAir.length ? 'tally' : ''}>${s.onAir.length ? `On air: ${s.onAir.join(', ')}` : 'Nothing on air'}</span><//></li>`)}</ul>`
      : html`<div class="empty-note">No shows yet. <button class="link" onClick=${() => setAdding(true)}>Make your first one</button></div>`}
    ${adding && html`<${Dialog} title="New show" onClose=${() => setAdding(false)}><form onSubmit=${create}>
      <${Field} label="Name"><${Text} autofocus placeholder="Maconi ARCA" value=${name} onInput=${setName} /><//>
      ${data.length > 0 && html`<${Field} label="Start from"><select value=${from} onChange=${(e) => setFrom(e.target.value)}><option value="">The standard set of graphics</option>${data.map((s) => html`<option key=${s.id} value=${s.id}>A copy of ${s.name}</option>`)}</select><//>`}
      <button class="primary" disabled=${!name.trim()}>Create show</button></form><//>`}
  </div>`;
}

function useNarrow() {
  const q = useRef(matchMedia('(max-width: 720px)')).current;
  const [narrow, set] = useState(q.matches);
  useEffect(() => { const on = () => set(q.matches); q.addEventListener('change', on); return () => q.removeEventListener('change', on); }, []);
  return narrow;
}

function Show({ id, tab, me, base, bar }) {
  const live = useShow(id);
  const { show, status, outputs, stale } = live;
  const narrow = useNarrow();
  useEffect(() => { document.title = show ? `${show.name} · Maconi Graphics` : 'Maconi Graphics'; }, [show?.name]);
  const inside = show && html`<div class="show-bar"><strong class="show-name">${show.name}</strong>
    <nav aria-label="Show"><${Link} to=${base} aria-current=${tab === 'console' ? 'page' : undefined}>Console<//><${Link} to=${`${base}/setup`} aria-current=${tab === 'setup' ? 'page' : undefined}>Setup<//></nav>
    <${Link} to=${`${base}/setup`} class=${`outputs ${outputs.length ? 'good' : ''}`} title="Browser sources connected to this show">${outputs.length ? `${outputs.length} output${outputs.length > 1 ? 's' : ''}` : 'No output'}<//></div>`;
  return html`${bar(inside)}
    ${status === 'lost' && html`<div class="banner bad" role="alert">Lost the connection. Reconnecting… Whatever is on air stays up, and what you type is kept.</div>`}
    ${stale && html`<div class="banner">The app has been updated. <button class="link" onClick=${() => location.reload()}>Reload</button> when you have a moment.</div>`}
    ${status === 'denied' ? html`<div class="empty-note">This show isn't available. It may have been deleted, or your access may have changed. ${me && html`<${Link} to="/">See your shows<//>`}</div>`
      : !show ? html`<div class="empty-note">Connecting…</div>`
      : tab === 'setup' ? html`<${ShowSetup} live=${live} me=${me} />` : html`<${Console} live=${live} compact=${narrow} />`}`;
}

function App() {
  const route = useRoute();
  const [session, setSession] = useState(null);
  const [error, setError] = useState(null);
  const guest = /^\/control\/([^/]+)(\/setup)?$/.exec(route);
  const load = () => api('GET', '/api/me').then((s) => { setSession(s); setError(null); }, setError);
  useEffect(() => {
    if (guest) return;
    load();
    addEventListener('signed-out', load);
    return () => removeEventListener('signed-out', load);
  }, [!!guest]);

  if (guest) {
    setGuestKey(decodeURIComponent(guest[1]));
    return html`<${Show} id="guest" tab=${guest[2] ? 'setup' : 'console'} base=${`/control/${guest[1]}`} bar=${(inside) => html`<header class="topbar guest">${inside}</header>`} />`;
  }
  if (error) return html`<${Problem} error=${error} retry=${load} />`;
  if (!session) return null;
  const onUser = (user) => setSession({ ...session, user, needsSetup: false });
  if (session.needsSetup) return html`<${FirstRun} onUser=${onUser} />`;
  const invite = /^\/invite\/([^/]+)$/.exec(route);
  if (invite) return html`<${AcceptInvite} token=${invite[1]} onUser=${onUser} />`;
  const me = session.user;
  if (!me) return html`<${Login} onUser=${onUser} />`;

  const signOut = async () => { try { await api('POST', '/api/logout'); } catch (e) { return fail(e); } go('/'); setSession({ ...session, user: null }); };
  const bar = (inside) => html`<${TopBar} me=${me} route=${route} onSignOut=${signOut}>${inside}<//>`;
  const show = /^\/show\/(\d+)(\/setup)?$/.exec(route);
  if (show) return html`<${Show} key=${show[1]} id=${Number(show[1])} tab=${show[2] ? 'setup' : 'console'} me=${me} base=${`/show/${show[1]}`} bar=${bar} />`;
  const pages = { '/': ShowsPage, '/tracks': TracksPage, '/people': PeoplePage, '/team': me.role === 'admin' && TeamPage, '/account': AccountPage };
  const Page = pages[route];
  document.title = 'Maconi Graphics';
  return html`${bar()}${Page ? html`<${Page} me=${me} />` : html`<div class="empty-note">Nothing here. <${Link} to="/">See your shows<//></div>`}`;
}

render(html`<${App} /><${Toasts} /><${Confirmer} />`, document.getElementById('app'));
