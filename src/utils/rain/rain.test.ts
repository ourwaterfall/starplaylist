import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricAnimationStyle, LyricProject } from '../../types/studio';
import { ANIMATION_STYLES } from '../../data/presets';
import {
  RAINDROP_DEFAULTS,
  RAINDROP_V2_SLIDERS,
  RAINDROP_V3_SLIDERS,
  applyRaindrops,
  keepsLyricsSharp,
  lyricProtection,
  waterLook,
  compositeUniforms,
  rainFrame,
  RAINDROP_WATER_SLIDERS,
  raindropSettings,
  raindropVersionLabel,
  setRaindropsCpuOnly,
} from '../raindrops';
import { presetDefaults, cloneStyle } from '../styleSettings';
import { effectsFor, setEffect } from '../styleEffects';
import { effectSettingsFor } from '../effectSettings';
import { sanitizeProjectForCloud } from '../lyrics';
import { InstanceList, RainTimeline, Rng, WipeGrid, hash01, stepAt, virtualSize, CKPT_EVERY } from './rainCore';
import { RainV2Sim } from './rainV2Sim';
import { RaindropFxSim } from '../../vendor/raindrop-fx/simulator';
import { _clearRainSims, applyRain, protectMixCpu, rainTime, setRainNoGl, v2Instances, v2Options, v3Instances, v3Options, workScaleFor } from './applyRain';
import { beginTextFrame, frameHasText, watchText, withoutText, _holdsText } from './textIsolation';

const ids = ANIMATION_STYLES.map((p) => p.id as LyricAnimationStyle);
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

// ---- settings / migration --------------------------------------------------------------------------

test('saves from before versions existed open as Raindrops v1, unchanged (no lyric protection)', () => {
  const old = { enabled: true, amount: 80, speed: 150, blurMax: 30, tint: '#112233', quality: 'full' };
  const s = raindropSettings({ raindrops: old as never });
  assert.equal(s.version, 'v1');
  assert.equal(s.lyricsSharp, 'auto');
  assert.equal(keepsLyricsSharp(s), false, 'v1 rains over the whole frame as it always did');
  assert.equal(s.amount, 80);
  assert.equal(s.speed, 150);
  assert.equal(s.tint, '#112233');
  assert.equal(s.quality, 'full');
  assert.equal(raindropVersionLabel(s.version), 'Raindrops v1');
  // the defaults of every style are untouched: rain off, version v1
  for (const id of ids) {
    assert.equal(presetDefaults(id).raindrops, undefined);
    assert.equal(raindropSettings(presetDefaults(id)).version, 'v1');
  }
});

test('version / lyric choice / v2 + v3 sliders are validated and clamped', () => {
  assert.equal(raindropSettings({ raindrops: { version: 'v9' as never } }).version, 'v1');
  assert.equal(raindropSettings({ raindrops: { version: 'v2' } }).version, 'v2');
  assert.equal(raindropSettings({ raindrops: { version: 'v3' } }).version, 'v3');
  assert.equal(raindropSettings({ raindrops: { lyricsSharp: 'maybe' as never } }).lyricsSharp, 'auto');
  // Dec 2026: by default the drops bend the lyrics like the rest of the frame (every version);
  // only 'Keep lyrics out of the drops' (on) keeps them untouched
  assert.equal(keepsLyricsSharp(raindropSettings({ raindrops: { version: 'v2' } })), false, 'v2 bends the lyrics by default');
  assert.equal(keepsLyricsSharp(raindropSettings({ raindrops: { version: 'v3' } })), false);
  assert.equal(keepsLyricsSharp(raindropSettings({ raindrops: { version: 'v3', lyricsSharp: 'off' } })), false);
  assert.equal(keepsLyricsSharp(raindropSettings({ raindrops: { version: 'v1', lyricsSharp: 'on' } })), true);
  assert.equal(keepsLyricsSharp(raindropSettings({ raindrops: { version: 'v2', lyricsSharp: 'on' } })), true);
  const s = raindropSettings({ raindrops: { v2Amount: 900, v3Speed: 0, v3Blur: -5, v2Size: Number.NaN } });
  assert.equal(s.v2Amount, 100);
  assert.equal(s.v3Speed, 10);
  assert.equal(s.v3Blur, 0);
  assert.equal(s.v2Size, RAINDROP_DEFAULTS.v2Size);
  for (const r of [...RAINDROP_V2_SLIDERS, ...RAINDROP_V3_SLIDERS]) {
    const d = RAINDROP_DEFAULTS[r.key] as number;
    assert.ok(d >= r.min && d <= r.max, `${r.key} default inside its slider`);
  }
});

