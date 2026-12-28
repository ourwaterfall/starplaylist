import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import {
  GALAXY_CPU_BUDGET,
  GALAXY_DEFAULTS,
  GALAXY_PIXEL_BUDGET,
  GALAXY_SLIDERS,
  applyGalaxy,
  galaxyBlend,
  galaxyBoost,
  galaxyFrame,
  galaxyFragmentCpu,
  galaxyLineStarts,
  galaxyRenderSize,
  galaxySettings,
  galaxyStats,
  renderGalaxyCpu,
  setGalaxyCpuOnly,
  warpBurstTimes,
} from './galaxy';
import { GALAXY_FRAGMENT, GALAXY_VERTEX, galaxyFragment } from '../vendor/reactbits-galaxy/shader';
import { presetDefaults, cloneStyle } from './styleSettings';
import { effectIsOn, effectPatch, effectsFor, resetStyleLook, setEffect } from './styleEffects';
import { effectSettingsFor, GALAXY_MAIN, GALAXY_MORE } from './effectSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { setScratchCanvasFactory } from './scratchCanvas';
import { fxThumbStyle } from './styleFx/thumb';

const ids = ANIMATION_STYLES.map((p) => p.id as LyricAnimationStyle);
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

// ---- every style ---------------------------------------------------------------------------------------

test('every style has the Galaxy particles switch, off by default, one nested key, Reset turns it off', () => {
  assert.ok(ids.length >= 26, `${ids.length} styles`);
  for (const id of ids) {
    const list = effectsFor(id);
    const gx = list.find((e) => e.id === 'galaxy');
    assert.ok(gx, `${id} has Galaxy particles`);
    assert.equal(gx.label, 'Galaxy particles');
    // shared effects at the end: Galaxy particles, then Raindrops last
    assert.deepEqual(list.slice(-2).map((e) => e.id), ['galaxy', 'rain'], `${id} order`);
    const d = presetDefaults(id);
    assert.equal(effectIsOn(d, gx), false, `${id} off by default`);
    assert.equal(galaxySettings(d).enabled, false);
    const on = setEffect(d, gx, true, new Map());
    assert.equal(on.galaxy?.enabled, true, `${id} switches on`);
    assert.deepEqual(Object.keys(effectPatch(d, gx, true, new Map())), ['galaxy'], `${id}: one nested key`);
    assert.equal(resetStyleLook(on).galaxy, undefined, `${id}: Reset all effects puts the galaxy back off`);
  }
});

test('every style: the gear shows every uniform of the shader as a setting (essentials + Advanced)', () => {
  const uniformKeys = [
    'density', 'speed', 'starSpeed', 'direction', 'animate', 'hueShift', 'saturation', 'glow', 'starSize', 'flare', 'twinkle', 'rotationSpeed', 'tilt',
    'focalX', 'focalY', 'layers', 'colorMode', 'colorCount', 'color1', 'color2', 'color3', 'color4', 'repel', 'repelStrength', 'orbitSpeed', 'orbitSize',
    'sway', 'warp', 'warpEvery', 'warpStrength', 'intro', 'introSec', 'opacity', 'backdrop', 'light', 'background', 'layer', 'blend', 'quality',
  ];
  // every setting of the interface is a control (nothing hidden but the switch itself)
  assert.deepEqual([...uniformKeys, 'enabled'].sort(), Object.keys(GALAXY_DEFAULTS).sort());
  for (const id of ids) {
    const keys = effectSettingsFor(id, 'galaxy').map((s) => s.path);
    for (const k of uniformKeys) assert.ok(keys.includes(`galaxy.${k}`), `${id} galaxy setting ${k}`);
  }
  // essentials first, the finer ones in the Advanced group
  assert.ok(GALAXY_MAIN.some((s) => s.path === 'galaxy.density') && GALAXY_MAIN.some((s) => s.path === 'galaxy.layer'));
  assert.ok(GALAXY_MORE.some((s) => s.path === 'galaxy.repel') && GALAXY_MORE.some((s) => s.path === 'galaxy.quality'));
  // conditional settings follow their choice
  const on = setEffect(presetDefaults('kenn-v1'), effectsFor('kenn-v1').find((e) => e.id === 'galaxy')!, true, new Map());
  const shown = (st: LyricStyleConfig) => effectSettingsFor('kenn-v1', 'galaxy').filter((s) => !s.when || s.when(st)).map((s) => s.path);
  assert.ok(shown(on).includes('galaxy.hueShift') && !shown(on).includes('galaxy.color1'));
  const pal = { ...on, galaxy: { ...on.galaxy, colorMode: 'palette' as const, colorCount: 2 } };
  assert.ok(shown(pal).includes('galaxy.color2') && !shown(pal).includes('galaxy.color3') && !shown(pal).includes('galaxy.hueShift'));
  const orbit = { ...on, galaxy: { ...on.galaxy, repel: 'orbit' as const } };
  assert.ok(shown(orbit).includes('galaxy.orbitSpeed') && !shown(orbit).includes('galaxy.sway'));
});

