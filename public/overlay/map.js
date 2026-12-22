import { splitSubpaths } from '/shared/path.js';
import { getAgain } from '/assets/link.js';

const NS = 'http://www.w3.org/2000/svg';
const cache = new Map();

/** Fetch a track's normalised markup once per version. Resolves to null if it can't be had. */
export function loadMap(track, key) {
  if (!track) return Promise.resolve(null);
  const k = `${track.id}:${track.v}`;
  if (!cache.has(k)) {
    const q = new URLSearchParams({ v: track.v, ...(key ? { key } : {}) });
    const attempt = getAgain(`/api/tracks/${track.id}/map?${q}`).then((r) => (r.ok ? r.text() : null)).catch(() => null);
    cache.set(k, attempt);
    // Don't remember a failure: the next take should try again.
    attempt.then((m) => m ?? cache.delete(k));
  }
  return cache.get(k);
}

function parse(markup) {
  const doc = new DOMParser().parseFromString(`<svg xmlns="${NS}" class="trackmap">${markup}</svg>`, 'image/svg+xml');
  return doc.querySelector('parsererror') ? null : document.importNode(doc.documentElement, true);
}

/**
 * Draw a map into `box` (which must already be on the page, so it can be measured).
 * Returns the pieces an animation needs, or null when there is nothing to draw.
 */
export function drawMap(box, markup, { solid = false, pits = true, turns = false, laps = false, direction = '', line = 2, pad = [70, 34] } = {}) {
  const svg = markup && parse(markup);
  if (!svg) return null;
  const layer = (name) => svg.querySelector(`[data-layer="${name}"]`);
  if (!pits) layer('pit')?.remove();
  if (!turns) layer('turns')?.remove();
  svg.classList.toggle('solid', solid);
  svg.style.setProperty('--line', line);
  box.append(svg);

  // Fit to what is actually drawn; source files rarely crop themselves.
  const b = svg.getBBox();
  const w = Math.max(1, box.clientWidth - pad[0] * 2);
  const h = Math.max(1, box.clientHeight - pad[1] * 2);
  const u = Math.max(b.width / w, b.height / h) || 1;
  const vw = box.clientWidth * u;
  const vh = box.clientHeight * u;
  const viewBox = `${b.x + b.width / 2 - vw / 2} ${b.y + b.height / 2 - vh / 2} ${vw} ${vh}`;
  svg.setAttribute('viewBox', viewBox);
  svg.style.setProperty('--u', u);

  // Give each edge of the circuit its own line so they can be drawn together.
  const lines = [];
  for (const path of layer('track')?.querySelectorAll('path') ?? []) {
    path.classList.add('whole');
    for (const sub of splitSubpaths(path.getAttribute('d'))) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', sub.d);
      p.setAttribute('class', sub.closed ? 'line' : 'line open');
      if (path.hasAttribute('transform')) p.setAttribute('transform', path.getAttribute('transform'));
      path.after(p);
      lines.push(p);
    }
  }

  let lapSvg = null;
  const comets = [];
  const longest = lines.map((p) => [p.getTotalLength(), p]).sort((a, b2) => b2[0] - a[0])[0]?.[1];
  if (laps && longest) {
    // Kept apart from the glowing layers so those aren't repainted every frame.
    lapSvg = document.createElementNS(NS, 'svg');
    lapSvg.setAttribute('class', 'trackmap laps');
    lapSvg.setAttribute('viewBox', viewBox);
    lapSvg.style.setProperty('--u', u);
    const holder = longest.closest('g[transform]')?.cloneNode(false) ?? document.createElementNS(NS, 'g');
    lapSvg.append(holder);
    const forward = !direction || winding(longest) === direction;
    for (const [len, opacity] of [[0.09, 0.2], [0.05, 0.45], [0.018, 1]]) {
      const c = longest.cloneNode();
      c.setAttribute('class', 'comet');
      c.setAttribute('pathLength', 1);
      c.setAttribute('stroke-opacity', opacity);
      c.style.strokeDasharray = `${len} ${1 - len}`;
      holder.append(c);
      comets.push({ el: c, from: forward ? len : 0, to: forward ? len - 1 : 1 });
    }
    box.append(lapSvg);
  }
  return { svg, lines, whole: [...svg.querySelectorAll('.whole')], pit: layer('pit'), sf: layer('sf'), turns: layer('turns'), inactive: layer('inactive'), lapSvg, comets };
}

/** Which way round the screen a closed line runs: 'cw' or 'ccw'. */
export function winding(path) {
  const total = path.getTotalLength();
  const N = 64;
  let area = 0;
  let prev = path.getPointAtLength(0);
  for (let i = 1; i <= N; i++) {
    const p = path.getPointAtLength((total * i) / N);
    area += prev.x * p.y - p.x * prev.y;
    prev = p;
  }
  return area > 0 ? 'cw' : 'ccw';
}
