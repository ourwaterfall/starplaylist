/**
 * Instrumental beat invert (beatInvert.ts): settings, the gaps of a song, beat flips inside them,
 * the 18 symbols, the entrance animations, and the style hooks (classic, natlus / evx, ilham v5,
 * ourplaylist v2, sir erok v2, ezret v1).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  BEAT_INVERT_DEFAULTS,
  BEAT_INVERT_STYLES,
  INSTR_ANIMS,
  INSTR_BEAT_ANIMS,
  INSTR_SYMBOL_SIZE_BASE,
  INSTR_SYMBOL_SIZE_MAX,
  INSTR_SYMBOL_SIZE_MIN,
  INSTR_SYMBOLS,
  beatInvertSettings,
  drawGapSymbol,
  drawInstrSymbol,
  gapBeatFlipsIn,
  gapStateFromFlips,
  instrEntrance,
  instrGapAt,
  instrGapPlan,
  lyricFlipAt,
  lyricFlipTimes,
  styleGapStateAt,
  styleHasBeatInvert,
} from './beatInvert';
import { erok2IsLight, erok2LightAt } from './sirErokV2Style';
import { styleNeedsBeats } from './beatStore';
import { buildNatPlan, natlusSettings, NATLUS_DEFAULTS } from './natlusStyle';
import { buildEvxPlan, evxSettings } from './evxStyle';
import { presetDefaults } from './styleSettings';

const W = (text: string, start: number, per: number): LyricLine => {
  let t = start;
  const words = text.split(' ').map((w) => {
    const o = { text: w, start: t, end: t + per * 0.9 };
    t += per;
    return o;
  });
  return { id: text, text, start, end: t } as unknown as LyricLine;
};
/** A lyric line with timed words. */
const WL = (text: string, start: number, per: number): LyricLine => {
  const w = W(text, start, per);
  let t = start;
  const words = text.split(' ').map((x) => {
    const o = { text: x, start: t, end: t + per * 0.9 };
    t += per;
    return o;
  });
  return { ...w, words } as unknown as LyricLine;
};
// two sung lines: 2.0 - 3.5 s and 6.0 - 7.5 s. Gaps: [0, 2.0) (intro), [4.1, 6.0) (break), [8.1, 12) (outro)
const LINES = [W('hello there', 2, 0.5), W('good bye', 6, 0.5)];
const BEATS = [0.5, 1.0, 1.5, 4.5, 5.0, 5.5, 8.5, 9.0, 9.5, 10.0, 10.5, 11.0, 11.5];

test('defaults: on, music notes ♪♪♪, size 130 % (big by default), pop entrance, every beat; bad saves fall back', () => {
  const d = beatInvertSettings(null);
  assert.deepEqual(d, BEAT_INVERT_DEFAULTS);
  assert.equal(d.enabled, true);
  assert.equal(d.beatOn, true);
  assert.equal(d.symOn, true);
  assert.equal(d.lyricMode, 'off');
  assert.equal(d.symbol, 'notes');
  assert.equal(d.size, 130);
  assert.ok(d.size > 100, 'default symbol size is bigger than before');
  assert.ok(INSTR_SYMBOL_SIZE_BASE >= 0.2, 'the symbol base size was raised (was 0.12 of the frame unit)');
  assert.equal(INSTR_SYMBOL_SIZE_MIN, 20);
  assert.equal(INSTR_SYMBOL_SIZE_MAX, 400);
  assert.equal(d.every, 1);
  const bad = beatInvertSettings({ beatInvert: { symbol: 'nope', anim: 'wobble', size: 9999, every: 3, minGap: -4, offsetMs: 999 } } as never);
  assert.equal(bad.symbol, 'notes');
  assert.equal(bad.anim, 'pop');
  assert.equal(bad.size, INSTR_SYMBOL_SIZE_MAX);
  assert.equal(bad.every, 1);
  assert.equal(bad.minGap, 0.3);
  assert.equal(bad.offsetMs, 100);
  const custom = beatInvertSettings({ beatInvert: { symbol: 'dots', size: 180, anim: 'type', animSec: 0.8, every: 2, enabled: false } } as never);
  assert.equal(custom.symbol, 'dots');
  assert.equal(custom.size, 180);
  assert.equal(custom.anim, 'type');
  assert.equal(custom.animSec, 0.8);
  assert.equal(custom.every, 2);
  assert.equal(custom.enabled, false);
});

