/**
 * ourplaylist v2 (2027-01-02, the user: "for ourplaylist v2 please add effects pattern, where I can put
 * text animations and effects in order like for example normal words, word bigs, etc. and where I can
 * make them go in order"): an ordered sequence of steps, each one effect on Normal words / Big words /
 * Both, that the song goes through in order (or in a random order), cycling back to the start.
 *
 *  - A step: the effect (Plain = no effect, or one of the eight text effects that have a Pattern),
 *    the target (Normal words = normal lines, Big words = big screens, Both = either) and how many
 *    lines it lasts (count, 1 - 8).
 *  - Each step waits for lines of its target: the next `count` lines of that kind take the step, then
 *    the next step takes over; after the last step it starts again from the Start step. A line of the
 *    other kind that comes while a step waits stays plain, and a step whose kind never comes again in
 *    the rest of the song is dropped so it cannot block the steps after it.
 *  - Order mode: 'order' = the steps in the list order from the Start step; 'random' = every pass
 *    through the steps is shuffled (a seeded shuffle: the same every play / export), starting the
 *    first pass on the Start step and never putting the same step twice in a row across passes.
 *  - Only the effects switched on in the Effects list can be put in a step (op2FxOrderChoices: Plain
 *    plus the effects whose own switch is on) — the pattern orders the effects that are in the mix,
 *    it never switches one on by itself. A step whose effect is switched off stays in the list (so
 *    nothing the user set up is lost) but runs nothing, like a Plain step (op2FxOrderOffInSteps
 *    lists them so the panel can say so and offer to switch them on).
 *  - While it is on, an effect named in any step is driven by the pattern: it applies only on the
 *    lines whose step is that effect (and the step turns it on for every word of those lines, so its
 *    own targeting does not limit it there). Effects that are not in any step keep their own Pattern.
 *    "Also keep the effects' own patterns" (fxOrderAlso) adds the step's effect on top of the
 *    effects' own Patterns instead of replacing them.
 *  - At most OP2_FX_ORDER_RANGES.stepsMax (6) steps; a saved style with more is cut to 6.
 *  - Default off: an old save (and every save until it is switched on) looks exactly as before.
 *  - Picker (2027-01-02 v3, the user: "I want even normal words or big words to be in here and
 *    also where it's easier to put them in and also where I can remove effects and add"): every
 *    effect offers its own targets (Normal words / Big words / Both where it runs on either) as one
 *    tap in the picker (op2FxOrderAddStep); an effect that only runs on one kind keeps that rule
 *    (op2FxOrderCanTarget / op2FxOrderTargetNote), and every step's target can be switched inline.
 *
 * Pure, DOM-free, unit-tested in op2FxOrder.test.ts. The settings are flat keys of
 * Op2TextFxSettings (op2TextFx.ts) and are sanitized by sanitizeOp2FxOrder (called from
 * sanitizeOp2TextFx).
 */

import { OP2_FX_KIND_LABELS, op2FxKindMatch, type Op2FxKind, type Op2FxPattern, type Op2FxPick } from './op2FxPattern';

/** The effects a step can run (the text effects that have a Pattern), plus Plain = no effect. */
export type Op2FxOrderEffect = 'none' | 'sweep' | 'spacing' | 'font' | 'fade' | 'ghost' | 'iris' | 'zoom' | 'band';
export const OP2_FX_ORDER_EFFECTS: readonly Op2FxOrderEffect[] = ['none', 'sweep', 'spacing', 'font', 'fade', 'ghost', 'iris', 'zoom', 'band'];
export const OP2_FX_ORDER_EFFECT_LABELS: Record<Op2FxOrderEffect, string> = {
  none: 'Plain (no effect)',
  sweep: 'Line sweep',
  spacing: 'Text spacing',
  font: 'Font changer',
  fade: 'Fade in text',
  ghost: 'Ghost big word',
  iris: 'Circle iris',
  zoom: 'Big-word zoom burst',
  band: 'Band backdrop',
};
/**
 * The targets each effect can take: Font changer and Big-word zoom burst only work on big words,
 * Fade in text and Ghost big word only on normal words, the rest on either.
 */
