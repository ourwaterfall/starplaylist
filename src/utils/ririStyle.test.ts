import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults, switchProjectStyle, normalizeProjectStyles } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import {
  RIRI_DEFAULTS,
  RIRI_INTRO_END,
  RIRI_MEASURED_RPM,
  buildRiriUnits,
  computeRiriCamera,
  computeRiriIntro,
  findRiriPhrase,
  introAt,
  layoutRiriRows,
  ririDiscAngle,
  ririLayout,
  ririSettings,
  rowBaseline,
  splitChunks,
  unitReveal,
} from './ririStyle';
import { RIRI_CAM_PERIOD_SEC } from '../data/ririCamera';

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};

test('riri v1 preset: exact name, 16:9, white Arial Narrow on black, blank watermark beside the player', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'riri-v1');
  assert.ok(preset);
  assert.equal(preset.label, 'riri v1');
  const d = presetDefaults('riri-v1');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.fontFamily, 'Arial Narrow');
  assert.equal(d.fontWeight, 400);
  assert.equal(d.activeColor, '#FFFFFF');
  assert.equal(d.solidColor, '#000000');
  assert.equal(d.watermarkText, '', 'never prefill a handle');
  assert.equal(d.watermarkPosition, 'player-right');
  assert.deepEqual(ririSettings(d), RIRI_DEFAULTS);
});

test('every style stays within the Firestore 80-field style map cap (riri settings are nested)', () => {
  for (const p of ANIMATION_STYLES) {
    const keys = Object.keys(presetDefaults(p.id)).length + 1; // + styleSettings, packed into the style map
    assert.ok(keys <= 80, `${p.id} has ${keys} style fields`);
  }
  let proj: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  proj = switchProjectStyle(proj, 'riri-v1');
  const cloud = sanitizeProjectForCloud(proj, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80, `cloud style map has ${Object.keys(cloud.style).length} keys`);
  assert.equal(typeof cloud.style.riri, 'object');
});

test('switching to riri v1 opens it in 16:9 and keeps its nested settings through a reload', () => {
  let p: LyricProject = { ...createDemoProject(), aspectRatio: '4:3', style: presetDefaults('ilham-v1'), styleSettings: {} };
  p = switchProjectStyle(p, 'riri-v1');
  assert.equal(p.aspectRatio, '16:9');
  p = { ...p, style: { ...p.style, riri: { ...ririSettings(p.style), tint: 'gold', spinRpm: 9 } } };
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(ririSettings(n.style).tint, 'gold');
  assert.equal(ririSettings(n.style).spinRpm, 9);
  assert.equal(ririSettings(n.style).ornament, 'ornate', 'missing fields fall back to defaults');
});

test('riri settings are clamped and validated', () => {
  const s = ririSettings({ riri: { tint: 'neon' as never, spinRpm: 999, cameraMotion: -5, tintColor: 'red', player: 'jewel' } });
  assert.equal(s.tint, RIRI_DEFAULTS.tint);
  assert.equal(s.spinRpm, 40);
  assert.equal(s.cameraMotion, 0);
  assert.equal(s.tintColor, RIRI_DEFAULTS.tintColor);
  assert.equal(s.player, 'jewel');
  assert.deepEqual(ririSettings(undefined), RIRI_DEFAULTS);
});

test('disc spins clockwise at the measured 4.45 rpm', () => {
  const s = { spinRpm: RIRI_MEASURED_RPM, spinDirection: 'cw' as const };
  const degPerSec = (ririDiscAngle(1, s) * 180) / Math.PI;
  assert.ok(Math.abs(degPerSec - 26.7) < 0.05, `deg/s ${degPerSec}`);
  assert.ok(ririDiscAngle(1, { ...s, spinDirection: 'ccw' }) < 0);
});

test('camera: one continuous curve (no jumps), scale 0.91-1.01, tilt -1.4..2.2 deg, drift <= 70 px', () => {
  let prev = computeRiriCamera(0);
  for (let t = 0.01; t < 20; t += 0.01) {
    const c = computeRiriCamera(t);
    assert.ok(c.scale >= 0.9 && c.scale <= 1.01, `scale ${c.scale} at ${t}`);
    const deg = (c.rot * 180) / Math.PI;
    assert.ok(deg >= -1.45 && deg <= 2.3, `tilt ${deg} at ${t}`);
    assert.ok(Math.hypot(c.dx, c.dy) <= 70, `drift at ${t}`);
    assert.ok(Math.abs(c.scale - prev.scale) < 0.004 && Math.abs(c.rot - prev.rot) < 0.003, `jump at ${t}`);
    prev = c;
  }
  const a = computeRiriCamera(13);
  const b = computeRiriCamera(13 + RIRI_CAM_PERIOD_SEC);
  assert.ok(Math.abs(a.scale - b.scale) < 1e-9, 'periodic after the measured curve');
  const rest = computeRiriCamera(3, 0);
  assert.deepEqual([rest.scale, rest.rot, rest.dx, rest.dy], [1, 0, 0, 0]);
});