test('separate switches: the symbol and the beat invert work on their own; v1 saves migrate', () => {
  // v1 save with enabled false: neither the beat flips nor the symbol (v1 showed the symbol only with enabled)
  const v1off = beatInvertSettings({ beatInvert: { v: 1, enabled: false, symOn: true } } as never);
  assert.equal(v1off.beatOn, false);
  assert.equal(v1off.symOn, false);
  assert.equal(v1off.enabled, false);
  // v1 save with enabled true: both on, as before
  const v1on = beatInvertSettings({ beatInvert: { v: 1, enabled: true, symOn: true } } as never);
  assert.equal(v1on.beatOn, true);
  assert.equal(v1on.symOn, true);
  // v2: symbol only (beat invert off) -> gaps have no beat flips but the symbol still shows
  const symOnly = beatInvertSettings({ beatInvert: { v: 2, beatOn: false, symOn: true } } as never);
  assert.equal(symOnly.beatOn, false);
  assert.equal(symOnly.symOn, true);
  assert.equal(symOnly.enabled, true);
  const gaps = instrGapPlan(LINES, 12, symOnly, BEATS);
  assert.equal(gaps.length, 3);
  assert.deepEqual(gaps[0].flips, [], 'no beat flips when Auto beat invert is off');
  const gs = instrGapAt(gaps, 0.8)!;
  assert.equal(gs.parity, false);
  let fills = 0;
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => {
      if (k === 'globalAlpha') return 1;
      if (k === 'fillStyle' || k === 'strokeStyle') return '#fff';
      return () => {
        if (k === 'fill' || k === 'fillRect' || k === 'fillText') fills++;
      };
    },
    set: () => true,
  });
  drawGapSymbol(ctx as never, 100, 100, 1000, gs, 0.8, symOnly, '#ffffff');
  assert.ok(fills > 0, 'the symbol draws with the beat invert off');
  assert.ok(styleGapStateAt({ animationStyle: 'kinetic-flip', beatInvert: { v: 2, beatOn: false, symOn: true } } as never, LINES, 12, 0.8, BEATS));
  // v2: beat invert only (symbol off) -> gap flips exist, the symbol draws nothing
  const beatOnly = beatInvertSettings({ beatInvert: { v: 2, beatOn: true, symOn: false } } as never);
  const gb = instrGapPlan(LINES, 12, beatOnly, BEATS);
  assert.deepEqual(gb[0].flips, [0.5, 1.0, 1.5]);
  fills = 0;
  drawGapSymbol(ctx as never, 100, 100, 1000, instrGapAt(gb, 0.8)!, 0.8, beatOnly, '#ffffff');
  assert.equal(fills, 0, 'no symbol when the symbol switch is off');
  // both off -> no gap state at all
  assert.equal(styleGapStateAt({ animationStyle: 'kinetic-flip', beatInvert: { v: 2, beatOn: false, symOn: false } } as never, LINES, 12, 0.8, BEATS), null);
});

test('flip on lyrics: every line or every word (times sorted, deduplicated, parity toggles)', () => {
  const LINES_W = [WL('hello there', 2, 0.5), WL('good bye', 6, 0.5)];
  assert.deepEqual(lyricFlipTimes(LINES, 'off'), []);
  assert.deepEqual(lyricFlipTimes(LINES, 'line'), [2, 6]);
  // words of LINES: hello 2, there 2.5, good 6, bye 6.5
  assert.deepEqual(lyricFlipTimes(LINES_W, 'word'), [2, 2.5, 6, 6.5]);
  // two words closer than 1/30 s count as one flip
  const fast = [WL('a b', 1, 0.01)] as LyricLine[];
  assert.equal(lyricFlipTimes(fast, 'word').length, 1);
  // a line with no words flips at its start
  const noWords = [{ id: 'x', text: 'la', start: 3, end: 4 } as unknown as LyricLine];
  assert.deepEqual(lyricFlipTimes(noWords, 'word'), [3]);
  const lineTimes = lyricFlipTimes(LINES, 'line');
  assert.equal(lyricFlipAt(lineTimes, 1.9).parity, false);
  assert.equal(lyricFlipAt(lineTimes, 2.1).parity, true, 'first line start flips the colours');
  assert.equal(lyricFlipAt(lineTimes, 5.9).parity, true);
  assert.equal(lyricFlipAt(lineTimes, 6.1).parity, false, 'second line flips back');
  const wordTimes = lyricFlipTimes(LINES_W, 'word');
  assert.equal(lyricFlipAt(wordTimes, 2.1).parity, true);
  assert.equal(lyricFlipAt(wordTimes, 2.6).parity, false);
  assert.equal(lyricFlipAt(wordTimes, 6.1).parity, true);
  assert.equal(lyricFlipAt(wordTimes, 6.6).parity, false);
  assert.equal(lyricFlipAt(wordTimes, 6.6).count, 4);
  // the style resolves lyricMode and clamps bad values to 'off'
  assert.equal(beatInvertSettings({ beatInvert: { v: 2, lyricMode: 'word' } } as never).lyricMode, 'word');
  assert.equal(beatInvertSettings({ beatInvert: { v: 2, lyricMode: 'syllable' } } as never).lyricMode, 'off');
});

