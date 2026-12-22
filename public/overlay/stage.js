// Plays graphics on and off. Give it the latest wanted state as often as you
// like; it works out what has to animate.
import { FONTS, same } from '/shared/graphics.js';
import { BUILDERS, h } from './graphics.js';
import { loadMap } from './map.js';

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Black or white, whichever reads better on the given colour. */
function readableOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#050505' : '#ffffff';
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const fade = (hex, pct) => `rgba(${rgb(hex).join(', ')}, ${pct / 100})`;
const lift = (hex, pct) => `rgb(${rgb(hex).map((c) => Math.round(c + ((255 - c) * pct) / 100)).join(', ')})`;
// Every see-through or lightened tint the stylesheets use.
const TINTS = { accent: [40, 50], panel: [95], text: [20, 25, 40, 45, 53, 80, 87] };

export function applyTheme(el, theme) {
  for (const [k, steps] of Object.entries(TINTS)) for (const pct of steps) el.style.setProperty(`--${k}-${pct}`, fade(theme[k], pct));
  for (const pct of [2, 7]) el.style.setProperty(`--panel-lift-${pct}`, lift(theme.panel, pct));
  const vars = { accent: theme.accent, 'on-accent': readableOn(theme.accent), panel: theme.panel, text: theme.text, skew: `${theme.skew}deg`, font: FONTS[theme.font].stack };
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(`--${k}`, v);
}

