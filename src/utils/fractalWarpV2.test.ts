import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRACTAL_WARP_V2_DEFAULTS,
  FRACTAL_WARP_V2_PRESETS,
  computeFractalWarpV2Displacement,
  computeWarpV2Uniforms,
  fbmOctaveAmplitude,
  findMatchingFractalWarpV2PresetId,
  fractalWarpV2Settings,
  isFractalWarpV2Active,
  isWebGLWarpV2Available,
  sampleFractalNoiseV2,
  simplexNoise2D,
  type FractalWarpV2FieldContext,
  type FractalWarpV2Settings,
} from './fractalWarpV2';
import { ANIMATION_STYLES, DEFAULT_STYLE_CONFIG } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { effectsFor, resetStyleLook, setEffect } from './styleEffects';
import { cleanStyleForCloudMap, sanitizeProjectForCloud } from './lyrics';

const ctx = (over: Partial<FractalWarpV2FieldContext> = {}): FractalWarpV2FieldContext => ({
  width: 1920,
  height: 1080,
  layerCenterX: 960,
  layerCenterY: 540,
  layerScale: 1,
  currentTimeSec: 0,
  ...over,
});
const on = (over: Partial<FractalWarpV2Settings> = {}): FractalWarpV2Settings => ({ ...FRACTAL_WARP_V2_DEFAULTS, enabled: true, ...over });

test('v2 defaults: off by default, gentle flow ready when switched on', () => {
  assert.equal(FRACTAL_WARP_V2_DEFAULTS.enabled, false);
  assert.equal(FRACTAL_WARP_V2_DEFAULTS.magnitude, 20);
  assert.equal(FRACTAL_WARP_V2_DEFAULTS.octaves, 3);
  assert.ok(FRACTAL_WARP_V2_DEFAULTS.parallaxXEnabled && FRACTAL_WARP_V2_DEFAULTS.parallaxYEnabled);
  assert.ok(FRACTAL_WARP_V2_DEFAULTS.parallaxX > 0 && FRACTAL_WARP_V2_DEFAULTS.parallaxY > 0);
  assert.ok(FRACTAL_WARP_V2_DEFAULTS.parallaxXSpeed > 0 && FRACTAL_WARP_V2_DEFAULTS.parallaxYSpeed > 0);
  // the default style (and every preset's defaults) carry the whole nested object
  assert.deepEqual(DEFAULT_STYLE_CONFIG.fractalWarpV2, FRACTAL_WARP_V2_DEFAULTS);
  for (const p of ANIMATION_STYLES) {
    const d = presetDefaults(p.id).fractalWarpV2;
    assert.ok(d, `${p.id}: no fractalWarpV2 defaults`);
    assert.equal(typeof d.magnitude, 'number');
  }
  // switching it on with untouched defaults is immediately active and flowing
  assert.equal(isFractalWarpV2Active({ fractalWarpV2: { enabled: true } }), true);
  assert.equal(isFractalWarpV2Active({}), false);
  assert.equal(isFractalWarpV2Active({ fractalWarpV2: { enabled: true, magnitude: 0 } }), false);
});

test('v2 settings merge and clamp out-of-range values', () => {
  const s = fractalWarpV2Settings({
    fractalWarpV2: { enabled: true, magnitude: -500, detail: 5, lacunarity: 9999, octaves: 99, posX: 999, parallaxXSpeed: -4, screenSpace: true },
  });
  assert.equal(s.enabled, true);
  assert.equal(s.magnitude, -100);
  assert.equal(s.detail, 10);
  assert.equal(s.lacunarity, 400);
  assert.equal(s.octaves, 6);
  assert.equal(s.posX, 200);
  assert.equal(s.parallaxXSpeed, 0);
  assert.equal(s.screenSpace, true);
  // missing fields fall back to the defaults
  const empty = fractalWarpV2Settings({ fractalWarpV2: { enabled: true } });
  assert.equal(empty.magnitude, FRACTAL_WARP_V2_DEFAULTS.magnitude);
  assert.equal(empty.parallaxY, FRACTAL_WARP_V2_DEFAULTS.parallaxY);
  // octaves round to whole numbers inside 1..6
  assert.equal(fractalWarpV2Settings({ fractalWarpV2: { octaves: 0 } }).octaves, 1);
  assert.equal(fractalWarpV2Settings({ fractalWarpV2: { octaves: 3.4 } }).octaves, 3);
});

