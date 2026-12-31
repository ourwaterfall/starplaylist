/**
 * Shared public song media upload: decides whether the server already holds *these* bytes.
 *
 * A media id on the server is immutable: it names one stored file. So a project's existing
 * media id may only be reused when the stored file is byte-for-byte the audio being uploaded.
 * The server reports the content key (size + hash of the first/last 512 KB, the same key
 * `audioKey` builds) on HEAD /api/public-media/:id, so a replaced audio (re-attach, re-import,
 * healing a project whose cloud copy is the wrong song) always uploads fresh bytes and gets its
 * own new media id instead of silently keeping the old song.
 */
import { ensurePlayableBlob } from './audioMime';
import { audioKey } from './audioKey';

export const MEDIA_CONTENT_KEY_HEADER = 'x-media-key';
const CONTENT_KEY_RE = /^[a-z0-9._-]{4,160}$/i;

export function normalizeMediaContentKey(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  return CONTENT_KEY_RE.test(value) ? value : null;
}

export type CloudMediaMatch = 'match' | 'mismatch' | 'unknown';

/** 'unknown' when the server could not tell us (older file without a key, offline, no auth). */
export function compareMediaContentKey(serverKey: string | null | undefined, blobKey: string): CloudMediaMatch {
  const server = normalizeMediaContentKey(serverKey);
  if (!server || !blobKey) return 'unknown';
  return server === blobKey ? 'match' : 'mismatch';
}

export interface PublicMediaProbe {
  ok: boolean;
  contentKey: string | null;
  /** The server answered and holds nothing under this id (HTTP 404): the id is stale, not unknown. */
  missing?: boolean;
}

export interface PublicMediaTransport {
  /** HEAD /api/public-media/:id */
  probe(mediaId: string): Promise<PublicMediaProbe>;
  /** POST /api/public-media with these bytes; always stores a new media file. */
  upload(input: {
    blob: Blob;
    fileName: string;
    mimeType: string;
    contentKey: string;
  }): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }>;
}

export async function uploadPublicMediaWithContentCheck(
  transport: PublicMediaTransport,
  blob: Blob,
  fileName: string,
  mimeType?: string,
  preferredMediaId?: string
): Promise<{ mediaId: string; mimeType: string; sizeBytes: number }> {
  if (!blob || blob.size === 0) {
    throw new Error('Audio file is empty and cannot be saved.');
  }
  const resolvedName = (fileName || 'track.mp3').trim().slice(0, 240) || 'track.mp3';
  const normalized = ensurePlayableBlob(blob, mimeType || blob.type || undefined, resolvedName);
  const contentKey = await audioKey(normalized.blob);
  if (preferredMediaId) {
    let probed: PublicMediaProbe = { ok: false, contentKey: null };
    try {
      probed = await transport.probe(preferredMediaId);
    } catch {
      probed = { ok: false, contentKey: null };
    }
    if (probed.ok && compareMediaContentKey(probed.contentKey, contentKey) === 'match') {
      return {
        mediaId: preferredMediaId,
        mimeType: normalized.mimeType,
        sizeBytes: normalized.blob.size,
      };
    }
  }
  return transport.upload({
    blob: normalized.blob,
    fileName: resolvedName,
    mimeType: normalized.mimeType,
    contentKey,
  });
}
