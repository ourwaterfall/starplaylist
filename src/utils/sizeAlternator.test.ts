/**
 * Text size alternator (2026-12-29): the ilham v5 "small then big" maths moved to sizeAlternator.ts and
 * shared with the new effect of ourplaylist v2 and Primo v2.
 *  - ilham v5 regression: ilhamV5StepScale / ilhamV5ScaleAt return exactly (===) what the old inline
 *    code returned, for every mode / size / timing (so ilham v5 frames are pixel-identical; also checked
 *    on 300 real frames against main, see the PR).
 *  - The effect's pattern, timing, fit and settings.
 *  - With @napi-rs/canvas (CANVAS_MOD): real frames of both styles on a real LRC: off = unchanged, the
 *    panel's own update functions reach the renderer, the text width alternates big / small word by
 *    word (big = 119 % of the style's own size), a long line still fits at the big size, the same frame
 *    twice = identical.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricStyleConfig } from '../types/studio';
import {
  SIZE_ALT_CTLS,
  SIZE_ALT_DEFAULTS,
  alternateScaleAt,
  alternateStepScale,
  sizeAltFinalScale,
  sizeAltBigCap,
  sizeAltFitted,
  sizeAltMax,
  sizeAltKey,
  sizeAltOnLayer,
  setSizeAltProbe,
  sizeAltPhase,
  sizeAltReset,
  sizeAltScale,
  sizeAltSettings,
  sizeAltStepTimes,
  sizeAltWith,
} from './sizeAlternator';
import { ILHAM_V5_DEFAULTS, ilhamV5ScaleAt, ilhamV5StepScale, type IlhamV5Settings } from './ilhamV5Style';
import { presetDefaults } from './styleSettings';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { setScratchCanvasFactory } from './scratchCanvas';
import { KINETIC_FLIP_FX } from './styleFx/legacy';
import { fxCtlPatch, fxStylePatch } from './styleFx/types';
import { op2EffectPreview } from './op2Preview';

// ---- ilham v5: the old inline code, verbatim (before 2026-12-29) ---------------------------------------
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
type Pop = Pick<IlhamV5Settings, 'popMode' | 'popScale' | 'popSec' | 'startBig'>;
function oldStepScale(s: Pick<IlhamV5Settings, 'popMode' | 'popScale' | 'startBig'>, k: number): number {
  if (s.popMode !== 'alternate' || k < 0) return 1;
  const big = s.startBig ? k % 2 === 0 : k % 2 === 1;
  return big ? s.popScale / 100 : 1;
}
function oldScaleAt(s: Pop, k: number, dt: number): number {
  const big = s.popScale / 100;
  if (s.popMode === 'off') return 1;
  if (s.popMode === 'pop') {
    if (s.popSec <= 0) return 1;
    return big + (1 - big) * easeOutCubic(dt / Math.max(0.01, s.popSec * 4));
  }
  const cur = oldStepScale(s, k);
  if (k <= 0) return cur;
  const prev = oldStepScale(s, k - 1);
  if (s.popSec <= 0 || dt >= s.popSec) return cur;
  return prev + (cur - prev) * easeOutCubic(dt / s.popSec);
}

test('ilham v5 regression: the shared helper gives exactly the old sizes (every mode, size, start, timing)', () => {
  let n = 0;
  for (const popMode of ['alternate', 'pop', 'off'] as const)
    for (const popScale of [100, 101, 119, 133.5, 160])
      for (const popSec of [0, 0.01, 0.03, 0.05, 0.2])
        for (const startBig of [true, false]) {
          const s: Pop = { popMode, popScale, popSec, startBig };
          for (let k = -2; k < 9; k++) {
            assert.equal(ilhamV5StepScale(s, k), oldStepScale(s, k));
            for (const dt of [0, 0.001, 0.0123, 0.015, 0.029999, 0.03, 0.031, 0.1, 0.5, 3, Infinity]) {
              assert.equal(ilhamV5ScaleAt(s, k, dt), oldScaleAt(s, k, dt), `${popMode} ${popScale} ${popSec} ${startBig} k${k} dt${dt}`);
              n++;
            }
          }
        }
  assert.ok(n > 15000);
});

test('defaults match ilham v5: big 119 % of the normal size, big first, ~1 frame (0.03 s) to switch, restart per line, every typed step; off', () => {
  const d = sizeAltSettings(undefined);
  assert.equal(d.on, false);
  assert.equal(d.big, ILHAM_V5_DEFAULTS.popScale);
  assert.ok(!('small' in d), 'v2: no small size');
  assert.equal(d.start === 'big', ILHAM_V5_DEFAULTS.startBig);
  assert.equal(d.sec, ILHAM_V5_DEFAULTS.popSec);
  assert.equal(d.restart, 'line');
  assert.equal(d.every, 'step');
  assert.equal(d.pop, 0);
  assert.deepEqual(d, { ...SIZE_ALT_DEFAULTS });
  // the effect at defaults = ilham v5's curve, step for step
  const il: Pop = { popMode: 'alternate', popScale: 119, popSec: 0.03, startBig: true };
  const on = { ...d, on: true };
  const times = [1, 1.4, 1.5, 2.2, 2.25];
  for (let t = 0.9; t < 3; t += 0.004) {
    const { k, dt } = sizeAltPhase(times, t);
    if (k < 0) continue;
    assert.ok(Math.abs(sizeAltScale(on, times, null, t) - ilhamV5ScaleAt(il, k, dt)) < 1e-12, `t ${t}`);
  }
});

test('pattern: small, big, small, big per step; start small; carries on through the video; pop overshoots and settles', () => {
  const p = { small: 1, big: 1.19, startBig: true };
  assert.deepEqual([0, 1, 2, 3].map((k) => alternateStepScale(p, k)), [1.19, 1, 1.19, 1]);
  assert.deepEqual([0, 1, 2, 3].map((k) => alternateStepScale({ ...p, startBig: false }, k)), [1, 1.19, 1, 1.19]);
  assert.equal(alternateStepScale(p, -1), 1);
  // settles to the new size after `sec`, eases in between
  assert.equal(alternateScaleAt({ ...p, sec: 0.03 }, 1, 0), 1.19);
  assert.ok(alternateScaleAt({ ...p, sec: 0.03 }, 1, 0.015) < 1.19 && alternateScaleAt({ ...p, sec: 0.03 }, 1, 0.015) > 1);
  assert.equal(alternateScaleAt({ ...p, sec: 0.03 }, 1, 0.03), 1);
  // pop: goes past the new size, then settles on it
  let under = false;
  for (let dt = 0; dt < 0.3; dt += 0.002) if (alternateScaleAt({ ...p, sec: 0.03, pop: 1 }, 1, dt) < 1 - 1e-3) under = true;
  assert.ok(under, 'overshoot below the small size when shrinking');
  assert.equal(alternateScaleAt({ ...p, sec: 0.03, pop: 1 }, 1, 1), 1);
  // restart per line vs carrying on: the 2nd line's first word is big again only with restart
  const on = { ...SIZE_ALT_DEFAULTS, on: true };
  const l1 = [0, 0.5, 1.0];
  const l2 = [2, 2.5];
  const song = [...l1, ...l2];
  assert.equal(sizeAltScale(on, l2, song, 2.1), 1.19);
  assert.equal(sizeAltScale({ ...on, restart: 'never' }, l2, song, 2.1), 1, '4th step of the video = normal');
  // v2: the effect never goes below the normal size, even with Pop overshooting on the way back down
  for (let t = 0; t < 3; t += 0.002) assert.ok(sizeAltScale({ ...on, pop: 100 }, song, null, t) >= 1, `t ${t}`);
  assert.equal(sizeAltFinalScale(on, l1, null), 1.19);
  assert.equal(sizeAltFinalScale(on, l2, null), 1);
  assert.equal(sizeAltScale({ ...on, on: false }, l1, null, 0.6), 1);
});

test('step times: every step (syllables too) or only new words; same instant counts once; never earlier than the step before', () => {
  const steps = [
    { t: 1, w: 0 },
    { t: 1.2, w: 1 },
    { t: 1.3, w: 1 },
    { t: 1.25, w: 2 },
    { t: 2, w: 3 },
    { t: 2, w: 4 },
  ];
  assert.deepEqual(sizeAltStepTimes(steps, 'step'), [1, 1.2, 1.3, 2]);
  assert.deepEqual(sizeAltStepTimes(steps, 'word'), [1, 1.2, 1.25, 2]);
  assert.deepEqual(sizeAltPhase([1, 2], 0.5), { k: -1, dt: 0 });
  assert.deepEqual(sizeAltPhase([1, 2], 2.5), { k: 1, dt: 0.5 });
});

test('v2 fit: normal words keep the regular lyric size (never shrunk); only the big steps are capped to fit', () => {
  const on = { ...SIZE_ALT_DEFAULTS, on: true };
  // fits: big = 119 %, normal = 100 %
  assert.equal(sizeAltFitted(on, 1, 100, 300), 1);
  assert.ok(Math.abs(sizeAltFitted(on, 1.19, 100, 300) - 1.19) < 1e-12);
  // too wide for 119 %: normal stays EXACTLY 1, the big step grows only up to the max width
  assert.equal(sizeAltFitted(on, 1, 300, 320), 1);
  assert.ok(Math.abs(300 * sizeAltFitted(on, 1.19, 300, 320) - 320) < 1e-9, 'big = the max width');
  assert.ok(Math.abs(sizeAltBigCap(on, 300, 320) - 320 / 300) < 1e-12);
  // already wider than the max: no growth at all, and never smaller than normal
  assert.equal(sizeAltFitted(on, 1.19, 400, 320), 1);
  assert.equal(sizeAltBigCap(on, 400, 320), 1);
  // height too
  assert.ok(sizeAltFitted(on, 1.19, 100, 1000, 500, 550) < 1.19 && sizeAltFitted(on, 1.19, 100, 1000, 500, 550) > 1);
  // the eased change between the two sizes maps straight across (smooth, monotone)
  let prev = 1;
  for (let r = 1; r <= 1.19; r += 0.01) {
    const f = sizeAltFitted(on, r, 300, 320);
    assert.ok(f >= prev - 1e-12 && f >= 1);
    prev = f;
  }
  assert.equal(sizeAltFitted({ ...on, on: false }, 1.19, 100, 300), 1);
  assert.equal(sizeAltMax(on), 1.19);
});

test('v2 settings: no small tier; v1 saves migrate keeping the big-to-normal ratio; Apply to has Both', () => {
  assert.ok(!SIZE_ALT_CTLS.some((c) => (c.field as string) === 'small'), 'the Small size control is gone');
  assert.ok(!('small' in SIZE_ALT_DEFAULTS));
  // v1 at the defaults (small 100, big 119) -> big 119
  assert.equal(sizeAltSettings({ on: true, small: 100, big: 119 }).big, 119);
  // v1 small 80 / big 120 (1.5x) -> big 150 % of the regular size
  const m = sizeAltSettings({ on: true, small: 80, big: 120 });
  assert.equal(m.big, 150);
  assert.ok(!('small' in m));
  // a v1 save where 'big' was not bigger -> the smallest real big size
  assert.equal(sizeAltSettings({ on: true, small: 100, big: 90 }).big, 101);
  // a v2 save's stray 'small' is ignored
  assert.equal(sizeAltSettings({ v: 2, on: true, small: 50, big: 130 }).big, 130);
  // the normal steps are exactly 1 with any saved setting
  const times = [1, 1.5, 2, 2.5];
  for (const raw of [{ small: 60, big: 90 }, { small: 140, big: 150 }, { small: 100, big: 119 }]) {
    const st = sizeAltSettings({ on: true, ...raw });
    // big first: steps 1 and 3 (t 1.7, 2.7) are the normal steps; steps 0 and 2 the big ones
    for (const t of [1.7, 2.7]) assert.equal(sizeAltScale(st, times, null, t), 1, `${JSON.stringify(raw)} at ${t}`);
    for (const t of [1.2, 2.2]) assert.ok(sizeAltScale(st, times, null, t) > 1, `${JSON.stringify(raw)} big at ${t}`);
  }
  // Apply to: Both
  const both = sizeAltSettings({ on: true, target: 'both' });
  assert.equal(both.target, 'both');
  assert.deepEqual([sizeAltOnLayer(both, false), sizeAltOnLayer(both, true)], [true, true]);
  assert.deepEqual(SIZE_ALT_CTLS[0].options?.map((o) => o[0]), ['normal', 'big', 'both']);
  // 'Small first' is now 'Normal first'
  assert.deepEqual(SIZE_ALT_CTLS.find((c) => c.field === 'start')?.options, [
    ['big', 'Big first'],
    ['small', 'Normal first'],
  ]);
});

test('settings: bad values clamp / fall back; controls write the field the renderer reads; reset keeps on', () => {
  const s = sizeAltSettings({ v: 2, on: true, target: 'sideways', big: 999, start: 'x', restart: 'never', every: 'word', sec: -1, pop: '40' });
  assert.deepEqual([s.target, s.big, s.start, s.restart, s.every, s.sec, s.pop], ['normal', 200, 'big', 'never', 'word', 0, 40]);
  // Apply to: normal words by default (old saves without it too), big words when picked; only that layer
  assert.equal(SIZE_ALT_DEFAULTS.target, 'normal');
  assert.equal(sizeAltSettings({ on: true }).target, 'normal');
  const sb = sizeAltWith(s, 'target', 'big');
  assert.equal(sb.target, 'big');
  assert.deepEqual([sizeAltOnLayer(s, false), sizeAltOnLayer(s, true), sizeAltOnLayer(sb, false), sizeAltOnLayer(sb, true)], [true, false, false, true]);
  assert.equal(sizeAltOnLayer(sizeAltSettings({ on: false, target: 'big' }), true), false);
  assert.notEqual(sizeAltKey(s), sizeAltKey(sb));
  assert.equal(sizeAltReset(sb).target, 'big', 'reset keeps Apply to');
  for (const c of SIZE_ALT_CTLS) assert.ok(c.field in SIZE_ALT_DEFAULTS, c.field);
  assert.deepEqual(SIZE_ALT_CTLS.filter((c) => !c.adv).map((c) => c.field), ['target', 'big']);
  assert.deepEqual(SIZE_ALT_CTLS[0].options, [
    ['normal', 'Normal words'],
    ['big', 'Big words'],
    ['both', 'Both'],
  ]);
  assert.deepEqual(SIZE_ALT_CTLS.filter((c) => c.adv).map((c) => c.field), ['start', 'restart', 'every', 'sec', 'pop']);
  assert.equal(sizeAltWith(s, 'big', 140).big, 140);
  const r = sizeAltReset(s);
  assert.equal(r.on, true);
  assert.equal(r.big, 119);
  // ourplaylist v2 saves it in ourplaylist2.sizeAlt, off by default; its preview switches it on
  const op = ourplaylist2Settings(presetDefaults('ourplaylist-v2'));
  assert.equal(op.sizeAlt.on, false);
  assert.equal((op2EffectPreview('sizeAlt', op).patch.sizeAlt as { on: boolean }).on, true);
  // Primo v2's picker has the row (between the other effects and Word explode)
  const ids = KINETIC_FLIP_FX.groups[0].rows.map((r) => r.id);
  assert.ok(ids.includes('sizeAlt') && ids.indexOf('sizeAlt') < ids.indexOf('wordExplode'));
  assert.equal(KINETIC_FLIP_FX.read(presetDefaults('kinetic-flip')).sizeAlt.on, false);
});

// ---- real frames ---------------------------------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
    napi.GlobalFonts?.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
    napi.GlobalFonts?.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

/** LRCLIB 3973556 ("SMOKE IT OFF!", Lumi Athena), as the app's official-lyrics path builds it. */
const REAL_LRC = `[00:06.31] When I'm throwin' up, watch it all fall down
[00:08.05] I can turn a smile into a frown
[00:09.68] Smoke it up! Roll it up, let's go!
[00:11.23] Life is way easier when I'm on a roll
[00:12.86] Talk to me, baby, I can't let go
[00:14.45] You done stole me, stole my soul`;
const DUR = 16;
const W = 180;
const H = 320;

