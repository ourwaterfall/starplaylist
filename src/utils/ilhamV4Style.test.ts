import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ILHAM_V4_DEFAULTS,
  ILHAM_V4_FRACTAL_PRESETS,
  beatPosition,
  ilhamV4BlockPose,
  ilhamV4FlowerPose,
  ilhamV4FlowerWarp,
  ilhamV4GradientRows,
  ilhamV4Rows,
  ilhamV4RowLimit,
  ilhamV4RowTilt,
  ilhamV4Settings,
  ilhamV4SweepCentres,
  migrateIlhamV4,
  ilhamV4WarmLand,
  ilhamV4WhiteLand,
  oscWave,
  waveWarpOffset,
} from './ilhamV4Style';
import { fractalOffset, warpDisplacement, warpActive } from './ilhamV4Warp';

const words = (list: string[]) => list.map((w) => w.length * 10);

test('rows split like the reference', () => {
  // "Can't / communicate", "No, i'm / not okay", "I can't change / this face", "This ain't / what i want"
  const cases: Array<[string[], number[][]]> = [
    [["Can't", 'communicate'], [[0], [1]]],
    [['No,', "i'm", 'not', 'okay'], [[0, 1], [2, 3]]],
    [['I', "can't", 'change', 'this', 'face'], [[0, 1, 2], [3, 4]]],
    [['This', "ain't", 'what', 'i', 'want'], [[0, 1], [2, 3, 4]]],
  ];
  for (const [w, want] of cases) assert.deepEqual(ilhamV4Rows(words(w), 400, [], [], 4), want, w.join(' '));
  // a hyphenated word ends the first row: "all these tho- / thoughts"
  const w = ['all', 'these', 'tho-', 'thoughts'];
  assert.deepEqual(ilhamV4Rows(words(w), 400, w.map((x) => x.endsWith('-')), [], 4), [[0, 1, 2], [3]]);
  // a typed break always wins
  assert.equal(ilhamV4Rows(words(['a', 'bb', 'ccc', 'dddd']), 400, [], [1], 4)[0].length, 1);
  // long phrases wrap to more rows, never past the width
  const long = ilhamV4Rows(Array(12).fill(90), 400, [], [], 10);
  assert.ok(long.length >= 3);
  // one word stays on one row
  assert.deepEqual(ilhamV4Rows([120], 400), [[0]]);
});

test('gradient on the 2nd line, the 3rd line, the last, every or none', () => {
  assert.deepEqual(ilhamV4GradientRows('row2', 3), [false, true, false]);
  assert.deepEqual(ilhamV4GradientRows('row3', 3), [false, false, true]);
  assert.deepEqual(ilhamV4GradientRows('row3', 2), [false, false]);
  assert.deepEqual(ilhamV4GradientRows('last', 3), [false, false, true]);
  assert.deepEqual(ilhamV4GradientRows('all', 2), [true, true]);
  assert.deepEqual(ilhamV4GradientRows('none', 2), [false, false]);
});

test('words land: white row lilac -> white in whiteSec, gradient row warms in warmSec', () => {
  assert.equal(ilhamV4WhiteLand(-0.1, 0.18).alpha, 0);
  assert.ok(ilhamV4WhiteLand(0.02, 0.18).white < 0.1);
  assert.equal(ilhamV4WhiteLand(0.2, 0.18).white, 1);
  const a = ilhamV4WarmLand(0.02, 0.3);
  const b = ilhamV4WarmLand(0.4, 0.3);
  assert.ok(a.light < 0.5 && a.alpha < 0.6);
  assert.equal(b.light, 1);
});

