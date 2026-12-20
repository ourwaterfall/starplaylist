import { lineSimilarity } from './syncCore';

export interface AudioEnergyHintsLike {
  firstActiveSec: number;
  lastActiveSec: number;
  silenceGaps: Array<{ start: number; end: number }>;
  energyOnsets: number[];
  vocalPhrases?: Array<{ start: number; end: number }>;
  onsetResolutionMs?: number;
}

export interface RawAlignedWord {
  text?: string;
  start?: number;
  end?: number;
}

export interface RawAlignedLine {
  text?: string;
  section?: string;
  start?: number;
  end?: number;
  words?: RawAlignedWord[];
}

export interface AudioChunkSpec {
  index: number;
  startSec: number;
  endSec: number;
  coreStartSec: number;
  coreEndSec: number;
  durationSec: number;
}

/**
 * Keep every individual multipart upload comfortably under reverse-proxy body limits
 * (Cloud Run / edge proxies drop or stall oversized uploads; staying <= 4 MB eliminates
 * proxy resets and "Failed to fetch" errors even on slower mobile connections).
 */
export const MAX_TRANSCRIBE_CHUNK_BYTES = 4 * 1024 * 1024;
/** Target chunk length for long audio so Gemini never truncates output tokens or stalls. */
export const DEFAULT_CHUNK_DURATION_SEC = 120;
/** Overlap on each boundary so words sung right at a split aren't cut in half. */
export const CHUNK_OVERLAP_SEC = 4;

/** 25x increase from the original 300-line limit. */
export const GENERATION_MAX_LINES = 7500;
/** 25x increase from the original 15,000-character reference lyrics limit. */
export const GENERATION_MAX_EXISTING_LYRICS_CHARS = 375_000;
/** 25x increase from the original 28 MB direct server upload cap (note: client chunks <= 6 MB). */
export const SERVER_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const COMPRESSED_AUDIO_EXTENSIONS = /\.(mp3|m4a|mp4|ogg|oga|opus|aac|webm)$/i;
const COMPRESSED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'audio/aac',
  'audio/webm',
]);

/**
 * Prefer uploading the user's original compressed audio file directly when it is
 * smaller than the decoded PCM WAV, under the safe chunk limit, and short enough
 * not to need multi-chunk splitting. Avoids inflating a 3 MB MP3 into a 12 MB WAV.
 */
export function shouldUseOriginalFileForUpload(params: {
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  extractedWavBytes: number;
  durationSec: number;
  maxBytes?: number;
  maxDurationSec?: number;
}): boolean {
  const maxBytes = params.maxBytes ?? MAX_TRANSCRIBE_CHUNK_BYTES;
  const maxDurationSec = params.maxDurationSec ?? Math.max(240, DEFAULT_CHUNK_DURATION_SEC + 60);
  if (params.durationSec > maxDurationSec) return false;
  if (params.fileSizeBytes <= 0 || params.fileSizeBytes > maxBytes) return false;
  if (params.fileSizeBytes >= params.extractedWavBytes * 0.92) return false;
  const cleanMime = (params.fileType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime.startsWith('video/')) return false;
  return COMPRESSED_AUDIO_MIMES.has(cleanMime) || COMPRESSED_AUDIO_EXTENSIONS.test(params.fileName || '');
}

/**
 * Splits audio into compact, slightly overlapping time chunks when the track is
 * long or its extracted WAV would exceed `maxChunkBytes`. Returns a single chunk
 * covering `[0, durationSec]` for normal-length songs.
 */
