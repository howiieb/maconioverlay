// The page OBS loads.
//   /o/KEY                      every graphic, controlled from the console
//   /o/KEY/GRAPHIC              just one graphic
//   /o/KEY/GRAPHIC?mode=scene   always visible; OBS scenes decide when it's
//                               seen, and it animates in each time they do
//   ?view=monitor               a console preview, fed by postMessage
import { createStage } from './stage.js';
import { openLink } from '/assets/link.js';

const [, , key, solo = null] = location.pathname.split('/').map(decodeURIComponent);
const params = new URLSearchParams(location.search);
const sceneMode = params.get('mode') === 'scene';
const monitor = params.get('view') === 'monitor';
const root = document.getElementById('stage');
const stage = createStage(root, { mapKey: key, still: params.has('still') });
const inObs = !!window.obsstudio;

function resize() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  root.style.transform = s === 1 ? '' : `scale(${s})`;
}
addEventListener('resize', resize);
resize();

// Measuring text before the fonts arrive would size everything wrongly.
const fonts = Promise.all(['500 20px', '700 20px', 'italic 700 20px', 'italic 800 20px'].map((f) => document.fonts.load(`${f} "Barlow Condensed"`))).catch(() => {});

if (monitor) runMonitor();
else runOutput();

async function runMonitor() {
  await fonts;
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    if (e.data?.t === 'show') stage.set(e.data.graphics, e.data.theme, { animate: e.data.animate, now: e.data.now });
    if (e.data?.t === 'replay') stage.replay();
  });
  parent.postMessage({ t: 'monitor-ready' }, location.origin);
}

async function runOutput() {
  await fonts;
  let first = true;
  let build = null;
  let active = true;
  let stale = false;
  let latest = null;
  let scene = null;

  function onState(state) {
    build ??= state.build;
    latest = state;
    const graphics = state.graphics
      .filter((g) => !solo || g.id === solo)
      .map((g) => ({ ...g, visible: sceneMode || g.on, takenAt: sceneMode ? 0 : g.takenAt }));
    // After an app update, reload to pick up new graphics, but never while one is showing.
    stale ||= state.build !== build;
    if (stale && (sceneMode ? !active : !graphics.some((g) => g.visible))) return location.reload();
    if (sceneMode && !active) return;
    // A source that reloads mid-show shouldn't replay its entrance on air.
    stage.set(graphics, state.theme, { animate: first && !sceneMode ? 'fade' : 'full', now: state.now });
    for (const t of state.preload) { const [id, v] = t.split(':'); stage.preload({ id, v }); }
    first = false;
  }

  const link = openLink(`/ws/output?key=${encodeURIComponent(key)}`, {
    open() {
      document.querySelector('.message')?.remove();
      link.send({ t: 'hello', obs: inObs, solo, mode: sceneMode ? 'scene' : 'live' });
      // Nothing heard since the last scene change means it may never have arrived.
      if (scene && scene.at > link.heard) link.send({ t: 'scene', name: scene.name });
    },
    message(msg) { if (msg.t === 'state') onState(msg); },
    lost() {}, // whatever is on screen stays there while reconnecting
    denied() {
      stage.blank();
      // Explain in a browser tab, but never put an error message on a broadcast.
      if (!inObs && !document.querySelector('.message')) root.append(Object.assign(document.createElement('div'), { className: 'message', textContent: 'This output link has been replaced or its show was deleted. Copy the current link from the show’s OBS setup page.' }));
    },
  });

  addEventListener('obsSceneChanged', (e) => {
    scene = { name: e.detail?.name, at: Date.now() };
    link.send({ t: 'scene', name: scene.name });
  });
  addEventListener('obsSourceActiveChanged', (e) => {
    active = !!e.detail?.active;
    if (!sceneMode) return;
    // Clear while hidden so the finished graphic isn't glimpsed before it animates.
    if (!active) return stage.blank();
    if (latest) onState(latest);
    stage.replay();
  });
}
