/**
 * Per-setting "reset to default" (Style tab): a small muted ↺ button beside one setting.
 *
 * StyleResetProvider gives every shared control (styleControls.tsx) the active style, its defaults
 * (presetDefaults for that style) and the style update. A control finds the path its own onChange
 * writes by probing it once with the update intercepted (utils/settingReset.ts), so every slider,
 * switch, colour, segmented picker and watermark box in every style panel gets its own reset with no
 * per-control wiring. Explicit paths can be used too (useSettingResetPath) for inline controls.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { presetDefaults } from '../utils/styleSettings';
import {
  captureStyleUpdates,
  changedSettingPaths,
  resetSettingPatch,
  resetSettingsPatch,
  sameSettingValue,
  settingDefault,
  settingValue,
} from '../utils/settingReset';

interface StyleResetCtx {
  style: LyricStyleConfig;
  /** That style's own defaults (presetDefaults(style.animationStyle)). */
  defaults: LyricStyleConfig;
  update: (patch: Partial<LyricStyleConfig>) => void;
}

const StyleResetContext = createContext<StyleResetCtx | null>(null);

export function StyleResetProvider(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; children: React.ReactNode }) {
  const defaults = React.useMemo(() => presetDefaults(p.style.animationStyle), [p.style.animationStyle]);
  const ctx = React.useMemo<StyleResetCtx>(() => ({ style: p.style, defaults, update: p.onUpdateStyle }), [p.style, defaults, p.onUpdateStyle]);
  return <StyleResetContext.Provider value={ctx}>{p.children}</StyleResetContext.Provider>;
}

/** The active style's reset context, or null outside the Style tab. */
export function useStyleReset(): StyleResetCtx | null {
  return useContext(StyleResetContext);
}

export interface SettingResetHandle {
  /** The setting is not at its default: show the ↺ button. */
  show: boolean;
  reset: () => void;
  testId?: string;
  paths: string[];
}

const pathLabel = (paths: string[]) => (paths.length === 1 ? paths[0] : paths.join('+')) || 'setting';

function dirtyPaths(ctx: StyleResetCtx | null, paths: string[]): string[] {
  if (!ctx) return [];
  return paths.filter((path) => {
    const def = settingValue(ctx.defaults, path);
    if (def === undefined) return false;
    return !sameSettingValue(settingValue(ctx.style, path), def);
  });
}

/** Explicit-path reset (for inline controls in LyricsInspector). */
export function useSettingResetPath(label: string, path: string, opts?: { skip?: boolean }): SettingResetHandle {
  const ctx = useContext(StyleResetContext);
  const dirty = opts?.skip ? [] : dirtyPaths(ctx, path ? [path] : []);
  const reset = useCallback(() => {
    const c = ctx;
    if (!c || !path) return;
    const patch = resetSettingPatch(c.style, path);
    if (Object.keys(patch).length) c.update(patch);
  }, [ctx, path]);
  return { show: dirty.length > 0, reset, testId: path ? `reset-${path}` : undefined, paths: path ? [path] : [] };
}

function probeSettingPaths(ctx: StyleResetCtx | null, probeValue: unknown, onChange: (v: unknown) => void, skip: boolean): string[] {
  if (!ctx || skip || probeValue === undefined) return [];
  try {
    const patches = captureStyleUpdates(() => onChange(probeValue));
    if (!patches.length) return [];
    const merged = Object.assign({}, ...patches) as Partial<LyricStyleConfig>;
    return changedSettingPaths(ctx.style, merged).filter((path) => settingDefault(ctx.style, path) !== undefined);
  } catch {
    return [];
  }
}

/**
 * Auto reset for a shared control: `probeValue` is any valid value different from the current one
 * (for a slider: the other end of its range). Returns the paths its onChange writes, whether the
 * setting differs from the active style's default, and a reset action for just those paths.
 */
export function useAutoSettingReset(label: string, probeValue: unknown, onChange: (v: never) => void, opts?: { skip?: boolean }): SettingResetHandle {
  const ctx = useContext(StyleResetContext);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const probeRef = useRef(probeValue);
  probeRef.current = probeValue;
  const skip = opts?.skip === true || probeValue === undefined || !ctx;
  const kind = probeValue === null ? 'null' : typeof probeValue;
  const styleId = ctx?.style.animationStyle ?? '';
  const shape = `${label}|${kind}|${skip ? 1 : 0}|${styleId}`;
  // probe once for the first render (so the buttons are there on the first paint and in static render)
  const [paths, setPaths] = useState<string[]>(() => probeSettingPaths(ctx, probeValue, onChange as (v: unknown) => void, skip));
  const lastShape = useRef(shape);
  useEffect(() => {
    if (shape === lastShape.current) return;
    lastShape.current = shape;
    const found = probeSettingPaths(ctxRef.current, probeRef.current, onChangeRef.current as (v: unknown) => void, skip);
    setPaths((prev) => (prev.length === found.length && prev.every((v, i) => v === found[i]) ? prev : found));
  }, [shape, skip]);
  const dirty = dirtyPaths(ctx, paths);
  const reset = useCallback(() => {
    const c = ctxRef.current;
    if (!c) return;
    const patch = resetSettingsPatch(c.style, paths);
    if (Object.keys(patch).length) c.update(patch);
  }, [paths]);
  return { show: dirty.length > 0, reset, testId: paths.length ? `reset-${pathLabel(paths)}` : undefined, paths };
}

/** Small muted ↺ button: resets ONE setting. Stops the tap reaching an enclosing label / switch. */
export function SettingReset(p: { label: string; onReset: () => void; testId?: string; className?: string }) {
  const text = `Reset ${p.label} to default`;
  return (
    <button
      type="button"
      aria-label={text}
      title={text}
      data-testid={p.testId}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        p.onReset();
      }}
      className={`shrink-0 inline-flex items-center justify-center w-7 h-7 -my-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-input)] active:scale-95 ${p.className ?? ''}`}
    >
      <RotateCcw className="w-3 h-3" aria-hidden="true" />
    </button>
  );
}
