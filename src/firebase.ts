/**
 * Google Sign-In (Firebase Auth ONLY) + Postgres-backed cloud sync client.
 *
 * Firestore is intentionally NOT used anywhere in this app:
 *   - Google Sign-In stays on Firebase Auth (`signInWithPopup` + ID token for Bearer auth).
 *   - Presets, community presets, and preferences live in Postgres via `/api/presets`,
 *     `/api/community-presets`, and `/api/preferences`.
 *   - Projects and public songs live in Postgres via `/api/projects` and `/api/public-songs`.
 *   - Uploaded audio/video media uses `/api/public-media` + the browser's IndexedDB cache.
 */
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  CommunityPreset,
  LyricProject,
  PublicSong,
  SavedStylePreset,
  UserPreferences,
} from './types/studio';
import { sanitizeCommunityPresetForCloud } from './utils/communityPresets';
import {
  computeEffectiveDurationSec,
  sanitizeLoadedLyricLines,
  sanitizeProjectForCloud,
  sanitizePublicSongForCloud,
} from './utils/lyrics';
import { ensurePlayableBlob } from './utils/audioMime';
import { audioKey } from './utils/audioKey';
import { createPresetApi } from './stardb/presetApi';
import { guardedFetch, interactiveRequest, rateGuard } from './utils/rateGuard';
import {
  MEDIA_CONTENT_KEY_HEADER,
  compareMediaContentKey,
  normalizeMediaContentKey,
  uploadPublicMediaWithContentCheck,
  type CloudMediaMatch,
  type PublicMediaProbe,
} from './utils/publicMediaUpload';

/**
 * On the custom domain (ourstarplaylist.us, which mirrors the AI Studio app through a Cloudflare
 * Worker that also proxies /__/auth/* to Firebase), sign-in must run on the same domain: browsers
 * that partition storage (Safari, newer Chrome) otherwise lose the sign-in state on the
 * firebaseapp.com page ("Unable to process request due to missing initial state").
 */
export function authDomainFor(hostname: string, fallback: string): string {
  const h = (hostname || '').toLowerCase();
  if (h === 'ourstarplaylist.us' || h.endsWith('.ourstarplaylist.us')) return h;
  return fallback;
}

const app = initializeApp({
  ...firebaseConfig,
  authDomain: authDomainFor(typeof window !== 'undefined' ? window.location.hostname : '', firebaseConfig.authDomain),
});
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function getFirebaseIdToken(): Promise<string> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Sign in with Google first.');
  }
  return current.getIdToken();
}

export async function upsertUserProfile(_user: User): Promise<void> {
  // User profile is read directly from Google Sign-In (Firebase Auth); no Firestore profile doc needed.
}

function toMillis(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function normalizeWaveformPeaks(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const clean = raw.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0);
  return clean.length > 0 ? clean : undefined;
}

function normalizeLoadedProject(id: string, data: Record<string, unknown>): LyricProject {
  const rawDur = Number(data.durationSec);
  const lyrics = sanitizeLoadedLyricLines(
    data.lyrics,
    Number.isFinite(rawDur) && rawDur > 0 ? rawDur : undefined
  );
  const durationSec = computeEffectiveDurationSec(rawDur, lyrics);
  const waveformPeaks = normalizeWaveformPeaks(data.waveformPeaks);
  return {
    ...data,
    id,
    title: typeof data.title === 'string' && data.title.trim() ? data.title : 'Untitled Track',
    artist: typeof data.artist === 'string' ? data.artist : '',
    durationSec,
    lyrics,
    ...(waveformPeaks ? { waveformPeaks } : {}),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  } as LyricProject;
}

