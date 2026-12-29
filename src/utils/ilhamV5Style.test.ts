import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  ILHAM_V5_COMBOS,
  ILHAM_V5_DEFAULTS,
  ILHAM_V5_FONTS,
  ILHAM_V5_SPEC,
  ilhamV5CharsAt,
  ilhamV5Colors,
  ilhamV5Curly,
  ilhamV5ExitAt,
  ilhamV5Face,
  ilhamV5FontLoads,
  ilhamV5InvertBeats,
  ilhamV5InvertCount,
  ilhamV5InvertedAt,
  ilhamV5PartText,
  ilhamV5PreSmearAt,
  ilhamV5ResetToReference,
  ilhamV5Rows,
  ilhamV5ScaleAt,
  ilhamV5SegAt,
  ilhamV5Settings,
  ilhamV5SmearAt,
  ilhamV5SplitsWord,
  ilhamV5StepAt,
  ilhamV5StepScale,
  ilhamV5StretchAt,
  ilhamV5FitRows,
  ilhamV5StretchEnvelope,
  ilhamV5StretchTiming,
  ilhamV5SmoothFromSec,
  ilhamV5AutoByWord,
  ilhamV5RevealsByWord,
  ILHAM_V5_AUTO_MIN_GAP,
  ILHAM_V5_WHOLE_LINE,
  ilhamV5Unit,
  planIlhamV5,
  type IlhamV5InvertBy,
  type IlhamV5NumKey,
} from './ilhamV5Style';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { styleUsesVideoBackdrop } from './ilhamStyle';

const style = (v: unknown) => ({ ilhamV5: v }) as unknown as LyricStyleConfig;

function line(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: starts[i + 1] ?? end })) };
}

// even syllable steps (the shared syllable timing reads settings this test does not need)
const evenSteps = (parts: string[], start: number, end: number) => parts.map((_, i) => start + ((end - start) * i) / parts.length);

test('settings: missing, broken and out-of-range values fall back to the defaults or are clamped', () => {
  assert.deepEqual(ilhamV5Settings(null), ILHAM_V5_DEFAULTS);
  assert.deepEqual(ilhamV5Settings(style({})), ILHAM_V5_DEFAULTS);
  assert.deepEqual(ilhamV5Settings(style('nope')), ILHAM_V5_DEFAULTS);
  const s = ilhamV5Settings(
    style({
      combo: 'not-a-combo',
      bg: 'red',
      text: '#abcdef',
      font: 'comic',
      textSize: 9999,
      letterWidth: -5,
      popScale: Number.NaN,
      popMode: 'wobble',
      smearDir: 'up',
      syllableMark: '*',
      textCase: 'title',
      maxRows: 2.6,
      maxWords: 0,
      typeOn: 'yes',
      wmText: 'x'.repeat(200),
      seed: -3,
      warpTarget: 'both',
      stretchY: 99,
      stretchX: 'wide',
      stretchSmooth: -4,
      reveal: 'sometimes',
    })
  );
  assert.equal(s.combo, ILHAM_V5_DEFAULTS.combo);
  assert.equal(s.bg, ILHAM_V5_DEFAULTS.bg);
  assert.equal(s.text, '#ABCDEF');
  assert.equal(s.font, 'narrow');
  assert.equal(s.textSize, ILHAM_V5_SPEC.textSize.max);
  assert.equal(s.letterWidth, ILHAM_V5_SPEC.letterWidth.min);
  assert.equal(s.popScale, ILHAM_V5_DEFAULTS.popScale);
  assert.equal(s.popMode, 'alternate');
  assert.equal(s.smearDir, 'horizontal');
  assert.equal(s.syllableMark, 'dash');
  assert.equal(s.textCase, 'lower');
  assert.equal(s.maxRows, 3);
  assert.equal(s.maxWords, ILHAM_V5_SPEC.maxWords.min);
  assert.equal(s.typeOn, true);
  assert.equal(s.wmText.length, 64);
  assert.equal(s.seed, 0);
  assert.equal(s.warpTarget, 'text');
  assert.equal(s.stretchY, ILHAM_V5_SPEC.stretchY.max);
  assert.equal(s.stretchX, ILHAM_V5_DEFAULTS.stretchX);
  assert.equal(s.stretchSmooth, 0);
  assert.equal(s.reveal, 'auto');
});

