/**
 * Gathers what a queued export needs, at the moment it is queued, and rebuilds the renderer's
 * inputs when the job runs. Mirrors exactly what the one-off export used (see ExportView history):
 * the song file, the preview's background video, the moving background picked in a style panel,
 * and the style's background photos / CD art (prepared the same way the editor prepares them).
 */
import type { AspectRatio, LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../../types/studio';
import { ANIMATION_STYLES } from '../../data/presets';
import { loadAsset } from '../assetStore';
import { discPhotoIds, isCdImageStyle } from '../cdImage';
import { isIlhamFxStyle, ilhamFxSettings } from '../ilhamFx';
import { styleUsesVideoBackdrop } from '../ilhamStyle';
import { ensureGifFrames } from '../movingBackdrop';
import { disposePhoto, PHOTO_MAX_EDGE, preparePhoto, type PreparedPhoto } from '../photoBackdrop';
import { riri3Settings } from '../riri3Style';
import { op3PhotoIds, ourplaylist3Settings } from '../ourplaylist3Style';
import { switchProjectStyle } from '../styleSettings';
import { loadLocalMediaBlob, saveLocalMediaBlob } from '../audioStore';
import { audioKey } from '../audioKey';
import { decideAudioBlob } from '../audioIdentity';
import { sessionProjectMedia } from '../sessionMedia';
import { blobFingerprint } from './queueStore';
import { fetchPublicMediaBlob } from '../../firebase';
import type { ExportJob } from './queueModel';
import type { EnqueueItem } from './queueManager';

export function styleLabelOf(id: LyricAnimationStyle | string | undefined): string {
  return ANIMATION_STYLES.find((s) => s.id === id)?.label ?? (id ? String(id) : 'Style');
}

/** Styles drawn with their first photo on a disc (prepared ungraded at 1200 px, like the editor). */
function isDiscStyle(style: Pick<LyricStyleConfig, 'animationStyle'>): boolean {
  return isCdImageStyle(style.animationStyle);
}

export function photoPlanFor(style: LyricStyleConfig): { disc: boolean; ids: string[] } {
  const disc = isDiscStyle(style);
  // ourplaylist v3: its uploaded cover photo first (else the background photos)
  if (style.animationStyle === 'ourplaylist-v3') return { disc: false, ids: op3PhotoIds(style) };
  return { disc, ids: disc ? discPhotoIds(style) : style.backgroundPhotoIds ?? [] };
}

/** Moving background video / GIF picked in the ilham / riri v3 panels (wins over the source video). */
export function movingBgOf(style: LyricStyleConfig): { id: string; kind: 'video' | 'gif' } | null {
  const fx = isIlhamFxStyle(style.animationStyle) ? ilhamFxSettings(style) : null;
  if (fx?.bgMediaId && (fx.bgMediaKind === 'video' || fx.bgMediaKind === 'gif')) return { id: fx.bgMediaId, kind: fx.bgMediaKind };
  const r3 = style.animationStyle === 'riri-v3' ? riri3Settings(style) : null;
  if (r3?.bgMediaId && (r3.bgMediaKind === 'video' || r3.bgMediaKind === 'gif')) return { id: r3.bgMediaId, kind: r3.bgMediaKind };
  // ourplaylist v3: the uploaded cover video (loops inside the square cover)
  const op3 = style.animationStyle === 'ourplaylist-v3' ? ourplaylist3Settings(style) : null;
  if (op3?.coverVideoId) return { id: op3.coverVideoId, kind: 'video' };
  return null;
}

/** The project as a variant: another of its saved styles and / or another aspect ratio. */
export function variantSnapshot(project: LyricProject, opts: { style?: LyricAnimationStyle | null; aspectRatio: AspectRatio }): LyricProject {
  const base = opts.style && opts.style !== project.style.animationStyle ? switchProjectStyle(project, opts.style) : project;
  return { ...base, aspectRatio: opts.aspectRatio };
}

async function blobFromUrl(url: string | null | undefined): Promise<Blob | null> {
  if (!url) return null;
  try {
    const resp = await fetch(url);
    return resp.ok ? await resp.blob() : null;
  } catch {
    return null;
  }
}

/**
 * The song exactly as the one-off export found it: the player's file, else the local copy, else the
 * cloud. Whatever the source, the bytes must be the project's own song (its audio key): a stale
 * player file, local record or cloud media id holding another song is never exported.
 */
export async function resolveSongBlob(project: LyricProject, audioEl: HTMLAudioElement | null): Promise<{ blob: Blob | null; url: string | null }> {
  const url = audioEl?.getAttribute('src') || audioEl?.src || null;
  let blob = await blobFromUrl(url);
  if (blob) {
    const key = await audioKey(blob).catch(() => '');
    const decision = decideAudioBlob({ projectKey: project.audioKey, blobKey: key, source: 'project' });
    if (!decision.accept) blob = null;
  }
  if (!blob) {
    const cached = await loadLocalMediaBlob(project.id, project.mediaId).catch(() => null);
    if (cached?.blob) {
      const key = await audioKey(cached.blob).catch(() => '');
      const decision = decideAudioBlob({
        projectKey: project.audioKey,
        blobKey: key,
        source: cached.fromMediaAlias ? 'alias' : 'project',
      });
      if (decision.accept) blob = cached.blob;
    }
  }
  if (!blob && project.mediaId) {
    const fetched = await fetchPublicMediaBlob(project.mediaId).catch(() => null);
    if (fetched?.blob) {
      const key = await audioKey(fetched.blob).catch(() => '');
      const decision = decideAudioBlob({ projectKey: project.audioKey, blobKey: key, source: 'server' });
      if (decision.accept) {
        blob = fetched.blob;
        void saveLocalMediaBlob(project.id, fetched.blob, fetched.mimeType, project.mediaId);
      }
    }
  }
  return { blob, url };
}

export interface CapturedMedia {
  song: Blob | null;
  /** The preview's background video (the song file itself for an imported video). */
  previewVideo: Blob | null;
}

/** Reads the song + preview video once; every variant of this add shares them. */
export async function captureMedia(
  project: LyricProject,
  audioEl: HTMLAudioElement | null,
  backdropVideoEl: HTMLVideoElement | null,
  needVideo: boolean
): Promise<CapturedMedia> {
  const { blob: song, url: songUrl } = await resolveSongBlob(project, audioEl);
  let previewVideo: Blob | null = null;
  if (needVideo) {
    const videoUrl = backdropVideoEl?.getAttribute('src') || null;
    previewVideo = videoUrl && videoUrl === songUrl ? song : await blobFromUrl(videoUrl);
  }
  return { song, previewVideo };
}

/**
 * The files one variant needs, copied now so later edits or deleted photos can't break the job.
 * `assetCache` shares reads between the variants of one add.
 */
export async function blobsForSnapshot(
  snapshot: LyricProject,
  media: CapturedMedia,
  assetCache: Map<string, Promise<Blob | null>>
): Promise<EnqueueItem['blobs']> {
  const asset = (id: string) => {
    let p = assetCache.get(id);
    if (!p) {
      p = loadAsset(id).then((a) => a?.blob ?? null).catch(() => null);
      assetCache.set(id, p);
    }
    return p;
  };
  const photos: Record<string, Blob> = {};
  for (const id of photoPlanFor(snapshot.style).ids) {
    const b = await asset(id);
    if (b) photos[id] = b;
  }
  const bgMedia: Record<string, Blob> = {};
  const moving = movingBgOf(snapshot.style);
  if (moving?.kind === 'video') {
    const b = await asset(moving.id);
    if (b) bgMedia[moving.id] = b;
  }
  return {
    media: media.song,
    backdropVideo: styleUsesVideoBackdrop(snapshot.style) && !moving ? media.previewVideo : null,
    photos,
    bgMedia,
  };
}

// ---------------------------------------------------------------------------------------------
// At render time
// ---------------------------------------------------------------------------------------------

export interface JobRenderInputs {
  mediaBlob: Blob | null;
  backdropVideoBlob: Blob | null;
  photos: PreparedPhoto[];
  dispose(): void;
}

export const SONG_MISSING_ERROR =
  "This export's song file could not be found on this device any more. Open the song's project once (so its song loads) and tap Retry.";

/**
 * Finds a queued job's song again when the queue's own copy is gone (storage refused or lost it, a
 * reload in a frame without storage): the song kept for this visit, the project's local copy, then
 * its cloud copy. The one with the same content wins; otherwise the project's current song is used,
 * which is exactly what "remove it and add it to the queue again" would have queued.
 */
export async function recoverSongBlob(
  snapshot: Pick<LyricProject, 'id' | 'mediaId'>,
  key: string,
  sources: {
    session?: (projectId: string, mediaId?: string) => Blob | null;
    local?: (projectId: string, mediaId?: string) => Promise<Blob | null>;
    cloud?: (mediaId: string) => Promise<Blob | null>;
    fingerprint?: (blob: Blob) => Promise<string>;
  } = {}
): Promise<Blob | null> {
  // this visit's copy under the project only: `local` below reads the shared media id cache after the
  // project's own stored copy (a shared copy may be another project's song)
  const session = sources.session ?? ((projectId: string) => sessionProjectMedia(projectId));
  const local = sources.local ?? (async (id: string, mediaId?: string) => (await loadLocalMediaBlob(id, mediaId).catch(() => null))?.blob ?? null);
  const cloud = sources.cloud ?? (async (mediaId: string) => (await fetchPublicMediaBlob(mediaId).catch(() => null))?.blob ?? null);
  const fingerprint = sources.fingerprint ?? ((b: Blob) => blobFingerprint(b));
  const mediaId = snapshot.mediaId || undefined;
  const found: Blob[] = [];
  const consider = async (b: Blob | null | undefined): Promise<Blob | null> => {
    if (!b || b.size === 0) return null;
    found.push(b);
    return (await fingerprint(b).catch(() => '')) === key ? b : null;
  };
  const exact =
    (await consider(session(snapshot.id, mediaId))) ??
    (await consider(await local(snapshot.id, mediaId))) ??
    (mediaId ? await consider(await cloud(mediaId)) : null);
  return exact ?? found[0] ?? null;
}

/** Rebuilds the renderer inputs from the queue's own copies (falls back to the asset store). */
export async function loadJobInputs(
  job: ExportJob,
  getBlob: (key: string) => Promise<Blob | null>,
  signal: AbortSignal,
  recoverSong?: (job: ExportJob) => Promise<Blob | null>
): Promise<JobRenderInputs> {
  const style = job.snapshot.style;
  let mediaBlob = job.inputs.mediaKey ? await getBlob(job.inputs.mediaKey) : null;
  if (job.inputs.mediaKey && !mediaBlob && recoverSong) mediaBlob = await recoverSong(job).catch(() => null);
  if (job.inputs.mediaKey && !mediaBlob) throw new Error(SONG_MISSING_ERROR);

  let backdropVideoBlob: Blob | null = null;
  const moving = movingBgOf(style);
  if (moving?.kind === 'video') {
    const key = job.inputs.bgMediaKeys[moving.id];
    backdropVideoBlob = (key ? await getBlob(key) : null) ?? (await loadAsset(moving.id))?.blob ?? null;
  } else if (moving?.kind === 'gif') {
    await ensureGifFrames(moving.id);
  }
  if (!backdropVideoBlob && !moving && job.inputs.backdropVideoKey) backdropVideoBlob = await getBlob(job.inputs.backdropVideoKey);

  const photos: PreparedPhoto[] = [];
  const dispose = () => {
    for (const p of photos.splice(0)) disposePhoto(p);
  };
  try {
    const { disc, ids } = photoPlanFor(style);
    for (const id of ids) {
      if (signal.aborted) break;
      const key = job.inputs.photoKeys[id];
      const blob = (key ? await getBlob(key) : null) ?? (await loadAsset(id))?.blob ?? null;
      if (!blob) continue;
      try {
        photos.push(disc ? await preparePhoto(id, blob, 1200, false) : await preparePhoto(id, blob, ids.length > 6 ? 1600 : PHOTO_MAX_EDGE));
      } catch (err) {
        console.warn('[export queue] a background photo could not be decoded', err);
      }
    }
  } catch (err) {
    dispose();
    throw err;
  }
  return { mediaBlob, backdropVideoBlob, photos, dispose };
}
