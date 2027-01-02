/**
 * ourplaylist v2 (2027-01-02): Effects pattern (op2FxOrder.ts) — the ordered steps (effect on Normal
 * words / Big words / Both, lasting N lines), In order vs Random order, the Start step, and how the
 * steps drive the text effects' settings per line (op2FxOrderLineSettings, op2TextFx, op2FontChoices).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OP2_VERSION, buildOp2Plan, ourplaylist2Settings, type Op2Plan, type Ourplaylist2Settings } from './ourplaylist2Style';
import {
  OP2_FX_ORDER_DEFAULTS,
  OP2_FX_ORDER_DEFAULT_STEPS,
  OP2_FX_ORDER_EFFECTS,
  OP2_FX_ORDER_EFFECT_KINDS,
  OP2_FX_ORDER_EFFECT_LABELS,
  OP2_FX_ORDER_MODES,
  OP2_FX_ORDER_MODE_LABELS,
  OP2_FX_ORDER_RANGES,
  op2FxOrderAddStep,
  op2FxOrderAssignments,
  op2FxOrderCanTarget,
  op2FxOrderChoices,
  op2FxOrderEffectEnabled,
  op2FxOrderEnablePatch,
  op2FxOrderLineSettings,
  op2FxOrderMentioned,
  op2FxOrderNewStep,
  op2FxOrderOffInSteps,
  op2FxOrderStepAt,
  op2FxOrderStepIndex,
  op2FxOrderTargetNote,
  op2FxOrderTargets,
  op2FxOrderTakes,
  sanitizeOp2FxOrder,
  sanitizeOp2FxOrderStep,
  sanitizeOp2FxOrderSteps,
  type Op2FxOrderLine,
  type Op2FxOrderPlan,
  type Op2FxOrderSettings,
  type Op2FxOrderStep,
} from './op2FxOrder';
import { OP2_FX_KIND_LABELS } from './op2FxPattern';
import { OP2_TEXTFX_DEFAULTS, op2FontChoices, sanitizeOp2TextFx } from './op2TextFx';

// ---- helpers -------------------------------------------------------------------------------------------
const st = (effect: Op2FxOrderStep['effect'], target: Op2FxOrderStep['target'], count = 1): Op2FxOrderStep => ({ effect, target, count });
const ord = (patch: Partial<Op2FxOrderSettings> = {}): Op2FxOrderSettings => ({ ...OP2_FX_ORDER_DEFAULTS, fxOrderOn: true, fxOrderSteps: OP2_FX_ORDER_DEFAULTS.fxOrderSteps.map((s) => ({ ...s })), ...patch });
// a plan of lines of the given kinds (true = big screen)
const plan = (bigs: boolean[]): Op2FxOrderPlan => ({ lines: bigs.map((big, index): Op2FxOrderLine => ({ index, big, words: ['a', 'b'] })) });
const alternating = (n: number) => Array.from({ length: n }, (_, i) => i % 2 === 1);
const seq = (p: Op2FxOrderPlan, o: Op2FxOrderSettings) => [...op2FxOrderAssignments(p, o)];
// every effect switched off (the text effects' defaults have Line sweep and Text spacing on)
const FX_OFF = { sweepOn: false, spacingOn: false, fontRandOn: false, fadeOn: false, ghostOn: false, irisOn: false, zoomOn: false, bandOn: false };
const lyricLine = (ws: Array<[string, number, number]>, end?: number): LyricLine =>
  ({ id: `${ws[0][0]}${ws[0][1]}`, start: ws[0][1], end: end ?? ws[ws.length - 1][2], text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, e]) => ({ text, start, end: e, sungEnd: e })) }) as unknown as LyricLine;
// 7 lines, big words alternate: 0 normal, 1 big, 2 normal, 3 big, 4 normal, 5 big, 6 normal
const SONG: LyricLine[] = [
  lyricLine([['feeling', 0.3, 0.7], ['like', 0.7, 1.0]], 2.5),
  lyricLine([['too', 2.6, 2.9], ['much', 2.9, 4.9]], 5.0),
  lyricLine([['nothing', 5.1, 5.6], ['else', 5.6, 6.0]], 7.0),
  lyricLine([['for', 7.1, 7.4], ['ever', 7.4, 9.9]], 10.0),
  lyricLine([['keep', 10.1, 10.4], ['on', 10.4, 10.7]], 12.0),
  lyricLine([['so', 12.1, 12.3], ['good', 12.3, 13.8]], 14.5),
  lyricLine([['last', 14.6, 15.0], ['line', 15.0, 15.4]], 16.5),
];
const settings = (patch: Partial<Ourplaylist2Settings> = {}): Ourplaylist2Settings => ({ ...ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never), reveal: 'word', ...patch });
const planOf = (s: Ourplaylist2Settings): Op2Plan => buildOp2Plan(SONG, s, 20);

// ---- 1. Defaults and labels ---------------------------------------------------------------------------
test('defaults: off, In order, start at step 1, three example steps, own patterns not kept', () => {
  assert.equal(OP2_FX_ORDER_DEFAULTS.fxOrderOn, false);
  assert.equal(OP2_FX_ORDER_DEFAULTS.fxOrderMode, 'order');
  assert.equal(OP2_FX_ORDER_DEFAULTS.fxOrderStart, 1);
  assert.equal(OP2_FX_ORDER_DEFAULTS.fxOrderAlso, false);
  assert.deepEqual(OP2_FX_ORDER_DEFAULTS.fxOrderSteps, [st('sweep', 'normal'), st('zoom', 'big'), st('ghost', 'normal')]);
  // the text effects' defaults carry the same values, off, with their own step objects
  assert.equal(OP2_TEXTFX_DEFAULTS.fxOrderOn, false);
  assert.deepEqual(OP2_TEXTFX_DEFAULTS.fxOrderSteps, OP2_FX_ORDER_DEFAULTS.fxOrderSteps);
  assert.notEqual(OP2_TEXTFX_DEFAULTS.fxOrderSteps, OP2_FX_ORDER_DEFAULTS.fxOrderSteps);
  assert.notEqual(OP2_TEXTFX_DEFAULTS.fxOrderSteps[0], OP2_FX_ORDER_DEFAULTS.fxOrderSteps[0]);
  // labels the panel shows
  assert.equal(OP2_FX_ORDER_EFFECT_LABELS.none, 'Plain (no effect)');
  assert.equal(OP2_FX_ORDER_EFFECT_LABELS.sweep, 'Line sweep');
  assert.equal(OP2_FX_ORDER_EFFECT_LABELS.zoom, 'Big-word zoom burst');
  assert.deepEqual(OP2_FX_ORDER_MODES, ['order', 'random']);
  assert.equal(OP2_FX_ORDER_MODE_LABELS.order, 'In order');
  assert.equal(OP2_FX_ORDER_MODE_LABELS.random, 'Random order');
  assert.equal(OP2_FX_ORDER_RANGES.stepsMax, 6, 'at most 6 steps');
  assert.deepEqual([...OP2_FX_ORDER_RANGES.count], [1, 8]);
  // every effect has a label and at least one target; Font changer and zoom burst only on big words
  for (const fx of OP2_FX_ORDER_EFFECTS) {
    assert.ok(OP2_FX_ORDER_EFFECT_LABELS[fx], fx);
    assert.ok(OP2_FX_ORDER_EFFECT_KINDS[fx].length > 0, fx);
  }
  assert.deepEqual([...OP2_FX_ORDER_EFFECT_KINDS.font], ['big']);
  assert.deepEqual([...OP2_FX_ORDER_EFFECT_KINDS.zoom], ['big']);
  assert.deepEqual([...OP2_FX_ORDER_EFFECT_KINDS.fade], ['normal']);
  assert.deepEqual([...OP2_FX_ORDER_EFFECT_KINDS.ghost], ['normal']);
  assert.deepEqual([...OP2_FX_ORDER_EFFECT_KINDS.sweep], ['normal', 'big', 'both']);
});

// ---- 2. Saved values (sanitize) -------------------------------------------------------------------------
test('sanitize: missing or wrong types give the defaults; a bad step is repaired', () => {
  assert.deepEqual(sanitizeOp2FxOrder({}), OP2_FX_ORDER_DEFAULTS);
  assert.deepEqual(sanitizeOp2FxOrder({ fxOrderOn: 'yes', fxOrderMode: 'shuffle', fxOrderStart: 'x', fxOrderSteps: 'nope', fxOrderAlso: 1, fxOrderSeed: null }), OP2_FX_ORDER_DEFAULTS);
  // unknown effect -> the default step's effect; a target the effect cannot take -> its first target
  assert.deepEqual(sanitizeOp2FxOrderStep({ effect: 'explode', target: 'big', count: 2 }, st('sweep', 'normal')), st('sweep', 'big', 2));
  assert.deepEqual(sanitizeOp2FxOrderStep({ effect: 'explode', target: 'big', count: 2 }, st('fade', 'normal')), st('fade', 'normal', 2), 'big is not a target Fade in text can take');
  assert.deepEqual(sanitizeOp2FxOrderStep({ effect: 'font', target: 'normal', count: 1 }), st('font', 'big'));
  assert.deepEqual(sanitizeOp2FxOrderStep({ effect: 'zoom', target: 'both', count: 3 }), st('zoom', 'big', 3));
  assert.deepEqual(sanitizeOp2FxOrderStep({ effect: 'fade', target: 'big', count: 1 }), st('fade', 'normal'));
  assert.deepEqual(sanitizeOp2FxOrderStep(null, st('band', 'both', 4)), st('band', 'both', 4));
  // count clamps to 1 - 8 and rounds
  assert.equal(sanitizeOp2FxOrderStep({ effect: 'sweep', target: 'both', count: 0 }).count, 1);
  assert.equal(sanitizeOp2FxOrderStep({ effect: 'sweep', target: 'both', count: 99 }).count, 8);
  assert.equal(sanitizeOp2FxOrderStep({ effect: 'sweep', target: 'both', count: 2.6 }).count, 3);
  // the list: not an array -> defaults; empty stays empty; at most 6 steps (an older save with more is cut to 6)
  assert.deepEqual(sanitizeOp2FxOrderSteps(undefined), OP2_FX_ORDER_DEFAULTS.fxOrderSteps);
  assert.deepEqual(sanitizeOp2FxOrderSteps([]), []);
  const many = Array.from({ length: 30 }, () => st('sweep', 'both', 2));
  assert.equal(sanitizeOp2FxOrderSteps(many).length, 6);
  // a style saved before the 6-step limit (e.g. 8 steps) keeps its first 6, in order
  const saved8 = [st('sweep', 'normal'), st('fade', 'normal'), st('ghost', 'normal'), st('iris', 'both'), st('zoom', 'big'), st('band', 'both'), st('font', 'big'), st('spacing', 'both')];
  assert.deepEqual(sanitizeOp2FxOrderSteps(saved8), saved8.slice(0, 6), 'cut to the first 6');
  assert.equal(sanitizeOp2FxOrder({ fxOrderOn: true, fxOrderStart: 8, fxOrderSteps: saved8 }).fxOrderStart, 6, 'Start step clamps to the 6 kept steps');
});
test('sanitize: Start step clamps to the list; Random order, Also keep and seed round-trip', () => {
  const steps = [st('sweep', 'normal'), st('fade', 'normal', 2)];
  const r = sanitizeOp2FxOrder({ fxOrderOn: true, fxOrderMode: 'random', fxOrderStart: 9, fxOrderSteps: steps, fxOrderAlso: true, fxOrderSeed: 42 });
  assert.equal(r.fxOrderOn, true);
  assert.equal(r.fxOrderMode, 'random');
  assert.equal(r.fxOrderStart, 2, 'clamped to the last step');
  assert.equal(r.fxOrderAlso, true);
  assert.equal(r.fxOrderSeed, 42);
  assert.deepEqual(r.fxOrderSteps, steps);
  assert.equal(sanitizeOp2FxOrder({ fxOrderStart: 0, fxOrderSteps: steps }).fxOrderStart, 1);
  assert.equal(sanitizeOp2FxOrder({ fxOrderStart: 5, fxOrderSteps: [] }).fxOrderStart, 1, 'empty list -> start 1');
  assert.equal(sanitizeOp2FxOrder({ fxOrderSeed: -5 }).fxOrderSeed, 0);
  assert.equal(sanitizeOp2FxOrder({ fxOrderSeed: 1e9 }).fxOrderSeed, 99999);
  // through the text effects' sanitizer (what a saved style goes through)
  const fx = sanitizeOp2TextFx({ fxOrderOn: true, fxOrderMode: 'random', fxOrderStart: 2, fxOrderSteps: [{ effect: 'font', target: 'normal', count: 3 }], fxOrderAlso: true, fxOrderSeed: 7 });
  assert.equal(fx.fxOrderOn, true);
  assert.equal(fx.fxOrderMode, 'random');
  assert.equal(fx.fxOrderStart, 1, 'one step -> start 1');
  assert.equal(fx.fxOrderAlso, true);
  assert.equal(fx.fxOrderSeed, 7);
  assert.deepEqual(fx.fxOrderSteps, [st('font', 'big', 3)]);
  const off = sanitizeOp2TextFx({});
  assert.equal(off.fxOrderOn, false);
  assert.deepEqual(off.fxOrderSteps, OP2_FX_ORDER_DEFAULTS.fxOrderSteps);
});

// ---- 3. The sequence in order ----------------------------------------------------------------------------
test('off or empty: no line gets a step', () => {
  const p = plan(alternating(6));
  assert.deepEqual(seq(p, ord({ fxOrderOn: false })), [-1, -1, -1, -1, -1, -1]);
  assert.deepEqual(seq(p, ord({ fxOrderSteps: [] })), [-1, -1, -1, -1, -1, -1]);
  assert.equal(op2FxOrderStepIndex(p, p.lines[0], ord({ fxOrderOn: false })), -1);
  assert.equal(op2FxOrderStepAt(p, p.lines[0], ord({ fxOrderOn: false })), null);
});
test('in order: each step takes its count of lines of its target, then the next step, cycling', () => {
  // sweep on normal words for 2 lines, zoom on big words for 1 line
  const o = ord({ fxOrderSteps: [st('sweep', 'normal', 2), st('zoom', 'big', 1)] });
  // normal, big, normal, big, big, normal, normal, big
  const p = plan([false, true, false, true, true, false, false, true]);
  // sweep takes normal lines 0, 2; zoom takes big line 3; sweep takes normal lines 5, 6; zoom takes big line 7
  assert.deepEqual(seq(p, o), [0, -1, 0, 1, -1, 0, 0, 1]);
});
test('a step waits for its target: lines of another kind in between are skipped, not consumed', () => {
  const o = ord({ fxOrderSteps: [st('fade', 'normal', 1), st('zoom', 'big', 1)] });
  // normal, big, big, big, normal: fade takes line 0, zoom takes line 1, then fade waits for a normal
  // line: lines 2 and 3 (big) stay plain, line 4 (normal) is fade's
  const p = plan([false, true, true, true, false]);
  assert.deepEqual(seq(p, o), [0, 1, -1, -1, 0]);
  // a step whose target never comes simply never lands
  const allNormal = plan([false, false, false, false]);
  assert.deepEqual(seq(allNormal, ord({ fxOrderSteps: [st('fade', 'normal'), st('zoom', 'big')] })), [0, 0, 0, 0]);
  // ... and a step whose kind has run out is dropped, so the steps after it still land
  const tail = plan([false, false, true, true]);
  // sweep takes normal line 0; zoom takes big line 2; sweep waits for normal (none left) -> dropped; zoom takes line 3
  assert.deepEqual(seq(tail, ord({ fxOrderSteps: [st('sweep', 'normal'), st('zoom', 'big')] })), [0, -1, 1, 1]);
  // a song with only big lines still runs its big-word steps (the normal-word steps are dropped)
  const allBig = plan([true, true, true]);
  assert.deepEqual(seq(allBig, ord({ fxOrderSteps: [st('sweep', 'normal'), st('zoom', 'big'), st('font', 'big')] })), [1, 2, 1]);
});
test('"Both" takes either kind; Plain is a step too', () => {
  const o = ord({ fxOrderSteps: [st('sweep', 'both', 1), st('none', 'both', 1)] });
  assert.deepEqual(seq(plan([false, true, false, true]), o), [0, 1, 0, 1]);
  // start at the Plain step: the first line is plain (no effect)
  assert.deepEqual(seq(plan([false, true, false, true]), { ...o, fxOrderStart: 2 }), [1, 0, 1, 0]);
});
test('Start step: the list order begins at that step and wraps round', () => {
  const o = ord({ fxOrderSteps: [st('sweep', 'normal'), st('fade', 'normal'), st('ghost', 'normal')], fxOrderStart: 2 });
  assert.deepEqual(seq(plan(alternating(7).map(() => false)), o), [1, 2, 0, 1, 2, 0, 1]);
  const wrap = { ...o, fxOrderStart: 3 };
  assert.deepEqual(seq(plan(alternating(7).map(() => false)), wrap), [2, 0, 1, 2, 0, 1, 2]);
  // out-of-range start is clamped to the list
  assert.deepEqual(seq(plan([false, false, false]), { ...o, fxOrderStart: 99 }), [2, 0, 1]);
});
test('assignments are cached per plan and settings and follow the settings when they change', () => {
  const p = plan(alternating(8));
  const a = op2FxOrderAssignments(p, ord());
  assert.equal(op2FxOrderAssignments(p, ord()), a, 'same plan + same settings -> the same array');
  const b = op2FxOrderAssignments(p, ord({ fxOrderMode: 'random', fxOrderSeed: 3 }));
  assert.notEqual(b, a);
  assert.notDeepEqual([...b], [...a]);
  assert.equal(op2FxOrderStepIndex(p, p.lines[3], ord({ fxOrderSteps: [st('sweep', 'normal')] })), -1, 'a line no step targets has no step');
  assert.equal(op2FxOrderStepAt(p, p.lines[0], ord({ fxOrderSteps: [st('sweep', 'normal')] }))?.effect, 'sweep');
});

// ---- 4. Random order ------------------------------------------------------------------------------------
test('random: the same seed always gives the same sequence; another seed gives another one', () => {
  const steps = [st('sweep', 'both'), st('fade', 'both'), st('ghost', 'both'), st('band', 'both')];
  const p = plan(alternating(24).map(() => false));
  const a = seq(p, ord({ fxOrderMode: 'random', fxOrderSteps: steps, fxOrderSeed: 5 }));
  const again = seq(plan(alternating(24).map(() => false)), ord({ fxOrderMode: 'random', fxOrderSteps: steps, fxOrderSeed: 5 }));
  assert.deepEqual(a, again);
  const seeds = [5, 6, 7, 8, 9, 10].map((seed) => seq(p, ord({ fxOrderMode: 'random', fxOrderSteps: steps, fxOrderSeed: seed })).join(','));
  assert.ok(new Set(seeds).size > 1, 'a new shuffle changes the sequence');
  // still a permutation of the steps in every pass
  for (let i = 0; i < a.length; i += 4) assert.deepEqual([...a.slice(i, i + 4)].sort(), [0, 1, 2, 3], `pass ${i / 4}`);
});
test('random: the first pass starts on the Start step, and a pass never opens on the step the last one closed with', () => {
  const steps = [st('sweep', 'both'), st('fade', 'both'), st('ghost', 'both')];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const a = seq(plan(Array.from({ length: 15 }, () => false)), ord({ fxOrderMode: 'random', fxOrderSteps: steps, fxOrderStart: 2, fxOrderSeed: seed }));
    assert.equal(a[0], 1, `seed ${seed}: starts on step 2`);
    for (let i = 3; i < a.length; i += 3) assert.notEqual(a[i], a[i - 1], `seed ${seed}: pass at ${i} repeats the last step`);
    for (let i = 0; i < a.length; i += 3) assert.deepEqual([...a.slice(i, i + 3)].sort(), [0, 1, 2]);
  }
});
test('random with a count: a step still holds its count of lines', () => {
  const o = ord({ fxOrderMode: 'random', fxOrderSteps: [st('sweep', 'both', 3), st('fade', 'both', 1)], fxOrderSeed: 11 });
  const a = seq(plan(Array.from({ length: 8 }, () => false)), o);
  // every pass of 4 lines holds three of step 0 and one of step 1
  assert.equal(a.slice(0, 4).filter((x) => x === 0).length, 3);
  assert.equal(a.slice(0, 4).filter((x) => x === 1).length, 1);
  assert.equal(a.slice(4, 8).filter((x) => x === 0).length, 3);
  assert.equal(a.slice(4, 8).filter((x) => x === 1).length, 1);
});
test('random with one step is just that step', () => {
  assert.deepEqual(seq(plan([false, true, false]), ord({ fxOrderMode: 'random', fxOrderSteps: [st('sweep', 'both')], fxOrderSeed: 9 })), [0, 0, 0]);
});

// ---- 5. Which effect takes a line (op2FxOrderTakes) -------------------------------------------------------
test('takes: off or an effect not in any step -> null (its own Pattern decides, as before)', () => {
  const p = plan(alternating(6));
  const steps = [st('sweep', 'normal'), st('zoom', 'big')];
  assert.equal(op2FxOrderTakes(p, p.lines[0], 'sweep', ord({ fxOrderOn: false, fxOrderSteps: steps })), null);
  assert.equal(op2FxOrderTakes(p, p.lines[0], 'ghost', ord({ fxOrderSteps: steps })), null, 'ghost is not in a step');
  assert.deepEqual([...op2FxOrderMentioned({ fxOrderSteps: steps })].sort(), ['sweep', 'zoom']);
  assert.equal(op2FxOrderMentioned({ fxOrderSteps: [st('none', 'both')] }).size, 0, 'Plain names no effect');
});
test('takes: true on the step that lands on the line, false on the other lines, null with "Also keep"', () => {
  const p = plan(alternating(6));
  const steps = [st('sweep', 'normal', 1), st('zoom', 'big', 1), st('fade', 'normal', 1)];
  const o = ord({ fxOrderSteps: steps });
  // normal, big, normal, big, normal, big -> sweep, zoom, fade, plain, sweep, zoom
  const a = seq(p, o);
  assert.deepEqual(a, [0, 1, 2, -1, 0, 1]);
  for (let i = 0; i < p.lines.length; i++) {
    for (const fx of ['sweep', 'zoom', 'fade'] as const) {
      assert.equal(op2FxOrderTakes(p, p.lines[i], fx, o), a[i] >= 0 && steps[a[i]].effect === fx, `line ${i} ${fx}`);
    }
    assert.equal(op2FxOrderTakes(p, p.lines[i], 'ghost', o), null);
  }
  const also = ord({ fxOrderSteps: steps, fxOrderAlso: true });
  assert.equal(op2FxOrderTakes(p, p.lines[0], 'sweep', also), true);
  assert.equal(op2FxOrderTakes(p, p.lines[1], 'sweep', also), null, 'not this line\'s step, but the own Pattern may still apply');
});

// ---- 5b. Only the effects switched on in the Effects list can be a step (2027-01-02) ---------------------
test('choices: Plain, then only the effects switched on in the Effects list (in the Effects list order)', () => {
  const s = { ...OP2_TEXTFX_DEFAULTS, ...FX_OFF };
  assert.deepEqual(op2FxOrderChoices(s), ['none'], 'nothing switched on: only Plain');
  for (const fx of OP2_FX_ORDER_EFFECTS) if (fx !== 'none') assert.equal(op2FxOrderEffectEnabled(s, fx), false, fx);
  assert.equal(op2FxOrderEffectEnabled(s, 'none'), false, 'Plain is no effect');
  const some = { ...s, sweepOn: true, zoomOn: true, bandOn: true };
  assert.deepEqual(op2FxOrderChoices(some), ['none', 'sweep', 'zoom', 'band'], 'the order is the Effects list order');
  assert.equal(op2FxOrderEffectEnabled(some, 'sweep'), true);
  assert.equal(op2FxOrderEffectEnabled(some, 'ghost'), false);
  // every effect's switch is the one the Effects list uses
  const all = { ...s, sweepOn: true, spacingOn: true, fontRandOn: true, fadeOn: true, ghostOn: true, irisOn: true, zoomOn: true, bandOn: true };
  assert.deepEqual(op2FxOrderChoices(all), [...OP2_FX_ORDER_EFFECTS]);
});
test('steps whose effect is switched off: listed once each (so the panel can say so), and one patch switches them back on', () => {
  const s = { ...OP2_TEXTFX_DEFAULTS, ...FX_OFF, sweepOn: true, fxOrderSteps: [st('sweep', 'normal'), st('zoom', 'big'), st('ghost', 'normal'), st('zoom', 'big', 2), st('none', 'both')] };
  assert.deepEqual(op2FxOrderOffInSteps(s), ['zoom', 'ghost'], 'each effect once, Plain is never off');
  assert.deepEqual(op2FxOrderEnablePatch(['zoom', 'ghost']), { zoomOn: true, ghostOn: true });
  assert.deepEqual(op2FxOrderEnablePatch(['none']), {}, 'Plain switches nothing on');
  const fixed = { ...s, ...op2FxOrderEnablePatch(op2FxOrderOffInSteps(s)) };
  assert.deepEqual(op2FxOrderOffInSteps(fixed), []);
  assert.deepEqual(op2FxOrderChoices(fixed), ['none', 'sweep', 'ghost', 'zoom']);
});
test('Add step: the first effect switched on that no step uses yet (Plain when none is left), on the lines it works on', () => {
  const s = { ...OP2_TEXTFX_DEFAULTS, ...FX_OFF, sweepOn: true, fontRandOn: true, fadeOn: true, ghostOn: true };
  const choices = op2FxOrderChoices(s);
  assert.deepEqual(op2FxOrderNewStep([], choices), st('sweep', 'normal', 1));
  assert.deepEqual(op2FxOrderNewStep([st('sweep', 'normal')], choices), st('font', 'big', 1), 'Font changer only works on big words');
  assert.deepEqual(op2FxOrderNewStep([st('sweep', 'normal'), st('font', 'big')], choices), st('fade', 'normal', 1));
  assert.deepEqual(op2FxOrderNewStep([st('sweep', 'normal'), st('font', 'big'), st('fade', 'normal')], choices), st('ghost', 'normal', 1));
  assert.deepEqual(
    op2FxOrderNewStep([st('sweep', 'normal'), st('font', 'big'), st('fade', 'normal'), st('ghost', 'normal')], choices),
    st('none', 'normal', 1),
    'every switched-on effect is in a step: Plain'
  );
  assert.deepEqual(op2FxOrderNewStep([], op2FxOrderChoices({ ...OP2_TEXTFX_DEFAULTS, ...FX_OFF })), st('none', 'normal', 1), 'nothing switched on: Plain');
});

// ---- 5c. One-tap picker: targets per effect (2027-01-02 v3) ------------------------------------------------
test('targets: every effect can be picked for every kind it runs on, and the one-kind rule is named', () => {
  for (const fx of OP2_FX_ORDER_EFFECTS) {
    const kinds = op2FxOrderTargets(fx);
    assert.deepEqual(kinds, [...OP2_FX_ORDER_EFFECT_KINDS[fx]], fx);
    assert.ok(kinds.length > 0, fx);
    for (const k of ['normal', 'big', 'both'] as const) assert.equal(op2FxOrderCanTarget(fx, k), (kinds as readonly string[]).includes(k), `${fx} ${k}`);
    // Both is only offered when the effect runs on normal and big words alike
    if (kinds.includes('both')) assert.ok(kinds.includes('normal') && kinds.includes('big'), `${fx}: Both needs both kinds`);
    assert.equal(op2FxOrderTargetNote(fx), kinds.length === 1 ? `${OP2_FX_KIND_LABELS[kinds[0]]} only` : null, `${fx} note`);
  }
  // the renderer's rule: Font changer and zoom burst only on big words, fade and ghost only on normal words
  assert.equal(op2FxOrderTargetNote('font'), 'Big words only');
  assert.equal(op2FxOrderTargetNote('zoom'), 'Big words only');
  assert.equal(op2FxOrderTargetNote('fade'), 'Normal words only');
  assert.equal(op2FxOrderTargetNote('ghost'), 'Normal words only');
  assert.equal(op2FxOrderTargetNote('sweep'), null);
  assert.equal(op2FxOrderTargetNote('none'), null);
  // anything that runs on normal words can be a Normal words step, anything on big words a Big words step
  assert.equal(op2FxOrderCanTarget('font', 'normal'), false);
  assert.equal(op2FxOrderCanTarget('zoom', 'big'), true);
  assert.equal(op2FxOrderCanTarget('fade', 'normal'), true);
  assert.equal(op2FxOrderCanTarget('ghost', 'normal'), true);
  for (const fx of ['none', 'sweep', 'spacing', 'iris', 'band'] as const) assert.deepEqual(op2FxOrderTargets(fx), ['normal', 'big', 'both'], fx);
});
test('one-tap add: appends the tapped effect + target as 1 line; refuses a kind the effect cannot take or a full list', () => {
  const base: Op2FxOrderStep[] = [st('sweep', 'normal')];
  assert.deepEqual(op2FxOrderAddStep(base, 'fade', 'normal'), [...base, st('fade', 'normal', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'ghost', 'normal'), [st('ghost', 'normal', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'zoom', 'big'), [st('zoom', 'big', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'font', 'big'), [st('font', 'big', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'sweep', 'both'), [st('sweep', 'both', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'none', 'normal'), [st('none', 'normal', 1)]);
  assert.deepEqual(base, [st('sweep', 'normal')], 'the input list is not changed');
  // the kinds each one-kind effect cannot run on: nothing is added
  assert.equal(op2FxOrderAddStep(base, 'font', 'normal'), base, 'Font changer cannot be Normal words');
  assert.equal(op2FxOrderAddStep(base, 'font', 'both'), base);
  assert.equal(op2FxOrderAddStep(base, 'zoom', 'normal'), base);
  assert.equal(op2FxOrderAddStep(base, 'fade', 'big'), base);
  assert.equal(op2FxOrderAddStep(base, 'ghost', 'big'), base);
  assert.equal(op2FxOrderAddStep(base, 'ghost', 'both'), base);
  // every effect can be added for each kind it allows, and for no other
  for (const fx of OP2_FX_ORDER_EFFECTS) {
    for (const k of ['normal', 'big', 'both'] as const) {
      const added = op2FxOrderAddStep([], fx, k);
      assert.equal(added.length, op2FxOrderCanTarget(fx, k) ? 1 : 0, `${fx} ${k}`);
      if (added.length) assert.deepEqual(added[0], { effect: fx, target: k, count: 1 });
    }
  }
  // count clamps to 1 - 8 and rounds
  assert.deepEqual(op2FxOrderAddStep([], 'sweep', 'normal', 0), [st('sweep', 'normal', 1)]);
  assert.deepEqual(op2FxOrderAddStep([], 'sweep', 'normal', 99), [st('sweep', 'normal', 8)]);
  assert.deepEqual(op2FxOrderAddStep([], 'sweep', 'normal', 2.6), [st('sweep', 'normal', 3)]);
  // at the 6-step limit nothing is added; the 6th step still fits
  const six = Array.from({ length: 6 }, () => st('sweep', 'normal'));
  assert.equal(op2FxOrderAddStep(six, 'fade', 'normal'), six, '6 steps is the most');
  assert.equal(op2FxOrderAddStep(six.slice(0, 5), 'fade', 'normal').length, 6);
});

// ---- 6. Driving the effects' settings ---------------------------------------------------------------------
test('line settings: off returns the very same object; on forces the step\'s effect and switches the other stepped effects off', () => {
  const p = plan(alternating(4)); // normal, big, normal, big
  const base = { ...OP2_TEXTFX_DEFAULTS, fxOrderSteps: [st('sweep', 'normal', 1), st('zoom', 'big', 1)] };
  const off = { ...base, fxOrderOn: false };
  assert.equal(op2FxOrderLineSettings(off, p, p.lines[0]), off);
  const on = { ...base, sweepOn: true, fxOrderOn: true, zoomOn: true, ghostOn: true };
  // line 0 (normal): sweep's step -> sweep on for both kinds, all lines/words; zoom off; ghost (not in a step) untouched
  const l0 = op2FxOrderLineSettings(on, p, p.lines[0]);
  assert.equal(l0.sweepOn, true);
  assert.equal(l0.sweepTarget, 'both');
  assert.equal(l0.sweepPick, 'all');
  assert.equal(l0.sweepEvery, 1);
  assert.equal(l0.zoomOn, false);
  assert.equal(l0.ghostOn, true, 'an effect that is not in any step keeps its own settings');
  // line 1 (big): zoom's step -> zoom on (both kinds, all), sweep off
  const l1 = op2FxOrderLineSettings(on, p, p.lines[1]);
  assert.equal(l1.zoomOn, true);
  assert.deepEqual(l1.zoomPattern, { kind: 'both', pick: 'all', every: 1, picked: [] });
  assert.equal(l1.sweepOn, false);
  // the original settings are not changed
  assert.equal(on.sweepOn, true);
  assert.equal(on.zoomOn, true);
});
test('line settings: a step whose effect is switched off in the Effects list runs nothing, like Plain', () => {
  const p = plan([false, true, false, true]);
  // sweep is switched off: its step (line 0) runs nothing; zoom is on and still runs on line 1
  const s = { ...OP2_TEXTFX_DEFAULTS, fxOrderOn: true, fxOrderSteps: [st('sweep', 'normal', 1), st('zoom', 'big', 1)], sweepOn: false, zoomOn: true };
  const l0 = op2FxOrderLineSettings(s, p, p.lines[0]);
  assert.equal(l0.sweepOn, false, 'the pattern never switches on an effect that is off in the mix');
  assert.equal(l0.zoomOn, false);
  const l1 = op2FxOrderLineSettings(s, p, p.lines[1]);
  assert.equal(l1.zoomOn, true, 'the switched-on step still runs');
  assert.equal(l1.sweepOn, false);
  // switching it on in the Effects list makes the step run again
  const on = op2FxOrderLineSettings({ ...s, sweepOn: true }, p, p.lines[0]);
  assert.equal(on.sweepOn, true);
  // with "Also keep" a switched-off step adds nothing and leaves the effects' own settings alone
  const also = op2FxOrderLineSettings({ ...s, fxOrderAlso: true, ghostOn: true }, p, p.lines[0]);
  assert.equal(also.sweepOn, false);
  assert.equal(also.ghostOn, true);
});
test('line settings: every stepped effect is driven; Plain switches them all off; Also keep leaves the own Patterns alone', () => {
  const p = plan([false, false, false]);
  const steps = [st('sweep', 'both'), st('fade', 'both'), st('none', 'both'), st('font', 'big'), st('spacing', 'both'), st('iris', 'both')];
  const s = { ...OP2_TEXTFX_DEFAULTS, fxOrderOn: true, fxOrderSteps: steps, sweepOn: true, fadeOn: true, spacingOn: true, irisOn: true, fontRandOn: true, fontRandApply: 'first' as const, ghostOn: true };
  // lines 0, 1, 2 -> sweep, fade, Plain
  const a = p.lines.map((l) => op2FxOrderLineSettings(s, p, l));
  assert.equal(a[0].sweepOn, true);
  assert.equal(a[0].fadeOn, false);
  assert.equal(a[0].fontRandOn, false);
  assert.equal(a[0].spacingOn, false);
  assert.equal(a[0].irisOn, false);
  assert.equal(a[1].fadeOn, true);
  assert.equal(a[1].sweepOn, false);
  assert.equal(a[2].sweepOn, false);
  assert.equal(a[2].fadeOn, false);
  assert.equal(a[2].fontRandOn, false);
  assert.equal(a[2].spacingOn, false);
  assert.equal(a[2].irisOn, false);
  // a big line whose step is Font changer: forced on for every word
  const pb = plan([true]);
  const fontStep = { ...OP2_TEXTFX_DEFAULTS, fontRandOn: true, fxOrderOn: true, fxOrderSteps: [st('font', 'big')] };
  const fb = op2FxOrderLineSettings(fontStep, pb, pb.lines[0]);
  assert.equal(fb.fontRandOn, true);
  assert.equal(fb.fontRandApply, 'every');
  assert.equal(fb.fontRandEvery, 1);
  // Also keep: the other stepped effects keep their own settings (not switched off)
  const also = { ...s, fxOrderAlso: true, fadeOn: true, spacingOn: true };
  const a0 = op2FxOrderLineSettings(also, p, p.lines[0]);
  assert.equal(a0.sweepOn, true);
  assert.equal(a0.fadeOn, true, 'own setting kept');
  assert.equal(a0.spacingOn, true);
  assert.equal(a0.fontRandOn, true);
  // Plain with Also keep: nothing is forced and nothing is switched off
  const a2 = op2FxOrderLineSettings(also, p, p.lines[2]);
  assert.equal(a2.fadeOn, true);
  assert.equal(a2.spacingOn, true);
  assert.equal(a2.fontRandOn, true);
});

// ---- 7. Wired into the text effects and the renderer's font choices ----------------------------------------
test('font choices follow the pattern: Font changer runs only on the big lines whose step is Font changer', () => {
  const steps = [st('sweep', 'big'), st('font', 'big')];
  const s = settings({
    bigRule: 'alternate',
    fontRandOn: true,
    fontRandPick: 'cycle',
    fontRandList: ['mickten', 'berkshireswash', 'playfair'],
    fxOrderOn: true,
    fxOrderSteps: steps,
    fxOrderStart: 1,
  });
  const p = planOf(s);
  // the big lines are 1, 3, 5: their steps in order are sweep (0), font (1), sweep (0)
  const a = op2FxOrderAssignments(p, s);
  assert.equal(a[1], 0);
  assert.equal(a[3], 1);
  assert.equal(a[5], 0);
  const withOrder = op2FontChoices(p, s, 7, (l) => op2FxOrderLineSettings(s, p, l));
  assert.ok(withOrder.size > 0, 'the font step ran');
  for (const key of withOrder.keys()) assert.equal(a[Number(key.split(':')[0])], 1, `word ${key} is on a Font changer line`);
  assert.ok([...withOrder.keys()].every((k) => k.startsWith('3:')), 'only line 3 (step 2) takes the font');
  // the pattern off and Font changer switched off: no faces
  const offS = { ...s, fxOrderOn: false, fontRandOn: false };
  const off = op2FontChoices(p, offS, 7, (l) => op2FxOrderLineSettings(offS, p, l));
  assert.equal(off.size, 0);
});
test('with the pattern off the frame settings are unchanged, so an existing style renders exactly as before', () => {
  const s = settings({ sweepOn: true, sweepTarget: 'big', fxOrderOn: false });
  const p = planOf(s);
  for (const l of p.lines) assert.equal(op2FxOrderLineSettings(s, p, l), s);
});
