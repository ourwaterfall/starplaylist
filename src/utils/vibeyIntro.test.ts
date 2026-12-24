import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VIBEY_INTRO_ANIMS, coversFrame, vibeyIntroFrame, vibeyIntroSymbolList, vibeyEaseBounce, vibeyEaseElastic, vibeyEaseOutBack } from './vibeyIntro';
import { VIBEY_SYMBOL_IDS, vibeySymbol, vibeySymbolGeo } from './vibeySymbols';
import { VIBEY_V1_DEFAULTS, VIBEY_WORD_INS, VIBEY_POSE_REST, vibeyStarAt, vibeyV1Settings, vibeyWordInAt } from './vibeyV1Style';
import { effectsFor, resetStyleLook } from './styleEffects';
import { effectSettingsFor } from './effectSettings';
import { presetDefaults } from './styleSettings';

const S = (patch: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: patch } as never);
const opts = (anim: string, symbols: string[] = ['star5'], mix: 'cycle' | 'random' = 'cycle') => ({ anim, symbols, mix, seed: 11, size: 100 });
const SIZES: Array<[number, number]> = [
  [960, 720],
  [1280, 720],
  [720, 1280],
  [1080, 1080],
];

test('12+ distinct intro animations with readable names; the reference is the default', () => {
  assert.ok(VIBEY_INTRO_ANIMS.length >= 13, `${VIBEY_INTRO_ANIMS.length} intros`);
  assert.equal(new Set(VIBEY_INTRO_ANIMS.map((a) => a.id)).size, VIBEY_INTRO_ANIMS.length);
  assert.equal(VIBEY_V1_DEFAULTS.introAnim, 'reference');
  assert.deepEqual(VIBEY_V1_DEFAULTS.introSymbols, ['star5']);
  // each animation draws something different mid-way (no two are the same)
  const sig = (a: string) => JSON.stringify(vibeyIntroFrame(opts(a, ['heart', 'moon', 'star4']), 0.9, 3, 960, 720).items.map((i) => [i.sym, Math.round(i.x), Math.round(i.y), Math.round(i.scale), +i.rot.toFixed(2), +i.alpha.toFixed(2), +i.sx.toFixed(2)]));
  const sigs = VIBEY_INTRO_ANIMS.map((a) => sig(a.id));
  assert.equal(new Set(sigs).size, sigs.length, 'every intro looks different');
});

test('the reference intro is unchanged: the measured star (vibeyStarAt), covering at the same moment', () => {
  for (const t of [0.2, 0.8, 1.43, 2.2, 2.9, 3.1]) {
    const f = vibeyIntroFrame(opts('reference'), t, 3.15, 960, 720);
    const st = vibeyStarAt(t, 3.15, 960, 720);
    assert.equal(f.covered, st.covered);
    if (!st.covered) {
      assert.equal(f.items.length, 1);
      assert.ok(Math.abs(f.items[0].scale - st.r) < 1e-9);
      assert.equal(f.items[0].x, 480);
      assert.equal(f.items[0].y, 360);
    }
  }
});

test('every intro, symbol and frame shape covers the frame by the end and never before ~40 %', () => {
  for (const a of VIBEY_INTRO_ANIMS) {
    for (const sym of VIBEY_SYMBOL_IDS) {
      for (const [W, H] of SIZES) {
        const o = opts(a.id, [sym]);
        const end = vibeyIntroFrame(o, 3.12, 3.15, W, H);
        assert.ok(end.covered, `${a.id} / ${sym} ${W}x${H}: covered just before the first word`);
        const mid = vibeyIntroFrame(o, 3.15 * 0.4, 3.15, W, H);
        assert.ok(!mid.covered, `${a.id} / ${sym}: not covered at 40 %`);
      }
    }
  }
});

test('covering is real: the covering circle of the main symbol holds every corner', () => {
  const g = vibeySymbolGeo(vibeySymbol('moon'));
  const f = vibeyIntroFrame(opts('grow', ['moon']), 3.14, 3.15, 1280, 720);
  const main = f.items[f.items.length - 1];
  assert.ok(coversFrame(main, g, 1280, 720));
  assert.ok(!coversFrame({ ...main, scale: main.scale * 0.5 }, g, 1280, 720));
  assert.ok(!coversFrame({ ...main, alpha: 0.5 }, g, 1280, 720), 'see-through never counts');
});