test('settings: defaults, clamping, the two fractal settings', () => {
  const d = ilhamV4Settings({});
  assert.equal(d.gradientRow, 'last', 'the gradient is on the last row of every lyric (reference)');
  assert.equal(d.fractal.preset, 'setting1');
  assert.equal(d.fractal.magnitude, ILHAM_V4_FRACTAL_PRESETS.setting1.values.magnitude);
  const s2 = ilhamV4Settings({ ilhamV4: { fractal: { enabled: true, preset: 'setting2' } as never } });
  assert.equal(s2.fractal.detail, ILHAM_V4_FRACTAL_PRESETS.setting2.values.detail, 'a named setting fills missing values');
  const c = ilhamV4Settings({ ilhamV4: { fractal: { ...ILHAM_V4_DEFAULTS.fractal, preset: 'custom', magnitude: 9999, target: 'video' } } });
  assert.equal(c.fractal.magnitude, 60);
  assert.equal(c.fractal.target, 'video');
  const junk = ilhamV4Settings({ ilhamV4: { size: 'x' as never, gradTop: 'red', wave: { magnitude: -5 } as never, gradientRow: 'nope' as never } });
  assert.equal(junk.size, ILHAM_V4_DEFAULTS.size);
  assert.equal(junk.gradTop, ILHAM_V4_DEFAULTS.gradTop);
  assert.equal(junk.wave.magnitude, 0);
  assert.equal(junk.gradientRow, 'last');
});

test('oscillate: once per beat, magnitude in 720p px, still when off', () => {
  const beats = Array.from({ length: 20 }, (_, i) => i * 0.667);
  const s = ILHAM_V4_DEFAULTS.oscillate;
  const at = (t: number) => ilhamV4BlockPose(s, t, 1, 1, beats);
  // a quarter beat in: full swing down, ~16 px
  assert.ok(Math.abs(at(0.667 * 0.25).dy - 16) < 3);
  // the same point of every beat gives the same vertical offset
  assert.ok(Math.abs(at(0.667 * 2.25).dy - at(0.667 * 5.25).dy) < 6);
  // scales with the frame
  assert.ok(Math.abs(ilhamV4BlockPose(s, 0.667 * 0.25, 1, 1.5, beats).dy - 24) < 4);
  const off = ilhamV4BlockPose({ ...s, enabled: false }, 1.3, 1, 1, beats);
  assert.equal(off.dx, 0);
  assert.equal(off.dy, 0);
  for (const shape of ['sine', 'triangle', 'square', 'sawtooth'] as const) for (let p = 0; p < 2; p += 0.13) assert.ok(Math.abs(oscWave(shape, p)) <= 1.0001);
  assert.ok(Math.abs((beatPosition(1.0, beats) ?? 0) - 1.0 / 0.667) < 1e-6);
});

test('wave warp: magnitude 0 is flat, spacing is the distance between peaks, damping calms the anchor', () => {
  const w = { ...ILHAM_V4_DEFAULTS.wave, phaseSpeed: 0, direction: 0 };
  const flat = waveWarpOffset({ ...w, magnitude: 0 }, 50, 0, 0, 1, { x: 0, y: 0 }, 400);
  assert.equal(flat.dx + flat.dy, 0);
  const a = waveWarpOffset(w, 40, 0, 0, 1, { x: 0, y: 0 }, 400);
  const b = waveWarpOffset(w, 40 + w.spacing, 0, 0, 1, { x: 0, y: 0 }, 400);
  assert.ok(Math.abs(a.dy - b.dy) < 1e-6);
  // warp angle 90: pushed across the wave (vertical), not along it
  assert.ok(Math.abs(a.dx) < 1e-6 && Math.abs(a.dy) > 0);
  const near = waveWarpOffset({ ...w, damping: 100 }, w.spacing / 4, 0, 0, 1, { x: 0, y: 0 }, 4000);
  const far = waveWarpOffset({ ...w, damping: 100 }, w.spacing / 4 + w.spacing * 8, 0, 0, 1, { x: 0, y: 0 }, 4000);
  assert.ok(Math.abs(near.dy) < Math.abs(far.dy));
});

