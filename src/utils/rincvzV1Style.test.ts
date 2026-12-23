import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RINC_COMBOS,
  RINC_HOLD_FLIP_MIN,
  RINCVZ_V1_DEFAULTS,
  planRincvz,
  rincBgLight,
  rincBigFit,
  rincChunks,
  rincColors,
  rincFillScale,
  rincGhostWord,
  rincGlitchAt,
  rincPartText,
  rincResetToReference,
  rincRevealAt,
  rincSegAt,
  rincvzV1FontLoads,
  rincvzV1Settings,
  rincWrap,
  type RincvzV1Settings,
} from './rincvzV1Style';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, STYLE_FAMILIES } from '../data/styleLibrary';
import { STYLE_EFFECTS, readPath, writePath } from './styleEffects';
import { presetDefaults } from './styleSettings';
import { styleNeedsBeats } from './beatStore';

/** Words with their own start / end; the line held until lineEnd (the reference clip's lyric). */
function line(text: string, spans: Array<[number, number]>, lineEnd: number): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: spans[i][0], end: spans[i][1] }));
  return { id: `l${spans[0][0]}`, text, start: spans[0][0], end: lineEnd, words: ws } as unknown as LyricLine;
}
const REF: LyricLine[] = [
  line('Harvey', [[0.1, 1.185]], 1.7),
  line('Nobody knows what I see', [[1.7, 2.61], [2.61, 3.01], [3.01, 3.44], [3.44, 4.04], [4.04, 4.6]], 5.14),
  line("Everyone thinks I'm crazy", [[5.14, 5.91], [6.05, 6.38], [6.38, 6.88], [6.88, 7.965]], 8.52),
  line('Crazy for you, oh boy', [[8.52, 9.15], [9.15, 9.39], [9.39, 9.79], [9.79, 10.22], [10.22, 10.8]], 13.56),
  line('Harvey', [[13.56, 14.645]], 15.23),
  line('Nobody knows what I see', [[15.23, 16.13], [16.13, 16.57], [16.57, 16.97], [16.97, 17.6], [17.6, 18.1]], 18.64),
  line("Nobody knows I'm waiting", [[18.64, 19.54], [19.54, 19.94], [19.94, 20.37], [20.37, 21.575]], 21.91),
  line('Waiting for you to call', [[21.91, 22.71], [22.71, 22.91], [22.91, 23.31], [23.31, 23.75], [23.75, 24.3]], 24.7),
];
const S = (patch: Partial<RincvzV1Settings> = {}): RincvzV1Settings => ({ ...RINCVZ_V1_DEFAULTS, ...patch });
const fixedSteps = (parts: string[], start: number, end: number) => parts.map((_, i) => start + ((end - start) * i) / parts.length);

test('settings: defaults fill a blank save, ranges clamp, broken values fall back', () => {
  const d = rincvzV1Settings({});
  assert.deepEqual(d, RINCVZ_V1_DEFAULTS);
  const s = rincvzV1Settings({ rincvzV1: { ghostOpacity: 900, bigSize: -3, combo: 'nope', dark: 'red', only: 'big', bigFont: 'custom:My Font', smallFont: 'comic', seed: 1e9 } as never });
  assert.equal(s.ghostOpacity, 100);
  assert.equal(s.bigSize, 20);
  assert.equal(s.combo, RINCVZ_V1_DEFAULTS.combo);
  assert.equal(s.dark, RINCVZ_V1_DEFAULTS.dark);
  assert.equal(s.only, 'big');
  assert.equal(s.bigFont, 'custom:My Font');
  assert.equal(s.smallFont, 'onest');
  assert.equal(s.seed, 99999);
  assert.equal(RINCVZ_V1_DEFAULTS.ghostOpacity, 49);
  assert.deepEqual(rincColors(d), { dark: '#000117', light: '#BBC8DB' });
  assert.deepEqual(rincColors({ combo: 'custom', dark: '#111111', light: '#EEEEEE' }), { dark: '#111111', light: '#EEEEEE' });
  assert.ok(RINC_COMBOS.length >= 8);
});

test('Reset all effects goes back to the reference but keeps the typed watermark and uploaded fonts', () => {
  const r = rincResetToReference(S({ wBig: 0, glitch: 90, wmText: '@me', bigFont: 'custom:X', smallFont: 'arial' }));
  assert.equal(r.wBig, RINCVZ_V1_DEFAULTS.wBig);
  assert.equal(r.glitch, RINCVZ_V1_DEFAULTS.glitch);
  assert.equal(r.wmText, '@me');
  assert.equal(r.bigFont, 'custom:X');
  assert.equal(r.smallFont, 'onest');
});

