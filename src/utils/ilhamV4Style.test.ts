import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ILHAM_V4_DEFAULTS,
  ILHAM_V4_FRACTAL_PRESETS,
  beatPosition,
  ilhamV4BlockPose,
  ilhamV4FlowerPose,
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
  // the v1 / v2 beat-locked bob (one layer, no sway): still available with Once per beat on
  const s = { ...ILHAM_V4_DEFAULTS.oscillate, beatSync: true, magnitude: 16, phase: 0, bob2: 0, drift: 0, rotation: 0, rotation2: 0 };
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
  const w = { ...ILHAM_V4_DEFAULTS.wave, phaseSpeed: 0, direction: 0, warpAngle: 90 };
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
  // off by default since v3 (the wave gives the rows their lean); the control still works
  assert.equal(ILHAM_V4_DEFAULTS.wave.rowTilt, 0);
  const w = { ...ILHAM_V4_DEFAULTS.wave, rowTilt: 0.6 };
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

test('v3 oscillate: steady 1.30 Hz bob on the clip clock, its own sway / drift / 2nd-layer rates', () => {
  const o = ILHAM_V4_DEFAULTS.oscillate;
  assert.equal(o.beatSync, false);
  assert.ok(Math.abs(o.frequency - 1.3) < 0.01);
  // only the main bob: one period later the pose repeats, half a period later it mirrors
  const bob = { ...o, bob2: 0, drift: 0, rotation: 0, rotation2: 0, grow: 0 };
  const P = 1 / bob.frequency;
  for (const t of [0.3, 2.1, 7.7]) {
    assert.ok(Math.abs(ilhamV4BlockPose(bob, t, 1, 1).dy - ilhamV4BlockPose(bob, t + P, 1, 1).dy) < 1e-6);
    assert.ok(Math.abs(ilhamV4BlockPose(bob, t, 1, 1).dy + ilhamV4BlockPose(bob, t + P / 2, 1, 1).dy) < 1e-6);
  }
  // beats are ignored when Once per beat is off
  const beats = Array.from({ length: 30 }, (_, i) => i * 0.5);
  assert.equal(ilhamV4BlockPose(bob, 3.3, 1, 1, beats).dy, ilhamV4BlockPose(bob, 3.3, 1, 1).dy);
  // the sway runs at rotationFreq (not half the bob rate) and peaks at `rotation`
  const sway = { ...bob, rotation: 1.2, rotationFreq: 0.5, rotationPhase: 0, pivot: 0 };
  let peak = 0;
  for (let t = 0; t < 2; t += 0.01) peak = Math.max(peak, Math.abs(ilhamV4BlockPose(sway, t, 1, 1).rot));
  assert.ok(Math.abs(peak - (1.2 * Math.PI) / 180) < 1e-4);
  assert.ok(Math.abs(ilhamV4BlockPose(sway, 0.5, 1, 1).rot - (1.2 * Math.PI) / 180) < 1e-9);
  // rate 0 = the old half-the-bob-rate sway
  const legacy = { ...sway, rotationFreq: 0, phase: 0, frequency: 1.3 };
  // peak a quarter of the way through the half-rate cycle: t * 1.3 / 2 = 0.25
  assert.ok(Math.abs(ilhamV4BlockPose(legacy, 0.25 / 0.65, 1, 1).rot - (1.2 * Math.PI) / 180) < 1e-6);
  // pivot 50 %: the block turns about its middle, so the middle stays put
  const W = 400;
  const mid = { ...sway, magnitude: 0, pivot: 50 };
  const p = ilhamV4BlockPose(mid, 0.5, 1, 1, null, W);
  const cx = W / 2;
  const mx = p.dx + cx * Math.cos(p.rot);
  const my = p.dy + cx * Math.sin(p.rot);
  assert.ok(Math.abs(mx - cx) < 1e-9 && Math.abs(my) < 1e-9);
  // drift and the second layer at their own rates
  const dr = { ...bob, magnitude: 0, drift: 5, driftFreq: 0.25, driftPhase: 0 };
  assert.ok(Math.abs(ilhamV4BlockPose(dr, 1, 1, 1).dx - 5) < 1e-9);
  const b2 = { ...bob, magnitude: 0, bob2: 6, bob2Freq: 0.8, bob2Phase: 90 };
  assert.ok(Math.abs(ilhamV4BlockPose(b2, 0, 1, 1).dy - 6) < 1e-9);
  assert.ok(Math.abs(ilhamV4BlockPose(b2, 1.25, 1, 2).dy - 12) < 1e-6);
});

test('v2 -> v3: saves still on the v2 motion defaults move to the fitted ones, user values stay', () => {
  const v2wave = { enabled: true, phase: 0, phaseSpeed: 200, direction: 35, spacing: 600, magnitude: 8, warpAngle: 90, damping: 0, anchorX: 0, anchorY: 50, screenSpace: false, rowTilt: 0.6, rowTiltSpeed: 0.55 };
  const v2osc = { enabled: true, direction: 90, magnitude: 16, frequency: 1.5, beatSync: true, phase: 0, shape: 'sine', drift: 10, rotation: 0.6, grow: 8 };
  const s = ilhamV4Settings({ ilhamV4: { v: 2, size: 91, textX: 12.6, textY: 49.5, wave: v2wave, oscillate: v2osc } } as never);
  assert.deepEqual(s.wave, ILHAM_V4_DEFAULTS.wave);
  assert.deepEqual(s.oscillate, ILHAM_V4_DEFAULTS.oscillate);
  assert.equal(s.size, ILHAM_V4_DEFAULTS.size);
  assert.equal(s.textX, ILHAM_V4_DEFAULTS.textX);
  assert.equal(s.textY, ILHAM_V4_DEFAULTS.textY);
  assert.equal(s.v, 3);
  // values the user changed are kept, the rest still move
  const own = ilhamV4Settings({ ilhamV4: { v: 2, textX: 20, wave: { ...v2wave, magnitude: 12, direction: 0 }, oscillate: { ...v2osc, beatSync: false, magnitude: 30 } } } as never);
  assert.equal(own.textX, 20);
  assert.equal(own.wave.magnitude, 12);
  assert.equal(own.wave.direction, 0);
  assert.equal(own.wave.spacing, ILHAM_V4_DEFAULTS.wave.spacing);
  assert.equal(own.oscillate.magnitude, 30);
  assert.equal(own.oscillate.beatSync, false);
  assert.equal(own.oscillate.frequency, ILHAM_V4_DEFAULTS.oscillate.frequency);
  // a v1 save on v1 defaults lands on today's defaults too
  const v1 = ilhamV4Settings({ ilhamV4: { v: 1, wave: { ...v2wave, phaseSpeed: 160, direction: 0, spacing: 230, magnitude: 4 } } } as never);
  assert.deepEqual(v1.wave, ILHAM_V4_DEFAULTS.wave);
  // v3 saves are never touched
  const v3 = { v: 3, wave: { ...ILHAM_V4_DEFAULTS.wave, magnitude: 8 } };
  assert.equal(ilhamV4Settings({ ilhamV4: v3 } as never).wave.magnitude, 8);
  // new keys are clamped like the rest
  const junk = ilhamV4Settings({ ilhamV4: { v: 3, oscillate: { rotationFreq: 99, pivot: -5, bob2: 'x' } } } as never);
  assert.equal(junk.oscillate.rotationFreq, 4);
  assert.equal(junk.oscillate.pivot, 0);
  assert.equal(junk.oscillate.bob2, ILHAM_V4_DEFAULTS.oscillate.bob2);
});
