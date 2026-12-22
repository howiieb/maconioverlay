// The live state of every show. All control paths (console, Stream Deck URLs,
// OBS scene changes) go through `command`, so they behave identically.
import { EventEmitter } from 'node:events';
import { TYPES, cleanData, cleanTheme, resolveData, same, zonesClash } from '../shared/graphics.js';
import { UserError } from './errors.js';
import { newKey } from './auth.js';

const SAVE_DELAY = 400;
const RETRY_SAVE = 10_000;
const START_WITH = ['talent', 'track', 'raceinfo', 'header', 'interview', 'countdown'];
const MAX_GRAPHICS = 30;

const text = (v, max) => String(v ?? '').trim().slice(0, max);

function newGraphic(type, taken, over = {}) {
  let id = type;
  for (let n = 2; taken.includes(id); n++) id = `${type}-${n}`;
  return {
    id, type, name: TYPES[type].label, draft: cleanData(type), live: null, on: false,
    takenAt: 0, offAt: null, endsAt: null, autoOut: 0, overlap: false, ...over,
  };
}

const freshState = () => ({
  graphics: START_WITH.reduce((list, type) => [...list, newGraphic(type, list.map((g) => g.id))], []),
  theme: cleanTheme(),
  setups: [],
  scenes: [],
  knownScenes: [],
  automation: true,
});

const offAir = (g) => ({ ...g, live: null, on: false, takenAt: 0, offAt: null, endsAt: null });