test('settings: every number has a spec range, every default sits inside it, and valid values are kept', () => {
  for (const k of Object.keys(ILHAM_V5_SPEC) as IlhamV5NumKey[]) {
    const sp = ILHAM_V5_SPEC[k];
    const d = ILHAM_V5_DEFAULTS[k] as number;
    assert.ok(d >= sp.min && d <= sp.max, `${k} default ${d} outside ${sp.min}..${sp.max}`);
    const mid = Math.round(((sp.min + sp.max) / 2) / sp.step) * sp.step;
    const got = ilhamV5Settings(style({ [k]: mid }))[k] as number;
    assert.ok(Math.abs(got - (k === 'maxRows' || k === 'maxWords' || k === 'syllableMinLetters' || k === 'stretchSmooth' ? Math.round(mid) : mid)) < 1e-9, `${k} kept`);
  }
  for (const [k, v] of Object.entries(ILHAM_V5_DEFAULTS)) if (typeof v === 'number' && k !== 'v' && k !== 'seed') assert.ok(k in ILHAM_V5_SPEC, `${k} has no spec range`);
  const custom = ilhamV5Settings(style({ font: 'custom:My Narrow', combo: 'custom', bg: '#102030', text: '#fafafa', popMode: 'pop', smearDir: 'mixed', syllableMark: 'tilde', textCase: 'asis', warpTarget: 'video' }));
  assert.equal(custom.font, 'custom:My Narrow');
  assert.deepEqual(ilhamV5Colors(custom), { bg: '#102030', text: '#FAFAFA' });
  assert.equal(custom.popMode, 'pop');
  assert.equal(custom.smearDir, 'mixed');
  assert.equal(custom.syllableMark, 'tilde');
  assert.equal(custom.textCase, 'asis');
  assert.equal(custom.warpTarget, 'video');
});

test('colour combos: 30+, unique ids, valid colours, Black & White (white on black) is the default', () => {
  assert.ok(ILHAM_V5_COMBOS.length >= 30, `${ILHAM_V5_COMBOS.length} combos`);
  assert.equal(new Set(ILHAM_V5_COMBOS.map((c) => c.id)).size, ILHAM_V5_COMBOS.length);
  for (const c of ILHAM_V5_COMBOS) {
    assert.match(c.bg, /^#[0-9A-F]{6}$/, c.id);
    assert.match(c.text, /^#[0-9A-F]{6}$/, c.id);
    assert.notEqual(c.bg, c.text, c.id);
  }
  assert.equal(ILHAM_V5_DEFAULTS.combo, 'black-white');
  assert.deepEqual(ilhamV5Colors(ilhamV5Settings(null)), { bg: '#000000', text: '#FFFFFF' });
  // a combo wins over stale custom colours
  assert.deepEqual(ilhamV5Colors(ilhamV5Settings(style({ combo: 'black-red', bg: '#123456', text: '#654321' }))), { bg: '#000000', text: '#FF3B30' });
});

test('fonts: Arial Narrow first with the bundled Liberation Sans Narrow fallback, uploads go first in the stack', () => {
  assert.equal(ILHAM_V5_FONTS[0].id, 'narrow');
  assert.equal(ILHAM_V5_DEFAULTS.font, 'narrow');
  const f = ilhamV5Face('narrow');
  assert.ok(f.family.startsWith('"Arial Narrow"'));
  assert.ok(f.family.includes('"Liberation Sans Narrow"'));
  assert.equal(f.weight, 400, 'normal (regular) weight like the reference');
  assert.ok(ilhamV5Face('custom:Mine').family.startsWith('"Mine"'));
  assert.deepEqual(ilhamV5FontLoads({ animationStyle: 'kenn-v1' } as LyricStyleConfig), []);
  const loads = ilhamV5FontLoads({ animationStyle: 'ilham-v5', ilhamV5: { font: 'custom:Mine' } } as unknown as LyricStyleConfig);
  assert.ok(loads.includes('400 64px "Liberation Sans Narrow"'));
  assert.ok(loads.includes('400 64px "Mine"'));
});

test('reset to reference keeps the watermark text, an uploaded face and the seed', () => {
  const s = ilhamV5Settings(style({ wmText: '@me', font: 'custom:Mine', seed: 42, textSize: 180, combo: 'black-red' }));
  const r = ilhamV5ResetToReference(s);
  assert.equal(r.wmText, '@me');
  assert.equal(r.font, 'custom:Mine');
  assert.equal(r.seed, 42);
  assert.equal(r.textSize, ILHAM_V5_DEFAULTS.textSize);
  assert.equal(r.combo, ILHAM_V5_DEFAULTS.combo);
});

test('plan: a line becomes one segment, every word a step; it stays until the next line (back to back)', () => {
  const lyr = [line('i hate to see you cry', [0.033, 0.2, 0.433, 0.7, 0.933, 1.167], 1.55), line('my love is', [1.567, 1.833, 2.133], 2.6)];
  const segs = planIlhamV5(lyr, ILHAM_V5_DEFAULTS, 0, evenSteps);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0].steps.map((s) => s.word), [0, 1, 2, 3, 4, 5]);
  assert.equal(segs[0].until, segs[1].start);
  assert.equal(segs[0].backToBack, true);
  assert.equal(segs[1].backToBack, false);
  assert.ok(Math.abs(segs[1].until - (2.6 + ILHAM_V5_DEFAULTS.holdSec)) < 1e-9 || segs[1].until >= 2.133 + ILHAM_V5_DEFAULTS.holdSec - 1e-9);
  assert.equal(ilhamV5SegAt(segs, 0), -1);
  assert.equal(ilhamV5SegAt(segs, 0.5), 0);
  assert.equal(ilhamV5SegAt(segs, 1.6), 1);
  assert.equal(ilhamV5SegAt(segs, 99), -1);
  assert.equal(ilhamV5StepAt(segs[0], 0.21), 1);
  assert.deepEqual(ilhamV5CharsAt(segs[0], 1), [1, 4, 0, 0, 0, 0]);
});

