/**
 * Word explode + Vertical bars + 'Hide symbols while these effects are on' (2026-12-28; Primo v2 and
 * ourplaylist v2). Pure logic (settings / migration, frequency, normal-word filter, Primo v2 verse
 * rows, shards, bars motion) and, with @napi-rs/canvas (CANVAS_MOD), real frames: off = unchanged,
 * the same frame twice = identical, symbols hidden while on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  VBARS_DEFAULTS,
  WORD_EXPLODE_DEFAULTS,
  WORD_FX_VERSION,
  barsProgress,
  explodeHitsAt,
  explodeLinePicked,
  explodeSpan,
  explodeWordsFor,
  isNormalWord,
  shardPose,
  vbarsAt,
  voronoiShards,
  wordFxHidesSymbols,
  wordFxPreview,
  wordFxSettings,
  wordFxToggle,
  type BarsLine,
} from './wordFx';
import { primoV2BarsLines, primoV2VerseSegments } from './primoV2WordFx';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { KINETIC_FLIP_FX, EDITORIAL_FX } from './styleFx/legacy';
import { fxPreviewStylePatch } from './styleFx/types';
import { op2EffectPreview } from './op2Preview';

const w = (text: string, start: number, end: number) => ({ text, start, end });
const ln = (id: string, text: string, start: number, per: number, tail = 0.3): LyricLine => {
  const ws = text.split(' ').map((x, i) => w(x, +(start + i * per).toFixed(3), +(start + (i + 1) * per).toFixed(3)));
  return { id, text, start, end: +(start + ws.length * per + tail).toFixed(3), words: ws } as unknown as LyricLine;
};
const SONG: LyricLine[] = [ln('a', 'late night drive with you', 0.2, 0.22), ln('b', 'stay', 1.75, 0.5), ln('c', 'under neon skies we fall', 2.6, 0.2), ln('d', 'glow', 3.95, 0.45), ln('e', 'hold me in the light', 4.7, 0.2)];

// ---- settings --------------------------------------------------------------------------------------

test('settings: off by default, hide symbols on by default, clamped, migrated (no v / old v / junk)', () => {
  const d = wordFxSettings(undefined);
  assert.equal(d.v, WORD_FX_VERSION);
  assert.equal(d.explode.on, false);
  assert.equal(d.bars.on, false);
  assert.equal(d.hideSymbols, true);
  assert.equal(d.explode.freq, 'other');
  assert.equal(wordFxHidesSymbols(d), false, 'nothing hidden while both effects are off');
  const r = wordFxSettings({ explode: { on: true, everyN: 40, shards: 2, freq: 'bogus', color: 'red' }, bars: { count: 999, from: 'top' }, hideSymbols: 'yes' });
  assert.equal(r.explode.everyN, 6);
  assert.equal(r.explode.shards, 12);
  assert.equal(r.explode.freq, WORD_EXPLODE_DEFAULTS.freq);
  assert.equal(r.explode.color, WORD_EXPLODE_DEFAULTS.color);
  assert.equal(r.bars.count, 28);
  assert.equal(r.bars.from, 'top');
  assert.equal(r.hideSymbols, true);
  assert.equal(wordFxHidesSymbols(r), true);
  assert.equal(wordFxHidesSymbols({ ...r, hideSymbols: false }), false);
  // an old / future save keeps what it can read and is stamped with this version
  assert.equal(wordFxSettings({ v: 0, bars: { on: true } }).bars.on, true);
  assert.equal(wordFxSettings({ v: 99, explode: { words: 'one' } }).v, WORD_FX_VERSION);
  assert.deepEqual(wordFxSettings(wordFxSettings({ explode: { on: true } })), wordFxSettings({ explode: { on: true } }), 'idempotent');
});

test('settings per style: Primo v2 in style.wordFx, ourplaylist v2 in ourplaylist2.wordFx (older op2 saves read as off)', () => {
  const kf = presetDefaults('kinetic-flip');
  assert.equal(wordFxSettings(kf.wordFx).explode.on, false);
  const op = ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 21 } } as unknown as LyricStyleConfig);
  assert.equal(op.wordFx.explode.on, false);
  assert.equal(op.wordFx.bars.on, false);
  const op2 = ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 21, wordFx: { bars: { on: true, count: 7 } } } } as unknown as LyricStyleConfig);
  assert.equal(op2.wordFx.bars.on, true);
  assert.equal(op2.wordFx.bars.count, 7);
});

test('effect rows: Primo v2 picker has Word explode + Vertical bars (not Primo v1); ourplaylist v2 previews switch one on', () => {
  const ids = KINETIC_FLIP_FX.groups[0].rows.map((r) => r.id);
  assert.ok(ids.includes('wordExplode') && ids.includes('vbars'));
  assert.ok(!EDITORIAL_FX.groups[0].rows.some((r) => r.id === 'wordExplode'));
  const style = presetDefaults('kinetic-flip');
  const s = KINETIC_FLIP_FX.read(style);
  const row = KINETIC_FLIP_FX.groups[0].rows.find((r) => r.id === 'wordExplode')!;
  assert.equal(row.on(s), false);
  const on = row.set(s, true) as { wordFx: ReturnType<typeof wordFxSettings> };
  assert.equal(on.wordFx.explode.on, true);
  assert.equal(on.wordFx.bars.on, false);
  const pv = fxPreviewStylePatch(KINETIC_FLIP_FX, KINETIC_FLIP_FX.groups[0], row, style) as { wordFx: ReturnType<typeof wordFxSettings> };
  assert.equal(pv.wordFx.explode.on, true);
  assert.equal(pv.wordFx.explode.freq, 'every');
  const opS = ourplaylist2Settings(presetDefaults('ourplaylist-v2'));
  assert.equal(op2EffectPreview('vbars', opS).patch.wordFx!.bars.on, true);
  assert.equal(op2EffectPreview('explode', opS).patch.wordFx!.explode.on, true);
  assert.equal(wordFxToggle(wordFxPreview(opS.wordFx, 'explode'), 'explode', false).explode.on, false);
});

// ---- which lines / words -----------------------------------------------------------------------------

test('frequency: every line, every other line, once every N lines (1-6, exactly one per block, seeded)', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS };
  for (let k = 0; k < 24; k++) assert.equal(explodeLinePicked(k, { ...ex, freq: 'every' }), true);
  for (let k = 0; k < 24; k++) assert.equal(explodeLinePicked(k, { ...ex, freq: 'other' }), k % 2 === 0);
  for (let n = 1; n <= 6; n++)
    for (const seed of [1, 7, 4242]) {
      for (let b = 0; b < 8; b++) {
        let c = 0;
        for (let k = b * n; k < (b + 1) * n; k++) c += explodeLinePicked(k, { ...ex, freq: 'everyN', everyN: n, seed }) ? 1 : 0;
        assert.equal(c, 1, `N=${n} block ${b}`);
      }
    }
  const pat = (seed: number) => Array.from({ length: 30 }, (_, k) => (explodeLinePicked(k, { ...ex, freq: 'everyN', everyN: 4, seed }) ? 1 : 0)).join('');
  assert.equal(pat(9), pat(9), 'deterministic');
  assert.ok(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(pat)).size > 1, 'the seed changes which line of a block');
});

test('normal words only: symbols, marks and dashes never explode; one / all', () => {
  for (const x of ['~', '♪', '-', '...', '★', '—', '', '  ']) assert.equal(isNormalWord(x), false, x);
  for (const x of ["I'll", 'a', 'you,', 'Été', '2', 'S-'] ) assert.equal(isNormalWord(x), true, x);
  const ex = { ...WORD_EXPLODE_DEFAULTS, freq: 'every' as const };
  assert.deepEqual(explodeWordsFor(['hey', '~', 'you', '♪'], 0, { ...ex, words: 'all' }), [0, 2]);
  for (let k = 0; k < 20; k++) {
    const one = explodeWordsFor(['hey', '~', 'you', '♪'], k, { ...ex, words: 'one' });
    assert.equal(one.length, 1);
    assert.ok([0, 2].includes(one[0]));
  }
  assert.deepEqual(explodeWordsFor(['~', '♪'], 0, ex), []);
  assert.deepEqual(explodeWordsFor(['hey'], 1, { ...ex, freq: 'other' }), [], 'not a picked line');
});

test('Primo v2: only verse rows explode (big-word lines never), each from the moment it leaves', () => {
  const segs = primoV2VerseSegments(SONG);
  assert.deepEqual(segs.map((s) => s.lineIndex), [0, 2, 4]);
  assert.deepEqual(segs.map((s) => s.end), [SONG[0].end, SONG[2].end, SONG[4].end]);
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true, freq: 'every' as const };
  assert.equal(explodeHitsAt(segs, SONG[0].end - 0.01, ex).length, 0, 'nothing before the row leaves');
  const hits = explodeHitsAt(segs, SONG[0].end + 0.2, ex);
  assert.deepEqual(hits.map((h) => h.word), [0, 1, 2, 3, 4]);
  assert.ok(hits.every((h) => Math.abs(h.age - 0.2) < 1e-9));
  assert.equal(explodeHitsAt(segs, SONG[0].end + explodeSpan(ex) + 0.01, ex).filter((h) => h.line === 0).length, 0, 'gone after its span');
  assert.equal(explodeHitsAt(segs, SONG[0].end + 0.2, { ...ex, on: false }).length, 0, 'off');
  // default 'every other line': rows 0 and 2 of the verse rows (lines 0 and 4), not row 1
  const d = { ...WORD_EXPLODE_DEFAULTS, on: true };
  assert.ok(explodeHitsAt(segs, SONG[0].end + 0.1, d).length > 0);
  assert.equal(explodeHitsAt(segs, SONG[2].end + 0.1, d).length, 0);
  assert.ok(explodeHitsAt(segs, SONG[4].end + 0.1, d).length > 0);
  // a line too long for one row is cut: its first half is a verse row, the rest big words
  const long = [ln('x', 'when the night falls down on me and i cannot find a single reason to stay here', 0.5, 0.18)];
  const cut = primoV2VerseSegments(long);
  if (cut.length) assert.ok(cut[0].words.length < 17 && cut[0].end < long[0].end);
});

// ---- shards / motion ---------------------------------------------------------------------------------

test('shards: Voronoi cells tile the word box (area sums to the box), deterministic', () => {
  const a = voronoiShards(200, 60, 40, 5, [100, 30]);
  const area = a.reduce((s, c) => s + c.area, 0);
  assert.ok(Math.abs(area - 200 * 60) < 1, `area ${area}`);
  assert.ok(a.length >= 30 && a.length <= 40, `${a.length} cells`);
  assert.deepEqual(voronoiShards(200, 60, 40, 5, [100, 30]), a);
  assert.notDeepEqual(voronoiShards(200, 60, 40, 6, [100, 30]), a);
});

test('shard motion: starts in place, flies out and fades by its lifetime; same inputs = same pose (preview = export)', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true };
  const sh = { cx: 150, cy: 20, area: 60 };
  const p0 = shardPose(sh, 3, 0, [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40);
  assert.equal(p0.dx, 0);
  assert.equal(p0.dy, 0);
  assert.equal(p0.alpha, 1);
  const p1 = shardPose(sh, 3, 0.4, [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40);
  assert.ok(Math.hypot(p1.dx, p1.dy) > 20);
  assert.ok(p1.dx > 0, 'away from the impact');
  assert.deepEqual(shardPose(sh, 3, 0.4, [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40), p1);
  assert.equal(shardPose(sh, 3, explodeSpan(ex), [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40).alpha, 0);
  // smooth in time: no jumps between 1 ms steps
  let prev = shardPose(sh, 3, 0, [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40);
  for (let t = 0.001; t < 1.2; t += 0.001) {
    const p = shardPose(sh, 3, t, [100, 30], { w: 200, h: 60 }, ex, 11, 640, 40);
    assert.ok(Math.hypot(p.dx - prev.dx, p.dy - prev.dy) < 3, `jump at ${t}`);
    prev = p;
  }
});

test('vertical bars: nothing before the first line, grow in from the edges, keep shrinking, speed up on each word, smooth', () => {
  const lines = primoV2BarsLines(SONG);
  const bs = { ...VBARS_DEFAULTS, on: true };
  assert.ok(vbarsAt(lines, 0.1, bs).every((b) => b.top === 0 && b.bottom === 0));
  assert.ok(vbarsAt(lines, 0.1, { ...bs, on: false }).every((b) => b.top === 0));
  const mean = (t: number) => {
    const s = vbarsAt(lines, t, bs);
    return s.reduce((a, b) => a + b.top + b.bottom, 0) / s.length / 2;
  };
  assert.ok(mean(0.2 + bs.growSec) > 0.25, 'grown in');
  assert.ok(mean(1.6) < mean(0.6), 'shrinking through the line');
  // continuous everywhere: over 0.05 ms nothing moves more than 0.0003 of the frame height (the fastest
  // eased grow-in moves ~0.004 per ms, so a jump - an ease restarting on a word - would show here)
  let maxStep = 0;
  for (let t = 0.0005; t < 6; t += 0.0005) {
    const a = vbarsAt(lines, t, bs);
    const c = vbarsAt(lines, t + 0.00005, bs);
    for (let b = 0; b < a.length; b++) maxStep = Math.max(maxStep, Math.abs(c[b].top - a[b].top), Math.abs(c[b].bottom - a[b].bottom));
  }
  assert.ok(maxStep < 0.0003, `max step ${maxStep}`);
  // the shrink speeds up right after a typed word
  const L: BarsLine = { start: 0, end: 3, wordStarts: [0, 1] };
  const speed = (t: number) => (barsProgress(L, t + 0.005, bs) - barsProgress(L, t - 0.005, bs)) / 0.01;
  assert.ok(speed(1.12) > speed(0.95) * 1.8, `${speed(1.12)} vs ${speed(0.95)}`);
  assert.ok(Math.abs(speed(1.0005) - speed(0.9995)) < 0.05, 'the speed-up eases in (no jump)');
  // top only / bottom only
  assert.ok(vbarsAt(lines, 0.8, { ...bs, from: 'top' }).every((b) => b.bottom === 0 && b.top > 0));
  assert.ok(vbarsAt(lines, 0.8, { ...bs, from: 'bottom' }).every((b) => b.top === 0 && b.bottom > 0));
});

// ---- real frames (needs @napi-rs/canvas) ---------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
    napi.GlobalFonts?.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const W = 360;
const H = 640;

async function frame(napi: Napi, style: LyricStyleConfig, t: number): Promise<Uint8ClampedArray> {
  const { renderLyricFrame } = await import('./canvasRenderer');
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: 6.5, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
  return ctx.getImageData(0, 0, W, H).data;
}

const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray, y0 = 0, y1 = H) => {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) n++;
  }
  return n;
};

const TIMES = [0.9, 1.95, 2.3, 3.2, 4.0, 4.25, 5.4];

for (const anim of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  const withFx = (fx: unknown, extra: Record<string, unknown> = {}): LyricStyleConfig => {
    const base = { ...presetDefaults(anim), tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, ...extra } as LyricStyleConfig & { ourplaylist2?: Record<string, unknown> };
    if (anim === 'kinetic-flip') return { ...base, wordFx: fx } as LyricStyleConfig;
    return { ...base, ourplaylist2: { ...(base.ourplaylist2 ?? {}), v: 21, wordFx: fx, ...(extra.op2 as object) } } as unknown as LyricStyleConfig;
  };

  test(`${anim}: off = unchanged (no wordFx saved vs both off), the same frame twice = identical, on = drawn`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const none = withFx(undefined);
    const off = withFx({ explode: { on: false }, bars: { on: false }, hideSymbols: true });
    for (const tt of TIMES) assert.equal(diff(await frame(napi, none, tt), await frame(napi, off, tt)), 0, `t=${tt}`);
    const ex = withFx({ explode: { on: true, freq: 'every' }, bars: { on: true } });
    for (const tt of [1.95, 2.3, 4.25]) {
      const a = await frame(napi, ex, tt);
      assert.equal(diff(a, await frame(napi, ex, tt)), 0, `deterministic t=${tt}`);
      assert.ok(diff(a, await frame(napi, off, tt)) > 300, `drawn t=${tt}`);
    }
  });

  test(`${anim}: symbols hidden while an effect is on ('Hide symbols' default on), back when it is off`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const symOn = anim === 'kinetic-flip' ? { bottomSymbol: 'star' } : { op2: { symbol: true } };
    const symOff = anim === 'kinetic-flip' ? { bottomSymbol: 'none' } : { op2: { symbol: false, decoOn: false } };
    const fxOn = { bars: { on: true, length: 10 } };
    const band = [Math.round(H * 0.8), H] as const;
    const tt = 0.9;
    // bars on + hide: the symbol band equals a frame with no symbol at all
    const a = await frame(napi, withFx(fxOn, symOn), tt);
    const b = await frame(napi, withFx(fxOn, symOff), tt);
    assert.equal(diff(a, b, band[0], band[1]), 0, 'hidden');
    // hide switched off: the symbol draws again
    const c = await frame(napi, withFx({ ...fxOn, hideSymbols: false }, symOn), tt);
    const d2 = await frame(napi, withFx({ ...fxOn, hideSymbols: false }, symOff), tt);
    assert.ok(diff(c, d2, band[0], band[1]) > 20, 'shown with Hide symbols off');
    // both effects off: the symbol is back (hide symbols still on)
    const e = await frame(napi, withFx({ hideSymbols: true }, symOn), tt);
    const f = await frame(napi, withFx({ hideSymbols: true }, symOff), tt);
    assert.ok(diff(e, f, band[0], band[1]) > 20, 'shown with the effects off');
  });
}