test('the version and its settings save in the one raindrops key and are copied with the style', () => {
  const style = { ...presetDefaults('kinetic-flip'), raindrops: { ...RAINDROP_DEFAULTS, enabled: true, version: 'v3' as const, v3Mist: 40 } };
  assert.equal(cloneStyle(style).raindrops?.version, 'v3');
  const project = { id: 'p1', title: 't', artist: 'a', lyrics: [], style, durationSec: 10, timingOffsetMs: 0, aspectRatio: '9:16' } as unknown as LyricProject;
  const cloud = sanitizeProjectForCloud(project, 'u') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  const saved = cloud.style.raindrops as { version: string; v3Mist: number };
  assert.equal(saved.version, 'v3');
  assert.equal(saved.v3Mist, 40);
});

test('every style: one Raindrops switch, and the effect settings follow the chosen version', () => {
  for (const id of ids) {
    const rain = effectsFor(id).find((e) => e.id === 'rain');
    assert.ok(rain, id);
    assert.equal(rain.label, 'Raindrops');
    const on = setEffect(presetDefaults(id), rain, true, new Map());
    assert.equal(raindropSettings(on).version, 'v1', `${id}: switching on gives Raindrops v1`);
    const shown = (st: typeof on) => effectSettingsFor(id, 'rain').filter((s) => !s.when || s.when(st)).map((s) => s.path);
    assert.ok(shown(on).includes('raindrops.version'));
    assert.ok(shown(on).includes('raindrops.blurMax'));
    assert.ok(!shown(on).includes('raindrops.v2Amount'));
    const v2 = { ...on, raindrops: { ...on.raindrops, version: 'v2' as const } };
    assert.ok(shown(v2).includes('raindrops.v2Refraction') && !shown(v2).includes('raindrops.blurMax'));
    const v3 = { ...on, raindrops: { ...on.raindrops, version: 'v3' as const } };
    assert.ok(shown(v3).includes('raindrops.v3Mist') && !shown(v3).includes('raindrops.v2Mood'));
  }
  const ui = src('../../components/RaindropsSection.tsx');
  for (const label of ['Raindrops', 'Keep lyrics out of the drops', 'Glass', 'Misted', "'v1'", "'v2'", "'v3'"]) assert.ok(ui.includes(label), label);
  assert.equal(raindropVersionLabel('v2'), 'Raindrops v2');
  assert.equal(raindropVersionLabel('v3'), 'Raindrops v3');
});

// ---- determinism -----------------------------------------------------------------------------------

const layout = (l: InstanceList) => Array.from(l.data.subarray(0, l.count * 6), (v) => v.toFixed(3)).join(',');

