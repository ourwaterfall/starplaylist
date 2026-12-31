/**
 * Word explode (burst / letters / word ring) + Closing bars + 'Hide symbols while these effects are on'
 * (2026-12-28, settings v3; Primo v2 and ourplaylist v2). v3: burst measured from ref 1000039781 and the
 * timing rule (at the end of the line, gone before the next screen). Pure logic (settings / v1 migration,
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
  barsActiveScreens,
  barsTrack,
  BARS_MAX_HOLD,
  BARS_CTLS,
  sanitizeBars,
  BURST_K,
  EXPLODE_END_PAD,
  EXPLODE_MIN,
  EXPLODE_SEEN,
  ROOM_CATCH_UP,
  explodeRoomFreezes,
  explodeRoomNeeded,
  freezeTime,
  lyricsThroughFreezes,
  setExplodeProbe,
  WORD_EXPLODE_CTLS,
  VBARS_CTLS,
  burstAlpha,
  burstEase,
  burstPose,
  explodeHitsAt,
  explodeWindow,
  explodeLinePicked,
  explodeSpan,
  explodeWordsFor,
  isNormalWord,
  letterPose,
  ringPose,
  wordFxHiddenBy,
  wordFxHidesSymbols,
  wordFxPreview,
  wordFxSettings,
  wordFxToggle,
  type BarsBox,
  type BarsLine,
} from './wordFx';
import { primoV2BarsLines, primoV2VerseSegments } from './primoV2WordFx';
import { drawBars, wordFxColor } from './wordFxRender';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { KINETIC_FLIP_FX, EDITORIAL_FX } from './styleFx/legacy';
import { fxPreviewStylePatch } from './styleFx/types';
import { op2EffectPreview, op2PreviewSettings } from './op2Preview';

const w = (text: string, start: number, end: number) => ({ text, start, end });
const ln = (id: string, text: string, start: number, per: number, tail = 0.3): LyricLine => {
  const ws = text.split(' ').map((x, i) => w(x, +(start + i * per).toFixed(3), +(start + (i + 1) * per).toFixed(3)));
  return { id, text, start, end: +(start + ws.length * per + tail).toFixed(3), words: ws } as unknown as LyricLine;
};
const SONG: LyricLine[] = [ln('a', 'late night drive with you', 0.2, 0.22), ln('b', 'stay', 1.75, 0.5), ln('c', 'under neon skies we fall', 2.6, 0.2), ln('d', 'glow', 3.95, 0.45), ln('e', 'hold me in the light', 4.7, 0.2)];

// ---- settings --------------------------------------------------------------------------------------

test('settings v4: off by default, burst + 1.4 s by default, hide symbols off by default, clamped, junk ignored, idempotent', () => {
  const d = wordFxSettings(undefined);
  assert.equal(d.v, WORD_FX_VERSION);
  assert.equal(WORD_FX_VERSION, 4);
  assert.equal(d.explode.on, false);
  assert.equal(d.bars.on, false);
  assert.equal(d.hideSymbols, false, 'v4: the symbols are not hidden behind Word explode / Closing bars unless asked');
  assert.equal(d.explode.freq, 'other');
  assert.equal(d.explode.pattern, 'burst');
  assert.equal(d.explode.duration, 1.4);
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
  // 2026-12-30 v4: a save from before v4 reads 'Hide symbols' as OFF (it was the old default and it
  // silently hid the star and the corner symbols while Word explode / Closing bars were on)
  assert.equal(r.hideSymbols, false, 'a pre-v4 save never hides the symbols');
  assert.equal(wordFxHiddenBy(r), '', 'nothing hidden');
  // a v4 save keeps the user's choice, and a junk value falls back to the (off) default
  const h = wordFxSettings({ v: 4, bars: { on: true }, hideSymbols: true });
  assert.equal(h.hideSymbols, true);
  assert.equal(wordFxHidesSymbols(h), true);
  assert.equal(wordFxHiddenBy(h), 'Closing bars');
  assert.equal(wordFxHiddenBy({ ...h, explode: { ...h.explode, on: true } }), 'Word explode and Closing bars');
  assert.equal(wordFxHiddenBy({ ...h, bars: { ...h.bars, on: false }, explode: { ...h.explode, on: true } }), 'Word explode');
  assert.equal(wordFxHidesSymbols({ ...h, hideSymbols: false }), false);
  assert.equal(wordFxSettings({ v: 4, hideSymbols: 'yes' }).hideSymbols, false, 'junk falls back to off');
  assert.equal(wordFxSettings({ v: 4, bars: { on: true } }).hideSymbols, false);
  assert.equal(wordFxSettings({ v: 99, explode: { words: 'one' } }).v, WORD_FX_VERSION, 'a newer save is read as this version');
  assert.deepEqual(wordFxSettings(wordFxSettings({ v: 2, explode: { on: true, pattern: 'ring' } })), wordFxSettings({ v: 2, explode: { on: true, pattern: 'ring' } }), 'idempotent');
});

test('migration v1 -> v4: shards become the burst, the many vertical bars become one top + one bottom bar', () => {
  const v1 = {
    v: 1,
    explode: { on: true, freq: 'everyN', everyN: 4, words: 'one', strength: 150, shards: 80, spread: 200, spin: 40, gravity: 0, duration: 2.2, glow: 90, blur: 10, sparks: 0, colors: 'custom', color: '#ff0000', seed: 123 },
    bars: { on: true, count: 20, width: 30, length: 45, minLength: 3, from: 'top', colors: 'custom', color: '#00ff00', opacity: 40, shrink: 150, kick: 180, vary: 10, glow: 80, growSec: 0.5, seed: 9 },
    hideSymbols: false,
  };
  const m = wordFxSettings(v1);
  assert.equal(m.v, 4);
  assert.deepEqual(m.explode, { on: true, freq: 'everyN', everyN: 4, words: 'one', pattern: 'burst', distance: 150, spin: 40, duration: WORD_EXPLODE_DEFAULTS.duration, room: WORD_EXPLODE_DEFAULTS.room, colors: 'custom', color: '#ff0000', seed: 123 });
  assert.deepEqual(m.bars, { on: true, dir: 'horizontal', invert: true, space: BARS_DEFAULTS.space, speed: 150, kick: 180, colors: 'custom', color: '#00ff00', opacity: 100, every: BARS_DEFAULTS.every, seed: 9 });
  assert.equal(m.hideSymbols, false);
  // no v at all = a v1 save
  assert.equal(wordFxSettings({ bars: { on: true, count: 7 } }).bars.on, true);
  assert.equal((wordFxSettings({ bars: { on: true, count: 7 } }).bars as unknown as Record<string, unknown>).count, undefined, 'multi-bar keys dropped');
});

test('migration v2 -> v3: the old defaults (letters, 0.9 s) become burst + 1.4 s; a chosen ring / duration is kept', () => {
  const a = wordFxSettings({ v: 2, explode: { on: true, pattern: 'letters', duration: 0.9, freq: 'every', distance: 80 } });
  assert.equal(a.explode.pattern, 'burst');
  assert.equal(a.explode.duration, 1.4);
  assert.equal(a.explode.freq, 'every');
  assert.equal(a.explode.distance, 80);
  const b = wordFxSettings({ v: 2, explode: { on: true, pattern: 'ring', duration: 1.1 } });
  assert.equal(b.explode.pattern, 'ring');
  assert.equal(b.explode.duration, 1.1);
  const c = wordFxSettings({ v: 3, explode: { pattern: 'letters', duration: 0.9 } });
  assert.equal(c.explode.pattern, 'letters', 'a v3 choice of letters is kept');
  assert.equal(c.explode.duration, 0.9);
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
  // 2026-12-30: the symbol rows' thumbnails and "Preview in the player" always show the symbols,
  // even while 'Hide symbols while these effects are on' is on (otherwise they previewed nothing)
  const hidden = { ...opS, wordFx: { ...opS.wordFx, v: 4, bars: { ...opS.wordFx.bars, on: true }, hideSymbols: true } };
  assert.equal(wordFxHidesSymbols(hidden.wordFx), true);
  for (const id of ['deco', 'symbol'] as const) {
    const p = op2EffectPreview(id, hidden).patch;
    assert.equal(p.wordFx!.hideSymbols, false, `${id} preview shows the symbols`);
    assert.equal(wordFxHidesSymbols(op2PreviewSettings(hidden, op2EffectPreview(id, hidden)).wordFx), false);
  }
  assert.equal(op2EffectPreview('deco', hidden).patch.decoOn, true);
  assert.equal(op2EffectPreview('symbol', hidden).patch.symbol, true);
  assert.equal(wordFxToggle(wordFxPreview(opS.wordFx, 'explode'), 'explode', false).explode.on, false);
});

// ---- which lines / words -----------------------------------------------------------------------------

test('frequency: every line, every other line, once every N lines (1-6, exactly every N-th line, seeded offset)', () => {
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
  // v4: a steady beat - picked lines are exactly N apart (v3's random line per block gave two in a row)
  for (let n = 2; n <= 6; n++)
    for (const seed of [1, 7, 4242]) {
      const ks = Array.from({ length: 40 }, (_, k) => k).filter((k) => explodeLinePicked(k, { ...ex, freq: 'everyN', everyN: n, seed }));
      for (let i = 1; i < ks.length; i++) assert.equal(ks[i] - ks[i - 1], n, `N=${n} seed ${seed}`);
    }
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

test('Primo v2: only verse rows explode (big-word lines never), at the END of the row, gone before the next screen', () => {
  const segs = primoV2VerseSegments(SONG);
  assert.deepEqual(segs.map((s) => s.lineIndex), [0, 2, 4]);
  assert.deepEqual(segs.map((s) => s.end), [SONG[0].end, SONG[2].end, SONG[4].end]);
  assert.deepEqual(segs.map((s) => s.nextStart), [SONG[1].start, SONG[3].start, Infinity], 'the next screen = the next lyric line (big or not)');
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true, freq: 'every' as const };
  // row 0: last word 'you' at 1.08, next screen 1.75 (gap 0.1 s after the row's end): compressed into the
  // end of the row, gone EXPLODE_END_PAD before 'stay'; 45 % of the time left as hold would leave less than
  // EXPLODE_MIN, so the last word is seen a little less and the explosion lasts EXPLODE_MIN
  const w0 = explodeWindow(segs[0], ex)!;
  assert.ok(Math.abs(w0.start - (1.75 - EXPLODE_END_PAD - EXPLODE_MIN)) < 1e-9 && w0.start >= 1.08 + EXPLODE_SEEN, `${w0.start}`);
  assert.ok(Math.abs(w0.end - (1.75 - EXPLODE_END_PAD)) < 1e-9);
  assert.equal(explodeHitsAt(segs, w0.start - 0.01, ex).length, 0, 'nothing before');
  const hits = explodeHitsAt(segs, w0.start + 0.1, ex);
  assert.deepEqual(hits.map((h) => h.word), [0, 1, 2, 3, 4]);
  assert.ok(hits.every((h) => Math.abs(h.age - 0.1) < 1e-9 && Math.abs(h.dur - (w0.end - w0.start)) < 1e-9 && h.lineOn));
  // after the letters are gone (the pad) the row stays hidden until it leaves; after it, nothing at all
  // (renderers get lines held on screen until the next one starts, displayHold.ts: end = next start)
  const held = [{ ...segs[0], end: SONG[1].start }];
  const tail = explodeHitsAt(held, (w0.end + SONG[1].start) / 2, ex);
  assert.ok(tail.length === 5 && tail.every((h) => h.age >= h.dur), 'hidden, nothing drawn');
  assert.equal(explodeHitsAt(segs, SONG[1].start, ex).filter((h) => h.line === 0).length, 0, 'gone when the next line shows');
  assert.equal(explodeHitsAt(segs, w0.start + 0.1, { ...ex, on: false }).length, 0, 'off');
  // default 'every other line': rows 0 and 2 of the verse rows (lines 0 and 4), not row 1
  const d = { ...WORD_EXPLODE_DEFAULTS, on: true };
  assert.ok(explodeHitsAt(segs, w0.start + 0.05, d).length > 0);
  const w1 = explodeWindow(segs[1], d)!;
  assert.equal(explodeHitsAt(segs, w1.start + 0.05, d).length, 0);
  // the last row (nothing after it): from its end, the full Duration
  const w2 = explodeWindow(segs[2], d)!;
  assert.deepEqual(w2, { start: SONG[4].end, end: SONG[4].end + d.duration });
  assert.ok(explodeHitsAt(segs, SONG[4].end + 0.1, d).length > 0);
  // a line too long for one row is cut: its first half is a verse row, the rest big words, which start
  // right as the row ends: the row's explosion must be over by then
  const long = [ln('x', 'when the night falls down on me and i cannot find a single reason to stay here', 0.5, 0.18)];
  const cut = primoV2VerseSegments(long);
  if (cut.length) {
    assert.ok(cut[0].words.length < 17 && cut[0].end < long[0].end);
    assert.ok(Math.abs((cut[0].nextStart ?? 0) - cut[0].end) < 1e-6, 'the big half starts as the row ends');
    // v4: it still explodes (renderers first delay the big half: 'Make room for explosion')
    const wc = explodeWindow(cut[0], ex)!;
    assert.ok(wc && wc.start >= Math.min(cut[0].end, (cut[0].lastWordStart ?? 0) + EXPLODE_SEEN) - 1e-9);
  }
});

test('timing: explosions end at or before the next screen; full Duration with room; too short = still explodes (EXPLODE_MIN, overrun)', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true, freq: 'every' as const };
  // the reference: word held 1.0 s, next text at 2.467 s -> explodes 1.0 -> 2.4 (1.4 s), 2 frames before
  const ref = explodeWindow({ start: 0, end: 2.4667, lastWordStart: 0, nextStart: 2.4667, words: ['TEXT'] }, ex)!;
  assert.ok(Math.abs(ref.start - 1.0) < 1e-3 && Math.abs(ref.end - 2.4) < 1e-3, JSON.stringify(ref));
  // long gap (a long instrumental after the line's hold): from the line's end, full Duration
  assert.deepEqual(explodeWindow({ start: 0, end: 3, lastWordStart: 2, nextStart: 9, words: ['a'] }, ex), { start: 3, end: 4.4 });
  // short window: compressed, ends before the next screen
  const c = explodeWindow({ start: 0, end: 1.2, lastWordStart: 0.5, nextStart: 1.2, words: ['a'] }, ex)!;
  assert.ok(c.start >= 0.5 + EXPLODE_SEEN && c.end <= 1.2 && c.end - c.start >= EXPLODE_MIN - 1e-9 && c.end - c.start < ex.duration);
  // tight (0.55 s after the last word): last word seen EXPLODE_SEEN, EXPLODE_MIN of explosion, before the next screen
  const tight = explodeWindow({ start: 0, end: 1.35, lastWordStart: 0.8, nextStart: 1.35, words: ['a'] }, ex)!;
  assert.ok(tight.start >= 0.8 + EXPLODE_SEEN - 1e-9 && tight.end <= 1.35 && tight.end - tight.start >= EXPLODE_MIN - 1e-9, JSON.stringify(tight));
  // v4: no room even so (0.2 s): it still explodes (v3 returned none here - on real songs nearly every
  // line), the last word seen EXPLODE_SEEN, EXPLODE_MIN long, running into the next screen
  const over = explodeWindow({ start: 0, end: 1, lastWordStart: 0.8, nextStart: 1, words: ['a'] }, ex)!;
  assert.ok(Math.abs(over.start - (0.8 + EXPLODE_SEEN)) < 1e-9 && Math.abs(over.end - over.start - EXPLODE_MIN) < 1e-9, JSON.stringify(over));
  // the last word arrives as the line leaves: explodes as it leaves
  const late = explodeWindow({ start: 0, end: 1, lastWordStart: 0.95, nextStart: 1, words: ['a'] }, ex)!;
  assert.equal(late.start, 1);
  // random songs: for every line and frame time, nothing draws at or after the next screen's start
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let song = 0; song < 40; song++) {
    const lines: Array<{ start: number; end: number; lastWordStart: number; nextStart: number; words: string[] }> = [];
    let t = rnd();
    for (let i = 0; i < 12; i++) {
      const start = t;
      const n = 1 + Math.floor(rnd() * 6);
      const lw = start + rnd() * 2;
      const end = lw + 0.05 + rnd() * 2;
      t = end + (rnd() < 0.5 ? 0 : rnd() * 3);
      lines.push({ start, end, lastWordStart: lw, nextStart: t, words: Array.from({ length: n }, (_, k) => `w${k}`) });
    }
    const dur = 0.3 + rnd() * 2;
    const e2 = { ...ex, duration: dur };
    const tightL = (L: (typeof lines)[number]) => L.nextStart - L.end < dur + EXPLODE_END_PAD && L.nextStart - Math.min(L.lastWordStart, L.end) < EXPLODE_SEEN + Math.min(EXPLODE_MIN, dur) - 1e-9;
    lines.forEach((L, i) => {
      const win = explodeWindow(L, e2);
      assert.ok(win, `song ${song} line ${i}: always explodes`);
      if (!tightL(L)) assert.ok(win.end <= L.nextStart + 1e-9, `song ${song} line ${i}: ends ${win.end} > next ${L.nextStart}`);
      else assert.ok(Math.abs(win.end - win.start - Math.min(EXPLODE_MIN, dur)) < 1e-9, 'overrun: the shortest explosion');
      assert.ok(win.start >= L.start - 1e-9 && win.start <= L.end + 1e-9, 'starts while the line is on, or as it leaves');
      assert.ok(win.start >= Math.min(L.end, L.lastWordStart + EXPLODE_SEEN) - 1e-9, 'the last word is seen first');
      assert.ok(win.end - win.start <= dur + 1e-9);
    });
    for (let f = 0; f < 60 * 30; f++) {
      const tt = f / 60;
      for (const h of explodeHitsAt(lines, tt, e2)) {
        const L = lines[h.line];
        if (tt >= L.nextStart - 1e-9 && !tightL(L)) assert.ok(h.age >= h.dur, `song ${song} t ${tt}: still drawing on the next line`);
        assert.ok(h.dur > 0 && h.age >= 0);
      }
    }
  }
});

test('burst (ref 1000039781): straight flight, spin ~1 turn, shrink, one log curve, fade over the last 24 %, deterministic', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true };
  const D = 1.4;
  const cap = 24;
  // the reference curve (share of the final distance): 0.31 after 3 of 42 frames, 0.56 at 10, 0.75 at 19
  assert.ok(Math.abs(burstEase(3 / 42) - 0.31) < 0.04, `${burstEase(3 / 42)}`);
  assert.ok(Math.abs(burstEase(10 / 42) - 0.56) < 0.03, `${burstEase(10 / 42)}`);
  assert.ok(Math.abs(burstEase(19 / 42) - 0.75) < 0.03);
  assert.equal(burstEase(1), 1);
  assert.equal(burstEase(0), 0);
  assert.ok(BURST_K > 15 && BURST_K < 25);
  assert.equal(burstAlpha(0.5), 1);
  assert.ok(Math.abs(burstAlpha(0.88) - 0.6) < 0.08, `${burstAlpha(0.88)}`);
  assert.equal(burstAlpha(1), 0);
  const p0 = burstPose(0, 4, 100, 200, 0, D, cap, ex, 11);
  assert.deepEqual([p0.x, p0.y, p0.rot, p0.scale, p0.alpha], [100, 200, 0, 1, 1]);
  const ends = [0, 1, 2, 3].map((i) => burstPose(i, 4, 100, 200, D * 0.999, D, cap, ex, 11));
  const dists = ends.map((p) => Math.hypot(p.x - 100, p.y - 200) / cap);
  for (const d of dists) assert.ok(d > 4.1 && d < 7, `distance ${d} caps (ref 4.2-6.9)`);
  assert.ok(Math.max(...dists) - Math.min(...dists) > 0.8, 'near and far letters');
  const angs = ends.map((p) => Math.atan2(p.y - 200, p.x - 100)).sort((a, b) => a - b);
  const gaps = angs.map((a, i) => (i ? a - angs[i - 1] : a + Math.PI * 2 - angs[angs.length - 1]));
  assert.ok(Math.min(...gaps) > 0.35, 'directions spread round the circle');
  for (const p of ends) {
    assert.ok(Math.abs(p.rot) > Math.PI * 2 * 1.0 && Math.abs(p.rot) < Math.PI * 2 * 1.15, `spin ${p.rot}`);
    assert.ok(p.scale > 0.29 && p.scale < 0.45);
  }
  // straight line: the mid point lies on the start -> end segment
  const mid = burstPose(2, 4, 100, 200, D * 0.3, D, cap, ex, 11);
  const e = ends[2];
  const cross = (mid.x - 100) * (e.y - 200) - (mid.y - 200) * (e.x - 100);
  assert.ok(Math.abs(cross) < 1e-6 * Math.hypot(e.x - 100, e.y - 200) ** 2 + 1e-6);
  assert.deepEqual(burstPose(1, 4, 100, 200, 0.5, D, cap, ex, 11), burstPose(1, 4, 100, 200, 0.5, D, cap, ex, 11));
  assert.equal(burstPose(1, 4, 100, 200, D, D, cap, ex, 11).alpha, 0);
  // Distance / Turn scale it; compressed (shorter dur) = the same path, faster
  const half = burstPose(1, 4, 100, 200, 0.7, D, cap, { ...ex, distance: 50 }, 11);
  const full = burstPose(1, 4, 100, 200, 0.7, D, cap, ex, 11);
  assert.ok(Math.abs(half.x - (100 + (full.x - 100) / 2)) < 1e-9);
  const fast = burstPose(1, 4, 100, 200, 0.35, 0.7, cap, ex, 11);
  assert.ok(Math.abs(fast.x - full.x) < 1e-9 && Math.abs(fast.rot - full.rot) < 1e-9);
  // smooth at 60 fps: no step bigger than the first one
  let prev = burstPose(3, 4, 100, 200, 0, D, cap, ex, 5);
  const first = Math.hypot(burstPose(3, 4, 100, 200, 1 / 60, D, cap, ex, 5).x - 100, burstPose(3, 4, 100, 200, 1 / 60, D, cap, ex, 5).y - 200);
  for (let f = 1; f <= 84; f++) {
    const p = burstPose(3, 4, 100, 200, f / 60, D, cap, ex, 5);
    assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y) <= first + 1e-9);
    prev = p;
  }
});

// ---- letters / ring / bars motion -----------------------------------------------------------------

test('letters: each starts at its place, flies smoothly to its own random spot on screen, fades by its lifetime', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true, pattern: 'letters' as const, duration: 0.9 };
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

/** A song-like run of screens: `n` lines of 4 words each, back to back (a word every `wd` s). */
function barsSong(n: number, wd = 0.32, gap = 0): BarsLine[] {
  const out: BarsLine[] = [];
  let t = 0.5;
  for (let i = 0; i < n; i++) {
    const ws = [0, 1, 2, 3].map((k) => t + k * wd);
    out.push({ start: t, end: t + 4 * wd + 0.3, wordStarts: ws, group: i });
    t += 4 * wd + 0.3 + gap;
  }
  return out;
}
const bx1 = [box(60, 300, 300, 330)];