test('2D Simplex noise is deterministic, finite and bounded', () => {
  for (let i = 0; i < 200; i++) {
    const x = i * 0.371 - 13.7;
    const y = i * -0.513 + 4.2;
    const a = simplexNoise2D(x, y);
    const b = simplexNoise2D(x, y);
    assert.equal(a, b);
    assert.ok(Number.isFinite(a));
    assert.ok(a >= -1.05 && a <= 1.05, `simplex out of range: ${a}`);
  }
  // not a constant field, and not an axis-aligned sine
  const values = new Set<number>();
  for (let i = 0; i < 50; i++) values.add(simplexNoise2D(i * 0.13, i * 0.29));
  assert.ok(values.size > 20);
  // smooth: a tiny step changes the value only a little
  assert.ok(Math.abs(simplexNoise2D(1.234, 5.678) - simplexNoise2D(1.2341, 5.6781)) < 0.02);
});

test('fBm: gain 0.5 amplitude falloff, octave bounds 1..6, normalized output', () => {
  assert.equal(fbmOctaveAmplitude(0), 1);
  assert.equal(fbmOctaveAmplitude(1), 0.5);
  assert.equal(fbmOctaveAmplitude(2), 0.25);
  assert.ok(Math.abs(fbmOctaveAmplitude(3) - 0.125) < 1e-12);
  for (let i = 0; i < 50; i++) {
    const x = i * 0.41 + 1.7;
    const y = i * -0.23 + 8.1;
    for (const oct of [1, 2, 3, 4, 5, 6]) {
      const v = sampleFractalNoiseV2(x, y, oct, 2, 0);
      assert.ok(Number.isFinite(v));
      assert.ok(v >= -1 && v <= 1, `fBm out of range at ${oct} octaves: ${v}`);
    }
  }
  // octaves are clamped: 0 behaves like 1, 99 behaves like 6
  const p = [3.21, -1.07] as const;
  assert.equal(sampleFractalNoiseV2(p[0], p[1], 0, 2, 0), sampleFractalNoiseV2(p[0], p[1], 1, 2, 0));
  assert.equal(sampleFractalNoiseV2(p[0], p[1], 99, 2, 0), sampleFractalNoiseV2(p[0], p[1], 6, 2, 0));
  // adding octaves changes the field (finer detail on top), and higher lacunarity changes it too
  const f1 = sampleFractalNoiseV2(p[0], p[1], 1, 2, 0);
  const f4 = sampleFractalNoiseV2(p[0], p[1], 4, 2, 0);
  assert.notEqual(f1, f4);
  assert.notEqual(sampleFractalNoiseV2(p[0], p[1], 3, 1.5, 0), sampleFractalNoiseV2(p[0], p[1], 3, 3.5, 0));
  // the first octave dominates (gain 0.5): the 2-octave field stays correlated with the 1-octave one
  let dot = 0;
  let n1 = 0;
  let n2 = 0;
  for (let i = 0; i < 300; i++) {
    const x = i * 0.173;
    const y = i * -0.097 + 2;
    const a = sampleFractalNoiseV2(x, y, 1, 2, 0);
    const b = sampleFractalNoiseV2(x, y, 2, 2, 0);
    dot += a * b;
    n1 += a * a;
    n2 += b * b;
  }
  assert.ok(dot / Math.sqrt(n1 * n2) > 0.8, 'first octave should dominate the stack');
});