test('syllable parts follow the reference ("Har|vey", "No|bo|dy", "Every|one", "Cra|zy", "Wait|ing")', () => {
  assert.deepEqual(rincChunks('Harvey'), ['Har', 'Harvey']);
  assert.deepEqual(rincChunks('Nobody'), ['No', 'Nobo', 'Nobody']);
  assert.deepEqual(rincChunks('Everyone'), ['Every', 'Everyone']);
  assert.deepEqual(rincChunks('crazy'), ['cra', 'crazy']);
  assert.deepEqual(rincChunks('waiting'), ['wait', 'waiting']);
  assert.deepEqual(rincChunks('see'), ['see']);
  assert.equal(rincPartText('Nobody', 2, true), 'No~');
  assert.equal(rincPartText('Nobody', 4, true), 'Nobo~');
  assert.equal(rincPartText('Nobody', 6, true), 'Nobody');
  assert.equal(rincPartText('Harvey', 3, false), 'Har');
});

test('the planner gives the reference lyric the reference choreography with the default settings', () => {
  const plan = planRincvz(REF, S(), 24.7);
  assert.deepEqual(
    plan.segs.map((s) => s.effect),
    ['ghost', 'line', 'big', 'line', 'fill', 'line', 'big', 'line']
  );
  // the first finished typed line carries the watermark, the repeat 13 s later does not
  assert.deepEqual(plan.segs.map((s) => Boolean(s.wm)), [false, true, false, false, false, false, false, false]);
});

test('the planner is deterministic, and New mix (another seed) can change the picks on a longer song', () => {
  const a = planRincvz(REF, S(), 24.7);
  const b = planRincvz(REF, S(), 24.7);
  assert.deepEqual(a, b);
  const song = [...REF, ...REF.map((l) => ({ ...l, start: l.start + 30, end: l.end + 30, words: l.words!.map((w) => ({ ...w, start: w.start + 30, end: w.end + 30 })) }))];
  const seqs = new Set<string>();
  for (let seed = 0; seed < 40; seed++) seqs.add(planRincvz(song, S({ seed }), 60).segs.map((s) => s.effect).join(','));
  assert.ok(seqs.size >= 2, 'every seed picks the same');
});

test('switched-off effects are never picked; their lines go to the others; only = one effect', () => {
  for (const off of ['wGhost', 'wFill', 'wBig', 'wLine'] as const) {
    const eff = { wGhost: 'ghost', wFill: 'fill', wBig: 'big', wLine: 'line' }[off];
    const plan = planRincvz(REF, S({ [off]: 0 }), 24.7);
    assert.ok(!plan.segs.some((s) => s.effect === eff), `${eff} still picked`);
    assert.equal(plan.segs.length, 8);
  }
  // with the ghost and the fill-in off, "Harvey" goes to the giant words
  assert.equal(planRincvz(REF, S({ wGhost: 0, wFill: 0 }), 24.7).segs[0].effect, 'big');
  // everything off: typed lines
  assert.ok(planRincvz(REF, S({ wGhost: 0, wFill: 0, wBig: 0, wLine: 0 }), 24.7).segs.every((s) => s.effect === 'line'));
  assert.ok(planRincvz(REF, S({ only: 'fill' }), 24.7).segs.every((s) => s.effect === 'fill'));
});

test('the same impact effect never follows itself', () => {
  for (let seed = 0; seed < 30; seed++) {
    const p = planRincvz(REF, S({ seed }), 24.7);
    for (let i = 1; i < p.segs.length; i++) if (p.segs[i].effect !== 'line') assert.notEqual(p.segs[i].effect, p.segs[i - 1].effect, `seed ${seed} line ${i}`);
  }
});

test('reveal steps: syllables then words, the colour cutting on each (not on a ghost line syllable)', () => {
  const plan = planRincvz(REF, S(), 24.7, null, fixedSteps);
  const nob = plan.segs[1].words[0];
  assert.deepEqual(nob.steps.map((s) => s.chars), [2, 4, 6]);
  // nothing cuts on the very first word; the ghost line "Harvey" does not cut on "vey"
  assert.equal(rincBgLight(plan, S(), 0.2), false);
  assert.equal(rincBgLight(plan, S(), 1.2), false);
  // "No~" cuts to light, "Nobo~" back to dark
  assert.equal(rincBgLight(plan, S(), 1.75), true);
  assert.equal(rincBgLight(plan, S(), nob.steps[1].t + 0.01), false);
  // big words: "EVERY~" then "EVERYONE" cut
  const big = plan.segs[2];
  assert.equal(big.effect, 'big');
  assert.ok(plan.flips.includes(big.words[0].steps[1].t));
  // startLight swaps every colour
  assert.equal(rincBgLight(plan, S({ startLight: true }), 0.2), true);
});

test('only a long hold keeps cutting, on the beats when the song has them', () => {
  const noBeats = planRincvz(REF, S(), 24.7);
  const inHold = (p: ReturnType<typeof planRincvz>, a: number, b: number) => p.flips.filter((t) => t > a && t < b);
  // "Harvey" (1 s), "see" (1.1 s) and "CRAZY" (1.1 s) hold without cutting, as in the reference
  assert.equal(inHold(noBeats, 0.7, 1.69).length, 0);
  assert.equal(inHold(noBeats, 4.05, 5.13).length, 0);
  assert.ok(RINC_HOLD_FLIP_MIN > 1.2);
  // "oh boy" holds 3.3 s: cuts on the grid, or on the beats given
  assert.ok(inHold(noBeats, 10.3, 13.5).length >= 5);
  const beats = [10.63, 11.41, 12.3, 13.15];
  assert.deepEqual(inHold(planRincvz(REF, S(), 24.7, beats), 10.3, 13.5), beats);
  assert.equal(inHold(planRincvz(REF, S({ holdFlips: false }), 24.7, beats), 10.3, 13.5).length, 0);
  // colour flips off: one colour per line
  const still = planRincvz(REF, S({ flip: false }), 24.7);
  assert.equal(still.flips.length, REF.length - 1);
});

