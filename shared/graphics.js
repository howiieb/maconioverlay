// Single source of truth for what graphics exist, what data they hold, and how
// an editable draft becomes the self-contained payload an overlay can draw.
// Loaded by the server and by the browser, so: no imports, no platform APIs.

/** Screen areas. Two graphics in clashing areas can't share the screen. */
export function zonesClash(a, b) {
  return a === 'full' || b === 'full' || a === b;
}

const LAYOUT = { x: 0, y: 0, scale: 1 };

export const STAT_FIELDS = {
  opened: 'Opened',
  length: 'Length',
  banking: 'Banking',
  turns: 'Turns',
  pitSpeed: 'Pit speed',
  config: 'Layout',
};

export const TYPES = {
  talent: {
    label: 'Commentators',
    zone: 'left',
    defaults: () => ({
      people: [
        { personId: null, name: '', social: '', role: 'Commentator' },
        { personId: null, name: '', social: '', role: 'Commentator' },
      ],
      producer: { personId: null, name: '' },
      showProducer: true,
      showSocial: true,
      layout: { ...LAYOUT },
    }),
  },
  track: {
    label: 'Track map',
    zone: 'full',
    defaults: () => ({
      trackId: null,
      title: '',
      subtitle: '',
      stats: 'auto',
      units: 'mi',
      mapStyle: 'outline',
      showPits: true,
      showTurns: false,
      showLap: true,
      layout: { ...LAYOUT },
    }),
  },
  raceinfo: {
    label: 'Race info',
    zone: 'right',
    defaults: () => ({
      title: 'Race information',
      items: [
        { key: '', value: '200 laps' },
        { key: 'Stage 1', value: 'Lap 45' },
        { key: 'Stage 2', value: 'Lap 90' },
        { key: 'Tire sets', value: '6' },
        { key: 'Incident limit', value: '13x' },
      ],
      layout: { ...LAYOUT },
    }),
  },
  header: {
    label: 'Title card',
    zone: 'centre',
    defaults: () => ({ text: 'Heat 1', sub: '', layout: { ...LAYOUT } }),
  },
  interview: {
    label: 'Interview strap',
    zone: 'left',
    defaults: () => ({ kicker: 'Race winner', number: '', name: '', detail: '', layout: { ...LAYOUT } }),
  },
  countdown: {
    label: 'Countdown',
    zone: 'centre',
    defaults: () => ({
      label: 'Race starts in',
      endText: 'Starting soon',
      mode: 'duration',
      seconds: 300,
      at: null,
      layout: { ...LAYOUT },
    }),
  },
};

export const DEFAULT_THEME = {
  accent: '#ffde01',
  panel: '#050505',
  text: '#ffffff',
  font: 'industry',
  skew: 15,
  motion: 'full',
  speed: 1,
};

export const FONTS = {
  industry: { label: 'Industry (falls back to Barlow)', stack: '"Industry Test", "Industry", "Barlow Condensed", sans-serif' },
  barlow: { label: 'Barlow Condensed', stack: '"Barlow Condensed", sans-serif' },
  impact: { label: 'Impact', stack: 'Impact, "Haettenschweiler", "Barlow Condensed", sans-serif' },
  bahnschrift: { label: 'Bahnschrift Condensed', stack: '"Bahnschrift Condensed", "Bahnschrift", "Barlow Condensed", sans-serif' },
};

export const MOTIONS = { full: 'Full', fade: 'Fade only', cut: 'Cut' };

// ---------------------------------------------------------------- cleaning

const str = (v, max = 200) => (v == null ? '' : String(v)).slice(0, max);
const num = (v, lo, hi, dflt) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const id = (v) => (Number.isInteger(v) && v > 0 ? v : null);
const oneOf = (v, options, dflt) => (options.includes(v) ? v : dflt);
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []).filter((x) => x && typeof x === 'object');

function cleanLayout(l) {
  l = l && typeof l === 'object' ? l : {};
  return {
    x: Math.round(num(l.x, -1920, 1920, 0)),
    y: Math.round(num(l.y, -1080, 1080, 0)),
    scale: num(l.scale, 0.25, 3, 1),
  };
}

const CLEAN = {
  talent: (d) => ({
    people: list(d.people, 4).map((p) => ({
      personId: id(p.personId),
      name: str(p.name, 80),
      social: str(p.social, 80),
      role: str(p.role, 40),
    })),
    producer: { personId: id(d.producer?.personId), name: str(d.producer?.name, 80) },
    showProducer: !!d.showProducer,
    showSocial: !!d.showSocial,
  }),
  track: (d) => ({
    trackId: id(d.trackId),
    title: str(d.title, 80),
    subtitle: str(d.subtitle, 80),
    stats: Array.isArray(d.stats) ? d.stats.filter((s) => s in STAT_FIELDS).slice(0, 4) : 'auto',
    units: oneOf(d.units, ['mi', 'km'], 'mi'),
    mapStyle: oneOf(d.mapStyle, ['outline', 'solid'], 'outline'),
    showPits: !!d.showPits,
    showTurns: !!d.showTurns,
    showLap: !!d.showLap,
  }),
  raceinfo: (d) => ({
    title: str(d.title, 60),
    items: list(d.items, 10).map((i) => ({ key: str(i.key, 40), value: str(i.value, 80) })),
  }),
  header: (d) => ({ text: str(d.text, 80), sub: str(d.sub, 100) }),
  interview: (d) => ({
    kicker: str(d.kicker, 60),
    number: str(d.number, 4),
    name: str(d.name, 80),
    detail: str(d.detail, 100),
  }),
  countdown: (d) => ({
    label: str(d.label, 60),
    endText: str(d.endText, 60),
    mode: oneOf(d.mode, ['duration', 'clock'], 'duration'),
    seconds: Math.round(num(d.seconds, 1, 86400, 300)),
    at: Number.isFinite(d.at) ? d.at : null,
  }),
};