test('warp field: deterministic, bounded, moves with the layer unless screen space', () => {
  const fr = { originX: 100, originY: 300, rot: 0, scale: 1, spanW: 400, spanH: 200, unit: 1, t: 1.2 };
  const job = { wave: ILHAM_V4_DEFAULTS.wave, fractal: ILHAM_V4_DEFAULTS.fractal, frame: fr };
  assert.ok(warpActive(job));
  const d1 = warpDisplacement(job, 220, 310);
  const d2 = warpDisplacement(job, 220, 310);
  assert.deepEqual(d1, d2);
  for (let i = 0; i < 50; i++) {
    const d = fractalOffset(ILHAM_V4_DEFAULTS.fractal, i * 37, i * 11, i * 0.1, 1);
    assert.ok(Math.hypot(d.dx, d.dy) < ILHAM_V4_DEFAULTS.fractal.magnitude * 3);
  }
  // layer space: moving the layer and the point together keeps the wave the same
  const moved = { ...job, fractal: null, frame: { ...fr, originX: 160 } };
  const still = { ...job, fractal: null };
  assert.ok(Math.abs(warpDisplacement(moved, 280, 310).dy - warpDisplacement(still, 220, 310).dy) < 1e-6);
  assert.ok(!warpActive({ wave: { ...ILHAM_V4_DEFAULTS.wave, enabled: false }, fractal: { ...ILHAM_V4_DEFAULTS.fractal, enabled: false }, frame: fr }));
});

test('flower breathes about every 4 beats, about ±9 %', () => {
  const beats = Array.from({ length: 30 }, (_, i) => i * 0.55);
  let lo = 9;
  let hi = 0;
  for (let t = 0; t < 4.4; t += 0.02) {
    const p = ilhamV4FlowerPose(ILHAM_V4_DEFAULTS, t, 1, beats);
    lo = Math.min(lo, p.scale);
    hi = Math.max(hi, p.scale);
  }
  assert.ok(hi - lo > 0.1 && hi - lo < 0.25, `${lo} ${hi}`);
});

test('v2: gradient always on the last row; v1 saves move to the measured defaults, user values kept', () => {
  // 2, 3 and 1 rows: the last row of each lyric block
  assert.deepEqual(ilhamV4GradientRows('last', 2), [false, true]);
  assert.deepEqual(ilhamV4GradientRows('last', 3), [false, false, true]);
  const v1 = { v: 1, gradientRow: 'row2', gradTop: '#F638FF', wave: { ...ILHAM_V4_DEFAULTS.wave, spacing: 230, magnitude: 4, phaseSpeed: 160, direction: 0 } };
  const s = ilhamV4Settings({ ilhamV4: v1 as never });
  assert.equal(s.gradientRow, 'last');
  assert.equal(s.gradTop, ILHAM_V4_DEFAULTS.gradTop);
  assert.equal(s.wave.spacing, ILHAM_V4_DEFAULTS.wave.spacing);
  assert.equal(s.wave.magnitude, ILHAM_V4_DEFAULTS.wave.magnitude);
  assert.equal(s.wave.direction, ILHAM_V4_DEFAULTS.wave.direction);
  // a user's own v1 values stay
  const own = ilhamV4Settings({ ilhamV4: { v: 1, gradientRow: 'all', wave: { ...ILHAM_V4_DEFAULTS.wave, spacing: 300 } } as never });
  assert.equal(own.gradientRow, 'all');
  assert.equal(own.wave.spacing, 300);
  // v2 saves are left alone (row2 picked on purpose stays row2)
  assert.equal(ilhamV4Settings({ ilhamV4: { v: 2, gradientRow: 'row2' } as never }).gradientRow, 'row2');
  assert.deepEqual(migrateIlhamV4({}), {});
});