function normalizeLoadedPublicSong(id: string, data: Record<string, unknown>): PublicSong {
  const rawDur = Number(data.durationSec);
  const lyrics = sanitizeLoadedLyricLines(
    data.lyrics,
    Number.isFinite(rawDur) && rawDur > 0 ? rawDur : undefined
  );
  const durationSec = computeEffectiveDurationSec(rawDur, lyrics);
  const waveformPeaks = normalizeWaveformPeaks(data.waveformPeaks);
  return {
    ...data,
    id,
    visibility: 'public',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
    creatorName: typeof data.creatorName === 'string' && data.creatorName.trim() ? data.creatorName : 'Creator',
    title: typeof data.title === 'string' && data.title.trim() ? data.title : 'Untitled Song',
    artist: typeof data.artist === 'string' ? data.artist : '',
    durationSec,
    lyrics,
    ...(waveformPeaks ? { waveformPeaks } : {}),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  } as PublicSong;
}

async function apiJson<T>(
  url: string,
  init: RequestInit = {},
  requireAuth = true
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (requireAuth) {
    const token = await getFirebaseIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  } else if (auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
    } catch {
      /* optional auth */
    }
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await guardedFetch(url, { ...init, headers });
  const text = await resp.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }
  if (!resp.ok) {
    const msg = typeof json.error === 'string' ? json.error : `Request failed (HTTP ${resp.status}).`;
    if (resp.status === 503 && /not configured|not set up|DATABASE_URL/i.test(msg)) cloudStorageMissing = true;
    const err = new Error(msg) as Error & { status?: number; code?: string };
    err.status = resp.status;
    if (resp.status === 401) err.code = 'unauthenticated';
    else if (resp.status === 403) err.code = 'permission-denied';
    else if (resp.status >= 500) err.code = 'unavailable';
    throw err;
  }
  cloudStorageMissing = false;
  return json as T;
}

/**
 * True when the server answered that its project database is not set up (no DATABASE_URL).
 * Projects then live on this device only; that is a setup state, not a sync error to warn about
 * every 30 s (Dec 2026).
 */
let cloudStorageMissing = false;
export function isCloudStorageMissing(): boolean {
  return cloudStorageMissing;
}

interface PollResourceOptions {
  skipInitial?: boolean;
  focusDelayMs?: number;
}

function pollResource<T>(
  load: () => Promise<T>,
  onUpdate: (value: T) => void,
  onError?: (err: Error) => void,
  intervalMs = 180_000,
  opts: PollResourceOptions = {}
): () => void {
  let stopped = false;
  let lastRunAt = opts.skipInitial ? Date.now() : 0;
  let pauseUntil = 0;
  let focusTimer: number | undefined;
  const minFocusGapMs = Math.max(60_000, Math.min(90_000, Math.floor(intervalMs / 2)));
  const focusDelayMs = Math.max(0, opts.focusDelayMs ?? 0);
  const run = (force = false) => {
    if (stopped) return;
    const now = Date.now();
    if (now < pauseUntil || rateGuard.pausedFor() > 0) return;
    if (!force) {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (now - lastRunAt < minFocusGapMs) return;
    }
    lastRunAt = now;
    load()
      .then((val) => {
        if (!stopped) onUpdate(val);
      })
      .catch((err) => {
        const status = err && typeof err === 'object' && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
        if (status === 429) pauseUntil = Date.now() + 180_000;
        if (!stopped && onError && err instanceof Error) onError(err);
      });
  };
  if (!opts.skipInitial) run(true);
  const timer = window.setInterval(() => run(false), intervalMs);
  const onFocus = () => {
    if (focusTimer !== undefined) {
      window.clearTimeout(focusTimer);
      focusTimer = undefined;
    }
    if (document.visibilityState !== 'visible') return;
    if (focusDelayMs > 0) {
      focusTimer = window.setTimeout(() => {
        focusTimer = undefined;
        run(false);
      }, focusDelayMs);
    } else {
      run(false);
    }
  };
  document.addEventListener('visibilitychange', onFocus);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    if (focusTimer !== undefined) window.clearTimeout(focusTimer);
    document.removeEventListener('visibilitychange', onFocus);
  };
}

// ---------------------------------------------------------------------------------------------
// Projects (Postgres: /api/projects)
// ---------------------------------------------------------------------------------------------

export async function listCloudProjects(_uid: string): Promise<LyricProject[]> {
  if (!auth.currentUser) return [];
  const data = await apiJson<{ projects?: Array<Record<string, unknown>> }>('/api/projects');
  return (data.projects || []).map((p) => normalizeLoadedProject(String(p.id || ''), p));
}