async function realLyrics() {
  const { parseLrc } = await import('./songProviders');
  const { lrcEntriesToRawLines } = await import('./importPipeline');
  const { normalizeLyricLines } = await import('./lyrics');
  return normalizeLyricLines(lrcEntriesToRawLines(parseLrc(REAL_LRC), DUR) as never, DUR);
}

/** The style as the panel's own update functions leave it (Primo v2: the effect picker; ourplaylist v2: SizeAltControls -> set). */
function withPanel(styleId: 'kinetic-flip' | 'ourplaylist-v2', big?: number, target?: 'normal' | 'big'): LyricStyleConfig {
  let style = { ...presetDefaults(styleId), tiktokWm: { enabled: false }, lyricIntro: { enabled: false } } as LyricStyleConfig;
  if (styleId === 'kinetic-flip') {
    const row = KINETIC_FLIP_FX.groups[0].rows.find((r) => r.id === 'sizeAlt')!;
    style = { ...style, ...fxStylePatch(KINETIC_FLIP_FX, style, row.set(KINETIC_FLIP_FX.read(style), true) as never) };
    if (big !== undefined) {
      const c = [...(row.main ?? []), ...(row.more ?? [])].find((x) => x.key === 'sa_big')!;
      style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, c, big) };
    }
    if (target !== undefined) {
      const c = [...(row.main ?? []), ...(row.more ?? [])].find((x) => x.key === 'sa_target')!;
      style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, c, target) };
    }
  } else {
    const s0 = ourplaylist2Settings(style);
    // Ourplaylist2Panel: toggle -> set({ sizeAlt: { ...s.sizeAlt, on } }); gear -> sizeAltWith -> set({ sizeAlt })
    let sa = { ...s0.sizeAlt, on: true };
    if (big !== undefined) sa = sizeAltWith(sa, 'big', big);
    if (target !== undefined) sa = sizeAltWith(sa, 'target', target);
    style = { ...style, ourplaylist2: { ...s0, sizeAlt: sa } } as LyricStyleConfig;
  }
  return style;
}

