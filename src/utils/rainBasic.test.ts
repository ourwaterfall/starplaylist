import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RAIN_BASIC_EFFECTS,
  RAIN_BASIC_HINTS,
  RAIN_BASIC_LABELS,
  RAIN_BASIC_SWAP,
  basicAccentIndex,
  basicActive,
  basicBandHeight,
  basicExit,
  basicFadeIn,
  basicHighlight,
  basicLineFit,
  basicLineLayout,
  basicMix,
  basicOutlineSolid,
  basicPartAt,
  basicSyllableSpan,
  basicTallFit,
  basicWalkX,
  basicWrap,
  isRainBasic,
} from './rainBasic';
import {
  RAIN_BASIC_WEIGHT,
  RAIN_EFFECTS,
  RAIN_EFFECT_LABELS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_LYRICS_V1_VERSION,
  RAIN_WEIGHT_KEYS,
  planRain,
  rainLightAt,
  rainLyricsV1FontLoads,
  rainLyricsV1Settings,
  rainResetToReference,
  type RainLyricsV1Settings,
} from './rainLyricsV1Style';
import { presetDefaults } from './styleSettings';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
const REF: LyricLine[] = [
  L([["that's", 0], ['the', 0.333], ['best', 0.6], ['part', 1.033]], 1.8),
  L([['baby,', 1.8], ['the', 2.033], ['trust', 2.3]], 2.967),
  L([['TRUST', 2.967], ['ME', 3.5]], 3.9),
  L([['I', 3.9], ['got', 4.167], ["nothin'", 4.433], ['for', 4.9], ['you', 5.167]], 5.433),
  L([['OTHER', 5.433], ['THAN', 5.8], ['LOVE', 6.067]], 6.6),
  L([['I', 6.933], ['can', 7.167], ['see', 7.333], ['it', 7.533]], 7.83),
];
// the reference clips' lines
const REFS: LyricLine[] = [
  L([["I'm", 10], ['no', 10.45], ['good', 10.95], ['without', 11.45], ['you', 12]], 12.9),
  L([['scared', 13], ['of', 13.6], ['my', 14.1], ['own', 14.6], ['immaturity', 15.1]], 16.2),
  L([['fear', 16.2], ['might', 16.5], ['be', 16.8], ['the', 17.05], ['death', 17.3], ['of', 17.7], ['me', 17.95]], 19),
];
const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });
const FRAMES: Array<[number, number]> = [
  [1080, 1920],
  [1920, 1080],
  [360, 640],
  [640, 360],
];
const ADV = [0.9, 3.1, 1.6, 2.2, 4.8, 0.35, 2.7];
const CAP = 0.72;
const SPACE = 0.25;
const GONE = ['split', 'stack', 'iris', 'grid', 'slash', 'tunnel', 'drop', 'mist', 'ripple', 'puddle', 'rise', 'glass'];

test('basic effects: nine, labelled and explained, line effects with a How often weight; both rejected sets gone', () => {
  assert.equal(RAIN_BASIC_EFFECTS.length, 9);
  for (const e of RAIN_BASIC_EFFECTS) {
    assert.ok(isRainBasic(e) && RAIN_EFFECTS.includes(e), e);
    assert.ok(RAIN_BASIC_LABELS[e] && RAIN_BASIC_HINTS[e] && RAIN_EFFECT_LABELS[e] === RAIN_BASIC_LABELS[e], e);
    assert.ok(RAIN_WEIGHT_KEYS.includes(RAIN_BASIC_WEIGHT[e]), e);
    assert.ok(['steps', 'words', 'none'].includes(RAIN_BASIC_SWAP[e]), e);
  }
  for (const g of GONE) {
    assert.ok(!RAIN_EFFECTS.includes(g as never), g);
    assert.ok(!isRainBasic(g), g);
  }
  // the classic four first, the new ones after (with their weights at 0 the old picks are unchanged)
  assert.deepEqual(RAIN_EFFECTS.slice(0, 4), ['random', 'big', 'circle', 'bars']);
  assert.equal(new Set(Object.values(RAIN_BASIC_LABELS)).size, 9, 'distinct names');
});