test('plan: long lines are cut into balanced parts of at most maxWords words', () => {
  const words = 'one two three four five six seven eight nine ten'.split(' ');
  const segs = planIlhamV5([line(words.join(' '), words.map((_, i) => i * 0.3), 3.2)], { ...ILHAM_V5_DEFAULTS, maxWords: 4 }, 0, evenSteps);
  assert.deepEqual(segs.map((s) => s.words.length), [4, 4, 2]);
  assert.ok(segs.every((s) => s.words.length <= 4));
  assert.equal(segs.reduce((a, s) => a + s.words.length, 0), 10);
});

test('syllables: only long, long-sung words type in parts ("in–" -> "inside"); short or quick words land whole', () => {
  assert.equal(ilhamV5SplitsWord(ILHAM_V5_DEFAULTS, 'inside', 0.5), true);
  assert.equal(ilhamV5SplitsWord(ILHAM_V5_DEFAULTS, 'dying', 0.5), false, 'under 6 letters');
  assert.equal(ilhamV5SplitsWord(ILHAM_V5_DEFAULTS, 'inside', 0.1), false, 'sung too quickly');
  assert.equal(ilhamV5SplitsWord({ ...ILHAM_V5_DEFAULTS, syllables: false }, 'inside', 2), false);
  const segs = planIlhamV5([line('dying inside', [2.5, 2.933], 3.45)], ILHAM_V5_DEFAULTS, 0, evenSteps);
  const ws = segs[0].steps.map((s) => s.word);
  assert.equal(ws.filter((w) => w === 0).length, 1, '"dying" lands whole');
  assert.ok(ws.filter((w) => w === 1).length >= 2, '"inside" types in parts');
  // steps are strictly increasing, a frame apart at least
  const ts = segs[0].steps.map((s) => s.t);
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= 1 / 30 - 1e-9);
  assert.equal(ilhamV5PartText('inside', 2, 'dash'), 'in\u2013');
  assert.equal(ilhamV5PartText('inside', 2, 'tilde'), 'in~');
  assert.equal(ilhamV5PartText('inside', 2, 'none'), 'in');
  assert.equal(ilhamV5PartText('inside', 6, 'dash'), 'inside');
  assert.equal(ilhamV5PartText('inside', 0, 'dash'), '');
});

test('small then big: the block alternates on every step, first word big; it switches after the smear frame', () => {
  const s = ILHAM_V5_DEFAULTS;
  const big = s.popScale / 100;
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => ilhamV5StepScale(s, k)), [big, 1, big, 1, big, 1]);
  assert.deepEqual([0, 1, 2].map((k) => ilhamV5StepScale({ ...s, startBig: false }, k)), [1, big, 1]);
  assert.equal(ilhamV5StepScale({ ...s, popMode: 'off' }, 0), 1);
  // at the step (the smear frame) the old size, a frame later the new one
  assert.ok(Math.abs(ilhamV5ScaleAt(s, 3, 0) - big) < 1e-9);
  assert.ok(Math.abs(ilhamV5ScaleAt(s, 3, 1 / 30) - 1) < 1e-9);
  // pop & settle: lands big, eases back to 1
  const pop = { ...s, popMode: 'pop' as const, popSec: 0.1 };
  assert.ok(Math.abs(ilhamV5ScaleAt(pop, 4, 0) - big) < 1e-9);
  assert.ok(ilhamV5ScaleAt(pop, 4, 0.1) < big && ilhamV5ScaleAt(pop, 4, 0.1) > 1);
  assert.ok(Math.abs(ilhamV5ScaleAt(pop, 4, 1) - 1) < 1e-9);
  assert.equal(ilhamV5ScaleAt({ ...s, popMode: 'off' }, 2, 0), 1);
});

