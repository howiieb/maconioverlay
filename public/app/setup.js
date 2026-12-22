import { html, useState, useEffect, api, attempt, copy, confirmThat, go, useApi, Check, Choice, Field, Text, getGuestKey, fail } from './ui.js';
import { FONTS, MOTIONS, DEFAULT_THEME } from '/shared/graphics.js';

const outputUrl = (show, g, scene) => `${location.origin}/o/${show.outputKey}${g ? `/${encodeURIComponent(g.id)}` : ''}${scene ? '?mode=scene' : ''}`;

/** A link OBS turns into a correctly sized browser source when dropped on it. */
function ObsLink({ url, name, primary }) {
  const u = new URL(url);
  u.searchParams.set('layer-name', name);
  u.searchParams.set('layer-width', '1920');
  u.searchParams.set('layer-height', '1080');
  // OBS shows a "+" in the name as a plus sign, not a space.
  const href = u.href.replaceAll('+', '%20');
  return html`<div class="obs-link">
    <a class=${`grab ${primary ? 'primary' : ''}`} href=${href} draggable="true" title="Drag this into OBS" onClick=${(e) => { e.preventDefault(); copy(url, name); }}>${name}</a>
    <code>${url}</code>
    <button onClick=${() => copy(url, name)}>Copy</button>
  </div>`;
}

function Look({ show, act }) {
  const { theme } = show;
  const set = (patch) => act('theme', { theme: patch });
  const colour = (key, label) => html`<${Field} label=${label}><span class="colour"><input type="color" value=${theme[key]} onChange=${(e) => set({ [key]: e.target.value })} /><code>${theme[key]}</code></span><//>`;
  return html`<section class="card">
    <h2>Look</h2>
    <p>Applies to every graphic in this show, on air included.</p>
    <div class="triple">${colour('accent', 'Accent')}${colour('panel', 'Panel')}${colour('text', 'Text')}</div>
    <div class="pair">
      <${Field} label="Typeface" hint=${theme.font === 'industry' ? 'Industry only appears on computers that have it installed. Everyone else gets Barlow Condensed.' : theme.font === 'barlow' ? 'Served by this app, so it looks the same for everyone.' : 'Comes from the computer running OBS.'}>
        <select value=${theme.font} onChange=${(e) => set({ font: e.target.value })}>${Object.entries(FONTS).map(([k, f]) => html`<option key=${k} value=${k}>${f.label}</option>`)}</select><//>
      <${Field} label=${`Lean (${theme.skew}°)`}><input type="range" min="0" max="20" value=${theme.skew} onChange=${(e) => set({ skew: Number(e.target.value) })} /><//>
    </div>
    <div class="pair">
      <div class="field"><span class="field-label">Animation</span><${Choice} label="Animation" value=${theme.motion} options=${Object.entries(MOTIONS)} onChange=${(motion) => set({ motion })} /></div>
      <${Field} label=${`Speed (${theme.speed}×)`}><input type="range" min="0.5" max="2" step="0.25" value=${theme.speed} onChange=${(e) => set({ speed: Number(e.target.value) })} /><//>
    </div>
    <button class="quiet" onClick=${() => set(DEFAULT_THEME)}>Back to Maconi yellow and black</button>
  </section>`;
}

