// What each graphic looks like and how it moves. A builder returns its
// elements plus a timeline; the player in stage.js decides when to run it.
import { formatClock } from '/shared/graphics.js';
import { drawMap } from './map.js';

const OUT = 'cubic-bezier(.16, 1, .3, 1)';
const IN_OUT = 'cubic-bezier(.65, 0, .35, 1)';

export function h(tag, cls, ...kids) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
}

/** Shrink text until it fits the width available. */
function fit(el, max, from, min = 24) {
  let size = from;
  el.style.fontSize = `${size}px`;
  while (el.scrollWidth > max && size > min) el.style.fontSize = `${--size}px`;
}

const slideIn = [{ opacity: 0, transform: 'translateX(-34px)' }, { opacity: 1, transform: 'none' }];
const riseIn = [{ opacity: 0, transform: 'translateY(26px)' }, { opacity: 1, transform: 'none' }];
const stagger = (t, els, frames, at, gap = 55, dur = 480) => els.forEach((el, i) => t(el, frames, { at: at + i * gap, dur }));

/** The leaning panel: accent bar shoots up, then the panel wipes out of it. */
function board(side, content) {
  const bar = side && h('div', 'bar');
  const el = h('div', `board ${side || ''}`, bar, content);
  const closed = side === 'right' ? 'inset(-40px -40px -40px calc(100% - 10px))' : side ? 'inset(-40px calc(100% - 10px) -40px -40px)' : 'inset(-40px 50% -40px 50%)';
  return {
    el,
    enter(t) {
      if (bar) t(bar, [{ transform: 'scaleY(0)' }, { transform: 'none' }], { dur: 260, ease: IN_OUT });
      t(el, [{ clipPath: closed }, { clipPath: 'inset(-40px)' }], { at: bar ? 200 : 0, dur: 620 });
    },
    leave(t) {
      t(el, [{ clipPath: 'inset(-40px)' }, { clipPath: closed }], { at: 80, dur: 380, ease: IN_OUT });
      if (bar) t(bar, [{ transform: 'none' }, { transform: 'scaleY(0)' }], { at: 420, dur: 200, ease: IN_OUT });
      else t(el, [{ opacity: 1 }, { opacity: 0 }], { at: 400, dur: 80 });
    },
  };
}

/** Boards share one lifecycle: the frame persists while its content is swapped. */
function boardGraphic(side, wrap, fill) {
  return (data, env) => {
    const content = h('div', 'content');
    const b = board(side, content);
    const el = wrap ? h('div', wrap, b.el) : b.el;
    let parts = [];
    let tick = null;
    const set = (d) => {
      content.replaceChildren();
      const made = fill(content, d, env);
      parts = made.parts;
      tick = made.tick ?? null;
    };
    set(data);
    return {
      el,
      ready() { if (env.align) env.align(content); },
      tick: (now, live) => tick?.(now, live),
      enter(t) { b.enter(t); stagger(t, parts, slideIn, 380); },
      leave(t) { t(content, [{ opacity: 1 }, { opacity: 0 }], { dur: 180 }); b.leave(t); },
      async change(d, t) {
        const from = { width: `${b.el.offsetWidth}px`, height: `${b.el.offsetHeight}px` };
        await t(content, [{ opacity: 1, transform: getComputedStyle(content).transform }, { opacity: 0, transform: getComputedStyle(content).transform }], { dur: 160 }).done;
        set(d);
        this.ready();
        const to = { width: `${b.el.offsetWidth}px`, height: `${b.el.offsetHeight}px` };
        content.getAnimations().forEach((a) => a.cancel());
        if (from.width !== to.width || from.height !== to.height) t(b.el, [from, to], { dur: 420, release: true });
        stagger(t, parts, slideIn, 100, 45, 400);
      },
    };
  };
}

