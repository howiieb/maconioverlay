import { html, useState, useEffect, useRef, useMemo, getGuestKey } from './ui.js';
import { loadMap, drawMap } from '/assets/overlay/map.js';

export const CATEGORY = { oval: 'Oval', road: 'Road', dirt_oval: 'Dirt oval', dirt_road: 'Dirt road' };

/** A track outline, fetched only once it scrolls into view. */
export function TrackThumb({ track, line = 1.5, pad = [10, 8] }) {
  const ref = useRef();
  useEffect(() => {
    const box = ref.current;
    box.replaceChildren();
    if (!track?.hasMap) return;
    let gone = false;
    const seen = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      const markup = await loadMap({ id: track.id, v: track.svgVersion }, getGuestKey());
      if (!gone && markup) drawMap(box, markup, { line, pad });
    }, { rootMargin: '200px' });
    seen.observe(box);
    return () => { gone = true; seen.disconnect(); };
  }, [track?.id, track?.svgVersion, track?.hasMap]);
  return html`<div class=${`thumb ${track?.hasMap ? '' : 'empty'}`} ref=${ref}></div>`;
}

const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function searchTracks(tracks, query, kind) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return tracks.filter((t) => {
    if (kind === 'nomap' ? t.hasMap : kind !== 'all' && !(t.category || '').includes(kind)) return false;
    const hay = fold(`${t.name} ${t.config} ${t.location}`);
    return words.every((w) => hay.includes(w));
  });
}

export function TrackGrid({ tracks, selected, onPick, extraKinds = [], empty }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [cursor, setCursor] = useState(0);
  const found = useMemo(() => searchTracks(tracks, query, kind), [tracks, query, kind]);
  const grid = useRef();
  const kinds = [['all', 'All'], ['oval', 'Ovals'], ['road', 'Road'], ['dirt', 'Dirt'], ...extraKinds];

  const move = (e) => {
    const cols = getComputedStyle(grid.current).gridTemplateColumns.split(' ').length;
    const by = { ArrowDown: cols, ArrowUp: -cols, ...(query ? {} : { ArrowRight: 1, ArrowLeft: -1 }) }[e.key];
    if (e.key === 'Enter' && found[cursor]) { e.preventDefault(); onPick(found[cursor]); }
    if (!by) return;
    e.preventDefault();
    const next = Math.max(0, Math.min(found.length - 1, cursor + by));
    setCursor(next);
    grid.current.children[next]?.scrollIntoView({ block: 'nearest' });
  };

  return html`<div class="track-browser">
    <div class="track-tools">
      <input type="search" autofocus placeholder="Search by track, layout or place" aria-label="Search tracks" value=${query}
        onInput=${(e) => { setQuery(e.target.value); setCursor(0); }} onKeyDown=${move} />
      <div class="choice" role="radiogroup" aria-label="Kind of track">${kinds.map(([v, l]) => html`<button key=${v} type="button" role="radio" aria-checked=${kind === v} onClick=${() => { setKind(v); setCursor(0); }}>${l}</button>`)}</div>
    </div>
    ${found.length ? html`<div class="track-grid" ref=${grid}>${found.map((t, i) => html`
      <button type="button" key=${t.id} class=${`track-card ${t.id === selected ? 'selected' : ''} ${i === cursor ? 'cursor' : ''}`} onClick=${() => onPick(t)}>
        <${TrackThumb} track=${t} />
        <strong>${t.name}</strong>
        <span>${[t.config, t.location].filter(Boolean).join(' · ') || CATEGORY[t.category] || 'No details yet'}</span>
      </button>`)}</div>`
    : html`<div class="empty-note">${tracks.length ? `No tracks match${query ? ` “${query}”` : ' that filter'}.` : empty}</div>`}
  </div>`;
}
