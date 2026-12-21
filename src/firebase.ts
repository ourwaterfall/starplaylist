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
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { CommunityPreset, LyricProject, PublicSong, SavedStylePreset, UserPreferences } from './types/studio';
import { sanitizeCommunityPresetForCloud } from './utils/communityPresets';
import {
  computeEffectiveDurationSec,
  createSafeId,
  sanitizeLoadedLyricLines,
  sanitizeProjectForCloud,
  sanitizePublicSongForCloud,
} from './utils/lyrics';
import { ensurePlayableBlob, normalizePlaybackMime } from './utils/audioMime';
import { MAX_CLOUD_MEDIA_BYTES, reassembleChunks, sliceBytesIntoChunks } from './utils/mediaChunks';
import { withRetry, withTimeout } from './stardb/retry';
import { resolvePresetStyleId } from './utils/presetCloud';
import { COMMUNITY_PRESET_MIME, decodeCommunityPreset, mergeCommunityLists } from './stardb/communityCodec';
import { decodeBlobToPlayableWav } from './utils/audioExtract';
import { createPresetApi } from './stardb/presetApi';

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
// Saved presets, community presets and preferences: the app's own Postgres database
//
// Every save and read goes through the app server (/api/presets, /api/community-presets,
// /api/preferences; see src/server/presetDb.ts), never Firestore. The functions below that still
// touch Firestore only READ what older versions of the app saved there, once per sign-in, so it
// can be copied into the database and nothing saved before is lost.
// ---------------------------------------------------------------------------------------------

export const presetApi = createPresetApi({ getToken: getFirebaseIdToken });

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

/** Resolves to `fallback` when `p` fails or takes longer than `ms` (old-data reads must never block). */
function settle<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return withTimeout(p, ms).catch(() => fallback);
}

/**
 * This account's presets still sitting in Firestore from older versions of the app (the shared
 * `stylePresets` collection and `users/{uid}/stylePresets`), read only so they can be copied into
 * the database. Whatever the deployed rules refuse to read comes back empty.
 */
export async function readFirestorePresetsForMigration(uid: string): Promise<SavedStylePreset[]> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return [];
  const own = settle(
    getDocs(query(collection(db, 'users', uid, 'stylePresets'), limit(500))).then((snap) =>
      snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'legacy'))
    ),
    10_000,
    [] as SavedStylePreset[]
  );
  const shared = settle(
    getDocs(query(collection(db, 'stylePresets'), where('ownerId', '==', uid), limit(500))).then((snap) =>
      snap.docs.map((d) => mapPresetDoc(d.id, d.data(), 'shared'))
    ),
    10_000,
    [] as SavedStylePreset[]
  );
  const [a, b] = await Promise.all([own, shared]);
  return [...a, ...b].filter((p) => !p.ownerId || p.ownerId === uid);
}

/** One community preset body stored in the old public media store (`mediaFiles` + `chunks`). */
async function loadCommunityBody(id: string, data: Record<string, unknown>): Promise<CommunityPreset | null> {
  const count = Math.max(1, Math.min(80, Number(data.chunkCount) || 1));
  const parts = await Promise.all(
    Array.from({ length: count }, (_, i) =>
      getDoc(doc(db, 'mediaFiles', id, 'chunks', String(i))).then((snap) => {
        const v = snap.exists() ? (snap.data()?.payload as Bytes | undefined) : undefined;
        return v ? { index: i, bytes: v.toUint8Array() } : null;
      })
    )
  );
  if (parts.some((x) => !x)) return null;
  const bytes = reassembleChunks(parts as Array<{ index: number; bytes: Uint8Array }>, count);
  return decodeCommunityPreset(bytes, {
    id,
    ownerId: String(data.ownerId || ''),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  });
}

/**
 * This account's community uploads from older versions of the app (Firestore `mediaFiles` and the
 * `communityPresets` collection), read only so they can be re-uploaded to the database. Uploads
 * that were removed back then (re-tagged as removed) are not included.
 */
