/**
 * Per-style settings: every video style keeps its own independent settings inside a project.
 *
 * `project.style` is always the ACTIVE style's settings (so the renderers and every existing
 * reader keep working). `project.styleSettings[presetId]` holds the saved settings of the other
 * styles. Switching stores the current settings under its id and loads the target's own saved
 * settings, or that style's defaults if it was never used. Edits only ever touch `project.style`,
 * so they can never leak into another style.
 */
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { ANIMATION_STYLES, DEFAULT_STYLE_CONFIG } from '../data/presets';

export type StyleSettingsMap = Partial<Record<LyricAnimationStyle, LyricStyleConfig>>;

/** Old preset default handle that earlier builds wrote into projects without the user typing it. */
const LEGACY_PRESET_WATERMARK = '@ilhmzhm';

export function knownStyleId(id: unknown): id is LyricAnimationStyle {
  return typeof id === 'string' && ANIMATION_STYLES.some((p) => p.id === id);
}

/** A style's own defaults: global defaults + that preset's patch. Fresh object every call. */
export function presetDefaults(id: LyricAnimationStyle): LyricStyleConfig {
  const preset = ANIMATION_STYLES.find((p) => p.id === id);
  const base: LyricStyleConfig = {
    ...DEFAULT_STYLE_CONFIG,
    ...(preset?.patch ?? {}),
    animationStyle: id,
  };
  return cloneStyle(base);
}

export function cloneStyle(style: LyricStyleConfig): LyricStyleConfig {
  const copy = { ...style } as LyricStyleConfig & { styleSettings?: unknown };
  delete copy.styleSettings;
  if (Array.isArray(style.backgroundPhotoIds)) copy.backgroundPhotoIds = [...style.backgroundPhotoIds];
  return copy;
}

function activeId(style: LyricStyleConfig | undefined): LyricAnimationStyle {
  const id = style?.animationStyle;
  return knownStyleId(id) ? id : 'kinetic-flip';
}

/** Saved settings for one style, filled in with that style's defaults for any missing key. */
export function settingsForStyle(project: Pick<LyricProject, 'style' | 'styleSettings'>, id: LyricAnimationStyle): LyricStyleConfig {
  if (activeId(project.style) === id) return cloneStyle(project.style);
  const saved = project.styleSettings?.[id];
  return saved ? cloneStyle({ ...presetDefaults(id), ...saved, animationStyle: id }) : presetDefaults(id);
}

/** Switch the active style: keep the current one's settings, load the target's own. */
export function switchProjectStyle<P extends Pick<LyricProject, 'style' | 'styleSettings'>>(
  project: P,
  id: LyricAnimationStyle
): P {
  const cur = activeId(project.style);
  if (cur === id) return project;
  const nextSettings: StyleSettingsMap = { ...(project.styleSettings ?? {}) };
  nextSettings[cur] = cloneStyle(project.style);
  const nextStyle = settingsForStyle({ style: project.style, styleSettings: nextSettings }, id);
  return { ...project, style: nextStyle, styleSettings: nextSettings };
}

/** Apply an edit to the active style only. A patch can never change which style is active. */
export function patchActiveStyle<P extends Pick<LyricProject, 'style' | 'styleSettings'>>(
  project: P,
  patch: Partial<LyricStyleConfig>
): P {
  const { animationStyle: requested, ...rest } = patch;
  let base = project;
  if (requested && knownStyleId(requested) && requested !== activeId(project.style)) {
    base = switchProjectStyle(project, requested);
  }
  return { ...base, style: { ...base.style, ...rest } };
}

/** "Reset this style": the active style goes back to its own defaults; other styles untouched. */
export function resetActiveStyle<P extends Pick<LyricProject, 'style' | 'styleSettings'>>(project: P): P {
  const cur = activeId(project.style);
  const nextSettings: StyleSettingsMap = { ...(project.styleSettings ?? {}) };
  delete nextSettings[cur];
  return { ...project, style: presetDefaults(cur), styleSettings: nextSettings };
}

/** Every photo id referenced by any style of the project (to know when a photo is unused). */
export function referencedPhotoIds(project: Pick<LyricProject, 'style' | 'styleSettings'>): Set<string> {
  const ids = new Set<string>(project.style?.backgroundPhotoIds ?? []);
  for (const s of Object.values(project.styleSettings ?? {})) {
    for (const id of s?.backgroundPhotoIds ?? []) ids.add(id);
  }
  return ids;
}

function normalizeStyleObject(raw: unknown, legacy: boolean): LyricStyleConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const id = knownStyleId(obj.animationStyle) ? obj.animationStyle : (DEFAULT_STYLE_CONFIG.animationStyle as LyricAnimationStyle);
  const merged = { ...presetDefaults(id), ...obj, animationStyle: id } as LyricStyleConfig & { styleSettings?: unknown };
  delete merged.styleSettings;
  if (legacy && merged.watermarkText === LEGACY_PRESET_WATERMARK) merged.watermarkText = '';
  if (!Array.isArray(merged.backgroundPhotoIds)) merged.backgroundPhotoIds = [];
  return merged;
}

/**
 * Load-time normalisation for projects from localStorage or Firestore (old and new shapes).
 * - fills missing keys from the ACTIVE style's own defaults (not the generic defaults)
 * - lifts per-style settings stored inside `style.styleSettings` (cloud shape) to the project
 * - old projects (no per-style data yet): the previous preset handle default is blanked, since the
 *   user never typed it
 */
export function normalizeProjectStyles<P extends { style?: unknown; styleSettings?: unknown }>(
  project: P
): P & { style: LyricStyleConfig; styleSettings: StyleSettingsMap } {
  const rawStyle = (project.style && typeof project.style === 'object' ? project.style : {}) as Record<string, unknown>;
  const nested = rawStyle.styleSettings;
  const topLevel = project.styleSettings;
  const source = (topLevel && typeof topLevel === 'object' ? topLevel : nested && typeof nested === 'object' ? nested : null) as
    | Record<string, unknown>
    | null;
  const legacy = source === null;
  const style = normalizeStyleObject(rawStyle, legacy);
  const styleSettings: StyleSettingsMap = {};
  if (source) {
    for (const [k, v] of Object.entries(source)) {
      if (!knownStyleId(k) || k === style.animationStyle || !v || typeof v !== 'object') continue;
      styleSettings[k] = normalizeStyleObject({ ...(v as object), animationStyle: k }, false);
    }
  }
  return { ...project, style, styleSettings };
}

/** Firestore shape: per-style settings ride inside `style.styleSettings` (rules allow any style map). */
export function packStyleSettingsForCloud(
  settings: StyleSettingsMap | undefined,
  activeStyleId: LyricAnimationStyle,
  clean: (style: Record<string, unknown>) => Record<string, unknown>
): Record<string, Record<string, unknown>> {
  // Always written (even empty) so a reload knows the project already uses per-style settings.
  const out: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(settings ?? {})) {
    if (!v || k === activeStyleId || !knownStyleId(k)) continue;
    const raw: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(v)) {
      if (val !== undefined && key !== 'styleSettings') raw[key] = val;
    }
    out[k] = clean(raw);
  }
  return out;
}
