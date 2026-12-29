/**
 * ourplaylist v4 pure logic: settings (defaults, clamping, reload no-op), word-by-word fade, hard
 * line cuts, the end fade, the handle's typing loop at the reference times, and the font loads.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OURPLAYLIST4_DEFAULTS,
  OURPLAYLIST4_FONTS,
  OURPLAYLIST4_GEOM,
  OURPLAYLIST4_SPEC,
  OURPLAYLIST4_VERSION,
  ourplaylist4Case,
  ourplaylist4EndFade,
  ourplaylist4Face,
  ourplaylist4FontLoads,
  ourplaylist4ResetToReference,
  ourplaylist4SegAt,
  ourplaylist4Settings,
  ourplaylist4Unit,
  ourplaylist4WordAlpha,
  ourplaylist4WmState,
  planOurplaylist4,
} from './ourplaylist4Style';

const style = (o: Partial<LyricStyleConfig> = {}): LyricStyleConfig => ({ animationStyle: 'ourplaylist-v4', ...o } as LyricStyleConfig);

test('defaults: the reference look (Inter 400 squeezed to 57 %, 0.28 s word fades, hard cuts, dark grey video, typing handle)', () => {
  const s = ourplaylist4Settings(style());
  assert.deepEqual(s, OURPLAYLIST4_DEFAULTS);
  assert.equal(s.v, OURPLAYLIST4_VERSION);
  assert.equal(s.font, 'inter');
  assert.equal(s.letterWidth, 57);
  assert.equal(s.fadeSec, 0.28);
  assert.equal(s.wordByWord, true);
  assert.equal(s.lineChange, 'cut');
  assert.equal(s.textCase, 'asis');
  assert.equal(s.glow, 35);
  assert.equal(s.bgGrey, true);
  assert.equal(s.bgDim, 70);
  assert.equal(s.bgContrast, 115);
  assert.equal(s.bgBlur, 2.5);
  assert.equal(s.bgBloom, 45);
  assert.equal(s.vignette, 45);
  assert.equal(s.bg, '#0A0A0A');
  assert.equal(s.wmAnim, 'type');
  assert.equal(s.wmCursor, true);
  assert.equal(s.wmY, 94.9);
  assert.equal(s.wmCycleSec, 15.08);
  assert.equal(s.wmStartSec, 0.13);
  assert.equal(s.wmTypeSec, 0.66);
  assert.equal(s.wmHoldSec, 0.72);
  assert.equal(s.wmHoldTextSec, 1.28);
  // The handle text is blank by default: never prefill a handle.
  assert.equal(s.wmText, '');
});

test('settings: missing / broken fields fall back to the defaults, numbers clamp to the slider ranges, reload is a no-op', () => {
  const bad = ourplaylist4Settings(style({ ourplaylist4: { textSize: 9999, bgBlur: -5, fadeSec: 'x', bg: 'red', font: 'Comic', textCase: 'weird', lineChange: 'nope', wmAnim: 'nope', glow: NaN, wmText: 42, wmShow: 'yes' } as never }));
  assert.equal(bad.textSize, OURPLAYLIST4_SPEC.textSize.max);
  assert.equal(bad.bgBlur, OURPLAYLIST4_SPEC.bgBlur.min);
  assert.equal(bad.fadeSec, OURPLAYLIST4_DEFAULTS.fadeSec);
  assert.equal(bad.glow, OURPLAYLIST4_DEFAULTS.glow);
  assert.equal(bad.bg, OURPLAYLIST4_DEFAULTS.bg);
  assert.equal(bad.font, 'inter');
  assert.equal(bad.textCase, 'asis');
  assert.equal(bad.lineChange, 'cut');
  assert.equal(bad.wmAnim, 'type');
  assert.equal(bad.wmText, '');
  assert.equal(bad.wmShow, true);
  // a valid value survives, a reload changes nothing
  const ok = ourplaylist4Settings(style({ ourplaylist4: { text: '#ffcc00', textSize: 140, font: 'custom:My Font', wmText: '@me', wmAnim: 'static' } }));
  assert.equal(ok.text, '#FFCC00');
  assert.equal(ok.textSize, 140);
  assert.equal(ok.font, 'custom:My Font');
  assert.equal(ok.wmText, '@me');
  assert.equal(ok.wmAnim, 'static');
  assert.deepEqual(ourplaylist4Settings(style({ ourplaylist4: ok })), ok);
  // every slider has a sane range
  for (const [k, sp] of Object.entries(OURPLAYLIST4_SPEC)) assert.ok(sp.min < sp.max && sp.step > 0 && OURPLAYLIST4_DEFAULTS[k as keyof typeof OURPLAYLIST4_DEFAULTS] !== undefined, k);
});

test('reset to reference restores every look setting but keeps the user\'s own handle text', () => {
  const r = ourplaylist4ResetToReference({ ...OURPLAYLIST4_DEFAULTS, textSize: 200, glow: 0, bgGrey: false, wmText: '@mine', wmAnim: 'static' });
  assert.equal(r.textSize, 100);
  assert.equal(r.glow, 35);
  assert.equal(r.bgGrey, true);
  assert.equal(r.wmAnim, 'type');
  assert.equal(r.wmText, '@mine');
});

test('case: as written by default, lower / CAPITALS on request', () => {
  assert.equal(ourplaylist4Case("I don't need no fake love", 'asis'), "I don't need no fake love");
  assert.equal(ourplaylist4Case("I Don't", 'lower'), "i don't");
  assert.equal(ourplaylist4Case("I Don't", 'upper'), "I DON'T");
});

test('faces: Inter is the reference face, custom fonts are quoted safely', () => {
  assert.equal(OURPLAYLIST4_FONTS[0].id, 'inter');
  assert.match(ourplaylist4Face('inter').family, /^"Inter"/);
  assert.equal(ourplaylist4Face('nope').family, ourplaylist4Face('inter').family);
  assert.equal(ourplaylist4Face('custom:My "Font"').family, '"My Font", "Inter", sans-serif');
});

test('word fade: linear 0 -> 1 over fadeSec from the word\'s own start, no move; whole line together when word by word is off', () => {
  const s = { fadeSec: 0.28, wordByWord: true };
  assert.equal(ourplaylist4WordAlpha(1.0, 1.0, 1.0, s), 0);
  assert.ok(Math.abs(ourplaylist4WordAlpha(1.14, 1.0, 1.0, s) - 0.5) < 1e-9);
  assert.equal(ourplaylist4WordAlpha(1.28, 1.0, 1.0, s), 1);
  assert.equal(ourplaylist4WordAlpha(5, 1.0, 1.0, s), 1);
  assert.equal(ourplaylist4WordAlpha(0.9, 1.0, 0.5, s), 0, 'before its own start');
  // word by word off: every word follows the line's start
  const w = { fadeSec: 0.28, wordByWord: false };
  assert.ok(Math.abs(ourplaylist4WordAlpha(0.64, 2.0, 0.5, w) - 0.5) < 1e-9);
  assert.equal(ourplaylist4WordAlpha(1.2, 2.0, 0.5, w), 1);
  // zero fade: visible from its start on
  assert.equal(ourplaylist4WordAlpha(1.0, 1.0, 1.0, { fadeSec: 0, wordByWord: true }), 1);
});

test('plan: words keep their own starts, a line stays until the next line\'s first word (hard cut, no gap), the last line until the clip ends', () => {
  const lines: LyricLine[] = [
    { id: 'l1', start: 0.8, end: 2.4, text: "I don't need no fake love", words: [
      { text: "I", start: 0.8, end: 0.9 },
      { text: "don't", start: 0.98, end: 1.2 },
      { text: 'need', start: 1.3, end: 1.5 },
      { text: 'no', start: 1.6, end: 1.7 },
      { text: 'fake', start: 1.75, end: 2.0 },
      { text: 'love', start: 2.02, end: 2.4 },
    ] },
    { id: 'l2', start: 2.9, end: 5.0, text: 'second line', words: [
      { text: 'second', start: 2.9, end: 3.4 },
      { text: 'line', start: 3.6, end: 5.0 },
    ] },
    // no word timings: words spread evenly over the line
    { id: 'l3', start: 5.5, end: 7.5, text: 'three plain words', words: [] },
  ];
  const segs = planOurplaylist4(lines, 21.96);
  assert.equal(segs.length, 3);
  assert.equal(segs[0].start, 0.8);
  assert.equal(segs[0].until, 2.9, 'hard cut at the next line\'s first word');
  assert.equal(segs[1].until, 5.5);
  assert.equal(segs[2].until, 21.96, 'last line stays until the clip ends');
  assert.deepEqual(segs[2].words.map((w) => w.text), ['three', 'plain', 'words']);
  assert.ok(Math.abs(segs[2].words[1].start - 6.1667) < 0.01);
  // the line on screen: the last one that has started, none before the first
  assert.equal(ourplaylist4SegAt(segs, 0.5), -1);
  assert.equal(ourplaylist4SegAt(segs, 0.8), 0);
  assert.equal(ourplaylist4SegAt(segs, 2.89), 0);
  assert.equal(ourplaylist4SegAt(segs, 2.9), 1);
  assert.equal(ourplaylist4SegAt(segs, 20), 2);
  // a single line with no duration still gets a sensible hold
  const one = planOurplaylist4([{ id: 'o1', start: 0, end: 1, text: 'hi', words: [] }], 0);
  assert.ok(one[0].until > 1);
  assert.deepEqual(planOurplaylist4([], 10), []);
});

test('end fade: the last line fades out over 0.2 s finishing 0.3 s before the clip ends (21.47 -> 21.66 in 21.96 s)', () => {
  const s = { endFade: true, endFadeSec: 0.2 };
  assert.equal(ourplaylist4EndFade(20, 21.96, s), 1);
  assert.equal(ourplaylist4EndFade(21.46, 21.96, s), 1);
  assert.ok(ourplaylist4EndFade(21.47, 21.96, s) > 0.9, 'the fade starts right at the measured 21.47 s');
  assert.ok(Math.abs(ourplaylist4EndFade(21.56, 21.96, s) - 0.5) < 1e-6);
  assert.equal(ourplaylist4EndFade(21.66, 21.96, s), 0);
  assert.equal(ourplaylist4EndFade(21.9, 21.96, s), 0);
  assert.equal(ourplaylist4EndFade(21.9, 21.96, { endFade: false, endFadeSec: 0.2 }), 1, 'off: stays on screen');
  assert.equal(ourplaylist4EndFade(21.9, 0, s), 1, 'no duration known');
});

test('handle: the typing loop matches the measured reference phases (t0 0.13 s, loop 15.08 s, type 0.66 s)', () => {
  const s = { ...OURPLAYLIST4_DEFAULTS };
  const textW = 5.96;
  // before the first loop: nothing
  assert.deepEqual(ourplaylist4WmState(0.05, s, textW), { wipe: null, cursor: null });
  // grow (0.13 -> ~1.0): cursor left of the text, growing from the top
  const g0 = ourplaylist4WmState(0.13, s, textW);
  assert.equal(g0.wipe, null);
  assert.ok(g0.cursor && g0.cursor.h < 0.05 && Math.abs(g0.cursor.x + OURPLAYLIST4_GEOM.wmGapLeft) < 1e-9);
  const g1 = ourplaylist4WmState(0.13 + 0.66 * 1.32 * 0.9, s, textW);
  assert.ok(g1.cursor && g1.cursor.h > 0.9);
  // type on (after grow + slide ~1.0 s -> ~1.62 s): the text wipes on left to right, cursor on the front
  const t0 = 0.13 + 0.66 * 1.32 + 0.66 * 0.15;
  const ty = ourplaylist4WmState(t0 + 0.66 * 0.94 * 0.5, s, textW);
  assert.ok(ty.wipe && Math.abs(ty.wipe[0]) < 1e-9 && Math.abs(ty.wipe[1] - 0.5) < 1e-6);
  assert.ok(ty.cursor && Math.abs(ty.cursor.x - 0.5 * textW) < 1e-6);
  // fully typed + settled (t0 + 0.94x + 0.2x): full text, cursor after it
  const done = t0 + 0.66 * (0.94 + 0.2) + 0.05;
  const full = ourplaylist4WmState(done, s, textW);
  assert.deepEqual(full.wipe, [0, 1]);
  assert.ok(full.cursor && Math.abs(full.cursor.x - (textW + OURPLAYLIST4_GEOM.wmGapRight)) < 1e-6 && full.cursor.h === 1);
  // hold with cursor 0.72 s, then hold the text alone 1.28 s
  const holdEnd = t0 + 0.66 * (0.94 + 0.2) + 0.72;
  assert.ok(ourplaylist4WmState(holdEnd - 0.02, s, textW).cursor);
  const alone = ourplaylist4WmState(holdEnd + 0.02, s, textW);
  assert.deepEqual(alone.wipe, [0, 1]);
  assert.equal(alone.cursor, null);
  const aloneEnd = holdEnd + 1.28;
  assert.deepEqual(ourplaylist4WmState(aloneEnd - 0.02, s, textW).wipe, [0, 1]);
  // wipe away from the left (1.14 x 0.66 s), then rest until the next loop
  const del = ourplaylist4WmState(aloneEnd + 0.66 * 1.14 * 0.5, s, textW);
  assert.ok(del.wipe && Math.abs(del.wipe[0] - 0.5) < 1e-6 && del.wipe[1] === 1 && del.cursor === null);
  // the bar returns at its rest place, then shrinks to nothing over 0.9 s
  const delEnd = aloneEnd + 0.66 * 1.14;
  const back = ourplaylist4WmState(delEnd + 0.05, s, textW);
  assert.equal(back.wipe, null);
  assert.ok(back.cursor && Math.abs(back.cursor.x - (textW + OURPLAYLIST4_GEOM.wmGapRight)) < 1e-6 && back.cursor.h > 0.9);
  const mid = ourplaylist4WmState(delEnd + 0.45, s, textW);
  assert.ok(mid.cursor && mid.cursor.h > 0.3 && mid.cursor.h < 0.8);
  assert.deepEqual(ourplaylist4WmState(delEnd + 0.95, s, textW), { wipe: null, cursor: null });
  // rest until the next loop (0.13 + 15.08), which starts with the bar growing again
  assert.deepEqual(ourplaylist4WmState(0.13 + 5.8, s, textW), { wipe: null, cursor: null });
  assert.deepEqual(ourplaylist4WmState(0.13 + 15.08 - 0.05, s, textW), { wipe: null, cursor: null });
  const re = ourplaylist4WmState(0.13 + 15.08 + 0.05, s, textW);
  assert.equal(re.wipe, null);
  assert.ok(re.cursor && re.cursor.h < 0.1, 'the bar starts growing again');
  const next = ourplaylist4WmState(0.13 + 15.08 + 1.3, s, textW);
  assert.ok(next.wipe && next.wipe[1] > 0 && next.wipe[1] < 1, 'second loop types on again');
  // a still handle: full text, cursor resting after it (no animation)
  const still = ourplaylist4WmState(0.5, { ...s, wmAnim: 'static' }, textW);
  assert.deepEqual(still.wipe, [0, 1]);
  assert.ok(still.cursor && still.cursor.h === 1);
  // cursor off: no bar at all, text still types on
  const noBar = ourplaylist4WmState(t0 + 0.66 * 0.94 * 0.5, { ...s, wmCursor: false }, textW);
  assert.ok(noBar.wipe && noBar.wipe[1] > 0.4);
  assert.equal(noBar.cursor, null);
});

test('fonts: Inter 400 is always loaded, the chosen face is added, other styles load nothing', () => {
  assert.deepEqual(ourplaylist4FontLoads(style()), ['400 64px "Inter"']);
  assert.ok(ourplaylist4FontLoads(style({ ourplaylist4: { font: 'arial' } })).includes('400 64px "Cadence Arial"'));
  assert.ok(ourplaylist4FontLoads(style({ ourplaylist4: { font: 'custom:My Font' } })).includes('400 64px "My Font"'));
  assert.deepEqual(ourplaylist4FontLoads({ animationStyle: 'ilham-v5' } as LyricStyleConfig), []);
  assert.deepEqual(ourplaylist4FontLoads(null), []);
});

test('geometry: the size unit is 1 at 1280x720 and follows the height in landscape', () => {
  assert.equal(ourplaylist4Unit(1280, 720), 1);
  assert.equal(ourplaylist4Unit(1920, 1080), 1.5);
  assert.equal(ourplaylist4Unit(720, 1280), 0.5625);
  // Inter cap height 0.7275 em: the reference cap of 74 px is em 101.7
  assert.ok(Math.abs(OURPLAYLIST4_GEOM.em * 0.7275 - 74) < 0.2);
});

test('maxWords: lines are cut into short chunks of 6 words by default, clamped to 2..12', () => {
  assert.equal(ourplaylist4Settings(style()).maxWords, 6);
  assert.equal(OURPLAYLIST4_DEFAULTS.maxWords, 6);
  assert.deepEqual([OURPLAYLIST4_SPEC.maxWords.min, OURPLAYLIST4_SPEC.maxWords.max, OURPLAYLIST4_SPEC.maxWords.step], [2, 12, 1]);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 1 } as never })).maxWords, 2);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 99 } as never })).maxWords, 12);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 4.6 } as never })).maxWords, 5);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 'x' } as never })).maxWords, 6);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 4 } as never })).maxWords, 4);
});