test('Magnitude: signed push, zero means no distortion', () => {
  const c = ctx();
  const pos = computeFractalWarpV2Displacement(700, 400, on({ magnitude: 30, parallaxXEnabled: false, parallaxYEnabled: false }), c);
  const neg = computeFractalWarpV2Displacement(700, 400, on({ magnitude: -30, parallaxXEnabled: false, parallaxYEnabled: false }), c);
  assert.ok(Math.abs(pos.dx) + Math.abs(pos.dy) > 0.01, 'positive magnitude should displace');
  assert.ok(Math.abs(pos.dx + neg.dx) < 1e-9 && Math.abs(pos.dy + neg.dy) < 1e-9, 'negative magnitude reverses the push exactly');
  const zero = computeFractalWarpV2Displacement(700, 400, on({ magnitude: 0 }), c);
  assert.deepEqual(zero, { dx: 0, dy: 0 });
  const off = computeFractalWarpV2Displacement(700, 400, { ...on(), enabled: false }, c);
  assert.deepEqual(off, { dx: 0, dy: 0 });
  // bigger magnitude = proportionally bigger displacement (uniforms are linear in magnitude)
  const u30 = computeWarpV2Uniforms(on({ magnitude: 30 }), c);
  const u60 = computeWarpV2Uniforms(on({ magnitude: 60 }), c);
  assert.ok(Math.abs(u60.maxDispPx - 2 * u30.maxDispPx) < 1e-9);
  assert.ok(u30.maxDispPx > 0);
  assert.ok(computeWarpV2Uniforms(on({ magnitude: -30 }), c).maxDispPx < 0);
  // displacement magnitude never exceeds |maxDispPx| (noise is normalized)
  for (let i = 0; i < 100; i++) {
    const d = computeFractalWarpV2Displacement(i * 19.1, i * 7.3, on({ magnitude: 100 }), c);
    const u = computeWarpV2Uniforms(on({ magnitude: 100 }), c);
    assert.ok(Math.abs(d.dx) <= Math.abs(u.maxDispPx) + 1e-9);
    assert.ok(Math.abs(d.dy) <= Math.abs(u.maxDispPx) + 1e-9);
  }
});

test('independent X and Y displacement fields', () => {
  const c = ctx();
  const p = on({ magnitude: 40, parallaxXEnabled: false, parallaxYEnabled: false });
  let same = 0;
  let total = 0;
  let dxEnergy = 0;
  let dyEnergy = 0;
  for (let i = 0; i < 200; i++) {
    const d = computeFractalWarpV2Displacement(100 + i * 8.3, 80 + i * 4.1, p, c);
    if (Math.abs(d.dx - d.dy) < 1e-6) same++;
    dxEnergy += d.dx * d.dx;
    dyEnergy += d.dy * d.dy;
    total++;
  }
  assert.ok(same < total * 0.1, 'dx and dy should be separate fields, not one shared value');
  assert.ok(dxEnergy > 1 && dyEnergy > 1, 'both fields should be alive');
});