test('intros are pure functions of time and smooth (no jumps between frames)', () => {
  for (const a of VIBEY_INTRO_ANIMS) {
    const o = opts(a.id, ['star5', 'heart', 'moon']);
    assert.deepEqual(vibeyIntroFrame(o, 1.234, 3, 960, 720), vibeyIntroFrame(o, 1.234, 3, 960, 720));
    if (a.id === 'glitch' || a.id === 'flicker' || a.id === 'rain' || a.id === 'tunnel') continue; // jitter / many pieces by design
    let prev: { x: number; y: number; scale: number } | null = null;
    for (let i = 0; i <= 90; i++) {
      const f = vibeyIntroFrame(o, (i / 90) * 2.85, 3, 960, 720);
      if (f.covered) break;
      const m = f.items[f.items.length - 1];
      if (!m) continue;
      if (prev && i > 15 && m.sym === 'star5' && prev.scale > 20 && m.scale > 20) {
        // per 1/30 s (after the first half second, where pops are meant to be quick): centre moves less than a third of the frame, size changes by less than 60 %
        assert.ok(Math.hypot(m.x - prev.x, m.y - prev.y) < 320, `${a.id}: jump at frame ${i}`);
        assert.ok(m.scale / prev.scale < 1.6 && prev.scale / m.scale < 1.6, `${a.id}: size jump at frame ${i} (${prev.scale.toFixed(1)} -> ${m.scale.toFixed(1)})`);
      }
      prev = m;
    }
  }
});

test('several symbols: in order the first is the main one, random is seeded; unknown ids fall back', () => {
  const f = vibeyIntroFrame(opts('burst', ['heart', 'moon', 'star4']), 0.6, 3, 960, 720);
  const syms = new Set(f.items.map((i) => i.sym));
  assert.ok(syms.has('heart') && syms.has('moon') && syms.has('star4'), 'burst shows every chosen symbol');
  assert.equal(f.items[f.items.length - 1].sym, 'heart', 'the first is the main one');
  const r1 = vibeyIntroFrame({ ...opts('grow', ['heart', 'moon', 'star4', 'sun'], 'random'), seed: 1 }, 1, 3, 960, 720).items[0].sym;
  const r1b = vibeyIntroFrame({ ...opts('grow', ['heart', 'moon', 'star4', 'sun'], 'random'), seed: 1 }, 2, 3, 960, 720).items[0].sym;
  assert.equal(r1, r1b, 'the random pick holds through the intro');
  const picks = new Set(Array.from({ length: 20 }, (_, k) => vibeyIntroFrame({ ...opts('grow', ['heart', 'moon', 'star4', 'sun'], 'random'), seed: k }, 1, 3, 960, 720).items[0].sym));
  assert.ok(picks.size >= 3, 'different seeds pick different symbols');
  assert.deepEqual(vibeyIntroSymbolList(['nope', 'moon', 'moon']), ['moon']);
  assert.deepEqual(vibeyIntroSymbolList([]), ['star5']);
});

test('easings: overshoot, spring and bounce all land exactly on 1', () => {
  assert.equal(vibeyEaseOutBack(1), 1);
  assert.ok(vibeyEaseOutBack(0.7) > 1, 'overshoots');
  assert.ok(Math.abs(vibeyEaseElastic(1) - 1) < 1e-12 && vibeyEaseElastic(0) === 0);
  assert.ok(Math.abs(vibeyEaseBounce(1) - 1) < 1e-9 && vibeyEaseBounce(0) === 0);
});