test('reveal, ghost and segment lookup', () => {
  const plan = planRincvz(REF, S(), 24.7, null, fixedSteps);
  const seg = plan.segs[rincSegAt(plan, 0.3)];
  assert.equal(seg.effect, 'ghost');
  const early = rincRevealAt(seg, 0.3);
  assert.equal(early.chars[0], 3);
  assert.equal(rincGhostWord(seg, early, 0.3), -1, 'no ghost while "Har" is sung');
  const full = rincRevealAt(seg, 1.0);
  assert.equal(rincGhostWord(seg, full, 1.0), 0, 'the ghost once "Harvey" is complete');
  assert.equal(rincSegAt(plan, -1), -1);
  assert.equal(plan.segs[plan.segs.length - 1].until, 25.7);
});

test('fill-in snap, giant fit, wrap, glitch', () => {
  assert.equal(rincFillScale(0, 1.5, 0.07), 1.5);
  assert.equal(rincFillScale(0.07, 1.5, 0.07), 1);
  assert.ok(rincFillScale(0.035, 1.5, 0.07) < 1.5 && rincFillScale(0.035, 1.5, 0.07) > 1);
  // a 16:9 frame keeps the reference cap height (59 %) for EVERYONE
  const f = rincBigFit(3.79, 1280, 720, { bigSize: 59, bigWidth: 100 }, 0.52);
  assert.ok(Math.abs(f.cap - 0.59 * 720) < 1e-6);
  // a long word in portrait still fits the width
  const p = rincBigFit(9, 720, 1280, { bigSize: 59, bigWidth: 100 }, 0.52);
  assert.ok(9 * p.cap * p.sx <= 720 * 0.92 + 1e-6);
  assert.deepEqual(rincWrap([100, 100, 100], 10, 1000), [[0, 1, 2]]);
  assert.equal(rincWrap([300, 300, 300, 300], 10, 650).length, 2);
  const plan = planRincvz(REF, S({ glitch: 100 }), 24.7);
  const cut = plan.cuts[5];
  assert.ok(rincGlitchAt(plan, { glitch: 100, seed: 1 }, cut - 0.02) >= 0);
  assert.equal(rincGlitchAt(plan, { glitch: 0, seed: 1 }, cut - 0.02), -1);
  assert.equal(rincGlitchAt(plan, { glitch: 100, seed: 1 }, cut + 0.001), -1);
});

test('fonts to load: the reference faces, the picked ones and uploaded ones', () => {
  assert.deepEqual(rincvzV1FontLoads({ animationStyle: 'kenn-v1' }), []);
  const def = rincvzV1FontLoads({ animationStyle: 'rincvz-v1' });
  assert.ok(def.includes('400 96px "League Gothic"') && def.includes('800 48px "Onest"'));
  const up = rincvzV1FontLoads({ animationStyle: 'rincvz-v1', rincvzV1: { bigFont: 'custom:Druk', smallFont: 'arial' } });
  assert.ok(up.includes('400 96px "Druk"'));
  assert.ok(up.includes('700 48px "Cadence Arial"'));
});

test('registered: preset (16:9, one nested field), library family with the @rincvz watermark, effects switches, beats', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'rincvz-v1');
  assert.ok(p);
  assert.equal(p!.patch.aspectRatio, '16:9');
  assert.ok(STYLE_FAMILIES.some((f) => f.id === 'rincvz' && f.styles.some((s) => s.id === 'rincvz-v1')));
  assert.equal(familyCreator('rincvz-v1'), '@rincvz');
  const effects = STYLE_EFFECTS['rincvz-v1']!;
  for (const id of ['line', 'ghost', 'big', 'fill', 'flip', 'holdFlips', 'distress', 'scratch', 'wobble', 'glitch', 'watermark']) assert.ok(effects.some((e) => e.id === id), id);
  // switching the ghost off writes 0 into the nested field (the planner then shares its lines out)
  const st = presetDefaults('rincvz-v1');
  const off = writePath(st, 'rincvzV1.wGhost', 0);
  assert.equal(readPath(off, 'rincvzV1.wGhost'), 0);
  assert.equal(planRincvz(REF, rincvzV1Settings(off), 24.7).segs.some((s) => s.effect === 'ghost'), false);
  assert.equal(styleNeedsBeats(st), true);
  assert.equal(styleNeedsBeats(writePath(st, 'rincvzV1.holdFlips', false)), false);
});
