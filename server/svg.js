// Uploaded track SVGs are inlined into pages, so nothing from the original
// file is passed through: it is tokenised, a small set of shape elements and
// numeric attributes is kept, and new markup is written from those.

const SHAPES = {
  path: ['d'],
  polygon: ['points'],
  polyline: ['points'],
  line: ['x1', 'y1', 'x2', 'y2'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  text: ['x', 'y', 'font-size', 'text-anchor'],
  tspan: ['x', 'y', 'dx', 'dy', 'font-size'],
};
const PRINTS_NOTHING = new Set(['defs', 'clippath', 'mask', 'symbol', 'marker', 'pattern', 'style', 'script', 'title', 'desc', 'metadata', 'foreignobject', 'lineargradient', 'radialgradient', 'filter', 'image', 'use']);
const NUMERIC = /^[\d\s.,+\-eEa-zA-Z()%]*$/;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export class SvgError extends Error {}

const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Text sizes set by class in the file's own stylesheet, which is how iRacing sizes its corner numbers. */
function classSizes(source) {
  const sizes = new Map();
  for (const [, css] of source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const size = fontSize(body);
      if (size) for (const [, name] of selectors.matchAll(/\.([\w-]+)/g)) sizes.set(name, size);
    }
  }
  return sizes;
}
const fontSize = (css) => /(?:^|[;\s])font-size\s*:\s*(\d+(?:\.\d+)?)(?:px)?\s*(?:;|$)/.exec(css ?? '')?.[1];

function parse(source) {
  const sizes = classSizes(source);
  const text = source
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/gi, '');
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<(\/?)([a-zA-Z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const top = stack.at(-1);
    if (m[5] !== undefined) {
      if (m[5].trim()) top.children.push({ text: decode(m[5]) });
      continue;
    }
    const name = m[2].replace(/^svg:/, '').toLowerCase();
    if (m[1]) {
      const at = stack.findLastIndex((n) => n.name === name);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3]);
    if (name === 'text' || name === 'tspan') {
      const size = fontSize(attrs.style) ?? (attrs.class ?? '').split(/\s+/).map((k) => sizes.get(k)).findLast(Boolean);
      if (size) attrs['font-size'] = size;
    }
    const node = { name, attrs, children: [] };
    top.children.push(node);
    if (!m[4]) {
      if (stack.length > 200) throw new SvgError('That SVG is nested too deeply.');
      stack.push(node);
    }
  }
  const svg = root.children.find((n) => n.name === 'svg');
  if (!svg) throw new SvgError("That file doesn't contain an SVG drawing.");
  return svg;
}

/** Which part of the map a group id or file name describes. */
export function layerFor(label) {
  const s = (label || '').toLowerCase().replace(/\.svg$/, '');
  if (!s) return null;
  if (/background/.test(s)) return 'skip';
  if (/inactive/.test(s)) return 'inactive';
  if (/start|finish|^sf\b|sf[-_ ]?(layer|line)/.test(s)) return 'sf';
  if (/pit|merge/.test(s)) return 'pit';
  if (/turn|corner/.test(s)) return 'turns';
  if (/active|track|circuit|racing/.test(s)) return 'track';
  return null;
}

const hidden = (a) => a.display === 'none' || /display\s*:\s*none/.test(a.style || '');

function writeShape(node) {
  const out = [];
  for (const key of SHAPES[node.name]) {
    const v = node.attrs[key];
    if (v !== undefined && NUMERIC.test(v)) out.push(`${key}="${escape(v.trim().replace(/\s+/g, ' '))}"`);
  }
  if (node.attrs.transform && NUMERIC.test(node.attrs.transform)) out.push(`transform="${escape(node.attrs.transform.trim())}"`);
  // Closed pit and start/finish shapes are drawn as solids, open ones as lines.
  if (node.name === 'path' && /z\s*$/i.test(node.attrs.d || '')) out.push('data-closed="1"');
  if (node.name === 'text' || node.name === 'tspan') {
    const inner = node.children
      .map((c) => (c.text !== undefined ? escape(c.text.replace(/\s+/g, ' ')) : c.name === 'tspan' && !hidden(c.attrs) ? writeShape(c) : ''))
      .join('');
    return inner.trim() ? `<${node.name} ${out.join(' ')}>${inner}</${node.name}>` : '';
  }
  return out.length ? `<${node.name} ${out.join(' ')}/>` : '';
}

const layersInside = (node, found = new Set()) => {
  for (const c of node.children) {
    if (!c.name || PRINTS_NOTHING.has(c.name)) continue;
    const l = layerFor(c.attrs.id);
    if (l) found.add(l);
    layersInside(c, found);
  }
  return found;
};

/**
 * A named group assigns its contents to a layer. Once inside a specific layer
 * (pits, start/finish, turns) deeper ids are just decoration; inside a generic
 * wrapper such as id="Track_Map", more precisely named groups win.
 */
function layerOf(node, inherited) {
  const own = layerFor(node.attrs.id);
  if (own === 'skip') return 'skip';
  if (!own || (inherited && inherited !== 'track')) return inherited;
  if (own === 'track' && [...layersInside(node)].some((l) => l !== 'track')) return inherited;
  return own;
}

function collect(node, layer, transform, into) {
  for (const child of node.children) {
    if (!child.name || PRINTS_NOTHING.has(child.name) || hidden(child.attrs)) continue;
    const target = layerOf(child, layer);
    if (target === 'skip') continue;
    if (SHAPES[child.name]) {
      const shape = writeShape(child);
      if (shape) (into[target ?? 'track'] ??= []).push(transform ? `<g transform="${escape(transform)}">${shape}</g>` : shape);
    } else if (['g', 'a', 'svg', 'switch'].includes(child.name)) {
      const t = child.attrs.transform;
      collect(child, target, t && NUMERIC.test(t) ? `${transform} ${t}`.trim() : transform, into);
    }
  }
}

const ORDER = ['inactive', 'track', 'pit', 'sf', 'turns'];

/**
 * Normalise either one SVG or a set of iRacing layer files into the markup we
 * store: `<g data-layer="track">…</g><g data-layer="pit">…</g>…`
 * @param {string | Record<string, string>} input
 */
export function normaliseTrackSvg(input) {
  const files = typeof input === 'string' ? { '': input } : input;
  const layers = {};
  for (const [name, source] of Object.entries(files)) {
    if (typeof source !== 'string') throw new SvgError('Expected SVG text.');
    if (source.length > 5_000_000) throw new SvgError('That SVG is over 5 MB. Simplify it before uploading.');
    const fileLayer = layerFor(name);
    if (fileLayer === 'skip') continue;
    const svg = parse(source);
    if (fileLayer) {
      // The file name says what this is; ids inside it are just decoration.
      const own = {};
      collect(stripIds(svg), fileLayer, '', own);
      for (const list of Object.values(own)) (layers[fileLayer] ??= []).push(...list);
    } else {
      collect(svg, null, '', layers);
    }
  }
  if (!layers.track?.length) throw new SvgError('No track outline found in that SVG.');
  return ORDER.filter((l) => layers[l]?.length)
    .map((l) => `<g data-layer="${l}">${layers[l].join('')}</g>`)
    .join('');
}

function stripIds(node) {
  return { ...node, attrs: { ...node.attrs, id: undefined }, children: node.children.map((c) => (c.name ? stripIds(c) : c)) };
}
