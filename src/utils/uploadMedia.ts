/**
 * Song / video file intake, shared by the import dialog, Re-attach audio, the server and node:test
 * (no DOM, no network).
 *
 * Why uploads failed on phones:
 *   - Android file pickers often report an EMPTY type (or `application/octet-stream`) for .m4a,
 *     .opus, .aac, .amr, .3gp and downloaded files. With `accept="audio/*,video/*"` some pickers grey
 *     those files out; when they got through, the import sent an empty-typed .m4a as `audio/mpeg`, so
 *     Gemini was told "MP3" for AAC data and failed.
 *   - Gemini only reads WAV / MP3 / AIFF / AAC / OGG Vorbis / FLAC audio; .m4a / .mp4 / .webm / .opus
 *     were sometimes sent as-is and rejected.
 *   - Picking the same file again after an error did nothing (the input kept its value).
 *   - Decode failures surfaced as a raw "EncodingError: Unable to decode audio data".
 *
 * `classifyMediaFile` says up front whether a picked file can be used and how; `geminiAudioMime`
 * says whether the original bytes can go to Gemini (else the decoded WAV goes); `describeDecodeFailure`
 * turns decoder errors into a clear message.
 */

/**
 * "Browse all file types" fallback `accept`: the MIME families plus explicit extensions, so odd
 * downloads (AMR, MKA, 3GP…) can still be picked. The extension list makes Android open the Files
 * browser instead of the Gallery, so it is only used by the secondary fallback picker; the primary
 * import pickers use GALLERY_AUDIO_VIDEO_ACCEPT.
 */
export const MEDIA_FILE_ACCEPT = [
  'audio/*',
  'video/*',
  '.mp3',
  '.m4a',
  '.aac',
  '.wav',
  '.wave',
  '.ogg',
  '.oga',
  '.opus',
  '.flac',
  '.webm',
  '.weba',
  '.mp4',
  '.m4v',
  '.mov',
  '.3gp',
  '.3gpp',
  '.amr',
  '.aif',
  '.aiff',
  '.caf',
  '.mka',
  '.mkv',
].join(',');

/** Largest file the browser decodes in memory (a phone runs out of memory decoding more). */
export const MAX_MEDIA_FILE_BYTES = 400 * 1024 * 1024;

/**
 * Gallery-friendly file-input `accept` values. Android picks which apps to offer in the chooser
 * from this string: plain MIME families (`image/*`, `video/*`, `audio/*`) show the Gallery / Google
 * Photos picker next to Files, while extension lists (`.mp3`, `.m4a`…), single subtypes
 * (`image/jpeg,image/png,…`) or `image/gif` alone make the chooser fall back to the Files browser
 * and grey gallery items out. Keep these MIME-only and never add `capture` (that forces the camera).
 */
export const GALLERY_IMAGE_ACCEPT = 'image/*';
export const GALLERY_VIDEO_ACCEPT = 'video/*';
/** Photos or videos (background clips, covers): the gallery shows both. */
export const GALLERY_PHOTO_VIDEO_ACCEPT = 'image/*,video/*';
/** Moving backdrops: videos, GIFs and animated WebP / APNG (see movingBackdropKind). */
export const GALLERY_BACKDROP_ACCEPT = 'video/*,image/gif,image/webp,image/apng';
/** Song / video import and re-attach: audio and video families so gallery videos stay selectable. */
export const GALLERY_AUDIO_VIDEO_ACCEPT = 'audio/*,video/*';
/** True when an `accept` string lists MIME types only (no `.ext` tokens): Android keeps Gallery / Photos available. */
export function isMimeOnlyAccept(accept: string): boolean {
  const tokens = accept
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => /^[a-z0-9.+-]+\/(?:\*|[a-z0-9.+*-]+)$/i.test(t));
}

const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'wave', 'ogg', 'oga', 'opus', 'flac', 'weba', 'amr', 'aif', 'aiff', 'caf', 'mka', 'wma']);
const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', '3gp', '3gpp', 'mkv', 'avi']);
const NON_MEDIA_TYPE_RE = /^(?:image|text|font|model)\/|^application\/(?:pdf|json|zip|x-zip|msword|vnd\.|javascript|xml)/i;

export function fileExtension(name: string | undefined | null): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}

function cleanType(type: string | undefined | null): string {
  return String(type || '').split(';')[0].trim().toLowerCase();
}

export interface MediaFileCheck {
  ok: boolean;
  /** Audio track, or a video whose audio is extracted (and may be used as the backdrop). */
  kind: 'audio' | 'video' | null;
  /** A clear reason when not ok. */
  error?: string;
}

/**
 * Can this picked file be imported? Empty / odd MIME types (common on Android) fall back to the
 * extension; files with no usable type AND no known extension are still tried (the decoder decides)
 * unless their type says they are clearly not media.
 */