test('Position shifts the pattern; Position speed and Parallax flow it over time', () => {
  const c0 = ctx({ currentTimeSec: 0 });
  const base = on({ parallaxXEnabled: false, parallaxYEnabled: false, magnitude: 30 });
  const px = computeFractalWarpV2Displacement(640, 360, base, c0);
  // Position X moves the field: the same displacement is found at another pixel once Position changes
  const shifted = on({ parallaxXEnabled: false, parallaxYEnabled: false, magnitude: 30, posXEnabled: true, posX: 50 });
  const uBase = computeWarpV2Uniforms(base, c0);
  const uShift = computeWarpV2Uniforms(shifted, c0);
  assert.ok(uShift.shiftX > uBase.shiftX, 'Position X shifts the noise domain');
  const dxNoise = uShift.shiftX - uBase.shiftX;
  const sampleShift = computeFractalWarpV2Displacement(640 - (dxNoise / uBase.baseFreq), 360, base, c0);
  const samplePos = computeFractalWarpV2Displacement(640, 360, shifted, c0);
  assert.ok(Math.abs(sampleShift.dx - samplePos.dx) < 1e-6);
  assert.ok(Math.abs(sampleShift.dy - samplePos.dy) < 1e-6);
  // Position Y only touches Y
  const posYOnly = on({ parallaxXEnabled: false, parallaxYEnabled: false, magnitude: 30, posYEnabled: true, posY: 40 });
  assert.equal(computeWarpV2Uniforms(posYOnly, c0).shiftX, computeWarpV2Uniforms(base, c0).shiftX);
  assert.ok(computeWarpV2Uniforms(posYOnly, c0).shiftY !== computeWarpV2Uniforms(base, c0).shiftY);
  // Position X speed drifts over time
  const posDrift = on({ parallaxXEnabled: false, parallaxYEnabled: false, magnitude: 30, posXEnabled: true, posX: 0, posXSpeed: 100 });
  assert.ok(computeWarpV2Uniforms(posDrift, ctx({ currentTimeSec: 2 })).shiftX > computeWarpV2Uniforms(posDrift, c0).shiftX);
  assert.equal(computeWarpV2Uniforms(posDrift, c0).shiftX, 0);

  // Parallax: the default look flows continuously from t = 0 (no still start), and the displacement changes
  const flow = on({ magnitude: 30 });
  const u0 = computeWarpV2Uniforms(flow, ctx({ currentTimeSec: 0 }));
  const u1 = computeWarpV2Uniforms(flow, ctx({ currentTimeSec: 1 }));
  const u2 = computeWarpV2Uniforms(flow, ctx({ currentTimeSec: 2 }));
  assert.ok(u1.shiftX !== u0.shiftX && u1.shiftY !== u0.shiftY);
  assert.ok(Math.abs(u2.shiftX - u1.shiftX - (u1.shiftX - u0.shiftX)) < 1e-9, 'parallax flow is linear in time (constant speed)');
  const d0 = computeFractalWarpV2Displacement(640, 360, flow, ctx({ currentTimeSec: 0 }));
  const d2 = computeFractalWarpV2Displacement(640, 360, flow, ctx({ currentTimeSec: 2 }));
  assert.ok(Math.abs(d0.dx - d2.dx) + Math.abs(d0.dy - d2.dy) > 0.01, 'the warp moves between t=0 and t=2');
  // parallax speed 0 freezes the flow
  const frozen = on({ magnitude: 30, parallaxXSpeed: 0, parallaxYSpeed: 0 });
  assert.equal(computeWarpV2Uniforms(frozen, ctx({ currentTimeSec: 0 })).shiftX, computeWarpV2Uniforms(frozen, ctx({ currentTimeSec: 5 })).shiftX);
  // each channel has its own toggle: turning both off freezes the shift
  const parOff = on({ magnitude: 30, parallaxXEnabled: false, parallaxYEnabled: false });
  assert.equal(computeWarpV2Uniforms(parOff, ctx({ currentTimeSec: 5 })).shiftX, 0);
  assert.equal(computeWarpV2Uniforms(parOff, ctx({ currentTimeSec: 5 })).shiftY, 0);
  // X and Y parallax are separate: X only shifts the X domain
  const parXOnly = on({ magnitude: 30, parallaxXEnabled: true, parallaxYEnabled: false });
  const ux = computeWarpV2Uniforms(parXOnly, ctx({ currentTimeSec: 1 }));
  assert.notEqual(ux.shiftX, 0);
  assert.equal(ux.shiftY, 0);
  void px;
});

test('Detail and Lacunarity set the wave size and octave spacing', () => {
  const c = ctx();
  const low = computeWarpV2Uniforms(on({ detail: 50 }), c);
  const high = computeWarpV2Uniforms(on({ detail: 200 }), c);
  assert.ok(Math.abs(high.baseFreq - 4 * low.baseFreq) < 1e-12, 'Detail scales the base frequency');
  assert.ok(Math.abs(computeWarpV2Uniforms(on({ lacunarity: 250 }), c).lacunarity - 2.5) < 1e-12);
  // bigger detail = finer waves: displacement varies faster across the frame
  const step = 24;
  const variation = (detail: number) => {
    const p = on({ detail, parallaxXEnabled: false, parallaxYEnabled: false, magnitude: 40 });
    let sum = 0;
    for (let x = 200; x < 1700; x += step) {
      const a = computeFractalWarpV2Displacement(x, 540, p, c);
      const b = computeFractalWarpV2Displacement(x + step, 540, p, c);
      sum += Math.abs(a.dx - b.dx);
    }
    return sum;
  };
  assert.ok(variation(250) > variation(60), 'higher detail makes smaller waves');
});