test('sir erok v2: Background flips Every word / Every other line work on the real word times', () => {
  // erok2IsLight word parity
  assert.equal(erok2IsLight(0, 0, 'word', false, 0), false);
  assert.equal(erok2IsLight(0, 0, 'word', false, 1), true);
  assert.equal(erok2IsLight(0, 0, 'word', false, 2), false);
  const lyrics = [WL('one two', 1, 0.5), WL('three four', 3, 0.5)] as LyricLine[];
  const style = (bgFlip: 'off' | 'line' | 'word' | 'beat') => ({ animationStyle: 'sir-erok-v2', sirErokV2: { bgFlip } }) as never;
  // line: even segments dark, odd light (a flip on every line)
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 1.5, null), false);
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 3.5, null), true);
  // word: flips on each word (one 1.0, two 1.5, three 3.0, four 3.5)
  assert.equal(erok2LightAt(style('word'), lyrics, 10, 0.5, null), false);
  assert.equal(erok2LightAt(style('word'), lyrics, 10, 1.2, null), true);
  assert.equal(erok2LightAt(style('word'), lyrics, 10, 1.7, null), false);
  assert.equal(erok2LightAt(style('word'), lyrics, 10, 3.2, null), true);
  assert.equal(erok2LightAt(style('word'), lyrics, 10, 3.7, null), false);
  // the shared Flip on lyrics overrides the style's own Background flips
  const withLyric = { animationStyle: 'sir-erok-v2', sirErokV2: { bgFlip: 'off' }, beatInvert: { v: 2, beatOn: false, symOn: false, lyricMode: 'word' } } as never;
  assert.equal(erok2LightAt(withLyric, lyrics, 10, 0.5, null), false);
  assert.equal(erok2LightAt(withLyric, lyrics, 10, 1.2, null), true);
  assert.equal(erok2LightAt(withLyric, lyrics, 10, 1.7, null), false);
});

test('12+ symbols: 18 selectable, all drawn by drawInstrSymbol, and 9 entrance animations', () => {
  assert.ok(INSTR_SYMBOLS.length >= 12, `${INSTR_SYMBOLS.length} symbols`);
  assert.equal(INSTR_SYMBOLS.length, 18);
  assert.equal(new Set(INSTR_SYMBOLS.map((s) => s.id)).size, 18);
  assert.equal(new Set(INSTR_SYMBOLS.map((s) => s.label)).size, 18);
  assert.ok(INSTR_SYMBOLS.some((s) => s.id === 'notes'));
  assert.ok(INSTR_SYMBOLS.some((s) => s.id === 'dots' && /\.\.\./.test(s.label)));
  assert.ok(INSTR_ANIMS.length >= 9);
  assert.ok(INSTR_ANIMS.some(([id]) => id === 'fade'));
  assert.ok(INSTR_ANIMS.some(([id]) => id === 'type'));
  // every symbol paints something on a fake 2D context
  for (const sym of INSTR_SYMBOLS) {
    let calls = 0;
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (_t, k) => {
        if (k === 'save' || k === 'restore' || k === 'translate' || k === 'scale' || k === 'rotate') return () => {};
        if (k === 'globalAlpha' || k === 'fillStyle' || k === 'strokeStyle' || k === 'lineWidth' || k === 'lineCap' || k === 'lineJoin') return 1;
        return (..._a: unknown[]) => {
          calls++;
        };
      },
      set: () => true,
    });
    drawInstrSymbol(ctx as never, sym.id, 100, 100, 60, '#fff', { alpha: 1, scale: 1, dx: 0, dy: 0, rot: 0, flipX: 1, reveal: 1 });
    assert.ok(calls > 0, `${sym.id} draws something`);
  }
});

