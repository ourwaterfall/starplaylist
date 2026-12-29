/**
 * Word explode (letters / word ring) + Closing bars + 'Hide symbols while these effects are on'
 * (2026-12-28, settings v2; Primo v2 and ourplaylist v2). Pure logic (settings / v1 migration,
 * frequency, normal-word filter, Primo v2 verse rows, letter + ring motion, bars motion) and, with
 * @napi-rs/canvas (CANVAS_MOD), real frames: off = unchanged, the same frame twice = identical, the
 * colour swap inside the bars is exact, symbols hidden while on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  BARS_DEFAULTS,
  WORD_EXPLODE_DEFAULTS,
  WORD_FX_VERSION,
  barsGapAt,
  explodeHitsAt,
  explodeLinePicked,
  explodeSpan,
  explodeWordsFor,
  isNormalWord,
  letterPose,
  ringPose,
  wordFxHidesSymbols,
  wordFxPreview,
  wordFxSettings,
  wordFxToggle,
  type BarsBox,
  type BarsLine,
} from './wordFx';
import { primoV2BarsLines, primoV2VerseSegments } from './primoV2WordFx';
import { swapColorsIn } from './wordFxRender';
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

test('settings v2: off by default, hide symbols on by default, clamped, junk ignored, idempotent', () => {
  const d = wordFxSettings(undefined);
  assert.equal(d.v, WORD_FX_VERSION);
  assert.equal(WORD_FX_VERSION, 2);
  assert.equal(d.explode.on, false);
  assert.equal(d.bars.on, false);
  assert.equal(d.hideSymbols, true);
  assert.equal(d.explode.freq, 'other');
  assert.equal(d.explode.pattern, 'letters');
  assert.equal(d.bars.dir, 'horizontal');
  assert.equal(d.bars.invert, true);
  assert.equal(wordFxHidesSymbols(d), false, 'nothing hidden while both effects are off');
  const r = wordFxSettings({ v: 2, explode: { on: true, everyN: 40, distance: 1, freq: 'bogus', color: 'red', pattern: 'ring' }, bars: { dir: 'vertical', space: 999, invert: false }, hideSymbols: 'yes' });
  assert.equal(r.explode.everyN, 6);
  assert.equal(r.explode.distance, 10);
  assert.equal(r.explode.freq, WORD_EXPLODE_DEFAULTS.freq);
  assert.equal(r.explode.color, WORD_EXPLODE_DEFAULTS.color);
  assert.equal(r.explode.pattern, 'ring');
  assert.equal(r.bars.dir, 'vertical');
  assert.equal(r.bars.invert, false);
  assert.equal(r.bars.space, 45);
  assert.equal(r.hideSymbols, true);
  assert.equal(wordFxHidesSymbols(r), true);
  assert.equal(wordFxHidesSymbols({ ...r, hideSymbols: false }), false);
  assert.equal(wordFxSettings({ v: 99, explode: { words: 'one' } }).v, WORD_FX_VERSION, 'a newer save is read as this version');
  assert.deepEqual(wordFxSettings(wordFxSettings({ v: 2, explode: { on: true, pattern: 'ring' } })), wordFxSettings({ v: 2, explode: { on: true, pattern: 'ring' } }), 'idempotent');
});

test('migration v1 -> v2: shards become letters, the many vertical bars become one top + one bottom bar', () => {
  const v1 = {
    v: 1,
    explode: { on: true, freq: 'everyN', everyN: 4, words: 'one', strength: 150, shards: 80, spread: 200, spin: 40, gravity: 0, duration: 2.2, glow: 90, blur: 10, sparks: 0, colors: 'custom', color: '#ff0000', seed: 123 },
    bars: { on: true, count: 20, width: 30, length: 45, minLength: 3, from: 'top', colors: 'custom', color: '#00ff00', opacity: 40, shrink: 150, kick: 180, vary: 10, glow: 80, growSec: 0.5, seed: 9 },
    hideSymbols: false,
  };
  const m = wordFxSettings(v1);
  assert.equal(m.v, 2);
  assert.deepEqual(m.explode, { on: true, freq: 'everyN', everyN: 4, words: 'one', pattern: 'letters', distance: 150, spin: 40, duration: WORD_EXPLODE_DEFAULTS.duration, colors: 'custom', color: '#ff0000', seed: 123 });
  assert.deepEqual(m.bars, { on: true, dir: 'horizontal', invert: true, space: BARS_DEFAULTS.space, speed: 150, kick: 180, colors: 'custom', color: '#00ff00', opacity: 100 });
  assert.equal(m.hideSymbols, false);
  // no v at all = a v1 save
  assert.equal(wordFxSettings({ bars: { on: true, count: 7 } }).bars.on, true);
  assert.equal((wordFxSettings({ bars: { on: true, count: 7 } }).bars as unknown as Record<string, unknown>).count, undefined, 'multi-bar keys dropped');
});

test('settings per style: Primo v2 in style.wordFx, ourplaylist v2 in ourplaylist2.wordFx (older op2 saves read as off)', () => {
  const kf = presetDefaults('kinetic-flip');
  assert.equal(wordFxSettings(kf.wordFx).explode.on, false);
  const op = ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 21 } } as unknown as LyricStyleConfig);
  assert.equal(op.wordFx.explode.on, false);
  assert.equal(op.wordFx.bars.on, false);
  const op2 = ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 21, wordFx: { v: 2, bars: { on: true, dir: 'vertical' } } } } as unknown as LyricStyleConfig);
  assert.equal(op2.wordFx.bars.on, true);
  assert.equal(op2.wordFx.bars.dir, 'vertical');
});

test('effect rows: Primo v2 picker has Word explode + Closing bars (not Primo v1); ourplaylist v2 previews switch one on', () => {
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

// ---- letters / ring / bars motion -----------------------------------------------------------------

test('letters: each starts at its place, flies smoothly to its own random spot on screen, fades by its lifetime', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true };
  const p0 = letterPose(2, 180, 320, 0, W, H, ex, 77);
  assert.equal(p0.x, 180);
  assert.equal(p0.y, 320);
  assert.equal(p0.alpha, 1);
  assert.equal(p0.rot, 0);
  const spots = Array.from({ length: 12 }, (_, i) => letterPose(i, 180, 320, ex.duration * 0.98, W, H, ex, 77));
  for (const p of spots) {
    assert.ok(p.x > W * 0.04 && p.x < W * 0.96 && p.y > H * 0.04 && p.y < H * 0.96, 'on screen');
    assert.ok(Math.hypot(p.x - 180, p.y - 320) > Math.min(W, H) * 0.15, 'really leaves its place');
  }
  assert.ok(new Set(spots.map((p) => `${Math.round(p.x / 20)},${Math.round(p.y / 20)}`)).size >= 9, 'different spots per letter');
  assert.deepEqual(letterPose(3, 100, 300, 0.4, W, H, ex, 77), letterPose(3, 100, 300, 0.4, W, H, ex, 77), 'deterministic');
  assert.notDeepEqual(letterPose(3, 100, 300, 0.4, W, H, ex, 78), letterPose(3, 100, 300, 0.4, W, H, ex, 77), 'the seed moves the spots');
  assert.equal(letterPose(3, 100, 300, explodeSpan(ex), W, H, ex, 77).alpha, 0);
  // smooth: no jumps between 1 ms steps, ease-out (fast first, slow at the end)
  let prev = letterPose(5, 180, 320, 0, W, H, ex, 5);
  let maxStep = 0;
  for (let t = 0.001; t < explodeSpan(ex); t += 0.001) {
    const p = letterPose(5, 180, 320, t, W, H, ex, 5);
    maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.y - prev.y));
    prev = p;
  }
  assert.ok(maxStep < 2.5, `max step ${maxStep}`);
  const at = (t: number) => letterPose(5, 180, 320, t, W, H, ex, 5);
  const d = (a: number, b: number) => Math.hypot(at(b).x - at(a).x, at(b).y - at(a).y);
  assert.ok(d(0.1, 0.2) > d(0.6, 0.7) * 2, 'ease-out');
  // Distance 50 % = half way
  const full = letterPose(1, 180, 320, 5, W, H, { ...ex, duration: 0.9 }, 9);
  const half = letterPose(1, 180, 320, 5, W, H, { ...ex, distance: 50 }, 9);
  assert.ok(Math.abs(half.x - (180 + (full.x - 180) / 2)) < 1e-6);
});

test('word ring: radius and timing measured from the reference (0.18 u -> 0.23 u after 1 frame -> ~0.54 u at 0.27 s), fades out', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, pattern: 'ring' as const, duration: 0.85 };
  const u = 360;
  assert.ok(Math.abs(ringPose(0, u, ex).r / u - 0.18) < 0.005);
  assert.ok(Math.abs(ringPose(1 / 30, u, ex).r / u - 0.23) < 0.02, `${ringPose(1 / 30, u, ex).r / u}`);
  assert.ok(Math.abs(ringPose(0.27, u, ex).r / u - 0.54) < 0.04, `${ringPose(0.27, u, ex).r / u}`);
  assert.equal(ringPose(0.1, u, ex).alpha, 1);
  assert.ok(ringPose(0.35, u, ex).alpha < 0.6);
  assert.equal(ringPose(0.52, u, ex).alpha, 0);
});

const box = (x0: number, y0: number, x1: number, y1: number): BarsBox => ({ x0, y0, x1, y1 });

test('closing bars: one top + one bottom bar from the edges, close k/N per word onto the text, ease per word (kick), smooth', () => {
  const bs = { ...BARS_DEFAULTS, on: true };
  const L: BarsLine = { start: 1, end: 2.4, wordStarts: [1, 1.2, 1.4, 1.6] };
  const bx = [box(100, 300, 160, 320), box(90, 300, 200, 320), box(80, 300, 230, 320), box(70, 300, 260, 320)];
  assert.equal(barsGapAt(L, undefined, bx, 0.9, bs, W, H), null, 'nothing before the screen');
  const g0 = barsGapAt(L, undefined, bx, 1, bs, W, H)!;
  assert.deepEqual(g0, { a: 0, b: H }, 'starts at the edges');
  // after each word settles: k/N of the way to the text (pad = space * u + 8 % of the text height)
  const pad = (bs.space / 100) * W + 0.08 * 20;
  const ha = 300 - pad;
  const hb = 320 + pad;
  for (let k = 0; k < 3; k++) {
    const g = barsGapAt(L, undefined, bx, L.wordStarts[k + 1] - 1e-6, bs, W, H)!;
    assert.ok(Math.abs(g.a - (ha * (k + 1)) / 4) < 0.5, `word ${k}: ${g.a}`);
    assert.ok(Math.abs(g.b - (H - ((H - hb) * (k + 1)) / 4)) < 0.5);
  }
  const end = barsGapAt(L, undefined, bx, 2.39, bs, W, H)!;
  assert.ok(Math.abs(end.a - ha) < 1 && Math.abs(end.b - hb) < 1, 'hugging the text at the end');
  // the kick: a word moves the bars fastest right after it is typed (ease-out), ~27 % in the first 1/12
  const pos = (t: number) => barsGapAt(L, undefined, bx, t, bs, W, H)!.a;
  const v = (t: number) => (pos(t + 0.002) - pos(t)) / 0.002;
  assert.ok(v(1.201) > v(1.35) * 4, `${v(1.201)} vs ${v(1.35)}`);
  const f = (pos(1.2 + 0.2 / 12) - pos(1.2)) / (pos(1.3999) - pos(1.2));
  assert.ok(f > 0.2 && f < 0.32, `first 1/12: ${f}`);
  // continuous within the screen (only the screen change cuts, like the refs)
  let maxStep = 0;
  for (let t = 1; t < 2.4; t += 0.0005) maxStep = Math.max(maxStep, Math.abs(pos(t + 0.0005) - pos(t)));
  assert.ok(maxStep < 1.5, `max step ${maxStep}`);
  // left / right: each word's own edges at once
  const vr = barsGapAt(L, undefined, bx, 1.399, { ...bs, dir: 'vertical' }, W, H)!;
  assert.ok(Math.abs(vr.a - (90 - (bs.space / 100) * W - 0.08 * 110)) < 1);
  // a long gap: the bars slide back out; the next screen starts at the edges again
  const out = barsGapAt(L, undefined, bx, 4, bs, W, H)!;
  assert.ok(out.a < 0.5 && out.b > H - 0.5);
  // faster words move faster (each move lasts until the next word)
  const L2: BarsLine = { ...L, wordStarts: [1, 1.1, 1.2, 1.3] };
  const p2 = (t: number) => barsGapAt(L2, undefined, bx, t, bs, W, H)!.a;
  assert.ok(p2(1.05) > pos(1.05), 'quicker words close quicker');
});

test('Primo v2 bars screens: verse rows and big-word screens in order (a cut line gives both halves)', () => {
  const segs = primoV2BarsLines(SONG);
  assert.deepEqual(segs.map((s) => s.big), [false, true, false, true, false]);
  assert.deepEqual(segs.map((s) => s.start), SONG.map((l) => l.start));
  const long = [ln('x', 'when the night falls down on me and i cannot find a single reason to stay here', 0.5, 0.18)];
  const cut = primoV2BarsLines(long);
  if (cut.length === 2) {
    assert.equal(cut[0].big, false);
    assert.equal(cut[1].big, true);
    assert.ok(cut[1].start >= cut[0].start);
  }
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
    const off = withFx({ v: 2, explode: { on: false }, bars: { on: false }, hideSymbols: true });
    for (const tt of TIMES) assert.equal(diff(await frame(napi, none, tt), await frame(napi, off, tt)), 0, `t=${tt}`);
    const ex = withFx({ v: 2, explode: { on: true, freq: 'every' }, bars: { on: true } });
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
    const fxOn = { v: 2, bars: { on: true } };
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
    const e = await frame(napi, withFx({ v: 2, hideSymbols: true }, symOn), tt);
    const f = await frame(napi, withFx({ v: 2, hideSymbols: true }, symOff), tt);
    assert.ok(diff(e, f, band[0], band[1]) > 20, 'shown with the effects off');
  });
}

test('colour swap inside the bars is exact: background -> text colour and text -> background (blends too)', (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  for (const [A, B] of [
    ['#330704', '#f8db9b'],
    ['#0a0a52', '#eadbc0'],
    ['#ffffff', '#000000'],
    ['#12345a', '#a0e0ff'],
  ] as const) {
    const cv = napi.createCanvas(40, 10);
    const ctx = cv.getContext('2d');
    const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const a = hex(A);
    const b = hex(B);
    ctx.fillStyle = A;
    ctx.fillRect(0, 0, 40, 10);
    ctx.fillStyle = B;
    ctx.fillRect(10, 0, 10, 10);
    // a 50 % blend
    ctx.fillStyle = `rgb(${a.map((v, i) => Math.round((v + b[i]) / 2)).join(',')})`;
    ctx.fillRect(20, 0, 10, 10);
    swapColorsIn(ctx, [[0, 0, 30, 10]], A, B);
    const px = (x: number) => Array.from(ctx.getImageData(x, 5, 1, 1).data.slice(0, 3));
    const close = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) <= 2);
    assert.ok(close(px(5), b), `${A}/${B} bg -> text colour ${px(5)}`);
    assert.ok(close(px(15), a), `${A}/${B} text -> bg ${px(15)}`);
    assert.ok(close(px(25), a.map((v, i) => Math.round((v + b[i]) / 2))), 'a blend stays a blend');
    assert.ok(close(px(35), a), 'outside the bars untouched');
  }
});