test('Screen space locks the pattern to the canvas; layer space moves and scales with the layer', () => {
  const layerCtx = ctx({ layerCenterX: 1200, layerCenterY: 700, layerScale: 0.5 });
  const pLayer = on({ magnitude: 30, parallaxXEnabled: false, parallaxYEnabled: false });
  const pScreen = on({ magnitude: 30, parallaxXEnabled: false, parallaxYEnabled: false, screenSpace: true });
  const uL = computeWarpV2Uniforms(pLayer, layerCtx);
  const uS = computeWarpV2Uniforms(pScreen, layerCtx);
  assert.equal(uS.originX, 960);
  assert.equal(uS.originY, 540);
  assert.equal(uS.invScale, 1);
  assert.equal(uL.originX, 1200);
  assert.equal(uL.originY, 700);
  assert.equal(uL.invScale, 2);
  // in screen space the displacement at a canvas point ignores the layer transform…
  const movedLayer = ctx({ layerCenterX: 100, layerCenterY: 100, layerScale: 1.5 });
  const a = computeFractalWarpV2Displacement(400, 300, pScreen, layerCtx);
  const b = computeFractalWarpV2Displacement(400, 300, pScreen, movedLayer);
  assert.deepEqual(a, b);
  // …while in layer space the same canvas point warps differently once the layer moves/scales
  const c1 = computeFractalWarpV2Displacement(400, 300, pLayer, layerCtx);
  const c2 = computeFractalWarpV2Displacement(400, 300, pLayer, movedLayer);
  assert.ok(Math.abs(c1.dx - c2.dx) + Math.abs(c1.dy - c2.dy) > 1e-6);
  // layer-space pattern is anchored to the layer: the same layer point keeps its displacement
  const px = 400;
  const py = 300;
  const layerX = (px - uL.originX) * uL.invScale;
  const layerY = (py - uL.originY) * uL.invScale;
  const atLayerPoint = computeFractalWarpV2Displacement(uL.originX + layerX / uL.invScale, uL.originY + layerY / uL.invScale, pLayer, layerCtx);
  assert.deepEqual(atLayerPoint, c1);
  // and it scales with the layer: at layerScale 0.5 the pattern is twice as wide in layer units,
  // so 100 screen px from the layer centre land on the same noise coordinate as 200 px at scale 1
  const doubled = ctx({ layerCenterX: 1200, layerCenterY: 700, layerScale: 1 });
  const small = ctx({ layerCenterX: 1200, layerCenterY: 700, layerScale: 0.5 });
  const uSmall = computeWarpV2Uniforms(pLayer, small);
  const uBig = computeWarpV2Uniforms(pLayer, doubled);
  assert.ok(Math.abs((1200 + 100 - uSmall.originX) * uSmall.invScale - (1200 + 200 - uBig.originX) * uBig.invScale) < 1e-9);
  const dSmall = computeFractalWarpV2Displacement(1200 + 100, 700, pLayer, small);
  const dBig = computeFractalWarpV2Displacement(1200 + 200, 700, pLayer, doubled);
  // same noise sample; the small difference is only the anti-aliasing damper for the larger pixel footprint
  assert.ok(Math.abs(dSmall.dx - dBig.dx) < 1.0, 'dx close across layer scales');
  assert.ok(Math.abs(dSmall.dy - dBig.dy) < 1.0, 'dy close across layer scales');
  // a layer never gets smaller than 0.2 scale in the divisor
  const tiny = computeWarpV2Uniforms(pLayer, ctx({ layerScale: 0.001 }));
  assert.equal(tiny.invScale, 5);
});

test('v2 presets match the settings they produce', () => {
  assert.ok(FRACTAL_WARP_V2_PRESETS.length >= 4);
  for (const preset of FRACTAL_WARP_V2_PRESETS) {
    const full = fractalWarpV2Settings({ fractalWarpV2: preset.patch });
    assert.equal(full.enabled, true, `${preset.id}: preset turns v2 on`);
    assert.equal(findMatchingFractalWarpV2PresetId(full), preset.id);
    assert.ok(Math.abs(full.magnitude) > 0, `${preset.id}: has visible magnitude`);
  }
  assert.equal(findMatchingFractalWarpV2PresetId(on({ magnitude: 77 })), null);
});