test('the Style tab section: one picker row with switch, gear, Advanced; shown for every style', () => {
  const ui = src('../components/GalaxySection.tsx');
  for (const s of ['<EffectPicker', '<FxAdvanced', 'Galaxy particles', "group=\"effects\"", 'toggleStyleFxPreview', "'behind'", "'over'"]) assert.ok(ui.includes(s), s);
  const insp = src('../components/LyricsInspector.tsx');
  // outside any per-style branch, right before the shared Raindrops section
  assert.match(insp, /<GalaxySection style=\{style\} onUpdateStyle=\{onUpdateStyle\} \/>\s*\n\s*\{\/\* Raindrops/);
  // other rows' thumbnails leave it out (cost); its own row's thumbnail keeps it
  const st = { ...presetDefaults('editorial'), galaxy: { enabled: true } } as LyricStyleConfig;
  assert.equal(fxThumbStyle(st, {}).galaxy?.enabled, false);
  assert.equal(fxThumbStyle(st, { galaxy: { enabled: true } }).galaxy?.enabled, true);
});

test('saved per style: survives a cloud save as one protected key and is copied with the style', () => {
  const style = { ...presetDefaults('kinetic-flip'), galaxy: { ...GALAXY_DEFAULTS, enabled: true, density: 2 } };
  assert.equal(cloneStyle(style).galaxy?.density, 2);
  assert.notEqual(cloneStyle(style).galaxy, style.galaxy);
  const project = { id: 'p1', title: 't', artist: 'a', lyrics: [], style, durationSec: 10, timingOffsetMs: 0, aspectRatio: '9:16' } as unknown as LyricProject;
  const cloud = sanitizeProjectForCloud(project, 'u') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.galaxy as { density: number }).density, 2);
});

// ---- settings ------------------------------------------------------------------------------------------

test("defaults are the source component's prop defaults; bad values are clamped / replaced", () => {
  const d = galaxySettings(undefined);
  assert.equal(d.enabled, false);
  assert.equal(d.density, 1);
  assert.equal(d.hueShift, 140);
  assert.equal(d.speed, 1);
  assert.equal(d.starSpeed, 0.5);
  assert.equal(d.glow, 0.3);
  assert.equal(d.saturation, 0);
  assert.equal(d.twinkle, 0.3);
  assert.equal(d.rotationSpeed, 0.1);
  assert.equal(d.starSize, 1);
  assert.equal(d.flare, 1);
  assert.equal(d.layers, 4);
  assert.equal(d.repelStrength, 2);
  assert.equal(d.introSec, 2.2);
  assert.equal(d.opacity, 100);
  assert.equal(d.backdrop, 'transparent');
  assert.equal(d.direction, 'forward');
  assert.ok(d.intro && d.animate);
  const bad = galaxySettings({ galaxy: { enabled: true, layers: 99, density: -4, twinkle: 7, color1: 'red', blend: 'weird' as never, quality: 'ultra' as never, hueShift: Number.NaN } });
  assert.equal(bad.layers, 8);
  assert.equal(bad.density, 0.1);
  assert.equal(bad.twinkle, 1);
  assert.equal(bad.color1, GALAXY_DEFAULTS.color1);
  assert.equal(bad.blend, 'screen');
  assert.equal(bad.quality, 'medium');
  assert.equal(bad.hueShift, 140);
  for (const s of GALAXY_SLIDERS) {
    const v = GALAXY_DEFAULTS[s.key] as number;
    assert.ok(v >= s.min && v <= s.max, `${s.key} default ${v} in [${s.min}, ${s.max}]`);
  }
});

// ---- the shader is the source's ------------------------------------------------------------------------