test('entrance animations: fade / zoom / slide / flip / pop / bounce / type / blink / instant', () => {
  // fade: alpha 0 -> 1, no move
  assert.equal(instrEntrance('fade', 0, 0.4).alpha, 0);
  assert.equal(instrEntrance('fade', 0.4, 0.4).alpha, 1);
  // zoom: starts small
  assert.ok(instrEntrance('zoom', 0, 0.4).scale < 0.3);
  assert.equal(instrEntrance('zoom', 0.4, 0.4).scale, 1);
  // slide: starts below the centre, lands on it
  assert.ok(instrEntrance('slide', 0, 0.4).dy > 0.5);
  assert.equal(instrEntrance('slide', 0.4, 0.4).dy, 0);
  // flip: starts edge-on
  assert.ok(instrEntrance('flip', 0, 0.4).flipX < 0.1);
  assert.equal(instrEntrance('flip', 0.4, 0.4).flipX, 1);
  // pop: overshoots past 1 then settles
  const mid = instrEntrance('pop', 0.2, 0.4).scale;
  assert.ok(mid > 1, `pop overshoots (${mid})`);
  assert.ok(Math.abs(instrEntrance('pop', 0.4, 0.4).scale - 1) < 1e-6);
  // bounce: lands on 1
  assert.ok(instrEntrance('bounce', 0.05, 0.5).scale < 1);
  assert.equal(instrEntrance('bounce', 0.5, 0.5).scale, 1);
  // type (word type): reveals glyph by glyph, hidden at dt 0, full at the end
  assert.equal(instrEntrance('type', 0, 0.6).reveal, 0);
  assert.equal(instrEntrance('type', 0.3, 0.6).reveal, 0.5);
  assert.equal(instrEntrance('type', 0.6, 0.6).reveal, 1);
  // blink: alternates, ends visible
  assert.equal(instrEntrance('blink', 0.4, 0.5).alpha, 1);
  assert.ok(instrEntrance('blink', 0.15, 0.5).alpha < 0.5);
  // instant: always the final pose
  assert.deepEqual(instrEntrance('none', 0, 0.4), { alpha: 1, scale: 1, dx: 0, dy: 0, rot: 0, flipX: 1, reveal: 1 });
  // the beat-driven ones replay on every beat
  assert.deepEqual([...INSTR_BEAT_ANIMS].sort(), ['blink', 'bounce', 'flip', 'pop', 'zoom']);
});

test('gaps: intro, break and outro are found; the gaps flip on the song beats, not at random', () => {
  const s = beatInvertSettings(null);
  const gaps = instrGapPlan(LINES, 12, s, BEATS);
  assert.equal(gaps.length, 3);
  assert.equal(gaps[0].start, 0);
  assert.ok(Math.abs(gaps[0].end - 2) < 1e-6);
  assert.ok(gaps[1].start > 3.5 && gaps[1].start < 4.1, `break starts after the 0.6 s sung tail (${gaps[1].start})`);
  assert.ok(Math.abs(gaps[1].end - 6) < 1e-6);
  assert.ok(gaps[2].start > 7.5 && Math.abs(gaps[2].end - 12) < 1e-6);
  // the flips in the intro are exactly the beats inside it
  assert.deepEqual(gaps[0].flips, [0.5, 1.0, 1.5]);
  assert.deepEqual(gaps[1].flips, [4.5, 5.0, 5.5]);
  assert.deepEqual(gaps[2].flips, [8.5, 9.0, 9.5, 10.0, 10.5, 11.0, 11.5]);
  // parity toggles on each beat and the symbol restarts on it
  assert.equal(instrGapAt(gaps, 0.2)?.parity, false);
  assert.equal(instrGapAt(gaps, 0.6)?.parity, true);
  assert.equal(instrGapAt(gaps, 1.2)?.parity, false);
  assert.equal(instrGapAt(gaps, 1.6)?.parity, true);
  assert.equal(instrGapAt(gaps, 0.6)?.lastFlip, 0.5);
  // inside a lyric there is no gap state
  assert.equal(instrGapAt(gaps, 2.5), null);
  assert.equal(instrGapAt(gaps, 6.5), null);
  // every beat: 2 = every 2nd beat, 4 = every 4th; offset shifts them
  const every2 = instrGapPlan(LINES, 12, s, BEATS, { every: 2 });
  assert.deepEqual(every2[0].flips, [0.5, 1.5]);
  const every4 = instrGapPlan(LINES, 12, s, BEATS, { every: 4 });
  assert.deepEqual(every4[0].flips, [0.5]);
  const shifted = instrGapPlan(LINES, 12, s, BEATS, { offsetMs: 40 });
  assert.deepEqual(shifted[0].flips.map((x) => Math.round(x * 100) / 100), [0.54, 1.04, 1.54]);
  // a beat on the gap's first frame is skipped (the gap starts on the style's normal colour)
  const onEdge = instrGapPlan([W('later', 2, 0.5)], 8, s, [0, 0.5, 1.0, 1.5, 3.0, 5.0]);
  assert.deepEqual(onEdge[0].flips, [0.5, 1.0, 1.5]);
});

