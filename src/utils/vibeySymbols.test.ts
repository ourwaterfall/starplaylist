import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VIBEY_SYMBOLS, VIBEY_SYMBOL_IDS, vibeyComputeSymbolGeo, vibeyInside, vibeySymbol, vibeySymbolGeo, vibeySymbolPathData, vibeySymbolPolys } from './vibeySymbols';
import { VIBEY_SYMBOL_GEO } from './vibeySymbolGeo.data';

test('30+ unique, complete symbols with readable names, the reference star first', () => {
  assert.ok(VIBEY_SYMBOLS.length >= 30, `${VIBEY_SYMBOLS.length} symbols`);
  assert.equal(VIBEY_SYMBOLS[0].id, 'star5');
  assert.equal(new Set(VIBEY_SYMBOL_IDS).size, VIBEY_SYMBOL_IDS.length, 'ids are unique');
  assert.equal(new Set(VIBEY_SYMBOLS.map((s) => s.label)).size, VIBEY_SYMBOLS.length, 'names are unique');
  for (const id of ['moon', 'star4', 'star6', 'star8', 'sparkle', 'spikes', 'starburst', 'sun', 'heart', 'bolt', 'cloud', 'flower', 'butterfly', 'eye', 'planet', 'comet', 'gem', 'cross', 'ankh', 'infinity', 'note', 'flame', 'drop', 'snowflake', 'arrow', 'crown', 'spiral', 'yinyang', 'peace', 'smiley', 'wing', 'horus', 'triangle', 'hexagram']) {
    assert.ok(VIBEY_SYMBOL_IDS.includes(id), `has ${id}`);
  }
  // no two shapes are the same drawing
  assert.equal(new Set(VIBEY_SYMBOLS.map(vibeySymbolPathData)).size, VIBEY_SYMBOLS.length);
});

test('every symbol is valid closed path data that fits the unit box', () => {
  for (const s of VIBEY_SYMBOLS) {
    const d = vibeySymbolPathData(s);
    assert.match(d, /^M/, `${s.id} starts with a move`);
    assert.ok(/^[MLCZ0-9 .\-e]+$/.test(d), `${s.id}: only M L C Z and numbers`);
    assert.ok(!/NaN|Infinity/.test(d), `${s.id}: finite numbers`);
    const polys = vibeySymbolPolys(s);
    assert.ok(polys.length > 0);
    for (const p of polys) for (const [x, y] of p) assert.ok(Math.abs(x) <= 1.12 && Math.abs(y) <= 1.12, `${s.id} fits the unit box (${x.toFixed(2)}, ${y.toFixed(2)})`);
    const g = vibeySymbolGeo(s);
    // big enough to read: the ink box spans at least most of the box one way
    assert.ok(Math.max(g.box.x1 - g.box.x0, g.box.y1 - g.box.y0) >= 1.5, `${s.id} is drawn at full size`);
  }
});

test('holes are holes: eye iris, ring, smiley eyes, peace, yin-yang dots, planet gap', () => {
  const at = (id: string, x: number, y: number) => {
    const s = vibeySymbol(id);
    return vibeyInside(vibeySymbolPolys(s), s.rule, x, y);
  };
  assert.equal(at('ring', 0, 0), false);
  assert.equal(at('ring', 0.86, 0), true);
  assert.equal(at('eye', 0, 0), true, 'pupil');
  assert.equal(at('eye', 0.28, 0), false, 'iris ring is cut out');
  assert.equal(at('eye', 0.6, 0), true, 'white of the eye is solid');
  assert.equal(at('smiley', -0.33, -0.28), false, 'eye');
  assert.equal(at('smiley', 0, 0.55), false, 'mouth');
  assert.equal(at('smiley', 0, 0.1), true);
  assert.equal(at('yinyang', 0, 0.45), false, 'dot in the dark half');
  assert.equal(at('yinyang', 0, -0.45), true, 'dot in the light half');
  assert.equal(at('yinyang', 0.5, 0.2), true, 'dark half');
  assert.equal(at('yinyang', -0.6, -0.2), false, 'light half');
  assert.equal(at('peace', 0.4, -0.4), false);
  assert.equal(at('peace', 0, -0.5), true);
  assert.equal(at('moon', 0.4, -0.2), false, 'the bite of the crescent');
  assert.equal(at('moon', -0.7, 0.2), true);
  // overlapping solid parts merge (never cancel out)
  assert.equal(at('cloud', 0, 0.3), true);
  assert.equal(at('crown', -0.92, -0.42), true);
  assert.equal(at('flame', 0, 0.6), false, 'inner flame');
  assert.equal(at('flame', 0.55, 0.3), true);
});

test('covering point: inside the shape, and a circle of that radius around it is solid', () => {
  for (const s of VIBEY_SYMBOLS) {
    const g = vibeySymbolGeo(s);
    const polys = vibeySymbolPolys(s);
    assert.ok(g.inR >= 0.02 && g.inR <= 1, `${s.id} radius ${g.inR}`);
    for (let i = 0; i < 48; i++) {
      const a = (i * Math.PI * 2) / 48;
      for (const f of [0, 0.5, 0.97]) {
        assert.ok(vibeyInside(polys, s.rule, g.ax + Math.cos(a) * g.inR * f, g.ay + Math.sin(a) * g.inR * f), `${s.id}: point ${f} of the covering circle is inside`);
      }
    }
  }
  assert.deepEqual([vibeySymbolGeo(vibeySymbol('star5')).ax, vibeySymbolGeo(vibeySymbol('star5')).inR], [0, 0.5], 'the reference star is exact');
});

test('the precomputed geometry is current (regenerate with scripts/style-frames/vibey-symbol-geo.ts)', () => {
  for (const s of VIBEY_SYMBOLS) {
    const pre = VIBEY_SYMBOL_GEO[s.id];
    assert.ok(pre, `${s.id} is precomputed`);
    const g = vibeyComputeSymbolGeo(s);
    assert.ok(Math.abs(pre[2] - g.inR) < 2e-3 && Math.abs(pre[0] - g.ax) < 2e-3 && Math.abs(pre[1] - g.ay) < 2e-3, `${s.id} geometry changed`);
  }
});

test('symbols are pure data: no DOM in the module', () => {
  const src = readFileSync(new URL('./vibeySymbols.ts', import.meta.url), 'utf8');
  assert.ok(!/document\.|window\.|new Path2D/.test(src));
});
