const PLAYBACK_MIME_MAP = new Map<string, string>([
  ['audio/mp3', 'audio/mpeg'],
  ['audio/x-mp3', 'audio/mpeg'],
  ['audio/mpeg3', 'audio/mpeg'],
  ['audio/x-mpeg-3', 'audio/mpeg'],
  ['audio/x-mpeg', 'audio/mpeg'],
  ['audio/mpeg', 'audio/mpeg'],
  ['audio/wav', 'audio/wav'],
  ['audio/x-wav', 'audio/wav'],
  ['audio/wave', 'audio/wav'],
  ['audio/vnd.wave', 'audio/wav'],
  ['audio/mp4', 'audio/mp4'],
  ['audio/x-m4a', 'audio/mp4'],
  ['audio/m4a', 'audio/mp4'],
  ['audio/aac', 'audio/aac'],
  ['audio/x-aac', 'audio/aac'],
  ['audio/ogg', 'audio/ogg'],
  ['audio/flac', 'audio/flac'],
  ['audio/x-flac', 'audio/flac'],
  ['audio/webm', 'audio/webm'],
  ['video/mp4', 'video/mp4'],
  ['video/webm', 'video/webm'],
  ['video/quicktime', 'video/quicktime'],
]);

function inferMimeFromFileName(fileName?: string, preferVideo = false): string | null {
  const ext = (fileName || '').split('.').pop()?.trim().toLowerCase();
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
    case 'wave':
      return 'audio/wav';
    case 'm4a':
      return 'audio/mp4';
    case 'mp4':
      return preferVideo ? 'video/mp4' : 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'webm':
      return preferVideo ? 'video/webm' : 'audio/webm';
    case 'mov':
      return 'video/quicktime';
    default:
      return null;
  }
}

/**
 * Normalizes audio/video MIME strings to standard browser-playable values.
 * Most importantly maps non-standard `audio/mp3` to `audio/mpeg`, which prevents
 * HTMLAudioElement NotSupportedError failures across browsers.
 */
export function normalizePlaybackMime(
  rawMime?: string | null,
  fileName?: string,
  preferVideo = false
): string {
  const clean = (rawMime || '').split(';')[0].trim().toLowerCase();
  const mapped = PLAYBACK_MIME_MAP.get(clean);
  if (mapped) {
    if (mapped === 'audio/mp4' && preferVideo && fileName?.toLowerCase().endsWith('.mp4')) {
      return 'video/mp4';
    }
    return mapped;
  }

  const fromExt = inferMimeFromFileName(fileName, preferVideo || clean.startsWith('video/'));
  if (fromExt) return fromExt;

  if (clean.startsWith('audio/') || clean.startsWith('video/')) {
    return clean;
  }
  return preferVideo ? 'video/mp4' : 'audio/mpeg';
}

/**
 * Returns a Blob guaranteed to carry a browser-standard MIME type for playback
 * without copying bytes when the existing Blob type already matches.
 */
export function ensurePlayableBlob(
  blob: Blob,
  mimeHint?: string | null,
  fileName?: string,
  preferVideo = false
): { blob: Blob; mimeType: string } {
  const candidate = (blob.type || '').trim() || mimeHint || undefined;
  const resolved = normalizePlaybackMime(candidate, fileName, preferVideo);
  const currentClean = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (currentClean === resolved) {
    return { blob, mimeType: resolved };
  }
  return {
    blob: blob.slice(0, blob.size, resolved),
    mimeType: resolved,
  };
}
