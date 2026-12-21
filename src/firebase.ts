import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  Bytes,
  deleteField,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { CommunityPreset, LyricProject, PublicSong, SavedStylePreset, UserPreferences } from './types/studio';
import { sanitizeCommunityPresetForCloud } from './utils/communityPresets';
import {
  computeEffectiveDurationSec,
  createSafeId,
  sanitizeLoadedLyricLines,
  sanitizePreferencesForCloud,
  sanitizeProjectForCloud,
  sanitizePublicSongForCloud,
  sanitizeStylePresetForCloud,
} from './utils/lyrics';
import { ensurePlayableBlob, normalizePlaybackMime } from './utils/audioMime';
import { MAX_CLOUD_MEDIA_BYTES, reassembleChunks, sliceBytesIntoChunks } from './utils/mediaChunks';
import { withRetry, withTimeout } from './stardb/retry';
import {
  isRefusalError,
  resolvePresetStyleId,
  saveThroughFirstAcceptingPath,
  toCompatEnvelope,
  type PresetSaveAttempt,
} from './utils/presetCloud';
import {
  COMMUNITY_PRESET_MIME,
  COMMUNITY_REMOVED_MIME,
  communityFileName,
  decodeCommunityPreset,
  encodeCommunityPreset,
  mergeCommunityLists,
} from './stardb/communityCodec';
import { decodeBlobToPlayableWav } from './utils/audioExtract';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  await upsertUserProfile(result.user);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'seconds' in val && typeof (val as { seconds: number }).seconds === 'number') {
    return (val as { seconds: number }).seconds * 1000;
  }
  return Date.now();
}

function normalizeWaveformPeaks(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const clean = raw
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 0);
  return clean.length > 0 ? clean : undefined;
}

function normalizeLoadedProject(id: string, data: Record<string, unknown>): LyricProject {
  const rawDur = Number(data.durationSec);
  const lyrics = sanitizeLoadedLyricLines(data.lyrics, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : undefined);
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
  const lyrics = sanitizeLoadedLyricLines(data.lyrics, Number.isFinite(rawDur) && rawDur > 0 ? rawDur : undefined);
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
  } as PublicSong;
}

export async function upsertUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}/private/profile`;
  const ref = doc(db, 'users', user.uid, 'private', 'profile');
  try {
    const snap = await getDoc(ref);
    const displayName = (user.displayName || 'Creator').slice(0, 120);
    const email = (user.email || '').slice(0, 254);
    const photoURL = (user.photoURL || '').slice(0, 1000);
    if (!email) return;

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadCloudPreferences(uid: string): Promise<UserPreferences | null> {
  const path = `users/${uid}/preferences/default`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'preferences', 'default'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      ownerId: String(data.ownerId || uid),
      theme: data.theme,
      defaultAspectRatio: data.defaultAspectRatio,
      defaultTimingOffsetMs: Number(data.defaultTimingOffsetMs) || 0,
      autoSaveEnabled: Boolean(data.autoSaveEnabled),
      defaultExportResolution: data.defaultExportResolution,
      defaultExportFps: data.defaultExportFps,
      defaultStyle: data.defaultStyle,
      updatedAt: toMillis(data.updatedAt),
    } as UserPreferences;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCloudPreferences(uid: string, prefs: UserPreferences): Promise<void> {
  const path = `users/${uid}/preferences/default`;
  const ref = doc(db, 'users', uid, 'preferences', 'default');
  const payload = sanitizePreferencesForCloud(prefs, uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      const { ownerId: _ignored, ...updateFields } = payload;
      await updateDoc(ref, {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listCloudProjects(uid: string): Promise<LyricProject[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => normalizeLoadedProject(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function listenCloudProjects(
  uid: string,
  onUpdate: (projects: LyricProject[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${uid}/projects`;
  const q = query(
    collection(db, 'users', uid, 'projects'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => normalizeLoadedProject(d.id, d.data()));
      onUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function saveCloudProject(uid: string, project: LyricProject): Promise<void> {
  const payload = sanitizeProjectForCloud(project, uid);
  const path = `users/${uid}/projects/${payload.id}`;
  const ref = doc(db, 'users', uid, 'projects', payload.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ownerId: _ownerId, ...mutableFields } = payload;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudProject(uid: string, projectId: string): Promise<void> {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getFirebaseIdToken(): Promise<string> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Sign in with Google first.');
  }
  return current.getIdToken();
}

export async function checkCloudMediaReady(mediaId: string): Promise<boolean> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId || !auth.currentUser) return false;
  try {
    const snap = await getDoc(doc(db, 'mediaFiles', safeId));
    if (!snap.exists()) return false;
    const data = snap.data();
    return Boolean(data?.ready === true && Number(data?.chunkCount) > 0);
  } catch {
    return false;
  }
}