export const OP2_FX_ORDER_EFFECT_KINDS: Record<Op2FxOrderEffect, readonly Op2FxKind[]> = {
  none: ['normal', 'big', 'both'],
  sweep: ['normal', 'big', 'both'],
  spacing: ['normal', 'big', 'both'],
  font: ['big'],
  fade: ['normal'],
  ghost: ['normal'],
  iris: ['normal', 'big', 'both'],
  zoom: ['big'],
  band: ['normal', 'big', 'both'],
};
/** The settings switch that turns each effect on in the Effects list (Plain has none). */
export const OP2_FX_ORDER_EFFECT_SWITCH = {
  sweep: 'sweepOn',
  spacing: 'spacingOn',
  font: 'fontRandOn',
  fade: 'fadeOn',
  ghost: 'ghostOn',
  iris: 'irisOn',
  zoom: 'zoomOn',
  band: 'bandOn',
} as const;
export type Op2FxOrderEffectSwitch = (typeof OP2_FX_ORDER_EFFECT_SWITCH)[Exclude<Op2FxOrderEffect, 'none'>];

export type Op2FxOrderMode = 'order' | 'random';
export const OP2_FX_ORDER_MODES: readonly Op2FxOrderMode[] = ['order', 'random'];
export const OP2_FX_ORDER_MODE_LABELS: Record<Op2FxOrderMode, string> = { order: 'In order', random: 'Random order' };

export interface Op2FxOrderStep {
  effect: Op2FxOrderEffect;
  target: Op2FxKind;
  /** How many lines of the target the step lasts (1 - 8). */
  count: number;
}
/** The flat settings keys (part of Op2TextFxSettings). */
export interface Op2FxOrderSettings {
  fxOrderOn: boolean;
  fxOrderMode: Op2FxOrderMode;
  /** The step the sequence starts on, 1-based (1 = the first step). */
  fxOrderStart: number;
  fxOrderSteps: Op2FxOrderStep[];
  /** Also keep the effects' own Patterns (the step's effect is added on its lines instead of replacing them). */
  fxOrderAlso: boolean;
  /** Seed of the random order (a new seed = another shuffle). */
  fxOrderSeed: number;
}
export const OP2_FX_ORDER_RANGES = { stepsMax: 6, count: [1, 8] as readonly [number, number] };
export const OP2_FX_ORDER_DEFAULT_STEPS: readonly Op2FxOrderStep[] = [
  { effect: 'sweep', target: 'normal', count: 1 },
  { effect: 'zoom', target: 'big', count: 1 },
  { effect: 'ghost', target: 'normal', count: 1 },
];
export const OP2_FX_ORDER_DEFAULTS: Op2FxOrderSettings = {
  fxOrderOn: false,
  fxOrderMode: 'order',
  fxOrderStart: 1,
  fxOrderSteps: OP2_FX_ORDER_DEFAULT_STEPS.map((s) => ({ ...s })),
  fxOrderAlso: false,
  fxOrderSeed: 1,
};

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** A saved step: unknown effects fall back to Plain, the target to one the effect can take, the count clamps. */
export function sanitizeOp2FxOrderStep(raw: unknown, d: Op2FxOrderStep = OP2_FX_ORDER_DEFAULT_STEPS[0]): Op2FxOrderStep {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const effect = typeof r.effect === 'string' && (OP2_FX_ORDER_EFFECTS as readonly string[]).includes(r.effect) ? (r.effect as Op2FxOrderEffect) : d.effect;
  const allowed = OP2_FX_ORDER_EFFECT_KINDS[effect];
  const target = typeof r.target === 'string' && (allowed as readonly string[]).includes(r.target) ? (r.target as Op2FxKind) : allowed.includes(d.target) ? d.target : allowed[0];
  const count = num(r.count, OP2_FX_ORDER_RANGES.count[0], OP2_FX_ORDER_RANGES.count[1], d.count);
  return { effect, target, count };
}

/** The saved step list: at most OP2_FX_ORDER_RANGES.stepsMax steps (missing = the defaults, empty stays empty). */
export function sanitizeOp2FxOrderSteps(v: unknown, d: readonly Op2FxOrderStep[] = OP2_FX_ORDER_DEFAULT_STEPS): Op2FxOrderStep[] {
  if (!Array.isArray(v)) return d.map((s) => ({ ...s }));
  return v.slice(0, OP2_FX_ORDER_RANGES.stepsMax).map((x, i) => sanitizeOp2FxOrderStep(x, d[Math.min(i, d.length - 1)] ?? OP2_FX_ORDER_DEFAULT_STEPS[0]));
}