export function listenCloudProjects(
  uid: string,
  onUpdate: (projects: LyricProject[]) => void,
  onError?: (err: Error) => void,
  opts?: { skipInitial?: boolean }
): () => void {
  return pollResource(() => listCloudProjects(uid), onUpdate, onError, 180_000, {
    skipInitial: opts?.skipInitial,
    focusDelayMs: 800,
  });
}

export async function saveCloudProject(uid: string, project: LyricProject): Promise<void> {
  const payload = sanitizeProjectForCloud(project, uid);
  await apiJson(`/api/projects/${encodeURIComponent(payload.id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteCloudProject(_uid: string, projectId: string): Promise<void> {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId) return;
  await apiJson(`/api/projects/${encodeURIComponent(safeId)}`, {
    method: 'DELETE',
  });
}

// ---------------------------------------------------------------------------------------------
// Uploaded Media (/api/public-media + browser IndexedDB cache; zero Firestore)
// ---------------------------------------------------------------------------------------------

export async function checkCloudMediaReady(mediaId: string): Promise<boolean> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId || !auth.currentUser) return false;
  try {
    const token = await getFirebaseIdToken();
    const resp = await guardedFetch(`/api/public-media/${encodeURIComponent(safeId)}`, {
      method: 'HEAD',
      headers: { Authorization: `Bearer ${token}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function checkPublicMediaExists(mediaId: string): Promise<boolean> {
  return checkCloudMediaReady(mediaId);
}

/**
 * A media id names one immutable file, so its content key never changes: once a HEAD has told us
 * the key, every later check (project load, heal, save, upload) is answered from here without
 * another request. Failed / keyless probes are not remembered, so they can be retried later.
 */
const mediaProbeCache = new Map<string, PublicMediaProbe>();
/** A probe must never hold up playback or a save: after this it counts as 'unknown'. */
const MEDIA_PROBE_TIMEOUT_MS = 6000;
/** Forget what we know about a media id (tests, and after a file is replaced). */
export function forgetCloudMediaProbe(mediaId?: string): void {
  if (mediaId) mediaProbeCache.delete(mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128));
  else mediaProbeCache.clear();
}
/** HEAD /api/public-media/:id, returning the content key of the stored file (null when unknown). */
export async function probeCloudMedia(mediaId: string, opts: { interactive?: boolean } = {}): Promise<PublicMediaProbe> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId || !auth.currentUser) return { ok: false, contentKey: null };
  const cached = mediaProbeCache.get(safeId);
  if (cached) return cached;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await getFirebaseIdToken();
    const init: RequestInit = {
      method: 'HEAD',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    };
    // a check the open video's Play waits on goes ahead of background requests
    if (opts.interactive) interactiveRequest(init);
    if (typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      init.signal = controller.signal;
      timer = setTimeout(() => controller.abort(), MEDIA_PROBE_TIMEOUT_MS);
    }
    const resp = await guardedFetch(`/api/public-media/${encodeURIComponent(safeId)}`, init);
    if (!resp.ok) return { ok: false, contentKey: null, ...(resp.status === 404 ? { missing: true } : {}) };
    const probe: PublicMediaProbe = {
      ok: true,
      contentKey: normalizeMediaContentKey(resp.headers.get(MEDIA_CONTENT_KEY_HEADER)),
    };
    if (probe.contentKey) mediaProbeCache.set(safeId, probe);
    return probe;
  } catch {
    return { ok: false, contentKey: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Does the server copy stored under `mediaId` hold exactly this blob?
 * 'unknown' when it cannot be told (offline, signed out, older file without a content key).
 */
export async function compareCloudMedia(mediaId: string, blob: Blob): Promise<CloudMediaMatch> {
  if (!mediaId || !blob || blob.size === 0) return 'unknown';
  const probed = await probeCloudMedia(mediaId);
  // The server answered 404: the id names no file, so whatever the project holds is not what it points at.
  if (probed.missing) return 'mismatch';
  if (!probed.ok || !probed.contentKey) return 'unknown';
  try {
    return compareMediaContentKey(probed.contentKey, await audioKey(blob));
  } catch {
    return 'unknown';
  }
}

/**
 * For playing a copy found only under the shared media id cache: 'mismatch' only when the server
 * holds a DIFFERENT file under that id (a 404 leaves the local copy as the best there is). The HEAD
 * goes ahead of background requests because Play waits on it.
 */
export async function checkAliasCopyAgainstCloud(mediaId: string, blob: Blob): Promise<CloudMediaMatch> {
  if (!mediaId || !blob || blob.size === 0) return 'unknown';
  const probed = await probeCloudMedia(mediaId, { interactive: true });
  if (!probed.ok || !probed.contentKey) return 'unknown';
  try {
    return compareMediaContentKey(probed.contentKey, await audioKey(blob));
  } catch {
    return 'unknown';
  }
}

export async function checkCloudMediaMatches(mediaId: string, blob: Blob): Promise<boolean> {
  return (await compareCloudMedia(mediaId, blob)) === 'match';
}

export async function uploadPublicMediaFile(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  preferredMediaId?: string
): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }> {
  return uploadPublicMediaWithContentCheck(
    {
      probe: probeCloudMedia,
      upload: async ({ blob: uploadBlob, fileName: uploadName, mimeType: uploadMime }) => {
        const token = await getFirebaseIdToken();
        const form = new FormData();
        form.append('media', uploadBlob, uploadName);
        form.append('mimeType', uploadMime);

        const resp = await guardedFetch('/api/public-media', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });

        const payload = (await resp.json().catch(() => ({}))) as {
          mediaId?: string;
          mimeType?: string;
          sizeBytes?: number;
          error?: string;
        };
        if (!resp.ok || !payload.mediaId) {
          const err = new Error(payload.error || `Could not upload media (HTTP ${resp.status}).`) as Error & {
            status?: number;
            code?: string;
          };
          err.status = resp.status;
          if (resp.status >= 500) err.code = 'unavailable';
          throw err;
        }

        return {
          mediaId: payload.mediaId,
          mimeType: payload.mimeType || uploadMime,
          sizeBytes: Number(payload.sizeBytes) || uploadBlob.size,
        };
      },
    },
    blob,
    fileName,
    mimeType,
    preferredMediaId
  );
}