test('first word stretch: Intensity X / Y at the peak, Smoothness sets how it settles; default = reference 3.4x tall, ~0.05 s hold, normal by ~0.13 s', () => {
  const s = ILHAM_V5_DEFAULTS;
  assert.equal(s.stretchX, 1);
  assert.equal(s.stretchY, 3.4);
  assert.equal(s.stretchSmooth, 25);
  const tm = ilhamV5StretchTiming(s.stretchSmooth);
  assert.ok(Math.abs(tm.sec - 0.13) < 1e-9, `back to normal by ${tm.sec}`);
  assert.ok(Math.abs(tm.hold - 0.05) < 0.002, `hold ${tm.hold}`);
  assert.deepEqual(ilhamV5StretchAt(s, 0), { x: 1, y: 3.4 });
  assert.deepEqual(ilhamV5StretchAt(s, tm.hold * 0.9), { x: 1, y: 3.4 });
  const mid = ilhamV5StretchAt(s, (tm.hold + tm.sec) / 2);
  assert.ok(mid.y > 1 && mid.y < 3.4);
  assert.deepEqual(ilhamV5StretchAt(s, tm.sec), { x: 1, y: 1 });
  assert.deepEqual(ilhamV5StretchAt({ ...s, stretchOn: false }, 0), { x: 1, y: 1 });
  // X stretches the width the same way
  const wide = { ...s, stretchX: 2, stretchY: 1 };
  assert.deepEqual(ilhamV5StretchAt(wide, 0), { x: 2, y: 1 });
  // smoother = longer and softer; 0 snaps
  const t0 = ilhamV5StretchTiming(0);
  const t100 = ilhamV5StretchTiming(100);
  assert.ok(t0.sec < tm.sec && tm.sec < t100.sec);
  assert.ok(t100.sec > 0.5 && t100.hold === 0 && t100.soft === 1);
  assert.equal(tm.soft, 0, 'the reference keeps its fast quadratic snap');
  // the envelope only goes down after the hold
  let prev = 2;
  for (let dt = 0; dt <= t100.sec; dt += 0.01) {
    const e = ilhamV5StretchEnvelope({ stretchOn: true, stretchSmooth: 100 }, dt);
    assert.ok(e <= prev + 1e-9);
    prev = e;
  }
});

test('stretch: settings saved before v2 map to Intensity X / Y and Smoothness', () => {
  // the old defaults land on the new defaults
  const old = ilhamV5Settings(style({ v: 1, stretchAmount: 340, stretchWidth: 100, stretchHold: 0.05, stretchSec: 0.13, stretchBlur: 25 }));
  assert.equal(old.stretchY, 3.4);
  assert.equal(old.stretchX, 1);
  assert.equal(old.stretchSmooth, 25);
  // customised old values
  const c = ilhamV5Settings(style({ stretchAmount: 500, stretchWidth: 70, stretchSec: 0.4 }));
  assert.equal(c.stretchY, 5);
  assert.equal(c.stretchX, 0.7);
  assert.ok(Math.abs(ilhamV5StretchTiming(c.stretchSmooth).sec - 0.4) < 0.01, `smooth ${c.stretchSmooth}`);
  assert.equal(ilhamV5SmoothFromSec(0.03), 0);
  assert.equal(ilhamV5SmoothFromSec(5), 100);
  // new keys win over old ones
  const both = ilhamV5Settings(style({ stretchAmount: 500, stretchY: 2, stretchSec: 0.4, stretchSmooth: 10 }));
  assert.equal(both.stretchY, 2);
  assert.equal(both.stretchSmooth, 10);
  assert.ok(!('stretchAmount' in both) && !('stretchSec' in both) && !('stretchBlur' in both), 'old keys are not carried');
});