test('closing bars v3: smooth at 30 and 60 fps - no jumps, no velocity steps, never stalls on an active line', () => {
  const lines = barsSong(12);
  const bs = { ...BARS_DEFAULTS, on: true, every: 1 };
  const gapAt = (t: number) => barsGapAt(lines, () => bx1, t, bs, W, H);
  const pos = (t: number) => {
    const g = gapAt(t);
    return g ? { a: g.a, b: g.b } : { a: 0, b: H };
  };
  const end = lines[lines.length - 1].end + 1.5;
  const jerks: number[] = [];
  for (const fps of [30, 60]) {
    const dt = 1 / fps;
    let maxStep = 0;
    let maxJerk = 0;
    let prev = pos(0);
    let prevV = 0;
    let prevOn = false;
    for (let t = dt; t < end; t += dt) {
      const p = pos(t);
      const v = (p.a - prev.a) / dt;
      maxStep = Math.max(maxStep, Math.abs(p.a - prev.a), Math.abs(p.b - prev.b));
      // v4: both bars run the same distance, so the one nearer its edge leaves the screen a moment before
      // the other and rests at the edge (off screen): its motion is measured while it is on screen
      if (p.a > 0 && prev.a > 0 && prevOn) maxJerk = Math.max(maxJerk, Math.abs(v - prevV) * dt); // px change of per-frame motion
      prevOn = p.a > 0 && prev.a > 0;
      prev = p;
      prevV = v;
    }
    // per-frame motion bounded by the time step (640 px frame: never faster than 1300 px/s) ...
    assert.ok(maxStep < 1300 * dt, `${fps} fps: biggest frame step ${maxStep.toFixed(2)} px`);
    // ... and the speed changes gradually (no freeze-then-jump): acceleration < 20000 px/s^2
    assert.ok(maxJerk / dt < 20000 * dt, `${fps} fps: biggest speed change per frame ${(maxJerk / dt).toFixed(0)} px/s`);
    jerks.push(maxJerk / dt);
  }
  // speed is continuous: halving the frame time halves the biggest frame-to-frame speed change (a jump would not shrink)
  assert.ok(jerks[1] < jerks[0] * 0.7, `30 fps ${jerks[0].toFixed(0)} vs 60 fps ${jerks[1].toFixed(0)} px/s`);
  // the same position at the same time whatever the frame rate (time-based)
  for (const t of [1.234, 3.3, 7.77]) assert.deepEqual(pos(t), pos(t));
  // never stalls: on an active line the bars are always moving or turning round (no flat hold > BARS_MAX_HOLD)
  const tr = barsTrack(lines, bs);
  for (let i = 1; i < tr.keys.length; i++) assert.ok(tr.keys[i].t - tr.keys[i - 1].t <= BARS_MAX_HOLD + 1e-6 || tr.keys[i].a === 1, `hold ${tr.keys[i].t - tr.keys[i - 1].t} at ${tr.keys[i - 1].t}`);
  // and between keyframes it keeps moving: no stretch of 0.25 s on an active line where it stands still
  for (let t = lines[0].start + 0.5; t < lines[lines.length - 1].end - 0.5; t += 0.05) {
    let moved = 0;
    for (let q = t; q < t + 0.25; q += 1 / 60) moved += Math.abs(pos(q + 1 / 60).a - pos(q).a) + Math.abs(pos(q + 1 / 60).b - pos(q).b);
    assert.ok(moved > 0.5, `stalled at ${t.toFixed(2)} (${moved.toFixed(2)} px in 0.25 s)`);
  }
  // closes and opens alternate (close, open, close, open ...) with varied depths
  const inner = tr.keys.filter((k) => k.a < 1 && k.b < 1);
  let swings = 0;
  for (let i = 1; i < inner.length; i++) if (Math.sign((inner[i].a + inner[i].b) - (inner[i - 1].a + inner[i - 1].b)) !== 0) swings++;
  assert.ok(swings > 20, `swings ${swings}`);
  const depths = new Set(inner.filter((k) => k.a > 0.15).map((k) => k.a.toFixed(2)));
  assert.ok(depths.size > 5, 'open depths vary');
  // v4 (2026-12-29, the user: "the top is faster than bottom, they should be both matching"): both bars
  // share one openness at every keyframe, so they always move together at the same speed
  assert.ok(inner.every((k) => k.a === k.b), 'the two bars move together');
});

