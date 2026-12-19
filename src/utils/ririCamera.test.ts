import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import type { LyricProject } from '../types/studio';
import {
  RIRI_BLUR_SHUTTER_SEC,
  RIRI_CAM_DEFAULTS,
  RIRI_CAM_START_SEC,
  RIRI_DEFAULTS,
  RIRI_DESIGN_H,
  RIRI_SETTING_KEYS,
  RIRI_WM,
  beatEnvelope,
  computeRiriCamera,
  lyricWatermarkReveal,
  ririCameraControls,
  ririCameraVelocity,
  ririGlowAmount,
  ririMotionBlur,
  ririPlayerWatermarkAnchor,
  ririSettings,
  ririWatermarkOnLine,
} from './ririStyle';
import { RIRI_CAM_DX, RIRI_CAM_PERIOD_SEC, RIRI_CAM_ROT_DEG, RIRI_CAM_SCALE, RIRI_CAM_STEP_SEC } from '../data/ririCamera';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('camera defaults reproduce the measured reference loop exactly', () => {
  const ctrl = ririCameraControls(RIRI_DEFAULTS);
  assert.deepEqual(ctrl, RIRI_CAM_DEFAULTS);
  // at every measured sample the camera is the table value
  for (let i = 0; i < RIRI_CAM_SCALE.length; i++) {
    const t = RIRI_CAM_START_SEC + i * RIRI_CAM_STEP_SEC;
    const c = computeRiriCamera(t, ctrl);
    assert.ok(near(c.scale, RIRI_CAM_SCALE[i], 1e-9), `scale @${i}`);
    assert.ok(near((c.rot * 180) / Math.PI, RIRI_CAM_ROT_DEG[i], 1e-9), `rot @${i}`);
    assert.ok(near(c.dx, RIRI_CAM_DX[i] * RIRI_DESIGN_H, 1e-6), `dx @${i}`);
  }
  // and the default-control call is identical to the legacy call everywhere
  for (let t = 0; t < 12; t += 0.037) assert.deepEqual(computeRiriCamera(t, ctrl), computeRiriCamera(t));
});

test('camera speed plays the same loop faster / slower', () => {
  for (const speed of [0.5, 1.5, 2]) {
    for (let t = 1; t < 9; t += 0.31) {
      const fast = computeRiriCamera(t, { speed });
      const ref = computeRiriCamera(RIRI_CAM_START_SEC + (t - RIRI_CAM_START_SEC) * speed);
      assert.ok(near(fast.scale, ref.scale, 1e-9) && near(fast.rot, ref.rot, 1e-9), `speed ${speed} t ${t}`);
    }
  }
  // period scales with speed
  const a = computeRiriCamera(2, { speed: 2 });
  const b = computeRiriCamera(2 + RIRI_CAM_PERIOD_SEC / 2, { speed: 2 });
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
  const rest = computeRiriCamera(3, { intensity: 0 });
  assert.deepEqual([rest.scale, rest.rot, rest.dx, rest.dy], [1, 0, 0, 0]);
});

test('smoothing rounds the loop (smaller range, still periodic); beat pulse zooms on the beat', () => {
  const range = (smooth: number) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0.5; t < 0.5 + RIRI_CAM_PERIOD_SEC; t += 0.01) {
      const s = computeRiriCamera(t, { smooth }).scale;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    return hi - lo;
  };
  assert.ok(range(1) < range(0) * 0.95, 'smoothed loop is gentler');
  assert.ok(near(computeRiriCamera(2, { smooth: 1 }).scale, computeRiriCamera(2 + RIRI_CAM_PERIOD_SEC, { smooth: 1 }).scale, 1e-9));
  const beat = 60 / 120;
  const onBeat = RIRI_CAM_START_SEC + 3 * beat + 0.04;
  assert.ok(beatEnvelope(onBeat, 120) > 0.95);
  assert.ok(beatEnvelope(onBeat + 0.4, 120) < 0.1);
  assert.ok(computeRiriCamera(onBeat, { pulse: 1, bpm: 120 }).scale > computeRiriCamera(onBeat).scale + 0.02);
  assert.deepEqual(computeRiriCamera(onBeat, { pulse: 0, bpm: 120 }), computeRiriCamera(onBeat));
});

test('motion blur is proportional to camera velocity (zero at rest, off by default)', () => {
  // default: no blur, no glow
  assert.equal(RIRI_DEFAULTS.motionBlur, 0);
  assert.equal(RIRI_DEFAULTS.cameraGlow, 0);
  assert.equal(ririMotionBlur(3, 0).samples, 0);
  // at rest there is nothing to smear
  const still = ririMotionBlur(3, 1, { intensity: 0 });
  assert.equal(still.spanPx, 0);
  assert.equal(still.samples, 0);
  for (let t = 0.8; t < 6; t += 0.23) {
    const v = ririCameraVelocity(t);
    const mb = ririMotionBlur(t, 1);
    assert.ok(near(mb.spanPx, v * RIRI_BLUR_SHUTTER_SEC, 1e-9), 'span = velocity x shutter');
    assert.ok(near(ririMotionBlur(t, 0.5).spanPx, mb.spanPx / 2, 1e-9), 'span scales with the amount');
    // twice the intensity -> twice the velocity -> twice the smear
    assert.ok(near(ririMotionBlur(t, 1, { intensity: 2 }).spanPx, 2 * mb.spanPx, 1e-6 + mb.spanPx * 1e-6));
  }
  // faster camera -> longer smear, more samples
  let slow = 0;
  let fast = 0;
  for (let t = 0.8; t < 6; t += 0.05) {
    slow += ririMotionBlur(t, 1).spanPx;
    fast += ririMotionBlur(t, 1, { speed: 2 }).spanPx;
  }
  assert.ok(near(fast / slow, 2, 0.15), `speed 2 doubles the average smear (${(fast / slow).toFixed(3)})`);
  let maxS = 0;
  for (let t = 0.5; t < 6; t += 0.05) maxS = Math.max(maxS, ririMotionBlur(t, 1, { speed: 2 }).samples);
  assert.ok(maxS >= 3 && maxS <= 6);
});

test('glow grows with camera motion', () => {
  assert.equal(ririGlowAmount(0, 500), 0);
  assert.ok(ririGlowAmount(1, 0) > 0.3);
  assert.ok(ririGlowAmount(1, 300) > ririGlowAmount(1, 50));
  assert.ok(ririGlowAmount(1, 1e6) <= 1);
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
    riri: { cameraSpeed: 999, cameraMotion: 999, motionBlur: -3, wmEvery: 9, wmStart: -1, wmPlace: 'x' as never, beatBpm: 10, wmSide: 'left' },
  });
  assert.deepEqual(
    [s.cameraSpeed, s.cameraMotion, s.motionBlur, s.wmEvery, s.wmStart, s.wmPlace, s.beatBpm, s.wmSide],
    [200, 200, 0, 6, 0, 'player', 60, 'left']
  );
});
