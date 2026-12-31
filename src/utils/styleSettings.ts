/**
 * Per-style settings: every video style keeps its own independent settings inside a project.
 *
 * `project.style` is always the ACTIVE style's settings (so the renderers and every existing
 * reader keep working). `project.styleSettings[presetId]` holds the saved settings of the other
 * styles. Switching stores the current settings under its id and loads the target's own saved
 * settings, or that style's defaults if it was never used. Edits only ever touch `project.style`,
 * so they can never leak into another style.
 */
import { cdImageIdsIn } from './cdImage';
import { op3MediaIdsIn } from './ourplaylist3Style';
import type { AspectRatio, LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { isLegacyOurplaylist, migrateOurplaylist, type OurplaylistSettings } from './ourplaylistStyle';
import { ANIMATION_STYLES, DEFAULT_STYLE_CONFIG } from '../data/presets';

export type StyleSettingsMap = Partial<Record<LyricAnimationStyle, LyricStyleConfig>>;

/** Old preset default handle that earlier builds wrote into projects without the user typing it. */
const LEGACY_PRESET_WATERMARK = '@ilhmzhm';

/**
 * Styles that were removed from the app. A saved project (or a style saved inside one) on one of
 * these opens on the default style with that style's own clean defaults; only what the user added
 * themselves (their photos, a handle they typed) is kept. Their nested settings are dropped.
 */
export const REMOVED_STYLE_IDS: readonly string[] = ['rainlyrics-v1', 'dhanlyrics-v1', 'vibeylyrics-v1'];
const REMOVED_STYLE_KEYS = ['rain', 'dhan', 'vibey'] as const;

/**
 * Styles folded into a newer style of the same family (2026-12-24: ilham v4 -> ilham v5). A project
 * saved on one opens on its successor with the successor's look (the user's own saved settings for
 * it when the project has them), keeping what the user added themselves: their photos, a handle they
 * typed, the frame ratio and the censor switch. The retired style's nested settings are dropped.
 */
export const RETIRED_STYLE_SUCCESSORS: Readonly<Record<string, LyricAnimationStyle>> = { 'ilham-v4': 'ilham-v5' };
const RETIRED_STYLE_KEYS = ['ilhamV4'] as const;

/** The style a retired style id now opens as (null when `id` is not retired). */
export function successorStyleId(id: unknown): LyricAnimationStyle | null {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_STYLE_SUCCESSORS, id) ? RETIRED_STYLE_SUCCESSORS[id] : null;
}

/** A known style id, a retired one mapped to its successor, else null. */
export function resolveStyleId(id: unknown): LyricAnimationStyle | null {
  return knownStyleId(id) ? id : successorStyleId(id);
}

const ASPECTS: readonly AspectRatio[] = ['16:9', '4:3', '9:16', '1:1'];

