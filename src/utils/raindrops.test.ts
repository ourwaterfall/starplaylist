import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricAnimationStyle, LyricProject } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import {
  RAINDROP_DEFAULTS,
  RAINDROP_SLIDERS,
  applyRaindrops,
  fieldParams,
  fieldScale,
  lightningFlash,
  raindropField,
  raindropSettings,
  setRaindropsCpuOnly,
  uvPerPx,
  wipeFactor,
} from './raindrops';
import { presetDefaults, cloneStyle } from './styleSettings';
import { effectIsOn, effectPatch, effectsFor, resetStyleLook, setEffect } from './styleEffects';
import { effectSettingsFor } from './effectSettings';
import { sanitizeProjectForCloud } from './lyrics';

const ids = ANIMATION_STYLES.map((p) => p.id as LyricAnimationStyle);
const src = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');

test('off by default on every style: no style\'s reference look changes', () => {
  assert.equal(RAINDROP_DEFAULTS.enabled, false);
  for (const id of ids) {
    const d = presetDefaults(id);
    assert.equal(d.raindrops, undefined, `${id} reference look has no rain`);
    assert.equal(raindropSettings(d).enabled, false);
  }
});

test('settings are clamped and filled in; bad values fall back to the defaults', () => {
  const s = raindropSettings({ raindrops: { enabled: true, amount: 500, speed: -3, tint: 'red', quality: 'x' as never, seed: 4.6, size: Number.NaN } });
  assert.equal(s.enabled, true);
  assert.equal(s.amount, 100);
  assert.equal(s.speed, 0);
  assert.equal(s.tint, RAINDROP_DEFAULTS.tint);
  assert.equal(s.quality, 'half');
  assert.equal(s.seed, 5);
  assert.equal(s.size, RAINDROP_DEFAULTS.size);
  for (const r of RAINDROP_SLIDERS) {
    const d = RAINDROP_DEFAULTS[r.key] as number;
    assert.ok(d >= r.min && d <= r.max, `${r.key} default inside its slider`);
  }
});

test('the drop field is a pure function of time and seed (preview == export)', () => {
  const s = raindropSettings({ raindrops: { enabled: true } });
  const sample = (t: number, seed: number) => {
    const fp = fieldParams({ ...s, seed }, t);
    const u = uvPerPx(1080, 1920, s.size);
    let acc = '';
    for (let y = 0; y < 1920; y += 97) for (let x = 0; x < 1080; x += 53) {
      const r = raindropField((x - 540) * u, (y - 960) * u, fp);
      acc += r[0].toFixed(4) + r[1].toFixed(4);
    }
    return acc;
  };
  assert.equal(sample(12.34, 1), sample(12.34, 1));
  assert.notEqual(sample(12.34, 1), sample(12.34, 2), 'seed changes the pattern');
  assert.notEqual(sample(12.34, 1), sample(13.34, 1), 'drops move');
  // some rain on the glass, but not a solid sheet
  const fp = fieldParams(s, 5);
  const u = uvPerPx(1080, 1920, s.size);
  let wet = 0;
  let n = 0;
  for (let y = 0; y < 1920; y += 7) for (let x = 0; x < 1080; x += 7) {
    n++;
    if (raindropField((x - 540) * u, (y - 960) * u, fp)[0] > 0.1) wet++;
  }
  assert.ok(wet / n > 0.03 && wet / n < 0.6, `wet share ${(wet / n).toFixed(3)}`);
  // no rain amount, no condensation: dry glass
  const dry = fieldParams({ ...s, amount: 0, condensation: 0 }, 5);
  assert.equal(raindropField(0.01, 0.02, dry)[0], 0);
});

test('drop size is relative to the frame, so every aspect ratio and export size looks the same', () => {
  assert.ok(Math.abs(uvPerPx(1080, 1920, 100) * 1080 - uvPerPx(720, 1280, 100) * 720) < 1e-9);
  assert.ok(Math.abs(uvPerPx(1920, 1080, 100) - uvPerPx(1080, 1920, 100)) < 1e-12, 'portrait and landscape of one size match');
  assert.ok(uvPerPx(1080, 1920, 200) < uvPerPx(1080, 1920, 100), 'bigger drops');
  assert.equal(fieldScale('full', 1080, 1920, true), 1);
  assert.equal(fieldScale('half', 1080, 1920, true), 0.5);
  assert.equal(fieldScale('half', 360, 640, true), 1, 'small previews keep a fine field');
});

test('lightning is seeded and deterministic; off at rate 0 most of the time', () => {
  const a = Array.from({ length: 600 }, (_, i) => lightningFlash(i / 10, 0.8, 3));
  const b = Array.from({ length: 600 }, (_, i) => lightningFlash(i / 10, 0.8, 3));
  assert.deepEqual(a, b);
  assert.ok(Math.max(...a) > 0.5, 'strikes happen at a high rate');
  const rare = Array.from({ length: 600 }, (_, i) => lightningFlash(i / 10, 0, 3)).filter((v) => v > 0.05).length;
  const often = a.filter((v) => v > 0.05).length;
  assert.ok(often >= rare, 'frequency raises how often it strikes');
});

