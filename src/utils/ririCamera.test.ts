import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import type { LyricProject } from '../types/studio';
import {
  RIRI_BLUR_SHUTTER_SEC,
  RIRI_CAM_DEFAULTS,
  RIRI_CAM_END_SEC,
  RIRI_CAM_START_SEC,
  RIRI_CAM_VERSION,
  RIRI_GLOW_DEFAULT,
  RIRI_GLOW_FULL_VEL,
  RIRI_DEFAULTS,
  RIRI_SETTING_KEYS,
  RIRI_WM,
  beatEnvelope,
  computeRiriCamera,
  lyricWatermarkReveal,
  ririCameraControls,
  ririCameraVelocity,
  ririCamCurveTime,
  ririGlowAmount,
  ririGlowEnvelope,
  ririMotionBlur,
  ririPlayerWatermarkAnchor,
  ririSettings,
  ririWatermarkOnLine,
} from './ririStyle';
import { RIRI_CAM_DX, RIRI_CAM_DY, RIRI_CAM_FPS, RIRI_CAM_PERIOD_SEC, RIRI_CAM_ROT_DEG, RIRI_CAM_SCALE } from '../data/ririCamera';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('camera defaults reproduce the measured per-frame reference curve exactly (no smoothing)', () => {
  const ctrl = ririCameraControls(RIRI_DEFAULTS);
  assert.deepEqual(ctrl, RIRI_CAM_DEFAULTS);
  assert.equal(RIRI_CAM_FPS, 50);
  // at every measured reference frame the camera is that frame's value
  for (let i = 0; i < RIRI_CAM_SCALE.length; i++) {
    const t = RIRI_CAM_START_SEC + i / RIRI_CAM_FPS;
    const c = computeRiriCamera(t, ctrl);
    assert.ok(near(c.scale, RIRI_CAM_SCALE[i], 1e-9), `scale @${i}`);
    assert.ok(near((c.rot * 180) / Math.PI, RIRI_CAM_ROT_DEG[i], 1e-9), `rot @${i}`);
    assert.ok(near(c.dx, RIRI_CAM_DX[i], 1e-9) && near(c.dy, RIRI_CAM_DY[i], 1e-9), `drift @${i}`);
  }
  // between two frames it is the straight line between them (no rounding of the snaps)
  for (const i of [100, 255, 400]) {
    const c = computeRiriCamera(RIRI_CAM_START_SEC + (i + 0.5) / RIRI_CAM_FPS, ctrl);
    assert.ok(near(c.dx, (RIRI_CAM_DX[i] + RIRI_CAM_DX[i + 1]) / 2, 1e-9));
  }
  // before the curve starts it holds the first frame; after the last frame it repeats with the 5.65 s period
  assert.deepEqual(computeRiriCamera(0.1), computeRiriCamera(RIRI_CAM_START_SEC));
  for (let t = RIRI_CAM_END_SEC + 0.01; t < RIRI_CAM_END_SEC + 12; t += 0.173) {
    const tau = ririCamCurveTime(t);
    assert.ok(tau <= RIRI_CAM_END_SEC + 1e-9 && tau > RIRI_CAM_END_SEC - RIRI_CAM_PERIOD_SEC - 1e-9);
    assert.ok(near(((t - tau) / RIRI_CAM_PERIOD_SEC) % 1, 0, 1e-6) || near(((t - tau) / RIRI_CAM_PERIOD_SEC) % 1, 1, 1e-6));
  }
  // the seam is invisible: the jump at the loop point is a fraction of a pixel
  const e = RIRI_CAM_END_SEC;
  const a = computeRiriCamera(e - 1e-6);
  const b = computeRiriCamera(e + 1e-6);
  assert.ok(Math.hypot(a.dx - b.dx, a.dy - b.dy) + Math.abs(a.scale - b.scale) * 300 + Math.abs(a.rot - b.rot) * 300 < 0.5);
  // and the default-control call is identical to the legacy call everywhere
  for (let t = 0; t < 12; t += 0.037) assert.deepEqual(computeRiriCamera(t, ctrl), computeRiriCamera(t));
});