test('light sweeps: reference defaults, one band per spacing, sliding right -> left at speed, pure in time', () => {
  const sw = ILHAM_V4_DEFAULTS.sweep;
  assert.equal(sw.enabled, true);
  assert.equal(sw.direction, 'left');
  assert.equal(sw.spacing, 160);
  const a = ilhamV4SweepCentres(sw, 1, 1, 100, 600, 80);
  for (let i = 1; i < a.length; i++) assert.ok(Math.abs(a[i] - a[i - 1] - sw.spacing) < 1e-6);
  assert.ok(a[0] <= 100 && a[a.length - 1] >= 600);
  // 1/15 s later every band moved left by speed / 15
  const b = ilhamV4SweepCentres(sw, 1 + 1 / 15, 1, 100, 600, 80);
  const shift = sw.speed / 15;
  assert.ok(b.some((x) => Math.abs(x - (a[3] - shift)) < 1e-6));
  assert.deepEqual(ilhamV4SweepCentres(sw, 2.5, 1, 0, 500, 80), ilhamV4SweepCentres(sw, 2.5, 1, 0, 500, 80));
  // clamped / filled in
  const s = ilhamV4Settings({ ilhamV4: { sweep: { strength: 999, direction: 'up', color: 'x' } } as never });
  assert.equal(s.sweep.strength, 100);
  assert.equal(s.sweep.direction, 'left');
  assert.equal(s.sweep.color, '#FFFFFF');
});

test('each row tilts on its own (own phase / speed per row and phrase), within the set angle', () => {
  const w = ILHAM_V4_DEFAULTS.wave;
  const max = (w.rowTilt * Math.PI) / 180;
  let diff = 0;
  for (let t = 0; t < 4; t += 0.1) {
    const a = ilhamV4RowTilt(w, t, 3, 0);
    const b = ilhamV4RowTilt(w, t, 3, 1);
    assert.ok(Math.abs(a) <= max + 1e-9 && Math.abs(b) <= max + 1e-9);
    diff += Math.abs(a - b);
  }
  assert.ok(diff / 40 > max * 0.3, 'neighbouring rows lean apart');
  assert.equal(ilhamV4RowTilt(w, 1.23, 3, 1), ilhamV4RowTilt(w, 1.23, 3, 1), 'pure in time (preview == export)');
  assert.notEqual(ilhamV4RowTilt(w, 1.23, 3, 1), ilhamV4RowTilt(w, 1.23, 4, 1), 'seeded by the phrase');
  assert.equal(ilhamV4RowTilt({ ...w, rowTilt: 0 }, 1, 0, 0), 0);
  assert.equal(ilhamV4RowTilt({ ...w, enabled: false }, 1, 0, 0), 0);
});

test('rows stop short of the flower: a phrase that would run into it breaks into 3 rows (reference "this is / everything / i need")', () => {
  const W = 1280;
  const H = 720;
  const lim = ilhamV4RowLimit(ILHAM_V4_DEFAULTS, W, H);
  assert.ok(lim > 420 && lim < 520, `limit ${lim}`);
  // Mickten-ish widths at 720p: this, is, everything, i, need
  const widths = [110, 45, 330, 20, 120];
  const rows = ilhamV4Rows(widths, lim, [], [], 22);
  assert.deepEqual(rows, [[0, 1], [2], [3, 4]]);
  // a shorter phrase stays on two rows
  assert.equal(ilhamV4Rows([90, 140, 150, 90], lim, [], [], 22).length, 2);
  // no flower / portrait: the user's line width
  assert.equal(ilhamV4RowLimit({ ...ILHAM_V4_DEFAULTS, flower: false }, W, H), (ILHAM_V4_DEFAULTS.maxWidth / 100) * W);
  assert.equal(ilhamV4RowLimit(ILHAM_V4_DEFAULTS, 720, 1280), (ILHAM_V4_DEFAULTS.maxWidth / 100) * 720);
  // a huge flower never squeezes rows below 18 % of the width
  assert.ok(ilhamV4RowLimit({ ...ILHAM_V4_DEFAULTS, flowerSize: 250 }, W, H) >= 0.18 * W - 1e-9);
});

test('gradient defaults are the brightened reference magenta -> violet', () => {
  assert.equal(ILHAM_V4_DEFAULTS.gradTop, '#FF00FF');
  assert.equal(ILHAM_V4_DEFAULTS.gradBottom, '#7A00E8');
  // a v2 save without the new row-tilt keys gets the defaults
  const s = ilhamV4Settings({ ilhamV4: { v: 2, wave: { magnitude: 5 } } } as never);
  assert.equal(s.wave.magnitude, 5);
  assert.equal(s.wave.rowTilt, ILHAM_V4_DEFAULTS.wave.rowTilt);
});