export function createStage(root, { mapKey, still = false } = {}) {
  const slots = new Map();
  let theme = null;
  let clockSkew = 0;

  /** Animation factory for one view. Tracks what it starts so it can be cut short. */
  function timeline(view) {
    const t = (el, frames, { at = 0, dur = 400, ease = 'cubic-bezier(.16, 1, .3, 1)', release = false } = {}) => {
      const anim = el.animate(frames, { delay: at / theme.speed, duration: dur / theme.speed, easing: ease, fill: release ? 'backwards' : 'both' });
      view.anims.push(anim);
      // OBS pauses animation frames for hidden sources, so lean on a timer too.
      const done = Promise.race([anim.finished.catch(() => {}), wait((at + dur) / theme.speed + 150)]);
      return { done };
    };
    return t;
  }

  /** Never wait long for a map: until it settles, the graphic can't be taken out. */
  async function mapFor(slot, track) {
    if (!track) return null;
    let late = false;
    const loading = loadMap(track, mapKey);
    loading.then((markup) => {
      if (!late || !markup || !slot.want.visible || !same(slot.want.data.track, track)) return;
      slot.late = true; // draw it in now that it's here
      pump(slot);
    });
    return Promise.race([loading, wait(4000).then(() => { late = true; return null; })]);
  }

  async function build(slot, want) {
    const env = { theme, still };
    if (want.type === 'track') env.markup = await mapFor(slot, want.data.track);
    const gfx = BUILDERS[want.type](want.data, env);
    const { x, y, scale } = want.data.layout;
    const el = h('div', `gfx ${want.type}`, gfx.el);
    el.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    el.style.zIndex = want.z;
    return { gfx, el, env, data: want.data, takenAt: want.takenAt, endsAt: want.endsAt, theme, anims: [] };
  }

  function show(slot, view, { animate, delay = 0 }) {
    root.append(view.el);
    view.gfx.ready?.();
    slot.view = view;
    tick(view);
    if (animate === 'none' || theme.motion === 'cut') return view.gfx.settle?.();
    if (animate === 'fade' || theme.motion === 'fade') {
      view.gfx.settle?.();
      timeline(view)(view.el, [{ opacity: 0 }, { opacity: 1 }], { at: delay, dur: 300 });
      return;
    }
    const t = timeline(view);
    view.gfx.enter((el, frames, o = {}) => t(el, frames, { ...o, at: (o.at ?? 0) + delay }));
  }

  async function hide(view, { animate }) {
    if (animate !== 'none' && theme.motion !== 'cut') {
      view.anims.forEach((a) => { try { a.finish(); } catch { /* endless ones can't finish */ } });
      if (theme.motion === 'fade') await timeline(view)(view.el, [{ opacity: 1 }, { opacity: 0 }], { dur: 250 }).done;
      else {
        view.gfx.leave(timeline(view));
        await wait(640 / theme.speed);
      }
    }
    view.el.remove();
  }

  const looksSame = (view, want) => same(view.data, want.data) && view.theme === theme;

  async function pump(slot) {
    if (slot.busy) return;
    slot.busy = true;
    try {
      for (;;) {
        const want = slot.want;
        const { view } = slot;
        const late = slot.late;
        slot.late = false;
        if (!want.visible) {
          if (view) { slot.view = null; await hide(view, want); }
        } else if (!view || view.takenAt !== want.takenAt || slot.replay) {
          slot.replay = false;
          const next = await build(slot, want);
          if (slot.want !== want && !slot.want.visible) continue;
          if (view) { view.el.remove(); slot.view = null; }
          show(slot, next, want);
        } else if (late || !looksSame(view, want)) {
          const layoutOnly = !late && view.theme === theme && same({ ...view.data, layout: null }, { ...want.data, layout: null });
          if (layoutOnly) {
            const { x, y, scale } = want.data.layout;
            const to = `translate(${x}px, ${y}px) scale(${scale})`;
            if (want.animate === 'full') view.el.animate([{ transform: view.el.style.transform }, { transform: to }], { duration: 400, easing: 'ease-in-out' });
            view.el.style.transform = to;
            view.data = want.data;
          } else if (want.animate !== 'full' || theme.motion !== 'full' || view.theme !== theme) {
            const next = await build(slot, want);
            view.el.remove();
            show(slot, next, { animate: want.animate === 'full' && view.theme === theme && theme.motion === 'fade' ? 'fade' : 'none' });
          } else {
            if (want.type === 'track') view.env.markup = await mapFor(slot, want.data.track);
            view.el.style.transform = `translate(${want.data.layout.x}px, ${want.data.layout.y}px) scale(${want.data.layout.scale})`;
            view.data = want.data;
            await view.gfx.change(want.data, timeline(view));
          }
        }
        if (slot.view) { slot.view.endsAt = slot.want.endsAt; tick(slot.view); }
        if (slot.want === want && !slot.late) break;
      }
    } finally {
      slot.busy = false;
    }
  }

  const tick = (view) => view.gfx.tick?.(Date.now() + clockSkew, view.endsAt);
  setInterval(() => slots.forEach((s) => s.view && tick(s.view)), 200);

  return {
    /**
     * @param graphics [{ id, type, visible, takenAt, endsAt, data }]
     * @param animate 'full' | 'fade' | 'none'
     */
    set(graphics, nextTheme, { animate = 'full', now } = {}) {
      if (now) clockSkew = now - Date.now();
      if (!same(theme, nextTheme)) { theme = nextTheme; applyTheme(root, theme); }
      const leaving = [...slots].some(([id, s]) => s.want.visible && !graphics.find((g) => g.id === id)?.visible);
      const ids = new Set(graphics.map((g) => g.id));
      for (const [id, slot] of slots) if (!ids.has(id)) { slot.want = { ...slot.want, visible: false, animate }; pump(slot); }
      for (const g of graphics) {
        let slot = slots.get(g.id);
        if (!slot && !g.visible) continue;
        if (!slot) slots.set(g.id, (slot = { want: null, view: null, busy: false, replay: false }));
        // Let whatever is leaving clear the frame first.
        slot.want = { ...g, animate, z: Math.round(g.takenAt / 100) % 1_000_000_000, delay: leaving && animate === 'full' ? 380 : 0 };
        pump(slot);
      }
    },
    /** Run the entrance again, e.g. when an OBS scene comes back. */
    replay() {
      for (const slot of slots.values()) {
        if (!slot.want.visible) continue;
        slot.replay = true;
        slot.want = { ...slot.want, animate: 'full', delay: 0 };
        pump(slot);
      }
    },
    blank() { slots.forEach((s) => { s.view?.el.remove(); s.view = null; }); },
    preload: (track) => loadMap(track, mapKey),
  };
}