test('rest pose is level: the neutral hold is 0 deg, and holds really are still', () => {
  // neutral hold of the reference (2.38-2.52 s and again 8.04-8.16 s): level, scale ~0.935
  for (const [t0, t1] of [
    [2.38, 2.52],
    [8.04, 8.16],
  ]) {
    let sum = 0;
    let n = 0;
    for (let t = t0; t <= t1 + 1e-9; t += 0.02) {
      const c = computeRiriCamera(t);
      sum += (c.rot * 180) / Math.PI;
      n++;
      assert.ok(Math.abs((c.rot * 180) / Math.PI) < 0.03, `level within 0.03 deg at ${t.toFixed(2)}`);
      assert.ok(Math.abs(c.scale - 0.935) < 0.003);
    }
    assert.ok(Math.abs(sum / n) < 0.01, 'hold mean ~0 deg');
  }
  // the tilt range of the reference: -1.3 deg .. +2.1 deg (clockwise positive)
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0.6; t < 6.3; t += 0.02) {
    const r = (computeRiriCamera(t).rot * 180) / Math.PI;
    lo = Math.min(lo, r);
    hi = Math.max(hi, r);
  }
  assert.ok(lo > -1.45 && lo < -1.15, `min tilt ${lo}`);
  assert.ok(hi > 1.9 && hi < 2.3, `max tilt ${hi}`);
  // intensity 0 is perfectly level and centred
  const rest = computeRiriCamera(3, { intensity: 0 });
  assert.deepEqual([rest.scale, rest.rot, rest.dx, rest.dy], [1, 0, 0, 0]);
});

test('the sharp sideways wobble (5.64-5.84 s) is kept, not averaged away', () => {
  const dx = (t: number) => computeRiriCamera(t).dx;
  // measured: -35.6 px at 5.64 s, out to -56.7 px at 5.84 s, back to -47.9 px at 5.94 s
  assert.ok(near(dx(5.64), -35.6, 0.6) && near(dx(5.84), -56.7, 0.6) && near(dx(5.94), -47.9, 0.6));
  // direction reversals within one frame (a snap, not a rounded turn)
  assert.ok(dx(5.66) < dx(5.64) && dx(5.62) < dx(5.64));
  assert.ok(dx(5.86) > dx(5.84) && dx(5.82) > dx(5.84));
});

test('camera speed plays the same curve faster / slower', () => {
  for (const speed of [0.5, 1.5, 2]) {
    for (let t = 1; t < 9; t += 0.31) {
      const fast = computeRiriCamera(t, { speed });
      const ref = computeRiriCamera(RIRI_CAM_START_SEC + (t - RIRI_CAM_START_SEC) * speed);
      assert.ok(near(fast.scale, ref.scale, 1e-9) && near(fast.rot, ref.rot, 1e-9), `speed ${speed} t ${t}`);
    }
  }
  // period scales with speed
  const a = computeRiriCamera(14, { speed: 2 });
  const b = computeRiriCamera(14 + RIRI_CAM_PERIOD_SEC / 2, { speed: 2 });
  assert.ok(near(a.scale, b.scale, 1e-9));
});

test('camera intensity scales zoom, tilt and drift amplitude', () => {
  for (let t = 1; t < 7; t += 0.5) {
    const one = computeRiriCamera(t, { intensity: 1 });
    const two = computeRiriCamera(t, { intensity: 2 });
    assert.ok(near(two.scale - 1, 2 * (one.scale - 1), 1e-9));
    assert.ok(near(two.rot, 2 * one.rot, 1e-12));
    assert.ok(near(two.dx, 2 * one.dx, 1e-9) && near(two.dy, 2 * one.dy, 1e-9));
  }
});

