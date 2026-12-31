/**
 * "Set as current style": one style the user pins as their current look so that every video (song)
 * opens in it when they switch between videos — instead of each video keeping its own old style.
 *
 * The pinned snapshot lives in `UserPreferences.defaultStyle` with `currentStylePinned: true`, so it
 * is saved on this device and in the cloud like the rest of the preferences, and edits to the
 * active video's style keep it in sync (see App's `queueDefaultStyleSync`).
 *
 * The snapshot is the LOOK only: everything that belongs to one song (its photos, CD image, cover
 * photo / video, background clips, big data URL, lyric translation) is stripped, so a pinned style
 * can never point at another song's media.
 *
 * A video that is given the current style first keeps its own style in `styleBeforeCurrent` (and
 * `usingCurrentStyle` marks it), so turning the current style off restores every video's own style.
 */
import type { AspectRatio, LyricProject, LyricStyleConfig } from '../types/studio';
import { cdImageIdsIn } from './cdImage';
import { op3MediaIdsIn } from './ourplaylist3Style';
import { cloneStyle, knownStyleId, presetDefaults, resolveStyleId } from './styleSettings';

/** What a video looked like before the current style was applied to it. */
export interface StyleBeforeCurrent {
  style: LyricStyleConfig;
  aspectRatio?: AspectRatio;
}

/** Nested fields that hold an asset id belonging to one song (set to '' in a shared snapshot). */
const PER_SONG_MEDIA_KEYS = new Set(['cdImageId', 'coverImageId', 'coverVideoId', 'bgMediaId', 'bgMediaKind', 'bgMediaName']);

function stripPerSongMedia(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPerSongMedia);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // one song's photos / uploaded background clips
    if (k === 'backgroundPhotoIds' || k === 'clips') {
      out[k] = [];
      continue;
    }
    // one song's custom backdrop image / its lyric translation
    if (k === 'customBackdropDataUrl' || k === 'lyricsTranslate') continue;
    if (PER_SONG_MEDIA_KEYS.has(k)) {
      out[k] = typeof v === 'string' ? '' : v;
      continue;
    }
    out[k] = stripPerSongMedia(v);
  }
  return out;
}

/** A copy of `style` that can be shared by every video: the look, never one song's media. */
export function currentStyleSnapshot(style: LyricStyleConfig): LyricStyleConfig {
  return stripPerSongMedia(cloneStyle(style)) as LyricStyleConfig;
}

/** The pinned current style, completed with its own style's defaults and safe to apply anywhere. */
export function pinnedCurrentStyle(current: LyricStyleConfig | null | undefined): LyricStyleConfig {
  const rawId = current?.animationStyle;
  const id = resolveStyleId(rawId) ?? 'kinetic-flip';
  const merged = { ...presetDefaults(id), ...(knownStyleId(rawId) ? current : {}), animationStyle: id } as LyricStyleConfig;
  return currentStyleSnapshot(merged);
}

function sameStyle(a: LyricStyleConfig, b: LyricStyleConfig): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

const PER_SONG_KEYS = new Set<string>([
  'backgroundPhotoIds',
  'clips',
  'customBackdropDataUrl',
  'lyricsTranslate',
  ...PER_SONG_MEDIA_KEYS,
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Copies every per-song field (photos, CD/cover image, background clips, big backdrop data URL,
 * lyric translation) that `source` holds onto a copy of `target`, at the same path. Used when a
 * video that already uses the current style is refreshed: the look comes from the shared snapshot,
 * but the photos and CD art the user added to THIS video while on the current style stay its own.
 */
function graftPerSongFields(target: unknown, source: unknown): unknown {
  if (!isPlainObject(target) || !isPlainObject(source)) return target;
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (PER_SONG_KEYS.has(k)) {
      out[k] = cloneValue(v);
    } else if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = graftPerSongFields(out[k], v);
    }
  }
  return out;
}

function cloneValue<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