test('same time -> same drop layout (v2), whatever was rendered before and at any frame rate', () => {
  const s = raindropSettings({ raindrops: { enabled: true, version: 'v2', seed: 7 } });
  const [vw, vh] = virtualSize(1080, 1920);
  const a = new InstanceList();
  v2Instances(s, vw, vh, 9.37, a);
  const first = layout(a);
  assert.ok(a.count > 40, `rain on the glass (${a.count})`);
  // scrub around, then come back
  for (const t of [30, 2, 55.5, 0, 9.37 + 1 / 60]) v2Instances(s, vw, vh, t, a);
  v2Instances(s, vw, vh, 9.37, a);
  assert.equal(layout(a), first, 'after seeking back and forth');
  // a fresh simulation, played frame by frame at 24 fps up to the same time
  _clearRainSims();
  const fresh = s;
  const b = new InstanceList();
  for (let f = 0; f <= 9.37 * 24; f++) v2Instances(fresh, vw, vh, f / 24, b);
  v2Instances(fresh, vw, vh, 9.37, b);
  assert.equal(layout(b), first, 'frame-by-frame at 24 fps == one seek');
  // the seed changes the rain
  const other = new InstanceList();
  v2Instances({ ...s, seed: 8 }, vw, vh, 9.37, other);
  assert.notEqual(layout(other), first);
});

test('same time -> same drop layout (v3, raindrop-fx), at 30 and 60 fps, and the mist matches too', () => {
  const s = raindropSettings({ raindrops: { enabled: true, version: 'v3', seed: 3 } });
  const [vw, vh] = virtualSize(1920, 1080);
  const d1 = new InstanceList();
  const p1 = new InstanceList();
  const m1 = { data: new Uint8Array(0), cols: 0, rows: 0 };
  v3Instances(s, vw, vh, 12.5, d1, p1, m1);
  const ref = layout(d1) + '|' + layout(p1) + '|' + Array.from(m1.data).join(',');
  assert.ok(d1.count > 50, `raindrops on the glass (${d1.count})`);
  assert.ok(p1.count > 200, `droplets on the glass (${p1.count})`);
  _clearRainSims();
  const s60 = s;
  const d2 = new InstanceList();
  const p2 = new InstanceList();
  const m2 = { data: new Uint8Array(0), cols: 0, rows: 0 };
  for (let f = 0; f <= 12.5 * 60; f++) v3Instances(s60, vw, vh, f / 60, d2, p2, m2);
  v3Instances(s60, vw, vh, 12.5, d2, p2, m2);
  assert.equal(layout(d2) + '|' + layout(p2) + '|' + Array.from(m2.data).join(','), ref, '60 fps frame by frame == one seek');
  for (const t of [40, 0.5, 12.5]) v3Instances(s, vw, vh, t, d1, p1, m1);
  assert.equal(layout(d1) + '|' + layout(p1) + '|' + Array.from(m1.data).join(','), ref, 'after scrubbing');
});

test('the timeline restores checkpoints instead of replaying from the start', () => {
  const o = v3Options(raindropSettings({ raindrops: { version: 'v3' } }), 1080, 1920);
  const tl = new RainTimeline(new RaindropFxSim(o));
  tl.seek(CKPT_EVERY * 10 + 5);
  tl.seek(CKPT_EVERY * 4 + 2);
  assert.ok(tl.lastSteps <= CKPT_EVERY, `went back with ${tl.lastSteps} steps`);
  assert.ok(tl.checkpointCount() >= 10);
  const ser = () => JSON.stringify(Array.from(tl.core.drops.slice(0, tl.core.count), (d) => [d.id, d.x, d.y, d.mass]));
  const a = ser();
  tl.seek(CKPT_EVERY * 9);
  tl.seek(CKPT_EVERY * 4 + 2);
  assert.equal(ser(), a);
});

test('rain time: speed scales it, a pre-roll means the glass is already wet at 0 s, steps interpolate', () => {
  const s = raindropSettings({ raindrops: { version: 'v3', v3Speed: 200 } });
  assert.ok(rainTime(s, 0) > 10, 'pre-roll');
  assert.ok(Math.abs(rainTime(s, 3) - rainTime(s, 0) - 6) < 1e-9);
  const [n, f] = stepAt(1.0 + 1 / 60);
  assert.equal(n, 31);
  assert.ok(f > 0.49 && f < 0.51);
  const v2 = new RainV2Sim(v2Options(raindropSettings({ raindrops: { version: 'v2' } }), 1080, 1920));
  const tl = new RainTimeline(v2);
  tl.seek(Math.round(rainTime(raindropSettings({ raindrops: { version: 'v2' } }), 0) * 30));
  assert.ok(v2.count > 50, `drops at the first frame (${v2.count})`);
});

