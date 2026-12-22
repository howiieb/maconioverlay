import { html, useState, Field, Check, Choice, Text, Num, Dialog, Link, getGuestKey } from './ui.js';
import { STAT_FIELDS } from '/shared/graphics.js';
import { TrackGrid, TrackThumb } from './tracks-grid.js';

const ROLES = ['Commentator', 'Play-by-play', 'Color commentator', 'Analyst', 'Pit reporter', 'Host', 'Guest'];

const swap = (list, i, j) => { const l = [...list]; [l[i], l[j]] = [l[j], l[i]]; return l; };

/** Pick from the talent list, or type a one-off name. */
function PersonPicker({ value, people, onChange, label, none }) {
  const known = people.find((p) => p.id === value.personId);
  const [typing, setTyping] = useState(false);
  const custom = !known && (typing || !!value.name);
  return html`<select aria-label=${label} value=${known ? known.id : custom ? 'custom' : ''} onChange=${(e) => {
    const v = e.target.value;
    setTyping(v === 'custom');
    onChange(v === 'custom' ? { personId: null, name: known?.name ?? '', social: known?.social ?? '' } : v ? { personId: Number(v), name: '', social: '' } : { personId: null, name: '', social: '' });
  }}>
    <option value="">${none}</option>
    ${people.map((p) => html`<option key=${p.id} value=${p.id}>${p.name}</option>`)}
    <option value="custom">Someone else…</option>
  </select>
  ${custom && html`<div class="pair"><${Text} placeholder="Name" aria-label="Name" value=${value.name} onInput=${(name) => onChange({ name, personId: null })} />
    ${'social' in value && html`<${Text} placeholder="Social (optional)" aria-label="Social" value=${value.social} onInput=${(social) => onChange({ social, personId: null })} />`}</div>`}`;
}

