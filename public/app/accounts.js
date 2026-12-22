import { html, useState, useEffect, api, attempt, fail, useApi, copy, confirmThat, Field, Text, Choice, Problem, toast, go } from './ui.js';

const ROLE = { admin: 'Admin', editor: 'Editor', producer: 'Producer' };
const ROLE_NOTE = { admin: 'Every show, the library and this page', editor: 'Their own shows, plus tracks and people', producer: 'Their own shows' };

function AuthPage({ title, intro, children }) {
  return html`<main class="auth"><div class="brand big"><i></i>Maconi<b>Graphics</b></div><h1>${title}</h1>${intro && html`<p>${intro}</p>`}${children}</main>`;
}

function LoginForm({ button, onSubmit, fresh, extra }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return html`<form onSubmit=${async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try { await onSubmit({ name, password }); } catch (err) { setError(err.message); }
      setBusy(false);
    }}>
    ${extra}
    <${Field} label="Name"><${Text} autofocus autocomplete="username" value=${name} onInput=${setName} /><//>
    <${Field} label="Password" hint=${fresh ? 'At least 8 characters' : ''}><input type="password" autocomplete=${fresh ? 'new-password' : 'current-password'} value=${password} onInput=${(e) => setPassword(e.target.value)} /><//>
    ${error && html`<p class="form-error" role="alert">${error}</p>`}
    <button class="primary" disabled=${busy || !name || !password}>${button}</button>
  </form>`;
}

export const Login = ({ onUser }) => html`<${AuthPage} title="Sign in"><${LoginForm} button="Sign in" onSubmit=${async (b) => onUser((await api('POST', '/api/login', b)).user)} /><//>`;

export function FirstRun({ onUser }) {
  const [code, setCode] = useState(new URLSearchParams(location.search).get('code') ?? '');
  return html`<${AuthPage} title="Create your admin account" intro="This happens once. After that you invite everyone else.">
    <${LoginForm} fresh button="Create account" onSubmit=${async (b) => { const { user } = await api('POST', '/api/setup', { ...b, code: code.trim() }); go('/'); onUser(user); }}
      extra=${html`<${Field} label="Setup code" hint="Printed in the server log when it starts"><${Text} value=${code} onInput=${setCode} /><//>`} /><//>`;
}

export function AcceptInvite({ token, onUser }) {
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('GET', `/api/invites/check/${encodeURIComponent(token)}`).then(setInvite, setError); }, []);
  if (error) return html`<${AuthPage} title="That invite won't work" intro=${error.message}><a class="button" href="/">Go to sign in</a><//>`;
  if (!invite) return null;
  return html`<${AuthPage} title="Join Maconi Graphics" intro="Pick a name and password, and you're in.">
    <${LoginForm} fresh button="Join" onSubmit=${async (b) => { const { user } = await api('POST', '/api/invites/accept', { ...b, token }); go('/'); onUser(user); }} /><//>`;
}

export function TeamPage({ me }) {
  const users = useApi('/api/users');
  const invites = useApi('/api/invites');
  const shows = useApi('/api/shows');
  const [role, setRole] = useState('producer');
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState('');
  const [link, setLink] = useState(null);
  if (users.error) return html`<${Problem} error=${users.error} retry=${users.reload} />`;
  const invite = async (e) => {
    e.preventDefault();
    try {
      const { token } = await api('POST', '/api/invites', { role, shows: picked, note });
      setLink(`${location.origin}/invite/${token}`);
      setNote('');
      invites.reload();
    } catch (err) { fail(err); }
  };
  return html`<div class="page narrow">
    <div class="page-head"><div><h1>Team</h1><p>Send someone a link and they're running graphics from their own OBS. Nothing to install, nothing to re-send.</p></div></div>
    <section class="card"><h2>Invite someone</h2>
      <form onSubmit=${invite}>
        <${Field} label="Who is it for? (only you see this)"><${Text} value=${note} onInput=${setNote} /><//>
        <div class="field"><span class="field-label">They can use</span><${Choice} label="Role" value=${role} options=${Object.entries(ROLE)} onChange=${setRole} /><span class="hint">${ROLE_NOTE[role]}</span></div>
        ${role !== 'admin' && shows.data?.length > 0 && html`<div class="field"><span class="field-label">Give them these shows</span><div class="chips">${shows.data.map((s) => html`<button key=${s.id} type="button" aria-pressed=${picked.includes(s.id)} onClick=${() => setPicked(picked.includes(s.id) ? picked.filter((x) => x !== s.id) : [...picked, s.id])}>${s.name}</button>`)}</div><span class="hint">They can also make their own.</span></div>`}
        <button class="primary">Create invite link</button>
      </form>
      ${link && html`<div class="obs-link"><code>${link}</code><button onClick=${() => copy(link, 'Invite')}>Copy</button></div><p class="hint">Works once, for 14 days. It won't be shown again.</p>`}
      ${invites.data?.length > 0 && html`<h3>Waiting to be used</h3><ul class="people-list">${invites.data.map((i) => html`<li key=${i.id}><span>${i.note || 'No name'} <small>${ROLE[i.role]}, until ${new Date(i.expires).toLocaleDateString()}</small></span><button class="quiet" onClick=${async () => { await attempt(() => api('DELETE', `/api/invites/${i.id}`)); invites.reload(); }}>Cancel</button></li>`)}</ul>`}
    </section>
    <section class="card"><h2>Accounts</h2><ul class="people-list">${(users.data ?? []).map((u) => html`<li key=${u.id}><span>${u.name}${u.id === me.id ? ' (you)' : ''}</span>
      <select aria-label=${`Role for ${u.name}`} value=${u.role} onChange=${async (e) => { const next = e.target.value; if (!(await attempt(() => api('PUT', `/api/users/${u.id}`, { role: next }), 'Role changed'))) e.target.value = u.role; users.reload(); }}>${Object.entries(ROLE).map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select>
      ${u.id !== me.id && html`<button class="quiet" onClick=${async () => { if (await confirmThat(`Remove ${u.name}?`, "They're signed out straight away. Shows they made stay.", 'Remove')) { await attempt(() => api('DELETE', `/api/users/${u.id}`)); users.reload(); } }}>Remove</button>`}</li>`)}</ul></section>
  </div>`;
}

export function AccountPage({ me }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  return html`<div class="page narrow"><div class="page-head"><div><h1>${me.name}</h1><p>${ROLE[me.role]}. ${ROLE_NOTE[me.role]}.</p></div></div>
    <section class="card"><h2>Change password</h2><form onSubmit=${async (e) => { e.preventDefault(); if (await attempt(() => api('POST', '/api/password', { current, next }))) { setCurrent(''); setNext(''); toast('Password changed. Other devices are signed out.'); } }}>
      <${Field} label="Current password"><input type="password" autocomplete="current-password" value=${current} onInput=${(e) => setCurrent(e.target.value)} /><//>
      <${Field} label="New password" hint="At least 8 characters"><input type="password" autocomplete="new-password" value=${next} onInput=${(e) => setNext(e.target.value)} /><//>
      <button class="primary" disabled=${!current || !next}>Change password</button></form></section></div>`;
}