test('reveal: Every word types word by word, By line shows the whole line in one step, Auto picks per line', () => {
  const lyr = [line('i hate to see you cry', [0.033, 0.2, 0.433, 0.7, 0.933, 1.167], 1.55), line('so fast it all blurs', [2, 2.05, 2.1, 2.15, 2.2], 3)];
  const byWord = planIlhamV5(lyr, { ...ILHAM_V5_DEFAULTS, reveal: 'word' }, 0, evenSteps);
  assert.deepEqual(byWord.map((g) => g.byWord), [true, true]);
  assert.equal(byWord[1].steps.length, 5);
  const byLine = planIlhamV5(lyr, { ...ILHAM_V5_DEFAULTS, reveal: 'line' }, 0, evenSteps);
  assert.deepEqual(byLine.map((g) => g.byWord), [false, false]);
  assert.deepEqual(byLine[0].steps, [{ t: 0.033, word: ILHAM_V5_WHOLE_LINE, chars: 0 }]);
  assert.deepEqual(ilhamV5CharsAt(byLine[0], 0), [1, 4, 2, 3, 3, 3], 'every word whole at once');
  assert.equal(byLine[0].until, byLine[1].start);
  assert.equal(byLine[0].backToBack, true);
  // auto: the reference-paced line types word by word, the 0.05 s-apart line appears at once
  const auto = planIlhamV5(lyr, { ...ILHAM_V5_DEFAULTS, reveal: 'auto' }, 0, evenSteps);
  assert.deepEqual(auto.map((g) => g.byWord), [true, false]);
  // auto: a line with no word timings (the app spreads its words evenly) appears at once
  const lineOnly: LyricLine = { id: 'x', text: 'only the line was timed', start: 4, end: 8, words: [] };
  assert.equal(planIlhamV5([lineOnly], ILHAM_V5_DEFAULTS, 0, evenSteps)[0].byWord, false);
  assert.equal(planIlhamV5([lineOnly], { ...ILHAM_V5_DEFAULTS, reveal: 'word' }, 0, evenSteps)[0].byWord, true);
  // by line never splits syllables
  const syl = planIlhamV5([line('dying inside', [2.5, 2.933], 3.45)], { ...ILHAM_V5_DEFAULTS, reveal: 'line' }, 0, evenSteps);
  assert.equal(syl[0].steps.length, 1);
});

test('reveal: the Auto rule (word timings + median gap >= 0.12 s)', () => {
  assert.equal(ILHAM_V5_AUTO_MIN_GAP, 0.12);
  assert.equal(ilhamV5AutoByWord([0, 0.2, 0.4], true), true);
  assert.equal(ilhamV5AutoByWord([0, 0.12, 0.24], true), true, 'exactly at the threshold');
  assert.equal(ilhamV5AutoByWord([0, 0.05, 0.1, 0.6], true), false, 'one long gap does not make a fast line slow');
  assert.equal(ilhamV5AutoByWord([0, 0.3, 0.35, 0.65], true), true, 'median of 0.3 / 0.05 / 0.3');
  assert.equal(ilhamV5AutoByWord([0, 0.5], false), false, 'no word timings');
  assert.equal(ilhamV5AutoByWord([1], true), true, 'one word');
  assert.equal(ilhamV5RevealsByWord('word', [0, 0.01], false), true);
  assert.equal(ilhamV5RevealsByWord('line', [0, 1], true), false);
});

test('smear: full at the step, gone after typeSec; the words already there pre-smear right before the next step', () => {
  const s = ILHAM_V5_DEFAULTS;
  assert.equal(ilhamV5SmearAt(s, 0), 1);
  assert.ok(ilhamV5SmearAt(s, s.typeSec / 2) > 0);
  assert.equal(ilhamV5SmearAt(s, s.typeSec), 0);
  assert.equal(ilhamV5SmearAt({ ...s, typeOn: false }, 0), 0);
  assert.ok(ilhamV5PreSmearAt(s, s.typePre / 4) > 0.5);
  assert.equal(ilhamV5PreSmearAt(s, s.typePre * 2), 0);
  assert.equal(ilhamV5PreSmearAt({ ...s, typePre: 0 }, 0.001), 0);
});

test('exit: back to back lines smear out in the last exitSec; a line with a gap after it fades', () => {
  const s = ILHAM_V5_DEFAULTS;
  const b2b = { until: 2, backToBack: true };
  assert.deepEqual(ilhamV5ExitAt(s, b2b, 1), { smear: 0, alpha: 1 });
  assert.ok(ilhamV5ExitAt(s, b2b, 2 - s.exitSec / 2).smear > 0.5);
  assert.equal(ilhamV5ExitAt({ ...s, exitOn: false }, b2b, 1.999).smear, 0);
  const gap = { until: 5, backToBack: false };
  assert.equal(ilhamV5ExitAt(s, gap, 4).alpha, 1);
  assert.ok(ilhamV5ExitAt(s, gap, 5 - s.fadeOutSec / 2).alpha < 1);
  assert.ok(ilhamV5ExitAt(s, gap, 4.9999).alpha < 0.01);
});