/** The video where "Set as current style" was pressed: it already wears it, so it keeps it. */
export function markUsingCurrentStyle<P extends { usingCurrentStyle?: boolean }>(project: P): P {
  return project.usingCurrentStyle ? project : { ...project, usingCurrentStyle: true };
}

type PinCarrier = Pick<LyricProject, 'style' | 'styleSettings' | 'aspectRatio'> & {
  usingCurrentStyle?: boolean;
  styleBeforeCurrent?: StyleBeforeCurrent;
};

/**
 * Gives `project` the pinned current style. The first time, the video's own style is kept in
 * `styleBeforeCurrent` (and in its per-style map when the style id differs) so it can be restored.
 * A video already on the current style only refreshes to the latest snapshot (its backup is kept).
 */
export function applyCurrentStyle<P extends PinCarrier>(project: P, current: LyricStyleConfig | null | undefined): P {
  const snap = pinnedCurrentStyle(current);
  const nextAspect = snap.aspectRatio || project.aspectRatio;
  if (project.usingCurrentStyle) {
    // The look this video shows today, without its own photos / art / clips / translation.
    const look = currentStyleSnapshot(project.style);
    if (sameStyle(look, snap)) {
      // Already on the latest current style: keep the project exactly as it is (no rewrite, no save).
      return project.aspectRatio === nextAspect ? project : { ...project, aspectRatio: nextAspect };
    }
    // Current style was edited since: take the new look, but keep this video's own per-song media.
    const nextStyle = graftPerSongFields(snap, project.style) as LyricStyleConfig;
    return { ...project, style: nextStyle, aspectRatio: nextAspect };
  }
  const backup: StyleBeforeCurrent = {
    style: cloneStyle(project.style),
    ...(project.aspectRatio ? { aspectRatio: project.aspectRatio } : {}),
  };
  const oldId = knownStyleId(project.style?.animationStyle) ? project.style.animationStyle : null;
  const nextSettings = { ...(project.styleSettings ?? {}) };
  // keep the outgoing style's own settings in the per-style map, like a normal style switch
  if (oldId && oldId !== snap.animationStyle) nextSettings[oldId] = cloneStyle(project.style);
  return {
    ...project,
    style: snap,
    styleSettings: nextSettings,
    aspectRatio: nextAspect,
    styleBeforeCurrent: backup,
    usingCurrentStyle: true,
  };
}

/**
 * "Stop using current style": the video gets its own style back (the one it had before the current
 * style was applied). The video where the current style was set has no backup and keeps its look.
 */
export function releaseCurrentStyle<P extends PinCarrier>(project: P): P {
  if (!project.usingCurrentStyle && !project.styleBeforeCurrent) return project;
  const next = { ...project } as P & { usingCurrentStyle?: boolean; styleBeforeCurrent?: StyleBeforeCurrent };
  delete next.usingCurrentStyle;
  const backup = next.styleBeforeCurrent;
  delete next.styleBeforeCurrent;
  if (!backup) return next;
  next.style = backup.style;
  if (backup.aspectRatio) next.aspectRatio = backup.aspectRatio;
  return next;
}

/** Every per-song media id a style holds: photos, CD images, ourplaylist v3 cover, background clips. */
export function perSongMediaIdsIn(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  const out = new Set<string>();
  if (!style) return [];
  for (const id of style.backgroundPhotoIds ?? []) if (typeof id === 'string' && id) out.add(id);
  for (const id of cdImageIdsIn(style)) out.add(id);
  for (const id of op3MediaIdsIn(style)) out.add(id);
  for (const field of ['ourplaylist', 'thunder1', 'thunder2'] as const) {
    const nested = (style as Record<string, unknown>)[field] as { clips?: Array<{ id?: unknown }> } | undefined;
    for (const clip of nested?.clips ?? []) if (typeof clip?.id === 'string' && clip.id) out.add(clip.id);
  }
  return Array.from(out);
}
