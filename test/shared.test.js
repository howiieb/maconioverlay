import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSubpaths, parsePath } from '../shared/path.js';
import { parseCsv, toCsv } from '../shared/csv.js';
import { cleanData, cleanTheme, resolveData, formatClock, same, TYPES, trackStats, DEFAULT_THEME } from '../shared/graphics.js';

test('subpaths become standalone, even when the second starts relatively', () => {
  const subs = splitSubpaths('M10,10h10v10h-10z m2 2 l6 0 0 6z');
  assert.equal(subs.length, 2);
  assert.ok(subs.every((s) => s.closed));
  // After "z" the pen is back at 10,10, so "m2 2" is 12,12.
  assert.match(subs[1].d, /^M12 12/);
});

test('path numbers in every compact spelling are read', () => {
  assert.deepEqual(parsePath('M-1.5.5-2-3e1')[0].args, [-1.5, 0.5]);
  assert.deepEqual(parsePath('M0 0a5 5 0 0110 10')[1].args, [5, 5, 0, 0, 1, 10, 10]);
  assert.equal(splitSubpaths('M0 0 garbage').length, 0);
});

test('csv survives quotes, commas, line breaks and semicolon exports', () => {
  const rows = [['name', 'place'], ['A "B", C', 'line\nbreak'], ['Autódromo', '']];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
  assert.deepEqual(parseCsv('\uFEFFname;place\r\nSpa;Stavelot, BE\r\n'), [['name', 'place'], ['Spa', 'Stavelot, BE']]);
});

test('every graphic type cleans junk into its own shape and resolves', () => {
  const lib = { person: () => null, track: () => null };
  for (const type of Object.keys(TYPES)) {
    for (const junk of [null, 5, { people: 'x', items: [null, 3], stats: ['__proto__'], layout: { scale: 1e9, x: 'NaN' }, seconds: -4, producer: null }]) {
      const d = cleanData(type, junk);
      assert.ok(d.layout.scale <= 3 && Number.isFinite(d.layout.x), type);
      assert.ok(resolveData(type, d, lib));
      assert.deepEqual(cleanData(type, d), d, `${type} cleaning is stable`);
    }
  }
});

test('themes only accept safe values', () => {
  assert.deepEqual(cleanTheme({ accent: 'red;}', font: 'constructor', motion: 'toString', skew: 'x' }), DEFAULT_THEME);
  assert.equal(cleanTheme({ accent: '#ABCDEF' }).accent, '#abcdef');
});

test('track facts suit the track and skip blanks', () => {
  const oval = { category: 'oval', opened: '1995', lengthMi: 1.5, banking: '20°', turns: 4 };
  assert.deepEqual(trackStats(oval, 'auto', 'mi').map((s) => s.value), ['1995', '1.5mi', '20°']);
  assert.deepEqual(trackStats({ ...oval, banking: '' }, 'auto', 'mi').map((s) => s.label), ['Opened', 'Length'], 'an oval never falls back to counting turns');
  const road = { category: 'road', opened: '', lengthMi: 4.048, turns: 14, pitSpeed: 45 };
  assert.deepEqual(trackStats(road, 'auto', 'km').map((s) => s.value), ['6.51km', '14', '72km/h']);
});

test('clock formatting and equality', () => {
  assert.deepEqual([0, 59.2, 300, 3661, -5].map(formatClock), ['0:00', '1:00', '5:00', '1:01:01', '0:00']);
  assert.ok(same({ a: 1, b: [{ c: 2 }] }, { b: [{ c: 2 }], a: 1 }));
  assert.ok(!same({ a: undefined }, { b: undefined }));
  assert.ok(!same([1], { 0: 1 }));
});