test('rows: one row when it fits; else balanced rows with the shorter half on top, like the reference', () => {
  assert.deepEqual(ilhamV5Rows([50, 60], 10, 400), [[0, 1]]);
  assert.deepEqual(ilhamV5Rows([], 10, 400), []);
  // "i can fix all those lies": i 10, can 40, fix 30, all 30, those 60, lies 40 (space 12) -> 3 | 3
  assert.deepEqual(ilhamV5Rows([10, 40, 30, 30, 60, 40], 12, 200), [[0, 1, 2], [3, 4, 5]]);
  // "but i'm running to you": 2 | 3 (the wider row underneath)
  const r = ilhamV5Rows([40, 40, 90, 25, 40], 10, 200);
  assert.deepEqual(r, [[0, 1], [2, 3, 4]]);
  // "my love is / dying inside": real widths at the reference size, row limit 422 px
  assert.deepEqual(ilhamV5Rows([97, 117, 42, 126, 136], 11, 422), [[0, 1, 2], [3, 4]]);
  // "but i’m / smiling for you": the wider half goes underneath
  assert.deepEqual(ilhamV5Rows([93, 50, 190, 72, 73], 11, 422), [[0, 1], [2, 3, 4]]);
  // a word wider than the row gets its own row and never loops
  assert.deepEqual(ilhamV5Rows([500, 20], 10, 100), [[0], [1]]);
  // three rows when two cannot fit
  assert.equal(ilhamV5Rows([90, 90, 90, 90, 90, 90], 10, 200).length, 3);
});

test('unit: 1 at the reference 960x720; height-led in 16:9, width-led in 9:16', () => {
  assert.equal(ilhamV5Unit(960, 720), 1);
  assert.equal(ilhamV5Unit(1920, 1080), 1.5);
  assert.equal(ilhamV5Unit(1080, 1920), 1.125);
});

test('curly quotes: i\'m -> i’m, "x" -> “x”', () => {
  assert.equal(ilhamV5Curly("i'm hiding"), 'i\u2019m hiding');
  assert.equal(ilhamV5Curly('say "hey"'), 'say \u201Chey\u201D');
  assert.equal(ilhamV5Curly("won't"), 'won\u2019t');
});

test('registered: preset (Black & White, Arial Narrow), library entry in the ilham family, imported video as its background', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'ilham-v5');
  assert.ok(p, 'ilham v5 preset');
  assert.equal(p!.patch.animationStyle, 'ilham-v5');
  assert.equal(p!.patch.fontFamily, 'Arial Narrow');
  assert.equal(p!.swatchBg, '#000000');
  assert.equal(p!.swatchFg, '#FFFFFF');
  const fam = STYLE_FAMILIES.find((f) => f.id === 'ilham');
  assert.ok(fam?.styles.some((s) => s.id === 'ilham-v5' && s.version === 'v5'));
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'ilham-v5', backdropMode: 'solid' }), true);
});

test('rows: Most rows goes 1-5 (default 2, the reference) and is a maximum, never padded', () => {
  assert.equal(ILHAM_V5_DEFAULTS.maxRows, 2);
  assert.equal(ILHAM_V5_SPEC.maxRows.min, 1);
  assert.equal(ILHAM_V5_SPEC.maxRows.max, 5);
  assert.equal(ilhamV5Settings(style({ maxRows: 5 })).maxRows, 5);
  assert.equal(ilhamV5Settings(style({ maxRows: 9 })).maxRows, 5);
  assert.equal(ilhamV5Settings(style({ maxRows: 0 })).maxRows, 1);
});

// fake measuring: every letter 0.42 em wide, a space 0.25 em (about Arial Narrow)
const fakeFit = (words: string[]) => (em: number) => ({ widths: words.map((w) => w.length * 0.42 * em), space: 0.25 * em });
const fitFor = (text: string, W: number, H: number, maxRows: number) => {
  const unit = ilhamV5Unit(W, H);
  const words = text.split(' ');
  const s = ILHAM_V5_DEFAULTS;
  const r = ilhamV5FitRows(fakeFit(words), { em: 69 * unit, rowMax: (s.rowWidth / 100) * 960 * unit, maxRows, maxBlockW: W * 0.92, frameH: H, lineGap: s.lineGap, popMax: s.popScale / 100 });
  const rowW = r.rows.map((row) => row.reduce((a, i, j) => a + r.widths[i] + (j ? r.space : 0), 0));
  return { ...r, rowW, words, unit };
};

