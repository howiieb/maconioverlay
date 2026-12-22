// Facts about real tracks that iRacing doesn't publish in a usable form:
// opening year, banking in the turns, corner count. They live in
// seed/facts.json and only ever fill gaps, so anything typed in wins.
import { readFileSync } from 'node:fs';

const FACTS = JSON.parse(readFileSync(new URL('../seed/facts.json', import.meta.url), 'utf8'));

const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\[(legacy|retired)\]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const byName = new Map(FACTS.flatMap((f) => f.names.map((n) => [fold(n), f])));
const byPath = FACTS.filter((f) => f.path).sort((a, b) => b.path.length - a.path.length);

export const isOval = (track) => /oval/.test(track.category || '');

/** A layout's own figure. No layout name, or plain "Oval", means the main one. */
function forLayout(values, config) {
  if (!values) return undefined;
  const layout = fold(config);
  const own = Object.entries(values).find(([k]) => fold(k) === layout);
  if (own) return own[1];
  return layout === '' || layout === 'oval' ? Object.values(values)[0] : undefined;
}

/**
 * What's known about a layout. `path` is iRacing's own folder for it, such as
 * `homestead\oval`, which survives a track being renamed.
 */
export function factsFor({ name, config, category, path }) {
  const folder = String(path ?? '').toLowerCase().replace(/\\/g, '/');
  const entry = byName.get(fold(name)) ?? byPath.find((f) => folder === f.path || folder.startsWith(`${f.path}/`));
  if (!entry) return {};
  const facts = { opened: entry.opened };
  // With no kind set yet, whichever figure exists says what it is.
  if (!category || isOval({ category })) facts.banking = forLayout(entry.banking, config);
  if (!isOval({ category })) facts.turns = forLayout(entry.turns, config);
  return facts;
}

/** "18 to 20 degrees in turns, 4 degrees on straights" -> "18-20°" */
export function turnBanking(text) {
  const source = String(text ?? '').trim();
  const figures = [...source.matchAll(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(?:°|deg\w*)([^\d]*)/gi)]
    .map(([, from, to, about]) => ({ value: `${from}${to ? `-${to}` : ''}°`, about: about.toLowerCase() }));
  const hit = figures.find((f) => /turn|corner|curve/.test(f.about)) ?? (figures.length === 1 && !/straight|stretch/.test(figures[0].about) ? figures[0] : null);
  return hit?.value ?? '';
}

/**
 * The highest corner number printed on a map. Corner numbers are what viewers
 * can check the figure against, but only trust them if few are missing.
 */
export function countTurns(svg) {
  const layer = /<g data-layer="turns">(.*?)(?=<g data-layer=|$)/s.exec(svg ?? '')?.[1] ?? '';
  const seen = new Set();
  for (const [, inner] of layer.matchAll(/<text[^>]*>(.*?)<\/text>/gs)) {
    const n = /^t?(\d{1,3})[a-z]?$/i.exec(inner.replace(/<[^>]*>/g, '').trim())?.[1];
    if (Number(n)) seen.add(Number(n));
  }
  const top = Math.max(0, ...seen);
  return top >= 3 && seen.size >= top * 0.8 ? top : null;
}