export async function checkPublicMediaExists(mediaId: string): Promise<boolean> {
  return checkCloudMediaReady(mediaId);
}

/**
 * Permanently uploads an audio Blob in chunks to Firestore (`mediaFiles/{mediaId}/chunks/{i}`)
 * so it survives server restarts, works on every device, and is never deleted.
 */
export async function uploadCloudMediaBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  preferredMediaId?: string
): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sign in with Google first to save audio to the cloud.');
  }
  if (!blob || blob.size === 0) {
    throw new Error('Audio file is empty and cannot be saved.');
  }

  const resolvedName = (fileName || 'track.mp3').trim().slice(0, 240) || 'track.mp3';
  let normalized = ensurePlayableBlob(blob, mimeType || blob.type || undefined, resolvedName);

  // Shrink oversize uncompressed audio cleanly so every track fits permanently in cloud chunks
  if (normalized.blob.size > MAX_CLOUD_MEDIA_BYTES) {
    const shrunkWav = await decodeBlobToPlayableWav(normalized.blob, 20 * 1024 * 1024);
    normalized = ensurePlayableBlob(
      shrunkWav,
      'audio/wav',
      resolvedName.replace(/\.[^.]+$/, '.wav')
    );
  }

  const bytes = new Uint8Array(await normalized.blob.arrayBuffer());
  const chunks = sliceBytesIntoChunks(bytes);

  let candidateId = (preferredMediaId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 128);
  if (!candidateId) {
    candidateId = createSafeId('med');
  }

  // If candidateId already exists in cloud: reuse if ready; resume our own unfinished upload of the
  // same file (same size + chunk count) so the id the project points at stays valid; otherwise mint
  // a fresh id (someone else's, or a different file).
  const existingRef = doc(db, 'mediaFiles', candidateId);
  let resume = false;
  try {
    const existingSnap = await withRetry(() => getDoc(existingRef));
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData?.ready === true) {
        return {
          mediaId: candidateId,
          mimeType: normalizePlaybackMime(String(existingData.mimeType || normalized.mimeType), resolvedName),
          sizeBytes: Number(existingData.sizeBytes) || bytes.byteLength,
        };
      }
      if (
        existingData?.ownerId === currentUser.uid &&
        Number(existingData?.sizeBytes) === bytes.byteLength &&
        Number(existingData?.chunkCount) === chunks.length
      ) {
        resume = true;
      } else {
        candidateId = createSafeId('med');
      }
    }
  } catch {
    candidateId = createSafeId('med');
  }

  const manifestPath = `mediaFiles/${candidateId}`;
  const manifestRef = doc(db, 'mediaFiles', candidateId);
  if (!resume) {
    try {
      await withRetry(() =>
        setDoc(manifestRef, {
          id: candidateId,
          ownerId: currentUser.uid,
          visibility: 'public',
          mimeType: normalized.mimeType,
          fileName: resolvedName,
          sizeBytes: bytes.byteLength,
          chunkCount: chunks.length,
          ready: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, manifestPath);
    }
  }

  // Chunks already in the cloud from an earlier, interrupted try are kept (StarDB resume)
  const have = new Set<number>();
  if (resume) {
    try {
      const prior = await withRetry(() => getDocs(collection(db, 'mediaFiles', candidateId, 'chunks')));
      for (const d of prior.docs) {
        const n = Number(d.id);
        if (Number.isInteger(n)) have.add(n);
      }
    } catch {
      /* re-send everything */
    }
  }

  // Upload binary chunks with bounded concurrency, each retried on passing failures
  const concurrency = 6;
  let nextIdx = 0;
  const runWorker = async () => {
    while (nextIdx < chunks.length) {
      const idx = nextIdx++;
      if (have.has(idx)) continue;
      const chunkPath = `mediaFiles/${candidateId}/chunks/${idx}`;
      try {
        await withRetry(() =>
          setDoc(doc(db, 'mediaFiles', candidateId, 'chunks', String(idx)), {
            index: idx,
            mediaId: candidateId,
            ownerId: currentUser.uid,
            payload: Bytes.fromUint8Array(chunks[idx]),
            createdAt: serverTimestamp(),
          })
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, chunkPath);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => runWorker()));

  // Verify every chunk is really there before the file is marked ready
  try {
    const check = await withRetry(() => getDocs(collection(db, 'mediaFiles', candidateId, 'chunks')));
    if (check.size < chunks.length) {
      throw Object.assign(new Error(`Audio upload incomplete (${check.size} of ${chunks.length} parts). Retrying.`), { code: 'unavailable' });
    }
  } catch (error) {
    if (error instanceof Error && /incomplete/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.LIST, `${manifestPath}/chunks`);
  }

  try {
    await withRetry(() =>
      updateDoc(manifestRef, {
        ready: true,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, manifestPath);
  }

  return {
    mediaId: candidateId,
    mimeType: normalized.mimeType,
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Downloads permanent chunked audio from Firestore (`mediaFiles/{mediaId}/chunks`).
 * Returns null if the mediaId has not been persisted to Firestore yet.
 */
export async function downloadCloudMediaBlob(
  mediaId: string
): Promise<{ blob: Blob; mimeType: string } | null> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId || !auth.currentUser) return null;

  const manifestPath = `mediaFiles/${safeId}`;
  let manifestSnap;
  try {
    manifestSnap = await getDoc(doc(db, 'mediaFiles', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, manifestPath);
  }

  if (!manifestSnap.exists()) return null;
  const meta = manifestSnap.data();
  if (meta?.ready !== true) return null;

  const chunksPath = `mediaFiles/${safeId}/chunks`;
  let chunkSnap;
  try {
    const q = query(
      collection(db, 'mediaFiles', safeId, 'chunks'),
      where('mediaId', '==', safeId),
      limit(100)
    );
    chunkSnap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }

  const parts = chunkSnap.docs.map((d) => {
    const data = d.data();
    const raw = data.payload as Bytes | Uint8Array | undefined;
    const bytes =
      raw && typeof (raw as Bytes).toUint8Array === 'function'
        ? (raw as Bytes).toUint8Array()
        : raw instanceof Uint8Array
          ? raw
          : new Uint8Array(0);
    return {
      index: Number(data.index),
      bytes,
    };
  });

  const combined = reassembleChunks(parts, Number(meta.chunkCount));
  const mimeType = normalizePlaybackMime(
    String(meta.mimeType || ''),
    typeof meta.fileName === 'string' ? meta.fileName : undefined
  );
  const exactBytes = combined.slice();
  return {
    blob: new Blob([exactBytes], { type: mimeType }),
    mimeType,
  };
}

export async function uploadPublicMediaFile(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  preferredMediaId?: string
): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }> {
  if (!blob || blob.size === 0) {
    throw new Error('Audio file is empty and cannot be saved.');
  }
  const resolvedName = fileName || 'track.mp3';
  const normalized = ensurePlayableBlob(blob, mimeType || blob.type || undefined, resolvedName);
  let serverMediaId = preferredMediaId;

  // Best-effort fast server cache upload
  try {
    const token = await getFirebaseIdToken();
    const form = new FormData();
    form.append('media', normalized.blob, resolvedName);
    form.append('mimeType', normalized.mimeType);

    const resp = await fetch('/api/public-media', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
    });

    const payload = (await resp.json().catch(() => ({}))) as {
      mediaId?: string;
    };
    if (resp.ok && payload.mediaId && !serverMediaId) {
      serverMediaId = payload.mediaId;
    }
  } catch {
    // Server disk cache is optional — Firestore permanent cloud storage below is authoritative
  }

  // Permanent Firestore cloud storage across restarts & all devices
  return uploadCloudMediaBlob(normalized.blob, resolvedName, normalized.mimeType, serverMediaId);
}

export async function fetchPublicMediaBlob(
  mediaId: string
): Promise<{ blob: Blob; mimeType: string; status: number }> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId) {
    throw new Error('Invalid media identifier.');
  }

  // 1. Always prefer permanent Firestore Cloud Media (available on all devices & after restarts)
  try {
    const cloudMedia = await downloadCloudMediaBlob(safeId);
    if (cloudMedia && cloudMedia.blob.size > 0) {
      return { blob: cloudMedia.blob, mimeType: cloudMedia.mimeType, status: 200 };
    }
  } catch (cloudErr) {
    console.warn('[fetchPublicMediaBlob] Cloud download fallback to server cache:', cloudErr);
  }

  // 2. Legacy fallback: warm server disk cache if cloud manifest wasn't uploaded yet
  const token = await getFirebaseIdToken();
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(`/api/public-media/${encodeURIComponent(safeId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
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
// Saved style presets
//
// Presets are saved in the top-level `stylePresets` collection, which every signed-in account can
// read, so a preset saved on one Google account shows up on every other account too. Only the
// account that saved a preset (ownerId) can update or delete it (enforced in firestore.rules).
// Presets saved before this change live under `users/{uid}/stylePresets` ("legacy"); they are
// still read and merged in, and copied into the shared collection on sign-in, so nothing is lost.
// ---------------------------------------------------------------------------------------------

const SHARED_PRESETS_COLLECTION = 'stylePresets';
const SHARED_PRESETS_LIMIT = 300;

function safePresetId(presetId: string): string {
  return presetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function mapPresetDoc(id: string, data: Record<string, unknown>, source: SavedStylePreset['source']): SavedStylePreset {
  return {
    ...(data as unknown as SavedStylePreset),
    id,
    // a preset written as a compat envelope keeps its real style in style.animationStyle
    styleId: (resolvePresetStyleId(data) || data.styleId) as SavedStylePreset['styleId'],
    source,
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

function sortPresets(list: SavedStylePreset[]): SavedStylePreset[] {
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

function isPermissionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const code = (error as { code?: string } | null)?.code || '';
  return /permission|insufficient/i.test(msg) || /permission-denied/.test(code);
}

/** Legacy per-account presets (users/{uid}/stylePresets). */
export async function listCloudStylePresets(uid: string): Promise<SavedStylePreset[]> {
  const path = `users/${uid}/stylePresets`;
  try {
    const q = query(
      collection(db, 'users', uid, 'stylePresets'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return sortPresets(snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'legacy')));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Presets every signed-in account can see (top-level stylePresets). */
export async function listSharedStylePresets(): Promise<SavedStylePreset[]> {
  const path = SHARED_PRESETS_COLLECTION;
  try {
    const snap = await getDocs(query(collection(db, SHARED_PRESETS_COLLECTION), limit(SHARED_PRESETS_LIMIT)));
    return sortPresets(snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'shared')));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function listenCloudStylePresets(
  uid: string,
  onUpdate: (presets: SavedStylePreset[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${uid}/stylePresets`;
  const q = query(
    collection(db, 'users', uid, 'stylePresets'),
    where('ownerId', '==', uid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(sortPresets(snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'legacy'))));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export function listenSharedStylePresets(
  onUpdate: (presets: SavedStylePreset[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = SHARED_PRESETS_COLLECTION;
  return onSnapshot(
    query(collection(db, SHARED_PRESETS_COLLECTION), limit(SHARED_PRESETS_LIMIT)),
    (snap) => {
      onUpdate(sortPresets(snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'shared'))));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

async function writeLegacyStylePreset(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  options: { compatEnvelope?: boolean } = {}
): Promise<void> {
  const clean = sanitizeStylePresetForCloud(preset, uid);
  const payload = options.compatEnvelope ? toCompatEnvelope(clean) : clean;
  const path = `users/${uid}/stylePresets/${payload.id}`;
  const ref = doc(db, 'users', uid, 'stylePresets', payload.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ownerId: _ownerId, ...mutableFields } = payload;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function writeSharedStylePreset(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & { ownerName?: string }
): Promise<void> {
  const base = sanitizeStylePresetForCloud(preset, uid);
  const ownerName = String(preset.ownerName || '').trim().slice(0, 80);
  const path = `${SHARED_PRESETS_COLLECTION}/${base.id}`;
  const ref = doc(db, SHARED_PRESETS_COLLECTION, base.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...base,
        ...(ownerName ? { ownerName } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const current = snap.data();
      if (current?.ownerId && current.ownerId !== uid) {
        throw new Error('Only the account that saved this preset can change it.');
      }
      const { id: _id, ownerId: _ownerId, ...mutableFields } = base;
      await updateDoc(ref, {
        ...mutableFields,
        ...(ownerName ? { ownerName } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (error instanceof Error && /Only the account/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/** The app server's owner-only preset store (Admin SDK; no Firestore rules involved). */
async function presetServerRequest(method: 'GET' | 'POST' | 'DELETE', suffix = '', body?: unknown): Promise<Response> {
  const token = await getFirebaseIdToken();
  const resp = await fetch(`/api/presets${suffix}`, {
    method,
    cache: 'no-store',
    signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(15_000) : undefined,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (resp.status >= 500 && resp.status !== 503) {
    throw Object.assign(new Error(`The server could not save presets right now (${resp.status}).`), { code: 'unavailable' });
  }
  if (!resp.ok) {
    const j = (await resp.json().catch(() => ({}))) as { error?: string };
    // 503 = server has no Firebase credentials: a refusal of this path, not a passing failure
    throw Object.assign(new Error(`${j.error || 'Server refused the preset.'} (status ${resp.status})`), {
      code: resp.status === 503 ? 'failed-precondition' : resp.status === 401 ? 'unauthenticated' : 'permission-denied',
    });
  }
  return resp;
}

async function writeStylePresetViaServer(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>
): Promise<void> {
  await presetServerRequest('POST', '', sanitizeStylePresetForCloud(preset, uid));
}

/** This account's presets saved through the app server (used when the rules refuse reading them). */
export async function listStylePresetsFromServer(): Promise<SavedStylePreset[]> {
  const r = await presetServerRequest('GET');
  const j = (await r.json().catch(() => ({}))) as { presets?: Array<Record<string, unknown>> };
  const list = Array.isArray(j.presets) ? j.presets : [];
  return sortPresets(
    list
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.style && typeof p.style === 'object')
      .map((p) => mapPresetDoc(String(p.id), p, 'legacy'))
  );
}

/**
 * Save (create or overwrite) a preset. Keeps the preset's id, owner and createdAt. Tries every
 * path in order until one accepts it (see utils/presetCloud.ts for why): the shared collection,
 * then the owner-only path, then the owner-only path as a compat envelope (for rules deployed
 * before the preset's style existed), then the app server. Returns where it was saved. Throws a
 * 'permission-denied' error naming every reason only when all of them refuse.
 */
export async function saveCloudStylePreset(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & { ownerName?: string },
  options: { legacyOnly?: boolean; sharedOnly?: boolean } = {}
): Promise<'shared' | 'legacy'> {
  const attempts: PresetSaveAttempt[] = [];
  if (!options.legacyOnly) {
    attempts.push({ name: 'shared', target: 'shared', run: () => writeSharedStylePreset(uid, preset) });
  }
  if (options.sharedOnly) return saveThroughFirstAcceptingPath(attempts);
  attempts.push(
    { name: 'account', target: 'legacy', run: () => writeLegacyStylePreset(uid, preset) },
    { name: 'account (compat)', target: 'legacy', run: () => writeLegacyStylePreset(uid, preset, { compatEnvelope: true }) },
    { name: 'server', target: 'legacy', run: () => writeStylePresetViaServer(uid, preset) }
  );
  return saveThroughFirstAcceptingPath(attempts);
}

/** Delete a preset everywhere it is stored for this owner (shared copy, account copy, server copy). */
export async function deleteCloudStylePreset(uid: string, presetId: string): Promise<void> {
  const safeId = safePresetId(presetId);
  let sharedErr: unknown = null;
  try {
    const ref = doc(db, SHARED_PRESETS_COLLECTION, safeId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      if (snap.data()?.ownerId !== uid) {
        throw new Error('Only the account that saved this preset can delete it.');
      }
      await deleteDoc(ref);
    }
  } catch (error) {
    if (error instanceof Error && /Only the account/.test(error.message)) throw error;
    sharedErr = error;
  }
  const legacyPath = `users/${uid}/stylePresets/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'stylePresets', safeId));
  } catch (error) {
    if (!isPermissionError(error)) handleFirestoreError(error, OperationType.DELETE, legacyPath);
    // rules that predate this path: the server (Admin SDK) removes the owner's copy instead
    try {
      await presetServerRequest('DELETE', `/${encodeURIComponent(safeId)}`);
    } catch (serverErr) {
      if (sharedErr || !isRefusalError(serverErr)) handleFirestoreError(error, OperationType.DELETE, legacyPath);
    }
  }
  if (sharedErr && !isPermissionError(sharedErr)) {
    handleFirestoreError(sharedErr, OperationType.DELETE, `${SHARED_PRESETS_COLLECTION}/${safeId}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Community presets (StarDB)
//
// The library every signed-in account can browse. Each preset is stored as a public file in the
// app's media store (`mediaFiles` + `chunks`, see stardb/communityCodec.ts): those rules were
// deployed with the app, so uploads work for everyone with no rules deploy. Only the uploader can
// change or remove an entry. Older `communityPresets` docs (if that collection was ever switched
// on) are still read and merged in.
// ---------------------------------------------------------------------------------------------

const COMMUNITY_COLLECTION = 'communityPresets';
const COMMUNITY_LIMIT = 500;
const communityBodyCache = new Map<string, { stamp: number; preset: CommunityPreset | null }>();

function mapCommunityDoc(id: string, data: Record<string, unknown>): CommunityPreset {
  return {
    ...(data as unknown as CommunityPreset),
    id,
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

async function loadCommunityBody(id: string, data: Record<string, unknown>): Promise<CommunityPreset | null> {
  const updatedAt = toMillis(data.updatedAt);
  const hit = communityBodyCache.get(id);
  if (hit && hit.stamp === updatedAt) return hit.preset;
  const count = Math.max(1, Math.min(80, Number(data.chunkCount) || 1));
  const parts = await Promise.all(
    Array.from({ length: count }, (_, i) =>
      withRetry(() => getDoc(doc(db, 'mediaFiles', id, 'chunks', String(i)))).then((snap) => {
        const v = snap.exists() ? (snap.data()?.payload as Bytes | undefined) : undefined;
        return v ? { index: i, bytes: v.toUint8Array() } : null;
      })
    )
  );
  if (parts.some((x) => !x)) return null; // still uploading
  const bytes = reassembleChunks(parts as Array<{ index: number; bytes: Uint8Array }>, count);
  const preset = decodeCommunityPreset(bytes, {
    id,
    ownerId: String(data.ownerId || ''),
    createdAt: toMillis(data.createdAt),
    updatedAt,
  });
  communityBodyCache.set(id, { stamp: updatedAt, preset });
  return preset;
}

export function listenCommunityPresets(
  onUpdate: (presets: CommunityPreset[]) => void,
  onError?: (err: Error) => void
): () => void {
  let store: CommunityPreset[] = [];
  let legacy: CommunityPreset[] = [];
  let gotStore = false;
  let stopped = false;
  let gen = 0;
  let server: CommunityPreset[] = [];
  const emit = () => {
    if (!stopped) onUpdate(mergeCommunityLists(store, legacy, server));
  };
  // the server's copy of the library (works even where the browser's rules block a read)
  const pollServer = async () => {
    const list = await listCommunityPresetsFromServer();
    if (stopped || !list) return;
    server = list;
    emit();
  };
  void pollServer();
  const timer = setInterval(() => void pollServer(), 20_000);
  const unsubStore = onSnapshot(
    query(
      collection(db, 'mediaFiles'),
      where('visibility', '==', 'public'),
      where('mimeType', '==', COMMUNITY_PRESET_MIME),
      limit(COMMUNITY_LIMIT)
    ),
    (snap) => {
      const my = ++gen;
      void Promise.all(
        snap.docs.filter((d) => d.data().ready === true).map((d) => loadCommunityBody(d.id, d.data()).catch(() => null))
      ).then((list) => {
        if (my !== gen) return;
        gotStore = true;
        store = list.filter((x): x is CommunityPreset => Boolean(x));
        emit();
      });
    },
    (error) => {
      // only an error when the server can't supply the library either
      void listCommunityPresetsFromServer().then((list) => {
        if (list) return;
        try {
          handleFirestoreError(error, OperationType.LIST, 'mediaFiles');
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) onError(wrapped);
        }
      });
    }
  );
  // legacy collection: only if its rules were ever deployed; a permission error here is expected
  const unsubLegacy = onSnapshot(
    query(collection(db, COMMUNITY_COLLECTION), limit(COMMUNITY_LIMIT)),
    (snap) => {
      legacy = snap.docs.map((d) => mapCommunityDoc(d.id, d.data()));
      if (gotStore || legacy.length) emit();
    },
    () => undefined
  );
  return () => {
    stopped = true;
    clearInterval(timer);
    unsubStore();
    unsubLegacy();
  };
}

/** Upload (or update) one of your saved presets in the community library. Returns the entry as saved. */
async function publishCommunityPresetToMedia(
  uid: string,
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  extra: { ownerName?: string; description?: string }
): Promise<CommunityPreset> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) throw new Error('Sign in with Google first.');
  const payload = sanitizeCommunityPresetForCloud(source, uid, extra);
  const id = payload.id;
  const path = `mediaFiles/${id}`;
  const bytes = encodeCommunityPreset(payload);
  const chunks = sliceBytesIntoChunks(bytes);
  if (chunks.length > 80) throw new Error('This preset is too large to share.');
  const ref = doc(db, 'mediaFiles', id);
  const now = Date.now();
  let createdAt = now;
  try {
    const snap = await withRetry(() => getDoc(ref));
    const exists = snap.exists();
    if (exists) {
      const cur = snap.data();
      if (cur?.ownerId && cur.ownerId !== uid) throw new Error('Only the account that uploaded this preset can change it.');
      createdAt = toMillis(cur?.createdAt) || now;
      await withRetry(() =>
        updateDoc(ref, {
          ready: false,
          mimeType: COMMUNITY_PRESET_MIME,
          fileName: communityFileName(payload),
          sizeBytes: bytes.byteLength,
          chunkCount: chunks.length,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await withRetry(() =>
        setDoc(ref, {
          id,
          ownerId: uid,
          visibility: 'public',
          mimeType: COMMUNITY_PRESET_MIME,
          fileName: communityFileName(payload),
          sizeBytes: bytes.byteLength,
          chunkCount: chunks.length,
          ready: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    for (let i = 0; i < chunks.length; i++) {
      const cref = doc(db, 'mediaFiles', id, 'chunks', String(i));
      const prev = exists ? await withRetry(() => getDoc(cref)) : null;
      if (prev?.exists()) {
        await withRetry(() => updateDoc(cref, { index: i, payload: Bytes.fromUint8Array(chunks[i]) }));
      } else {
        await withRetry(() =>
          setDoc(cref, { index: i, mediaId: id, ownerId: uid, payload: Bytes.fromUint8Array(chunks[i]), createdAt: serverTimestamp() })
        );
      }
    }
    await withRetry(() => updateDoc(ref, { ready: true, updatedAt: serverTimestamp() }));
  } catch (error) {
    if (error instanceof Error && /Only the account|too large|Sign in/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  communityBodyCache.delete(id);
  return { ...payload, createdAt, updatedAt: now };
}

async function deleteCommunityPresetFromMedia(uid: string, communityId: string): Promise<void> {
  const id = safePresetId(communityId);
  const ref = doc(db, 'mediaFiles', id);
  try {
    const snap = await withRetry(() => getDoc(ref));
    if (snap.exists()) {
      if (snap.data()?.ownerId !== uid) throw new Error('Only the account that uploaded this preset can remove it.');
      // the media store never deletes: re-tag it so it leaves the library
      await withRetry(() => updateDoc(ref, { mimeType: COMMUNITY_REMOVED_MIME, updatedAt: serverTimestamp() }));
      communityBodyCache.delete(id);
      return;
    }
  } catch (error) {
    if (error instanceof Error && /Only the account/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `mediaFiles/${id}`);
  }
  // an entry from the older collection
  try {
    const lref = doc(db, COMMUNITY_COLLECTION, id);
    const lsnap = await getDoc(lref);
    if (!lsnap.exists()) return;
    if (lsnap.data()?.ownerId !== uid) throw new Error('Only the account that uploaded this preset can remove it.');
    await deleteDoc(lref);
  } catch (error) {
    if (error instanceof Error && /Only the account/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.DELETE, `${COMMUNITY_COLLECTION}/${id}`);
  }
}

/** Short readable reason from a wrapped Firestore error (its JSON carries the original message). */
function reasonOf(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  try {
    const j = JSON.parse(msg) as { error?: string };
    if (j && typeof j.error === 'string') return j.error;
  } catch {
    /* not JSON */
  }
  return msg;
}

async function listCommunityPresetsFromServer(): Promise<CommunityPreset[] | null> {
  try {
    const r = await fetch('/api/community-presets', {
      cache: 'no-store',
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(15_000) : undefined,
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { presets?: CommunityPreset[] };
    return Array.isArray(j.presets) ? j.presets.filter((p) => p && p.id && p.name && p.styleId && p.style) : null;
  } catch {
    return null;
  }
}

async function publishCommunityPresetToServer(payload: ReturnType<typeof sanitizeCommunityPresetForCloud>): Promise<CommunityPreset> {
  const token = await getFirebaseIdToken();
  const r = await withRetry(async () => {
    const resp = await fetch('/api/community-presets', {
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(12_000) : undefined,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    if (resp.status >= 500) throw Object.assign(new Error(`server ${resp.status}`), { code: 'unavailable' });
    return resp;
  }, { tries: 3 });
  const j = (await r.json().catch(() => ({}))) as { preset?: CommunityPreset; error?: string };
  if (!r.ok || !j.preset) throw new Error(j.error || `Server upload failed (${r.status}).`);
  return j.preset;
}

/**
 * Upload (or update) one of your saved presets in the community library. Two independent paths so
 * an upload lands even when one is blocked: the public media store from the browser, then the
 * app's server (Admin SDK). Only when both fail is the upload reported as failed, with both reasons.
 */
export async function publishCommunityPreset(
  uid: string,
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  extra: { ownerName?: string; description?: string }
): Promise<CommunityPreset> {
  const payload = sanitizeCommunityPresetForCloud(source, uid, extra);
  // 1) the app's server (Admin SDK): one quick request, no rules involved
  let first: unknown;
  try {
    return await withTimeout(publishCommunityPresetToServer(payload), 15_000, 'The server');
  } catch (e) {
    if (e instanceof Error && /Only the account|too large|Sign in/.test(e.message)) throw e;
    first = e;
  }
  // 2) the public media store straight from the browser
  try {
    return await withTimeout(publishCommunityPresetToMedia(uid, source, extra), 20_000, 'The cloud');
  } catch (e) {
    if (e instanceof Error && /Only the account|too large|Sign in/.test(e.message)) throw e;
    throw new Error(`Upload failed. Server: ${reasonOf(first).slice(0, 120)} Cloud: ${reasonOf(e).slice(0, 120)}`);
  }
}

export async function deleteCommunityPreset(uid: string, communityId: string): Promise<void> {
  let mediaErr: unknown = null;
  try {
    await deleteCommunityPresetFromMedia(uid, communityId);
  } catch (e) {
    if (e instanceof Error && /Only the account/.test(e.message)) throw e;
    mediaErr = e;
  }
  try {
    const token = await getFirebaseIdToken();
    const r = await fetch(`/api/community-presets/${encodeURIComponent(safePresetId(communityId))}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (r.status === 403) throw new Error('Only the account that uploaded this preset can remove it.');
    if (!r.ok && mediaErr) throw mediaErr;
  } catch (e) {
    if (e instanceof Error && /Only the account/.test(e.message)) throw e;
    if (mediaErr) throw mediaErr;
  }
}

export async function listPublicSongs(): Promise<PublicSong[]> {
  const path = 'publicSongs';
  try {
    const q = query(
      collection(db, 'publicSongs'),
      where('visibility', '==', 'public'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => normalizeLoadedPublicSong(d.id, d.data()))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function listenPublicSongs(
  onUpdate: (songs: PublicSong[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'publicSongs';
  const q = query(
    collection(db, 'publicSongs'),
    where('visibility', '==', 'public'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeLoadedPublicSong(d.id, d.data()))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function publishPublicSong(
  createdBy: string,
  song: Omit<PublicSong, 'createdAt' | 'updatedAt'> & Partial<Pick<PublicSong, 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const payload = sanitizePublicSongForCloud(song, createdBy);
  const path = `publicSongs/${payload.id}`;
  const ref = doc(db, 'publicSongs', payload.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data();
      if (existingData?.createdBy && existingData.createdBy !== createdBy) {
        throw new Error('This public song is managed by its original uploader.');
      }
      const { id: _id, visibility: _vis, createdBy: _creator, ...mutableFields } = payload;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePublicSong(songId: string): Promise<void> {
  const safeId = songId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `publicSongs/${safeId}`;
  try {
    await deleteDoc(doc(db, 'publicSongs', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