test('the GLSL is the pasted Galaxy.jsx shader, unchanged, with the original #define variants', () => {
  for (const line of [
    'float Hash21(vec2 p) {',
    'p += dot(p, p + 45.32);',
    'float m = uStarGlow / d;',
    'float rays = smoothstep(0.0, 1.0, 1.0 - abs(uv.x * uv.y * 1000.0));',
    'float scale = mix(20.0 * uDensity, 0.5 * uDensity, depth);',
    'float moved = cells * inversesqrt(1.0 + cells * cells * 2.78);',
    'float coverage = pow(min(energy * 1.3, 1.0), 1.3) * 0.92 * uOpacity;',
    'uniform vec3 uColors[${GALAXY_MAX_COLORS}];'.replace('${GALAXY_MAX_COLORS}', '4'),
  ])
    assert.ok(GALAXY_FRAGMENT.includes(line), line);
  assert.ok(GALAXY_VERTEX.startsWith('#version 300 es'));
  const v = galaxyFragment(true, true, true);
  assert.ok(v.startsWith('#version 300 es\n#define PALETTE\n#define REPEL\n#define WARP\nprecision highp float;'));
  assert.equal(galaxyFragment(false, false, false), GALAXY_FRAGMENT);
});

// ---- deterministic in video time -----------------------------------------------------------------------

/** The source's per-frame loop (Galaxy.jsx frame()) at a fixed frame rate, with clicks at given times. */
function sourceLoop(s: ReturnType<typeof galaxySettings>, fps: number, until: number, clicks: number[]) {
  const st = { time: 0, gloss: 0, depth: 0, angle: 0, boost: 0, reveal: s.intro ? 0 : 1 };
  const dt = 1 / fps;
  const flight = (s.starSpeed / 10) * (s.direction === 'backward' ? -1 : 1);
  const pending = [...clicks];
  for (let t = dt; t <= until + 1e-9; t += dt) {
    while (pending.length && pending[0] <= t) {
      st.boost = Math.min(1.6, st.boost + s.warpStrength);
      pending.shift();
    }
    if (s.intro && st.reveal < 1) {
      st.reveal = Math.min(1, st.reveal + dt / s.introSec);
      st.boost = Math.max(st.boost, Math.pow(1 - st.reveal, 2) * 1.4);
    }
    st.time += dt;
    st.gloss += dt * flight;
    st.depth += dt * flight * s.speed * (1 + st.boost * 14);
    st.angle += dt * s.rotationSpeed;
    st.boost *= Math.exp(-dt * 1.3);
    if (st.boost < 0.001) st.boost = 0;
  }
  return st;
}

test("the frame state matches the source's per-frame integration, at 24, 30 and 60 fps", () => {
  const s = galaxySettings({ galaxy: { enabled: true, warp: 'interval', warpEvery: 3 } });
  for (const t of [0.5, 1.7, 2.2, 4.4, 9.1, 31]) {
    const f = galaxyFrame(s, t, 360, 640);
    for (const fps of [24, 30, 60, 240]) {
      const ref = sourceLoop(s, fps, t, warpBurstTimes(s, t, null));
      const tol = fps >= 240 ? 0.004 : 0.03;
      assert.ok(Math.abs(f.time - ref.time) < 1 / fps + 1e-6, `time ${t} @${fps}`);
      assert.ok(Math.abs(f.gloss - ref.gloss) < 0.01, `gloss ${t} @${fps}`);
      assert.ok(Math.abs(f.angle - ref.angle) < 0.01, `angle ${t} @${fps}`);
      assert.ok(Math.abs(f.depth - ref.depth) < tol * Math.max(1, Math.abs(ref.depth)), `depth ${t} @${fps}: ${f.depth} vs ${ref.depth}`);
      assert.ok(Math.abs(f.warp - ref.boost) < tol * 3, `boost ${t} @${fps}: ${f.warp} vs ${ref.boost}`);
    }
  }
});

