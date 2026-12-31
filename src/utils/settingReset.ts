/**
 * Reset ONE setting of a style back to that style's default (Style tab).
 *
 * Every style has its own defaults (presetDefaults(animationStyle)). A setting is addressed by its
 * dot path (`fontSize`, `sirErokV2.stretchIntensity`, `deepGlow.radius`, ...). Reset writes ONLY that
 * path: nested settings objects are cloned (never mutated) and written whole, the same way the
 * style's panel writes them, so the normal style update / auto-save path applies it.
 *
 * Also provides the tiny capture channel the shared controls use to find out which path their own
 * onChange writes: the handler is run once with a probe value while `onUpdateStyle` is intercepted,
 * the diff of that patch gives the path(s) (see useAutoSettingReset in components/styleReset.tsx).
 */
import type { LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { nestedSettings, readPath } from './styleEffects';

type Style = LyricStyleConfig;
type Obj = Record<string, unknown>;
type Patch = Partial<Style>;

export const sameSettingValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

const isPlainObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The active style's default value for a path (undefined when the path has no default). */
export function settingDefault(style: Pick<Style, 'animationStyle'>, path: string): unknown {
  return readPath(presetDefaults(style.animationStyle), path);
}

/** The current value at a path, with the style's nested settings filled in (migrations / clamping). */
export function settingValue(style: Style, path: string): unknown {
  return readPath(style, path);
}

/** True when the path is at the active style's default (or has no default at all). */
export function settingIsDefault(style: Style, path: string, defaults?: Style): boolean {
  const def = defaults ? readPath(defaults, path) : settingDefault(style, path);
  if (def === undefined) return true;
  return sameSettingValue(readPath(style, path), def);
}

/** Immutable deep write: returns a new object/array with the leaf at `segments` replaced. */
function setDeep(node: unknown, segments: string[], value: unknown): unknown {
  const [head, ...rest] = segments;
  if (rest.length === 0) {
    if (Array.isArray(node)) {
      const arr = [...node];
      arr[Number(head)] = value;
      return arr;
    }
    return { ...((isPlainObject(node) ? node : {}) as Obj), [head]: value };
  }
  const cur = node && typeof node === 'object' ? (node as Obj)[head] : undefined;
  const next = setDeep(cur, rest, value);
  if (Array.isArray(node)) {
    const arr = [...node];
    arr[Number(head)] = next;
    return arr;
  }
  return { ...((isPlainObject(node) ? node : {}) as Obj), [head]: next };
}

/**
 * The style with one path set to `value`: top-level keys are replaced; nested settings are cloned
 * from the style's filled-in settings object and written whole (arrays cloned too).
 */
export function writeSettingPath(style: Style, path: string, value: unknown): Style {
  const [head, ...rest] = path.split('.');
  if (rest.length === 0) return { ...style, [head]: value } as Style;
  // nested settings: start from the filled-in settings object (like every panel's `{ ...s, ...patch }`)
  const nested = nestedSettings(style, head);
  const base = nested ?? ((style as unknown as Obj)[head] as unknown) ?? {};
  const next = setDeep(base, rest, value);
  return { ...style, [head]: next } as Style;
}

/**
 * The `onUpdateStyle` patch that puts ONE setting back to the active style's default. Returns `{}`
 * when the path has no default or is already at it. Only the path's top-level field is in the patch.
 */
export function resetSettingPatch(style: Style, path: string, defaults?: Style): Patch {
  return resetSettingsPatch(style, [path], defaults);
}

/** Reset several paths at once (one patch, one style update). Paths without a default are skipped. */
export function resetSettingsPatch(style: Style, paths: readonly string[], defaults?: Style): Patch {
  let next = style;
  let changed = false;
  for (const path of paths) {
    const def = defaults ? readPath(defaults, path) : settingDefault(style, path);
    if (def === undefined) continue;
    const cur = readPath(style, path);
    if (sameSettingValue(cur, def)) continue;
    next = writeSettingPath(next, path, def);
    changed = true;
  }
  if (!changed) return {};
  const out: Obj = {};
  const before = style as unknown as Obj;
  const after = next as unknown as Obj;
  for (const k of Object.keys(after)) {
    if (k === 'animationStyle' || k === 'styleSettings') continue;
    if (before[k] !== after[k]) out[k] = after[k];
  }
  return out as Patch;
}

function diffDeep(before: unknown, after: unknown, prefix: string, out: string[]): void {
  if (sameSettingValue(before, after)) return;
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      if (sameSettingValue(before[k], after[k])) continue;
      diffDeep(before[k], after[k], `${prefix}.${k}`, out);
    }
    return;
  }
  out.push(prefix);
}

/**
 * Leaf paths changed by a style patch (what an onChange handler wrote). Nested settings are compared
 * against the style's FILLED-IN settings object, so a patch that rewrites the whole `sirErokV2`
 * object only reports the key the handler actually changed, not every default it re-stated.
 */
export function changedSettingPaths(style: Style, patch: Patch): string[] {
  const out: string[] = [];
  const before = style as unknown as Obj;
  for (const [key, value] of Object.entries(patch as Obj)) {
    if (key === 'animationStyle' || key === 'styleSettings' || value === undefined) continue;
    const nested = nestedSettings(style, key);
    const from = nested !== undefined ? nested : before[key];
    if (from === value) continue;
    if (isPlainObject(from) && isPlainObject(value)) diffDeep(from, value, key, out);
    else if (Array.isArray(from) && Array.isArray(value)) {
      // whole arrays (clips, photo ids) are user content, not a single knob: report the field itself
      out.push(key);
    } else out.push(key);
  }
  return out;
}

// ---- capture channel for the shared controls ------------------------------------------------------

let activeCapture: { patches: Patch[] } | null = null;

/**
 * Runs `run` (a control's onChange with a probe value) while `onUpdateStyle` is intercepted.
 * Returns every patch the handler tried to apply; the real style is untouched.
 */
export function captureStyleUpdates(run: () => void): Patch[] {
  const prev = activeCapture;
  const box: { patches: Patch[] } = { patches: [] };
  activeCapture = box;
  try {
    run();
  } finally {
    activeCapture = prev;
  }
  return box.patches;
}

/** Called by the wrapped onUpdateStyle: true when a probe is running (the patch is only captured). */
export function styleUpdateIsCaptured(patch: Patch): boolean {
  if (!activeCapture) return false;
  activeCapture.patches.push(patch);
  return true;
}

/** Wraps a real onUpdateStyle so probes are intercepted (used by LyricsInspector and tests). */
export function withStyleUpdateCapture(update: (patch: Patch) => void): (patch: Patch) => void {
  return (patch) => {
    if (!styleUpdateIsCaptured(patch)) update(patch);
  };
}