test('closing bars v3: never over the text, start and end at the edges, glide between screens', () => {
  const lines = barsSong(6);
  const bs = { ...BARS_DEFAULTS, on: true, every: 1 };
  const pad = (bs.space / 100) * W + 0.08 * 30;
  assert.equal(barsGapAt(lines, () => bx1, 0.2, bs, W, H), null, 'nothing before the first screen');
  assert.equal(barsGapAt(lines, () => bx1, lines[0].start, bs, W, H), null, 'starts fully out at the edges');
  for (let t = 0.5; t < lines[5].end + 2; t += 0.004) {
    const g = barsGapAt(lines, () => bx1, t, bs, W, H);
    if (!g) continue;
    assert.ok(g.a <= 300 - pad + 0.01 && g.b >= 330 + pad - 0.01, `t ${t.toFixed(3)}: ${g.a} ${g.b}`);
  }
  assert.equal(barsGapAt(lines, () => bx1, lines[5].end + 2, bs, W, H), null, 'back out after the last line');
  // a screen with different text: the closed edge glides (no jump) across the screen change
  const boxes = (i: number) => (i % 2 ? [box(60, 200, 300, 260)] : bx1);
  const at = (t: number) => barsGapAt(lines, boxes, t, bs, W, H)?.a ?? 0;
  const s = lines[1].start;
  let maxStep = 0;
  for (let t = s - 0.1; t < s + 0.4; t += 1 / 60) maxStep = Math.max(maxStep, Math.abs(at(t + 1 / 60) - at(t)));
  assert.ok(maxStep < 12, `screen change step ${maxStep}`);
});