export function createShows(db, library) {
  const events = new EventEmitter(); // 'change' (showId), 'gone' (showId), 'access'
  events.setMaxListeners(50);
  const shows = new Map();

  function load(row) {
    const saved = JSON.parse(row.state);
    const state = { ...freshState(), ...saved };
    state.theme = cleanTheme(state.theme);
    state.graphics = state.graphics.filter((g) => TYPES[g.type]).map((g) => ({ ...newGraphic(g.type, []), ...g, draft: cleanData(g.type, g.draft) }));
    const show = { id: row.id, name: row.name, outputKey: row.output_key, controlKey: row.control_key, state, undo: null, timers: new Map(), sources: new Set(), saveTimer: null, lastScene: null };
    shows.set(show.id, show);
    state.graphics.forEach((g) => armAutoOut(show, g));
    return show;
  }

  function save(show) {
    clearTimeout(show.saveTimer);
    show.saveTimer = null;
    db.run('UPDATE shows SET name = ?, state = ? WHERE id = ?', show.name, JSON.stringify(show.state), show.id);
  }

  /** A full disk must not stop a broadcast: carry on from memory and keep trying. */
  function trySave(show) {
    try { save(show); } catch (e) {
      console.error(`Couldn't save "${show.name}", will try again:`, e.message);
      show.saveTimer = setTimeout(() => trySave(show), RETRY_SAVE);
    }
  }

  /** Tell everyone now; write to disk shortly, so typing doesn't hammer it. */
  function touch(show) {
    show.saveTimer ??= setTimeout(() => trySave(show), SAVE_DELAY);
    events.emit('change', show.id);
  }

  const resolve = (g) => resolveData(g.type, g.draft, library);

  function armAutoOut(show, g) {
    clearTimeout(show.timers.get(g.id));
    show.timers.delete(g.id);
    if (!g.on || !g.offAt) return;
    show.timers.set(g.id, setTimeout(() => {
      if (g.on && g.offAt && g.offAt <= Date.now() + 50) {
        takeOut(show, g);
        touch(show);
      }
    }, Math.max(0, g.offAt - Date.now())));
  }

  /** An always-visible source shows the last published version, never typing in progress. */
  function freeze(show) {
    const loose = show.state.graphics.filter((g) => !g.live && show.sources.has(g.id));
    loose.forEach((g) => { g.live = resolve(g); });
    return loose.length > 0;
  }

  function startClock(g) {
    if (g.type !== 'countdown') return;
    g.endsAt = g.live.mode === 'clock' ? g.live.at : Date.now() + g.live.seconds * 1000;
  }

  function publish(show, g) {
    const before = g.live;
    g.live = resolve(g);
    // Rewording a running countdown shouldn't restart it.
    const timing = (d) => d && [d.mode, d.seconds, d.at].join();
    if (g.on && timing(before) !== timing(g.live)) startClock(g);
  }

  function takeOut(show, g) {
    g.on = false;
    g.offAt = null;
    armAutoOut(show, g);
  }

  function take(show, g) {
    if (!g.overlap) {
      for (const other of show.state.graphics) {
        if (other !== g && other.on && !other.overlap && zonesClash(TYPES[g.type].zone, TYPES[other.type].zone)) takeOut(show, other);
      }
    }
    const wasOn = g.on;
    g.on = true;
    if (wasOn) publish(show, g);
    else {
      g.live = resolve(g);
      g.takenAt = Date.now();
      startClock(g);
    }
    g.offAt = g.autoOut ? Date.now() + g.autoOut * 1000 : null;
    armAutoOut(show, g);
  }

  const remember = (show, what) => {
    show.undo = { what, graphics: structuredClone(show.state.graphics.map(({ id, type, name, draft, autoOut, overlap }) => ({ id, type, name, draft, autoOut, overlap }))) };
  };

  /** Put saved drafts back without disturbing whatever is on air. */
  function applyDrafts(show, saved, { exact }) {
    const old = show.state.graphics;
    const next = saved.filter((s) => TYPES[s.type]).map((s) => {
      const existing = old.find((g) => g.id === s.id && g.type === s.type) ?? newGraphic(s.type, [], { id: s.id });
      return Object.assign(existing, { name: s.name, draft: cleanData(s.type, s.draft), autoOut: s.autoOut || 0, overlap: !!s.overlap });
    });
    const ids = new Set(next.map((g) => g.id));
    const extras = old.filter((g) => !ids.has(g.id) && (!exact || g.on));
    show.state.graphics = [...next, ...extras];
  }

  const OPS = {
    take: (show, { g }) => take(show, g),
    out: (show, { g }) => takeOut(show, g),
    toggle: (show, { g }) => (g.on ? takeOut(show, g) : take(show, g)),
    update: (show, { g }) => publish(show, g),
    clear: (show) => show.state.graphics.forEach((g) => g.on && takeOut(show, g)),

    draft(show, { g, data }) { g.draft = cleanData(g.type, { ...g.draft, ...data }); },
    addTime(show, { g, seconds }) {
      if (g.type !== 'countdown' || !g.on || !g.endsAt) throw new UserError('That countdown is not running.');
      g.endsAt = Math.max(Date.now(), g.endsAt) + Math.max(-3600, Math.min(3600, Number(seconds) || 0)) * 1000;
    },
    settings(show, { g, name, autoOut, overlap }) {
      if (name !== undefined) g.name = text(name, 40) || TYPES[g.type].label;
      if (overlap !== undefined) g.overlap = !!overlap;
      if (autoOut !== undefined) {
        g.autoOut = Math.max(0, Math.min(3600, Math.round(Number(autoOut) || 0)));
        g.offAt = g.on && g.autoOut ? Date.now() + g.autoOut * 1000 : null;
        armAutoOut(show, g);
      }
    },

    add(show, { type, copyOf }) {
      const { graphics } = show.state;
      if (graphics.length >= MAX_GRAPHICS) throw new UserError(`A show can hold ${MAX_GRAPHICS} graphics. Remove one first.`);
      const from = copyOf && graphics.find((x) => x.id === copyOf);
      type = from ? from.type : type;
      if (!Object.hasOwn(TYPES, type)) throw new UserError('Pick a kind of graphic to add.');
      const g = newGraphic(type, graphics.map((x) => x.id));
      const n = graphics.filter((x) => x.type === type).length + 1;
      g.name = from ? text(`${from.name} copy`, 40) : n > 1 ? `${TYPES[type].label} ${n}` : TYPES[type].label;
      if (from) Object.assign(g, { draft: structuredClone(from.draft), autoOut: from.autoOut, overlap: from.overlap });
      graphics.splice(from ? graphics.indexOf(from) + 1 : graphics.length, 0, g);
      return { id: g.id };
    },
    remove(show, { g }) {
      if (g.on) throw new UserError(`Take "${g.name}" off air before removing it.`);
      remember(show, `Removed ${g.name}`);
      show.state.graphics = show.state.graphics.filter((x) => x !== g);
    },
    move(show, { g, to }) {
      const { graphics } = show.state;
      graphics.splice(graphics.indexOf(g), 1);
      graphics.splice(Math.max(0, Math.min(graphics.length, Number(to) || 0)), 0, g);
    },

    saveSetup(show, { name, id }) {
      const { setups } = show.state;
      const graphics = structuredClone(show.state.graphics.map(({ id: gid, type, name: n, draft, autoOut, overlap }) => ({ id: gid, type, name: n, draft, autoOut, overlap })));
      const existing = setups.find((s) => s.id === id);
      if (existing) return void Object.assign(existing, { graphics, saved: Date.now() });
      if (setups.length >= 100) throw new UserError('That is 100 saved setups. Delete some old ones first.');
      name = text(name, 60);
      if (!name) throw new UserError('Give the setup a name, such as the week and track.');
      setups.unshift({ id: newKey(6), name, saved: Date.now(), graphics });
    },
    loadSetup(show, { id }) {
      const setup = show.state.setups.find((s) => s.id === id);
      if (!setup) throw new UserError('That setup has been deleted.', 404);
      remember(show, `Loaded ${setup.name}`);
      applyDrafts(show, structuredClone(setup.graphics), { exact: false });
    },
    deleteSetup(show, { id }) { show.state.setups = show.state.setups.filter((s) => s.id !== id); },
    undo(show) {
      if (!show.undo) throw new UserError('Nothing to undo.');
      applyDrafts(show, show.undo.graphics, { exact: true });
      show.undo = null;
    },

    theme(show, { theme }) { show.state.theme = cleanTheme({ ...show.state.theme, ...theme }); },
    rename(show, { name }) {
      name = text(name, 60);
      if (!name) throw new UserError('A show needs a name.');
      show.name = name;
    },
    scenes(show, { scenes, automation }) {
      if (automation !== undefined) show.state.automation = !!automation;
      if (Array.isArray(scenes)) {
        show.state.scenes = scenes.slice(0, 50).map((s) => ({
          scene: text(s?.scene, 100),
          take: (Array.isArray(s?.take) ? s.take : []).filter((id) => typeof id === 'string').slice(0, MAX_GRAPHICS),
          clear: s?.clear !== false,
        }));
      }
    },
  };
  const NEEDS_GRAPHIC = new Set(['take', 'out', 'toggle', 'update', 'draft', 'addTime', 'settings', 'remove', 'move']);

  function command(showId, op, args = {}) {
    const show = shows.get(showId);
    if (!show) throw new UserError('That show no longer exists.', 404);
    if (!Object.hasOwn(OPS, op)) throw new UserError(`Unknown action "${op}".`, 404);
    let g;
    if (NEEDS_GRAPHIC.has(op)) {
      g = show.state.graphics.find((x) => x.id === args.g);
      if (!g) throw new UserError('That graphic is no longer in this show.', 404);
    }
    const result = OPS[op](show, { ...args, g });
    freeze(show);
    touch(show);
    return result;
  }

  /** An OBS running this show's output reports that it switched scene. */
  function sceneChanged(showId, name) {
    const show = shows.get(showId);
    name = text(name, 100);
    if (!show || !name) return;
    const now = Date.now();
    // Every browser source in the same OBS reports the same change.
    if (show.lastScene?.name === name && now - show.lastScene.at < 1500) return;
    show.lastScene = { name, at: now };
    const { state } = show;
    let changed = false;
    if (!state.knownScenes.includes(name)) {
      state.knownScenes = [...state.knownScenes, name].slice(-60);
      changed = true;
    }
    const rule = state.automation && state.scenes.find((s) => s.scene.toLowerCase() === name.toLowerCase());
    if (rule) {
      const wanted = rule.take.map((id) => state.graphics.find((g) => g.id === id)).filter(Boolean);
      if (rule.clear) state.graphics.filter((g) => g.on && !wanted.includes(g)).forEach((g) => takeOut(show, g));
      wanted.filter((g) => !g.on).forEach((g) => take(show, g));
      changed = true;
    }
    if (changed) touch(show);
  }

  function outputView(show) {
    const { graphics, theme } = show.state;
    return {
      theme,
      graphics: graphics.map((g) => ({
        id: g.id, type: g.type, on: g.on, takenAt: g.takenAt, endsAt: g.endsAt,
        // Sources whose visibility OBS controls still need content before the first take.
        data: g.live ?? resolve(g),
      })),
      preload: [...new Set(graphics.filter((g) => g.type === 'track' && g.draft.trackId).map((g) => {
        const t = library.track(g.draft.trackId);
        return t?.hasMap ? `${t.id}:${t.svgVersion}` : null;
      }).filter(Boolean))],
    };
  }

  function consoleView(show) {
    const { state } = show;
    return {
      id: show.id, name: show.name, outputKey: show.outputKey, controlKey: show.controlKey,
      theme: state.theme, scenes: state.scenes, knownScenes: state.knownScenes, automation: state.automation,
      undo: show.undo?.what ?? null,
      setups: state.setups.map(({ id, name, saved }) => ({ id, name, saved })),
      graphics: state.graphics.map((g) => {
        const next = resolve(g);
        return {
          id: g.id, type: g.type, name: g.name, draft: g.draft, next, live: g.live, on: g.on,
          takenAt: g.takenAt, offAt: g.offAt, endsAt: g.endsAt, autoOut: g.autoOut, overlap: g.overlap,
          changed: !!g.live && !same(next, g.live),
        };
      }),
    };
  }

  db.all('SELECT * FROM shows').forEach(load);
  library.events.on('change', () => shows.forEach((s) => events.emit('change', s.id)));

  return {
    events,
    command,
    sceneChanged,
    /** Which graphics currently have an OBS source of their own. */
    setSources(showId, ids) {
      const show = shows.get(showId);
      if (!show) return;
      show.sources = new Set(ids);
      if (freeze(show)) touch(show);
    },
    outputView,
    consoleView,
    get: (id) => shows.get(id) ?? null,
    byOutputKey: (key) => [...shows.values()].find((s) => s.outputKey === key) ?? null,
    byControlKey: (key) => [...shows.values()].find((s) => s.controlKey === key) ?? null,

    listFor(user) {
      const mine = user.role === 'admin' ? null : new Set(db.all('SELECT show_id FROM show_members WHERE user_id = ?', user.id).map((r) => r.show_id));
      return [...shows.values()].filter((s) => !mine || mine.has(s.id))
        .map((s) => ({ id: s.id, name: s.name, accent: s.state.theme.accent, onAir: s.state.graphics.filter((g) => g.on).map((g) => g.name) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    canUse: (user, showId) => !!user && shows.has(showId) && (user.role === 'admin' || !!db.get('SELECT 1 FROM show_members WHERE show_id = ? AND user_id = ?', showId, user.id)),

    create(user, { name, copyFrom }) {
      name = text(name, 60);
      if (!name) throw new UserError('Give the show a name.');
      const from = copyFrom && shows.get(copyFrom);
      const state = from ? structuredClone(from.state) : freshState();
      state.graphics = state.graphics.map(offAir);
      return db.tx(() => {
        const { lastInsertRowid } = db.run('INSERT INTO shows (name, output_key, control_key, state, created) VALUES (?, ?, ?, ?, ?)', name, newKey(), newKey(), JSON.stringify(state), Date.now());
        const id = Number(lastInsertRowid);
        db.run('INSERT INTO show_members (show_id, user_id) VALUES (?, ?)', id, user.id);
        load(db.get('SELECT * FROM shows WHERE id = ?', id));
        return { id };
      });
    },
    remove(id) {
      const show = shows.get(id);
      if (!show) return;
      if (show.state.graphics.some((g) => g.on)) throw new UserError('This show has graphics on air. Clear them before deleting it.');
      clearTimeout(show.saveTimer);
      show.timers.forEach(clearTimeout);
      shows.delete(id);
      db.run('DELETE FROM shows WHERE id = ?', id);
      events.emit('gone', id);
    },
    /** Replace a link so anyone holding the old one loses access. */
    rotate(id, which) {
      const show = shows.get(id);
      const [field, column] = { output: ['outputKey', 'output_key'], control: ['controlKey', 'control_key'] }[which] ?? [];
      if (!field) throw new UserError('Unknown link.');
      show[field] = newKey();
      db.run(`UPDATE shows SET ${column} = ? WHERE id = ?`, show[field], id);
      events.emit('access');
      events.emit('change', id);
    },
    members: (id) => db.all('SELECT u.id, u.name, u.role FROM show_members m JOIN users u ON u.id = m.user_id WHERE m.show_id = ? ORDER BY u.name COLLATE NOCASE', id),
    addMember(id, userId) {
      if (!db.get('SELECT 1 FROM users WHERE id = ?', userId)) throw new UserError('That person no longer has an account.', 404);
      db.run('INSERT OR IGNORE INTO show_members (show_id, user_id) VALUES (?, ?)', id, userId);
    },
    removeMember(id, userId) {
      db.run('DELETE FROM show_members WHERE show_id = ? AND user_id = ?', id, userId);
      events.emit('access');
    },
    accessChanged: () => events.emit('access'),

    flush: () => shows.forEach((s) => { s.timers.forEach(clearTimeout); if (s.saveTimer) try { save(s); } catch (e) { console.error(`Couldn't save "${s.name}":`, e.message); } }),
  };
}
