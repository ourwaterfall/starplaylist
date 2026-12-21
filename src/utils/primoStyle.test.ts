import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIMO_DEFAULTS,
  PRIMO_INTRO_END,
  findPrimoPhrase,
  normalizePrimo,
  primoCamera,
  primoDiscAngle,
  primoIntro,
  primoLayout,
  primoRowBaseline,
  primoRows,
  primoSettings,
  primoWordReveal,
  PRIMO_CASE_CY,
} from './primoStyle';
import { PRIMO_CAM_DX, PRIMO_CAM_PERIOD_SEC, PRIMO_CAM_ROT_DEG, PRIMO_CAM_SCALE, PRIMO_CAM_T0 } from '../data/primoCamera';
import { presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { ANIMATION_STYLES } from '../data/presets';
import type { LyricLine } from '../types/studio';

test('primo v1 preset exists, starts at the reference defaults and leaves the watermark blank', () => {
  const p = ANIMATION_STYLES.find((s) => s.id === 'primo-v1');
  assert.ok(p);
  const st = presetDefaults('primo-v1');
  assert.equal(st.aspectRatio, '16:9');
  const ps = primoSettings(st);
  assert.deepEqual(ps, PRIMO_DEFAULTS);
  assert.equal(ps.wmText, '');
  assert.equal(st.watermarkText, '');
  // the older Primo styles are untouched
  assert.equal(ANIMATION_STYLES.find((s) => s.id === 'kinetic-flip')?.label, 'Primo v2');
  assert.equal(ANIMATION_STYLES.find((s) => s.id === 'editorial')?.label, 'Primo v1');
});

test('normalizePrimo clamps and fills every field', () => {
  const n = normalizePrimo({ textSize: 9999, reveal: 'nope', textColor: 'red', maxRows: 0, wmText: 'x'.repeat(100), spinDir: 'ccw' });
  assert.equal(n.textSize, 260);
  assert.equal(n.reveal, 'smear');
  assert.equal(n.textColor, '#FFFFFF');
  assert.equal(n.maxRows, 1);
  assert.equal(n.wmText.length, 40);
  assert.equal(n.spinDir, 'ccw');
  assert.deepEqual(normalizePrimo(undefined), PRIMO_DEFAULTS);
  for (const k of Object.keys(PRIMO_DEFAULTS)) assert.ok(k in n, k);
});

test('camera follows the measured loop and is at rest at the reference rest frame', () => {
  const rest = primoCamera(PRIMO_CAM_T0);
  assert.ok(Math.abs(rest.scale - PRIMO_CAM_SCALE[0]) < 1e-6);
  assert.ok(Math.abs(rest.dx - PRIMO_CAM_DX[0]) < 1e-6);
  assert.ok(Math.abs(rest.scale - 1) < 0.005);
  // loops every 137 frames
  const a = primoCamera(3.3);
  const b = primoCamera(3.3 + PRIMO_CAM_PERIOD_SEC);
  assert.ok(Math.abs(a.scale - b.scale) < 1e-9 && Math.abs(a.rot - b.rot) < 1e-9);
  // range as measured
  let sMin = 9;
  let sMax = 0;
  let rMax = 0;
  for (let t = 0; t < PRIMO_CAM_PERIOD_SEC; t += 1 / 60) {
    const c = primoCamera(t);
    sMin = Math.min(sMin, c.scale);
    sMax = Math.max(sMax, c.scale);
    rMax = Math.max(rMax, Math.abs(c.rot));
  }
  assert.ok(sMin > 0.98 && sMin < 0.995, String(sMin));
  assert.ok(sMax > 1.035 && sMax < 1.05, String(sMax));
  assert.ok(Math.abs((rMax * 180) / Math.PI - Math.max(...PRIMO_CAM_ROT_DEG.map(Math.abs))) < 0.05);
  // off / amount / speed
  assert.deepEqual(primoCamera(5, { ...PRIMO_DEFAULTS, camera: false }), { scale: 1, rot: 0, dx: 0, dy: 0 });
  const half = primoCamera(5, { ...PRIMO_DEFAULTS, camAmount: 50 });
  const full = primoCamera(5);
  assert.ok(Math.abs(half.dx - full.dx / 2) < 1e-9);
  assert.ok(Math.abs(primoCamera(PRIMO_CAM_T0 + 1, { ...PRIMO_DEFAULTS, camSpeed: 200 }).dx - primoCamera(PRIMO_CAM_T0 + 2).dx) < 1e-9);
});

test('disc spins clockwise at the measured 6.8 rpm', () => {
  const deg = (primoDiscAngle(1) * 180) / Math.PI;
  assert.ok(Math.abs(deg - 40.8) < 0.5, String(deg));
  assert.ok(primoDiscAngle(1, { ...PRIMO_DEFAULTS, spinDir: 'ccw' }) < 0);
  assert.equal(primoDiscAngle(3, { ...PRIMO_DEFAULTS, spinRpm: 0 }), 0);
});

test('rows wrap by letters (reference ~11) and width', () => {
  const words = ['Forget', 'about', 'your', 'boyfriend'];
  const w = words.map((x) => x.length * 10);
  assert.deepEqual(primoRows(words, w, 4, 11, 9999), [[0], [1, 2], [3]]);
  const y = ['Y', 'vente', 'para', 'el', 'hotel', 'room'];
  assert.deepEqual(primoRows(y, y.map((x) => x.length * 10), 4, 11, 9999), [[0, 1], [2, 3], [4, 5]]);
  // width limit alone
  assert.deepEqual(primoRows(['aa', 'bb', 'cc'], [50, 50, 50], 10, 0, 120), [[0, 1], [2]]);
  // a word longer than the limit gets its own row
  assert.deepEqual(primoRows(['supercalifragilistic', 'x'], [300, 10], 5, 11, 9999), [[0], [1]]);
  assert.deepEqual(primoRows([], [], 5, 11, 100), []);
});

test('rows are centred on the block centre', () => {
  assert.equal(primoRowBaseline(0, 1, 175), 624);
  assert.equal(primoRowBaseline(0, 2, 175), 624 - 87.5);
  assert.equal(primoRowBaseline(1, 2, 175), 624 + 87.5);
});

test('word reveal: smear in, fade, instant', () => {
  assert.equal(primoWordReveal(-0.01), null);
  const s0 = primoWordReveal(0)!;
  assert.ok(s0.smear > 0.9 && s0.alpha < 0.5);
  const s1 = primoWordReveal(0.2)!;
  assert.equal(s1.smear, 0);
  assert.equal(s1.alpha, 1);
  assert.deepEqual(primoWordReveal(0, { ...PRIMO_DEFAULTS, reveal: 'type' }), { alpha: 1, smear: 0, offsetEm: 0 });
  assert.equal(primoWordReveal(0, { ...PRIMO_DEFAULTS, reveal: 'fade' })!.alpha, 0);
});

const line = (id: string, start: number, end: number, text: string): LyricLine =>
  ({ id, start, end, text, words: text.split(' ').map((w, i, a) => ({ text: w, start: start + ((end - start) * i) / a.length, end: start + ((end - start) * (i + 1)) / a.length })) }) as LyricLine;

test('phrase window: hold, swap smear frame, fade out after a gap', () => {
  const lines = [line('a', 1, 3, 'Forget about your boyfriend'), line('b', 3.7, 6, 'Y vente para'), line('c', 20, 21, 'late')];
  assert.equal(findPrimoPhrase(lines, 0.5).lineIndex, -1);
  assert.equal(findPrimoPhrase(lines, 2).lineIndex, 0);
  assert.equal(findPrimoPhrase(lines, 3.5).lineIndex, 0); // held until the next phrase
  const sw = findPrimoPhrase(lines, 3.71);
  assert.equal(sw.lineIndex, 1);
  assert.equal(sw.prevIndex, 0);
  assert.equal(findPrimoPhrase(lines, 3.8).prevIndex, -1);
  // after the last word + hold, it leaves
  assert.equal(findPrimoPhrase(lines, 6 + PRIMO_DEFAULTS.holdSec + 0.5).lineIndex, -1);
  assert.ok(findPrimoPhrase(lines, 6 + PRIMO_DEFAULTS.holdSec + 0.05).fadeOut > 0);
});

test('intro ring / flash at the start, reversed at the end, never mid-song', () => {
  assert.ok(primoIntro(0.1, 60, true).ringR > 0);
  assert.equal(primoIntro(0.1, 60, true).content, 0);
  assert.ok(primoIntro(0.42, 60, true).white > 0.9);
  assert.equal(primoIntro(PRIMO_INTRO_END + 0.01, 60, true).content, 1);
  assert.equal(primoIntro(30, 60, true).content, 1);
  assert.ok(primoIntro(59.9, 60, true).ringR > 0);
  assert.equal(primoIntro(0.1, 60, false).content, 1);
});

test('layout: 16:9 is the reference, portrait stacks the case above the lyrics, everything inside the frame', () => {
  const l = primoLayout(1920, 1080);
  assert.equal(l.s, 1);
  assert.equal(l.ox, 0);
  assert.equal(l.portrait, false);
  assert.ok(l.maxRowW > 600);
  const p = primoLayout(360, 640);
  assert.equal(p.portrait, true);
  assert.ok(p.s > 0 && p.s * 1080 <= 360 + 1e-6);
  // case centre above the lyric centre in portrait
  assert.ok(PRIMO_CASE_CY + p.caseDY + 330 * p.caseK < 624 + p.textDY - 175);
  const sq = primoLayout(1080, 1080);
  assert.ok(sq.ox + 180 * sq.s >= -1 && sq.ox + 1660 * sq.s <= 1081);
});

test('each style keeps its own settings; Reset this style resets only primo v1', () => {
  let p = { style: presetDefaults('primo-v1'), styleSettings: {} } as Parameters<typeof switchProjectStyle>[0];
  p = { ...p, style: { ...p.style, primo: { ...primoSettings(p.style), wmText: '@me', textSize: 200 } } };
  p = switchProjectStyle(p, 'riri-v1');
  assert.equal(p.style.animationStyle, 'riri-v1');
  p = switchProjectStyle(p, 'primo-v1');
  assert.equal(primoSettings(p.style).wmText, '@me');
  assert.equal(primoSettings(p.style).textSize, 200);
  p = resetActiveStyle(p);
  assert.deepEqual(primoSettings(p.style), PRIMO_DEFAULTS);
});

test('lyric size: old saves with a tiny size come back to the reference; a big CD wraps the lyrics instead of shrinking them to a sliver', async () => {
  const { normalizePrimo, primoLayout, PRIMO_DEFAULTS } = await import('./primoStyle');
  assert.equal(normalizePrimo({ v: 1, textSize: 70 }).textSize, PRIMO_DEFAULTS.textSize);
  assert.equal(normalizePrimo({ v: 1, textSize: 200 }).textSize, 200);
  assert.equal(normalizePrimo({ v: 2, textSize: 70 }).textSize, 70, 'a size picked after the fix is kept');
  const ref = primoLayout(1280, 720, PRIMO_DEFAULTS).s;
  for (const cd of [60, 70, 80, 90]) assert.ok(primoLayout(1280, 720, { ...PRIMO_DEFAULTS, cdSize: cd }).s >= ref * 0.749, `CD ${cd}`);
});
