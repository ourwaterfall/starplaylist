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

test('defaults: the reference look (Inter 400 squeezed to 54.9 %, 0.32 s word fades, hard cuts, plain dark grey video, Deep glow, typing handle)', () => {
  const s = ourplaylist4Settings(style());
  assert.deepEqual(s, OURPLAYLIST4_DEFAULTS);
  assert.equal(s.v, OURPLAYLIST4_VERSION);
  assert.equal(s.font, 'inter');
  assert.equal(s.letterWidth, 54.9);
  assert.equal(s.textX, 50.2);
  assert.equal(s.textY, 50.25);
  assert.equal(s.fadeSec, 0.32);
  assert.equal(s.wordByWord, true);
  assert.equal(s.lineChange, 'cut');
  assert.equal(s.textCase, 'asis');
  assert.equal(s.glow, 0, 'no tight glow (the reference halo is Deep glow)');
  assert.equal(s.bgGrey, true);
  assert.equal(s.bgDim, 0, 'the video is only turned black & white, not darkened');
  assert.equal(s.bgContrast, 100);
  assert.equal(s.bgBlur, 0);
  assert.equal(s.bgBloom, 0);
  assert.equal(s.vignette, 0);
  assert.equal(s.bg, '#0A0A0A');
  assert.equal(s.wmAnim, 'type');
  assert.equal(s.wmCursor, true);
  assert.equal(s.wmY, 95.05);
  assert.equal(s.wmCycleSec, 15.06);
  assert.equal(s.wmStartSec, 0.13);
  assert.equal(s.wmTypeSec, 0.66);
  assert.equal(s.wmHoldSec, 0, 'the cursor shrinks away as soon as it settles');
  assert.equal(s.wmHoldTextSec, 1.31);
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
  const r = ourplaylist4ResetToReference({ ...OURPLAYLIST4_DEFAULTS, textSize: 200, glow: 40, bgGrey: false, wmText: '@mine', wmAnim: 'static' });
  assert.equal(r.textSize, 100);
  assert.equal(r.glow, 0);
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

test('handle: the typing loop matches the measured reference phases (t0 0.13 s, loop 15.06 s, type 0.66 s)', () => {
  const s = { ...OURPLAYLIST4_DEFAULTS };
  const G = OURPLAYLIST4_GEOM;
  const textW = 5.96;
  const type = s.wmTypeSec;
  const t0 = s.wmStartSec;
  const restX = textW + G.wmGapRight;
  const restTop = G.wmBarTop;
  const liftedTop = restTop - 0.17;
  const near = (a: number, b: number, what: string, tol = 1e-6) => {
    assert.ok(Math.abs(a - b) < tol, `${what}: ${a} vs ${b}`);
    return true;
  };
  const smooth = (u: number) => u * u * (3 - 2 * u);
  // phase starts, all timed off wmTypeSec (the reference timings)
  const aType = t0 + type * (1.29 + 0.175);
  const aSettle = aType + type * 0.985;
  const aShrink = aSettle + type * 0.3 + s.wmHoldSec;
  const aHoldText = aShrink + type * 0.94;
  const aDel = aHoldText + s.wmHoldTextSec;
  const aBack = aDel + type * 1.16;
  const aBackShrink = aBack + type * 0.27;
  const aEnd = aBackShrink + type * 1.03;
  assert.ok(aEnd < t0 + s.wmCycleSec, 'the whole loop fits in one cycle');
  // before the first loop: nothing
  assert.deepEqual(ourplaylist4WmState(0.05, s, textW), { wipe: null, cursor: null });
  // grow (1.29 x type): the bar hangs from its lifted top and grows down, left of the text
  const g0 = ourplaylist4WmState(t0, s, textW);
  assert.equal(g0.wipe, null);
  assert.ok(g0.cursor && near(g0.cursor.top, liftedTop, 'grow start top') && near(g0.cursor.h, 0.17, 'grow start h') && near(g0.cursor.x, -G.wmGapLeft, 'grow start x'));
  const g1 = ourplaylist4WmState(t0 + type * 1.29 * 0.5, s, textW);
  assert.ok(g1.cursor && near(g1.cursor.h, 0.17 * 0.5 + G.wmBarH * 0.5, 'grow half h') && near(g1.cursor.top + g1.cursor.h, restTop + (restTop + G.wmBarH - restTop) * 0.5, 'bottom falls linearly'));
  // slide (0.175 x type): full bar at its rest height slides from the left gap to the text start
  const sl = ourplaylist4WmState(aType - type * 0.175 * 0.5, s, textW);
  assert.equal(sl.wipe, null);
  assert.ok(sl.cursor && near(sl.cursor.x, -G.wmGapLeft * 0.5, 'slide half x') && sl.cursor.top === restTop && sl.cursor.h === G.wmBarH);
  // type on (0.985 x type): the text wipes on left to right (ease-out 1.3), the bar riding its front 0.17 em up
  const pTy = 1 - Math.pow(0.5, 1.3);
  const ty = ourplaylist4WmState(aType + type * 0.985 * 0.5, s, textW);
  assert.ok(ty.wipe && ty.wipe[0] === 0 && near(ty.wipe[1], pTy, 'typeOn p'));
  assert.ok(ty.cursor && near(ty.cursor.x, pTy * textW, 'cursor on the front') && near(ty.cursor.top, restTop - 0.17 * pTy, 'bar lifts with the front') && ty.cursor.h === G.wmBarH);
  // settle (0.30 x type): full text, the bar steps right to its rest place, still lifted
  const st = ourplaylist4WmState(aSettle + type * 0.3 * 0.5, s, textW);
  assert.deepEqual(st.wipe, [0, 1]);
  assert.ok(st.cursor && near(st.cursor.x, textW + G.wmGapRight * 0.5, 'settle half x') && st.cursor.top === liftedTop && st.cursor.h === G.wmBarH);
  // hold with cursor: 0 s in the reference, so the shrink starts right after the settle
  const hs = ourplaylist4WmState(aShrink - 0.002, s, textW);
  assert.deepEqual(hs.wipe, [0, 1]);
  assert.ok(hs.cursor && near(hs.cursor.x, restX, 'rest x', 1e-3) && hs.cursor.top === liftedTop && near(hs.cursor.h, G.wmBarH, 'hold h', 1e-3));
  // shrink (0.94 x type): the bar shrinks down to the baseline, the text stays alone
  const pSh = Math.pow(0.5, 1.1);
  const sh = ourplaylist4WmState(aShrink + type * 0.94 * 0.5, s, textW);
  assert.deepEqual(sh.wipe, [0, 1]);
  assert.ok(sh.cursor && near(sh.cursor.h, G.wmBarH * (1 - pSh), 'shrink h') && near(sh.cursor.top, liftedTop + (G.wmBarH + 0.17) * pSh, 'shrink top'));
  // hold the text alone (1.31 s): no cursor
  const alone = ourplaylist4WmState(aHoldText + 0.05, s, textW);
  assert.deepEqual(alone, { wipe: [0, 1], cursor: null });
  assert.deepEqual(ourplaylist4WmState(aDel - 0.02, s, textW), { wipe: [0, 1], cursor: null });
  // delete (1.16 x type): the text wipes away from the left (ease in and out), the bar riding its front
  const dq = ourplaylist4WmState(aDel + type * 1.16 * 0.25, s, textW);
  const pq = smooth(0.25);
  assert.ok(dq.wipe && near(dq.wipe[0], pq, 'delete quarter wipe') && dq.wipe[1] === 1);
  assert.ok(dq.cursor && near(dq.cursor.x, pq * textW, 'cursor on the wipe front') && dq.cursor.top === liftedTop && dq.cursor.h === G.wmBarH);
  const dh = ourplaylist4WmState(aDel + type * 1.16 * 0.5, s, textW);
  assert.ok(dh.wipe && near(dh.wipe[0], 0.5, 'delete half wipe') && near(dh.cursor!.x, 0.5 * textW, 'delete half cursor'));
  // back slide (0.27 x type): the bar returns just right of the text and slides to its rest place
  const bs = ourplaylist4WmState(aBack + type * 0.27 * 0.5, s, textW);
  assert.equal(bs.wipe, null);
  assert.ok(bs.cursor && near(bs.cursor.x, textW + 0.1 + (G.wmGapRight - 0.1) * 0.5, 'back slide half x') && bs.cursor.top === restTop && bs.cursor.h === G.wmBarH);
  assert.ok(near(ourplaylist4WmState(aBackShrink - 0.002, s, textW).cursor!.x, restX, 'back slide end x', 1e-3));
  // back shrink (1.03 x type): the bar shrinks to nothing at its rest place
  const bz = ourplaylist4WmState(aBackShrink + type * 1.03 * 0.5, s, textW);
  assert.equal(bz.wipe, null);
  assert.ok(bz.cursor && near(bz.cursor.h, G.wmBarH * 0.5, 'back shrink h') && near(bz.cursor.top, restTop + (G.wmBarH - 0.13) * 0.5, 'back shrink top') && near(bz.cursor.x, restX, 'back shrink x'));
  assert.deepEqual(ourplaylist4WmState(aEnd + 0.01, s, textW), { wipe: null, cursor: null });
  // rest until the next loop (0.13 + 15.06), which starts with the bar growing again
  assert.deepEqual(ourplaylist4WmState(t0 + s.wmCycleSec - 0.05, s, textW), { wipe: null, cursor: null });
  const re = ourplaylist4WmState(t0 + s.wmCycleSec + 0.01, s, textW);
  assert.equal(re.wipe, null);
  assert.ok(re.cursor && re.cursor.h > 0.17 && re.cursor.h < 0.3 && near(re.cursor.top, liftedTop + 0.17 * (0.01 / (type * 1.29)), 'second grow top'), 'the bar starts growing again');
  const next = ourplaylist4WmState(t0 + s.wmCycleSec + (aType - t0) + type * 0.985 * 0.5, s, textW);
  assert.ok(next.wipe && next.wipe[1] > 0 && next.wipe[1] < 1, 'second loop types on again');
  // a still handle: full text, cursor resting after it (no animation)
  const still = ourplaylist4WmState(0.5, { ...s, wmAnim: 'static' }, textW);
  assert.deepEqual(still.wipe, [0, 1]);
  assert.deepEqual(still.cursor, { x: restX, top: restTop, h: G.wmBarH });
  // cursor off: no bar at all, text still types on
  const noBar = ourplaylist4WmState(aType + type * 0.985 * 0.5, { ...s, wmCursor: false }, textW);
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
  // Inter cap height ~0.735 em: the measured reference cap of 77.5 px is em 105.4
  assert.equal(OURPLAYLIST4_GEOM.em, 105);
  assert.ok(Math.abs(OURPLAYLIST4_GEOM.em * 0.735 - 77.5) < 0.5);
});

test('maxWords: lines are cut into short chunks of at most 4 words by default, clamped to 1..4', () => {
  // 2026-12-30: the user wants 1-4 words per line, not always 4 (balanced chunks: 5 -> 3+2, 6 -> 3+3)
  assert.equal(ourplaylist4Settings(style()).maxWords, 4);
  assert.equal(OURPLAYLIST4_DEFAULTS.maxWords, 4);
  assert.deepEqual([OURPLAYLIST4_SPEC.maxWords.min, OURPLAYLIST4_SPEC.maxWords.max, OURPLAYLIST4_SPEC.maxWords.step], [1, 4, 1]);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 0 } as never })).maxWords, 1);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 99 } as never })).maxWords, 4);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 6 } as never })).maxWords, 4, 'older saves of 6 are clamped to 4');
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 3.4 } as never })).maxWords, 3);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 'x' } as never })).maxWords, 4);
  assert.equal(ourplaylist4Settings(style({ ourplaylist4: { maxWords: 2 } as never })).maxWords, 2);
});