test('v3: wave + fractal warp run on both text and flower by default, with calibrated bend and clean v2->v3 migration', () => {
  assert.equal(ILHAM_V4_DEFAULTS.fractal.target, 'both');
  assert.equal(ILHAM_V4_DEFAULTS.wave.onFlower, true);
  assert.equal(ILHAM_V4_DEFAULTS.flowerWarp, 100);
  // Flower warp helper derives active Wave + Fractal warps for the flower, and disables cleanly
  const fw = ilhamV4FlowerWarp(ILHAM_V4_DEFAULTS);
  assert.ok(fw.wave && fw.wave.magnitude > 10 && fw.wave.spacing > 350);
  assert.ok(fw.fractal && fw.fractal.magnitude > 10);
  assert.deepEqual(ilhamV4FlowerWarp({ ...ILHAM_V4_DEFAULTS, flowerWarp: 0 }), { wave: null, fractal: null });
  assert.equal(ilhamV4FlowerWarp({ ...ILHAM_V4_DEFAULTS, fractal: { ...ILHAM_V4_DEFAULTS.fractal, target: 'text' } }).fractal, null);
  assert.equal(ilhamV4FlowerWarp({ ...ILHAM_V4_DEFAULTS, wave: { ...ILHAM_V4_DEFAULTS.wave, onFlower: false } }).wave, null);
  // Calibrated text Wave + Fractal bend across a 400 px word spans the measured reference arch (~14–36 px)
  const fr = { originX: 160, originY: 360, rot: 0, scale: 1, spanW: 420, spanH: 180, unit: 1, t: 1.4 };
  const job = { wave: ILHAM_V4_DEFAULTS.wave, fractal: ILHAM_V4_DEFAULTS.fractal, frame: fr };
  let maxSpanY = 0;
  for (let t = 0; t < 2.2; t += 0.15) {
    const ys: number[] = [];
    for (let x = 160; x <= 560; x += 40) ys.push(warpDisplacement({ ...job, frame: { ...fr, t } }, x, 390).dy);
    maxSpanY = Math.max(maxSpanY, Math.max(...ys) - Math.min(...ys));
  }
  assert.ok(maxSpanY >= 14 && maxSpanY <= 36, `measured bend span ${maxSpanY.toFixed(1)} px`);
  // v2 saves holding v2 defaults migrate to v3 reference defaults; custom v2 overrides stay
  const v2Default = ilhamV4Settings({
    ilhamV4: {
      v: 2,
      wave: { ...ILHAM_V4_DEFAULTS.wave, magnitude: 8, spacing: 600, direction: 35, phaseSpeed: 200, rowTilt: 0.6, rowTiltSpeed: 0.55 },
      oscillate: { ...ILHAM_V4_DEFAULTS.oscillate, drift: 10, rotation: 0.6, grow: 8 },
      fractal: { ...ILHAM_V4_DEFAULTS.fractal, target: 'text', magnitude: 7, detail: 90, evolution: 55, flow: 20 },
    } as never,
  });
  assert.equal(v2Default.wave.magnitude, ILHAM_V4_DEFAULTS.wave.magnitude);
  assert.equal(v2Default.wave.spacing, ILHAM_V4_DEFAULTS.wave.spacing);
  assert.equal(v2Default.oscillate.rotation, ILHAM_V4_DEFAULTS.oscillate.rotation);
  assert.equal(v2Default.fractal.target, 'both');
  assert.equal(v2Default.fractal.magnitude, ILHAM_V4_DEFAULTS.fractal.magnitude);
  // v3 save with explicit 'text' target stays 'text'
  assert.equal(ilhamV4Settings({ ilhamV4: { v: 3, fractal: { ...ILHAM_V4_DEFAULTS.fractal, target: 'text' } } as never }).fractal.target, 'text');
});