const talent = boardGraphic('left', null, (c, d) => {
  const people = d.people.map((p) => h('div', 'person', h('div', 'label', p.role), h('div', 'name big', p.name), p.social && h('div', 'social', p.social)));
  const producer = d.producer && h('div', 'producer', h('div', 'label', 'Producer'), h('div', 'who', d.producer));
  if (people.length) c.append(h('div', 'row', ...people));
  if (producer) c.append(producer);
  return { parts: [...people, producer].filter(Boolean) };
});

const raceinfo = boardGraphic('right', null, (c, d, env) => {
  const title = d.title && h('div', 'title label', d.title);
  const items = d.items.map((i) => h('div', 'item big', h('i'), i.key && h('span', 'key', `${i.key}${i.value ? ':' : ''}`), h('span', '', i.value)));
  if (title) c.append(title);
  c.append(...items);
  // Step each bullet sideways so the column runs parallel to the leaning edge.
  env.align = (root) => {
    const lean = Math.tan((env.theme.skew * Math.PI) / 180);
    const rows = root.querySelectorAll('.item');
    const first = rows[0]?.offsetTop ?? 0;
    rows.forEach((el) => { el.style.marginLeft = `${11 - (el.offsetTop - first) * lean}px`; });
  };
  return { parts: [title, ...items].filter(Boolean) };
});

const header = boardGraphic('', 'middle', (c, d) => {
  const text = h('div', 'text', d.text);
  const sub = d.sub && h('div', 'sub', d.sub);
  c.append(...[text, sub].filter(Boolean));
  return { parts: [text, sub].filter(Boolean) };
});

const interview = boardGraphic('left', null, (c, d) => {
  const number = d.number && h('div', 'number big', h('span', '', d.number));
  const lines = [d.kicker && h('div', 'label', d.kicker), d.name && h('div', 'name big', d.name), d.detail && h('div', 'detail', d.detail)].filter(Boolean);
  if (number) c.append(number);
  c.append(h('div', `lines ${number ? '' : 'no-number'}`, ...lines));
  return { parts: lines };
});

const countdown = boardGraphic('', 'middle', (c, d) => {
  const label = h('div', 'label', d.label);
  const clock = h('div', 'clock', formatClock(d.seconds));
  const done = h('div', 'done big', d.endText);
  done.hidden = true;
  c.append(label, clock, done);
  return {
    parts: [label, clock],
    tick(now, endsAt) {
      const end = endsAt ?? (d.mode === 'clock' ? d.at : null);
      const left = end == null ? (d.mode === 'clock' ? 0 : d.seconds) : (end - now) / 1000;
      const over = end != null && left <= 0;
      const text = formatClock(left);
      if (clock.textContent !== text) clock.textContent = text;
      label.hidden = clock.hidden = over && !!d.endText;
      done.hidden = !(over && d.endText);
    },
  };
});

/** "18-20° / 4°", "1.5mi", "45mph": digits large, units small and accented. */
function withUnits(value) {
  const out = [];
  const re = /°|(?<=\d)(mi|km\/h|km|mph)\b/g;
  let at = 0;
  for (const m of value.matchAll(re)) {
    out.push(value.slice(at, m.index), h('b', '', m[0]));
    at = m.index + m[0].length;
  }
  return [...out, value.slice(at)].filter((x) => x !== '');
}