function Scenes({ show, act }) {
  const save = (scenes) => act('scenes', { scenes });
  const set = (i, patch) => save(show.scenes.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  return html`<section class="card">
    <h2>Follow OBS scenes</h2>
    <p>Put graphics on or off air when OBS changes scene. The output reports scene changes by itself; there's nothing to install.</p>
    ${show.scenes.map((s, i) => html`<div class="scene" key=${i}>
      <div class="scene-head">
        <label>When OBS switches to <input type="text" list="obs-scenes" placeholder="Scene name" aria-label="Scene name" value=${s.scene} onChange=${(e) => set(i, { scene: e.target.value })} /></label>
        <button class="icon" aria-label="Remove rule" title="Remove" onClick=${() => save(show.scenes.filter((_, n) => n !== i))}>✕</button>
      </div>
      <div class="chips" aria-label="Graphics to take">${show.graphics.map((g) => html`<button key=${g.id} type="button" aria-pressed=${s.take.includes(g.id)} onClick=${() => set(i, { take: s.take.includes(g.id) ? s.take.filter((x) => x !== g.id) : [...s.take, g.id] })}>${g.name}</button>`)}</div>
      <${Check} label="Take everything else out" checked=${s.clear} onChange=${(clear) => set(i, { clear })} />
    </div>`)}
    <datalist id="obs-scenes">${show.knownScenes.map((n) => html`<option value=${n} />`)}</datalist>
    <div class="row-wrap">
      <button onClick=${() => save([...show.scenes, { scene: '', take: [], clear: true }])}>Add a scene</button>
      ${show.scenes.length > 0 && html`<${Check} label="Follow scenes" checked=${show.automation} onChange=${(automation) => act('scenes', { automation })} />`}
    </div>
    <p class="hint">${show.knownScenes.length ? `Scenes seen so far: ${show.knownScenes.join(', ')}` : 'Scene names appear as suggestions once OBS has switched to them with the output loaded.'}</p>
  </section>`;
}

function Access({ show, me }) {
  const members = useApi(`/api/shows/${show.id}/members`);
  const users = useApi('/api/users');
  const change = async (method, id) => { if (await attempt(() => api(method, `/api/shows/${show.id}/members/${id}`))) members.reload(); };
  const ids = new Set((members.data ?? []).map((m) => m.id));
  const others = (users.data ?? []).filter((u) => !ids.has(u.id));
  return html`<section class="card">
    <h2>Who can run this show</h2>
    <ul class="people-list">${(members.data ?? []).map((m) => html`<li key=${m.id}><span>${m.name}${m.id === me.id ? ' (you)' : ''}</span><button class="quiet" onClick=${async () => {
      if (m.id === me.id && !(await confirmThat('Leave this show?', me.role === 'admin' ? "You'll still see it, because admins see every show." : "You won't be able to open it again unless someone adds you back.", 'Leave'))) return;
      await change('DELETE', m.id);
    }}>Remove</button></li>`)}</ul>
    ${others.length > 0 && html`<select aria-label="Add someone" value="" onChange=${(e) => { const id = e.target.value; e.target.value = ''; if (id) change('PUT', id); }}><option value="">Add someone…</option>${others.map((u) => html`<option key=${u.id} value=${u.id}>${u.name}</option>`)}</select>`}
    <p class="hint">Admins can open every show.</p>
  </section>`;
}

export function ShowSetup({ live, me }) {
  const { show, outputs, send } = live;
  const act = (op, args) => attempt(() => send(op, args));
  const [name, setName] = useState(show.name);
  useEffect(() => setName(show.name), [show.name]);
  const guest = !!getGuestKey();
  const trigger = (path) => `${location.origin}/trigger/${show.controlKey}/${path}`;
  const rotate = async (which, title, detail) => {
    if (await confirmThat(title, detail, 'Replace link')) await attempt(() => api('POST', `/api/shows/${show.id}/rotate/${which}`), 'New link ready');
  };
  const inObs = outputs.filter((o) => o.obs).length;

  return html`<div class="page setup">
    <section class="card">
      <h2>Add to OBS</h2>
      <p>Drag this into OBS, or add a Browser source at 1920 × 1080 with the address. Put it above everything else, in every scene, and leave “Shutdown source when not visible” and “Refresh browser when scene becomes active” off.</p>
      <${ObsLink} primary url=${outputUrl(show)} name=${`${show.name} graphics`} />
      <p class=${`status-line ${outputs.length ? 'good' : ''}`}>${outputs.length ? `${outputs.length} output${outputs.length > 1 ? 's' : ''} connected${inObs ? `, ${inObs} in OBS` : ' (none inside OBS yet)'}` : 'No output connected yet'}</p>
      <h3>Run the console inside OBS</h3>
      <p>In OBS choose Docks, then Custom Browser Docks, and paste this. It signs itself in.</p>
      <div class="obs-link"><code>${`${location.origin}/control/${show.controlKey}`}</code><button onClick=${() => copy(`${location.origin}/control/${show.controlKey}`, 'Dock link')}>Copy</button></div>
    </section>

    <${Look} show=${show} act=${act} />
    <${Scenes} show=${show} act=${act} />

    <section class="card">
      <h2>One source per graphic</h2>
      <p>Prefer switching graphics with your own OBS scenes? Use these. Each one is always visible and animates in whenever its scene goes live. While one is connected, the console gets a Publish button that changes what it shows.</p>
      ${show.graphics.map((g) => html`<${ObsLink} key=${g.id} url=${outputUrl(show, g, true)} name=${g.name} />`)}
    </section>

    <section class="card">
      <h2>Stream Deck and other buttons</h2>
      <p>Click to copy the address for a button. Opening it does that one thing. In Stream Deck, use a Website action with “GET request in background” ticked.</p>
      <div class="table-scroll"><table class="triggers"><tbody>
        ${show.graphics.map((g) => html`<tr key=${g.id}><th>${g.name}</th>${[['toggle', 'On/off'], ['take', 'Take'], ['out', 'Out'], ['update', 'Update']].map(([op, l]) => html`<td key=${op}><button onClick=${() => copy(trigger(`${op}/${g.id}`), `${g.name} ${l.toLowerCase()}`)}>${l}</button></td>`)}</tr>`)}
        <tr><th>Everything</th><td colspan="4"><button onClick=${() => copy(trigger('clear'), 'Clear all')}>Clear all</button></td></tr>
      </tbody></table></div>
    </section>

    ${!guest && html`
      <${Access} show=${show} me=${me} />
      <section class="card">
        <h2>Show</h2>
        <form class="inline-form" onSubmit=${async (e) => { e.preventDefault(); await act('rename', { name }); }}>
          <${Text} aria-label="Show name" value=${name} onInput=${setName} /><button disabled=${name.trim() === show.name}>Rename</button>
        </form>
        <h3>If a link gets out</h3>
        <div class="row-wrap">
          <button onClick=${() => rotate('output', 'Replace the output link?', 'Every OBS source using the current link will go blank until you give it the new one.')}>Replace output link</button>
          <button onClick=${() => rotate('control', 'Replace the control link?', 'Docks and Stream Deck buttons using the current link will stop working until you update them.')}>Replace control link</button>
        </div>
        <h3>Delete</h3>
        <button class="danger" onClick=${async () => {
          if (await confirmThat(`Delete “${show.name}”?`, "Its graphics, saved setups and links go for good. Tracks and people stay in the library.", 'Delete show')) {
            try { await api('DELETE', `/api/shows/${show.id}`); go('/'); } catch (e) { fail(e); }
          }
        }}>Delete this show</button>
      </section>`}
  </div>`;
}