test('closing bars v3: every N lines (1-6, by lyric line), deterministic per seed, different seeds vary', () => {
  const lines = barsSong(13);
  for (let n = 1; n <= 6; n++) {
    const act = barsActiveScreens(lines, n);
    act.forEach((on, i) => assert.equal(on, i % n === 0, `N ${n} line ${i}`));
    const bs = { ...BARS_DEFAULTS, on: true, every: n };
    // bars on screen somewhere in each active line, fully out on an inactive line once they have left
    lines.forEach((L, i) => {
      const mid = barsGapAt(lines, () => bx1, L.start + (L.end - L.start) * 0.6, bs, W, H);
      if (act[i]) assert.ok(mid, `N ${n}: bars on line ${i}`);
      else if (!act[i - 1] && i > 0) assert.equal(mid, null, `N ${n}: no bars on line ${i}`);
    });
  }
  // a cut Primo line (verse row + big words) counts as ONE line
  const cut: BarsLine[] = [
    { start: 0, end: 1, wordStarts: [0, 0.3], group: 0 },
    { start: 1, end: 2, wordStarts: [1, 1.4], group: 0 },
    { start: 2, end: 3, wordStarts: [2], group: 1 },
    { start: 3, end: 4, wordStarts: [3], group: 2 },
  ];
  assert.deepEqual(barsActiveScreens(cut, 2), [true, true, false, true]);
  // the same seed = the same track (preview = export); another seed = another rhythm
  const bs = { ...BARS_DEFAULTS, on: true, every: 1 };
  const k1 = JSON.stringify(barsTrack(barsSong(8), bs).keys);
  assert.equal(JSON.stringify(barsTrack(barsSong(8), bs).keys), k1);
  assert.notEqual(JSON.stringify(barsTrack(barsSong(8), { ...bs, seed: 123 }).keys), k1);
  // settings: Every N lines defaults to every other line and clamps to 1-6
  assert.equal(BARS_DEFAULTS.every, 2);
  assert.equal(sanitizeBars({ every: 0 }).every, 1);
  assert.equal(sanitizeBars({ every: 9 }).every, 6);
  assert.equal(sanitizeBars({}).every, 2);
  assert.ok(BARS_CTLS.some((c) => c.field === 'every'), 'the Every N lines control is in the bars settings');
});

