import { html, useState, useEffect, useRef, useMemo, useApi, toast, attempt, confirmThat, Menu, Dialog, Field, Check, Num, Text } from './ui.js';
import { TYPES, summarise, formatClock } from '/shared/graphics.js';
import { EDITORS } from './editors.js';

/** A scaled-down copy of the real output page, so previews can't drift from it. */
function Monitor({ show, kind, label, graphics, animate, replay, note }) {
  const frame = useRef();
  const box = useRef();
  const [ready, setReady] = useState(false);
  const [scale, setScale] = useState(0.25);
  useEffect(() => {
    const on = (e) => e.source === frame.current?.contentWindow && e.data?.t === 'monitor-ready' && setReady(true);
    addEventListener('message', on);
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1920));
    ro.observe(box.current);
    return () => { removeEventListener('message', on); ro.disconnect(); };
  }, []);
  const post = (msg) => frame.current?.contentWindow?.postMessage(msg, location.origin);
  const payload = JSON.stringify([graphics, show.theme]);
  useEffect(() => {
    if (ready) post({ t: 'show', graphics, theme: show.theme, animate, now: show.now });
  }, [ready, payload]);
  useEffect(() => { if (ready && replay) post({ t: 'replay' }); }, [replay]);
  return html`<figure class=${`monitor ${kind}`}>
    <figcaption><span>${label}</span>${note}</figcaption>
    <div class="screen" ref=${box}>
      <iframe ref=${frame} title=${label} tabindex="-1" src=${`/o/${show.outputKey}?view=monitor`} style=${`transform:scale(${scale})`}></iframe>
    </div>
  </figure>`;
}

function useNow(active) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [active]);
}

function Cue({ g, n, selected, onSelect, act, serverNow }) {
  const counting = g.on && (g.offAt || g.endsAt);
  useNow(!!counting);
  const left = g.on && g.offAt ? `Out in ${formatClock((g.offAt - serverNow()) / 1000)}` : g.on && g.endsAt ? formatClock((g.endsAt - serverNow()) / 1000) : '';
  return html`<li class=${`cue ${g.on ? 'on' : ''} ${selected ? 'selected' : ''}`}>
    <button class="cue-main" aria-current=${selected} onClick=${onSelect}>
      <kbd>${n <= 9 ? n : ''}</kbd>
      <span class="cue-text"><strong>${g.name}</strong><small>${summarise(g.type, g.next)}</small></span>
      ${g.on && html`<span class="tally">${left || 'On air'}</span>`}
    </button>
    <div class="cue-actions">
      ${g.on && g.changed && html`<button class="update" onClick=${() => act('update', g)}>Update</button>`}
      ${g.on ? html`<button class="out" onClick=${() => act('out', g)}>Out</button>` : html`<button class="take" onClick=${() => act('take', g)}>Take</button>`}
    </div>
  </li>`;
}

function SetupMenu({ show, act }) {
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (await act('saveSetup', null, { name })) { toast(`Saved “${name.trim()}”`); setSaving(false); setName(''); }
  };
  return html`<${Menu} label="Setups" align="right">${(close) => html`
    <p class="menu-note">A setup remembers everything you've filled in, ready for race day. Loading one never changes what's on air.</p>
    ${show.setups.length > 0 && html`<ul class="setup-list">${show.setups.map((s) => html`<li key=${s.id}>
      <button class="setup-load" onClick=${async () => { if (await act('loadSetup', null, { id: s.id })) { close(); toast(`Loaded “${s.name}”`, { action: { label: 'Undo', run: () => act('undo') } }); } }}>
        <strong>${s.name}</strong><small>Saved ${new Date(s.saved).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small></button>
      <button class="quiet" title="Replace this setup with what's filled in now" onClick=${async () => { if (await confirmThat(`Replace “${s.name}”?`, 'It will be overwritten with what is filled in now.', 'Replace') && await act('saveSetup', null, { id: s.id })) toast(`Updated “${s.name}”`); }}>Replace</button>
      <button class="icon" aria-label=${`Delete ${s.name}`} title="Delete" onClick=${async () => { if (await confirmThat(`Delete “${s.name}”?`, "This can't be undone.", 'Delete')) act('deleteSetup', null, { id: s.id }); }}>✕</button>
    </li>`)}</ul>`}
    ${saving ? html`<form class="inline-form" onSubmit=${save}><input type="text" ref=${(el) => el && !name && el.focus()} placeholder="Week 5, Homestead" aria-label="Setup name" value=${name} onInput=${(e) => setName(e.target.value)} /><button class="primary">Save</button></form>`
      : html`<button class="wide-button" onClick=${() => setSaving(true)}>Save what's filled in now…</button>`}
  `}<//>`;
}