test('beat pulse zooms on the beat; there is no smoothing setting any more', () => {
  const beat = 60 / 120;
  const onBeat = RIRI_CAM_START_SEC + 3 * beat + 0.04;
  assert.ok(beatEnvelope(onBeat, 120) > 0.95);
  assert.ok(beatEnvelope(onBeat + 0.4, 120) < 0.1);
  assert.ok(computeRiriCamera(onBeat, { pulse: 1, bpm: 120 }).scale > computeRiriCamera(onBeat).scale + 0.02);
  assert.deepEqual(computeRiriCamera(onBeat, { pulse: 0, bpm: 120 }), computeRiriCamera(onBeat));
  assert.ok(!('cameraSmooth' in RIRI_DEFAULTS));
  assert.ok(!('smooth' in RIRI_CAM_DEFAULTS));
  assert.ok(!('cameraSmooth' in presetDefaults('riri-v1').riri!));
  // an old save (smoothing set, glow at the old default 0) is read without the smoothing and with the new glow
  const old = ririSettings({ riri: { cameraSmooth: 70, cameraGlow: 0, cameraSpeed: 150 } as never });
  assert.ok(!('cameraSmooth' in old));
  assert.equal(old.cameraGlow, RIRI_GLOW_DEFAULT);
  assert.equal(old.cameraSpeed, 150);
  assert.equal(old.camV, RIRI_CAM_VERSION);
  // an old save with a chosen glow keeps it; a current save with glow 0 stays off
  assert.equal(ririSettings({ riri: { cameraSmooth: 0, cameraGlow: 30 } as never }).cameraGlow, 30);
  assert.equal(ririSettings({ riri: { camV: RIRI_CAM_VERSION, cameraGlow: 0 } as never }).cameraGlow, 0);
});

test('motion blur is proportional to camera velocity (zero at rest, off by default)', () => {
  assert.equal(RIRI_DEFAULTS.motionBlur, 0);
  assert.equal(ririMotionBlur(3, 0).samples, 0);
  const still = ririMotionBlur(3, 1, { intensity: 0 });
  assert.equal(still.spanPx, 0);
  assert.equal(still.samples, 0);
  for (let t = 0.8; t < 6; t += 0.23) {
    const v = ririCameraVelocity(t);
    const mb = ririMotionBlur(t, 1);
    assert.ok(near(mb.spanPx, v * RIRI_BLUR_SHUTTER_SEC, 1e-9), 'span = velocity x shutter');
    assert.ok(near(ririMotionBlur(t, 0.5).spanPx, mb.spanPx / 2, 1e-9), 'span scales with the amount');
    assert.ok(near(ririMotionBlur(t, 1, { intensity: 2 }).spanPx, 2 * mb.spanPx, 1e-6 + mb.spanPx * 1e-6));
  }
  let slow = 0;
  let fast = 0;
  for (let t = 0.8; t < 6; t += 0.05) {
    slow += ririMotionBlur(t, 1).spanPx;
    fast += ririMotionBlur(t, 1, { speed: 2 }).spanPx;
  }
  assert.ok(near(fast / slow, 2, 0.2), `speed 2 doubles the average smear (${(fast / slow).toFixed(3)})`);
  let maxS = 0;
  for (let t = 0.5; t < 6; t += 0.05) maxS = Math.max(maxS, ririMotionBlur(t, 1, { speed: 2 }).samples);
  assert.ok(maxS >= 3 && maxS <= 6);
});