test('closing bars v3: Snap on each word pulls the moves onto typed words; Closing speed shortens them', () => {
  const lines = barsSong(10, 0.45);
  const words = lines.flatMap((l) => l.wordStarts);
  const onWord = (kick: number) => {
    const keys = barsTrack(lines, { ...BARS_DEFAULTS, every: 1, kick }).keys.filter((k) => k.a < 1);
    return keys.filter((k) => words.some((w) => Math.abs(w - k.t) < 1e-9)).length / keys.length;
  };
  assert.ok(onWord(100) > onWord(0) + 0.2, `snap ${onWord(100)} vs ${onWord(0)}`);
  const meanGap = (speed: number) => {
    const k = barsTrack(lines, { ...BARS_DEFAULTS, every: 1, kick: 0, speed }).keys;
    return (k[k.length - 1].t - k[0].t) / k.length;
  };
  assert.ok(meanGap(200) < meanGap(100) * 0.8);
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
    const off = withFx({ v: 4, explode: { on: false }, bars: { on: false }, hideSymbols: true });
    for (const tt of TIMES) assert.equal(diff(await frame(napi, none, tt), await frame(napi, off, tt)), 0, `t=${tt}`);
    const ex = withFx({ v: 2, explode: { on: true, freq: 'every' }, bars: { on: true } });
    for (const tt of [1.95, 2.3, 4.25]) {
      const a = await frame(napi, ex, tt);
      assert.equal(diff(a, await frame(napi, ex, tt)), 0, `deterministic t=${tt}`);
      assert.ok(diff(a, await frame(napi, off, tt)) > 300, `drawn t=${tt}`);
    }
  });

  test(`${anim}: v3 explosion at the END of the line - the line's words are hidden from its start, nothing left when the letters are gone`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    // symbols shown in both (the explode alone would hide them: 'Hide symbols' is tested below)
    const off = withFx({ v: 3, explode: { on: false }, hideSymbols: false });
    // room 0: the next screen comes on time (the wait is tested with real songs below)
    const on = withFx({ v: 3, explode: { on: true, freq: 'every', room: 0 }, hideSymbols: false });
    const ink = (px: Uint8ClampedArray) => {
      // pixels of the middle band that are not the background (taken at the band's left edge)
      let n = 0;
      for (let y = Math.round(H * 0.3); y < Math.round(H * 0.7); y++) {
        const r = (y * W + 2) * 4;
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          if (Math.abs(px[i] - px[r]) + Math.abs(px[i + 1] - px[r + 1]) + Math.abs(px[i + 2] - px[r + 2]) > 30) n++;
        }
      }
      return n;
    };
    // a normal line held until the next screen (Primo: verse row 'under neon skies we fall' before 'glow' at
    // 3.95; op2: 'stay' before 'UNDER' at 2.6): just before the next screen the letters are gone and the
    // line is hidden (only the faint handle stays)
    const next = anim === 'kinetic-flip' ? 3.95 : 2.6;
    const a = await frame(napi, on, next - 0.03);
    const b = await frame(napi, off, next - 0.03);
    assert.ok(ink(b) > 300, `the line is on screen without the effect (${ink(b)})`);
    assert.ok(ink(a) < ink(b) * 0.2, `nothing left of it just before the next screen (${ink(a)} vs ${ink(b)})`);
    // mid-explosion: letters drawn, different from the plain line
    assert.ok(diff(await frame(napi, on, next - 0.2), await frame(napi, off, next - 0.2)) > 150, 'exploding');
    // the next screen itself: identical with and without the effect (no overlap)
    for (const tt of [next, next + 0.01, next + 0.05]) assert.equal(diff(await frame(napi, on, tt), await frame(napi, off, tt)), 0, `no overlap t=${tt}`);
  });

  test(`${anim}: symbols shown with an effect on (v4: 'Hide symbols' is off by default, a pre-v4 save never hides them); hidden only when asked (v4 + hideSymbols on)`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const symOn = anim === 'kinetic-flip' ? { bottomSymbol: 'star' } : { op2: { symbol: true, decoOn: true } };
    const symOff = anim === 'kinetic-flip' ? { bottomSymbol: 'none' } : { op2: { symbol: false, decoOn: false } };
    const band = [Math.round(H * 0.8), H] as const;
    const tt = 0.9;
    // 2026-12-30 (the user: "the side corner and bottoms symbols don't work at all"): a project saved
    // before v4 with Closing bars on and the old default hideSymbols: true draws the star and the
    // corner symbols again - same as with hideSymbols off
    const oldSave = { v: 3, bars: { on: true }, hideSymbols: true };
    const a = await frame(napi, withFx(oldSave, symOn), tt);
    const b = await frame(napi, withFx(oldSave, symOff), tt);
    assert.ok(diff(a, b, band[0], band[1]) > 20, 'pre-v4 save: the bottom symbol draws with bars on');
    assert.ok(diff(a, b) > 20, 'pre-v4 save: the corner symbols draw with bars on');
    // a v4 save with the default (off): shown too
    const c = await frame(napi, withFx({ v: 4, bars: { on: true } }, symOn), tt);
    const d2 = await frame(napi, withFx({ v: 4, bars: { on: true } }, symOff), tt);
    assert.ok(diff(c, d2, band[0], band[1]) > 20, 'v4 default: shown with bars on');
    // hidden only when the user turns 'Hide symbols while these effects are on' on (v4)
    const h = { v: 4, bars: { on: true }, hideSymbols: true };
    const e = await frame(napi, withFx(h, symOn), tt);
    const f = await frame(napi, withFx(h, symOff), tt);
    assert.equal(diff(e, f, band[0], band[1]), 0, 'hidden when asked (v4 + Hide symbols on)');
    // both effects off: the symbol is back (hide symbols still on)
    const g = await frame(napi, withFx({ v: 4, hideSymbols: true }, symOn), tt);
    const h2 = await frame(napi, withFx({ v: 4, hideSymbols: true }, symOff), tt);
    assert.ok(diff(g, h2, band[0], band[1]) > 20, 'shown with the effects off');
  });
}

// ---- 2026-12-29 Closing bars fix: one solid colour for both bars, exact invert without blend passes,
// colour modes like the other effects, straight edges on a warped frame -------------------------------