test('virtual frame and work size depend on the aspect ratio only (preview == export layout)', () => {
  const [a, b] = virtualSize(1080, 1920);
  const [c, d] = virtualSize(540, 960);
  assert.ok(Math.abs(a - c) < 1e-9 && Math.abs(b - d) < 1e-9);
  assert.ok(Math.abs(a * b - 1080 * 1920) < 1e-3);
  const s = raindropSettings({ raindrops: { quality: 'half' } });
  assert.equal(workScaleFor(s, 1080, 1920, a), 0.5);
  assert.equal(workScaleFor(s, 720, 1280, a), 0.5, 'a 720p preview works at the same size as a 1080p export');
  assert.ok(workScaleFor(s, 360, 640, a) < 0.5, 'never above the output');
});

test('seeded helpers are stable', () => {
  const r = new Rng(5);
  const seq = [r.next(), r.next(), r.next()];
  const r2 = new Rng(5);
  assert.deepEqual([r2.next(), r2.next(), r2.next()], seq);
  assert.ok(seq.every((v) => v >= 0 && v < 1));
  assert.equal(hash01(12, 3, 0), hash01(12, 3, 0));
  assert.notEqual(hash01(12, 3, 0), hash01(13, 3, 0));
  const g = new WipeGrid(100, 100, 10);
  g.stamp(5, 5, 5, 95, 6, 40);
  assert.equal(g.lastStepAt(5, 50), 40);
  assert.equal(g.lastStepAt(80, 50), -1);
});

// ---- fallback / protection ---------------------------------------------------------------------------

function fakeCtx(W: number, H: number) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % W;
    data[i] = (x * 9) & 255;
    data[i + 1] = 90;
    data[i + 2] = 170;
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
}

test('without WebGL2, v2 and v3 fall back to Raindrops v1 (never a broken frame)', () => {
  setRaindropsCpuOnly(true);
  setRainNoGl(true);
  const W = 64;
  const H = 112;
  for (const version of ['v2', 'v3'] as const) {
    const s = raindropSettings({ raindrops: { enabled: true, version, lyricsSharp: 'off', blurMin: 0, blurMax: 0, amount: 100 } });
    const a = fakeCtx(W, H);
    const b = fakeCtx(W, H);
    assert.equal(applyRain(a.ctx as never, W, H, 4.2, s, () => {}), 'v1-cpu', version);
    applyRaindrops(b.ctx as never, W, H, 4.2, { ...s, version: 'v1' });
    assert.deepEqual(a.get(), b.get(), `${version} fallback == v1`);
  }
  // v1 stays byte-identical to the effect before versions existed
  const s1 = raindropSettings({ raindrops: { enabled: true, blurMin: 0, blurMax: 0 } });
  const c = fakeCtx(W, H);
  const d = fakeCtx(W, H);
  applyRain(c.ctx as never, W, H, 3.3, s1, () => {});
  applyRaindrops(d.ctx as never, W, H, 3.3, s1);
  assert.deepEqual(c.get(), d.get());
  setRainNoGl(false);
  setRaindropsCpuOnly(false);
});