export function buildAudioChunks(params: {
  durationSec: number;
  estimatedWavBytes: number;
  maxChunkBytes?: number;
  maxChunkDurationSec?: number;
  overlapSec?: number;
}): AudioChunkSpec[] {
  const duration = Math.max(1, Number.isFinite(params.durationSec) ? params.durationSec : 1);
  const maxBytes = params.maxChunkBytes ?? MAX_TRANSCRIBE_CHUNK_BYTES;
  const maxDur = Math.max(20, params.maxChunkDurationSec ?? DEFAULT_CHUNK_DURATION_SEC);
  const overlap = Math.max(0, Math.min(8, params.overlapSec ?? CHUNK_OVERLAP_SEC));

  const bytesPerSec = params.estimatedWavBytes > 0 ? params.estimatedWavBytes / duration : 32000;
  const safeDurByBytes = Math.max(20, Math.floor((maxBytes * 0.92) / Math.max(1, bytesPerSec)));
  const chunkCoreSec = Math.min(maxDur, safeDurByBytes);

  if (duration <= chunkCoreSec + overlap * 1.5 && params.estimatedWavBytes <= maxBytes) {
    return [
      {
        index: 0,
        startSec: 0,
        endSec: duration,
        coreStartSec: 0,
        coreEndSec: duration,
        durationSec: duration,
      },
    ];
  }

  const chunks: AudioChunkSpec[] = [];
  let coreStart = 0;
  let idx = 0;
  while (coreStart < duration - 0.1) {
    const coreEnd = Math.min(duration, coreStart + chunkCoreSec);
    const startSec = idx === 0 ? 0 : Math.max(0, coreStart - overlap * 0.5);
    const endSec = coreEnd >= duration - 0.1 ? duration : Math.min(duration, coreEnd + overlap * 0.5);
    chunks.push({
      index: idx,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      coreStartSec: Number(coreStart.toFixed(3)),
      coreEndSec: Number(coreEnd.toFixed(3)),
      durationSec: Number((endSec - startSec).toFixed(3)),
    });
    if (coreEnd >= duration - 0.1) break;
    coreStart = coreEnd;
    idx += 1;
  }

  return chunks;
}

/** Shifts full-track energy hints into a chunk's local `[0, endSec - startSec]` timeline. */
export function sliceEnergyHintsForChunk(
  hints: AudioEnergyHintsLike | undefined,
  startSec: number,
  endSec: number
): AudioEnergyHintsLike | undefined {
  if (!hints) return undefined;
  const span = Math.max(0.5, endSec - startSec);
  const shiftClamp = (t: number) => Number(Math.max(0, Math.min(span, t - startSec)).toFixed(3));

  const vocalPhrases = (hints.vocalPhrases || [])
    .filter((p) => p.end > startSec && p.start < endSec)
    .map((p) => ({ start: shiftClamp(p.start), end: shiftClamp(p.end) }))
    .filter((p) => p.end - p.start >= 0.08);

  const silenceGaps = (hints.silenceGaps || [])
    .filter((g) => g.end > startSec && g.start < endSec)
    .map((g) => ({ start: Number(shiftClamp(g.start).toFixed(2)), end: Number(shiftClamp(g.end).toFixed(2)) }))
    .filter((g) => g.end - g.start >= 0.4);

  const energyOnsets = (hints.energyOnsets || [])
    .filter((t) => t >= startSec && t <= endSec)
    .map((t) => shiftClamp(t));

  return {
    firstActiveSec: shiftClamp(Math.max(startSec, hints.firstActiveSec)),
    lastActiveSec: shiftClamp(Math.min(endSec, hints.lastActiveSec)),
    silenceGaps,
    energyOnsets,
    vocalPhrases,
    onsetResolutionMs: hints.onsetResolutionMs,
  };
}

function normalizeComparableText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function comparableTokens(text: string): string[] {
  return normalizeComparableText(text).split(' ').filter(Boolean);
}

/**
 * True when two lines from neighbouring chunks are the same sung line: they start within 2.5 s
 * (or mostly overlap in time) and their words are equal, one is the start or end of the other
 * (a line cut by a chunk edge), or they are near-identical (minor mishearing).
 */
export function isSeamDuplicate(
  a: { text: string; start: number; end: number },
  b: { text: string; start: number; end: number }
): boolean {
  const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const shorter = Math.max(0.01, Math.min(a.end - a.start, b.end - b.start));
  const closeInTime = Math.abs(a.start - b.start) < 2.5 || overlap >= shorter * 0.5;
  if (!closeInTime) return false;
  const ta = comparableTokens(a.text);
  const tb = comparableTokens(b.text);
  if (ta.length === 0 || tb.length === 0) return false;
  if (ta.join(' ') === tb.join(' ')) return true;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length >= 2) {
    const head = long.slice(0, short.length).join(' ');
    const tail = long.slice(long.length - short.length).join(' ');
    if (head === short.join(' ') || tail === short.join(' ')) return true;
  }
  return lineSimilarity(a.text, b.text) >= 0.75;
}

/**
 * Merges chunked transcription results onto the global timeline, keeping lines
 * inside each chunk's core window and removing duplicate overlap lines.
 */