test('v2 is registered as its own Effect next to v1 on every style that offers Fractal warp', () => {
  const ids = ANIMATION_STYLES.map((p) => p.id);
  let v1Count = 0;
  for (const id of ids) {
    const fx = effectsFor(id);
    const v1 = fx.find((e) => e.id === 'warp' && e.label === 'Fractal warp');
    const v2 = fx.find((e) => e.id === 'warpV2');
    if (!v1) {
      assert.equal(v2, undefined, `${id}: has v2 without v1`);
      continue;
    }
    v1Count++;
    assert.ok(v2, `${id}: missing Fractal warp v2 next to Fractal warp`);
    assert.equal(v2!.label, 'Fractal warp v2');
    assert.equal(v1.label, 'Fractal warp');
    // switching v2 on/off only writes its own nested flag; v1 stays off
    const d = presetDefaults(id);
    assert.equal(Boolean(d.fractalWarpV2?.enabled), false, `${id}: v2 should be off by default`);
    const turnedOn = setEffect(d, v2!, true, new Map());
    assert.equal(turnedOn.fractalWarpV2?.enabled, true);
    assert.equal(Boolean(turnedOn.fractalWarpEnabled), Boolean(d.fractalWarpEnabled), `${id}: turning v2 on must not touch v1`);
    assert.equal(Boolean(turnedOn.fractalWarpV2?.posXEnabled), Boolean(d.fractalWarpV2?.posXEnabled), `${id}: v2 defaults untouched`);
    const turnedOff = setEffect(turnedOn, v2!, false, new Map());
    assert.equal(turnedOff.fractalWarpV2?.enabled, false);
  }
  assert.ok(v1Count > 0);
  // whole-look reset restores the v2 defaults
  const style = { ...presetDefaults('kinetic-flip'), fractalWarpV2: { ...on({ magnitude: 66, octaves: 5 }), screenSpace: true } };
  const reset = resetStyleLook(style);
  assert.deepEqual(reset.fractalWarpV2, FRACTAL_WARP_V2_DEFAULTS);
});

test('v2 nested settings survive the cloud sanitizers (clamped, kept under the key cap)', () => {
  const raw = { ...DEFAULT_STYLE_CONFIG, fractalWarpV2: { enabled: true, magnitude: 999, octaves: 12, detail: 1, bogus: 'x' } } as never;
  const clean = cleanStyleForCloudMap(raw) as unknown as { fractalWarpV2?: Record<string, unknown> };
  assert.ok(clean.fractalWarpV2, 'fractalWarpV2 is kept');
  assert.equal(clean.fractalWarpV2!.magnitude, 100);
  assert.equal(clean.fractalWarpV2!.octaves, 6);
  assert.equal(clean.fractalWarpV2!.detail, 10);
  assert.equal(clean.fractalWarpV2!.enabled, true);
  assert.equal('bogus' in clean.fractalWarpV2!, false);
  // full save with v2 on and many extra settings keeps fractalWarpV2
  const project = {
    id: 'p1',
    ownerId: 'u',
    title: 't',
    artist: '',
    lyrics: [],
    style: { ...presetDefaults('riri-v4'), fractalWarpV2: { ...on({ magnitude: 33 }) }, watermarkCreator: 'me', backgroundPhotoIds: ['photo_1'] },
  } as never;
  const saved = sanitizeProjectForCloud(project, 'u') as unknown as { style: { fractalWarpV2?: { enabled?: boolean; magnitude?: number } } };
  assert.equal(saved.style.fractalWarpV2?.enabled, true);
  assert.equal(saved.style.fractalWarpV2?.magnitude, 33);
});

test('WebGL probe never throws in a headless Node test', () => {
  assert.equal(typeof isWebGLWarpV2Available(), 'boolean');
  assert.equal(isWebGLWarpV2Available(), false);
});