const plain = (styleId: 'kinetic-flip' | 'ourplaylist-v2') => ({ ...presetDefaults(styleId), tiktokWm: { enabled: false }, lyricIntro: { enabled: false } }) as LyricStyleConfig;

for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  const name = styleId === 'kinetic-flip' ? 'Primo v2' : 'ourplaylist v2';
  test(`${name} (real LRC): off = unchanged; panel on -> text alternates 119 % / 100 % word by word; fits; deterministic`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const lyrics = await realLyrics();
    const { renderLyricFrame } = await import('./canvasRenderer');
    const frame = (style: LyricStyleConfig, at: number) => {
      const cv = napi.createCanvas(W, H);
      const ctx = cv.getContext('2d');
      renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: at, durationSec: DUR, title: '', artist: '', lyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
      return ctx.getImageData(0, 0, W, H).data;
    };
    // the text's ink box in the middle band (the bottom symbol / corner decorations are outside it)
    const inkBox = (px: Uint8ClampedArray) => {
      const y0 = Math.round(H * 0.36);
      const y1 = Math.round(H * 0.62);
      const bgAt = (y: number) => [px[(y * W + 1) * 4], px[(y * W + 1) * 4 + 1], px[(y * W + 1) * 4 + 2]];
      const bg = bgAt(Math.round(H * 0.5));
      let x0 = W;
      let x1 = -1;
      let top = H;
      let bot = -1;
      for (let y = y0; y < y1; y++)
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          if (Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) > 120) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            top = Math.min(top, y);
            bot = Math.max(bot, y);
          }
        }
      return { x0, x1, w: x1 - x0 + 1, h: bot - top + 1 };
    };
    // off: no sizeAlt saved = switched off
    const offStyle = plain(styleId);
    const offSaved = (styleId === 'kinetic-flip' ? { ...offStyle, sizeAlt: { on: false, big: 150 } } : { ...offStyle, ourplaylist2: { ...ourplaylist2Settings(offStyle), sizeAlt: { on: false, big: 150 } } }) as LyricStyleConfig;
    for (const at of [6.5, 7.3, 9.0]) assert.deepEqual(Buffer.from(frame(offSaved, at)), Buffer.from(frame(offStyle, at)), `off unchanged at ${at}`);

    // on, through the panel: the first line's first words, each a bit after it lands (settled)
    const on = withPanel(styleId);
    const firstLine = lyrics[0];
    const starts = firstLine.words.slice(0, 4).map((w) => w.start);
    const ratios: number[] = [];
    for (const s of starts) {
      const at = s + 0.08;
      const a = inkBox(frame(on, at));
      const b = inkBox(frame(offStyle, at));
      assert.ok(a.w > 0 && b.w > 0, `text visible at ${at}`);
      ratios.push(a.w / b.w);
    }
    // word 0 big, word 1 normal, word 2 big: the big size is 119 % of the normal one
    const pair = (r: number[]) => [r[0] / r[1], r[2] / r[1]];
    // Primo v2 holds each big step in the frame by the words shown at that step, so the first words grow
    // the full 119 %; ourplaylist v2 lays out its whole line at once, so a line that already fills the
    // width can only grow as far as the frame allows (normal stays the regular size either way)
    const lo = styleId === 'kinetic-flip' ? 1.12 : 1.02;
    for (const q of pair(ratios)) assert.ok(q > lo && q < 1.26, `big / normal (${ratios.map((x) => x.toFixed(3))})`);
    for (const r of ratios) assert.ok(r <= 1.26, 'never bigger than 119 %');
    // v2: the normal word is the style's own regular size exactly (never shrunk to make room)
    assert.ok(Math.abs(ratios[1] - 1) < 0.03, `normal words = regular size (${ratios.map((x) => x.toFixed(3))})`);
    for (const r of ratios) assert.ok(r >= 0.97, 'never smaller than the regular size');

    // the gear's Big size reaches the renderer: 150 % -> big / small ~1.5
    const on150 = withPanel(styleId, 150);
    const r150 = starts.slice(0, 3).map((s) => {
      const at = s + 0.08;
      return inkBox(frame(on150, at)).w / inkBox(frame(offStyle, at)).w;
    });
    // (the first big word grows the full 150 %; a later, wider step is held inside the frame, still well past 119 %)
    assert.ok(r150[0] > (styleId === 'kinetic-flip' ? 1.4 : 1.02) && r150[0] < 1.6 && Math.abs(r150[1] - 1) < 0.03, `Big size 150 % (${r150.map((x) => x.toFixed(3))})`);
    if (styleId === 'kinetic-flip') assert.ok(r150[2] > 1.25 && r150[2] < 1.6, `Big size 150 %, 3rd word (${r150.map((x) => x.toFixed(3))})`);

    // every frame of the video fits the width at Big size 150 % (a big step on a long line is held in the frame)
    for (let at = 6.3; at < DUR; at += 0.25) {
      const b = inkBox(frame(on150, at));
      if (b.w <= 0) continue;
      assert.ok(b.x0 >= 2 && b.x1 <= W - 3, `fits at ${at.toFixed(2)}: ${b.x0}..${b.x1}`);
    }

    // preview = export: the same frame twice, and after other frames, is identical
    const f1 = frame(on, 7.2);
    frame(on, 12.1);
    assert.deepEqual(Buffer.from(frame(on, 7.2)), Buffer.from(f1));
  });
}