export function mergeChunkTranscriptionLines(
  chunkOutputs: Array<{ chunk: AudioChunkSpec; lines: RawAlignedLine[] }>,
  totalDurationSec: number,
  maxLines = GENERATION_MAX_LINES
): RawAlignedLine[] {
  const safeDuration = Math.max(1, Number.isFinite(totalDurationSec) ? totalDurationSec : 1);
  const merged: Array<{
    text: string;
    section?: string;
    start: number;
    end: number;
    words?: Array<{ text: string; start: number; end: number }>;
  }> = [];

  // Index in `merged` where each chunk's own lines begin: a line can only be a seam duplicate of
  // a line from an EARLIER chunk. Two lines of the same chunk are two sung lines, even when the
  // words repeat ("I want it" / "I want it, I want it" in a hook).
  let prevChunk: AudioChunkSpec | null = null;
  for (const { chunk, lines } of chunkOutputs) {
    const offset = chunk.startSec;
    const chunkFirstIdx = merged.length;
    // The audio both chunks heard (with a little slack for lines cut at the edge).
    const seamLo = chunk.startSec - 1;
    const seamHi = prevChunk ? prevChunk.endSec + 1 : -Infinity;
    let lastLocalEnd = 0;
    for (const raw of lines || []) {
      const text = String(raw.text || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      let localStart = Number(raw.start);
      let localEnd = Number(raw.end);
      // A line with no usable time is still a sung line: put it right after the previous one.
      if (!Number.isFinite(localStart)) localStart = lastLocalEnd + 0.05;
      if (!Number.isFinite(localEnd) || localEnd <= localStart) localEnd = localStart + Math.max(0.8, text.split(' ').length * 0.3);
      lastLocalEnd = localEnd;

      const globalStart = Math.max(0, Math.min(safeDuration - 0.1, localStart + offset));
      const globalEnd = Math.max(globalStart + 0.15, Math.min(safeDuration, localEnd + offset));
      const midpoint = (globalStart + globalEnd) * 0.5;

      // Prefer the owning chunk for lines sitting in an overlap zone.
      if (chunk.index > 0 && midpoint < chunk.coreStartSec - 0.25) continue;
      if (chunk.coreEndSec < safeDuration - 0.1 && midpoint > chunk.coreEndSec + 0.25) continue;

      // The same sung line heard by both chunks at a seam (often cut short by one chunk's edge):
      // keep one copy, preferring the more complete wording.
      let dupIdx = -1;
      const inSeam = chunk.index > 0 && globalStart <= seamHi && globalEnd >= seamLo;
      for (let m = chunkFirstIdx - 1; inSeam && m >= 0 && m >= chunkFirstIdx - 6; m--) {
        if (merged[m].end < seamLo - 2) break;
        if (isSeamDuplicate(merged[m], { text, start: globalStart, end: globalEnd })) {
          dupIdx = m;
          break;
        }
      }
      const isLongerThanDup = dupIdx >= 0 && comparableTokens(text).length > comparableTokens(merged[dupIdx].text).length;
      if (dupIdx >= 0 && !isLongerThanDup) continue;

      const words = Array.isArray(raw.words)
        ? raw.words
            .map((w) => {
              const ws = Number(w.start);
              const we = Number(w.end);
              // A word without a time keeps NaN (not stacked on the line start, where it would be
              // crushed to nothing); the normaliser places it between its timed neighbours.
              return {
                text: String(w.text || '').trim(),
                start: Number.isFinite(ws) ? Number(Math.max(globalStart, Math.min(globalEnd, ws + offset)).toFixed(3)) : NaN,
                end: Number.isFinite(we) ? Number(Math.max(globalStart, Math.min(globalEnd, we + offset)).toFixed(3)) : NaN,
              };
            })
            .filter((w) => w.text.length > 0)
        : undefined;

      const entry = {
        text,
        ...(raw.section ? { section: String(raw.section).trim() } : {}),
        start: Number(globalStart.toFixed(3)),
        end: Number(globalEnd.toFixed(3)),
        words: words && words.length > 0 ? words : undefined,
      };
      if (dupIdx >= 0) merged[dupIdx] = entry;
      else merged.push(entry);
    }
    prevChunk = chunk;
  }

  merged.sort((a, b) => a.start - b.start);
  return merged.slice(0, maxLines);
}

/**
 * Splits multi-line text into clean sung lyric lines (preserving real text verbatim).
 */
export function splitTranscriptIntoLines(text: string, maxLines = GENERATION_MAX_LINES): string[] {
  const cleaned = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\[[^\]]{1,24}\]\s*/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length > 0 && !/^(?:\[.*\]|\(.*instrumental.*\))$/i.test(line));
  return cleaned.slice(0, maxLines);
}