function Talent({ draft, edit, people }) {
  const set = (i, patch) => edit({ people: draft.people.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  return html`
    ${draft.people.map((p, i) => html`<div class="slot" key=${i}>
      <div class="slot-main">
        <${PersonPicker} label=${`Person ${i + 1}`} none="Nobody" value=${p} people=${people} onChange=${(v) => set(i, v)} />
        <input type="text" list="roles" aria-label=${`Role of person ${i + 1}`} value=${p.role} onInput=${(e) => set(i, { role: e.target.value })} />
      </div>
      <div class="slot-tools">
        <button class="icon" title="Move earlier" aria-label="Move earlier" disabled=${!i} onClick=${() => edit({ people: swap(draft.people, i, i - 1) })}>↑</button>
        <button class="icon" title="Remove" aria-label="Remove" onClick=${() => edit({ people: draft.people.filter((_, n) => n !== i) })}>✕</button>
      </div>
    </div>`)}
    <datalist id="roles">${ROLES.map((r) => html`<option value=${r} />`)}</datalist>
    ${draft.people.length < 4 && html`<button class="quiet" onClick=${() => edit({ people: [...draft.people, { personId: null, name: '', social: '', role: 'Commentator' }] })}>Add a person</button>`}
    <${Check} label="Show producer" checked=${draft.showProducer} onChange=${(showProducer) => edit({ showProducer })} />
    ${draft.showProducer && html`<${PersonPicker} label="Producer" none="No producer" value=${draft.producer} people=${people} onChange=${({ social, ...v }) => edit({ producer: { ...draft.producer, ...v } })} />`}
    <${Check} label="Show social handles" checked=${draft.showSocial} onChange=${(showSocial) => edit({ showSocial })} />`;
}

function Track({ draft, edit, tracks }) {
  const [picking, setPicking] = useState(false);
  const current = tracks.find((t) => t.id === draft.trackId);
  const stats = draft.stats === 'auto' ? null : draft.stats;
  return html`
    <button class="track-current" onClick=${() => setPicking(true)}>
      <${TrackThumb} track=${current} />
      <span><strong>${current?.name ?? 'Choose a track'}</strong><small>${current ? [current.config, current.location].filter(Boolean).join(' · ') : `${tracks.length} in the library`}</small></span>
      <em>${current ? 'Change' : 'Browse'}</em>
    </button>
    ${current && !current.hasMap && html`<p class="note">This track has no map yet, so the card will say “Map coming soon”.</p>`}
    <div class="pair">
      <${Field} label="Heading"><${Text} placeholder=${current?.name ?? ''} value=${draft.title} onInput=${(title) => edit({ title })} /><//>
      <${Field} label="Second line"><${Text} placeholder=${[current?.config, current?.location].filter(Boolean).join(' · ')} value=${draft.subtitle} onInput=${(subtitle) => edit({ subtitle })} /><//>
    </div>
    <div class="group"><span class="field-label">Facts along the bottom</span>
      <${Choice} label="Facts" value=${stats ? 'pick' : 'auto'} options=${[['auto', 'Best for this track'], ['pick', 'Choose']]} onChange=${(v) => edit({ stats: v === 'auto' ? 'auto' : ['opened', 'length', 'banking'] })} />
      ${stats && html`<div class="chips">${Object.entries(STAT_FIELDS).map(([k, label]) => html`<button key=${k} type="button" aria-pressed=${stats.includes(k)} disabled=${!stats.includes(k) && stats.length >= 4}
        onClick=${() => edit({ stats: stats.includes(k) ? stats.filter((s) => s !== k) : [...stats, k] })}>${label}</button>`)}</div>`}
    </div>
    <div class="row-wrap">
      <${Choice} label="Units" value=${draft.units} options=${[['mi', 'Miles'], ['km', 'Kilometres']]} onChange=${(units) => edit({ units })} />
      <${Choice} label="Map style" value=${draft.mapStyle} options=${[['outline', 'Outline'], ['solid', 'Solid']]} onChange=${(mapStyle) => edit({ mapStyle })} />
    </div>
    <${Check} label="Pit lane" checked=${draft.showPits} onChange=${(showPits) => edit({ showPits })} />
    <${Check} label="Corner numbers, if the map has them" checked=${draft.showTurns} onChange=${(showTurns) => edit({ showTurns })} />
    <${Check} label="Light running a lap" checked=${draft.showLap} onChange=${(showLap) => edit({ showLap })} />
    ${picking && html`<${Dialog} wide title="Choose a track" onClose=${() => setPicking(false)}>
      <${TrackGrid} tracks=${tracks} selected=${draft.trackId} onPick=${(t) => { edit({ trackId: t.id, title: '', subtitle: '' }); setPicking(false); }}
        empty=${html`The library is empty. ${!getGuestKey() && html`<${Link} to="/tracks">Add tracks<//>`}`} />
    <//>`}`;
}

function RaceInfo({ draft, edit }) {
  const set = (i, patch) => edit({ items: draft.items.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  return html`
    <${Field} label="Heading"><${Text} value=${draft.title} onInput=${(title) => edit({ title })} /><//>
    <div class="group"><span class="field-label">Lines</span>
      ${draft.items.map((x, i) => html`<div class="line" key=${i}>
        <${Text} placeholder="Label (optional)" aria-label=${`Label ${i + 1}`} value=${x.key} onInput=${(key) => set(i, { key })} />
        <${Text} placeholder="Value" aria-label=${`Value ${i + 1}`} value=${x.value} onInput=${(value) => set(i, { value })} />
        <button class="icon" title="Move up" aria-label="Move up" disabled=${!i} onClick=${() => edit({ items: swap(draft.items, i, i - 1) })}>↑</button>
        <button class="icon" title="Remove" aria-label="Remove" onClick=${() => edit({ items: draft.items.filter((_, n) => n !== i) })}>✕</button>
      </div>`)}
      ${draft.items.length < 10 && html`<button class="quiet" onClick=${() => edit({ items: [...draft.items, { key: '', value: '' }] })}>Add a line</button>`}
    </div>`;
}

const TITLES = ['Heat 1', 'Heat 2', 'Heat 3', 'Heat 4', 'Last chance qualifier', 'Qualifying', 'Feature'];
const Header = ({ draft, edit }) => html`
  <${Field} label="Title"><${Text} value=${draft.text} onInput=${(text) => edit({ text })} /><//>
  <div class="chips">${TITLES.map((t) => html`<button key=${t} type="button" aria-pressed=${draft.text === t} onClick=${() => edit({ text: t })}>${t}</button>`)}</div>
  <${Field} label="Second line (optional)"><${Text} value=${draft.sub} onInput=${(sub) => edit({ sub })} /><//>`;

const Interview = ({ draft, edit }) => html`
  <div class="pair narrow-first">
    <${Field} label="Car number"><${Text} maxlength="4" value=${draft.number} onInput=${(number) => edit({ number })} /><//>
    <${Field} label="Name"><${Text} value=${draft.name} onInput=${(name) => edit({ name })} /><//>
  </div>
  <${Field} label="Above the name"><${Text} value=${draft.kicker} onInput=${(kicker) => edit({ kicker })} /><//>
  <div class="chips">${['Race winner', 'Second place', 'Third place', 'Pole position', 'Hard charger'].map((t) => html`<button key=${t} type="button" aria-pressed=${draft.kicker === t} onClick=${() => edit({ kicker: t })}>${t}</button>`)}</div>
  <${Field} label="Below the name"><${Text} placeholder="Team, car or hometown" value=${draft.detail} onInput=${(detail) => edit({ detail })} /><//>`;

function Countdown({ draft, edit, graphic, send, serverNow }) {
  const at = draft.at ? new Date(draft.at) : null;
  const pad = (n) => String(n).padStart(2, '0');
  const setClock = (value) => {
    const [h, m] = value.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    const d = new Date(serverNow());
    d.setHours(h, m, 0, 0);
    // A time already past today means tomorrow: late shows cross midnight.
    if (d.getTime() <= serverNow()) d.setDate(d.getDate() + 1);
    edit({ at: d.getTime() });
  };
  return html`
    <${Field} label="Label"><${Text} value=${draft.label} onInput=${(label) => edit({ label })} /><//>
    <${Choice} label="Count down" value=${draft.mode} options=${[['duration', 'For a length of time'], ['clock', 'To a time of day']]} onChange=${(mode) => edit({ mode })} />
    ${draft.mode === 'duration' ? html`<div class="pair">
        <${Field} label="Minutes"><${Num} min="0" max="1439" value=${Math.floor(draft.seconds / 60)} onChange=${(m) => edit({ seconds: Math.max(1, Math.floor(m) * 60 + (draft.seconds % 60)) })} /><//>
        <${Field} label="Seconds"><${Num} min="0" max="59" value=${draft.seconds % 60} onChange=${(s) => edit({ seconds: Math.max(1, Math.floor(draft.seconds / 60) * 60 + Math.floor(s)) })} /><//>
      </div><p class="hint">Starts when you take it.</p>`
    : html`<${Field} label="Your local time" hint=${at && at.getTime() < serverNow() ? 'That time has passed. Set it again.' : ''}>
        <input type="time" value=${at ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : ''} onChange=${(e) => setClock(e.target.value)} /><//>`}
    <${Field} label="When it reaches zero"><${Text} value=${draft.endText} onInput=${(endText) => edit({ endText })} /><//>
    ${graphic.on && html`<div class="row-wrap"><button onClick=${() => send('addTime', { g: graphic.id, seconds: -60 })}>−1 minute</button><button onClick=${() => send('addTime', { g: graphic.id, seconds: 60 })}>+1 minute</button></div>`}`;
}

export const EDITORS = { talent: Talent, track: Track, raceinfo: RaceInfo, header: Header, interview: Interview, countdown: Countdown };