export async function readFirestoreCommunityForMigration(uid: string): Promise<CommunityPreset[]> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return [];
  const media = settle(
    getDocs(
      query(collection(db, 'mediaFiles'), where('visibility', '==', 'public'), where('mimeType', '==', COMMUNITY_PRESET_MIME), limit(1000))
    ).then(async (snap) => {
      const mine = snap.docs.filter((d) => d.data().ownerId === uid && d.data().ready === true);
      const list = await Promise.all(mine.map((d) => loadCommunityBody(d.id, d.data()).catch(() => null)));
      return list.filter((x): x is CommunityPreset => Boolean(x));
    }),
    15_000,
    [] as CommunityPreset[]
  );
  const legacy = settle(
    getDocs(query(collection(db, 'communityPresets'), where('ownerId', '==', uid), limit(500))).then((snap) =>
      snap.docs.map(
        (d) => ({ ...(d.data() as CommunityPreset), id: d.id, createdAt: toMillis(d.data().createdAt), updatedAt: toMillis(d.data().updatedAt) }) as CommunityPreset
      )
    ),
    10_000,
    [] as CommunityPreset[]
  );
  const [a, b] = await Promise.all([media, legacy]);
  return mergeCommunityLists(a, b).filter((p) => p.ownerId === uid && p.name && p.styleId && p.style);
}

/** Preferences saved in Firestore by older versions of the app (read only, for the copy). */
async function readFirestorePreferencesForMigration(uid: string): Promise<UserPreferences | null> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return null;
  return settle(
    getDoc(doc(db, 'users', uid, 'preferences', 'default')).then((snap) => {
      if (!snap.exists()) return null;
      const data = snap.data();
      return {
        ownerId: uid,
        theme: data.theme,
        defaultAspectRatio: data.defaultAspectRatio,
        defaultTimingOffsetMs: Number(data.defaultTimingOffsetMs) || 0,
        autoSaveEnabled: Boolean(data.autoSaveEnabled),
        defaultExportResolution: data.defaultExportResolution,
        defaultExportFps: data.defaultExportFps,
        defaultStyle: data.defaultStyle,
        updatedAt: toMillis(data.updatedAt),
      } as UserPreferences;
    }),
    8000,
    null
  );
}

/**
 * This account's preferences from the database. When the database has none yet, preferences an
 * older version of the app kept in Firestore are returned (and copied into the database).
 * Throws when the database cannot be reached, so the caller does not overwrite what is there.
 */
export async function loadCloudPreferences(uid: string): Promise<UserPreferences | null> {
  const fromDb = await presetApi.loadPreferences();
  if (fromDb) return { ...fromDb, ownerId: uid };
  const old = await readFirestorePreferencesForMigration(uid);
  if (old) void presetApi.savePreferences(old).catch(() => undefined);
  return old;
}

export async function saveCloudPreferences(uid: string, prefs: UserPreferences): Promise<void> {
  await presetApi.savePreferences({ ...prefs, ownerId: uid });
}

/** Save (create or overwrite) one of this account's presets in the database. */
export async function saveCloudStylePreset(
  uid: string,
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'> & { ownerName?: string; updatedAt?: number }
): Promise<SavedStylePreset> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw Object.assign(new Error('Sign in with Google first.'), { code: 'unauthenticated' });
  }
  const saved = await presetApi.savePreset({ ...preset, updatedAt: preset.updatedAt || Date.now() });
  return saved || ({ ...preset, ownerId: uid, createdAt: Date.now(), updatedAt: preset.updatedAt || Date.now(), source: 'cloud' } as SavedStylePreset);
}

/** Remove a preset from this account's list (the database keeps it, marked deleted). */
export async function deleteCloudStylePreset(_uid: string, presetId: string): Promise<void> {
  await presetApi.deletePreset(presetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128));
}

/** Everybody's community uploads (no sign-in needed). */
export async function listCommunityPresets(): Promise<CommunityPreset[]> {
  return presetApi.listCommunity();
}

/** Upload (or update) one of your saved presets in the community library. */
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

/** Re-upload a community entry exactly as it was (keeps its id), used when copying old uploads over. */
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
