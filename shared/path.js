// Just enough SVG path handling to pull a multi-part outline into separate
// closed loops, so each edge of a circuit can be drawn at the same time.

const ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

export function parsePath(d) {
  const out = [];
  const re = /([a-zA-Z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  let cmd = null;
  let src = d;
  let pos = 0;
  const next = (flag) => {
    // Arc flags may be packed together ("a5 5 0 01 10 10"), so read one digit.
    if (flag) {
      const m = /[01]/g;
      m.lastIndex = pos;
      const f = m.exec(src);
      if (!f) return null;
      pos = f.index + 1;
      return Number(f[0]);
    }
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m || m[1]) return null;
    pos = re.lastIndex;
    return Number(m[2]);
  };
  for (;;) {
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m) break;
    if (m[1]) {
      cmd = m[1];
      pos = re.lastIndex;
      if (!(cmd.toLowerCase() in ARGS)) break;
      if (cmd.toLowerCase() === 'z') { out.push({ cmd, args: [] }); continue; }
    } else if (!cmd || cmd.toLowerCase() === 'z') break;
    const n = ARGS[cmd.toLowerCase()];
    const args = [];
    for (let i = 0; i < n; i++) {
      const v = next(cmd.toLowerCase() === 'a' && (i === 3 || i === 4));
      if (v === null) return out;
      args.push(v);
    }
    out.push({ cmd, args });
    // Extra coordinate pairs after a moveto are implicit linetos.
    if (cmd === 'm') cmd = 'l';
    if (cmd === 'M') cmd = 'L';
  }
  return out;
}

/** Split into standalone subpaths, each starting with an absolute moveto. */
export function splitSubpaths(d) {
  const subs = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const { cmd, args } of parsePath(d)) {
    const lc = cmd.toLowerCase();
    const rel = cmd === lc;
    if (lc === 'm') {
      x = args[0] + (rel ? x : 0);
      y = args[1] + (rel ? y : 0);
      sx = x; sy = y;
      cur = { d: `M${x} ${y}`, closed: false, segments: 0 };
      subs.push(cur);
      continue;
    }
    if (!cur || cur.closed) {
      cur = { d: `M${x} ${y}`, closed: false, segments: 0 };
      subs.push(cur);
      sx = x; sy = y;
    }
    if (lc === 'z') {
      cur.d += 'Z';
      cur.closed = true;
      x = sx; y = sy;
      continue;
    }
    cur.d += cmd + args.join(' ');
    cur.segments++;
    if (lc === 'h') x = args[0] + (rel ? x : 0);
    else if (lc === 'v') y = args[0] + (rel ? y : 0);
    else {
      x = args.at(-2) + (rel ? x : 0);
      y = args.at(-1) + (rel ? y : 0);
    }
  }
  return subs.filter((s) => s.segments);
}
