/**
 * "Apply these settings to…" and "style per video" for many videos at once (Dec 2026).
 *
 * The user: "make sure on each video I can change and apply a setting onto that video from multiple
 * videos and make sure I can choose what style for each one or pick multiple or pick all the same
 * style or different".
 *
 * A video's look is split into groups the user ticks when copying (Video style, the style's own
 * look, Text & font, Colours & glow, Background, Watermark, Effects & symbols, Frame shape, Timing
 * offset). Copying never touches a video's lyrics, audio, title or word timing. Copying follows
 * the per-style rules of styleSettings.ts: the target switches to the source's style first (when
 * "Video style" is ticked), then the ticked groups are written into its active style only.
 */
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { cloneStyle, knownStyleId, switchProjectStyle } from './styleSettings';

export type SettingsGroupId = 'style' | 'look' | 'text' | 'colours' | 'background' | 'watermark' | 'effects' | 'frame' | 'timing';

export const SETTINGS_GROUPS: ReadonlyArray<{ id: SettingsGroupId; label: string; hint: string }> = [
  { id: 'style', label: 'Video style', hint: 'Switch to the same style (ourplaylist v2, riri v1…)' },
  { id: 'look', label: "The style's own settings", hint: 'Everything in the style panel: palettes, CD player, symbols, camera…' },
  { id: 'text', label: 'Text & font', hint: 'Font, size, weight, case, spacing, position, word finisher' },
  { id: 'colours', label: 'Colours & glow', hint: 'Text colours, glow, shadow, Deep glow, invert' },
  { id: 'background', label: 'Background', hint: 'Backdrop, photos, dim, blur, grain' },
  { id: 'watermark', label: 'Watermark', hint: 'Handle, where and how it shows' },
  { id: 'effects', label: 'Effects & symbols', hint: 'Flashes, bottom symbol, warp, motion blur, overlays' },
  { id: 'frame', label: 'Frame shape', hint: 'Aspect ratio (16:9, 9:16, 1:1, 4:3)' },
  { id: 'timing', label: 'Timing offset', hint: 'The whole-song lyric offset (not the word timing)' },
];

export const ALL_SETTINGS_GROUPS: SettingsGroupId[] = SETTINGS_GROUPS.map((g) => g.id);
/** What "Apply these settings to…" ticks by default: the whole look, not the timing offset. */
export const DEFAULT_COPY_GROUPS: SettingsGroupId[] = ['style', 'look', 'text', 'colours', 'background', 'watermark', 'effects', 'frame'];

type StyleKey = keyof LyricStyleConfig;

/** Nested per-style settings objects (one field each, see types/studio.ts). */
const LOOK_KEYS: StyleKey[] = ['riri', 'riri3', 'vibeyV1', 'rincvzV1', 'ezretV1', 'sirErokV1', 'sirErokV2', 'rainLyricsV1', 'ilhamV3', 'ilhamV5', 'typographyEditV1', 'typographyEditV2', 'typographyEditV3', 'typographyEditV4', 'typographyEditV5', 'ilhamFx', 'ourplaylist', 'kenn', 'natlus', 'evx', 'evx2', 'primo', 'ourplaylist2', 'thunder2', 'thunder1'];
const TEXT_KEYS: StyleKey[] = [
  'fontFamily', 'fontSize', 'fontWeight', 'textAlign', 'textCase', 'lineSpacing', 'verticalPosition', 'customFontFamily',
  'textWidthPct', 'normalTextSize', 'bigWordSize', 'finisher', 'showContextLines', 'blurInactive', 'blurProfanity',
];
const COLOUR_KEYS: StyleKey[] = ['activeColor', 'inactiveColor', 'accentColor', 'glowIntensity', 'shadowStrength', 'deepGlow', 'textSheen', 'autoInvertEnabled', 'invertMode'];
const BACKGROUND_KEYS: StyleKey[] = [
  'backdropMode', 'backdropPresetId', 'customBackdropDataUrl', 'gradientFrom', 'gradientTo', 'solidColor', 'backdropDim', 'backdropBlur',
  'subtleMotion', 'filmGrain', 'backgroundPhotoIds',
];
/** The watermark settings (every `watermark*` key). */
function isWatermarkKey(k: string): boolean {
  return k.startsWith('watermark');
}
/** Keys that are never copied: which style is active is the 'style' group; the ratio is 'frame'. */
const NEVER_COPIED: StyleKey[] = ['animationStyle', 'aspectRatio'];

