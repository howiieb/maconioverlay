import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normaliseTrackSvg, layerFor, SvgError } from '../server/svg.js';

const layers = (s) => [...s.matchAll(/data-layer="(\w+)"/g)].map((m) => m[1]);

test('the original Homestead drawing keeps its three layers and every shape', () => {
  const source = readFileSync(new URL('../seed/homestead-miami-speedway.svg', import.meta.url), 'utf8');
  const out = normaliseTrackSvg(source);
  assert.deepEqual(layers(out), ['track', 'pit', 'sf']);
  assert.equal(out.match(/<path/g).length, source.match(/<path/g).length);
  assert.match(out, /matrix\(0\.1666/);
});

test('nothing executable or external survives', () => {
  const out = normaliseTrackSvg(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]>
    <svg onload="alert(1)" xmlns:xlink="http://www.w3.org/1999/xlink"><script>alert(1)</script><style>@import url(//evil)</style>
    <foreignObject><body onload="alert(1)"/></foreignObject><image href="//evil/x.png"/><use xlink:href="//evil#a"/>
    <a href="javascript:alert(1)"><path id="track" d="M0 0L1 1" onclick="alert(1)" style="fill:url(//evil)" filter="url(//evil)"/></a>
    <path d='M0 0"/><img src=x onerror=alert(1)>'/><text x="1" y="2">&lt;script&gt;x&lt;/script&gt;</text></svg>`);
  assert.doesNotMatch(out, /script>|onload|onclick|onerror=|href|evil|style|foreignObject|<img|<image|<use/i);
  assert.match(out, /&lt;script&gt;/);
});

test('attribute values that are not geometry are dropped', () => {
  const out = normaliseTrackSvg('<svg><path d="M0 0L5 5"/><path d="M0 0&quot; onload=&quot;x"/></svg>');
  assert.doesNotMatch(out, /onload/);
});

test('iRacing layer files are placed by file name', () => {
  const f = (d) => `<svg viewBox="0 0 1920 1080"><g id="whatever"><path d="${d}"/></g></svg>`;
  const out = normaliseTrackSvg({ 'background.svg': f('M9 9L8 8'), 'active.svg': f('M0 0L1 1z'), 'pitroad.svg': f('M2 2L3 3'), 'start-finish.svg': f('M4 4L5 5z'), 'turns.svg': '<svg><text x="1" y="1">1</text></svg>', 'inactive.svg': f('M6 6L7 7') });
  assert.deepEqual(layers(out), ['inactive', 'track', 'pit', 'sf', 'turns']);
  assert.doesNotMatch(out, /M9 9/);
  assert.match(out, /data-layer="track"><path d="M0 0L1 1z" data-closed="1"\/>/);
});

test('names inside a layer file cannot move shapes to another layer', () => {
  const out = normaliseTrackSvg({ active: '<svg><g id="pit"><path id="turn1" d="M0 0L1 1"/></g></svg>' });
  assert.deepEqual(layers(out), ['track']);
});

test('a generic wrapper does not swallow the groups inside it, and transforms carry down', () => {
  const out = normaliseTrackSvg('<svg><g id="Track_Map" transform="translate(5 5)"><g id="Circuit"><path d="M0 0L1 1"/></g><g id="Pit_Lane" transform="scale(2)"><path d="M1 1L2 2"/></g></g></svg>');
  assert.deepEqual(layers(out), ['track', 'pit']);
  assert.match(out, /transform="translate\(5 5\) scale\(2\)"><path d="M1 1L2 2"/);
});

test('hidden shapes and files with no track are rejected clearly', () => {
  assert.throws(() => normaliseTrackSvg('<svg><path d="M0 0L1 1" display="none"/></svg>'), SvgError);
  assert.throws(() => normaliseTrackSvg('<html>nope</html>'), /doesn't contain an SVG/);
  assert.throws(() => normaliseTrackSvg({ 'pitroad.svg': '<svg><path d="M0 0L1 1"/></svg>' }), /No track outline/);
});

test('layer names', () => {
  assert.deepEqual(['active', 'inactive', 'Start_Finish_Link', 'sf-layer', 'Mergeline', 'pit-layer', 'track-layer', 'Turn numbers', 'xyz', ''].map(layerFor),
    ['track', 'inactive', 'sf', 'sf', 'pit', 'pit', 'track', 'turns', null, null]);
});

test("corner numbers keep the size set in the file's stylesheet, as iRacing's do", () => {
  const out = normaliseTrackSvg({
    'active.svg': '<svg><path class="st0" d="M0 0H9V9Z"/></svg>',
    'turns.svg': "<svg><style type=\"text/css\">\n.st0{fill:#FFF;}\n.st1{font-family:'ArialMT';}\n.st2{font-size:36px;}\n</style><text transform=\"matrix(1 0 0 1 317 948)\" class=\"st0 st1 st2\">1</text><text style=\"font-size: 20px\">2</text></svg>",
  });
  assert.match(out, /<text font-size="36" transform="matrix\(1 0 0 1 317 948\)">1<\/text><text font-size="20">2<\/text>/);
});