function track(data, env) {
  const edgeL = h('div', 'edge l');
  const edgeR = h('div', 'edge r');
  const head = h('div', 'head');
  const box = h('div', 'map');
  const foot = h('div', 'foot');
  const face = h('div', 'face', head, box, foot);
  const el = h('div', 'card', face, edgeL, edgeR);
  let map = null;
  let words = [];
  let stats = [];

  function set(d) {
    const name = h('div', 'name', d.title);
    const place = h('div', 'place', d.subtitle);
    head.replaceChildren(name, place);
    stats = d.stats.map((s) => h('div', 'stat', h('span', 'k', s.label), h('span', 'v', ...withUnits(s.value))));
    foot.replaceChildren(...stats);
    foot.classList.toggle('bare', !stats.length);
    fit(name, 1160, 90);
    fit(place, 1160, 28, 14);
    words = [name, place];
    box.replaceChildren();
    map = drawMap(box, env.markup, { solid: d.mapStyle === 'solid', pits: d.showPits, turns: d.showTurns, laps: d.showLap && !env.still, direction: d.track?.direction, usual: d.track?.usual });
    if (!map && !d.track) box.append(h('div', 'nomap', d.title ? 'Map coming soon' : ''));
  }

  function draw(t, at) {
    if (!map) return;
    const long = map.lines.length > 6 ? 900 : 1300;
    for (const p of map.lines) {
      p.setAttribute('pathLength', 1);
      p.style.strokeDasharray = '1 1';
      t(p, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { at, dur: long, ease: IN_OUT, release: true }).done.then(() => {
        p.removeAttribute('pathLength');
        p.style.strokeDasharray = '';
      });
    }
    for (const p of map.whole) t(p, [{ opacity: 0 }, { opacity: 1 }], { at: at + long - 250, dur: 400 });
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    if (map.inactive) t(map.inactive, fade, { at, dur: 500 });
    if (map.pit) t(map.pit, fade, { at: at + long - 350, dur: 500 });
    if (map.turns) t(map.turns, fade, { at: at + long - 200, dur: 500 });
    if (map.sf) t(map.sf, fade, { at: at + long - 100, dur: 350 });
    lap(t, at + long);
  }

  function lap(t, at) {
    if (!map?.lapSvg) return;
    t(map.lapSvg, [{ opacity: 0 }, { opacity: 1 }], { at, dur: 600 });
    for (const c of map.comets) {
      c.el.animate([{ strokeDashoffset: c.from }, { strokeDashoffset: c.to }], { duration: 9000, delay: at, iterations: Infinity, fill: 'backwards' });
    }
  }

  return {
    el,
    ready() { set(data); },
    /** Jump straight to the finished picture. */
    settle() { lap((e) => e, 0); },
    enter(t) {
      // The two accent edges start together in the middle and pull the card open.
      const spread = { dur: 700, ease: OUT };
      t(edgeL, [{ transform: 'translateX(610px)' }, { transform: 'none' }], { at: 220, ...spread });
      t(edgeR, [{ transform: 'translateX(-610px)' }, { transform: 'none' }], { at: 220, ...spread });
      t(face, [{ clipPath: 'inset(0 50%)' }, { clipPath: 'inset(-120px)' }], { at: 220, ...spread });
      t(el, [{ transform: 'scaleY(0)' }, { transform: 'none' }], { dur: 260, ease: IN_OUT });
      stagger(t, words, riseIn, 560, 90, 520);
      draw(t, 700);
      stagger(t, stats, riseIn, 900, 110, 520);
    },
    leave(t) {
      const shut = { at: 60, dur: 380, ease: IN_OUT };
      t(edgeL, [{ transform: 'none' }, { transform: 'translateX(610px)' }], shut);
      t(edgeR, [{ transform: 'none' }, { transform: 'translateX(-610px)' }], shut);
      t(face, [{ clipPath: 'inset(-120px)' }, { clipPath: 'inset(0 50%)' }], shut);
      t(el, [{ transform: 'none' }, { transform: 'scaleY(0)' }], { at: 420, dur: 200, ease: IN_OUT });
    },
    async change(d, t) {
      const fade = [{ opacity: 1 }, { opacity: 0 }];
      // Only the contents leave; the card, grid and footer bar stay put.
      await Promise.all([...head.children, ...box.children, ...foot.children].map((e) => t(e, fade, { dur: 220 }).done));
      set(d);
      stagger(t, words, riseIn, 0, 80, 460);
      draw(t, 120);
      stagger(t, stats, riseIn, 180, 90, 460);
    },
  };
}

export const BUILDERS = { talent, track, raceinfo, header, interview, countdown };