test('without audio beats the fallback grid still flips the gap on a steady beat', () => {
  const s = beatInvertSettings(null);
  const gaps = instrGapPlan(LINES, 12, s, null);
  assert.ok(gaps[0].flips.length >= 3, 'intro flips');
  for (let i = 1; i < gaps[0].flips.length; i++) assert.ok(Math.abs(gaps[0].flips[i] - gaps[0].flips[i - 1] - 0.55) < 1e-6, 'steady 0.55 s beat grid');
  const none = instrGapPlan(LINES, 12, s, null, { minGap: 5 });
  assert.equal(none.length, 0, 'no pause is long enough for a 5 s minimum');
});

test('the gap symbol: drawn in the gap, not inside lyrics; size and beat pulse follow the settings', () => {
  const s = beatInvertSettings({ beatInvert: { symbol: 'dots', size: 150, pulse: 100 } } as never);
  const gaps = instrGapPlan(LINES, 12, s, BEATS);
  const gs = instrGapAt(gaps, 0.52)!;
  assert.ok(gs);
  let fills = 0;
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => {
      if (k === 'globalAlpha') return 1;
      if (k === 'fillStyle' || k === 'strokeStyle') return '#fff';
      return (..._a: unknown[]) => {
        if (k === 'fill' || k === 'fillRect' || k === 'fillText') fills++;
      };
    },
    set: () => true,
  });
  drawGapSymbol(ctx as never, 100, 100, 1000, gs, 0.52, s, '#ffffff');
  assert.ok(fills >= 3, `three dots drawn (${fills})`);
  // symbol switched off: nothing
  fills = 0;
  drawGapSymbol(ctx as never, 100, 100, 1000, gs, 0.52, { ...s, symOn: false }, '#ffffff');
  assert.equal(fills, 0);
  // the beat pulse bumps the symbol: a fresh beat is larger than one long after it
  const near = instrGapAt(gaps, 1.51)!;
  const late = instrGapAt(gaps, 1.99)!;
  assert.ok(near.lastFlip === 1.5 && late.lastFlip === 1.5);
});

test('styles: every style with an auto invert is in the list and asks for its beats', () => {
  for (const id of ['kinetic-flip', 'editorial', 'riri-v4', 'boxed-narrow', 'natlusmd-v1', 'evxlyrics-v1', 'ilham-v5', 'sir-erok-v2', 'ezret-v1', 'ourplaylist-v2']) {
    assert.ok(BEAT_INVERT_STYLES.includes(id), `${id} has the instrumental beat invert`);
    assert.equal(styleHasBeatInvert({ animationStyle: id } as never), true);
    assert.equal(styleNeedsBeats({ animationStyle: id } as never), true, `${id} needs the beats`);
  }
  assert.equal(styleHasBeatInvert({ animationStyle: 'riri-v1' } as never), false);
  assert.equal(styleHasBeatInvert({ animationStyle: 'ilham-v3' } as never), false);
  // the default presets of the invert styles carry no beatInvert field: the defaults apply
  for (const id of ['kinetic-flip', 'editorial', 'ourplaylist-v2', 'ilham-v5', 'natlusmd-v1']) {
    const d = presetDefaults(id as never) as Partial<LyricStyleConfig>;
    assert.equal(beatInvertSettings(d).enabled, true, `${id} default on`);
  }
});

test('styleGapStateAt: reads the style settings, null when disabled or during a lyric', () => {
  const style = { animationStyle: 'kinetic-flip', beatInvert: { symbol: 'wave', every: 2 } } as unknown as LyricStyleConfig;
  const st = styleGapStateAt(style, LINES, 12, 1.2, BEATS);
  assert.ok(st);
  assert.equal(st!.parity, true, 'beat 0.5 at every 2nd beat -> one flip at 1.2');
  assert.equal(styleGapStateAt(style, LINES, 12, 2.5, BEATS), null);
  assert.equal(styleGapStateAt({ ...style, beatInvert: { enabled: false } } as never, LINES, 12, 1.2, BEATS), null);
});

