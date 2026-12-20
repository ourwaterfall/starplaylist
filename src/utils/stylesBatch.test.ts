import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { chunkStarts, displayChunkMeta, splitDisplayLyrics, DISPLAY_MAX_WORDS } from './displayLines';
import { wordFadeIn, WORD_FADE_IN_SEC } from './wordFade';
import { flashShape } from './darkFlash';
import { computeContinuousFlashAlpha, shutteredFlashAlpha } from './lyrics';
import { shuffledIndex } from './shuffleOrder';
import { ilhamV2Accent, ilhamV2ColorIndex, ilhamV2FlashMix, ILHAM_V2_FLASH_AT, ILHAM_V2_PALETTE } from './ilhamV2';
import { fxColorComboPatch, ilhamFxSettings, normalizeColorList } from './ilhamFx';
import { computeZoomCam, computeZoomTimeline, organicDrift } from './zoomCuts';

const mk = (id: string, text: string, start: number, step = 0.3, gapAfter: Record<number, number> = {}): LyricLine => {
  let t = start;
  const words = text.split(' ').map((w, i) => {
    const s = t;
    t += step;
    const e = t - 0.05;
    t += gapAfter[i] ?? 0;
    return { text: w, start: s, end: e };
  });
  return { id, text, start, end: t, words };
};

test('display lines: every on-screen line has 1-6 words, balanced, cut at punctuation, on word timing', () => {
  const long = mk('a', 'been waiting and waiting for you to make a move, into you baby', 1);
  const out = splitDisplayLyrics([long, mk('b', 'short line here', 6)]);
  for (const l of out) {
    assert.ok(l.words.length >= 1 && l.words.length <= DISPLAY_MAX_WORDS, l.text);
  }
  const chunks = out.filter((l) => displayChunkMeta(l)?.sourceIndex === 0);
  assert.equal(chunks.length, 3, '13 words -> the fewest chunks of <= 6');
  const sizes = chunks.map((c) => c.words.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 2, `balanced: ${sizes.join(',')}`);
  assert.ok(chunks.some((c) => /move,$/.test(c.text)), `cuts after the comma: ${chunks.map((c) => c.text).join(' | ')}`);
  // each chunk runs from its first word to the next chunk's first word; the last to the line end
  assert.equal(chunks[0].start, long.start);
  assert.equal(chunks[0].end, chunks[1].words[0].start);
  assert.equal(chunks[2].end, long.end);
  // the lyric data itself is untouched, and the derived array is cached
  assert.equal(long.words.length, 13);
  const lyrics = [long];
  assert.equal(splitDisplayLyrics(lyrics), splitDisplayLyrics(lyrics), 'cached per lyrics array');
  const arr = [mk('c', 'one two three', 0)];
  assert.equal(splitDisplayLyrics(arr), arr, 'short lyrics pass through unchanged');
});

test('display lines: balanced sizes and pause-aware cuts', () => {
  const seven = chunkStarts('a b c d e f g'.split(' '));
  assert.equal(seven.length, 2);
  assert.ok(Math.abs(7 - seven[1] - seven[1]) <= 1, 'balanced 3/4 or 4/3');
  // a long pause before word 5 pulls the cut there
  const words = 'w0 w1 w2 w3 w4 w5 w6 w7'.split(' ');
  const starts = words.map((_, i) => i * 0.3 + (i >= 5 ? 1 : 0));
  const ends = starts.map((s) => s + 0.25);
  assert.deepEqual(chunkStarts(words, starts, ends), [0, 5]);
  // no timing: still split evenly
  const line: LyricLine = { id: 'x', text: 'a b c d e f g h i j k l m', start: 0, end: 6.5, words: [] };
  const parts = splitDisplayLyrics([line]);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.words.length <= 6 && p.end > p.start));
});

