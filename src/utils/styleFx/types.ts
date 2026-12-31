/**
 * Effect picker for every style (2026-12-26, the user: "for all styles do the same effect preview and
 * toggles and advanced settings for every style that has text effects or animation, with the same
 * layout as the effects and preview on rain lyrics").
 *
 * A style's effects are described once, as plain data (one adapter per style in this folder), and the
 * Style tab draws them with the shared EffectPicker (components/StyleFxSection.tsx):
 *
 *   [live thumbnail = Preview in the player]  name  [switch / radio]  [gear -> essentials + Advanced]
 *
 * An adapter says, for each effect row:
 *  - whether it is on (`on`) and the settings patch that turns it on / off (`set`), so the switch
 *    writes exactly what the old control wrote (no settings migration: a style loads unchanged);
 *  - how to force it for a preview (`preview`): a patch laid over a COPY of the settings for the row's
 *    thumbnail and for "Preview in the player" (never saved, never exported);
 *  - which settings it owns: its essentials (`main`) and the rarely used ones (`more`, the closed
 *    Advanced group under the essentials).
 *
 * Pure (no DOM, no React), so adapters are unit tested (styleFx.test.ts).
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../../types/studio';

/** A style's own settings object (e.g. `style.kenn` after its normaliser). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FxSettings = Record<string, any>;

interface CtlBase<S> {
  /** The settings key it writes (in the style's own settings; `top` = a top-level style key). */
  key: string;
  label: string;
  top?: boolean;
  /** Shown only when true (e.g. a fine-tune slider under a mode that uses it). */
  when?: (s: S, style: LyricStyleConfig) => boolean;
  /** The settings patch a new value writes, when it is more than the key (e.g. keeping min <= max). */
  write?: (v: never, s: S) => Partial<S>;
}

export type FxCtl<S = FxSettings> =
  | (CtlBase<S> & { t: 'slider'; min: number; max: number; step?: number; unit?: string; digits?: number })
  | (CtlBase<S> & { t: 'toggle' })
  | (CtlBase<S> & { t: 'seg'; options: Array<[string, string]>; num?: boolean })
  | (CtlBase<S> & { t: 'select'; options: Array<[string, string]> })
  | (CtlBase<S> & { t: 'color' })
  | (CtlBase<S> & { t: 'text'; placeholder?: string; maxLength?: number })
  | { t: 'note'; text: string | ((s: S) => string); when?: (s: S, style: LyricStyleConfig) => boolean; key?: undefined; label?: undefined; top?: undefined };

export interface FxRow<S = FxSettings> {
  id: string;
  label: string;
  hint?: string;
  /** In the mix / picked. */
  on: (s: S) => boolean;
  /** The patch that switches it on (true) or off (false); for a pick-one list, true = pick it. */
  set: (s: S, on: boolean) => Partial<S>;
  /**
   * A preview (thumbnail / Preview in the player) shows the row alone: this row on and, in a mix, the
   * other rows of its group off. This patch is laid over that (e.g. a chance set to 100 % so it shows
   * on every line of the short sample).
   */
  preview?: (s: S) => Partial<S>;
  /** Essentials, shown when the gear opens. */
  main?: FxCtl<S>[];
  /** Rarely used settings: the closed Advanced group under the essentials. */
  more?: FxCtl<S>[];
}

export interface FxGroup<S = FxSettings> {
  id: string;
  /** The list's name (screen readers, and the caption over it when there are several lists). */
  label: string;
  caption?: string;
  mode: 'multi' | 'single';
  /** Multi: the last effect on cannot be switched off. */
  keepOne?: boolean;
  rows: FxRow<S>[];
  /** Shown only when true (e.g. a list that only applies in one mode). */
  when?: (s: S) => boolean;
  /** A preview of one row also lays this over the settings (e.g. "Mix" so the row's effect shows). */
  previewBase?: (s: S) => Partial<S>;
  /** Settings shared by the rows of this list (a closed group right under it). */
  more?: FxCtl<S>[];
}

export interface StyleFxAdapter<S = FxSettings> {
  styleId: LyricAnimationStyle;
  /** The LyricStyleConfig field holding the style's settings (null = top-level keys). */
  field: keyof LyricStyleConfig | null;
  /** The style's settings, normalised (defaults filled in). */
  read: (style: LyricStyleConfig) => S;
  /**
   * The style's settings at their defaults (e.g. a typography edit panel's own DEFAULTS table).
   * When absent, `read(defaultStyle)` is used.
   */
  defaultsOf?: (defaultStyle: LyricStyleConfig) => S;
  /** Extra words the settings search finds the Effects section by. */
  keywords: string;
  groups: FxGroup<S>[];
  /** Section-wide Advanced settings (under the lists). */
  more?: FxCtl<S>[];
  /** Laid over every thumbnail (e.g. the watermark left out so the effect reads at thumbnail size). */
  thumbBase?: (s: S) => Partial<S>;
}

// ---- helpers ----------------------------------------------------------------------------------------

/** The style patch that writes `patch` into the style's own settings. */
export function fxStylePatch<S extends FxSettings>(a: StyleFxAdapter<S>, style: LyricStyleConfig, patch: Partial<S>): Partial<LyricStyleConfig> {
  if (!a.field) return patch as Partial<LyricStyleConfig>;
  return { [a.field]: { ...a.read(style), ...patch } } as Partial<LyricStyleConfig>;
}