function Editor({ live, compact, ownSource, show, g, act, send, serverNow, people, tracks, onReplay, onSelect }) {
  const draft = live.draftOf(g);
  const edit = (patch) => live.edit(g.id, patch);
  const changed = g.changed || live.editing(g.id);
  const Form = EDITORS[g.type];
  const { layout } = draft;
  const moved = layout.x || layout.y || layout.scale !== 1;
  const setLayout = (patch) => edit({ layout: { ...layout, ...patch } });
  return html`<section class="editor" aria-label=${`Edit ${g.name}`}>
    <header>
      <h2>${g.name}</h2>
      <${Menu} label="⋯" cls="icon" align="right" title="More for this graphic">${(close) => html`
        <${Field} label="Name in the list"><${Text} value=${g.name} onChange=${(e) => act('settings', g, { name: e.target.value })} onInput=${() => {}} /><//>
        <button class="menu-item" onClick=${async () => { close(); const r = await act('add', null, { copyOf: g.id }); if (r?.id) onSelect(r.id); }}>Duplicate</button>
        <button class="menu-item" disabled=${show.graphics[0].id === g.id} onClick=${() => act('move', g, { to: show.graphics.findIndex((x) => x.id === g.id) - 1 })}>Move up the list</button>
        <button class="menu-item" disabled=${show.graphics.at(-1).id === g.id} onClick=${() => act('move', g, { to: show.graphics.findIndex((x) => x.id === g.id) + 1 })}>Move down the list</button>
        <button class="menu-item bad" onClick=${async () => { close(); if (await act('remove', g)) toast(`Removed ${g.name}`, { action: { label: 'Undo', run: () => act('undo') } }); }}>Remove from this show</button>
      `}<//>
    </header>
    <div class="editor-body">
      <${Form} key=${g.id} draft=${draft} edit=${edit} graphic=${g} send=${(op, a) => attempt(() => send(op, a))} serverNow=${serverNow} people=${people} tracks=${tracks} />
      <details class="more" open=${!!(moved || g.autoOut || g.overlap)}>
        <summary>Timing and position</summary>
        <${Field} label="Take out automatically after (seconds)" hint="0 leaves it up until you take it out."><${Num} lazy min="0" max="3600" value=${g.autoOut} onChange=${(autoOut) => act('settings', g, { autoOut })} /><//>
        <${Check} label="Leave other graphics up when this goes on air" checked=${g.overlap} onChange=${(overlap) => act('settings', g, { overlap })} />
        <div class="triple">
          <${Field} label="Right (px)"><${Num} step="10" min="-1920" max="1920" value=${layout.x} onChange=${(x) => setLayout({ x })} /><//>
          <${Field} label="Down (px)"><${Num} step="10" min="-1080" max="1080" value=${layout.y} onChange=${(y) => setLayout({ y })} /><//>
          <${Field} label="Size (%)"><${Num} step="5" min="25" max="300" value=${Math.round(layout.scale * 100)} onChange=${(s) => setLayout({ scale: s / 100 })} /><//>
        </div>
        ${moved && html`<button class="quiet" onClick=${() => setLayout({ x: 0, y: 0, scale: 1 })}>Reset position</button>`}
      </details>
    </div>
    <footer>
      ${!compact && html`<button class="quiet" onClick=${async () => { await live.flush(); onReplay(); }}>Play in preview</button>`}
      <span class="spacer"></span>
      ${!g.on && ownSource && (changed || !g.live) && html`<button title="Change what this graphic's own OBS source shows, without taking it on air here" onClick=${() => act('update', g)}>Publish</button>`}
      ${g.on && html`<button class="out" onClick=${() => act('out', g)}>Out</button>`}
      ${g.on ? html`<button class="update" disabled=${!changed} onClick=${() => act('update', g)}>Update</button>` : html`<button class="take" onClick=${() => act('take', g)}>Take</button>`}
    </footer>
  </section>`;
}

const KEYS = [['1 to 9', 'Select a graphic'], ['T', 'Take or update the selected graphic'], ['O', 'Take it out'], ['Shift + 1 to 9', 'Put that graphic on or off air straight away'], ['Shift + C', 'Clear everything']];