test('word fade-in: eased from 0 to 1 over ~0.32 s with no jumps', () => {
  assert.equal(wordFadeIn(-0.01).alpha, 0);
  assert.equal(wordFadeIn(0).alpha, 0);
  assert.equal(wordFadeIn(WORD_FADE_IN_SEC).alpha, 1);
  let prev = 0;
  for (let a = 0; a <= 0.4; a += 1 / 60) {
    const v = wordFadeIn(a).alpha;
    assert.ok(v >= prev - 1e-12 && v - prev < 0.12);
    prev = v;
  }
  assert.ok(wordFadeIn(0.03).alpha < 0.05, 'gentle start (no pop)');
});

test('dark flash: shuttered pulse is smooth and capped, shape soft then uniform', () => {
  let prev = shutteredFlashAlpha(0, true, 90, 100, 'strobe');
  let maxJump = 0;
  let maxRaw = 0;
  let maxJumpRaw = 0;
  let prevRaw = computeContinuousFlashAlpha(0, true, 90, 100, 'strobe');
  for (let t = 1 / 30; t < 2; t += 1 / 30) {
    const v = shutteredFlashAlpha(t, true, 90, 100, 'strobe');
    const r = computeContinuousFlashAlpha(t, true, 90, 100, 'strobe');
    assert.ok(v >= 0 && v <= 0.98);
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    maxJumpRaw = Math.max(maxJumpRaw, Math.abs(r - prevRaw));
    maxRaw = Math.max(maxRaw, r);
    prev = v;
    prevRaw = r;
  }
  assert.ok(maxJump <= maxJumpRaw + 1e-9, `shutter never makes it jumpier (${maxJump} vs ${maxJumpRaw})`);
  assert.equal(shutteredFlashAlpha(1, false, 90, 60, 'strobe'), 0);
  // shape: light flash a little lighter in the middle, deep flash uniform, never above `a`
  assert.ok(flashShape(0.3, 0) < flashShape(0.3, 1));
  assert.ok(Math.abs(flashShape(0.98, 0) - flashShape(0.98, 1)) < 0.01);
  for (const a of [0.1, 0.5, 0.9]) for (const r of [0, 0.5, 1]) assert.ok(flashShape(a, r) <= a + 1e-12);
});

test('shuffle bag: every item once per round, never twice in a row', () => {
  for (const n of [2, 3, 5, 8]) {
    let prev = -1;
    for (let g = 0; g < n * 6; g++) {
      const i = shuffledIndex(g, n, 3);
      assert.ok(i >= 0 && i < n);
      assert.notEqual(i, prev, `n=${n} g=${g}`);
      prev = i;
    }
    for (let r = 0; r < 4; r++) {
      const round = Array.from({ length: n }, (_, k) => shuffledIndex(r * n + k, n, 3)).sort((a, b) => a - b);
      assert.deepEqual(round, Array.from({ length: n }, (_, k) => k));
    }
  }
  assert.equal(shuffledIndex(4, 5, 1), shuffledIndex(4, 5, 1), 'deterministic');
  const orders = new Set(Array.from({ length: 6 }, (_, r) => Array.from({ length: 5 }, (_, k) => shuffledIndex(r * 5 + k, 5, 3)).join('')));
  assert.ok(orders.size > 1, 'a fresh order each round');
});

test('ilham v1: photos change in a shuffled order, camera drifts organically, intensity slider scales it', () => {
  const lines = Array.from({ length: 24 }, (_, i) => mk(`l${i}`, 'one two three', i * 2));
  const segs = computeZoomTimeline(lines, 4, 50);
  const photos = segs.filter((s, i) => i === 0 || s.cut).map((s) => s.photo);
  for (let i = 1; i < photos.length; i++) assert.notEqual(photos[i], photos[i - 1]);
  assert.notDeepEqual(photos.slice(0, 8), [0, 1, 2, 3, 0, 1, 2, 3], 'not the old fixed cycle');
  // organic drift: continuous and non-repeating
  for (let t = 0; t < 20; t += 1 / 30) {
    const a = organicDrift(t);
    const b = organicDrift(t + 1 / 30);
    assert.ok(Math.abs(a.dx - b.dx) < 0.005 && Math.abs(a.rot - b.rot) < 0.002);
  }
  assert.notDeepEqual(organicDrift(3), organicDrift(3 + 23));
  const seg = segs[3];
  const t = (seg.start + seg.end) / 2;
  const still = computeZoomCam(seg, t, 50, 4 / 3, false, 0);
  assert.ok(still.zoom <= 1.0201 && still.dx === 0 && still.dy === 0 && still.rot === 0, 'intensity 0 = still');
  const def = computeZoomCam(seg, t, 50, 4 / 3, false, 1);
  const strong = computeZoomCam(seg, t, 50, 4 / 3, false, 2);
  assert.ok(Math.abs(strong.dx) > Math.abs(def.dx) && Math.abs(strong.rot) > Math.abs(def.rot));
  // segments reach different depths
  const highs = new Set(segs.filter((s) => s.kind === 'in').map((s) => (s.z1 ?? 0).toFixed(3)));
  assert.ok(highs.size > 2);
});