/** The saved Effects pattern settings (flat keys of Op2TextFxSettings). */
export function sanitizeOp2FxOrder(r: Record<string, unknown>, D: Op2FxOrderSettings = OP2_FX_ORDER_DEFAULTS): Op2FxOrderSettings {
  const fxOrderOn = typeof r.fxOrderOn === 'boolean' ? r.fxOrderOn : D.fxOrderOn;
  const fxOrderMode = typeof r.fxOrderMode === 'string' && (OP2_FX_ORDER_MODES as readonly string[]).includes(r.fxOrderMode) ? (r.fxOrderMode as Op2FxOrderMode) : D.fxOrderMode;
  const fxOrderSteps = sanitizeOp2FxOrderSteps(r.fxOrderSteps, D.fxOrderSteps);
  const fxOrderStart = Math.min(num(r.fxOrderStart, 1, Math.max(1, fxOrderSteps.length), D.fxOrderStart), Math.max(1, fxOrderSteps.length));
  const fxOrderAlso = typeof r.fxOrderAlso === 'boolean' ? r.fxOrderAlso : D.fxOrderAlso;
  const fxOrderSeed = num(r.fxOrderSeed, 0, 99999, D.fxOrderSeed);
  return { fxOrderOn, fxOrderMode, fxOrderStart, fxOrderSteps, fxOrderAlso, fxOrderSeed };
}

// ---- The sequence ----------------------------------------------------------------------------------------

export interface Op2FxOrderLine {
  index: number;
  big: boolean;
  words?: readonly string[];
}
export interface Op2FxOrderPlan {
  lines: readonly Op2FxOrderLine[];
}