/** The style patch a control writes. */
export function fxCtlPatch<S extends FxSettings>(a: StyleFxAdapter<S>, style: LyricStyleConfig, c: FxCtl<S>, v: unknown): Partial<LyricStyleConfig> {
  if (!c.key) return {};
  if ('write' in c && c.write) return fxStylePatch(a, style, c.write(v as never, a.read(style)));
  if (c.top || !a.field) return { [c.key]: v } as Partial<LyricStyleConfig>;
  return fxStylePatch(a, style, { [c.key]: v } as Partial<S>);
}

/** A control's current value. */
export function fxCtlValue<S extends FxSettings>(s: S, style: LyricStyleConfig, c: FxCtl<S>): unknown {
  if (!c.key) return undefined;
  return c.top ? (style as unknown as Record<string, unknown>)[c.key] : s[c.key];
}

/** The settings a row's preview draws with (a new object; `s` untouched). */
export function fxPreviewSettings<S extends FxSettings>(a: StyleFxAdapter<S>, g: FxGroup<S>, row: FxRow<S>, s: S): S {
  let out: S = { ...s, ...(g.previewBase?.(s) ?? {}) };
  if (g.mode === 'multi') for (const r of g.rows) if (r.id !== row.id) out = { ...out, ...r.set(out, false) };
  out = { ...out, ...row.set(out, true) };
  return row.preview ? { ...out, ...row.preview(out) } : out;
}

/** The style patch a row's preview lays over the style (only the style's own settings field). */
export function fxPreviewStylePatch<S extends FxSettings>(a: StyleFxAdapter<S>, g: FxGroup<S>, row: FxRow<S>, style: LyricStyleConfig): Partial<LyricStyleConfig> {
  const s = a.read(style);
  const ps = fxPreviewSettings(a, g, row, s);
  if (!a.field) return diffPatch(s, ps) as Partial<LyricStyleConfig>;
  return { [a.field]: ps } as Partial<LyricStyleConfig>;
}

function diffPatch(a: FxSettings, b: FxSettings): FxSettings {
  const out: FxSettings = {};
  for (const k of Object.keys(b)) if (a[k] !== b[k]) out[k] = b[k];
  return out;
}

/** Every settings key an adapter's controls write (the "settings it owns"). */
export function fxOwnedKeys(a: StyleFxAdapter): string[] {
  const keys = new Set<string>();
  const add = (list?: FxCtl[]) => list?.forEach((c) => c.key && !c.top && keys.add(c.key));
  for (const g of a.groups) {
    add(g.more);
    for (const r of g.rows) {
      add(r.main);
      add(r.more);
    }
  }
  add(a.more);
  return [...keys];
}

// ---- row builders (the common shapes of the old controls) ---------------------------------------------

type RowExtra<S> = Omit<FxRow<S>, 'id' | 'label' | 'on' | 'set'>;

/** An on / off setting (`key` true / false). */
export function boolRow<S extends FxSettings>(id: string, label: string, key: string, extra: RowExtra<S> = {}): FxRow<S> {
  return { id, label, on: (s) => Boolean(s[key]), set: (_s, on) => ({ [key]: on }) as Partial<S>, ...extra };
}

/**
 * A "how often / how much" number where 0 = off: the switch sets 0 or brings back `def` (the value the
 * old on / off chip or switch put back). The preview shows it at `forced` (default: def).
 */
export function amountRow<S extends FxSettings>(id: string, label: string, key: string, def: number, extra: RowExtra<S> & { forced?: number } = {}): FxRow<S> {
  const { forced, ...rest } = extra;
  return {
    id,
    label,
    on: (s) => Number(s[key]) > 0,
    set: (s, on) => ({ [key]: on ? (Number(s[key]) > 0 ? s[key] : def) : 0 }) as Partial<S>,
    ...(forced !== undefined ? { preview: () => ({ [key]: forced }) as Partial<S> } : {}),
    ...rest,
  };
}

/** One value of a pick-one setting (`key` === value). */
export function choiceRow<S extends FxSettings>(id: string, label: string, key: string, value: string | number, extra: RowExtra<S> = {}): FxRow<S> {
  return { id, label, on: (s) => s[key] === value, set: () => ({ [key]: value }) as Partial<S>, ...extra };
}

/** The row builders bound to one style's settings type (so a preview patch never widens it). */
export function rowKit<S extends FxSettings>() {
  return {
    bool: (id: string, label: string, key: keyof S & string, extra: RowExtra<S> = {}) => boolRow<S>(id, label, key, extra),
    amount: (id: string, label: string, key: keyof S & string, def: number, extra: RowExtra<S> & { forced?: number } = {}) => amountRow<S>(id, label, key, def, extra),
    choice: (id: string, label: string, key: keyof S & string, value: string | number, extra: RowExtra<S> = {}) => choiceRow<S>(id, label, key, value, extra),
    /** A 0-100 % slider of a settings key. */
    pct: (key: keyof S & string, label: string, max = 100): FxCtl<S> => ({ t: 'slider', key, label, min: 0, max, unit: '%' }),
  };
}

/** A slider whose range comes from a style's SPEC table ({ key: { min, max, step } }). */
export function specSlider<S extends FxSettings>(spec: Record<string, { min: number; max: number; step: number }>, key: keyof S & string, label: string, unit = '', digits?: number): FxCtl<S> {
  const sp = spec[key];
  return { t: 'slider', key, label, min: sp.min, max: sp.max, step: sp.step, unit, digits };
}