// ---- Apply to (2026-12-29): only the normal words or only the big words; the other layer untouched ---------

for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  const name = styleId === 'kinetic-flip' ? 'Primo v2' : 'ourplaylist v2';
  test(`${name} (real LRC): Apply to Normal words / Big words -> only that layer changes, the other is pixel-identical to off`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const lyrics = await realLyrics();
    const { renderLyricFrame } = await import('./canvasRenderer');
    const frame = (style: LyricStyleConfig, at: number) => {
      const applied = new Set<string>();
      setSizeAltProbe((layer, yes) => {
        if (yes) applied.add(layer);
      });
      const cv = napi.createCanvas(W, H);
      const ctx = cv.getContext('2d');
      renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: at, durationSec: DUR, title: '', artist: '', lyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
      setSizeAltProbe(null);
      return { px: Buffer.from(ctx.getImageData(0, 0, W, H).data), applied };
    };
    const off = plain(styleId);
    const nrm = withPanel(styleId, undefined, 'normal');
    const big = withPanel(styleId, undefined, 'big');
    let byNormal = 0;
    let byBig = 0;
    for (let at = 6.2; at < DUR; at += 0.1) {
      const o = frame(off, at).px;
      const n = frame(nrm, at);
      const b = frame(big, at);
      const dn = !n.px.equals(o);
      const db = !b.px.equals(o);
      // one layer on screen at a time: a frame never changes for both choices
      assert.ok(!(dn && db), `both changed at ${at.toFixed(2)}`);
      // a changed frame is one where the renderer sized the chosen layer (and only it)
      if (dn) {
        byNormal++;
        assert.ok(n.applied.has('normal') && !n.applied.has('big'), `normal at ${at.toFixed(2)}`);
      }
      if (db) {
        byBig++;
        assert.ok(b.applied.has('big') && !b.applied.has('normal'), `big at ${at.toFixed(2)}`);
      }
    }
    assert.ok(byNormal > 10 && byBig > 10, `both layers alternate when picked (${byNormal} / ${byBig})`);
  });
}