/** Deterministic hash -> [0, 1). */
function orderHash(seed: number, a: number, b: number): number {
  let h = (Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul((a | 0) + 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** One pass through the steps: the list order from `start` (0-based), or a seeded shuffle of it. */
function orderCycle(n: number, o: Pick<Op2FxOrderSettings, 'fxOrderMode' | 'fxOrderSeed'>, cycle: number, start: number, prevLast: number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  if (o.fxOrderMode === 'random' && n > 1) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(orderHash(o.fxOrderSeed, cycle, i) * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    // the first pass starts on the Start step; a later pass never opens on the step the last one ended with
    const first = cycle === 0 ? start : -1;
    if (first >= 0 && arr[0] !== first) {
      const at = arr.indexOf(first);
      arr.splice(at, 1);
      arr.unshift(first);
    } else if (cycle > 0 && n > 1 && arr[0] === prevLast) {
      const t = arr[0];
      arr[0] = arr[n - 1];
      arr[n - 1] = t;
    }
  } else {
    for (let i = 0; i < n; i++) arr[i] = (start + i) % n;
  }
  return arr;
}

const assignCache = new WeakMap<object, { key: string; steps: Int16Array }>();

/**
 * For every line of the plan (in plan order): the index (0-based) of the step that lands on it, or -1
 * when no step applies (the pattern is off, the list is empty, or no step targets this kind of line).
 * Strict in order: each step takes the next `count` lines of its target (one line per count), then
 * the next step takes over, cycling through the list (from the Start step). A line of the other kind
 * that comes while a step is waiting for its own kind stays plain (-1). A step whose kind never comes
 * again in the rest of the song is dropped, so it cannot block the steps after it.
 * Cached per plan and settings, so every frame (preview or export, any seek) gets the same steps.
 */
export function op2FxOrderAssignments(plan: Op2FxOrderPlan, o: Op2FxOrderSettings): Int16Array {
  const out = new Int16Array(plan.lines.length).fill(-1);
  const steps = o.fxOrderSteps;
  const n = steps.length;
  if (!o.fxOrderOn || n === 0) return out;
  const key = [o.fxOrderMode, o.fxOrderStart, o.fxOrderSeed, steps.map((s) => `${s.effect}/${s.target}/${s.count}`).join(',')].join('|');
  const hit = assignCache.get(plan);
  if (hit && hit.key === key) return hit.steps;
  const start = Math.min(Math.max(0, Math.round(o.fxOrderStart) - 1), n - 1);
  const counts = steps.map((s) => Math.max(1, Math.round(s.count)));
  // suffix flags: is there a normal / big line at or after this index?
  const L = plan.lines.length;
  const sufNormal = new Uint8Array(L + 1);
  const sufBig = new Uint8Array(L + 1);
  for (let i = L - 1; i >= 0; i--) {
    sufNormal[i] = plan.lines[i].big ? sufNormal[i + 1] : 1;
    sufBig[i] = plan.lines[i].big ? 1 : sufBig[i + 1];
  }
  const kindAvail = (target: Op2FxKind, li: number) => target === 'both' || (target === 'big' ? sufBig[li] === 1 : sufNormal[li] === 1);
  const slots: number[] = [];
  let cycle = 0;
  let prevLast = -1;
  const pushCycle = () => {
    const order = orderCycle(n, o, cycle, start, prevLast);
    for (const idx of order) for (let k = 0; k < counts[idx]; k++) slots.push(idx);
    prevLast = order[n - 1];
    cycle++;
  };
  let li = 0;
  while (li < L) {
    if (slots.length === 0) {
      pushCycle();
      // nothing in this new pass can land on the rest of the song: stop
      if (!slots.some((idx) => kindAvail(steps[idx].target, li))) break;
    }
    const front = slots[0];
    if (op2FxKindMatch(steps[front].target, plan.lines[li].big)) {
      out[li] = slots.shift() as number;
      li++;
    } else if (!kindAvail(steps[front].target, li)) {
      // this step's kind never comes again: drop the step (all its slots) so it cannot block the rest
      slots.shift();
    } else {
      // this line is the other kind: it stays plain while the step waits for its own kind
      li++;
    }
  }
  assignCache.set(plan, { key, steps: out });
  return out;
}

/** The index (0-based) of the step that lands on `line`, or -1. */
export function op2FxOrderStepIndex(plan: Op2FxOrderPlan, line: Op2FxOrderLine, o: Op2FxOrderSettings): number {
  if (!o.fxOrderOn) return -1;
  const i = plan.lines.indexOf(line);
  if (i < 0) return -1;
  return op2FxOrderAssignments(plan, o)[i] ?? -1;
}

/** The step that lands on `line`, or null. */
export function op2FxOrderStepAt(plan: Op2FxOrderPlan, line: Op2FxOrderLine, o: Op2FxOrderSettings): Op2FxOrderStep | null {
  const idx = op2FxOrderStepIndex(plan, line, o);
  return idx >= 0 ? o.fxOrderSteps[idx] ?? null : null;
}

/** The effects named in the step list (Plain does not count: it is the absence of an effect). */
export function op2FxOrderMentioned(o: Pick<Op2FxOrderSettings, 'fxOrderSteps'>): Set<Exclude<Op2FxOrderEffect, 'none'>> {
  const set = new Set<Exclude<Op2FxOrderEffect, 'none'>>();
  for (const st of o.fxOrderSteps) if (st.effect !== 'none') set.add(st.effect);
  return set;
}

// ---- Which effects a step can pick (only the ones switched on in the Effects list) -----------------------

/** Is effect `fx` switched on in the Effects list? (Plain is no effect: always false.) */
export function op2FxOrderEffectEnabled(s: Op2FxOrderEffectKeys, fx: Op2FxOrderEffect): boolean {
  return fx !== 'none' && s[OP2_FX_ORDER_EFFECT_SWITCH[fx]] === true;
}

/** What a step's effect picker offers: Plain, then the effects switched on in the Effects list. */
export function op2FxOrderChoices(s: Op2FxOrderEffectKeys): Op2FxOrderEffect[] {
  return OP2_FX_ORDER_EFFECTS.filter((fx) => fx === 'none' || op2FxOrderEffectEnabled(s, fx));
}

/** The effects the steps use that are switched off in the Effects list (they stay in the list but run nothing). */
export function op2FxOrderOffInSteps(s: Op2FxOrderEffectKeys & Pick<Op2FxOrderSettings, 'fxOrderSteps'>): Array<Exclude<Op2FxOrderEffect, 'none'>> {
  const out: Array<Exclude<Op2FxOrderEffect, 'none'>> = [];
  for (const st of s.fxOrderSteps) if (st.effect !== 'none' && !op2FxOrderEffectEnabled(s, st.effect) && !out.includes(st.effect)) out.push(st.effect);
  return out;
}

/** The settings patch that switches these effects on in the Effects list. */
export function op2FxOrderEnablePatch(fx: readonly Op2FxOrderEffect[]): Partial<Record<Op2FxOrderEffectSwitch, true>> {
  const out: Partial<Record<Op2FxOrderEffectSwitch, true>> = {};
  for (const e of fx) if (e !== 'none') out[OP2_FX_ORDER_EFFECT_SWITCH[e]] = true;
  return out;
}

/**
 * A new step for the end of the list: the first choice (Plain, then the effects switched on in the
 * Effects list) that no step uses yet, else Plain — on the lines it works on (normal lines where it
 * can, else its only kind), lasting 1 line.
 */
export function op2FxOrderNewStep(steps: readonly Op2FxOrderStep[], choices: readonly Op2FxOrderEffect[]): Op2FxOrderStep {
  const used = new Set(steps.map((st) => st.effect));
  const effect = choices.find((fx) => fx !== 'none' && !used.has(fx)) ?? 'none';
  const allowed = OP2_FX_ORDER_EFFECT_KINDS[effect];
  return { effect, target: allowed.includes('normal') ? 'normal' : allowed[0], count: 1 };
}

/**
 * The targets a step can pick for an effect, in the order the picker shows them: Normal words, Big
 * words, and Both when the effect runs on either kind. The rule is the one the renderer follows:
 * Font changer and Big-word zoom burst only run on big words, Fade in text and Ghost big word only
 * on normal words, Line sweep / Text spacing / Circle iris / Band backdrop / Plain on either.
 */
export function op2FxOrderTargets(fx: Op2FxOrderEffect): Op2FxKind[] {
  return [...OP2_FX_ORDER_EFFECT_KINDS[fx]];
}

/** Can effect `fx` be a step for `target`? ('Both' only when the effect runs on either kind.) */
export function op2FxOrderCanTarget(fx: Op2FxOrderEffect, target: Op2FxKind): boolean {
  return (OP2_FX_ORDER_EFFECT_KINDS[fx] as readonly string[]).includes(target);
}

/** The one-kind rule the picker shows for an effect that only runs on one kind ("Big words only"), else null. */
export function op2FxOrderTargetNote(fx: Op2FxOrderEffect): string | null {
  const kinds = OP2_FX_ORDER_EFFECT_KINDS[fx];
  return kinds.length === 1 ? `${OP2_FX_KIND_LABELS[kinds[0]]} only` : null;
}

/**
 * One tap in the effect picker: a new step for `effect` on `target`, lasting `count` lines (1),
 * appended to the list. Returns `steps` itself (no change) when the list is already at the 6-step
 * limit or the effect cannot run on that target (Font changer cannot be Normal words, Ghost big word
 * cannot be Big words), so the picker never makes an invalid step.
 */
export function op2FxOrderAddStep(steps: readonly Op2FxOrderStep[], effect: Op2FxOrderEffect, target: Op2FxKind, count = 1): Op2FxOrderStep[] {
  if (steps.length >= OP2_FX_ORDER_RANGES.stepsMax) return steps as Op2FxOrderStep[];
  if (!op2FxOrderCanTarget(effect, target)) return steps as Op2FxOrderStep[];
  const c = Math.min(OP2_FX_ORDER_RANGES.count[1], Math.max(OP2_FX_ORDER_RANGES.count[0], Math.round(Number.isFinite(count) ? count : 1)));
  return [...steps, { effect, target, count: c }];
}

/**
 * Does effect `fx` apply to `line` under the Effects pattern?
 *  - true: the step that lands on this line is `fx` (the step turns it on here);
 *  - false: the pattern drives `fx` (it is named in a step) and this line's step is another effect
 *    (or Plain), so `fx` does not apply here;
 *  - null: the pattern is off, or `fx` is not in any step: the effect's own Pattern decides, as before
 *    (and with fxOrderAlso on, also null: the step's effect is added on top of the own Patterns).
 */
export function op2FxOrderTakes(plan: Op2FxOrderPlan, line: Op2FxOrderLine, fx: Exclude<Op2FxOrderEffect, 'none'>, o: Op2FxOrderSettings): boolean | null {
  if (!o.fxOrderOn) return null;
  if (!op2FxOrderMentioned(o).has(fx)) return null;
  if (op2FxOrderStepAt(plan, line, o)?.effect === fx) return true;
  return o.fxOrderAlso ? null : false;
}

// ---- Driving the effects' settings ----------------------------------------------------------------

/** The settings keys the Effects pattern writes (the text effects that have a Pattern). */
export interface Op2FxOrderEffectKeys {
  sweepOn?: boolean;
  sweepTarget?: Op2FxKind;
  sweepPick?: Op2FxPick;
  sweepEvery?: number;
  sweepPicked?: number[];
  spacingOn?: boolean;
  spacingKind?: Op2FxKind;
  spacingPick?: Op2FxPick;
  spacingEvery?: number;
  spacingPicked?: number[];
  fontRandOn?: boolean;
  fontRandApply?: 'first' | 'last' | 'every';
  fontRandEvery?: number;
  fadeOn?: boolean;
  fadeKind?: Op2FxKind;
  fadePick?: Op2FxPick;
  fadePicked?: number[];
  ghostOn?: boolean;
  ghostPattern?: Op2FxPattern;
  irisOn?: boolean;
  irisPattern?: Op2FxPattern;
  zoomOn?: boolean;
  zoomPattern?: Op2FxPattern;
  bandOn?: boolean;
  bandPattern?: Op2FxPattern;
}

const ALL: Op2FxPattern = { kind: 'both', pick: 'all', every: 1, picked: [] };
const force = (out: Op2FxOrderEffectKeys, fx: Exclude<Op2FxOrderEffect, 'none'>) => {
  switch (fx) {
    case 'sweep':
      out.sweepOn = true;
      out.sweepTarget = 'both';
      out.sweepPick = 'all';
      out.sweepEvery = 1;
      out.sweepPicked = [];
      break;
    case 'spacing':
      out.spacingOn = true;
      out.spacingKind = 'both';
      out.spacingPick = 'all';
      out.spacingEvery = 1;
      out.spacingPicked = [];
      break;
    case 'font':
      out.fontRandOn = true;
      out.fontRandApply = 'every';
      out.fontRandEvery = 1;
      break;
    case 'fade':
      out.fadeOn = true;
      out.fadeKind = 'both';
      out.fadePick = 'all';
      out.fadePicked = [];
      break;
    case 'ghost':
      out.ghostOn = true;
      out.ghostPattern = { ...ALL };
      break;
    case 'iris':
      out.irisOn = true;
      out.irisPattern = { ...ALL };
      break;
    case 'zoom':
      out.zoomOn = true;
      out.zoomPattern = { ...ALL };
      break;
    case 'band':
      out.bandOn = true;
      out.bandPattern = { ...ALL };
      break;
  }
};
const disable = (out: Op2FxOrderEffectKeys, fx: Exclude<Op2FxOrderEffect, 'none'>) => {
  switch (fx) {
    case 'sweep':
      out.sweepOn = false;
      break;
    case 'spacing':
      out.spacingOn = false;
      break;
    case 'font':
      out.fontRandOn = false;
      break;
    case 'fade':
      out.fadeOn = false;
      break;
    case 'ghost':
      out.ghostOn = false;
      break;
    case 'iris':
      out.irisOn = false;
      break;
    case 'zoom':
      out.zoomOn = false;
      break;
    case 'band':
      out.bandOn = false;
      break;
  }
};

/**
 * The settings for one line with the Effects pattern applied: the active step's effect is forced on
 * for every word of this line, and every other effect named in the steps is switched off for it
 * (unless fxOrderAlso: then they keep their own Patterns and the step's effect is added). A step
 * whose effect is switched off in the Effects list runs nothing: it behaves like a Plain step (so
 * the pattern never turns on an effect that is off in the mix). Returns `s` itself when the pattern
 * is off (or names no effect), so nothing changes for saves without it.
 */
export function op2FxOrderLineSettings<T extends Op2FxOrderSettings & Op2FxOrderEffectKeys>(s: T, plan: Op2FxOrderPlan, line: Op2FxOrderLine): T {
  if (!s.fxOrderOn) return s;
  const mentioned = op2FxOrderMentioned(s);
  if (!mentioned.size) return s;
  const step = op2FxOrderStepAt(plan, line, s);
  const active = step && step.effect !== 'none' && op2FxOrderEffectEnabled(s, step.effect) ? step.effect : null;
  const out: T = { ...s };
  for (const fx of mentioned) {
    if (fx === active) force(out, fx);
    else if (!s.fxOrderAlso) disable(out, fx);
  }
  return out;
}
