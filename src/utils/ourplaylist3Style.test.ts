/**
 * ourplaylist v3 rules (utils/ourplaylist3Style.ts): defaults and clamping, the fade, the turning
 * outline gap, the card wipe, the typed handle choreography, the lyric plan and the bar layouts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OP3,
  OP3_CARD_GRADIENT,
  OP3_PALETTES,
  OURPLAYLIST3_DEFAULTS,
  OURPLAYLIST3_VERSION,
  op3ActiveLyric,
  op3CardBars,
  op3CardGray,
  op3Fade,
  op3HandleAt,
  op3LyricPlan,
  op3CoverVideoId,
  op3MediaIdsIn,
  op3PhotoIds,
  op3OutlineGapStart,
  op3PaletteId,
  op3PalettePatch,
  op3SweepProgress,
  op3Unit,
  op3WaveBars,
  ourplaylist3FontLoads,
  ourplaylist3ResetToReference,
  ourplaylist3Settings,
} from './ourplaylist3Style';

test('defaults: the reference look, handle blank', () => {
  const s = ourplaylist3Settings({});
  assert.deepEqual(s, OURPLAYLIST3_DEFAULTS);
  assert.equal(s.v, OURPLAYLIST3_VERSION);
  assert.equal(s.bg, '#0a0a0a');
  assert.equal(s.handleText, '', 'the handle is never prefilled');
  assert.equal(s.lyricPos, 'band');
  assert.equal(s.lyricReveal, 'word');
  assert.equal(s.sweepDir, 'ltr');
  assert.equal(s.coverOutlineOn && s.pauseGlyphOn && s.sweepOn && s.handleOn, true);
  assert.equal(ourplaylist3Settings(null).coverY, 131.5);
});

test('settings: partial saves fill in, bad values clamp, reset keeps the handle text', () => {
  const s = ourplaylist3Settings({ ourplaylist3: { coverSize: 9999, outlineGap: -5, lyricReveal: 'bogus' as never, sweepDir: 'rtl', handleText: '@me', bg: 'red' } });
  assert.equal(s.coverSize, 140);
  assert.equal(s.outlineGap, 0);
  assert.equal(s.lyricReveal, 'word');
  assert.equal(s.sweepDir, 'rtl');
  assert.equal(s.handleText, '@me');
  assert.equal(s.bg, '#0a0a0a', 'a bad colour falls back to the default');
  assert.equal(s.titleSize, OURPLAYLIST3_DEFAULTS.titleSize);
  const r = ourplaylist3ResetToReference({ ...s, coverY: 180, outlineGap: 60 });
  assert.equal(r.coverY, 131.5);
  assert.equal(r.outlineGap, 24.5);
  assert.equal(r.handleText, '@me');
  assert.equal(r.sweepDir, 'ltr');
});

test('fade: in over 0.52 s, out over the last 0.6 s', () => {
  assert.equal(op3Fade(0, 25.8, 0.52, 0.6), 0);
  assert.ok(Math.abs(op3Fade(0.26, 25.8, 0.52, 0.6) - Math.pow(0.5, 1.35)) < 1e-9);
  assert.equal(op3Fade(0.52, 25.8, 0.52, 0.6), 1);
  assert.equal(op3Fade(12, 25.8, 0.52, 0.6), 1);
  assert.ok(Math.abs(op3Fade(25.5, 25.8, 0.52, 0.6) - 0.5) < 1e-9);
  assert.equal(op3Fade(25.8, 25.8, 0.52, 0.6), 0);
  assert.equal(op3Fade(1, 10, 0, 0), 1);
});

test('outline gap: starts at 60 % of the perimeter and turns clockwise every 2 s', () => {
  assert.ok(Math.abs(op3OutlineGapStart(0, 2) - 0.6) < 1e-9);
  assert.ok(Math.abs(op3OutlineGapStart(0.5, 2) - 0.85) < 1e-9);
  assert.ok(Math.abs(op3OutlineGapStart(1, 2) - 0.1) < 1e-9, 'wraps at one full turn');
  assert.ok(Math.abs(op3OutlineGapStart(3.3, 0) - 0.6) < 1e-9, 'spin 0 keeps it still');
  assert.equal(OP3.coverOutlineGap, 24.5);
});

test('card wipe: 2 % -> 92 % across the clip at speed 100', () => {
  const s = OURPLAYLIST3_DEFAULTS;
  assert.ok(Math.abs(op3SweepProgress(0, 25.8, s) - 0.02) < 1e-9);
  assert.ok(Math.abs(op3SweepProgress(25.8, 25.8, s) - 0.92) < 1e-9);
  assert.ok(Math.abs(op3SweepProgress(12.9, 25.8, s) - 0.47) < 1e-9);
  assert.equal(op3SweepProgress(10, 25.8, { ...s, sweepOn: false }), 0);
  assert.equal(op3SweepProgress(10, 25.8, { ...s, sweepSpeed: 300 }), 1, 'clamped at the end');
  assert.ok(Math.abs(op3SweepProgress(25.8, 25.8, { ...s, sweepDir: 'rtl' }) - 0.08) < 1e-9);
});

test('handle: caret, type, hold, wipe from the left, caret alone, gone', () => {
  const s = { ...OURPLAYLIST3_DEFAULTS, handleText: '@me' };
  assert.equal(op3HandleAt(0, s), null, 'nothing before the start');
  assert.equal(op3HandleAt(4.5, s)?.text, '');
  assert.equal(op3HandleAt(4.5, s)?.caret, true);
  // typing starts at 4.5 + 0.9 = 5.4, one char every 0.07 s
  assert.equal(op3HandleAt(5.41, s)?.text, '@');
  assert.equal(op3HandleAt(5.49, s)?.text, '@m');
  assert.equal(op3HandleAt(5.56, s)?.text, '@me');
  assert.equal(op3HandleAt(6.0, s)?.text, '@me');
  assert.equal(op3HandleAt(6.0, s)?.wipe, 0);
  // typing ends at 5.61; hold 2.6 -> wipe starts 8.21, ends 8.91
  const mid = op3HandleAt(8.56, s);
  assert.ok(mid && Math.abs(mid.wipe - 0.5) < 1e-6);
  assert.equal(mid?.text, '@me');
  const after = op3HandleAt(9.2, s);
  assert.equal(after?.text, '@me');
  assert.equal(after?.wipe, 1);
  assert.ok(after?.caret !== undefined);
  assert.equal(op3HandleAt(9.7, s), null, 'gone 0.7 s after the wipe');
  assert.equal(op3HandleAt(6, { ...s, handleText: '' }), null, 'blank text draws nothing');
  assert.equal(op3HandleAt(6, { ...s, handleOn: false }), null);
  // the caret blinks when not typing (on 55 % of its 1 s period)
  const blinking = { ...s, handleText: '@me', handleStart: 0, handleLead: 5 };
  assert.equal(op3HandleAt(0.2, blinking)?.caret, true);
  assert.equal(op3HandleAt(0.8, blinking)?.caret, false);
  assert.equal(op3HandleAt(0.2, { ...blinking, handleCursor: false })?.caret, false);
});

const LYRICS: LyricLine[] = [
  { id: 'l1', start: 1, end: 3, text: 'Love me', words: [{ text: 'Love', start: 1, end: 2 }, { text: 'me', start: 2, end: 3 }] },
  { id: 'l2', start: 3.2, end: 5, text: 'hold me tight', words: [] },
];

test('lyrics: plan splits words, active line is karaoke word by word', () => {
  const plan = op3LyricPlan(LYRICS);
  assert.equal(plan.length, 2);
  assert.deepEqual(plan[0].words.map((w) => w.text), ['Love', 'me']);
  assert.deepEqual(plan[1].words.map((w) => w.text), ['hold', 'me', 'tight']);
  assert.ok(plan[1].words.every((w, i, a) => w.start >= 3.2 && w.end <= 5 && (i === 0 || w.start >= a[i - 1].end - 1e-9)));
  assert.equal(op3LyricPlan([{ id: 'l3', start: 0, end: 1, text: '   ', words: [] }]).length, 0);

  const s = OURPLAYLIST3_DEFAULTS;
  assert.equal(op3ActiveLyric(plan, 0.5, s), null);
  const a = op3ActiveLyric(plan, 1.5, s);
  assert.equal(a?.index, 0);
  assert.deepEqual(a?.words.map((w) => w.on), [true, false]);
  assert.deepEqual(a?.words.map((w) => w.now), [true, false]);
  const b = op3ActiveLyric(plan, 2.5, s);
  assert.deepEqual(b?.words.map((w) => w.on), [true, true]);
  assert.deepEqual(b?.words.map((w) => w.now), [false, true]);
  // line reveal turns every word on at once
  const l = op3ActiveLyric(plan, 1.2, { ...s, lyricReveal: 'line' });
  assert.deepEqual(l?.words.map((w) => w.on), [true, true]);
  // held a moment after the last word (0.3 s), then gone
  assert.ok(op3ActiveLyric(plan, 5.2, s));
  assert.equal(op3ActiveLyric(plan, 5.4, s), null);
});

test('bars: 42 alternating outer bars; card bars with the dark sliver and dark bar 8', () => {
  const w = op3WaveBars(42, 100);
  assert.equal(w.length, 42);
  assert.equal(w[0].h, OP3.waveTall);
  assert.equal(w[1].h, OP3.waveShort);
  assert.equal(w[0].w, 12);
  assert.equal(w[1].w, 11);
  assert.ok(Math.abs(w[41].dx - (OP3.waveX0 + 41 * OP3.wavePitch)) < 1e-9);
  assert.ok(Math.abs(w[41].dx - 566.18) < 0.01, 'the reference bars span -560.5 .. 566.2');
  assert.equal(op3WaveBars(42, 50)[0].h, 23);

  const c = op3CardBars(14, 100);
  assert.equal(c.length, 15, 'the sliver plus 14 bars');
  assert.equal(c[0].dark, true);
  assert.equal(c[0].dx, OP3.cardSliverX);
  const darks = c.filter((b) => b.dark).map((b) => b.dx);
  assert.equal(darks.length, 2);
  assert.ok(Math.abs(darks[1] - (OP3.cardBarX0 + 8 * OP3.cardBarPitch)) < 1e-9);
  assert.equal(c[1].h, OP3.cardBarTall);
  assert.equal(c[2].h, OP3.cardBarShort);
  assert.equal(op3CardBars(14, 100).filter((b) => !b.dark).length, 13);
  // thickness: % of the reference bar width
  assert.equal(op3WaveBars(42, 100, 200)[0].w, 24);
  assert.equal(op3WaveBars(42, 100, 50)[1].w, 5.5);
  assert.equal(op3CardBars(14, 100, 150)[1].w, OP3.cardBarW * 1.5);
  assert.equal(op3CardBars(14, 100, 150)[0].w, OP3.cardBarW * 1.5, 'the dark sliver scales too');
});

test('cover upload settings: ids clamp to strings, kept on reset, and feed the photo / video plans', () => {
  const s = ourplaylist3Settings({ ourplaylist3: { coverImageId: 'photo_1', coverVideoId: 123 as never } });
  assert.equal(s.coverImageId, 'photo_1');
  assert.equal(s.coverVideoId, '', 'a non-string id falls back to empty');
  assert.equal(ourplaylist3Settings({}).coverImageId, '');
  const r = ourplaylist3ResetToReference({ ...s, coverVideoId: 'bgmedia_2', waveWidth: 180 });
  assert.equal(r.coverImageId, 'photo_1');
  assert.equal(r.coverVideoId, 'bgmedia_2');
  assert.equal(r.waveWidth, 100, 'line sizes reset to the reference');
  const st = { animationStyle: 'ourplaylist-v3' as const, backgroundPhotoIds: ['bg1'], ourplaylist3: { coverImageId: 'photo_1', coverVideoId: 'bgmedia_2' } };
  assert.deepEqual(op3PhotoIds(st), ['photo_1'], 'the uploaded cover photo wins over background photos');
  assert.deepEqual(op3PhotoIds({ animationStyle: 'ourplaylist-v3', backgroundPhotoIds: ['bg1'] }), ['bg1'], 'no cover: background photos');
  assert.deepEqual(op3PhotoIds({ animationStyle: 'ilham-v5', backgroundPhotoIds: ['bg1'] }), []);
  assert.equal(op3CoverVideoId(st), 'bgmedia_2');
  assert.equal(op3CoverVideoId({ animationStyle: 'ilham-v5' }), '');
  assert.deepEqual(op3MediaIdsIn(st).sort(), ['bgmedia_2', 'photo_1']);
  assert.deepEqual(op3MediaIdsIn({ ourplaylist3: { coverVideoId: 'bgmedia_3' } }), ['bgmedia_3']);
});

test('line size settings clamp: height 20-180 %, thickness 40-250 %', () => {
  const s = ourplaylist3Settings({ ourplaylist3: { waveScale: 999, cardBarScale: 1, waveWidth: 10, cardBarWidth: 999 } });
  assert.equal(s.waveScale, 180);
  assert.equal(s.cardBarScale, 20);
  assert.equal(s.waveWidth, 40);
  assert.equal(s.cardBarWidth, 250);
  assert.equal(OURPLAYLIST3_DEFAULTS.waveWidth, 100);
  assert.equal(OURPLAYLIST3_DEFAULTS.cardBarWidth, 100);
});

test('card gradient: flat 199 at the left, dip 88, rise 132, 93 at the right', () => {
  assert.equal(op3CardGray(-40), 199);
  assert.equal(op3CardGray(187), 88);
  assert.equal(op3CardGray(267), 132);
  assert.equal(op3CardGray(400), 93);
  assert.ok(op3CardGray(100) > op3CardGray(187), 'falls from left to the dip');
  assert.ok(op3CardGray(230) > op3CardGray(187), 'rises after the dip');
  assert.equal(op3CardGray(OP3_CARD_GRADIENT[OP3_CARD_GRADIENT.length - 1][0]), 93);
});

test('unit scale, font loads and colour palettes', () => {
  assert.equal(op3Unit(720), 1);
  assert.equal(op3Unit(1080), 1.5);
  assert.deepEqual(ourplaylist3FontLoads({ animationStyle: 'ourplaylist-v3' }), ['400 48px "Onest"', '600 48px "Onest"', '700 48px "Onest"']);
  assert.deepEqual(ourplaylist3FontLoads({ animationStyle: 'ilham-v5' }), []);
  assert.ok(OP3_PALETTES.length >= 8);
  assert.equal(new Set(OP3_PALETTES.map((p) => p.id)).size, OP3_PALETTES.length);
  for (const p of OP3_PALETTES) for (const c of [p.bg, p.title, p.artist, p.lyric, p.handle]) assert.match(c, /^#[0-9a-f]{6}$/i);
  assert.equal(op3PaletteId(OURPLAYLIST3_DEFAULTS), 'midnight');
  assert.equal(op3PaletteId({ ...OURPLAYLIST3_DEFAULTS, bg: '#123456' }), 'custom');
  const p = OP3_PALETTES[1];
  assert.deepEqual(op3PalettePatch(p), { bg: p.bg, titleColor: p.title, artistColor: p.artist, lyricColor: p.lyric, handleColor: p.handle });
});