test('bars: both the same solid colour; inside, the content drawn again in the background colour (exact, no blend passes); no shadow / alpha leak', (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  for (const [A, B] of [
    ['#330704', '#f8db9b'],
    ['#8aa6be', '#1d1d1d'],
    ['#00314d', '#a6d8fa'],
  ] as const) {
    const cv = napi.createCanvas(60, 40);
    const ctx = cv.getContext('2d') as unknown as CanvasRenderingContext2D;
    const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const text = (c: CanvasRenderingContext2D, col: string) => {
      c.fillStyle = col;
      c.fillRect(20, 0, 10, 40); // a "glyph" running through both bars and the middle
    };
    ctx.fillStyle = A;
    ctx.fillRect(0, 0, 60, 40);
    text(ctx, B);
    // state left over from earlier drawing must not leak into the bars
    ctx.shadowColor = '#ff0000';
    ctx.shadowOffsetY = 6;
    ctx.globalAlpha = 0.4;
    ctx.globalCompositeOperation = 'multiply';
    const rects = drawBars(ctx, 60, 40, { a: 10.4, b: 29.6 }, { ...BARS_DEFAULTS, on: true, invert: true }, { bar: B }, (c) => text(c, A));
    const px = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
    const same = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) <= 1);
    assert.deepEqual(rects, [
      [0, 0, 60, 10],
      [0, 30, 60, 10],
    ], 'edges on whole pixels');
    assert.ok(same(px(5, 3), hex(B)) && same(px(5, 36), hex(B)), `${A}/${B}: top and bottom bar both the text colour ${px(5, 3)} ${px(5, 36)}`);
    assert.ok(same(px(25, 3), hex(A)) && same(px(25, 36), hex(A)), 'the text inside both bars in the background colour');
    assert.ok(same(px(5, 20), hex(A)) && same(px(25, 20), hex(B)), 'between the bars untouched');
    assert.ok(same(px(5, 9), hex(B)) && same(px(5, 10), hex(A)) && same(px(5, 29), hex(A)) && same(px(5, 30), hex(B)), 'hard edges, no half-covered rows');
  }
  // solid bars (invert off): the bar colour at the set opacity over what is under
  const cv = napi.createCanvas(20, 20);
  const ctx = cv.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 20, 20);
  drawBars(ctx, 20, 20, { a: 5, b: 15 }, { ...BARS_DEFAULTS, on: true, invert: false, opacity: 50 }, { bar: '#ffffff' });
  const v = ctx.getImageData(2, 2, 1, 1).data[0];
  assert.ok(Math.abs(v - 128) <= 2, `50 % solid bar ${v}`);
});

test('bar / letter colour modes like the other effects: Match = the text colour now, Custom as it is, Custom inverted flips on the inverted screens', () => {
  assert.equal(wordFxColor('match', '#ff0000', { ink: '#112233', inverted: false }), '#112233');
  assert.equal(wordFxColor('match', '#ff0000', { ink: '#a6d8fa', inverted: true }), '#a6d8fa');
  assert.equal(wordFxColor('custom', '#ff0000', { ink: '#112233', inverted: true }), '#ff0000');
  assert.equal(wordFxColor('customInvert', '#ff0000', { ink: '#112233', inverted: false }), '#ff0000');
  assert.equal(wordFxColor('customInvert', '#ff0000', { ink: '#112233', inverted: true }), '#00ffff');
  const fx = wordFxSettings({ v: 3, bars: { on: true, colors: 'customInvert', color: '#AA0000' }, explode: { colors: 'customInvert' } });
  assert.equal(fx.bars.colors, 'customInvert');
  assert.equal(fx.explode.colors, 'customInvert');
  assert.equal(fx.bars.color, '#aa0000');
  assert.equal(wordFxSettings({ v: 3, bars: { colors: 'rainbow' } }).bars.colors, 'match', 'junk -> Match');
  // the bar colour can be picked with 'Invert colours' on too; opacity only for solid bars
  const ctl = (f: string) => VBARS_CTLS.find((c) => c.field === f)!;
  const inv = wordFxSettings({ v: 3, bars: { on: true, invert: true, colors: 'custom' } });
  assert.ok(!ctl('colors').when || ctl('colors').when!(inv), 'Bar colour shown with invert on');
  assert.ok(ctl('color').when!(inv), 'Custom colour shown');
  assert.ok(!ctl('color').when!(wordFxSettings({ v: 3, bars: { on: true, colors: 'match' } })), 'no picker on Match');
  assert.ok(!ctl('opacity').when!(inv), 'opacity only for solid bars');
  assert.deepEqual(ctl('colors').options!.map((o) => o[0]), ['match', 'custom', 'customInvert']);
});

/** The first lyric lines of "I LOVE YOU HOE" (Odetari, LRCLIB 8806761), from 24 s, as word-timed lines. */
const ILY: LyricLine[] = [
  ln('i0', "Ain't nobody takin' you away from me, baby, I promise", 0.8, 0.3, 0.2),
  ln('i1', "Ain't nobody in here that can say that I did you wrong", 4.57, 0.28, 0.2),
];

for (const anim of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  for (const [fw, fh] of [
    [640, 360],
    [360, 640],
  ] as const) {
    test(`${anim} ${fw}x${fh}: Closing bars on a real song - both bars one solid colour (the text colour), same as each other, on plain and Fractal-warped frames (straight edges)`, async (t) => {
      const napi = loadNapi(t);
      if (!napi) return;
      const { renderLyricFrame } = await import('./canvasRenderer');
      const mk = (warp: boolean, bars: Record<string, unknown> = {}): LyricStyleConfig => {
        const base = { ...presetDefaults(anim), tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, fractalWarpEnabled: warp, fractalWarpMagnitude: 40 } as LyricStyleConfig & { ourplaylist2?: Record<string, unknown> };
        const fx = { v: 4, hideSymbols: true, bars: { on: true, ...bars } };
        if (anim === 'kinetic-flip') return { ...base, wordFx: fx } as LyricStyleConfig;
        return { ...base, ourplaylist2: { ...(base.ourplaylist2 ?? {}), v: 21, palette: 'custom', bgLight: '#8AA6BE', bgDark: '#1D1D1D', wordFx: fx } } as unknown as LyricStyleConfig;
      };
      const shot = (style: LyricStyleConfig, tt: number) => {
        const cv = napi.createCanvas(fw, fh);
        const ctx = cv.getContext('2d');
        renderLyricFrame({ ctx, width: fw, height: fh, currentTimeSec: tt, durationSec: 9, title: '', artist: '', lyrics: ILY, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
        const d = ctx.getImageData(0, 0, fw, fh).data;
        return (x: number, y: number) => Array.from(d.slice((y * fw + x) * 4, (y * fw + x) * 4 + 3));
      };
      const eq = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) <= 2);
      for (const warp of [false, true]) {
        let checked = 0;
        for (const tt of [1.6, 2.4, 3.1, 5.2, 6.4]) {
          const px = shot(mk(warp), tt);
          const top = px(4, 2);
          const bottom = px(4, fh - 3);
          // the screen's background, left of the text in the middle
          const mid = px(4, Math.round(fh / 2));
          if (eq(top, mid)) continue; // bars not in yet
          checked++;
          assert.ok(eq(top, bottom), `${warp ? 'warp' : 'plain'} t=${tt}: top ${top} = bottom ${bottom}`);
          // the bars are exactly one colour across their whole width (no tint / gradient / edge line)
          for (const x of [0, 1, Math.round(fw / 2), fw - 2, fw - 1]) {
            assert.ok(eq(px(x, 2), top) && eq(px(x, fh - 3), top) && eq(px(x, 0), top) && eq(px(x, fh - 1), top), `${warp ? 'warp' : 'plain'} t=${tt}: bar colour at x=${x}`);
          }
          // straight inner edge: the first row that is not bar colour is the same in every column
          const edgeAt = (x: number) => {
            let y = 0;
            while (y < fh / 2 && eq(px(x, y), top)) y++;
            return y;
          };
          const ys = [2, Math.round(fw * 0.25), Math.round(fw * 0.5), Math.round(fw * 0.75), fw - 3].map(edgeAt);
          assert.ok(Math.max(...ys) - Math.min(...ys) <= 1, `${warp ? 'warp' : 'plain'} t=${tt}: straight top edge ${ys}`);
        }
        assert.ok(checked >= 2, `${warp ? 'warp' : 'plain'}: bars seen on ${checked} frames`);
      }
    });
  }
}