export async function uploadCloudMediaBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  preferredMediaId?: string
): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }> {
  return uploadPublicMediaFile(blob, fileName, mimeType, preferredMediaId);
}

export async function downloadCloudMediaBlob(
  _mediaId: string
): Promise<{ blob: Blob; mimeType: string } | null> {
  return null;
}

export async function fetchPublicMediaBlob(
  mediaId: string
): Promise<{ blob: Blob; mimeType: string; status: number }> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId) {
    throw new Error('Invalid media identifier.');
  }

  const token = await getFirebaseIdToken();
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await guardedFetch(
        `/api/public-media/${encodeURIComponent(safeId)}`,
        // the user is waiting on this song (opening a video, Play, an export): it is not queued
        // behind background API requests
        interactiveRequest({
          method: 'GET',
          // A media id's bytes never change, but an old browser cache entry could still hold a
          // different file from before media ids were content-checked.
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
        })
      );
      if (!resp.ok) {
        const errPayload = (await resp.json().catch(() => ({}))) as { error?: string };
        const err = new Error(
          errPayload.error || `Could not download public song file (HTTP ${resp.status}).`
        ) as Error & { status?: number };
        err.status = resp.status;
        if (resp.status >= 500 && attempt === 0) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
      const rawBlob = await resp.blob();
      if (!rawBlob || rawBlob.size === 0) {
        throw new Error('Downloaded audio file is empty.');
      }
      const headerMime = resp.headers.get('content-type') || rawBlob.type || 'audio/mpeg';
      const normalized = ensurePlayableBlob(rawBlob, headerMime);
      return { blob: normalized.blob, mimeType: normalized.mimeType, status: resp.status };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error('Could not download public song file.');
      if (attempt === 0 && /Failed to fetch|network/i.test(lastErr.message)) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr || new Error('Could not download public song file.');
}