test('lyric protection puts back exactly the pixels where the lyrics are (and only there)', () => {
  const W = 40;
  const H = 20;
  const bg = new Uint8ClampedArray(W * H * 4).fill(60);
  const full = new Uint8ClampedArray(bg);
  // a "letter": white block at x 10..19, y 5..14
  for (let y = 5; y < 15; y++) for (let x = 10; x < 20; x++) full.set([255, 255, 255, 255], (y * W + x) * 4);
  const rained = new Uint8ClampedArray(W * H * 4).fill(120);
  protectMixCpu(full, bg, rained, W, H);
  const px = (x: number, y: number) => rained[(y * W + x) * 4];
  assert.equal(px(14, 9), 255, 'inside the letter: the original pixel');
  assert.equal(px(9, 9), 60, 'one pixel around it keeps the original frame too (anti-aliased edges), not the rain');
  assert.equal(px(30, 10), 120, 'away from the lyrics: the rain');
  assert.equal(px(2, 2), 120);
});

test('text isolation: text is left out, cached text sprites are left out, repainted layers are kept', () => {
  const calls: string[] = [];
  class FakeCanvas {
    constructor(public name: string) {}
  }
  class FakeCtx {
    constructor(public canvas: FakeCanvas) {}
    fillText() {
      calls.push(`text>${this.canvas.name}`);
    }
    strokeText() {
      calls.push(`stroke>${this.canvas.name}`);
    }
    drawImage(src: FakeCanvas) {
      calls.push(`${src.name}>${this.canvas.name}`);
    }
    clearRect() {}
    fillRect() {
      calls.push(`rect>${this.canvas.name}`);
    }
    putImageData() {}
    fill() {}
    stroke() {}
  }
  const out = new FakeCtx(new FakeCanvas('out'));
  watchText(out as never);
  const sprite = new FakeCtx(new FakeCanvas('sprite'));
  const scene = new FakeCtx(new FakeCanvas('scene'));
  const photo = new FakeCanvas('photo');
  // frame 1: a word sprite is cached, the scene layer is painted and copied out
  beginTextFrame();
  sprite.fillText();
  const frame = (o: FakeCtx) => {
    scene.clearRect();
    scene.drawImage(photo);
    scene.fillText();
    o.drawImage(scene.canvas);
    o.drawImage(sprite.canvas);
    o.fillRect();
  };
  frame(out);
  assert.ok(frameHasText());
  assert.ok(_holdsText(sprite.canvas) && _holdsText(scene.canvas) && _holdsText(out.canvas));
  assert.ok(!_holdsText(photo));
  calls.length = 0;
  const bgOut = new FakeCtx(new FakeCanvas('bg'));
  withoutText(() => frame(bgOut));
  assert.deepEqual(calls, ['photo>scene', 'scene>bg', 'rect>bg'], 'no text, no cached sprite, the repainted scene is kept');
  // normal drawing is untouched afterwards
  calls.length = 0;
  beginTextFrame();
  frame(out);
  assert.deepEqual(calls, ['photo>scene', 'text>scene', 'scene>out', 'sprite>out', 'rect>out']);
  // a frame with no text (instrumental gap) needs no lyric-free pass
  beginTextFrame();
  scene.clearRect();
  scene.drawImage(photo);
  out.drawImage(scene.canvas);
  assert.equal(frameHasText(), false);
  // ...but a cached word sprite on screen is text
  beginTextFrame();
  out.drawImage(sprite.canvas);
  assert.equal(frameHasText(), true);
});

test('credits and licences are in place', () => {
  const lic = src('../../vendor/raindrop-fx/LICENSE');
  assert.match(lic, /MIT License/);
  assert.match(lic, /Copyright \(c\) 2021 SardineFish/);
  for (const f of ['simulator.ts', 'shaders.ts', 'sprite.ts']) assert.match(src(`../../vendor/raindrop-fx/${f}`), /SardineFish/);
  const v2 = src('./rainV2Sim.ts');
  assert.match(v2, /no licence, so nothing is copied/);
  const doc = readFileSync(new URL('../../../docs/RAINDROPS.md', import.meta.url), 'utf8');
  for (const k of ['Raindrops v1', 'Raindrops v2', 'Raindrops v3', 'SardineFish/raindrop-fx', 'KiraKiraAyu/RainEffect', 'MIT']) assert.ok(doc.includes(k), k);
});