for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  test(`${styleId === 'kinetic-flip' ? 'Primo v2' : 'ourplaylist v2'}: the panel's Closing bars switch + Bar colour reach the renderer (Match = text colour, Custom = its colour, both bars)`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const { renderLyricFrame } = await import('./canvasRenderer');
    const { fxCtlPatch, fxStylePatch } = await import('./styleFx/types');
    const { wordFxWith } = await import('./wordFx');
    const set = (colors: string, color?: string): LyricStyleConfig => {
      let style = { ...presetDefaults(styleId), tiktokWm: { enabled: false }, lyricIntro: { enabled: false } } as LyricStyleConfig;
      if (styleId === 'kinetic-flip') {
        const row = KINETIC_FLIP_FX.groups[0].rows.find((r) => r.id === 'vbars')!;
        style = { ...style, ...fxStylePatch(KINETIC_FLIP_FX, style, row.set(KINETIC_FLIP_FX.read(style), true) as never) };
        const ctls = [...(row.main ?? []), ...(row.more ?? [])];
        style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, ctls.find((c) => c.key === 'wx_bars_colors')!, colors) };
        if (color) style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, ctls.find((c) => c.key === 'wx_bars_color')!, color) };
      } else {
        const s0 = ourplaylist2Settings(style);
        let fx = wordFxToggle(s0.wordFx, 'bars', true);
        fx = wordFxWith(fx, VBARS_CTLS.find((c) => c.field === 'colors')!, colors);
        if (color) fx = wordFxWith(fx, VBARS_CTLS.find((c) => c.field === 'color')!, color);
        style = { ...style, ourplaylist2: { ...s0, wordFx: fx } } as LyricStyleConfig;
      }
      return style;
    };
    const px = (style: LyricStyleConfig, tt: number) => {
      const cv = napi.createCanvas(320, 180);
      const ctx = cv.getContext('2d');
      renderLyricFrame({ ctx, width: 320, height: 180, currentTimeSec: tt, durationSec: 9, title: '', artist: '', lyrics: ILY, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
      return [Array.from(ctx.getImageData(3, 1, 1, 1).data.slice(0, 3)), Array.from(ctx.getImageData(3, 178, 1, 1).data.slice(0, 3)), Array.from(ctx.getImageData(3, 90, 1, 1).data.slice(0, 3))];
    };
    const eq = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) <= 2);
    // v3: the bars run on every other line and open / close, so take the first moment they are on screen
    const red = set('custom', '#ff2200');
    let tt = -1;
    for (let q = 0.4; q < 8.5 && tt < 0; q += 0.1) if (eq(px(red, q)[0], [255, 34, 0])) tt = q;
    assert.ok(tt > 0, 'the bars come on screen');
    const [top, bottom, mid] = px(red, tt);
    assert.ok(eq(top, [255, 34, 0]) && eq(bottom, [255, 34, 0]), `Custom: both bars #ff2200 (${top} / ${bottom})`);
    assert.ok(!eq(mid, [255, 34, 0]), 'between the bars: the screen');
    const [mt, mb, mm] = px(set('match'), tt);
    assert.ok(eq(mt, mb) && !eq(mt, mm), `Match: both bars one colour (${mt} / ${mb}), not the background ${mm}`);
  });
}

// ---- v4 (2026-12-28): real songs - the chosen frequency is honoured, 'Make room for explosion' ---------

test('make room: the next screen waits just enough (capped), every later word keeps its order and shows, back in sync after the catch-up', () => {
  const ex = { ...WORD_EXPLODE_DEFAULTS, on: true, freq: 'every' as const };
  // last word at 0.9, next screen at 1.1 (a real song: lines back to back): needs SEEN + MIN + pad - 0.2
  const L = { start: 0, end: 1.1, lastWordStart: 0.9, nextStart: 1.1, words: ['go'] };
  const need = 0.9 + EXPLODE_SEEN + EXPLODE_MIN + EXPLODE_END_PAD - 1.1;
  assert.ok(Math.abs(explodeRoomNeeded(L, ex) - Math.min(ex.room, need)) < 1e-9);
  assert.equal(explodeRoomNeeded(L, { ...ex, room: 0 }), 0, '0 = never wait');
  assert.equal(explodeRoomNeeded({ ...L, lastWordStart: 0.2 }, ex), 0, 'fits: no wait');
  assert.equal(explodeRoomNeeded({ ...L, nextStart: 9 }, ex), 0, 'long gap: no wait');
  assert.ok(explodeRoomNeeded({ ...L, lastWordStart: 1.1 }, { ...ex, room: 0.3 }) <= 0.3 + 1e-12, 'capped');
  // only exploding lines get room (every other: lines 0 and 2)
  const lines = [0, 1, 2, 3].map((i) => ({ start: i * 1.1, end: (i + 1) * 1.1, lastWordStart: i * 1.1 + 0.9, nextStart: (i + 1) * 1.1, words: ['a', 'b'] }));
  const fr = explodeRoomFreezes(lines, { ...ex, freq: 'other' });
  assert.equal(fr.length, 2);
  assert.ok(Math.abs(fr[0].at - 1.1) < 1e-9 && Math.abs(fr[1].at - 3.3) < 1e-9);
  assert.equal(explodeRoomFreezes(lines, { ...ex, on: false }).length, 0);
  assert.equal(explodeRoomFreezes(lines, { ...ex, room: 0 }).length, 0);
  // the map: before the wait unchanged, the next screen moved by d, strictly increasing (no word lost),
  // unchanged again after the catch-up
  const d = fr[0].d;
  assert.equal(freezeTime(1.0, fr), 1.0);
  assert.ok(Math.abs(freezeTime(1.1, fr) - (1.1 + d)) < 1e-9);
  assert.ok(Math.abs(freezeTime(1.1 + ROOM_CATCH_UP(d) + 0.01, [fr[0]]) - (1.1 + ROOM_CATCH_UP(d) + 0.01)) < 1e-9);
  let prev = -1;
  for (let x = 0; x < 6; x += 0.01) {
    const y = freezeTime(x, fr);
    assert.ok(y > prev, `monotone at ${x}`);
    prev = y;
  }
  const song = [ln('p', 'one two three four', 0, 0.25, 0), ln('q', 'five six seven eight', 1.0, 0.06, 0), ln('r', 'nine ten', 1.24, 0.3, 0)] as unknown as Array<{ start: number; end: number; words: Array<{ start: number; end: number }> }>;
  const out = lyricsThroughFreezes(song, [{ at: 1.0, d: 0.3, span: ROOM_CATCH_UP(0.3) }]);
  const starts = out.flatMap((l) => l.words.map((x) => x.start));
  assert.equal(starts.length, 10);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] > starts[i - 1], 'every word keeps its own moment');
  assert.ok(Math.abs(out[1].start - 1.3) < 1e-9 && Math.abs(out[0].end - 1.3) < 1e-9, 'the exploding line holds until the next screen');
  assert.equal(song[1].start, 1.0, 'input untouched');
  assert.equal(lyricsThroughFreezes(song, []), song, 'nothing to wait: same array');
  // the video's last line, held to the end of the clip with nothing after it: explodes before the clip ends
  const last = [{ start: 10, end: 14, lastWordStart: 12, words: ['bye'] }];
  assert.equal(explodeHitsAt(last, 13.5, ex).length, 0, 'without the clip end: only after the line leaves');
  const hs = explodeHitsAt(last, 13.5, ex, 14);
  assert.ok(hs.length === 1 && hs[0].age < hs[0].dur && 13.5 - hs[0].age + hs[0].dur <= 14 + 1e-9, 'gone by the end of the clip');
});

