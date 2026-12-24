/**
 * Style settings the on-device agent may read and change (2026-12-24). Changes are validated
 * against the active style's own settings object: only keys it has (or the defaults have), with
 * the same type, numbers clamped to the ranges the inspector sliders use, and enum values checked.
 * Nested style settings (e.g. "ourplaylist.glowStrength") are reached with a dotted key.
 * Pure (tested in styleTools.test.ts).
 */
import type { LyricStyleConfig } from '../../types/studio';

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** Keys the agent must not write: they hold device-local assets or are set by other flows. */
const BLOCKED = new Set(['animationStyle', 'backgroundPhotoIds', 'customBackdropDataUrl', 'watermarkCreator', 'customFontFamily']);

/** Slider ranges from the inspector (and the comments in types/studio.ts). */
export const NUMBER_RANGES: Record<string, [number, number]> = {
  fontSize: [28, 110],
  lineSpacing: [1.1, 1.8],
  verticalPosition: [15, 88],
  glowIntensity: [0, 100],
  shadowStrength: [0, 100],
  backdropDim: [0, 90],
  backdropBlur: [0, 30],
  symbolSize: [16, 68],
  blackFlashIntensity: [0, 100],
  blackFlashSpeed: [10, 100],
  normalTextSize: [24, 110],
  bigWordSize: [35, 100],
  watermarkMotionIntensity: [0, 100],
  watermarkEveryLines: [1, 6],
  watermarkOpacity: [15, 100],
  watermarkSize: [12, 42],
  textWidthPct: [60, 100],
  boxedNarrowMotionBlur: [0, 100],
  boxedNarrowMotionBlurBlend: [0, 100],
};

export const ENUMS: Record<string, readonly (string | number)[]> = {
  fontWeight: [400, 500, 600, 700, 800],
  textAlign: ['left', 'center', 'right'],
  textCase: ['none', 'upper', 'title', 'lower'],
  backdropMode: ['image', 'gradient', 'solid', 'video'],
  visualizerStyle: ['bars', 'wave', 'minimal'],
  invertMode: ['line', 'word'],
  blackFlashPattern: ['word', 'line', 'beat', 'strobe'],
  watermarkMode: ['off', 'always', 'big', 'normal', 'every', 'random'],
  aspectRatio: ['16:9', '4:3', '9:16', '1:1'],
  fontFamily: ['Coolvetica', 'Arial', 'Arial Narrow', 'Plus Jakarta Sans', 'Fraunces', 'DM Sans', 'Syne', 'Oswald', 'JetBrains Mono', 'Playfair Display', 'Berkshire Swash', 'Mickten', 'Vogue'],
  boxedNarrowMotionBlurSamples: [1, 2, 4, 6],
};

const NAMED_COLORS: Record<string, string> = {
  white: '#FFFFFF', black: '#000000', red: '#FF3B30', orange: '#FF9500', yellow: '#FFD60A', gold: '#F8DB9B', green: '#34C759', teal: '#30B0C7',
  blue: '#0A84FF', 'light blue': '#7CC8FF', navy: '#0B1E3F', purple: '#AF52DE', violet: '#8E5CF7', pink: '#FF6FB5', magenta: '#FF2D95', cyan: '#32D7F5',
  grey: '#8E8E93', gray: '#8E8E93', silver: '#C7CDD4', brown: '#7A4E2D', cream: '#FFF4DC', maroon: '#330704',
};

export function isColorValue(v: unknown): boolean {
  return typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i.test(v.trim());
}