test('word entries: 12+, all at rest once done, the reference hard cut by default', () => {
  assert.ok(VIBEY_WORD_INS.length >= 13);
  assert.equal(VIBEY_V1_DEFAULTS.wordIn, 'cut');
  for (const w of VIBEY_WORD_INS) {
    assert.deepEqual(vibeyWordInAt(w.id, 0.3, 0.3), VIBEY_POSE_REST, `${w.id} rests at the end`);
    assert.deepEqual(vibeyWordInAt(w.id, 0.12, 0.3, 4), vibeyWordInAt(w.id, 0.12, 0.3, 4), `${w.id} is pure`);
    if (w.id !== 'cut') assert.notDeepEqual(vibeyWordInAt(w.id, 0.04, 0.3, 4), VIBEY_POSE_REST, `${w.id} moves`);
  }
  assert.equal(vibeyWordInAt('cut', 0.01, 0.3), VIBEY_POSE_REST);
  // continuous into rest (no jolt on the last frame)
  for (const id of ['fadeUp', 'pop', 'zoomFar', 'drop', 'rise', 'spin', 'slideL', 'stretch', 'elastic', 'wipe', 'blur']) {
    const p = vibeyWordInAt(id, 0.299, 0.3);
    assert.ok(Math.abs(p.scale - 1) < 0.03 && Math.abs(p.dx) < 0.03 && Math.abs(p.dy) < 0.03 && p.alpha > 0.97 && p.reveal > 0.97, `${id} eases into rest`);
  }
});

test('settings: new intro / entry fields default to the reference and clamp, old saves unchanged', () => {
  const old = S({ intro: true, combo: 'wine-blush' });
  assert.equal(old.introAnim, 'reference');
  assert.deepEqual(old.introSymbols, ['star5']);
  assert.equal(old.wordIn, 'cut');
  const s = S({ introAnim: 'nope', introSymbols: ['moon', 'zzz', 'moon', 7], introMix: 'x', introSec: 99, introSize: 1, wordIn: 'warp', wordInSec: -1 });
  assert.equal(s.introAnim, 'reference');
  assert.deepEqual(s.introSymbols, ['moon']);
  assert.equal(s.introMix, 'cycle');
  assert.equal(s.introSec, 10);
  assert.equal(s.introSize, 40);
  assert.equal(s.wordIn, 'cut');
  assert.equal(s.wordInSec, 0.08);
  assert.deepEqual(S({ introSymbols: 'heart' }).introSymbols, ['star5']);
});

test('Effects: Symbol intro, Word entry and Fractal warp toggles; Reset all effects returns to the reference', () => {
  const st = presetDefaults('vibey-v1');
  const ids = effectsFor('vibey-v1').map((e) => e.id);
  for (const id of ['intro', 'wordIn', 'warp']) assert.ok(ids.includes(id), `has ${id}`);
  assert.ok(effectSettingsFor('vibey-v1', 'warp').some((s) => s.path === 'fractalWarpMagnitude'), 'warp shows the shared warp settings');
  assert.ok(effectSettingsFor('vibey-v1', 'intro').some((s) => s.path === 'vibeyV1.introSec'));
  assert.equal(st.fractalWarpEnabled, false, 'warp is off by default');
  const changed = { ...st, fractalWarpEnabled: true, vibeyV1: { ...(st.vibeyV1 as object), introAnim: 'tunnel', introSymbols: ['moon', 'heart'], wordIn: 'pop' } } as typeof st;
  const reset = resetStyleLook(changed);
  assert.equal(reset.fractalWarpEnabled, false);
  const rs = vibeyV1Settings(reset);
  assert.equal(rs.introAnim, 'reference');
  assert.deepEqual(rs.introSymbols, ['star5']);
  assert.equal(rs.wordIn, 'cut');
});

test('Fractal warp is wired into vibey v1: the whole frame is drawn offscreen and warped, and the section shows', () => {
  const src = readFileSync(new URL('./canvasRenderer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf("if (style.animationStyle === 'vibey-v1')"), src.indexOf("if (style.animationStyle === 'riri-v3')"));
  assert.match(block, /shouldWarp \? getSceneCanvas/);
  assert.match(block, /renderVibeyV1Frame\(\{ \.\.\.vibeyInput, ctx: sceneCtx \}\)/);
  assert.match(block, /renderWarpedFullFrame\(/);
  assert.match(block, /else renderVibeyV1Frame\(\{ \.\.\.vibeyInput, ctx: target \}\)/, 'warp off draws straight, unchanged');
  const insp = readFileSync(new URL('../components/LyricsInspector.tsx', import.meta.url), 'utf8');
  const gate = insp.slice(insp.indexOf('testId="fractal-warp-section"') - 400, insp.indexOf('testId="fractal-warp-section"'));
  assert.match(gate, /isVibeyV1( \|\| isRainLyricsV1)?\)/, 'the Fractal warp section shows for vibey v1');
});