test('rows: with max 5 a short line stays on 1 row and longer lines take only the rows they need (9:16 and 16:9)', () => {
  for (const [W, H] of [[1080, 1920], [1920, 1080]] as const) {
    const short = fitFor('i hate', W, H, 5);
    assert.equal(short.rows.length, 1, `${W}x${H}: short line one row`);
    assert.equal(short.em, 69 * short.unit, 'not shrunk');
    const two = fitFor('i hate to see you cry', W, H, 5);
    assert.ok(two.rows.length <= 2, `${W}x${H}: reference line ${two.rows.length} rows`);
    // the same short line with max 1 / 2 / 5 is identical: the max never adds rows
    assert.deepEqual(fitFor('i hate', W, H, 1).rows, short.rows);
    assert.deepEqual(fitFor('i hate', W, H, 2).rows, short.rows);
  }
});

test('rows: long lines use 3-5 balanced rows up to the max, keep every word in order, and fit the frame (9:16 and 16:9)', () => {
  const long = 'and every single night i keep on thinking about the way you used to look at me';
  for (const [W, H] of [[1080, 1920], [1920, 1080]] as const) {
    let prevRows = 0;
    for (const maxRows of [1, 2, 3, 4, 5]) {
      const r = fitFor(long, W, H, maxRows);
      assert.ok(r.rows.length >= 1 && r.rows.length <= maxRows, `${W}x${H} max ${maxRows}: ${r.rows.length} rows`);
      assert.deepEqual(r.rows.flat(), r.words.map((_, i) => i), 'every word once, in order');
      const big = r.em * (ILHAM_V5_DEFAULTS.popScale / 100);
      assert.ok(Math.max(...r.rowW) * (ILHAM_V5_DEFAULTS.popScale / 100) <= W * 0.92 + 1e-6, `${W}x${H} max ${maxRows}: fits the width`);
      assert.ok(big * (ILHAM_V5_DEFAULTS.lineGap / 100) * r.rows.length <= H * 0.85 + 1e-6, `${W}x${H} max ${maxRows}: fits the height`);
      assert.ok(r.rows.length >= prevRows, 'a higher max never gives fewer rows');
      prevRows = r.rows.length;
    }
    // with room for 5 rows the 17-word line wraps to more than 2 rows in portrait instead of shrinking
    if (W < H) {
      const r5 = fitFor(long, W, H, 5);
      const r2 = fitFor(long, W, H, 2);
      assert.ok(r5.rows.length >= 3, `portrait max 5: ${r5.rows.length} rows`);
      assert.ok(r5.em >= r2.em, 'more rows = bigger text than squeezing into 2');
      // balanced: no row more than ~2x as wide as another
      assert.ok(Math.max(...r5.rowW) <= 2.2 * Math.min(...r5.rowW), `balanced: ${r5.rowW.map((w) => w.toFixed(0)).join(' / ')}`);
    }
  }
});

test('auto invert: on by default, word by word; saved values are kept and broken ones fall back', () => {
  assert.equal(ILHAM_V5_DEFAULTS.autoInvert, true);
  assert.equal(ILHAM_V5_DEFAULTS.invertBy, 'word');
  assert.equal(ilhamV5Settings(null).autoInvert, true);
  assert.equal(ilhamV5Settings(style({})).invertBy, 'word');
  assert.equal(ilhamV5Settings(style({ autoInvert: false })).autoInvert, false);
  assert.equal(ilhamV5Settings(style({ invertBy: 'line' })).invertBy, 'line');
  assert.equal(ilhamV5Settings(style({ invertBy: 'nope' })).invertBy, 'word');
  assert.equal(ilhamV5Settings(style({ autoInvert: 'yes' })).autoInvert, true);
});