/** The group a style setting belongs to (anything not listed is an effect / overlay). */
export function groupOfStyleKey(key: string): SettingsGroupId | null {
  if ((NEVER_COPIED as string[]).includes(key)) return null;
  if ((LOOK_KEYS as string[]).includes(key)) return 'look';
  if ((TEXT_KEYS as string[]).includes(key)) return 'text';
  if ((COLOUR_KEYS as string[]).includes(key)) return 'colours';
  if ((BACKGROUND_KEYS as string[]).includes(key)) return 'background';
  if (isWatermarkKey(key)) return 'watermark';
  return 'effects';
}

function deepCopy<T>(v: T): T {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v)) as T;
}

type Copyable = Pick<LyricProject, 'style' | 'styleSettings' | 'aspectRatio' | 'timingOffsetMs'>;

/**
 * Copies the ticked groups of `source`'s settings onto `target`. Returns a new target (the same
 * object when nothing changes). Lyrics, audio, title and everything else of the target are kept.
 */
export function copySettings<P extends Copyable>(source: Copyable, target: P, groups: Iterable<SettingsGroupId>): P {
  const want = new Set(groups);
  if (want.size === 0) return target;
  let next: P = target;
  const srcStyleId = source.style.animationStyle;
  if (want.has('style') && knownStyleId(srcStyleId) && next.style.animationStyle !== srcStyleId) {
    next = switchProjectStyle(next, srcStyleId);
  }
  const style: LyricStyleConfig = cloneStyle(next.style);
  const writable = style as unknown as Record<string, unknown>;
  const src = source.style as unknown as Record<string, unknown>;
  const keys = new Set<string>([...Object.keys(src), ...Object.keys(writable)]);
  let styleChanged = false;
  for (const k of keys) {
    const g = groupOfStyleKey(k);
    if (!g || !want.has(g)) continue;
    if (k === 'customBackdropDataUrl' && !src[k]) continue;
    const val = src[k];
    if (val === undefined) {
      // a setting the source never set falls back to the style's default on the target too
      if (k in writable) {
        delete writable[k];
        styleChanged = true;
      }
      continue;
    }
    if (JSON.stringify(writable[k]) !== JSON.stringify(val)) {
      writable[k] = deepCopy(val);
      styleChanged = true;
    }
  }
  if (styleChanged || next !== target) next = { ...next, style };
  if (want.has('frame') && source.aspectRatio && next.aspectRatio !== source.aspectRatio) {
    next = { ...next, aspectRatio: source.aspectRatio, style: { ...next.style, aspectRatio: source.aspectRatio } };
  }
  if (want.has('timing') && Number.isFinite(source.timingOffsetMs) && next.timingOffsetMs !== source.timingOffsetMs) {
    next = { ...next, timingOffsetMs: source.timingOffsetMs };
  }
  return next;
}

/** One style for one video (its own saved settings for that style come back, see styleSettings.ts). */
export function applyStyle<P extends Copyable>(project: P, styleId: LyricAnimationStyle): P {
  return knownStyleId(styleId) ? switchProjectStyle(project, styleId) : project;
}

/**
 * Styles for many videos at once: `choice` maps a project id to its style. "All the same" passes the
 * same style for every id; "each different" passes one per id. Projects not in `choice` are kept.
 */
export function applyStyles<P extends Copyable & { id: string; updatedAt: number }>(projects: readonly P[], choice: ReadonlyMap<string, LyricAnimationStyle>, now: number): P[] {
  return projects.map((p) => {
    const id = choice.get(p.id);
    if (!id) return p;
    const next = applyStyle(p, id);
    return next === p ? p : { ...next, updatedAt: now };
  });
}

/** Spreads styles round-robin over the picked videos ("each different"). */
export function spreadStyles(ids: readonly string[], styles: readonly LyricAnimationStyle[]): Map<string, LyricAnimationStyle> {
  const out = new Map<string, LyricAnimationStyle>();
  if (!styles.length) return out;
  ids.forEach((id, i) => out.set(id, styles[i % styles.length]));
  return out;
}