/** The first lines of a real song (LRCLIB 3973556, "SMOKE IT OFF!" by Lumi Athena), as the app's official-lyrics path builds them. */
const REAL_LRC = `[00:06.31] When I'm throwin' up, watch it all fall down
[00:08.05] I can turn a smile into a frown
[00:09.68] Smoke it up! Roll it up, let's go!
[00:11.23] Life is way easier when I'm on a roll
[00:12.86] Talk to me, baby, I can't let go
[00:14.45] You done stole me, stole my soul
[00:16.19] You done stole me, stole my soul
[00:17.62] You done stole me, stole my soul (bye, bye!)
[00:19.16] Stop! I can't let go
[00:21.07] You really got my soul untold
[00:22.55] Stop! I can't let go
[00:24.16] You really got me down, you really got me down
[00:25.60] Like, stop! I can't let go`;

for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  test(`real song, ${styleId === 'kinetic-flip' ? 'Primo v2' : 'ourplaylist v2'}: the panel's Explode setting reaches the renderer - every line / every other / every 3rd all honoured`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const { parseLrc } = await import('./songProviders');
    const { lrcEntriesToRawLines } = await import('./importPipeline');
    const { normalizeLyricLines } = await import('./lyrics');
    const { renderLyricFrame } = await import('./canvasRenderer');
    const { fxCtlPatch, fxStylePatch } = await import('./styleFx/types');
    const { wordFxWith } = await import('./wordFx');
    const DUR = 30;
    const lyrics = normalizeLyricLines(lrcEntriesToRawLines(parseLrc(REAL_LRC), DUR) as never, DUR);
    const freqCtl = WORD_EXPLODE_CTLS.find((c) => c.field === 'freq')!;
    const nCtl = WORD_EXPLODE_CTLS.find((c) => c.field === 'everyN')!;
    // the panel's own update functions: Primo v2's effect picker (fxCtlPatch on KINETIC_FLIP_FX), and
    // ourplaylist v2's panel (WordFxControls -> wordFxWith -> set({ wordFx }) into style.ourplaylist2)
    const withPanel = (freq: string, n?: number): LyricStyleConfig => {
      let style = presetDefaults(styleId);
      if (styleId === 'kinetic-flip') {
        const rows = KINETIC_FLIP_FX.groups[0].rows;
        const row = rows.find((r) => r.id === 'wordExplode')!;
        style = { ...style, ...fxStylePatch(KINETIC_FLIP_FX, style, row.set(KINETIC_FLIP_FX.read(style), true) as never) };
        const ctls = [...(row.main ?? []), ...(row.more ?? [])];
        const fc = ctls.find((c) => c.key === 'wx_explode_freq')!;
        style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, fc, freq) };
        if (n) style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, ctls.find((c) => c.key === 'wx_explode_everyN')!, n) };
      } else {
        const s0 = ourplaylist2Settings(style);
        let fx = wordFxToggle(s0.wordFx, 'explode', true);
        fx = wordFxWith(fx, freqCtl, freq);
        if (n) fx = wordFxWith(fx, nCtl, n);
        style = { ...style, ourplaylist2: { ...s0, wordFx: fx } } as LyricStyleConfig;
      }
      return style;
    };
    const count = (style: LyricStyleConfig) => {
      const cv = napi.createCanvas(120, 214);
      const ctx = cv.getContext('2d');
      const seen = new Set<number>();
      let total = 0;
      setExplodeProbe((hits, ls) => {
        total = ls.length;
        for (const h of hits) if (h.age < h.dur) seen.add(h.k);
      });
      try {
        for (let f = 0; f < DUR * 12; f++) renderLyricFrame({ ctx, width: 120, height: 214, currentTimeSec: f / 12, durationSec: DUR, title: '', artist: '', lyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
      } finally {
        setExplodeProbe(null);
      }
      return { total, ks: [...seen].sort((a, b) => a - b) };
    };
    const every = count(withPanel('every'));
    assert.ok(every.total >= 10, `${every.total} normal lines`);
    assert.equal(every.ks.length, every.total, `every line explodes (${every.ks.join(',')})`);
    const other = count(withPanel('other'));
    assert.deepEqual(other.ks, Array.from({ length: other.total }, (_, k) => k).filter((k) => k % 2 === 0), 'every other line');
    const third = count(withPanel('everyN', 3));
    assert.equal(third.ks.length, Math.ceil((third.total - third.ks[0]) / 3));
    for (let i = 1; i < third.ks.length; i++) assert.equal(third.ks[i] - third.ks[i - 1], 3, 'every 3rd line');
  });
}

test('closing bars v4: top and bottom bars move at exactly the same speed, even with the text off centre', () => {
  const lines = barsSong(8);
  const bs = { ...BARS_DEFAULTS, on: true, every: 1 };
  const off = [box(60, 40, 300, 90)];
  let prev = barsGapAt(lines, () => off, 0.4, bs, W, H);
  let worst = 0;
  for (let t = 0.4; t < lines[lines.length - 1].end + 1; t += 1 / 60) {
    const g = barsGapAt(lines, () => off, t, bs, W, H);
    // while both bars are on screen (one may rest just off screen at its edge for a moment)
    if (g && prev && g.a > 0 && prev.a > 0 && g.b < H && prev.b < H) worst = Math.max(worst, Math.abs(Math.abs(g.a - prev.a) - Math.abs(g.b - prev.b)));
    prev = g;
  }
  assert.ok(worst < 1e-6, `speed difference ${worst}`);
});

test('closing bars v4: gone when the line is done (no hairline left), never over any word on a screen change', () => {
  const lines = barsSong(3, 0.32, 1.2);
  const bs = { ...BARS_DEFAULTS, on: true, every: 2 };
  // line 0 is active, line 1 is not: by line 1's start the bars are off the screen
  assert.equal(barsGapAt(lines, () => bx1, lines[1].start + 0.46, bs, W, H), null);
  // two different text boxes back to back: the bars never cut into either screen's text round the change
  const every = { ...bs, every: 1 };
  const boxes = (i: number) => [i % 2 ? box(60, 120, 300, 200) : box(60, 160, 300, 240)];
  const L = barsSong(4);
  for (let t = L[0].start; t < L[3].end; t += 1 / 120) {
    const g = barsGapAt(L, boxes, t, every, W, H);
    if (!g) continue;
    for (const i of [0, 1, 2, 3]) {
      const on = t >= L[i].start - 1e-9 && (i === 3 || t < L[i + 1].start);
      if (!on) continue;
      const b = boxes(i)[0];
      assert.ok(g.a <= b.y0 + 1e-6 && g.b >= b.y1 - 1e-6, `bars touch the text at ${t.toFixed(3)}`);
    }
  }
});