function approxSyllableWeight(word: string): number {
  const c = word.toLowerCase().replace(/[^a-z]/g, '');
  if (c.length <= 3) return 1.1;
  const g = c.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, g ? g.length : 1) * 1.1 + Math.min(8, c.length) * 0.12;
}

/**
 * Aligns REAL lyric text (either user-provided or returned by Gemini's verbatim
 * audio transcription pass) onto detected vocal-band phrases/duration when the
 * model's JSON timing pass omits lines. Never invents or fakes lyrics.
 */
export function alignPlainTextToAudioHints(params: {
  text: string;
  durationSec: number;
  vocalPhrases?: Array<{ start: number; end: number }>;
  energyOnsets?: number[];
  firstActiveSec?: number;
  lastActiveSec?: number;
  maxLines?: number;
}): RawAlignedLine[] {
  const lines = splitTranscriptIntoLines(params.text, params.maxLines ?? GENERATION_MAX_LINES);
  if (lines.length === 0) return [];

  const duration = Math.max(1, Number.isFinite(params.durationSec) ? params.durationSec : 180);
  const phrases = (params.vocalPhrases || [])
    .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end - p.start >= 0.2)
    .sort((a, b) => a.start - b.start);

  const windowStart =
    phrases.length > 0
      ? Math.max(0, Math.min(duration - 0.5, phrases[0].start))
      : Math.max(0, Math.min(duration * 0.25, Number(params.firstActiveSec) || 0));
  const windowEnd =
    phrases.length > 0
      ? Math.max(windowStart + 0.5, Math.min(duration, phrases[phrases.length - 1].end))
      : Math.max(windowStart + 0.5, Math.min(duration, Number(params.lastActiveSec) || duration));

  const weights = lines.map((line) => {
    const words = line.split(/\s+/).filter(Boolean);
    return Math.max(1, words.reduce((sum, w) => sum + approxSyllableWeight(w), 0));
  });
  const totalWeight = weights.reduce((s, w) => s + w, 0) || lines.length;
  const totalSpan = Math.max(0.5, windowEnd - windowStart);

  // If phrase count closely matches line count, map directly to vocal phrase windows
  const useDirectPhrases = phrases.length >= lines.length && phrases.length <= lines.length * 2.5;

  let cursor = windowStart;
  return lines.map((line, i) => {
    let start: number;
    let end: number;
    if (useDirectPhrases) {
      const pIdx = Math.min(phrases.length - 1, Math.floor((i * phrases.length) / lines.length));
      const pNext = Math.min(phrases.length - 1, Math.floor(((i + 1) * phrases.length) / lines.length) - 1);
      start = Math.max(cursor, phrases[pIdx].start);
      end = Math.max(start + 0.2, phrases[Math.max(pIdx, pNext)].end);
    } else {
      const share = (weights[i] / totalWeight) * totalSpan;
      start = cursor;
      end = i === lines.length - 1 ? windowEnd : Math.min(windowEnd, start + share);
    }
    start = Number(Math.max(0, Math.min(duration - 0.15, start)).toFixed(3));
    end = Number(Math.max(start + 0.15, Math.min(duration, end)).toFixed(3));
    cursor = end;

    const tokens = line.split(/\s+/).filter(Boolean);
    const wWeights = tokens.map((t) => approxSyllableWeight(t));
    const wTotal = wWeights.reduce((s, x) => s + x, 0) || 1;
    let wCursor = start;
    const span = Math.max(0.15, end - start);
    const words = tokens.map((tok, wIdx) => {
      const ws = Number(wCursor.toFixed(3));
      const we =
        wIdx === tokens.length - 1
          ? end
          : Number(Math.min(end - 0.01, Math.max(ws + 0.02, wCursor + (wWeights[wIdx] / wTotal) * span)).toFixed(3));
      wCursor = we;
      return { text: tok, start: ws, end: we };
    });

    return { text: line, start, end, words };
  });
}

/** Detects browser fetch/network disconnect errors (e.g. Chrome "Failed to fetch"). */
export function isNetworkFetchError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return false;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed|econnreset|socket hang up|body stream/i.test(
    msg
  );
}

/** Detects transient HTTP status codes worth retrying with backoff. */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** Converts low-level network errors into clear, actionable user-facing copy. */
export function formatFetchErrorMessage(err: unknown, context = 'transcription service'): string {
  if (isNetworkFetchError(err)) {
    return `Could not reach the ${context} (the connection dropped or timed out). Please check your connection and try again — long files are automatically split into smaller chunks.`;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.trim() || `Unable to reach the ${context}. Please try again.`;
}