test('same time -> same frame, whatever was drawn before (frames in any order)', () => {
  const s = galaxySettings({ galaxy: { enabled: true, repel: 'orbit', warp: 'lines' } });
  const lines = [1, 2.5, 4, 7.25];
  const a = galaxyFrame(s, 5.3, 200, 356, lines);
  for (const t of [40, 0, 2.6, 5.29]) galaxyFrame(s, t, 200, 356, lines);
  const b = galaxyFrame(s, 5.3, 200, 356, lines);
  assert.deepEqual({ ...a, colors: [...a.colors] }, { ...b, colors: [...b.colors] });
  const w = 48;
  const h = 86;
  const p1 = new Uint8ClampedArray(w * h * 4);
  const p2 = new Uint8ClampedArray(w * h * 4);
  renderGalaxyCpu(a, w, h, p1);
  renderGalaxyCpu(galaxyFrame(s, 5.3, w, h, lines), w, h, p2);
  renderGalaxyCpu(galaxyFrame(s, 5.3, w, h, lines), w, h, p1);
  assert.deepEqual(p1, p2);
});

test('intro: nothing at t = 0, warp streaks during the reveal, settled after; warp bursts on every lyric line', () => {
  const s = galaxySettings({ galaxy: { enabled: true } });
  const f0 = galaxyFrame(s, 0, 100, 100);
  assert.equal(f0.reveal, 0);
  const f1 = galaxyFrame(s, 0.4, 100, 100);
  assert.ok(f1.warped && f1.warp > 0.5 && f1.squash > 0, `warping in (${f1.warp})`);
  const f9 = galaxyFrame(s, 12, 100, 100);
  assert.equal(f9.reveal, 1);
  assert.equal(f9.warped, false);
  const noIntro = galaxyFrame(galaxySettings({ galaxy: { enabled: true, intro: false } }), 0, 100, 100);
  assert.equal(noIntro.reveal, 1);
  // lines: a burst at each line start (media time = lyric time + offset)
  const lines = galaxyLineStarts([{ id: 'a', text: 'a', start: 10, end: 11, words: [] }, { id: 'b', text: 'b', start: 20, end: 21, words: [] }] as never, 500);
  assert.deepEqual(lines, [10.5, 20.5]);
  const sl = galaxySettings({ galaxy: { enabled: true, intro: false, warp: 'lines' } });
  assert.equal(galaxyFrame(sl, 10.4, 100, 100, lines).warp, 0);
  assert.ok(galaxyFrame(sl, 10.6, 100, 100, lines).warp > 0.8);
  assert.ok(galaxyBoost(sl, 30, lines).boost < 0.001 || galaxyFrame(sl, 30, 100, 100, lines).warp < 0.01);
  // animation off: stars hold still (the reveal still plays)
  const still = galaxySettings({ galaxy: { enabled: true, animate: false } });
  assert.equal(galaxyFrame(still, 7, 100, 100).depth, galaxyFrame(still, 70, 100, 100).depth);
});

// ---- CPU twin ------------------------------------------------------------------------------------------

test('CPU twin draws stars (transparent: see-through between them; solid: opaque background)', () => {
  const w = 72;
  const h = 128;
  const s = galaxySettings({ galaxy: { enabled: true, intro: false } });
  const data = new Uint8ClampedArray(w * h * 4);
  renderGalaxyCpu(galaxyFrame(s, 3, w, h), w, h, data);
  let lit = 0;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 40) lit++;
    if (data[i] < 20) clear++;
  }
  assert.ok(lit > 10, `stars drawn (${lit})`);
  // the glow haze is faint: most of the frame stays well see-through (the source's alpha curve)
  assert.ok(clear > (w * h) / 4, `mostly see-through between stars (${clear})`);
  const alphas = [...data.filter((_, i) => i % 4 === 3)].sort((x, y) => x - y);
  assert.ok(alphas[alphas.length >> 1] < 64, `median alpha ${alphas[alphas.length >> 1]}`);
  // opaque mode over a solid colour
  const solid = galaxySettings({ galaxy: { enabled: true, intro: false, backdrop: 'solid', background: '#102040' } });
  const px = [0, 0, 0, 0];
  galaxyFragmentCpu(0.5, 0.5, w, h, galaxyFrame(solid, 3, w, h), px);
  assert.equal(px[3], 1);
  // light mode (ink) is see-through too
  const light = galaxySettings({ galaxy: { enabled: true, intro: false, light: true } });
  renderGalaxyCpu(galaxyFrame(light, 3, w, h), w, h, data);
  assert.ok(data.some((v, i) => i % 4 === 3 && v > 0));
  // palette mode: only the palette colours' hues
  const pal = galaxySettings({ galaxy: { enabled: true, intro: false, colorMode: 'palette', colorCount: 1, color1: '#FF0000', glow: 1 } });
  renderGalaxyCpu(galaxyFrame(pal, 3, w, h), w, h, data);
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 60) assert.ok(data[i + 1] < 30 && data[i + 2] < 30, 'only red stars');
});