test('auto invert beats: every word, every syllable and every word-finisher step; first word normal, next inverted', () => {
  const lyr = [line('i hate to see you cry', [0.033, 0.2, 0.433, 0.7, 0.933, 1.167], 1.55), line('my love is', [1.567, 1.833, 2.133], 2.6)];
  const segs = planIlhamV5(lyr, ILHAM_V5_DEFAULTS, 0, evenSteps);
  const beats = ilhamV5InvertBeats(segs, 'word');
  assert.deepEqual(beats, segs.flatMap((g) => g.steps.map((st) => st.t)), 'every word step is a beat');
  assert.equal(beats.length, 9);
  // before the first word nothing is inverted; the first word stays normal, the next is inverted, ...
  assert.equal(ilhamV5InvertCount(beats, 0), 0);
  assert.equal(ilhamV5InvertedAt(beats, 0), false);
  assert.deepEqual(beats.map((t) => ilhamV5InvertedAt(beats, t + 0.001)), [false, true, false, true, false, true, false, true, false]);
  // parity carries across lines: after "cry" (6th beat) still inverted; "my" (7th beat) normal again; "love" (8th) inverted
  assert.equal(ilhamV5InvertedAt(beats, 1.5), true, 'after "cry" (6th), before "my" (7th)');
  assert.equal(ilhamV5InvertedAt(beats, beats[6] + 0.001), false, '"my" normal');
  assert.equal(ilhamV5InvertedAt(beats, beats[7] + 0.001), true, '"love" inverted');
  // by line: one beat per line
  const byLine = ilhamV5InvertBeats(segs, 'line' as IlhamV5InvertBy);
  assert.deepEqual(byLine, segs.map((g) => g.start));
  assert.deepEqual(byLine.map((t) => ilhamV5InvertedAt(byLine, t + 0.001)), [false, true]);
  // syllables count too: "inside" types in two steps ("in–" -> "inside"), each one a beat
  const syl = planIlhamV5([line('dying inside', [2.5, 2.933], 3.45)], ILHAM_V5_DEFAULTS, 0, evenSteps);
  const sb = ilhamV5InvertBeats(syl, 'word');
  assert.equal(sb.length, 3, 'dying + two syllables of inside');
  assert.deepEqual(sb.map((t) => ilhamV5InvertedAt(sb, t + 0.001)), [false, true, false]);
  // beats closer than a frame are dropped (two swaps in one frame would cancel)
  const tight = planIlhamV5([line('a b', [0.5, 0.5 + 0.005], 1)], { ...ILHAM_V5_DEFAULTS, reveal: 'word', syllables: false }, 0, evenSteps);
  const tb = ilhamV5InvertBeats(tight, 'word');
  assert.equal(tb.length, tight[0].steps.length);
  for (let i = 1; i < tb.length; i++) assert.ok(tb[i] - tb[i - 1] >= 1 / 30 - 1e-9);
});

test('word finisher: typing steps type the word "per-" -> "perfect-" -> "perfection" and each step is an invert beat', () => {
  const lyr = [line('you are perfection', [0.5, 0.8, 1.0], 2.2)];
  const segs = planIlhamV5(lyr, ILHAM_V5_DEFAULTS, 0, evenSteps, { mode: 'typing', sym: '-', keepMark: false });
  assert.equal(segs[0].byWord, true, 'a typing finisher always reveals word by word');
  const steps = segs[0].steps;
  const perf = steps.filter((st) => st.word === 2);
  assert.deepEqual(perf.map((st) => st.text), ['per-', 'perfect-', 'perfection']);
  assert.deepEqual(perf.map((st) => st.chars), [3, 7, 10], 'chars = the syllables without the mark');
  assert.equal(segs[0].words[2].text, 'perfection', 'laid out as the finished word');
  // every finisher step is an invert beat: "per-" normal, "perfect-" inverted, "perfection" normal
  const beats = ilhamV5InvertBeats(segs, 'word');
  assert.deepEqual(beats, steps.map((st) => st.t));
  assert.deepEqual(perf.map((st) => ilhamV5InvertedAt(beats, st.t + 0.001)), [false, true, false]);
  // keep mark: the finished word keeps the mark and is laid out with it
  const keep = planIlhamV5(lyr, ILHAM_V5_DEFAULTS, 0, evenSteps, { mode: 'typing', sym: '-', keepMark: true });
  assert.deepEqual(keep[0].steps.filter((st) => st.word === 2).map((st) => st.text), ['per-', 'perfect-', 'perfection-']);
  assert.equal(keep[0].words[2].text, 'perfection-');
  // a word too short to split lands whole, with no mark
  assert.deepEqual(steps.filter((st) => st.word === 0).map((st) => st.text), [undefined]);
  assert.equal(steps.find((st) => st.word === 0)!.chars, 3);
  // line-end: the mark sits on each line's last word only
  const end = planIlhamV5([line('you are perfection', [0.5, 0.8, 1.0], 2.2), line('my love is', [3, 3.5, 4], 5)], ILHAM_V5_DEFAULTS, 0, evenSteps, { mode: 'line-end', sym: '~' });
  assert.deepEqual(end[0].words.map((w) => w.text), ['you', 'are', 'perfection~']);
  assert.deepEqual(end[1].words.map((w) => w.text), ['my', 'love', 'is~']);
});
