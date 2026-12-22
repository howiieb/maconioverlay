import { html, useState, useEffect, useRef, api, attempt, fail, toast, useApi, Dialog, Field, Text, Num, Choice, Problem, confirmThat, readFile, readSheet } from './ui.js';
import { TrackGrid, TrackThumb, CATEGORY } from './tracks-grid.js';
import { groupByPlace } from '/shared/places.js';

// --------------------------------------------------------------- one track

const BLANK = { name: '', config: '', location: '', category: 'oval', opened: '', lengthMi: null, banking: '', turns: null, pitSpeed: null, direction: '', iracingId: null };

function TrackDialog({ track, siblings, onAdd, onClose, onSaved }) {
  const [t, setT] = useState({ ...BLANK, ...track });
  const [svg, setSvg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setT((x) => ({ ...x, [k]: v }));
  const num = (k) => html`<input type="number" min="0" step="any" value=${t[k] ?? ''} onInput=${(e) => set(k)(e.target.value === '' ? null : Number(e.target.value))} />`;
  const save = async (extra = {}) => {
    setBusy(true);
    try {
      const saved = await api(t.id ? 'PUT' : 'POST', t.id ? `/api/tracks/${t.id}` : '/api/tracks', { ...t, ...(svg ? { svg } : {}), ...extra });
      onSaved();
      return saved;
    } catch (e) { fail(e); return null; } finally { setBusy(false); }
  };
  const chooseMap = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    try {
      const pairs = await Promise.all(files.map(async (f) => [f.name, await readFile(f)]));
      const next = pairs.length === 1 ? pairs[0][1] : Object.fromEntries(pairs);
      if (!t.id) { setSvg(next); return; }
      setBusy(true);
      const saved = await api('PUT', `/api/tracks/${t.id}`, { svg: next });
      setT((x) => ({ ...x, hasMap: saved.hasMap, svgVersion: saved.svgVersion }));
      onSaved();
      toast('Map saved');
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  return html`<${Dialog} wide title=${track.id ? track.name : track.name ? `Add a layout to ${track.name}` : 'Add a track'} onClose=${onClose} foot=${html`
      ${track.id && html`<button class="danger" onClick=${async () => { if (await confirmThat(`Delete ${[track.name, track.config].filter(Boolean).join(', ')}?`, 'Shows that use it will need another track. Anything already on air stays up.', 'Delete track') && await attempt(() => api('DELETE', `/api/tracks/${track.id}`), 'Track deleted')) { onSaved(); onClose(); } }}>Delete</button><button onClick=${() => onAdd(track)}>Add another layout</button>`}
      <span class="spacer"></span><button onClick=${onClose}>Cancel</button>
      <button class="primary" disabled=${busy || !t.name.trim()} onClick=${async () => { if (await save()) { toast('Track saved'); onClose(); } }}>Save track</button>`}>
    <div class="track-edit">
      <div class="track-map">
        <${TrackThumb} track=${t.hasMap ? t : null} line=${2} pad=${[24, 20]} />
        <label class="button">${t.hasMap || svg ? 'Replace map' : 'Choose map SVG'}<input type="file" accept=".svg,image/svg+xml" multiple onChange=${chooseMap} /></label>
        ${svg && html`<p class="hint">Map ready. It's checked when you save.</p>`}
        <p class="hint">One drawing, or iRacing's separate layer files selected together. Pit lane and start/finish are recognised by name.</p>
      </div>
      <div class="track-fields">
        <${Field} label="Track"><${Text} autofocus=${!t.name} value=${t.name} onInput=${set('name')} /><//>
        ${siblings > 0 && t.name.trim() !== track.name && html`<p class="hint">Layouts sit together when the track name matches, so this one will move away from the other ${siblings} under ${track.name}.</p>`}
        ${!track.id && html`<p class="hint">Leave details blank if you don't have them. Opening year, banking and turns are filled in for tracks the library knows.</p>`}
        <div class="pair"><${Field} label="Layout"><${Text} autofocus=${!track.id && !!track.name} placeholder="Oval, Roval, Full course" value=${t.config} onInput=${set('config')} /><//><${Field} label="Place"><${Text} value=${t.location} onInput=${set('location')} /><//></div>
        <div class="field"><span class="field-label">Kind</span><${Choice} label="Kind" value=${t.category} options=${Object.entries(CATEGORY)} onChange=${set('category')} /></div>
        <div class="triple"><${Field} label="Opened"><${Text} value=${t.opened} onInput=${set('opened')} /><//><${Field} label="Length (miles)">${num('lengthMi')}<//><${Field} label="Turns">${num('turns')}<//></div>
        <div class="triple"><${Field} label="Banking"><${Text} placeholder="18-20°" value=${t.banking} onInput=${set('banking')} /><//><${Field} label="Pit speed (mph)">${num('pitSpeed')}<//><${Field} label="iRacing track ID">${num('iracingId')}<//></div>
        <div class="field"><span class="field-label">Racing direction</span><${Choice} label="Racing direction" value=${t.direction} options=${[['', 'Read from the map'], ['ccw', 'Anticlockwise'], ['cw', 'Clockwise']]} onChange=${set('direction')} /></div>
      </div>
    </div>
  <//>`;
}

// --------------------------------------------------------------- importing

/** Group files the way they arrived: a folder of layers is one track, a loose SVG is one track. */
export function groupSvgFiles(files) {
  const LAYER = /^(active|inactive|background|pitroad|start-finish|turns)\.svg$/i;
  const groups = new Map();
  for (const { path, file } of files) {
    if (!/\.svg$/i.test(path)) continue;
    const parts = path.split('/');
    const name = parts.pop();
    const label = LAYER.test(name) ? parts.at(-1) ?? 'Loose layers' : name;
    const key = LAYER.test(name) ? `dir:${parts.join('/')}` : `file:${path}`;
    if (!groups.has(key)) groups.set(key, { label, files: [] });
    groups.get(key).files.push({ name, file });
  }
  return [...groups.values()];
}

async function filesFromDrop(dt) {
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) out.push({ path: path + entry.name, file: await new Promise((ok, no) => entry.file(ok, no)) });
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        // Directories are listed in batches of up to 100.
        const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${path}${entry.name}/`);
      }
    }
  };
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  for (const e of entries) await walk(e, '');
  return out;
}

function SvgImport({ tracks, onDone }) {
  const [rows, setRows] = useState(null);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState(null);
  const load = async (files) => {
    const groups = groupSvgFiles(files);
    if (!groups.length) return fail(new Error('No SVG files in there.'));
    try {
      const matches = await api('POST', '/api/import/svg-match', { items: groups.map((g) => ({ label: g.label })) });
      setRows(groups.map((g, i) => ({ ...g, trackId: matches[i].trackId, include: true })));
    } catch (e) { fail(e); }
  };
  const run = async () => {
    const todo = rows.filter((r) => r.include);
    const failed = [];
    let saved = 0;
    setProgress(0);
    try {
      // In batches, so hundreds of maps don't become one enormous request.
      for (let i = 0; i < todo.length; i += 20) {
        const items = await Promise.all(todo.slice(i, i + 20).map(async (r) => {
          const texts = await Promise.all(r.files.map(async (f) => [f.name, await readFile(f.file)]));
          return { label: r.label, trackId: r.trackId, files: texts.length === 1 && !/^(active|pitroad|turns)/i.test(texts[0][0]) ? texts[0][1] : Object.fromEntries(texts) };
        }));
        const res = await api('POST', '/api/import/svg', { items });
        saved += res.saved;
        failed.push(...res.failed);
        setProgress(Math.min(todo.length, i + 20));
      }
      onDone({ title: `${saved} map${saved === 1 ? '' : 's'} saved`, failed });
    } catch (e) { fail(e); setProgress(null); onDone(null); }
  };
  if (!rows) {
    return html`<div class=${`drop ${over ? 'over' : ''}`} onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
        onDrop=${async (e) => { e.preventDefault(); setOver(false); load(await filesFromDrop(e.dataTransfer)); }}>
      <p><strong>Drop SVG files or folders here</strong></p>
      <p class="hint">Name files after the track, or folders by iRacing track ID, and they're matched for you. You can check the matches before anything is saved.</p>
      <div class="row-wrap"><label class="button">Choose files<input type="file" multiple accept=".svg" onChange=${(e) => load([...e.target.files].map((file) => ({ path: file.name, file })))} /></label>
      <label class="button">Choose a folder<input type="file" webkitdirectory onChange=${(e) => load([...e.target.files].map((file) => ({ path: file.webkitRelativePath, file })))} /></label></div>
    </div>`;
  }
  const count = rows.filter((r) => r.include).length;
  const places = groupByPlace(tracks);
  return html`<div class="matches"><ul>${rows.map((r, i) => {
      const set = (patch) => setRows(rows.map((x, n) => (n === i ? { ...x, ...patch } : x)));
      const hit = tracks.find((t) => t.id === r.trackId);
      return html`<li key=${i}><input type="checkbox" aria-label=${`Import ${r.label}`} checked=${r.include} onChange=${(e) => set({ include: e.target.checked })} />
        <span class="file">${r.label}</span>
        <select aria-label=${`Track for ${r.label}`} value=${r.trackId ?? ''} onChange=${(e) => set({ trackId: Number(e.target.value) || null })}><option value="">New track</option>${places.map((g) => (g.tracks.length > 1
          ? html`<optgroup key=${g.key} label=${g.name}>${g.tracks.map((t) => html`<option key=${t.id} value=${t.id}>${g.name}, ${t.layout}</option>`)}</optgroup>`
          : html`<option key=${g.key} value=${g.tracks[0].id}>${[g.tracks[0].name, g.tracks[0].config].filter(Boolean).join(', ')}</option>`))}</select>
        ${hit?.hasMap && html`<small>Replaces its current map</small>`}</li>`;
    })}</ul>
    <div class="row-wrap"><button onClick=${() => setRows(null)}>Start over</button><button class="primary" disabled=${!count || progress !== null} onClick=${run}>${progress !== null ? `Saving ${progress} of ${count}…` : `Save ${count} map${count === 1 ? '' : 's'}`}</button></div></div>`;
}

const parseJson = async (file) => { try { return JSON.parse(await readFile(file)); } catch { throw new Error(`${file.name} isn't valid JSON.`); } };

function IracingImport({ onChange }) {
  const [files, setFiles] = useState({});
  const [replace, setReplace] = useState(false);
  const [job, setJob] = useState(null);
  useEffect(() => { api('GET', '/api/import/iracing').then((j) => !j.idle && setJob(j)).catch(() => {}); }, []);
  useEffect(() => {
    if (!job?.running) return;
    const t = setInterval(() => api('GET', '/api/import/iracing').then((j) => { setJob(j); if (!j.running) onChange(); }).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [job?.running]);
  const pick = (k) => (e) => setFiles({ ...files, [k]: e.target.files[0] });
  const start = async () => {
    try {
      const tracks = await parseJson(files.tracks);
      const assets = files.assets ? await parseJson(files.assets) : null;
      setJob(await api('POST', '/api/import/iracing', { tracks, assets, replaceMaps: replace }));
      onChange();
    } catch (e) { fail(e); }
  };
  return html`<p>iRacing's Data API has every track and its map. Save the two responses below from anyone who has access, and this fills the library, maps included.</p>
    <${Field} label=${html`Response from <code>/data/track/get</code>`}><input type="file" accept=".json" onChange=${pick('tracks')} /><//>
    <${Field} label=${html`Response from <code>/data/track/assets</code> (for the maps)`}><input type="file" accept=".json" onChange=${pick('assets')} /><//>
    <label class="check"><input type="checkbox" checked=${replace} onChange=${(e) => setReplace(e.target.checked)} /><span>Replace maps that are already in the library</span></label>
    <p class="hint">Details you've typed in yourself are kept. Only gaps are filled.</p>
    <button class="primary" disabled=${!files.tracks || job?.running} onClick=${start}>${job?.running ? 'Importing…' : 'Import from iRacing'}</button>
    ${job && html`<div class="job"><p><strong>${job.created} added, ${job.updated} updated.</strong> ${job.total ? `Maps: ${job.saved} of ${job.total} saved${job.running ? '…' : ''}` : ''}</p>
      ${job.total > 0 && html`<progress max=${job.total} value=${job.done}></progress>`}
      <${Failures} failed=${job.failed} /></div>`}`;
}

const Failures = ({ failed }) => failed?.length > 0 && html`<details><summary>${failed.length} couldn't be imported</summary><ul class="failures">${failed.map((f) => html`<li><strong>${f.label}</strong> ${f.reason}</li>`)}</ul></details>`;

function ImportDialog({ tracks, onClose, onChange }) {
  const [tab, setTab] = useState('svg');
  const [done, setDone] = useState(null);
  const [round, setRound] = useState(0);
  const sheet = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const r = await attempt(async () => api('POST', '/api/import/csv', { csv: await readSheet(file) }));
    if (r) { onChange(); setDone({ title: `${r.created} added, ${r.updated} updated, ${r.unchanged} already right` }); }
  };
  const restore = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const r = await attempt(async () => api('POST', '/api/library/restore', await parseJson(file)));
    if (r) { onChange(); setDone({ title: `${r.created} tracks and ${r.people} people added, ${r.updated} tracks filled in` }); }
  };
  return html`<${Dialog} wide title="Import" onClose=${onClose}>
    <${Choice} label="Import from" value=${tab} options=${[['svg', 'Map files'], ['csv', 'Spreadsheet'], ['iracing', 'iRacing'], ['backup', 'Backup']]} onChange=${(t) => { setTab(t); setDone(null); }} />
    ${done && html`<div class="job"><p><strong>${done.title}.</strong></p><${Failures} failed=${done.failed} /></div>`}
    <div class="import-body">
      ${tab === 'svg' && html`<${SvgImport} key=${round} tracks=${tracks} onDone=${(d) => { if (d) { setDone(d); setRound(round + 1); } onChange(); }} />`}
      ${tab === 'csv' && html`<p>Download the list, edit it in any spreadsheet app, and bring it back. Rows are matched by iRacing ID, or by track and layout. New rows become new tracks, and emptying a cell clears that detail. No track is ever deleted.</p>
        <div class="row-wrap"><a class="button" href="/api/tracks.csv" download>Download track list</a><label class="button primary">Import a CSV<input type="file" accept=".csv,text/csv" onChange=${sheet} /></label></div>`}
      ${tab === 'iracing' && html`<${IracingImport} onChange=${onChange} />`}
      ${tab === 'backup' && html`<p>One file with every track, map and person. Restoring adds what's missing and leaves everything else alone, so it's also how to share a library with another server.</p>
        <div class="row-wrap"><a class="button" href="/api/library/backup" download>Download backup</a><label class="button primary">Restore a backup<input type="file" accept=".json" onChange=${restore} /></label></div>`}
    </div>
  <//>`;
}

export function TracksPage({ me }) {
  const { data, error, reload } = useApi('/api/tracks');
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const canEdit = me.role !== 'producer';
  if (error && !data) return html`<${Problem} error=${error} retry=${reload} />`;
  if (!data) return null;
  const missing = data.filter((t) => !t.hasMap).length;
  const places = groupByPlace(data).length;
  const addLayout = ({ name, location, category, opened }) => setEditing({ name, location, category, opened });
  const lookUp = async () => {
    const r = await attempt(() => api('POST', '/api/tracks/facts'));
    if (r) { toast(r.filled ? `Filled in ${r.filled} layout${r.filled === 1 ? '' : 's'}` : 'Nothing to fill in'); reload(); }
  };
  return html`<div class="page">
    <div class="page-head"><div><h1>Tracks</h1><p>${places} track${places === 1 ? '' : 's'}${data.length > places ? `, ${data.length} layouts` : ''}${missing ? `, ${missing} without a map` : ''}. Shared by every show.</p></div>
      ${canEdit && html`<div class="row-wrap"><button title="Fill in missing opening years, banking and turns" onClick=${lookUp}>Fill in facts</button><button onClick=${() => setImporting(true)}>Import</button><button class="primary" onClick=${() => setEditing({})}>Add a track</button></div>`}</div>
    <${TrackGrid} tracks=${data} extraKinds=${missing ? [['nomap', 'No map']] : []} onPick=${(t) => canEdit && setEditing(t)}
      onAdd=${canEdit ? addLayout : undefined} empty="No tracks yet. Add one, or import a batch." />
    ${editing && html`<${TrackDialog} key=${editing.id ?? `new ${editing.name}`} track=${editing} onAdd=${addLayout} siblings=${editing.id ? data.filter((t) => t.name === editing.name && t.id !== editing.id).length : 0} onClose=${() => setEditing(null)} onSaved=${reload} />`}
    ${importing && html`<${ImportDialog} tracks=${data} onClose=${() => setImporting(false)} onChange=${reload} />`}
  </div>`;
}

// ------------------------------------------------------------------ people

export function PeoplePage({ me }) {
  const { data, error, reload } = useApi('/api/people');
  const [name, setName] = useState('');
  const [social, setSocial] = useState('');
  const first = useRef();
  const canEdit = me.role !== 'producer';
  if (error && !data) return html`<${Problem} error=${error} retry=${reload} />`;
  if (!data) return null;
  const save = async (p, patch) => { const next = { ...p, ...patch }; if (next.name !== p.name || next.social !== p.social) { await attempt(() => api('PUT', `/api/people/${p.id}`, next), 'Saved'); reload(); } };
  return html`<div class="page narrow">
    <div class="page-head"><div><h1>People</h1><p>Commentators and producers, shared by every show.</p></div></div>
    ${canEdit && html`<form class="people-row add" onSubmit=${async (e) => { e.preventDefault(); if (await attempt(() => api('POST', '/api/people', { name, social }), `Added ${name}`)) { setName(''); setSocial(''); reload(); first.current?.focus(); } }}>
      <input type="text" ref=${first} placeholder="Name" aria-label="Name" value=${name} onInput=${(e) => setName(e.target.value)} />
      <${Text} placeholder="Social handle (optional)" aria-label="Social handle" value=${social} onInput=${setSocial} />
      <button class="primary" disabled=${!name.trim()}>Add</button></form>`}
    <ul class="people-table">${data.map((p) => html`<li class="people-row" key=${p.id}>
      <input type="text" disabled=${!canEdit} aria-label="Name" value=${p.name} onChange=${(e) => (e.target.value.trim() ? save(p, { name: e.target.value }) : (e.target.value = p.name))} />
      <input type="text" disabled=${!canEdit} aria-label=${`Social handle for ${p.name}`} placeholder="No handle" value=${p.social} onChange=${(e) => save(p, { social: e.target.value })} />
      ${canEdit && html`<button class="quiet" onClick=${async () => { if (await confirmThat(`Remove ${p.name}?`, "Shows that use them will need someone else picked. Anything on air stays up.", 'Remove')) { await attempt(() => api('DELETE', `/api/people/${p.id}`)); reload(); } }}>Remove</button>`}
    </li>`)}</ul>
  </div>`;
}