test('render size keeps to the pixel budget (budget Android) and never above the frame', () => {
  const [w, h] = galaxyRenderSize(1080, 1920, GALAXY_PIXEL_BUDGET.medium);
  assert.ok(w * h <= GALAXY_PIXEL_BUDGET.medium * 1.01, `${w}x${h}`);
  assert.ok(Math.abs(w / h - 1080 / 1920) < 0.01);
  assert.deepEqual(galaxyRenderSize(320, 180, GALAXY_PIXEL_BUDGET.medium), [320, 180]);
  assert.deepEqual(galaxyRenderSize(1080, 1920, GALAXY_PIXEL_BUDGET.full), [1080, 1920]);
});

// ---- compositing (no WebGL2 here: the CPU fallback) ----------------------------------------------------

class FakeCtx {
  calls: Array<{ op: string; args: unknown[]; blend: string }> = [];
  globalCompositeOperation = 'source-over';
  globalAlpha = 1;
  filter = 'none';
  shadowBlur = 0;
  shadowColor = '';
  imageSmoothingEnabled = true;
  fillStyle = '#000';
  constructor(public canvas: { width: number; height: number }) {}
  save() {}
  restore() {}
  setTransform() {}
  fillRect() {}
  createImageData(w: number, h: number) {
    return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
  }
  putImageData(...args: unknown[]) {
    this.calls.push({ op: 'put', args, blend: this.globalCompositeOperation });
  }
  getImageData(_x: number, _y: number, w: number, h: number) {
    return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
  }
  drawImage(...args: unknown[]) {
    this.calls.push({ op: 'draw', args, blend: this.globalCompositeOperation });
  }
}
function fakeCanvas(w: number, h: number) {
  const c = { width: w, height: h, ctx: null as unknown as FakeCtx, getContext: () => c.ctx };
  c.ctx = new FakeCtx(c);
  return c;
}

test('applyGalaxy without WebGL2: the CPU stars drawn over the frame with the chosen blend, scaled to the frame', () => {
  setGalaxyCpuOnly(true);
  setScratchCanvasFactory((w, h) => fakeCanvas(w, h) as never);
  try {
    const main = fakeCanvas(360, 640);
    const s = galaxySettings({ galaxy: { enabled: true, blend: 'screen', layer: 'over' } });
    assert.equal(applyGalaxy(main.ctx as never, 360, 640, 4, s, () => {}), 'cpu');
    const draw = main.ctx.calls.find((c) => c.op === 'draw')!;
    assert.equal(draw.blend, 'screen');
    assert.deepEqual(draw.args.slice(5), [0, 0, 360, 640], 'scaled up to the whole frame');
    assert.ok(galaxyStats.w * galaxyStats.h <= GALAXY_CPU_BUDGET);
    // a solid background covers and light mode's ink darkens: both draw normally whatever the blend
    assert.equal(galaxyBlend(galaxySettings({ galaxy: { blend: 'screen', backdrop: 'solid' } })), 'normal');
    assert.equal(galaxyBlend(galaxySettings({ galaxy: { blend: 'add', light: true } })), 'normal');
    assert.equal(galaxyBlend(galaxySettings({})), 'screen');
    // off: nothing
    const quiet = fakeCanvas(360, 640);
    assert.equal(applyGalaxy(quiet.ctx as never, 360, 640, 4, galaxySettings({}), () => {}), 'none');
    assert.equal(quiet.ctx.calls.length, 0);
  } finally {
    setScratchCanvasFactory(null);
    setGalaxyCpuOnly(false);
  }
});

test('hooked into the shared frame pipeline: after the style (and TikTok stamp), before the rain; the rain sees it too', () => {
  const r = src('canvasRenderer.ts');
  assert.match(r, /function renderComposedFrame\(opts: RenderFrameOptions\) \{[\s\S]{0,300}renderStyleFrame\(opts\);[\s\S]{0,600}drawTikTokWatermark[\s\S]{0,900}applyGalaxy\(opts\.ctx[\s\S]{0,900}applyRain\(opts\.ctx[\s\S]{0,300}drawGalaxyBehind\(/);
  assert.ok(src('../components/PreviewCanvas.tsx').includes('p.style.galaxy?.enabled === true'), 'preview budget counts the galaxy as a heavy effect');
});
