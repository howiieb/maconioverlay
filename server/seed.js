import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Fill a brand-new library with the talent list and track from the original overlays. */
export function seed(library, root) {
  const read = (name) => readFileSync(join(root, 'seed', name), 'utf8');
  for (const person of JSON.parse(read('people.json'))) library.savePerson(null, person);
  for (const { svg, ...track } of JSON.parse(read('tracks.json'))) library.saveTrack(null, { ...track, svg: read(svg) });
}
