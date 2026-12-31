/**
 * Which audio file a project is allowed to play.
 *
 * The bug this exists for: "Some audios are getting stuck as another audio over and over no matter
 * what audio I pick". A project id (and a shared `media:<id>` cache entry) could hold a different
 * song's bytes than the song the project was actually set to, and every load trusted whatever blob
 * sat under the project's id. Nothing compared the bytes with the project's own audio identity.
 *
 * Every project now carries `audioKey` (see audioKey.ts: size + hash of first/last 512 KB, the same
 * key the server computes for an uploaded file). A blob may be attached to a project only when its
 * key equals the project's key. A project with no key yet (legacy) adopts the key only from its own
 * project-keyed local copy, a freshly picked/imported file, or (when nothing local exists at all)
 * the server copy under its own media id — never from a shared `media:<id>` cache entry, which is
 * exactly the copy that belongs to another project's song.
 */
import { audioKey } from './audioKey';

export type AudioBlobSource = 'project' | 'alias' | 'server' | 'fresh';

export interface AudioIdentityFields {
  audioKey?: string;
  mediaId?: string;
  mediaMimeType?: string;
  sourceFileName?: string;
  hasLocalAudio?: boolean;
  updatedAt?: number;
}

/** A server / stored content key: `<byteSize>-<hex>`. Anything else is treated as absent. */
export function normalizeAudioKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return /^[1-9][0-9]*-[0-9a-f]{8,128}$/.test(value) ? value : null;
}

export interface AudioBlobDecision {
  accept: boolean;
  /** The project had no key and this blob becomes its identity. */
  adoptKey: boolean;
  reason?: 'mismatch' | 'unverified';
}

/**
 * Whether a blob found in `source` may be attached to / played for a project whose own key is
 * `projectKey`. `blobKey` is `audioKey(blob)`.
 */
export function decideAudioBlob(input: {
  projectKey: string | null | undefined;
  blobKey: string | null | undefined;
  source: AudioBlobSource;
}): AudioBlobDecision {
  const blobKey = normalizeAudioKey(input.blobKey);
  if (!blobKey) return { accept: false, adoptKey: false, reason: 'mismatch' };
  if (input.source === 'fresh') return { accept: true, adoptKey: true };
  const projectKey = normalizeAudioKey(input.projectKey);
  if (projectKey) {
    return blobKey === projectKey
      ? { accept: true, adoptKey: false }
      : { accept: false, adoptKey: false, reason: 'mismatch' };
  }
  // Legacy project with no key yet.
  if (input.source === 'project') return { accept: true, adoptKey: true };
  // Server copy under the project's own media id, used only when there is no local copy at all.
  if (input.source === 'server') return { accept: true, adoptKey: true };
  // A shared `media:<id>` cache entry may belong to another project's song: never trust it unkeyed.
  return { accept: false, adoptKey: false, reason: 'unverified' };
}

/** True when the blob's bytes are exactly the project's declared audio. */
export async function blobMatchesAudioKey(blob: Blob, audioKeyValue: string | null | undefined): Promise<boolean> {
  const key = normalizeAudioKey(audioKeyValue);
  if (!key) return false;
  try {
    return (await audioKey(blob)) === key;
  } catch {
    return false;
  }
}

/** Which side's audio identity a local/remote merge must keep. */
export function preferredAudioSide(
  local: AudioIdentityFields,
  remote: AudioIdentityFields
): 'local' | 'remote' {
  const localKey = normalizeAudioKey(local.audioKey);
  const remoteKey = normalizeAudioKey(remote.audioKey);
  if (localKey && remoteKey) {
    if (localKey === remoteKey) {
      // Same song on both sides: the newer record wins (its media id is the current upload; the
      // older one may be a stale id that was replaced). On a tie, keep whichever has a media id.
      const localAt = local.updatedAt || 0;
      const remoteAt = remote.updatedAt || 0;
      if (localAt !== remoteAt) return localAt > remoteAt ? 'local' : 'remote';
      if (local.mediaId && !remote.mediaId) return 'local';
      if (remote.mediaId && !local.mediaId) return 'remote';
      return 'local';
    }
    // Two different songs: the newer change wins, so an old media id can never come back.
    return (local.updatedAt || 0) >= (remote.updatedAt || 0) ? 'local' : 'remote';
  }
  // A keyed record always beats an unkeyed (legacy) one.
  if (localKey) return 'local';
  if (remoteKey) return 'remote';
  return (local.updatedAt || 0) >= (remote.updatedAt || 0) ? 'local' : 'remote';
}

/**
 * Merges two versions of a project (local device vs cloud, or cloud update vs local) keeping the
 * audio identity of the preferred side as a whole: key, media id, mime type, file name, and
 * whether a local copy is known to exist. A stale `mediaId` from the losing side is removed.
 */
export function withPreferredAudio<T extends AudioIdentityFields>(merged: T, local: T, remote: T): T {
  const source = preferredAudioSide(local, remote) === 'local' ? local : remote;
  const out: T = { ...merged };
  const key = normalizeAudioKey(source.audioKey);
  if (key) out.audioKey = key;
  else delete out.audioKey;
  if (source.mediaId) out.mediaId = source.mediaId;
  else delete out.mediaId;
  if (source.mediaMimeType) out.mediaMimeType = source.mediaMimeType;
  if (source.sourceFileName !== undefined) out.sourceFileName = source.sourceFileName;
  if (source.hasLocalAudio !== undefined) out.hasLocalAudio = source.hasLocalAudio;
  return out;
}
