/**
 * Reset ONE whole effect / feature (Style tab) — the whole row, not one value in it.
 *
 * The user (2026-12-30): "no like a whole entire setting or effect for one effect or feature not
 * multiple in the same feature". So resetting a row of the Effects picker puts EVERYTHING that row
 * owns back to the active style's defaults:
 *  - its on / off state (a pick-one list picks its default row again), and
 *  - every setting in its essentials (`main`) and Advanced (`more`) controls, including settings a
 *    control writes through `write` (e.g. keeping a min / max pair ordered);
 * nothing that belongs to another row is touched.
 *
 * Pure (no DOM, no React), so it is unit tested over every adapter (styleFxReset.test.ts).
 */
import type { LyricStyleConfig } from '../../types/studio';
import { presetDefaults } from '../styleSettings';
import { readPath } from '../styleEffects';
import { sameSettingValue } from '../settingReset';
import { fxCtlValue, type FxCtl, type FxGroup, type FxRow, type FxSettings, type StyleFxAdapter } from './types';

type Style = LyricStyleConfig;
type Obj = Record<string, unknown>;
type Patch = Partial<Style>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => clone(x)) as unknown as T;
  if (isObj(v)) {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) out[k] = clone(x);
    return out as T;
  }
  return v;
}

/** Leaf paths (arrays are leaves) where `a` and `b` differ. */
function leaves(a: unknown, b: unknown, prefix: string[], out: string[][]): void {
  if (sameSettingValue(a, b)) return;
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) leaves(a[k], b[k], [...prefix, k], out);
    return;
  }
  out.push(prefix);
}

function getAt(node: unknown, path: string[]): unknown {
  let cur = node;
  for (const p of path) {
    if (!isObj(cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

/** Immutable write of the leaf at `path` (arrays cloned). */
function setAt(node: unknown, path: string[], value: unknown): unknown {
  const [head, ...rest] = path;
  if (!rest.length) {
    if (Array.isArray(node)) {
      const arr = [...node];
      arr[Number(head)] = value;
      return arr;
    }
    return { ...(isObj(node) ? node : {}), [head]: value };
  }
  const cur = isObj(node) ? node[head] : undefined;
  const next = setAt(cur, rest, value);
  if (Array.isArray(node)) {
    const arr = [...node];
    arr[Number(head)] = next;
    return arr;
  }
  return { ...(isObj(node) ? node : {}), [head]: next };
}

/** Only the top-level style keys that changed (never the style id or its own settings record). */
function diffStyle(before: Style, after: Style): Patch {
  const a = before as unknown as Obj;
  const b = after as unknown as Obj;
  const out: Obj = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'animationStyle' || k === 'styleSettings') continue;
    if (!sameSettingValue(a[k], b[k])) out[k] = b[k];
  }
  return out as Patch;
}

type RowCtl<S extends FxSettings> = Exclude<FxCtl<S>, { t: 'note' }>;

function rowCtls<S extends FxSettings>(r: FxRow<S>): RowCtl<S>[] {
  return [...(r.main ?? []), ...(r.more ?? [])].filter((c): c is RowCtl<S> => c.t !== 'note' && !!c.key);
}

/**
 * The style patch that resets ONE picker row (its on / off state and all its own settings) to the
 * active style's defaults. `{}` when the row is already at its default.
 */
export function resetFxRowPatch<S extends FxSettings>(a: StyleFxAdapter<S>, g: FxGroup<S>, r: FxRow<S>, style: Style, defaults?: Style): Patch {
  const defStyle = defaults ?? presetDefaults(style.animationStyle);
  const curS = a.read(style);
  const defS = a.defaultsOf ? a.defaultsOf(defStyle) : a.read(defStyle);
  let next: Style = style;

  if (a.field) {
    const field = a.field;
    const patch: Obj = {};
    const put = (k: string, v: unknown): void => {
      if (!sameSettingValue(curS[k], v)) patch[k] = v;
    };
    // the row's on / off state: every key its switch writes
    const stateKeys = new Set<string>([...Object.keys(r.set(curS, true)), ...Object.keys(r.set(curS, false))]);
    for (const k of stateKeys) if (k in defS) put(k, clone(defS[k]));
    for (const c of rowCtls(r)) {
      if (c.top) {
        const v = (defStyle as unknown as Obj)[c.key];
        if (v !== undefined && !sameSettingValue((next as unknown as Obj)[c.key], v)) next = { ...next, [c.key]: clone(v) } as Style;
        continue;
      }
      const dv = defS[c.key];
      if (dv !== undefined) put(c.key, clone(dv));
      if (c.write) {
        // a control whose handler also writes companion keys (e.g. keeping min <= max): default them too
        const written = c.write(dv as never, curS) as Obj;
        for (const k of Object.keys(written)) if (k in defS) put(k, clone(defS[k]));
      }
    }
    if (Object.keys(patch).length) next = { ...next, [field]: { ...a.read(next), ...patch } } as Style;
    return diffStyle(style, next);
  }

  // top-level keys (legacy / loose-box styles): a patch key may be a scalar or a shared nested object
  const defaultFor = (k: string): unknown => {
    const v = (defS as Obj)[k];
    return v !== undefined ? v : readPath(defStyle, k);
  };
  const applyKey = (k: string, written: unknown): void => {
    const curVal = (a.read(next) as Obj)[k] ?? readPath(next, k) ?? getAt(next, [k]);
    const def = defaultFor(k);
    if (isObj(written) && isObj(curVal)) {
      // shared nested object: default only the leaves this control writes
      const changed: string[][] = [];
      leaves(curVal, written, [], changed);
      for (const path of changed) {
        const dv = getAt(def, path);
        if (dv === undefined || sameSettingValue(getAt(curVal, path), dv)) continue;
        const base = (a.read(next) as Obj)[k] ?? readPath(next, k) ?? getAt(next, [k]);
        next = { ...next, [k]: setAt(clone(base), path, clone(dv)) } as Style;
      }
      return;
    }
    if (def !== undefined && !sameSettingValue(curVal, def)) next = { ...next, [k]: clone(def) } as Style;
  };

  for (const on of [true, false]) {
    for (const [k, v] of Object.entries(r.set(curS, on) as Obj)) applyKey(k, v);
  }
  for (const c of rowCtls(r)) {
    const dv = fxCtlValue(defS, defStyle, c);
    if (c.write) {
      for (const [k, v] of Object.entries(c.write(dv as never, curS) as Obj)) applyKey(k, v);
    } else {
      applyKey(c.key, dv);
    }
  }
  return diffStyle(style, next);
}

/** True when the row is at the active style's defaults (on / off state and all its own settings). */
export function fxRowIsDefault<S extends FxSettings>(a: StyleFxAdapter<S>, g: FxGroup<S>, r: FxRow<S>, style: Style, defaults?: Style): boolean {
  return Object.keys(resetFxRowPatch(a, g, r, style, defaults)).length === 0;
}