/** "#fff", "rgb(...)", or a plain colour name -> a CSS colour; null when it is not one. */
export function toColor(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (isColorValue(s)) return s.startsWith('#') ? s.toUpperCase() : s;
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toUpperCase()}`;
  return NAMED_COLORS[s.toLowerCase()] ?? null;
}

function findKey(obj: Record<string, unknown>, key: string): string | null {
  if (key in obj) return key;
  const k = key.toLowerCase().replace(/[\s_-]/g, '');
  return Object.keys(obj).find((x) => x.toLowerCase() === k) ?? null;
}

export interface StyleChange {
  key: string;
  from: unknown;
  to: unknown;
}

export interface StylePatchResult {
  patch: Partial<LyricStyleConfig>;
  changes: StyleChange[];
  rejected: Array<{ key: string; reason: string }>;
}

function coerce(key: string, current: unknown, value: unknown): { ok: true; value: unknown } | { ok: false; reason: string } {
  const leaf = key.split('.').pop()!;
  const allowed = ENUMS[leaf];
  if (allowed) {
    const hit = allowed.find((a) => String(a).toLowerCase() === String(value).toLowerCase().trim());
    if (hit === undefined) return { ok: false, reason: `must be one of ${allowed.join(', ')}` };
    return { ok: true, value: hit };
  }
  if (typeof current === 'number') {
    const n = typeof value === 'number' ? value : Number(String(value).replace(/[%px\s]/g, ''));
    if (!Number.isFinite(n)) return { ok: false, reason: 'must be a number' };
    const r = NUMBER_RANGES[leaf];
    const v = r ? Math.min(r[1], Math.max(r[0], n)) : Math.min(1e4, Math.max(-1e4, n));
    return { ok: true, value: v };
  }
  if (typeof current === 'boolean') {
    if (typeof value === 'boolean') return { ok: true, value };
    const s = String(value).toLowerCase().trim();
    if (['true', 'on', 'yes', '1'].includes(s)) return { ok: true, value: true };
    if (['false', 'off', 'no', '0'].includes(s)) return { ok: true, value: false };
    return { ok: false, reason: 'must be true or false' };
  }
  if (typeof current === 'string' || current === undefined) {
    if (typeof current === 'string' && isColorValue(current)) {
      const c = toColor(value);
      return c ? { ok: true, value: c } : { ok: false, reason: 'must be a colour like #FFFFFF' };
    }
    if (/color|colour/i.test(leaf) || /^(gradientFrom|gradientTo|solidColor)$/.test(leaf)) {
      const c = toColor(value);
      return c ? { ok: true, value: c } : { ok: false, reason: 'must be a colour like #FFFFFF' };
    }
    if (current === undefined && (typeof value === 'number' || typeof value === 'boolean')) return { ok: true, value };
    if (typeof value === 'object' && value !== null) return { ok: false, reason: 'must be text' };
    return { ok: true, value: String(value).slice(0, 200) };
  }
  return { ok: false, reason: 'this setting cannot be changed by the AI' };
}

/**
 * Validates the agent's {key: value} changes against the active style. Unknown keys and wrong
 * types are rejected (and reported back to the model so it can correct itself).
 */
export function validateStylePatch(style: LyricStyleConfig, defaults: LyricStyleConfig, changes: Record<string, unknown>): StylePatchResult {
  const s = style as unknown as Record<string, unknown>;
  const d = defaults as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const out: StyleChange[] = [];
  const rejected: StylePatchResult['rejected'] = [];
  for (const [rawKey, value] of Object.entries(changes || {})) {
    const parts = rawKey.split('.');
    const topKey = findKey(s, parts[0]) ?? findKey(d, parts[0]);
    if (!topKey) {
      rejected.push({ key: rawKey, reason: 'unknown setting' });
      continue;
    }
    if (BLOCKED.has(topKey)) {
      rejected.push({ key: rawKey, reason: topKey === 'animationStyle' ? 'use switch_style' : 'not changeable from chat' });
      continue;
    }
    const topCurrent = s[topKey] !== undefined ? s[topKey] : d[topKey];
    if (parts.length === 1) {
      if (topCurrent && typeof topCurrent === 'object') {
        rejected.push({ key: rawKey, reason: `is a group; use ${topKey}.<name>` });
        continue;
      }
      const c = coerce(topKey, topCurrent, value);
      if (!c.ok) {
        rejected.push({ key: rawKey, reason: c.reason });
        continue;
      }
      if (c.value === topCurrent) continue;
      patch[topKey] = c.value;
      out.push({ key: topKey, from: topCurrent, to: c.value });
      continue;
    }
    if (!topCurrent || typeof topCurrent !== 'object' || Array.isArray(topCurrent) || parts.length > 2) {
      rejected.push({ key: rawKey, reason: 'unknown setting' });
      continue;
    }
    const group = (patch[topKey] as Record<string, unknown>) ?? { ...(topCurrent as Record<string, unknown>) };
    const sub = findKey(group, parts[1]);
    if (!sub) {
      rejected.push({ key: rawKey, reason: 'unknown setting' });
      continue;
    }
    const c = coerce(`${topKey}.${sub}`, group[sub], value);
    if (!c.ok) {
      rejected.push({ key: rawKey, reason: c.reason });
      continue;
    }
    if (c.value === group[sub]) continue;
    out.push({ key: `${topKey}.${sub}`, from: group[sub], to: c.value });
    group[sub] = c.value;
    patch[topKey] = group;
  }
  return { patch: patch as Partial<LyricStyleConfig>, changes: out, rejected };
}

/** The patch that puts the changed keys back (the agent's own Undo for style changes). */
export function inverseStylePatch(style: LyricStyleConfig, patch: Partial<LyricStyleConfig>): Partial<LyricStyleConfig> {
  const s = style as unknown as Record<string, unknown>;
  const inv: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) inv[k] = s[k] && typeof s[k] === 'object' ? structuredClone(s[k]) : s[k];
  return inv as Partial<LyricStyleConfig>;
}

/** A compact view of the style for the model: primitive settings, and the names inside groups. */
export function summarizeStyle(style: LyricStyleConfig, keys?: string[], maxChars = 1400): Record<string, Json> {
  const s = style as unknown as Record<string, unknown>;
  const out: Record<string, Json> = {};
  const wanted = keys?.length ? keys.map((k) => findKey(s, k.split('.')[0]) || k) : Object.keys(s);
  let used = 2;
  for (const k of wanted) {
    if (BLOCKED.has(k) && k !== 'animationStyle') continue;
    const v = s[k];
    let val: Json;
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x === null || ['string', 'number', 'boolean'].includes(typeof x));
      val = keys?.length ? (Object.fromEntries(entries) as Json) : `{${entries.slice(0, 12).map(([n]) => n).join(', ')}${entries.length > 12 ? ', …' : ''}}`;
    } else if (Array.isArray(v)) continue;
    else if (typeof v === 'string' && v.length > 60) val = `${v.slice(0, 57)}…`;
    else val = v as Json;
    const add = JSON.stringify({ [k]: val }).length;
    if (used + add > maxChars) break;
    used += add;
    out[k] = val;
  }
  return out;
}

/** Setting names to mention in the system prompt (the common visual ones first). */
export function settingHints(style: LyricStyleConfig): string[] {
  const common = ['fontSize', 'fontFamily', 'fontWeight', 'textCase', 'textAlign', 'activeColor', 'inactiveColor', 'accentColor', 'glowIntensity', 'shadowStrength', 'verticalPosition', 'lineSpacing', 'backdropMode', 'solidColor', 'gradientFrom', 'gradientTo', 'backdropDim', 'backdropBlur', 'watermarkText', 'watermarkMode', 'bottomSymbol', 'autoInvertEnabled', 'blackFlashEnabled'];
  const s = style as unknown as Record<string, unknown>;
  const groups = Object.keys(s).filter((k) => s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]));
  return [...common, ...groups.map((g) => `${g}.*`)];
}

/** Finds a style by id or by its label ("riri v1", "Primo v2"), forgiving spaces and case. */
export function matchStyle<T extends { id: string; label: string }>(styles: readonly T[], query: unknown): T | null {
  const q = String(query ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!q) return null;
  return (
    styles.find((s) => s.id.toLowerCase().replace(/[^a-z0-9]/g, '') === q) ||
    styles.find((s) => s.label.toLowerCase().replace(/[^a-z0-9]/g, '') === q) ||
    styles.find((s) => s.label.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q) || s.id.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q)) ||
    null
  );
}