export function classifyMediaFile(file: { name?: string; type?: string; size?: number }): MediaFileCheck {
  const size = Number(file.size);
  const type = cleanType(file.type);
  const ext = fileExtension(file.name);
  if (!(size > 0)) {
    return { ok: false, kind: null, error: 'That file is empty (0 bytes). If it is in cloud storage, download it to the phone first, then pick it again.' };
  }
  if (size > MAX_MEDIA_FILE_BYTES) {
    return {
      ok: false,
      kind: null,
      error: `That file is ${(size / (1024 * 1024)).toFixed(0)} MB; the most this browser can decode is ${MAX_MEDIA_FILE_BYTES / (1024 * 1024)} MB. Trim it or pick the audio (MP3 / M4A) instead.`,
    };
  }
  if (type.startsWith('video/')) return { ok: true, kind: 'video' };
  if (type.startsWith('audio/')) return { ok: true, kind: 'audio' };
  if (VIDEO_EXT.has(ext)) return { ok: true, kind: ext === 'webm' && type.startsWith('audio/') ? 'audio' : 'video' };
  if (AUDIO_EXT.has(ext)) return { ok: true, kind: 'audio' };
  if (type && NON_MEDIA_TYPE_RE.test(type)) {
    return { ok: false, kind: null, error: `“${file.name || 'That file'}” is not a song or video (${type}). Pick an audio file (MP3, M4A, WAV…) or a video.` };
  }
  // Unknown / octet-stream with no known extension: let the decoder try (it reports clearly if it cannot).
  return { ok: true, kind: 'audio' };
}

/**
 * The MIME type to send Gemini the ORIGINAL bytes under, or null when the original must not be sent
 * (the decoded WAV goes instead). Gemini reads WAV, MP3, AIFF, AAC (ADTS), OGG Vorbis and FLAC.
 * Containers it does not list (.m4a / .mp4 / .webm / .opus / .amr / .3gp) return null.
 */
export function geminiAudioMime(type: string | undefined | null, fileName?: string | null): string | null {
  const t = cleanType(type);
  const ext = fileExtension(fileName);
  if (t.startsWith('video/')) return null;
  if (ext === 'opus' || /opus/.test(String(type || '').toLowerCase())) return null;
  switch (t) {
    case 'audio/mpeg':
    case 'audio/mp3':
    case 'audio/x-mp3':
    case 'audio/mpeg3':
    case 'audio/x-mpeg':
    case 'audio/x-mpeg-3':
      return ext && ext !== 'mp3' && ext !== 'mpga' && ext !== 'mpeg' ? null : 'audio/mp3';
    case 'audio/wav':
    case 'audio/x-wav':
    case 'audio/wave':
    case 'audio/vnd.wave':
      return 'audio/wav';
    case 'audio/aac':
    case 'audio/x-aac':
    case 'audio/aacp':
      return ext === 'm4a' || ext === 'mp4' ? null : 'audio/aac';
    case 'audio/ogg':
    case 'audio/vorbis':
      return 'audio/ogg';
    case 'audio/flac':
    case 'audio/x-flac':
      return 'audio/flac';
    case 'audio/aiff':
    case 'audio/x-aiff':
      return 'audio/aiff';
    case '':
    case 'application/octet-stream':
    case 'binary/octet-stream':
      break;
    default:
      return null;
  }
  switch (ext) {
    case 'mp3':
      return 'audio/mp3';
    case 'wav':
    case 'wave':
      return 'audio/wav';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'aif':
    case 'aiff':
      return 'audio/aiff';
    default:
      return null;
  }
}

/** A clear message for a file the browser could not decode. */
export function describeDecodeFailure(err: unknown, file: { name?: string; type?: string }): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err || '');
  const ext = fileExtension(file.name);
  const what = file.name ? `“${file.name}”` : 'This file';
  if (/QuotaExceeded|out of memory|allocation|RangeError|Array buffer allocation/i.test(raw)) {
    return `${what} is too large for this phone to decode in memory. Trim it, or pick a smaller MP3 / M4A of the song.`;
  }
  if (/NotReadable|NotFound|permission|SecurityError/i.test(raw)) {
    return `${what} could not be read. If it is in Google Drive or another cloud app, download it to the phone first, then pick it again.`;
  }
  if (ext === 'amr' || ext === '3gp' || ext === '3gpp' || ext === 'wma' || ext === 'caf') {
    return `${what} is in a format (${ext.toUpperCase()}) this browser cannot decode. Convert it to MP3 or M4A, or pick the original song file.`;
  }
  if (/no audio/i.test(raw)) return `${what} has no audio track.`;
  return `${what} could not be decoded as audio in this browser${raw ? ` (${raw.slice(0, 120)})` : ''}. Try an MP3, M4A or WAV of the song.`;
}

/**
 * The server's MIME for Gemini, from what the client said and the file name: anything Gemini cannot
 * read is labelled by its real container so the error is clear, and an empty type never turns an
 * .m4a into "MP3".
 */
export function serverAudioMime(rawMime: string | undefined | null, fileName: string | undefined | null): string {
  const g = geminiAudioMime(rawMime, fileName);
  if (g) return g;
  const t = cleanType(rawMime);
  const ext = fileExtension(fileName);
  if (t === 'audio/x-m4a' || t === 'audio/m4a' || t === 'audio/mp4' || ext === 'm4a') return 'audio/mp4';
  if (t === 'audio/webm' || ext === 'weba') return 'audio/webm';
  if (t.startsWith('audio/') || t.startsWith('video/')) return t;
  if (ext === 'mp4' || ext === 'm4v') return 'audio/mp4';
  if (ext === 'webm') return 'audio/webm';
  if (ext === 'opus') return 'audio/ogg';
  // Unknown: the client always sends decoded WAV in that case.
  return 'audio/wav';
}
