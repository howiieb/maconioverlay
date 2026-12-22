import { html, useState, useEffect, useRef, useMemo, getGuestKey } from './ui.js';
import { loadMap, drawMap } from '/assets/overlay/map.js';
import { groupByPlace, placeOf } from '/shared/places.js';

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
    const hay = fold(`${t.name} ${placeOf(t).place} ${t.config} ${t.location}`);
    return words.every((w) => hay.includes(w));
  });
}

/** The figure that sums up a layout: banking for an oval, corners for a road course. */
const keyFact = (t) => (/oval/.test(t.category) ? t.banking : t.turns ? `${t.turns} turns` : '');

/**
 * One card per track. A track with several layouts opens to show them all
 * underneath; a track with one is picked straight away.
 */
export function TrackGrid({ tracks, selected, onPick, onAdd, extraKinds = [], empty }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState(null);
  const sizes = useMemo(() => new Map(groupByPlace(tracks).map((g) => [g.key, g.tracks.length])), [tracks]);
  const places = useMemo(() => groupByPlace(searchTracks(tracks, query, kind)), [tracks, query, kind]);
  const grid = useRef();
  const kinds = [['all', 'All'], ['oval', 'Ovals'], ['road', 'Road'], ['dirt', 'Dirt'], ...extraKinds];

  // Everything the arrow keys can land on, in the order it appears in the page.
  // A search that leaves one track opens it.
  const isOpen = (g) => (open === null ? places.length === 1 : open === g.key);
  const stops = places.flatMap((g) => [{ g }, ...(g.tracks.length > 1 && isOpen(g) ? g.tracks.map((track) => ({ g, track })) : [])]);
  const at = cursor === 0 && stops[1]?.track && open === null ? 1 : Math.min(cursor, stops.length - 1);

  useEffect(() => { if (open) grid.current?.querySelector('.track-layouts')?.scrollIntoView({ block: 'nearest' }); }, [open]);

  const reset = () => { setCursor(0); setOpen(null); };
  const toggle = (g) => {
    const opening = !isOpen(g);
    setOpen(opening ? g.key : '');
    setCursor(places.indexOf(g) + (opening ? 1 : 0));
  };
  const choose = ({ g, track }) => (track ? onPick(track) : g.tracks.length > 1 ? toggle(g) : onPick(g.tracks[0]));

  const move = (e) => {
    if (e.key === 'Enter' && stops[at]) { e.preventDefault(); choose(stops[at]); return; }
    const sideways = !query && { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const upDown = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!stops.length || (!sideways && !upDown)) return;
    e.preventDefault();
    const cards = [...grid.current.querySelectorAll('.track-card')];
    let next = at + (sideways || 0);
    if (upDown) {
      // Layouts sit in their own row, so go by where cards are, not by counting.
      const here = cards[at].getBoundingClientRect();
      const best = cards.map((c, i) => ({ i, r: c.getBoundingClientRect() }))
        .map(({ i, r }) => ({ i, down: (r.top - here.top) * upDown, across: Math.abs(r.left + r.width / 2 - here.left - here.width / 2) }))
        .filter((c) => c.down > 4).sort((a, b) => a.down - b.down || a.across - b.across);
      const row = best.filter((c) => c.down < best[0].down + 4).sort((a, b) => a.across - b.across);
      next = row[0]?.i ?? at;
    }
    next = Math.max(0, Math.min(cards.length - 1, next));
    // Moving off an opened-by-search track mustn't close it.
    if (open === null) setOpen(places.length === 1 ? places[0].key : null);
    setCursor(next);
    cards[next].scrollIntoView({ block: 'nearest' });
  };

  let stop = -1;
  const card = (key, cls, active, onClick, track, title, detail, more = {}) => {
    const n = ++stop;
    return html`<button type="button" key=${key} class=${`track-card ${cls} ${active ? 'selected' : ''} ${n === at ? 'cursor' : ''}`} onClick=${onClick} ...${more}>
      <${TrackThumb} track=${track} /><strong>${title}</strong><span>${detail}</span></button>`;
  };

  return html`<div class="track-browser">
    <div class="track-tools">
      <input type="search" autofocus placeholder="Search by track, layout or place" aria-label="Search tracks" value=${query}
        onInput=${(e) => { setQuery(e.target.value); reset(); }} onKeyDown=${move} />
      <div class="choice" role="radiogroup" aria-label="Kind of track">${kinds.map(([v, l]) => html`<button key=${v} type="button" role="radio" aria-checked=${kind === v} onClick=${() => { setKind(v); reset(); }}>${l}</button>`)}</div>
    </div>
    ${places.length ? html`<div class="track-grid" ref=${grid}>${places.map((g) => {
      const [first] = g.tracks;
      const many = g.tracks.length > 1;
      const shown = many && isOpen(g);
      const active = g.tracks.some((t) => t.id === selected);
      // When a filter leaves one layout of several, the card stands for that layout.
      const label = many ? `${g.tracks.length} layouts` : sizes.get(g.key) > 1 ? first.layout : first.config;
      return html`${card(g.key, `${many ? 'many' : ''} ${shown ? 'open' : ''}`, active, () => choose({ g }), g.tracks.find((t) => t.id === selected) ?? g.tracks.find((t) => t.hasMap) ?? first, g.name,
          [label, g.location].filter(Boolean).join(' · ') || CATEGORY[first.category] || 'No details yet', many ? { 'aria-expanded': shown } : {})}
        ${shown && html`<section key=${`${g.key}/layouts`} class="track-layouts" aria-label=${`${g.name} layouts`}>
          <header><h3>${g.name}</h3>${onAdd && html`<button type="button" onClick=${() => onAdd(first)}>Add a layout</button>`}</header>
          <div class="track-grid">${g.tracks.map((t) => card(t.id, 'layout', t.id === selected, () => onPick(t), t, t.layout,
            [CATEGORY[t.category], keyFact(t)].filter(Boolean).join(' · ') || 'No details yet'))}</div>
        </section>`}`;
    })}</div>`
    : html`<div class="empty-note">${tracks.length ? `No tracks match${query ? ` “${query}”` : ' that filter'}.` : empty}</div>`}
  </div>`;
}