// ---------------------------------------------------------------------------------------------
// Saved presets, community presets and preferences (Postgres: /api/presets, /api/community-presets, /api/preferences)
// ---------------------------------------------------------------------------------------------

export const presetApi = createPresetApi({ getToken: getFirebaseIdToken });

export async function readFirestorePresetsForMigration(_uid: string): Promise<SavedStylePreset[]> {
  return [];
}

export async function readFirestoreCommunityForMigration(_uid: string): Promise<CommunityPreset[]> {
  return [];
}

export async function loadCloudPreferences(uid: string): Promise<UserPreferences | null> {
  const fromDb = await presetApi.loadPreferences();
  return fromDb ? { ...fromDb, ownerId: uid } : null;
}

export async function saveCloudPreferences(uid: string, prefs: UserPreferences): Promise<void> {
  await presetApi.savePreferences({ ...prefs, ownerId: uid });
}

export async function saveCloudStylePreset(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & {
    ownerName?: string;
    updatedAt?: number;
  }
): Promise<SavedStylePreset> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw Object.assign(new Error('Sign in with Google first.'), { code: 'unauthenticated' });
  }
  const saved = await presetApi.savePreset({ ...preset, updatedAt: preset.updatedAt || Date.now() });
  return (
    saved ||
    ({
      ...preset,
      ownerId: uid,
      createdAt: Date.now(),
      updatedAt: preset.updatedAt || Date.now(),
      source: 'cloud',
    } as SavedStylePreset)
  );
}

export async function deleteCloudStylePreset(_uid: string, presetId: string): Promise<void> {
  await presetApi.deletePreset(presetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128));
}

export async function listCommunityPresets(): Promise<CommunityPreset[]> {
  return presetApi.listCommunity();
}

export async function publishCommunityPreset(
  uid: string,
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  extra: { ownerName?: string; description?: string }
): Promise<CommunityPreset> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw Object.assign(new Error('Sign in with Google first.'), { code: 'unauthenticated' });
  }
  return presetApi.publishCommunity(sanitizeCommunityPresetForCloud(source, uid, extra));
}

export async function republishCommunityPreset(p: CommunityPreset): Promise<CommunityPreset> {
  return presetApi.publishCommunity({
    id: p.id,
    name: p.name,
    styleId: p.styleId,
    aspectRatio: p.aspectRatio,
    style: p.style,
    ...(p.ownerName ? { ownerName: p.ownerName } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.sourcePresetId ? { sourcePresetId: p.sourcePresetId } : {}),
  });
}

export async function deleteCommunityPreset(_uid: string, communityId: string): Promise<void> {
  await presetApi.deleteCommunity(communityId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128));
}

// ---------------------------------------------------------------------------------------------
// Shared Public Songs (Postgres: /api/public-songs)
// ---------------------------------------------------------------------------------------------

export async function listPublicSongs(): Promise<PublicSong[]> {
  const data = await apiJson<{ songs?: Array<Record<string, unknown>> }>(
    '/api/public-songs',
    {},
    false
  );
  return (data.songs || [])
    .map((s) => normalizeLoadedPublicSong(String(s.id || ''), s))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function listenPublicSongs(
  onUpdate: (songs: PublicSong[]) => void,
  onError?: (err: Error) => void,
  opts?: { skipInitial?: boolean }
): () => void {
  return pollResource(() => listPublicSongs(), onUpdate, onError, 180_000, {
    skipInitial: opts?.skipInitial,
    focusDelayMs: 2400,
  });
}

export async function publishPublicSong(
  createdBy: string,
  song: Omit<PublicSong, 'createdAt' | 'updatedAt'> &
    Partial<Pick<PublicSong, 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const payload = sanitizePublicSongForCloud(song, createdBy);
  await apiJson(`/api/public-songs/${encodeURIComponent(payload.id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deletePublicSong(songId: string): Promise<void> {
  const safeId = songId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId) return;
  await apiJson(`/api/public-songs/${encodeURIComponent(safeId)}`, {
    method: 'DELETE',
  });
}
