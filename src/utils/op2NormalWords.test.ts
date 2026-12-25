/**
 * 2026-12-23 (the user: "I'm talking about the NORMAL words - still it doesn't invert the symbols at
 * all"; "the strobe on ourplaylist v2 speed is too slow, make the max like 15/s").
 * - every reveal step of a NORMAL line (word and finisher syllable) inverts the colours and flips the
 *   symbols exactly like a big word, in Every step / Smart (and flips in Per screen too)
 * - v16: a 'custom' symbol / corner / fill colour that is one of the pair's two colours (frozen: never
 *   inverts, and vanishes on the screens of that colour) follows the text again
 * - a word with no time left comes in whole (it used to spread its syllables over ~0.3 s each and push
 *   every later word late); step spacing delays a word by at most one 24 fps frame per word sung with it
 * - the strobe goes up to 15 / s on whole frames
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OP2_MIN_REVEAL_GAP,
  OP2_STROBE_RATE_MAX,
  OP2_VERSION,
  buildOp2Plan,
  op2BlackAlpha,
  op2FlipCount,
  op2StrobePhase,
  op2StrobeRate,
  op2StrobeSwapped,
  op2SymbolFlipTimes,
  op2WordSteps,
  ourplaylist2Settings,
  op2ColorInfo,
  type Op2Finisher,
} from './ourplaylist2Style';

const line = (ws: Array<[string, number, number]>): LyricLine =>
  ({ id: ws[0][0], start: ws[0][1], end: ws[ws.length - 1][2], text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, end]) => ({ text, start, end, sungEnd: end })) }) as unknown as LyricLine;
const SONG = [
  line([['y', 1.0, 1.25], ['yo', 1.3, 1.55], ['le', 1.6, 1.8], ['pregunto', 1.85, 3.0]]),
  line([['nadie', 3.6, 4.4], ['sabe', 4.5, 5.2]]),
  line([['cuando', 6.0, 6.5], ['vuelvas', 6.6, 7.4], ['tu', 7.5, 8.0]]),
  line([['otra', 8.6, 9.2], ['vez', 9.3, 10.0]]),
];
const USER = { v: 15, palette: 'custom', bgDark: '#222222', bgLight: '#AFD3F5', decoShape: 'star-n', decoPoints: 5, decoPair: 'tlbr' };
const FIN: Op2Finisher = { mode: 'typing', sym: '-', keepMark: false };

test('normal-line steps invert and flip the symbols exactly like big words (Every step / Smart, plain and finisher syllables)', () => {
  for (const invertMode of ['step', 'smart'] as const) {
    for (const fin of [undefined, FIN]) {
      const s = ourplaylist2Settings({ ourplaylist2: { ...USER, invertMode, flipOnWords: true } } as never);
      const plan = buildOp2Plan(SONG, s, 11, fin, null);
      const flipT = op2SymbolFlipTimes(plan, s.mirrorOnSteps);
      const normal = plan.lines.filter((l) => !l.big).flatMap((l) => l.steps);
      const big = plan.lines.filter((l) => l.big).flatMap((l) => l.steps);
      assert.ok(normal.length >= 7 && big.length >= 4);
      for (const st of [...normal, ...big]) {
        const e = 1e-4;
        assert.equal(op2FlipCount(plan.flips, st.t + e) - op2FlipCount(plan.flips, st.t - e), 1, `${invertMode} ${fin ? 'syl' : 'plain'}: colours invert on "${st.part}"`);
        assert.equal(op2FlipCount(flipT as number[], st.t + e) - op2FlipCount(flipT as number[], st.t - e), 1, `symbols flip on "${st.part}"`);
      }
    }
  }
  // Per screen (explicit): the symbols still flip on every step, the colours once per screen
  const ps = ourplaylist2Settings({ ourplaylist2: { ...USER, v: OP2_VERSION, invertMode: 'screen', flipOnWords: false } } as never);
  const pp = buildOp2Plan(SONG, ps, 11, FIN, null);
  assert.equal(ps.invertMode, 'screen');
  for (const st of pp.lines.flatMap((l) => l.steps)) assert.equal(op2FlipCount(op2SymbolFlipTimes(pp, true) as number[], st.t + 1e-4) - op2FlipCount(op2SymbolFlipTimes(pp, true) as number[], st.t - 1e-4), 1);
});

test('v16: a custom symbol / corner / fill colour equal to one of the pair (frozen, never inverting) follows the text again', () => {
  for (const hex of ['#222222', '#afd3f5']) {
    const s = ourplaylist2Settings({ ourplaylist2: { ...USER, symbolColorMode: 'custom', symbolColor: hex, decoColorMode: 'custom', decoColor: hex, fillColorMode: 'custom', fillColor: hex } } as never);
    assert.equal(s.symbolColorMode, 'ink', hex);
    assert.equal(s.decoColorMode, 'ink', hex);
    assert.equal(s.fillColorMode, 'ink', hex);
  }
  // a palette pair: its own colours are matched too
  const lb = op2ColorInfo(ourplaylist2Settings({ ourplaylist2: { v: 14 } } as never));
  for (const hex of [lb.base.bgDark, lb.base.bgLight, lb.colors.bgDark, lb.colors.bgLight]) {
    assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 14, symbolColorMode: 'custom', symbolColor: hex } } as never).symbolColorMode, 'ink', hex);
  }
  // a real own colour is kept, and once saved at v16 a pair colour picked by hand sticks
  const red = ourplaylist2Settings({ ourplaylist2: { ...USER, symbolColorMode: 'custom', symbolColor: '#FF3366' } } as never);
  assert.equal(red.symbolColorMode, 'custom');
  assert.equal(red.symbolColor, '#FF3366');
  const now = ourplaylist2Settings({ ourplaylist2: { ...USER, v: OP2_VERSION, symbolColorMode: 'custom', symbolColor: '#222222' } } as never);
  assert.equal(now.symbolColorMode, 'custom');
  assert.equal(OP2_VERSION, 19);
});

test('a word with no time left comes in whole; spacing delays a word by at most one 24 fps frame per word sung with it', () => {
  assert.deepEqual(op2WordSteps('fheivir', 0.09, 0.09, 'syllable', 1).map((x) => x.t), [0.09]);
  assert.deepEqual(op2WordSteps('fheivir', 0.09, 0.12, 'syllable', 1, '-').map((x) => x.part), ['fheivir']);
  assert.ok(op2WordSteps('pregunto', 1.85, 3.0, 'syllable', 0, '-').length >= 2, 'a word with time still steps');
  assert.ok(Math.abs(OP2_MIN_REVEAL_GAP - 1 / 24) < 1e-12);
  // 4 words sung at the same instant, then a word with its own time
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, invertMode: 'smart' } } as never);
  const plan = buildOp2Plan([line([['a', 2, 2.2], ['bb', 2, 2.2], ['cc', 2, 2.2], ['dd', 2, 2.2]]), line([['later', 3, 3.5]])], s, 6, undefined, null);
  const t = plan.lines.flatMap((l) => l.steps.map((x) => x.t));
  t.slice(0, 4).forEach((x, i) => assert.ok(x - 2 <= i / 24 + 1e-9, `word ${i} at ${x}`));
  assert.ok(Math.abs(t[4] - 3) < 1e-9, 'the next line is on time');
});

test('strobe: up to 15 / s, frame-exact: 30 fps 1 on 1 off, 24 fps capped at 12 / s (1 on 1 off), 60 fps 2 on 2 off', () => {
  assert.equal(OP2_STROBE_RATE_MAX, 15);
  assert.equal(op2StrobeRate(15, 30), 15);
  assert.equal(op2StrobeRate(15, 24), 12);
  assert.equal(op2StrobeRate(15, 60), 15);
  assert.equal(op2StrobeRate(99, 30), 15);
  const pattern = (rate: number, fps: number, n: number) =>
    Array.from({ length: n }, (_, f) => {
      const p = op2StrobePhase((f + 0.25) / fps, rate, fps)!;
      return p.at < p.on ? 1 : 0;
    }).join('');
  assert.equal(pattern(15, 30, 12), '101010101010');
  assert.equal(pattern(15, 24, 12), '101010101010');
  assert.equal(pattern(15, 60, 12), '110011001100');
  // any speed at any frame rate: every flash has >= 1 clear frame after it, and the count per second is the speed
  for (const fps of [24, 30, 60]) {
    for (let r = 1; r <= 15; r += 0.5) {
      const p = pattern(r, fps, fps * 4);
      assert.ok(!p.includes('11' + '1'.repeat(fps)) && p.split('1').length > 1);
      const starts = (p.match(/01/g) ?? []).length + (p[0] === '1' ? 1 : 0);
      assert.ok(Math.abs(starts - op2StrobeRate(r, fps) * 4) <= 1, `${r}/s at ${fps} fps: ${starts} flashes in 4 s`);
      for (let f = 0; f < fps * 4; f++) {
        const ph = op2StrobePhase((f + 0.25) / fps, r, fps)!;
        assert.ok(ph.len >= 2 && ph.on >= 1 && ph.len - ph.on >= 1, `${r}/s at ${fps} fps: frame ${f} cycle ${ph.len}/${ph.on}`);
      }
    }
  }
  // dim and swap strobes use it: a 15 / s continuous strobe alternates every 30 fps frame
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, invertMode: 'screen', blackOn: true, blackRate: 15, blackWhere: 'continuous', blackMode: 'dim', blackIntensity: 100 } } as never);
  const plan = buildOp2Plan(SONG, s, 11, undefined, null);
  const a = Array.from({ length: 10 }, (_, f) => (op2BlackAlpha(plan, 2 + (f + 0.5) / 30, s, 30) > 0 ? 1 : 0)).join('');
  assert.ok(a === '1010101010' || a === '0101010101', a);
  // swap-mode burst at 15 / s: the line's own colours first, then inverted on every other frame,
  // never on the frame right before / after a screen swap
  const w = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, invertMode: 'screen', flipOnWords: false, blackOn: true, blackRate: 15, blackWhere: 'lines', blackMs: 400 } } as never);
  const wp = buildOp2Plan(SONG, w, 11, undefined, null);
  const l1 = wp.lines[1].start;
  const inv = Array.from({ length: 12 }, (_, f) => (op2StrobeSwapped(wp, l1 + (f + 0.5) / 30, w, 30) ? 1 : 0)).join('');
  assert.equal(inv, '010101010101', inv);
});