test('timing: deterministic, nothing before a word, exactly at rest after the motion (clean start and end)', () => {
  const starts = [1, 1.4, 1.9];
  assert.deepEqual(basicActive(starts, 0.5), { i: -1, dt: 0 });
  assert.equal(basicActive(starts, 1.4).i, 1);
  for (const sec of [0.05, 0.4, 1.5]) {
    assert.equal(basicFadeIn(-0.1, sec), 0);
    assert.equal(basicFadeIn(0, sec), 0);
    assert.equal(basicFadeIn(sec, sec), 1);
    assert.equal(basicFadeIn(sec * 4, sec), 1);
    // continuous: no jump bigger than a smoothstep step between 60 fps frames
    let prev = 0;
    for (let t = 0; t <= sec + 0.1; t += 1 / 60) {
      const v = basicFadeIn(t, sec);
      assert.ok(v >= prev - 1e-12 && v - prev <= (1.5 / 60 / sec) + 1e-9, `fade ${sec} ${t}`);
      prev = v;
    }
    assert.equal(basicBandHeight(0, sec, 640, 0.5), 0);
    assert.equal(basicBandHeight(sec, sec, 640, 0.5), 320);
    assert.equal(basicBandHeight(9, sec, 640, 0.5), 320);
  }
  // highlight: none before the line, the first word lit at once, a cross-fade that ends exactly
  assert.equal(basicHighlight(0, starts, 0.9, 0.08), 0);
  assert.equal(basicHighlight(0, starts, 1.0, 0.08), 1);
  assert.equal(basicHighlight(1, starts, 1.4, 0.08), 0);
  assert.equal(basicHighlight(1, starts, 1.48, 0.08), 1);
  assert.equal(basicHighlight(0, starts, 1.48, 0.08), 0);
  const mid = basicHighlight(1, starts, 1.44, 0.08) + basicHighlight(0, starts, 1.44, 0.08);
  assert.ok(Math.abs(mid - 1) < 1e-9, 'the cross-fade keeps one word lit in total');
  for (let k = 0; k < 3; k++) assert.equal(basicHighlight(k, starts, 1.9 + 0.08, 0.08), k === 2 ? 1 : 0);
  // exit: a cut into the next line, a short fade into a gap
  assert.equal(basicExit(2.99, 3, true), 1);
  assert.equal(basicExit(3, 3, true), 0);
  assert.equal(basicExit(2.5, 3, false), 1);
  assert.ok(basicExit(2.9, 3, false) > 0 && basicExit(2.9, 3, false) < 1);
  assert.equal(basicExit(3, 3, false), 0);
  assert.equal(basicPartAt([1, 1.2, 1.5], 0.9), -1);
  assert.equal(basicPartAt([1, 1.2, 1.5], 1.3), 1);
  assert.equal(basicPartAt([1, 1.2, 1.5], 5), 2);
});