test('ilham v2: editable text colours, in order or random without repeats; eased white flash', () => {
  const list = ['#111111', '#222222', '#333333'];
  assert.equal(ilhamV2Accent(0, true, '#FFFFFF', list), '#111111');
  assert.equal(ilhamV2Accent(2, true, '#FFFFFF', list), '#222222');
  assert.equal(ilhamV2Accent(6, true, '#FFFFFF', list), '#111111');
  assert.equal(ilhamV2Accent(3, false, '#ABCDEF', list), '#ABCDEF');
  let prev = -1;
  for (let g = 0; g < 30; g++) {
    const i = ilhamV2ColorIndex(g, 3, 'random');
    assert.notEqual(i, prev);
    prev = i;
  }
  assert.equal(ilhamV2Accent(0, true, '#FFFFFF', []), ILHAM_V2_PALETTE[0], 'empty list falls back');
  // settings: list normalised, order kept
  const s = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 50, textColors: ['#ff0000', 'nope', '#00ff00'], colorOrder: 'random' } as never });
  assert.deepEqual(s.textColors, ['#FF0000', '#00FF00']);
  assert.equal(s.colorOrder, 'random');
  assert.deepEqual(normalizeColorList([], ['#000000']), ['#000000']);
  // flash: 0 before, eases in, eases out at the phrase end
  assert.equal(ilhamV2FlashMix(ILHAM_V2_FLASH_AT - 0.01, 2, true), 0);
  const mid = ilhamV2FlashMix(ILHAM_V2_FLASH_AT + 0.05, 2, true);
  assert.ok(mid > 0.05 && mid < 0.95, 'not a hard cut');
  assert.equal(ilhamV2FlashMix(1, 2, true), 1);
  assert.ok(ilhamV2FlashMix(1, 0.05, true) < 0.5);
  assert.equal(ilhamV2FlashMix(1, 2, false), 0);
  for (let a = 0; a < 1; a += 1 / 60) assert.ok(Math.abs(ilhamV2FlashMix(a + 1 / 60, 3, true) - ilhamV2FlashMix(a, 3, true)) < 0.3);
});

test('colour combos map onto the fx styles', () => {
  const p = fxColorComboPatch('riri-v2', '#0E1C36', '#F7EFE0');
  assert.equal(p.textColor, '#F7EFE0');
  assert.equal(p.bgColor, '#0E1C36');
  assert.ok(p.accentColor && p.accentColor !== '#0E1C36' && p.accentColor !== '#F7EFE0');
  const q = fxColorComboPatch('ilham-v2', '#330704', '#F8DB9B');
  assert.deepEqual(q, { textColor: '#F8DB9B', bgColor: '#330704' });
  const st = ilhamFxSettings({ animationStyle: 'riri-v2', ilhamFx: { bgColor: '#0e1c36' } as never });
  assert.equal(st.bgColor, '#0E1C36');
  assert.equal(ilhamFxSettings({ animationStyle: 'riri-v2' }).bgColor, '');
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1', ilhamFx: { bgMotion: 80 } as never }).bgMotion, 80);
});