/** The user's own content from a retired style's saved map, laid over `base` (the successor's look). */
function carryUserContent(base: LyricStyleConfig, old: Record<string, unknown>): LyricStyleConfig {
  const out = { ...base } as LyricStyleConfig;
  const photos = Array.isArray(old.backgroundPhotoIds) ? (old.backgroundPhotoIds as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (photos.length) out.backgroundPhotoIds = [...new Set([...(out.backgroundPhotoIds ?? []), ...photos])];
  if (typeof old.watermarkText === 'string' && old.watermarkText && old.watermarkText !== LEGACY_PRESET_WATERMARK && !out.watermarkText) out.watermarkText = old.watermarkText;
  if (typeof old.aspectRatio === 'string' && (ASPECTS as readonly string[]).includes(old.aspectRatio)) out.aspectRatio = old.aspectRatio as AspectRatio;
  if (typeof old.blurProfanity === 'boolean') out.blurProfanity = old.blurProfanity;
  return out;
}

export function isRemovedStyleId(id: unknown): boolean {
  return typeof id === 'string' && REMOVED_STYLE_IDS.includes(id);
}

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
  if (style.deepGlow) copy.deepGlow = { ...style.deepGlow };
  if (style.fractalWarpV2) copy.fractalWarpV2 = { ...style.fractalWarpV2 };
  if (style.raindrops) copy.raindrops = { ...style.raindrops };
  if (style.galaxy) copy.galaxy = { ...style.galaxy };
  if (style.motionBlur) copy.motionBlur = { ...style.motionBlur };
  if (style.beatInvert) copy.beatInvert = { ...style.beatInvert };
  if (style.tiktokWm) copy.tiktokWm = { ...style.tiktokWm };
  if (style.riri) copy.riri = { ...style.riri };
  if (style.finisher) copy.finisher = { ...style.finisher };
  if (style.kenn) copy.kenn = { ...style.kenn };
  if (style.natlus) copy.natlus = { ...style.natlus };
  if (style.evx) copy.evx = { ...style.evx };
  if (style.evx2) copy.evx2 = { ...style.evx2 };

  if (style.primo) copy.primo = { ...style.primo };
  if (style.ourplaylist2) copy.ourplaylist2 = { ...style.ourplaylist2 };
  if (style.ourplaylist4) copy.ourplaylist4 = { ...style.ourplaylist4 };
  if (style.thunder2) {
    const t2 = style.thunder2;
    copy.thunder2 = { ...t2, ...(Array.isArray(t2.clips) ? { clips: t2.clips.map((c) => ({ ...c })) } : {}) };
  }
  if (style.riri3) copy.riri3 = { ...style.riri3 };
  if (style.vibeyV1) copy.vibeyV1 = { ...style.vibeyV1 };
  if (style.rincvzV1) copy.rincvzV1 = { ...style.rincvzV1 };
  if (style.ezretV1) copy.ezretV1 = { ...style.ezretV1 };
  if (style.sirErokV1) copy.sirErokV1 = { ...style.sirErokV1 };
  if (style.sirErokV2) copy.sirErokV2 = { ...style.sirErokV2 };
  if (style.rainLyricsV1) copy.rainLyricsV1 = { ...style.rainLyricsV1 };
  if (style.ilhamV3) copy.ilhamV3 = { ...style.ilhamV3 };
  if (style.ilhamV5) copy.ilhamV5 = { ...style.ilhamV5 };
  if (style.ourplaylist3) copy.ourplaylist3 = { ...style.ourplaylist3 };
  if (style.typographyEditV1) copy.typographyEditV1 = { ...style.typographyEditV1 };
  if (style.typographyEditV2) copy.typographyEditV2 = { ...style.typographyEditV2 };
  if (style.typographyEditV3) copy.typographyEditV3 = { ...style.typographyEditV3 };
  if (style.typographyEditV4) copy.typographyEditV4 = { ...style.typographyEditV4 };
  if (style.typographyEditV5) copy.typographyEditV5 = { ...style.typographyEditV5 };
  if (style.thunder1) copy.thunder1 = { ...style.thunder1 };
  if (style.ourplaylist) {
    const o = style.ourplaylist;
    copy.ourplaylist = {
      ...o,
      ...(Array.isArray(o.clips) ? { clips: o.clips.map((c) => ({ ...c })) } : {}),
      ...(Array.isArray(o.cutPoints) ? { cutPoints: [...o.cutPoints] } : {}),
    };
  }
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

type WithAspect = { aspectRatio?: AspectRatio };

/**
 * Switch the active style: keep the current one's settings, load the target's own. The aspect
 * ratio travels with the style: the outgoing style remembers the project's current ratio, and the
 * target style's own ratio (saved, or its default such as 4:3 for ilham v1) is applied when it has one.
 */
export function switchProjectStyle<P extends Pick<LyricProject, 'style' | 'styleSettings'> & WithAspect>(
  project: P,
  id: LyricAnimationStyle
): P {
  const cur = activeId(project.style);
  if (cur === id) return project;
  const nextSettings: StyleSettingsMap = { ...(project.styleSettings ?? {}) };
  const outgoing = cloneStyle(project.style);
  if (project.aspectRatio) outgoing.aspectRatio = project.aspectRatio;
  nextSettings[cur] = outgoing;
  const nextStyle = settingsForStyle({ style: project.style, styleSettings: nextSettings }, id);
  // "Translate lyrics" is about the song, not the look: it follows the project to the new style
  if (project.style?.lyricsTranslate) nextStyle.lyricsTranslate = { ...project.style.lyricsTranslate };
  const next = { ...project, style: nextStyle, styleSettings: nextSettings };
  if (project.aspectRatio && nextStyle.aspectRatio) next.aspectRatio = nextStyle.aspectRatio;
  return next;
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
export function resetActiveStyle<P extends Pick<LyricProject, 'style' | 'styleSettings'> & WithAspect>(project: P): P {
  const cur = activeId(project.style);
  const nextSettings: StyleSettingsMap = { ...(project.styleSettings ?? {}) };
  delete nextSettings[cur];
  const style = presetDefaults(cur);
  const next = { ...project, style, styleSettings: nextSettings };
  if (project.aspectRatio && style.aspectRatio) next.aspectRatio = style.aspectRatio;
  return next;
}

/** Every photo id referenced by any style of the project (to know when a photo is unused). */
export function referencedPhotoIds(project: Pick<LyricProject, 'style' | 'styleSettings'>): Set<string> {
  const ids = new Set<string>();
  const collect = (s: Partial<LyricStyleConfig> | null | undefined) => {
    if (!s) return;
    for (const id of s.backgroundPhotoIds ?? []) ids.add(id);
    // the CD styles' own CD image (nested in their settings)
    for (const id of cdImageIdsIn(s)) ids.add(id);
    // ourplaylist v3's uploaded cover photo / video
    for (const id of op3MediaIdsIn(s)) ids.add(id);
    // background clips (ourplaylist v1, thunderclouds v1 / v2)
    for (const field of ['ourplaylist', 'thunder1', 'thunder2'] as const) {
      const nested = (s as Record<string, unknown>)[field] as { clips?: Array<{ id?: unknown }> } | undefined;
      for (const clip of nested?.clips ?? []) if (typeof clip?.id === 'string' && clip.id) ids.add(clip.id);
    }
  };
  collect(project.style);
  for (const s of Object.values(project.styleSettings ?? {})) collect(s);
  // a video wearing the current style keeps its own style (with its photos) to restore later
  collect((project as { styleBeforeCurrent?: { style?: LyricStyleConfig } }).styleBeforeCurrent?.style);
  return ids;
}

function normalizeStyleObject(raw: unknown, legacy: boolean, successorBase?: Record<string, unknown> | null): LyricStyleConfig {
  const obj = { ...((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>) };
  for (const k of REMOVED_STYLE_KEYS) delete obj[k];
  for (const k of RETIRED_STYLE_KEYS) delete obj[k];
  const successor = successorStyleId(obj.animationStyle);
  if (successor) {
    // a retired style: open on its successor's own look (saved settings for it win, see normalizeProjectStyles)
    const base = successorBase ? normalizeStyleObject({ ...successorBase, animationStyle: successor }, false) : presetDefaults(successor);
    const out = carryUserContent(base, obj);
    if (!Array.isArray(out.backgroundPhotoIds)) out.backgroundPhotoIds = [];
    return out;
  }
  if (isRemovedStyleId(obj.animationStyle)) {
    // A removed style: its top-level look (fonts, colours, frame) belonged to that style, so the
    // project gets the default style as a new project would, keeping only the user's own content.
    const fallback = presetDefaults(DEFAULT_STYLE_CONFIG.animationStyle as LyricAnimationStyle);
    if (Array.isArray(obj.backgroundPhotoIds)) fallback.backgroundPhotoIds = (obj.backgroundPhotoIds as unknown[]).filter((x): x is string => typeof x === 'string');
    if (typeof obj.watermarkText === 'string' && obj.watermarkText && obj.watermarkText !== LEGACY_PRESET_WATERMARK) fallback.watermarkText = obj.watermarkText;
    if (!Array.isArray(fallback.backgroundPhotoIds)) fallback.backgroundPhotoIds = [];
    return fallback;
  }
  const id = knownStyleId(obj.animationStyle) ? obj.animationStyle : (DEFAULT_STYLE_CONFIG.animationStyle as LyricAnimationStyle);
  const merged = { ...presetDefaults(id), ...obj, animationStyle: id } as LyricStyleConfig & { styleSettings?: unknown };
  delete merged.styleSettings;
  if (legacy && merged.watermarkText === LEGACY_PRESET_WATERMARK) merged.watermarkText = '';
  // ilham v1 settings saved before round 3 still carry the old condensed defaults the user never
  // picked (Arial Narrow 66 / 1.25): move them to the measured reference look (regular Arial).
  if (id === 'ilham-v1' && !('textWidthPct' in obj)) {
    if (merged.fontFamily === 'Arial Narrow' && !merged.customFontFamily) merged.fontFamily = 'Arial';
    if (merged.normalTextSize === 66) merged.normalTextSize = 70;
    if (merged.fontSize === 66) merged.fontSize = 70;
    if (merged.lineSpacing === 1.25) merged.lineSpacing = 1.16;
    if (merged.backdropDim === 18) merged.backdropDim = 0;
  }
  // ourplaylist v1 saved before v2 (2026-12-20): the default font was regular Arial squeezed to 59 %;
  // the reference is Arial Narrow. Move the untouched old defaults (font + nested settings) to v2.
  if (id === 'ourplaylist-v1' && isLegacyOurplaylist(obj.ourplaylist)) {
    if (merged.fontFamily === 'Arial' && !merged.customFontFamily) merged.fontFamily = 'Arial Narrow';
    merged.ourplaylist = migrateOurplaylist(obj.ourplaylist as Partial<OurplaylistSettings>, merged.textCase);
  }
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
  // active style retired (ilham v4): the project's own saved settings for its successor, if any, are the base
  const successor = successorStyleId(rawStyle.animationStyle);
  const savedSuccessor = successor && source && source[successor] && typeof source[successor] === 'object' ? (source[successor] as Record<string, unknown>) : null;
  const style = normalizeStyleObject(rawStyle, legacy, savedSuccessor);
  const styleSettings: StyleSettingsMap = {};
  if (source) {
    for (const [k, v] of Object.entries(source)) {
      if (!v || typeof v !== 'object') continue;
      // a retired style saved as an inactive style: kept as its successor's settings unless those exist
      const id = knownStyleId(k) ? k : successorStyleId(k);
      if (!id || id === style.animationStyle) continue;
      if (id !== k && (styleSettings[id] || source[id])) continue;
      styleSettings[id] = normalizeStyleObject({ ...(v as object), animationStyle: k }, false);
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