// ---- water on clear glass (Dec 2026) ----------------------------------------------------------------

test('glass / water look: clear glass by default, misted and the water sliders validated', () => {
  const d = raindropSettings({ raindrops: { enabled: true } });
  assert.equal(d.glass, 'clear');
  assert.equal(lyricProtection(d), 'none', 'clear glass: the lyrics are part of the picture the drops bend');
  assert.equal(lyricProtection(raindropSettings({ raindrops: { glass: 'misted' } })), 'outside', 'misted: lyrics sharp between the drops');
  assert.equal(lyricProtection(raindropSettings({ raindrops: { lyricsSharp: 'on' } })), 'full');
  assert.equal(raindropSettings({ raindrops: { glass: 'frosted' as never } }).glass, 'clear');
  for (const sl of RAINDROP_WATER_SLIDERS) {
    const hi = raindropSettings({ raindrops: { [sl.key]: 1e9 } as never });
    const lo = raindropSettings({ raindrops: { [sl.key]: -1e9 } as never });
    assert.equal(hi[sl.key], sl.max, sl.key);
    assert.equal(lo[sl.key], sl.min, sl.key);
  }
  const w = waterLook(d);
  assert.equal(w.clear, true);
  assert.equal(w.magnify, 1);
  assert.ok(w.flat > 0 && w.flat < 0.5, 'a drop over a flat colour is faint');
});

test('clear glass: a drop bends only what is near it (lens offset scales with the drop radius)', () => {
  // v1: the refraction offset is clamped to about one big drop radius (no text from far away)
  const s = raindropSettings({ raindrops: { enabled: true, size: 160 } });
  const f = rainFrame(s, 540, 960, 3);
  const cu = compositeUniforms(f);
  const radPx = (0.4 / 12) * f.pxPerUv;
  assert.ok(cu.lensMax > 0 && cu.lensMax <= radPx * 1.01, `v1 lensMax ${cu.lensMax} <= drop radius ${radPx}`);
  assert.equal(compositeUniforms(rainFrame(raindropSettings({ raindrops: { glass: 'misted' } }), 540, 960, 3)).lensMax, 1e6, 'misted keeps the original lens');
  // more Lens = a longer reach
  const big = compositeUniforms(rainFrame(raindropSettings({ raindrops: { size: 160, magnify: 200 } }), 540, 960, 3));
  assert.ok(big.lensMax > cu.lensMax * 1.9);
  // v2 / v3 shaders: the clear-glass offset is the drop's own radius times a small factor
  const gl = src('./rainGl.ts');
  assert.match(gl, /-n\.xy \* rad \* 2\.1 \* u_refr \* u_mag \/ u_virt/);
  const fx = src('../../vendor/raindrop-fx/shaders.ts');
  assert.match(fx, /2\.0 \* rad \* V3_LENS/);
  // droplets carry their size so they bend by it too
  assert.match(fx, /fragColor = vec4\(color\.rg, vAB\.y \* color\.a, color\.a\)/);
});

test('clear glass: fewer micro droplets than misted glass (less speckle around the text)', () => {
  const [vw, vh] = virtualSize(540, 960);
  const clear = new InstanceList();
  const misted = new InstanceList();
  _clearRainSims();
  const a = v2Instances(raindropSettings({ raindrops: { enabled: true, version: 'v2', seed: 4 } }), vw, vh, 8, clear);
  _clearRainSims();
  const b = v2Instances(raindropSettings({ raindrops: { enabled: true, version: 'v2', seed: 4, glass: 'misted' } }), vw, vh, 8, misted);
  assert.ok(a.droplets > 0 && a.droplets < b.droplets * 0.8, `clear ${a.droplets} vs misted ${b.droplets}`);
});
