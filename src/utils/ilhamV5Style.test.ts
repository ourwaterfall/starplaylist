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
  ilhamV5Unit,
  planIlhamV5,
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
      stretchHold: 0.4,
      stretchSec: 0.05,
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
  assert.ok(s.stretchSec > s.stretchHold, 'the stretch always ends after its hold');
});

test('settings: every number has a spec range, every default sits inside it, and valid values are kept', () => {
  for (const k of Object.keys(ILHAM_V5_SPEC) as IlhamV5NumKey[]) {
    const sp = ILHAM_V5_SPEC[k];
    const d = ILHAM_V5_DEFAULTS[k] as number;
    assert.ok(d >= sp.min && d <= sp.max, `${k} default ${d} outside ${sp.min}..${sp.max}`);
    const mid = Math.round(((sp.min + sp.max) / 2) / sp.step) * sp.step;
    const got = ilhamV5Settings(style({ [k]: mid }))[k] as number;
    if (k === 'stretchSec') assert.ok(got >= mid);
    else assert.ok(Math.abs(got - (k === 'maxRows' || k === 'maxWords' || k === 'syllableMinLetters' ? Math.round(mid) : mid)) < 1e-9, `${k} kept`);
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

test('first word stretch: tall for the hold, back to normal by stretchSec; off = never', () => {
  const s = ILHAM_V5_DEFAULTS;
  assert.equal(ilhamV5StretchAt(s, 0), s.stretchAmount / 100);
  assert.equal(ilhamV5StretchAt(s, s.stretchHold * 0.9), s.stretchAmount / 100);
  const mid = ilhamV5StretchAt(s, (s.stretchHold + s.stretchSec) / 2);
  assert.ok(mid > 1 && mid < s.stretchAmount / 100);
  assert.equal(ilhamV5StretchAt(s, s.stretchSec), 1);
  assert.equal(ilhamV5StretchAt({ ...s, stretchOn: false }, 0), 1);
  assert.equal(ilhamV5StretchAt(s, -0.01), 1);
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