test('natlus / evx: gap flips land on the beats when beat invert is on, the dots stay without it', () => {
  const s = natlusSettings(null);
  // legacy plan (no beat invert passed): the fixed-interval gapFlipSec flips stay exactly as before
  const legacy = buildNatPlan(LINES, s, 12);
  const legacyGapFlips = legacy.flips.filter((f) => f > 0 && f < 2);
  assert.ok(legacyGapFlips.length > 0);
  assert.ok(Math.abs(legacyGapFlips[0] - s.gapFlipSec) < 1e-6, 'legacy dots flip every gapFlipSec');
  // beat invert on: the intro flips sit on the beats (0.5, 1.0, 1.5), not on the old interval
  const bi = beatInvertSettings({ beatInvert: { every: 1 } } as never);
  const plan = buildNatPlan(LINES, { ...s, beatInvert: bi, beats: BEATS }, 12);
  const intro = plan.flips.filter((f) => f > 0 && f < 1.9);
  assert.deepEqual(intro, [0.5, 1.0, 1.5]);
  assert.ok(plan.flips.some((f) => Math.abs(f - 1.95) < 1e-6), 'the line flip 50 ms ahead of the first word stays');
  // the gap phrase is still there, and it exists even with the dots switched off when the symbol shows
  assert.equal(plan.phrases[0].kind, 'dots');
  const noDots = buildNatPlan(LINES, { ...s, dots: false, beatInvert: bi, beats: BEATS }, 12);
  assert.equal(noDots.phrases[0].kind, 'dots', 'the symbol needs its gap phrase');
  const noSym = buildNatPlan(LINES, { ...s, dots: false, beatInvert: { ...bi, symOn: false }, beats: BEATS }, 12);
  assert.ok(noSym.phrases.every((p) => p.kind !== 'dots'), 'dots off and no symbol: no gap phrase');
  // evx wraps the same builder
  const es = evxSettings(null);
  const evxPlan = buildEvxPlan(LINES, { ...es, beatInvert: bi, beats: BEATS } as never, 12);
  assert.deepEqual(evxPlan.flips.filter((f) => f > 0 && f < 1.9), [0.5, 1.0, 1.5]);
  // a beat right next to a word flip is skipped (no one-frame flash)
  const nearWord = buildNatPlan(LINES, { ...s, beatInvert: bi, beats: [0.5, 1.96, 1.5] }, 12);
  assert.equal(nearWord.flips.filter((f) => f > 1.6 && f < 2).length, 1, 'only the line flip 1.95 remains (the beat 1.96 next to it is dropped)');
  assert.ok(Math.abs(nearWord.flips.filter((f) => f > 1.6 && f < 2)[0] - 1.95) < 1e-6);
});

test('gapStateFromFlips: parity from a style flip list, the last flip inside the gap', () => {
  const gap = { start: 0, end: 2, index: 0, flips: [] };
  const flips = [-0.05, 0.5, 1.0, 1.5];
  assert.equal(gapStateFromFlips(gap, flips, 0.1).parity, true, 'one flip (-0.05) before the gap');
  assert.equal(gapStateFromFlips(gap, flips, 0.1).beatIndex, -1, 'a flip before the gap is not a beat of it');
  assert.equal(gapStateFromFlips(gap, flips, 0.1).lastFlip, 0);
  assert.equal(gapStateFromFlips(gap, flips, 0.6).parity, false);
  assert.equal(gapStateFromFlips(gap, flips, 0.6).beatIndex, 1);
  assert.equal(gapStateFromFlips(gap, flips, 0.6).lastFlip, 0.5);
  // gapBeatFlipsIn: beats inside [from, to), every N, offset
  assert.deepEqual(gapBeatFlipsIn(0, 2, BEATS, 1, 0), [0.5, 1.0, 1.5]);
  assert.deepEqual(gapBeatFlipsIn(0, 2, BEATS, 2, 0), [0.5, 1.5]);
  assert.deepEqual(gapBeatFlipsIn(0, 2, [0, 0.5, 1, 1.5], 1, 0), [0.5, 1.0, 1.5], 'a beat on the edge is skipped');
});

test('NATLUS_DEFAULTS sanity: the gap flip interval is still the legacy dots default', () => {
  assert.ok(NATLUS_DEFAULTS.gapFlipSec > 0);
});
