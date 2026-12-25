import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CAMERA, cameraMatrices, ease, flattenWords, hash01, lineIndexAt, m4, normaliseSettings, project, rnd, spring, visibleHeightAt, wordIndexAt, type TypoCombo } from './shared';
import { TYPOGRAPHY_MODULES, TYPOGRAPHY_STYLE_IDS, isTypographyStyle, typographyFontLoads } from './typographyStyle';
import type { LyricLine } from '../../types/studio';

const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('typography shared: the default camera sees the origin at the frame centre, visible height matches', () => {
  const cm = cameraMatrices(DEFAULT_CAMERA, 1280, 720);
  const c = project(cm, [0, 0, 0]);
  near(c.x, 640, 1e-3);
  near(c.y, 360, 1e-3);
  near(c.depth, 10, 1e-4);
  // a point at the top edge of the visible height lands at y = 0
  const h = visibleHeightAt(DEFAULT_CAMERA.fov, 10);
  near(project(cm, [0, h / 2, 0]).y, 0, 1e-2);
  // pixels per unit at the origin: 720 px / visible height
  near(c.pxPerUnit, 720 / h, 1e-3);
  // further away = smaller and closer to the centre
  const far = project(cm, [1, 0, -10]);
  assert.ok(far.x < project(cm, [1, 0, 0]).x && far.pxPerUnit < c.pxPerUnit);
});

test('typography shared: mat4 trs / rotations compose like the maths says', () => {
  const m = m4.trs([1, 2, 3], [0, Math.PI / 2, 0], 2);
  const p = m4.apply(m, [1, 0, 0]);
  // scale 2, rotate +90 deg about y: x -> -z, then translate
  near(p[0], 1);
  near(p[1], 2);
  near(p[2], 1);
  const id = m4.mul(m4.translate(1, 2, 3), m4.translate(-1, -2, -3));
  for (let i = 0; i < 16; i++) near(id[i], i % 5 === 0 ? 1 : 0);
});

test('typography shared: easing ends, spring settles, seeded random is deterministic', () => {
  for (const f of Object.values(ease)) {
    near(f(0), 0, 1e-6);
    near(f(1), 1, 1e-6);
  }
  near(spring(10, 3, 0.5), 1, 1e-3);
  assert.equal(hash01(7, 1, 2, 3), hash01(7, 1, 2, 3));
  assert.notEqual(hash01(7, 1, 2, 3), hash01(8, 1, 2, 3));
  const a = rnd(42);
  const b = rnd(42);
  for (let i = 0; i < 5; i++) assert.equal(a.next(), b.next());
});

test('typography shared: lyric timing helpers', () => {
  const lines: LyricLine[] = [
    { id: 'a', text: 'one two', start: 1, end: 2, words: [{ text: 'one', start: 1, end: 1.5 }, { text: 'two', start: 1.5, end: 2 }] },
    { id: 'b', text: 'three', start: 3, end: 4, words: [{ text: 'three', start: 3, end: 4 }] },
  ];
  const words = flattenWords(lines);
  assert.deepEqual(words.map((w) => [w.text, w.line, w.index, w.global]), [['one', 0, 0, 0], ['two', 0, 1, 1], ['three', 1, 0, 2]]);
  assert.equal(lineIndexAt(lines, 0.5), -1);
  assert.equal(lineIndexAt(lines, 2.5), 0);
  assert.equal(lineIndexAt(lines, 3), 1);
  assert.equal(wordIndexAt(words, 1.6), 1);
  assert.equal(wordIndexAt(words, 0), -1);
});

test('typography shared: settings normalise against defaults', () => {
  const combos: TypoCombo[] = [{ id: 'a', label: 'A', bg: '#000000', text: '#ffffff', accent: '#ff0000' }];
  const D = { v: 1, combo: 'a', intensity: 100, seed: 1, mode: 'x', col: '#ffffff', on: true };
  const s = normaliseSettings({ intensity: -5, combo: 'zz', mode: 'y', col: 'red', on: 'yes', extra: 1 }, D, { intensity: [0, 200], mode: ['x', 'y'] }, combos);
  assert.deepEqual(s, { v: 1, combo: 'a', intensity: 0, seed: 1, mode: 'y', col: '#ffffff', on: true });
});

test('typography family: five modules, ids, fonts', () => {
  assert.deepEqual(TYPOGRAPHY_STYLE_IDS, ['typography-v1', 'typography-v2', 'typography-v3', 'typography-v4', 'typography-v5']);
  assert.deepEqual(TYPOGRAPHY_MODULES.map((m) => m.field), ['typographyV1', 'typographyV2', 'typographyV3', 'typographyV4', 'typographyV5']);
  assert.ok(isTypographyStyle('typography-v3'));
  assert.ok(!isTypographyStyle('ilham-v5'));
  assert.ok(typographyFontLoads({ animationStyle: 'typography-v4' }).length > 0);
  assert.deepEqual(typographyFontLoads({ animationStyle: 'ilham-v5' }), []);
  for (const m of TYPOGRAPHY_MODULES) {
    assert.deepEqual(m.settings(undefined), m.defaults, m.id);
    for (const e of m.effects) for (const p of e.parts) assert.ok(p.path.startsWith(`${m.field}.`), `${m.id} effect ${e.id} writes ${p.path}`);
  }
});