test('long words appear by syllable like the reference', () => {
  assert.deepEqual(splitChunks('mthafckas'), ['mtha', 'fckas']);
  assert.deepEqual(splitChunks('be-beez'), ['be-', 'beez']);
  assert.deepEqual(splitChunks('nothing'), ['nothing']);
  const units = buildRiriUnits([{ text: 'mthafckas', start: 4, end: 4.6 }]);
  assert.equal(units.length, 2);
  assert.ok(units[1].start > units[0].start);
});

test('balanced wrapping: as few rows as fit, then the most even split', () => {
  // "can't tell me nothing" at 160 px Arial Narrow: one row would be too wide, two rows balance
  const widths = [190, 140, 120, 290];
  const rows = layoutRiriRows(widths, 30, 660);
  assert.deepEqual(rows, [[0, 1], [2, 3]]);
  assert.deepEqual(layoutRiriRows([100, 100], 30, 660), [[0, 1]]);
  assert.ok(layoutRiriRows(Array(12).fill(200), 30, 660).length <= 3);
  // single row sits on the measured baseline; rows centre on it
  assert.equal(rowBaseline(0, 1), 622);
  assert.equal(rowBaseline(0, 3) + rowBaseline(2, 3), 2 * 622);
});

test('word reveal eases in over ~0.32 s with a short ~100 ms smear, glow relaxes', () => {
  assert.equal(unitReveal(-0.01), null);
  const s0 = unitReveal(0)!;
  assert.ok(s0.alpha < 0.01 && s0.smear > 0.9, 'fades in from nothing');
  const s1 = unitReveal(0.1)!;
  assert.ok(s1.alpha > 0.1 && s1.alpha < 0.6 && s1.smear < 0.01 && s1.bloom > 0.5, 'smear done, opacity still easing');
  assert.ok(unitReveal(0.33)!.alpha > 0.99);
  assert.equal(unitReveal(0.5)!.bloom, 0);
});

test('phrases swap, and long gaps show stepping dots', () => {
  const lines = [mk('a', [['and', 1.6], ['they', 1.8]], 2.4), mk('b', [['A', 3.4], ['hundred', 3.5]], 4), mk('c', [['I', 9]], 9.5)];
  assert.equal(findRiriPhrase(lines, 1.7).lineIndex, 0);
  assert.equal(findRiriPhrase(lines, 3.45).lineIndex, 1);
  // gap starts 0.79 s after the last word ends (hold + swap), first dot one step later
  const gap = [6.0, 7.0, 8.1].map((t) => findRiriPhrase(lines, t).dots);
  assert.deepEqual(gap, [1, 2, 3]);
  assert.equal(findRiriPhrase(lines, 9.1).dots, 0);
});

test('intro: ring grows from the centre, flash, then content; outro is the same reversed', () => {
  let r = 0;
  for (let u = 0; u < 0.37; u += 0.02) {
    const s = introAt(u);
    assert.equal(s.content, 0);
    assert.ok(s.ringR >= r);
    r = s.ringR;
  }
  assert.ok(introAt(0.41).white > 0.5);
  assert.equal(computeRiriIntro(RIRI_INTRO_END + 0.01, 20, true).content, 1);
  assert.ok(Math.abs(computeRiriIntro(20 - 0.1, 20, true).ringR - introAt(0.1).ringR) < 1e-9);
  assert.equal(computeRiriIntro(0.1, 20, false).content, 1);
});

test('layout: 16:9 is the reference, tall frames stack the lyrics under the player', () => {
  const l = ririLayout(1920, 1080);
  assert.deepEqual([l.s, l.ox, l.oy, l.portrait], [1, 0, 0, false]);
  const p = ririLayout(1080, 1920);
  assert.equal(p.portrait, true);
  assert.ok(p.s > 0.9);
  const q = ririLayout(1440, 1080);
  assert.equal(q.portrait, false);
  assert.ok(q.s <= 0.9 + 1e-9);
});