test('auto-wipe: nothing before the first wipe, clear glass right after the blade, drops come back', () => {
  const W = 1080;
  const H = 1920;
  assert.equal(wipeFactor(540, 900, W, H, 3, 8, 4), 1);
  const justAfter = wipeFactor(540, 900, W, H, 8 + 0.65, 8, 4);
  assert.ok(justAfter < 0.05, `just wiped ${justAfter}`);
  assert.equal(wipeFactor(540, 900, W, H, 8 + 0.6 + 4.1, 8, 4), 1);
});

test('CPU renderer draws a deterministic, opaque frame (blur off, no canvas needed)', () => {
  setRaindropsCpuOnly(true);
  const W = 96;
  const H = 160;
  const make = () => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
      const x = (i / 4) % W;
      data[i] = (x * 7) & 255;
      data[i + 1] = 80;
      data[i + 2] = 160;
      data[i + 3] = 255;
    }
    let img = { data, width: W, height: H };
    return {
      ctx: {
        getImageData: () => ({ data: new Uint8ClampedArray(img.data), width: W, height: H }),
        putImageData: (d: typeof img) => {
          img = d;
        },
      },
      get: () => img.data,
    };
  };
  const s = raindropSettings({ raindrops: { enabled: true, blurMin: 0, blurMax: 0, amount: 100 } });
  const a = make();
  const b = make();
  const before = new Uint8ClampedArray(a.get());
  assert.equal(applyRaindrops(a.ctx as never, W, H, 7.5, s), 'cpu');
  assert.equal(applyRaindrops(b.ctx as never, W, H, 7.5, s), 'cpu');
  assert.deepEqual(a.get(), b.get());
  assert.notDeepEqual(a.get(), before, 'rain changed the frame');
  for (let i = 3; i < a.get().length; i += 4) assert.equal(a.get()[i], 255);
  assert.equal(applyRaindrops(make().ctx as never, W, H, 7.5, { ...s, enabled: false }), 'none');
  setRaindropsCpuOnly(false);
});

test('every style has the Raindrops on glass switch with its full settings; Reset all effects turns it off', () => {
  for (const id of ids) {
    const rain = effectsFor(id).find((e) => e.id === 'rain');
    assert.ok(rain, `${id} has the rain switch`);
    const d = presetDefaults(id);
    assert.equal(effectIsOn(d, rain), false);
    const on = setEffect(d, rain, true, new Map());
    assert.equal(on.raindrops?.enabled, true);
    const patch = effectPatch(d, rain, true, new Map());
    assert.deepEqual(Object.keys(patch), ['raindrops'], 'one nested key');
    assert.equal(resetStyleLook(on).raindrops, undefined, `${id}: Reset all effects puts rain back off`);
    const keys = effectSettingsFor(id, 'rain').map((s) => s.path);
    for (const k of ['amount', 'speed', 'stick', 'size', 'refraction', 'rim', 'specular', 'blurMin', 'blurMax', 'trailClarity', 'condensation', 'lightning', 'lightningRate', 'fog', 'tint', 'quality', 'seed', 'autoWipe', 'wipeEvery', 'wipeFade']) {
      assert.ok(keys.includes(`raindrops.${k}`), `${id} rain setting ${k}`);
    }
  }
});

test('rain survives a cloud save as one protected key and is copied with the style', () => {
  const style = { ...presetDefaults('kinetic-flip'), raindrops: { ...RAINDROP_DEFAULTS, enabled: true, amount: 90 } };
  assert.equal(cloneStyle(style).raindrops?.amount, 90);
  assert.notEqual(cloneStyle(style).raindrops, style.raindrops);
  const project = { id: 'p1', title: 't', artist: 'a', lyrics: [], style, durationSec: 10, timingOffsetMs: 0, aspectRatio: '9:16' } as unknown as LyricProject;
  const cloud = sanitizeProjectForCloud(project, 'u') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.raindrops as { amount: number }).amount, 90);
});

test('hooked into the shared frame pipeline, after every style is drawn', () => {
  const r = src('canvasRenderer.ts');
  assert.match(r, /export function renderLyricFrame\(opts: RenderFrameOptions\) \{\s*renderStyleFrame\(opts\);[\s\S]{0,600}applyRaindrops\(opts\.ctx/);
  // the GLSL mirrors the TypeScript maths (same constants)
  const gl = src('raindropsGl.ts');
  for (const k of ['* 1.85', '97.0', '33.33', '0.1031', '* 40.0', '0.75', 'sstep(0.3, 1.0']) assert.ok(gl.includes(k), `shader has ${k}`);
});