test('glow is on by default and bursts with camera motion, fading on the holds', () => {
  assert.equal(RIRI_DEFAULTS.cameraGlow, RIRI_GLOW_DEFAULT);
  assert.ok(RIRI_GLOW_DEFAULT > 0);
  assert.equal(ririGlowAmount(0, 1), 0, 'slider 0 = off');
  assert.equal(ririGlowAmount(RIRI_GLOW_DEFAULT, 1), 1, 'default = reference strength');
  assert.equal(ririGlowAmount(100, 1), 2);
  assert.equal(ririGlowAmount(50, 0.5), 0.5);
  // envelope grows with camera speed
  const pts: Array<[number, number]> = [];
  for (let t = 0.8; t < 12; t += 0.02) pts.push([ririCameraVelocity(t), ririGlowEnvelope(t)]);
  const slowE = pts.filter(([v]) => v < 30).map(([, e]) => e);
  const fastE = pts.filter(([v]) => v > 180).map(([, e]) => e);
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(mean(fastE) > 0.85 && mean(slowE) < mean(fastE) * 0.6, `${mean(slowE)} vs ${mean(fastE)}`);
  for (const [v, e] of pts) assert.ok(e >= Math.sqrt(Math.min(1, v / RIRI_GLOW_FULL_VEL)) - 1e-9, 'never below the current speed');
  // a faster camera glows more
  let e1 = 0;
  let e2 = 0;
  for (let t = 0.8; t < 6; t += 0.05) {
    e1 += ririGlowEnvelope(t, { intensity: 0.5 });
    e2 += ririGlowEnvelope(t, { intensity: 1 });
  }
  assert.ok(e2 > e1 * 1.2);
  // nothing at all with the camera still
  assert.equal(ririGlowEnvelope(4, { intensity: 0 }), 0);
  // decays after a move: on the long neutral hold the glow drops well below a fast move's
  assert.ok(ririGlowEnvelope(2.5) < 0.5 && ririGlowEnvelope(2.74) > 0.9);
});

test('watermark on the lyrics: every N lines from a start line', () => {
  const shown = (every: number, start: number) => Array.from({ length: 12 }, (_, i) => i).filter((i) => ririWatermarkOnLine(i, every, start));
  assert.deepEqual(shown(1, 0), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(shown(2, 0), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(shown(3, 1), [1, 4, 7, 10]);
  assert.deepEqual(shown(6, 2), [2, 8]);
  assert.deepEqual(shown(9, 0), [0, 6], 'clamped to 6');
  assert.deepEqual(shown(0, 0).length, 12, 'clamped to 1');
  assert.equal(lyricWatermarkReveal(0), 0);
  assert.equal(lyricWatermarkReveal(5), 1);
  // beside the player: right + vertical is the measured reference spot
  const a = ririPlayerWatermarkAnchor('right', 'vertical');
  assert.deepEqual([a.x, a.y, a.rot], [RIRI_WM.cx, RIRI_WM.cy, Math.PI / 2]);
  assert.equal(ririPlayerWatermarkAnchor('above', 'vertical').rot, 0, 'above / below always read horizontally');
});

test('watermark stays blank by default; new settings are nested and clamped (Firestore 80-field cap)', () => {
  const d = presetDefaults('riri-v1');
  assert.equal(d.watermarkText, '');
  assert.deepEqual(ririSettings(d), RIRI_DEFAULTS);
  for (const k of RIRI_SETTING_KEYS) assert.ok(!(k in d) || k === ('riri' as never), `${k} must not be a top-level style key`);
  for (const p of ANIMATION_STYLES) assert.ok(Object.keys(presetDefaults(p.id)).length + 1 <= 80, p.id);
  let proj: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  proj = switchProjectStyle(proj, 'riri-v1');
  proj = { ...proj, style: { ...proj.style, riri: { ...ririSettings(proj.style), motionBlur: 40, wmPlace: 'both', wmEvery: 3 } } };
  const cloud = sanitizeProjectForCloud(proj, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80, `${Object.keys(cloud.style).length} keys`);
  assert.equal((cloud.style.riri as { wmEvery: number }).wmEvery, 3);
  const s = ririSettings({
    riri: { camV: 2, cameraSpeed: 999, cameraMotion: 999, motionBlur: -3, wmEvery: 9, wmStart: -1, wmPlace: 'x' as never, beatBpm: 10, wmSide: 'left' },
  });
  assert.deepEqual(
    [s.cameraSpeed, s.cameraMotion, s.motionBlur, s.wmEvery, s.wmStart, s.wmPlace, s.beatBpm, s.wmSide],
    [200, 200, 0, 6, 0, 'player', 60, 'left']
  );
});
