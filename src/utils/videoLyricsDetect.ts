/**
 * Pure decision & cleanup helpers for automatic on-screen video lyric detection.
 * Shared across server.ts (Node 22 native ESM), the browser client, and node:test.
 */

export interface DetectedVideoLyricLine {
  text: string;
  approxTimeSec: number;
}

export interface VideoLyricsDetectionResult {
  hasOnScreenLyrics: boolean;
  confidence: number;
  detectedTitle: string;
  detectedArtist: string;
  reason: string;
  lines: DetectedVideoLyricLine[];
  referenceText: string;
}

/**
 * Generates evenly distributed frame timestamps inside `[0.35, durationSec - 0.35]`.
 * Denser on short clips (every ~1.5–2.5s), capped at `maxFrames` on longer videos so
 * contact-sheet uploads stay small and fast.
 */
export function buildVideoSampleTimestamps(durationSec: number, maxFrames = 24): number[] {
  const dur = Number.isFinite(durationSec) ? Math.max(0.5, durationSec) : 30;
  const safeMax = Math.max(4, Math.min(40, Math.floor(maxFrames)));

  if (dur <= 2.5) {
    return [Number((dur * 0.25).toFixed(2)), Number((dur * 0.5).toFixed(2)), Number((dur * 0.75).toFixed(2))];
  }

  const start = Math.min(0.8, dur * 0.04);
  const end = Math.max(start + 0.5, dur - Math.min(0.8, dur * 0.04));
  const span = end - start;

  // Target ~1 frame per 2.2s for short videos, scaling smoothly up to safeMax
  const desired = Math.max(4, Math.min(safeMax, Math.ceil(dur / 2.2)));
  const out: number[] = [];
  for (let i = 0; i < desired; i++) {
    const t = desired === 1 ? start + span * 0.5 : start + (i / (desired - 1)) * span;
    out.push(Number(Math.min(dur, Math.max(0, t)).toFixed(2)));
  }
  return out;
}

const JUNK_LINE_RE =
  /^(?:@[a-z0-9._-]+|https?:\/\/\S+|\d{1,2}:\d{2}(?:\s*[/\-]\s*\d{1,2}:\d{2})?|like|follow|subscribe|share|comment|tiktok|instagram|youtube|capcut|made with .*|lyrics by .*|prod\.?\s*by .*)$/i;

function normKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Cleans OCR-extracted lines: trims whitespace, removes watermarks/handles/timestamps,
 * sorts by approximate timestamp, and deduplicates consecutive identical lines across
 * neighboring frames while keeping legitimate repeated choruses further apart.
 */
export function normalizeDetectedVideoLyrics(
  rawLines: Array<{ text?: unknown; approxTimeSec?: unknown }> | undefined,
  durationSec: number
): DetectedVideoLyricLine[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) return [];
  const safeDur = Math.max(1, Number.isFinite(durationSec) ? durationSec : 180);

  const cleaned: DetectedVideoLyricLine[] = [];
  for (const item of rawLines) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\u266A\u266B\u266C\u2669•·\-–—]+\s*|\s*[\u266A\u266B\u266C\u2669•·\-–—]+$/g, '')
      .trim()
      .slice(0, 180);

    if (text.length < 2) continue;
    if (JUNK_LINE_RE.test(text)) continue;
    if (!/[a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(text)) continue;

    const rawTime = Number(item.approxTimeSec);
    const approxTimeSec = Number.isFinite(rawTime)
      ? Number(Math.max(0, Math.min(safeDur, rawTime)).toFixed(2))
      : 0;

    cleaned.push({ text, approxTimeSec });
  }

  cleaned.sort((a, b) => a.approxTimeSec - b.approxTimeSec);

  const deduped: DetectedVideoLyricLine[] = [];
  for (const line of cleaned) {
    const key = normKey(line.text);
    if (!key) continue;
    const prev = deduped[deduped.length - 1];
    if (prev) {
      const prevKey = normKey(prev.text);
      // Merge identical lines seen in consecutive sample frames (within 10s)
      if (prevKey === key && Math.abs(line.approxTimeSec - prev.approxTimeSec) <= 10) {
        continue;
      }
      // If a later frame just revealed the rest of a line being typed on screen, keep the fuller version
      if (
        Math.abs(line.approxTimeSec - prev.approxTimeSec) <= 4 &&
        key.startsWith(prevKey) &&
        line.text.length > prev.text.length
      ) {
        deduped[deduped.length - 1] = line;
        continue;
      }
    }
    deduped.push(line);
  }

  return deduped.slice(0, 250);
}

/**
 * Decides whether detected on-screen text is truly usable lyric captions (rather than
 * a watermark, title card, or low-confidence noise).
 */
export function shouldUseVideoLyricsAsReference(result: {
  hasOnScreenLyrics?: boolean;
  confidence?: number;
  lines?: DetectedVideoLyricLine[];
}): boolean {
  if (!result || result.hasOnScreenLyrics !== true) return false;
  const conf = Number(result.confidence);
  if (Number.isFinite(conf) && conf < 0.45) return false;
  const lines = Array.isArray(result.lines) ? result.lines : [];
  if (lines.length === 0) return false;

  const totalWords = lines.reduce(
    (sum, ln) => sum + ln.text.split(/\s+/).filter(Boolean).length,
    0
  );
  // Require either >= 2 distinct lines or at least 5 words on a very short clip
  return lines.length >= 2 || totalWords >= 5;
}

/**
 * Formats detected video lyric lines into clean newline-separated reference text.
 */
export function formatVideoReferenceLyrics(lines: DetectedVideoLyricLine[]): string {
  return lines.map((l) => l.text.trim()).filter(Boolean).join('\n');
}

/**
 * Always prefers explicit user-pasted lyrics; otherwise uses confirmed video lyrics.
 */
export function resolveReferenceLyrics(params: {
  userExistingLyrics: string;
  videoDetection: VideoLyricsDetectionResult | null;
}): { lyrics: string; source: 'user' | 'video' | 'none' } {
  const userText = (params.userExistingLyrics || '').trim();
  if (userText.length > 0) {
    return { lyrics: userText, source: 'user' };
  }
  if (params.videoDetection && shouldUseVideoLyricsAsReference(params.videoDetection)) {
    const refText = params.videoDetection.referenceText || formatVideoReferenceLyrics(params.videoDetection.lines);
    if (refText.trim().length > 0) {
      return { lyrics: refText.trim(), source: 'video' };
    }
  }
  return { lyrics: '', source: 'none' };
}

/** Checks that a base64 image data URL is a safe, compact JPEG/WebP/PNG payload. */
export function parseSafeFrameDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:(image\/(?:jpeg|jpg|webp|png));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!m) return null;
  const mimeType = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
  const data = m[2].replace(/\s+/g, '');
  if (data.length < 100 || data.length > 2_000_000) return null;
  return { mimeType, data };
}