test('layouts fit 9:16 and 16:9: small lines, tall words, the word walk', () => {
  for (const [W, H] of FRAMES) {
    const S0 = Math.min(W, H);
    for (const n of [1, 3, 5, 7]) {
      const adv = ADV.slice(0, n);
      for (const capK of [0.046, 0.09, 0.2]) {
        const fit = basicLineFit(adv, SPACE, CAP, capK * S0, 0.86 * W);
        assert.ok(fit.cap <= capK * S0 + 1e-9 && fit.rowW <= 0.86 * W + 1e-9);
        const Lw = basicLineLayout(adv, adv, SPACE, CAP, W, H, capK * S0, H / 2, 0.86 * W);
        for (const w of Lw.words) {
          assert.ok(w.x - w.w / 2 >= -0.5 && w.x + w.w / 2 <= W + 0.5, `${W}x${H} n${n} x`);
          assert.ok(w.y - Lw.cap / 2 >= -0.5 && w.y + Lw.cap / 2 <= H + 0.5, `${W}x${H} n${n} y`);
        }
        // a building line keeps its size: laid out on the whole line, the first words sit in the same size
        for (let k = 1; k <= n; k++) {
          const part = basicLineLayout(adv, adv.slice(0, k), SPACE, CAP, W, H, capK * S0, H / 2, 0.86 * W);
          assert.equal(part.px, Lw.px, `${W}x${H} n${n} k${k} same size while building`);
        }
      }
    }
    for (const a of [0.4, 1.5, 3, 6, 10]) {
      const t = basicTallFit(a, CAP, 0.75 * S0, 0.9 * W);
      assert.ok(a * t.px * t.sx <= 0.9 * W + 1e-6, 'tall word fits the width');
      assert.ok(t.cap <= 0.75 * S0 + 1e-6 && t.cap <= H, 'and the height');
      assert.ok(t.sx >= 0.82 - 1e-9 && t.sx <= 1);
    }
    // word walk: first word on the left margin, last on the right, all inside
    const m = 0.07 * W;
    const w = 0.2 * W;
    assert.ok(Math.abs(basicWalkX(0, 5, w, W, m) - (m + w / 2)) < 1e-9);
    assert.ok(Math.abs(basicWalkX(4, 5, w, W, m) - (W - m - w / 2)) < 1e-9);
    assert.ok(Math.abs(basicWalkX(0, 1, w, W, m) - W / 2) < 1e-9);
    let prev = -Infinity;
    for (let i = 0; i < 5; i++) {
      const x = basicWalkX(i, 5, w, W, m);
      assert.ok(x > prev && x - w / 2 >= 0 && x + w / 2 <= W);
      prev = x;
    }
  }
  // a line a little too wide goes on one row (smaller), a long one wraps into balanced rows
  const one = basicLineFit([2, 2, 2], 0.25, CAP, 72, 500);
  assert.ok(one.cap < 72 && one.rowW === 500);
  const many = basicLineFit([2, 2, 2, 2, 2, 2, 2, 2], 0.25, CAP, 72, 500);
  assert.equal(many.cap, 72);
  const Lm = basicWrap([2, 2, 2, 2, 2, 2, 2, 2], 0.25, CAP, 1080, 1920, many.cap, 960, many.rowW);
  const perRow = new Map<number, number>();
  for (const x of Lm.words) perRow.set(x.row, (perRow.get(x.row) ?? 0) + 1);
  assert.ok(Math.min(...perRow.values()) >= 2, 'no lone last word');
});

