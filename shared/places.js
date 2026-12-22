// Groups a flat list of tracks into places: one entry per circuit, with every
// layout of it underneath. Loaded by the browser and by tests, so no imports.

// Circuits iRacing lists under more than one name.
const SAME_PLACE = {
  'Circuit Park Zandvoort': 'Circuit Zandvoort',
  'Daytona Rallycross and Dirt Road': 'Daytona International Speedway',
  'Nürburgring Combined': 'Nürburgring',
  'Nürburgring Grand-Prix-Strecke': 'Nürburgring',
  'Nürburgring Nordschleife': 'Nürburgring',
};

const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Which place a track belongs to, and what to call this layout beneath it. */
export function placeOf({ name, config }) {
  // "[Legacy] Phoenix Raceway - 2008" is an older scan of Phoenix Raceway.
  const legacy = /^\[(?:legacy|retired)\]\s*(?:-\s*)?(.+?)(?:\s+-\s+(\d{4}))?$/i.exec(name);
  const plain = legacy ? legacy[1] : name;
  const place = SAME_PLACE[plain] ?? plain;
  const part = plain.startsWith(`${place} `) ? plain.slice(place.length + 1) : '';
  const layout = [part, config, legacy && (legacy[2] ?? 'Legacy')].filter(Boolean).join(', ');
  return { place, layout: layout || 'Main layout' };
}

/** @returns {{ key: string, name: string, location: string, tracks: object[] }[]} in the order given */
export function groupByPlace(tracks) {
  const groups = new Map();
  for (const t of tracks) {
    const { place, layout } = placeOf(t);
    const key = fold(place);
    if (!groups.has(key)) groups.set(key, { key, name: place, location: '', tracks: [] });
    const g = groups.get(key);
    g.location ||= t.location;
    g.tracks.push({ ...t, layout });
  }
  // The main layout first, then the rest, then retired scans.
  const old = (t) => /^\[(legacy|retired)\]/i.test(t.name) || / - (19|20)\d\d$/.test(t.config);
  const rank = (t) => (old(t) ? 2 : /^(oval)?$/i.test(t.config) ? 0 : 1);
  for (const g of groups.values()) g.tracks.sort((a, b) => rank(a) - rank(b));
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}