export function Console({ live, compact }) {
  const { show, send, serverNow, library } = live;
  const [selectedId, select] = useState(show.graphics[0]?.id);
  const [replay, setReplay] = useState(0);
  const [adding, setAdding] = useState(false);
  const [help, setHelp] = useState(false);
  const people = useApi('/api/people', [library]).data ?? [];
  const tracks = useApi('/api/tracks', [library]).data ?? [];
  const g = show.graphics.find((x) => x.id === selectedId) ?? show.graphics[0];
  const onAir = show.graphics.filter((x) => x.on);

  const act = (op, graphic, args) => attempt(() => send(op, { ...args, ...(graphic ? { g: graphic.id } : {}) }));

  const keys = useRef();
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input:not([type=checkbox]), select, textarea')) return;
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
    const target = digit && show.graphics[digit - 1];
    if (target && e.shiftKey) act('toggle', target);
    else if (target) select(target.id);
    else if (e.code === 'KeyC' && e.shiftKey) act('clear');
    else if (e.shiftKey) return;
    else if (e.code === 'KeyT' && g) act(g.on ? 'update' : 'take', g);
    else if (e.code === 'KeyO' && g?.on) act('out', g);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e) => keys.current(e);
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const preview = useMemo(() => (g ? [{ id: g.id, type: g.type, visible: true, takenAt: 1, endsAt: null, data: g.next }] : []), [g?.id, JSON.stringify(g?.next)]);
  const program = show.graphics.filter((x) => x.live).map((x) => ({ id: x.id, type: x.type, visible: x.on, takenAt: x.takenAt, endsAt: x.endsAt, data: x.live }));
  const timed = { ...show, now: serverNow() };

  const editor = g && html`<${Editor} key=${g.id} live=${live} compact=${compact} ownSource=${live.outputs.some((o) => o.mode === 'scene' && o.solo === g.id)} show=${show} g=${g} act=${act} send=${send} serverNow=${serverNow} people=${people} tracks=${tracks} onReplay=${() => setReplay((n) => n + 1)} onSelect=${select} />`;

  return html`<div class=${`console ${compact ? 'compact' : ''}`}>
    <div class="deck">
      <div class="monitors">
        ${!compact && html`<${Monitor} show=${timed} kind="preview" label="Preview" graphics=${preview} animate="none" replay=${replay} note=${g && html`<span class="monitor-note">${g.name}</span>`} />`}
        <${Monitor} show=${timed} kind=${`program ${onAir.length ? 'hot' : ''}`} label="On air" graphics=${program} animate="full" note=${html`<span class="monitor-note">${onAir.map((x) => x.name).join(', ') || 'Nothing'}</span>`} />
      </div>
      <div class="cue-head">
        <h2>Graphics</h2>
        <span class="spacer"></span>
        ${!compact && html`<button class="quiet" onClick=${() => setHelp(true)}>Shortcuts</button>`}
        <button class="quiet" onClick=${() => setAdding(true)}>Add</button>
        <${SetupMenu} show=${show} act=${act} />
        <button class="clear" disabled=${!onAir.length} onClick=${() => act('clear')}>Clear all</button>
      </div>
      <ol class="cues">${show.graphics.map((x, i) => html`<${Cue} key=${x.id} g=${x} n=${i + 1} selected=${x.id === g?.id} onSelect=${() => select(x.id)} act=${act} serverNow=${serverNow} />`)}</ol>
      ${!show.graphics.length && html`<div class="empty-note">This show has no graphics. <button class="link" onClick=${() => setAdding(true)}>Add one</button></div>`}
    </div>
    ${editor}
    ${adding && html`<${Dialog} title="Add a graphic" onClose=${() => setAdding(false)}>
      <div class="type-list">${Object.entries(TYPES).map(([type, t]) => html`<button key=${type} onClick=${async () => { const r = await act('add', null, { type }); setAdding(false); if (r?.id) select(r.id); }}>
        <strong>${t.label}</strong><small>${BLURBS[type]}</small></button>`)}</div>
    <//>`}
    ${help && html`<${Dialog} title="Shortcuts" onClose=${() => setHelp(false)}><dl class="keys">${KEYS.map(([k, what]) => html`<div><dt>${k}</dt><dd>${what}</dd></div>`)}</dl><p class="hint">Shortcuts pause while you're typing in a box.</p><//>`}
  </div>`;
}

const BLURBS = {
  talent: 'Up to four people, plus the producer',
  track: 'Map, name and key facts, from the library',
  raceinfo: 'Laps, stages, tire sets, incident limit',
  header: 'Big words in the middle: Heat 1, Feature',
  interview: 'Car number, name and team, lower left',
  countdown: 'For a length of time, or to a time of day',
};