test('outline words, syllable fill, accent word, muted tone', () => {
  // alternate outline / solid, the first in outline; long words always outline (their syllable fills)
  assert.deepEqual([0, 1, 2, 3].map((i) => basicOutlineSolid(i)), [false, true, false, true]);
  assert.equal(basicOutlineSolid(3, 4), false);
  // syllable spans tile the word from 0 to 1 without gaps
  const prefix = [2, 3.4, 5.1, 6];
  let end = 0;
  for (let k = 0; k < prefix.length; k++) {
    const sp = basicSyllableSpan(prefix, k);
    assert.ok(Math.abs(sp.a - end) < 1e-9 && sp.b > sp.a);
    end = sp.b;
  }
  assert.equal(end, 1);
  assert.deepEqual(basicSyllableSpan(prefix, -1), { a: 0, b: 0 });
  assert.equal(basicAccentIndex(['you', 'love', 'me', 'again']), 1 + 2);
  assert.equal(basicAccentIndex(['a']), -1);
  assert.equal(basicMix('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(basicMix('#102030', '#102030', 0.3), '#102030');
});

test('plan: every basic effect can be forced; syllable steps only where the background swaps per step', () => {
  for (const e of RAIN_BASIC_EFFECTS) {
    const segs = planRain(REFS, S({ only: e })).segs;
    assert.equal(segs.length, REFS.length);
    for (const sg of segs) {
      assert.equal(sg.effect, e);
      if (RAIN_BASIC_SWAP[e] !== 'steps') for (const w of sg.words) assert.deepEqual(w.parts, [w.text]);
    }
    // deterministic
    assert.deepEqual(planRain(REFS, S({ only: e })), planRain(JSON.parse(JSON.stringify(REFS)), S({ only: e })));
  }
  // "without" steps "with" -> "without" in Word build / Backdrop / Word walk
  for (const e of ['build', 'backdrop', 'walk'] as const) {
    const w = planRain(REFS, S({ only: e })).segs[0].words[3];
    assert.ok((w.parts?.length ?? 1) >= 2, e);
  }
  // one background through the line for highlight, stacked fade-in and band; swapping per word otherwise
  for (const e of RAIN_BASIC_EFFECTS) {
    const sg = planRain(REFS, S({ only: e })).segs[2];
    const seen = new Set<boolean>();
    for (let t = sg.start; t < sg.until; t += 0.05) seen.add(rainLightAt(sg, S(), t));
    assert.equal(seen.size, RAIN_BASIC_SWAP[e] === 'none' ? 1 : 2, e);
  }
  // the mix picks every effect, and the classic four still
  const seen = new Set<string>();
  for (let seed = 0; seed < 120; seed++) for (const sg of planRain([...REF, ...REFS], S({ seed })).segs) seen.add(sg.effect);
  for (const e of [...RAIN_BASIC_EFFECTS, 'random', 'big', 'circle', 'bars']) assert.ok(seen.has(e), `${e} never picked by the mix`);
  // switching one off hands its lines to the others
  for (let seed = 0; seed < 40; seed++) for (const sg of planRain(REFS, S({ seed, wScript: 0 })).segs) assert.notEqual(sg.effect, 'script');
});

test('settings v5: new projects get the basic effects; older saves keep their mix; removed effects drop out', () => {
  assert.equal(RAIN_LYRICS_V1_VERSION, 5);
  const fresh = rainLyricsV1Settings(presetDefaults('rain-lyrics-v1'));
  assert.equal(fresh.v, 5);
  for (const e of RAIN_BASIC_EFFECTS) assert.ok(fresh[RAIN_BASIC_WEIGHT[e]] > 0, e);
  for (const v of [1, 2, 3, 4]) {
    const old = rainLyricsV1Settings({ rainLyricsV1: { v, seed: 7 } as never });
    for (const e of RAIN_BASIC_EFFECTS) assert.equal(old[RAIN_BASIC_WEIGHT[e]], 0, `v${v} ${e}`);
    const plan = planRain(REF, old).segs.map((x) => x.effect);
    for (const e of plan) assert.ok(['random', 'big', 'circle', 'bars'].includes(e), e);
    // the four-effect picks are exactly those of the planner without the new effects
    const four = S({ ...old, ...Object.fromEntries(RAIN_BASIC_EFFECTS.map((e) => [RAIN_BASIC_WEIGHT[e], 0])) });
    assert.deepEqual(planRain(REF, old), planRain(REF, four));
    // once saved again (v5, weights 0) it stays that way
    const again = rainLyricsV1Settings({ rainLyricsV1: old as never });
    assert.equal(again.v, 5);
    for (const e of RAIN_BASIC_EFFECTS) assert.equal(again[RAIN_BASIC_WEIGHT[e]], 0);
    assert.deepEqual(planRain(REF, again), planRain(REF, old));
  }
  // leftovers of the rejected v4 compositions (and the first v4's rain animations) are dropped; a line
  // forced to one of them goes back to auto
  const v4 = rainLyricsV1Settings({ rainLyricsV1: { v: 4, wSplit: 30, wIris: 50, typoSize: 9, typoFont: 'big', slashAngle: 20, wDrop: 35, fxSize: 14, only: 'iris' } as never }) as unknown as Record<string, unknown>;
  for (const k of ['wSplit', 'wIris', 'typoSize', 'typoFont', 'slashAngle', 'wDrop', 'fxSize']) assert.ok(!(k in v4), k);
  assert.equal(v4.only, 'auto');
  for (const g of GONE) assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 5, only: g } as never }).only, 'auto', g);
  // bad values fall back / clamp
  const bad = rainLyricsV1Settings({ rainLyricsV1: { v: 5, bxSerif: 'comic', bxScript: 'x', bxTallFont: 'nope', bxAccent: 'pink', bxTilt: 300, bxSize: -1 } as never });
  assert.equal(bad.bxSerif, 'fraunces');
  assert.equal(bad.bxScript, 'italianno');
  assert.equal(bad.bxTallFont, 'league');
  assert.equal(bad.bxAccent, '#E0338A');
  assert.equal(bad.bxTilt, 30);
  assert.ok(bad.bxSize > 0);
  // "Reset to reference" leaves the basic effect switches as they were
  const r = rainResetToReference(S({ wBuild: 0, wBand: 77 }));
  assert.equal(r.wBuild, 0);
  assert.equal(r.wBand, 77);
  // the faces the effects draw are loaded up front (preview and export)
  const loads = rainLyricsV1FontLoads({ animationStyle: 'rain-lyrics-v1', rainLyricsV1: { v: 5 } } as never).join('|');
  for (const f of ['VibeyV1 Fade', 'VibeyV1 Italic', 'League Gothic', 'Thunder Script']) assert.ok(loads.includes(f), f);
});