/** Force arbitrary input into the known shape for a type, filling defaults. */
export function cleanData(type, data) {
  const merged = { ...TYPES[type].defaults(), ...(data && typeof data === 'object' ? data : {}) };
  return { ...CLEAN[type](merged), layout: cleanLayout(merged.layout) };
}

export function cleanTheme(theme) {
  const t = { ...DEFAULT_THEME, ...(theme && typeof theme === 'object' ? theme : {}) };
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  return {
    accent: hex(t.accent, DEFAULT_THEME.accent),
    panel: hex(t.panel, DEFAULT_THEME.panel),
    text: hex(t.text, DEFAULT_THEME.text),
    font: Object.hasOwn(FONTS, t.font) ? t.font : DEFAULT_THEME.font,
    skew: num(t.skew, 0, 20, DEFAULT_THEME.skew),
    motion: Object.hasOwn(MOTIONS, t.motion) ? t.motion : DEFAULT_THEME.motion,
    speed: num(t.speed, 0.5, 2, DEFAULT_THEME.speed),
  };
}

// --------------------------------------------------------------- resolving

const trim = (n, dp) => String(Number(n.toFixed(dp)));

export function trackStats(track, wanted, units) {
  const all = {
    opened: track.opened,
    length: track.lengthMi ? (units === 'km' ? `${trim(track.lengthMi * 1.609344, 2)}km` : `${trim(track.lengthMi, 3)}mi`) : '',
    banking: track.banking,
    turns: track.turns ? String(track.turns) : '',
    pitSpeed: track.pitSpeed ? (units === 'km' ? `${Math.round(track.pitSpeed * 1.609344)}km/h` : `${track.pitSpeed}mph`) : '',
    config: track.config,
  };
  // "Auto" picks what matters for the kind of track, and never shows a blank.
  const order = Array.isArray(wanted)
    ? wanted
    : /oval/.test(track.category || '')
      ? ['opened', 'length', 'banking', 'turns', 'pitSpeed']
      : ['opened', 'length', 'turns', 'pitSpeed'];
  const stats = order.filter((k) => all[k]).map((k) => ({ label: STAT_FIELDS[k], value: String(all[k]) }));
  return Array.isArray(wanted) ? stats : stats.slice(0, 3);
}

/**
 * Turn a draft (which references library entries by id) into the snapshot that
 * goes on air. `lib` supplies person(id) and track(id), each returning null
 * for an entry that no longer exists.
 */
export function resolveData(type, data, lib) {
  if (type === 'talent') {
    const look = (p) => {
      const found = p.personId && lib.person(p.personId);
      return found ? { ...p, name: found.name, social: found.social } : p;
    };
    const producer = data.showProducer ? look(data.producer).name : '';
    return {
      people: data.people
        .map(look)
        .filter((p) => p.name)
        .map((p) => ({ role: p.role, name: p.name, social: data.showSocial ? p.social || '' : '' })),
      producer,
      layout: data.layout,
    };
  }
  if (type === 'track') {
    const t = data.trackId && lib.track(data.trackId);
    return {
      // Ovals run anticlockwise and most road courses clockwise unless told otherwise.
      track: t?.hasMap ? { id: t.id, v: t.svgVersion, direction: t.direction || (/oval/.test(t.category) ? 'ccw' : 'cw') } : null,
      title: data.title || t?.name || '',
      subtitle: data.subtitle || [t?.config, t?.location].filter(Boolean).join(' · ') || '',
      stats: t ? trackStats(t, data.stats, data.units) : [],
      mapStyle: data.mapStyle,
      showPits: data.showPits,
      showTurns: data.showTurns,
      showLap: data.showLap,
      layout: data.layout,
    };
  }
  if (type === 'raceinfo') {
    return { ...data, items: data.items.filter((i) => i.key || i.value) };
  }
  return data;
}

/** One line describing a graphic's content, for the console's cue list. */
export function summarise(type, r) {
  if (!r) return '';
  switch (type) {
    case 'talent': return r.people.map((p) => p.name).join(', ') || 'Nobody picked yet';
    case 'track': return r.title || 'No track picked yet';
    case 'raceinfo': return r.items.map((i) => (i.key ? `${i.key} ${i.value}` : i.value)).join(', ') || 'Empty';
    case 'header': return [r.text, r.sub].filter(Boolean).join(' / ') || 'Empty';
    case 'interview': return [r.number && `#${r.number}`, r.name, r.kicker].filter(Boolean).join(' ') || 'Empty';
    case 'countdown': return r.mode === 'clock' ? `${r.label} (to a set time)` : `${r.label} ${formatClock(r.seconds)}`;
    default: return '';
  }
}

export function formatClock(total) {
  const s = Math.max(0, Math.ceil(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Key-order-independent equality for the plain JSON used in show state. */
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}
