/**
 * Pure helpers for fast, intelligent song identification and live streamed
 * word-by-word lyric timing previews. No DOM or network dependencies so both
 * `server.ts`, React components, and `node:test` can share the exact same logic.
 */

export interface SongFileHint {
  title: string;
  artist: string;
}

export interface StreamedWordTiming {
  text: string;
  start: number;
  end: number;
}

export interface StreamedLyricLine {
  text: string;
  section?: string;
  start: number;
  end: number;
  words: StreamedWordTiming[];
}

export interface StreamedLyricPreview {
  lines: StreamedLyricLine[];
  wordsCount: number;
  title?: string;
  artist?: string;
}

export interface WordSyncProgressStats {
  linesDone: number;
  wordsDone: number;
  estimatedTotalLines: number;
  progressPct: number;
}

const NOISE_TAG_RE =
  /\[(?:official(?:\s+(?:music|lyric|audio))?(?:\s+video)?|lyrics?|audio|hd|4k|hq|mv|visualizer|clean|explicit|remaster(?:ed)?|sped\s*up|slowed(?:\s*\+\s*reverb)?|TikTok|prod\.?[^\]]*|feat\.?[^\]]*|ft\.?[^\]]*)\]|\((?:official(?:\s+(?:music|lyric|audio))?(?:\s+video)?|lyrics?|audio|hd|4k|hq|mv|visualizer|clean|explicit|remaster(?:ed)?|sped\s*up|slowed(?:\s*\+\s*reverb)?|TikTok|prod\.?[^)]*|with\s+lyrics|full\s+song|video)\)/gi;

const DOWNLOADER_PREFIX_RE =
  /^(?:snaptik(?:\.app|-dot-tech)?|ssstik|y2mate|yt1s|savefrom|spotifydown|spotdl|soundcloud|cobalt)[\s._-]+/i;

const TRACK_NUM_PREFIX_RE = /^\s*(?:\d{1,3}\s*[.)\-_]+\s*)/;

const HASH_SUFFIX_RE = /[\s_-]+[0-9a-f]{8,}(?:[\s_-]+[0-9a-f]{6,})*\s*$/i;

const BITRATE_SUFFIX_RE = /[\s_-]+(?:\d{2,3}kbps|flac|wav|mp3|m4a|320k|128k|256k)\s*$/i;

const GENERIC_TITLE_RE = /^(?:track|audio|song|music|video|clip|recording|voice\s*memo|download|file|untitled|img|vid|mov|tmp|part)\s*\d*$/i;

/**
 * Extracts a clean `{ title, artist }` hint from a raw audio/video filename.
 * Handles downloader prefixes (`SnapTik-dot-Tech-...`), track numbers, trailing
 * hashes, `(Official Audio)` / `[Lyrics]` tags, and `"Artist - Title"` splits.
 */
export function parseSongHintFromFileName(fileName: string): SongFileHint {
  if (!fileName || typeof fileName !== 'string') return { title: '', artist: '' };

  let cleaned = fileName
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(DOWNLOADER_PREFIX_RE, '')
    .replace(NOISE_TAG_RE, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  cleaned = cleaned
    .replace(HASH_SUFFIX_RE, '')
    .replace(BITRATE_SUFFIX_RE, '')
    .replace(TRACK_NUM_PREFIX_RE, '')
    .trim();

  // Ignore pure hex IDs / downloader UUIDs (e.g. "9c63c69a056118badeda3b32a0d55e30")
  if (!cleaned || /^[0-9a-f\s-]{12,}$/i.test(cleaned)) {
    return { title: '', artist: '' };
  }

  let artist = '';
  let title = cleaned;

  // Split common "Artist - Title" or "Artist — Title" patterns
  const sepMatch = /^(.{2,60}?)\s+[-\u2013\u2014]\s+(.{2,100})$/.exec(cleaned);
  if (sepMatch) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    if (left && right && !/^\d+$/.test(left)) {
      artist = left.replace(/\s*\((?:feat|ft)\.?\s*[^)]+\)\s*/gi, '').trim();
      title = right;
    }
  }

  // Strip trailing "(feat. X)" from title for cleaner search matching
  title = title
    .replace(/\s*\((?:feat|ft)\.?\s*[^)]+\)\s*$/gi, '')
    .replace(/\s+(?:feat|ft)\.?\s+[^-]+$/gi, '')
    .replace(/^["'\u201C\u201D]+|["'\u201C\u201D]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (GENERIC_TITLE_RE.test(title)) {
    return { title: '', artist: '' };
  }

  return {
    title: title.slice(0, 120),
    artist: artist.slice(0, 120),
  };
}

/**
 * Selects the most distinctive lines from a raw transcript for fast, accurate
 * web/lyrics search (skips ultra-short filler or repeated ad-lib lines).
 */
export function buildLyricsSyncSnippet(transcript: string, maxChars = 1200): string {
  if (!transcript || typeof transcript !== 'string') return '';
  const rawLines = transcript
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 2);

  if (rawLines.length === 0) return '';

  const seen = new Set<string>();
  const distinctive: string[] = [];
  let length = 0;

  // First pass: unique substantial lines (best search fingerprint)
  for (const line of rawLines) {
    const key = line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    const words = key.split(' ').filter(Boolean);
    if (words.length < 2 && rawLines.length > 4) continue;
    if (length + line.length + 1 > maxChars) break;
    seen.add(key);
    distinctive.push(line);
    length += line.length + 1;
  }

  if (distinctive.length > 0) return distinctive.join('\n');
  return rawLines.join('\n').slice(0, maxChars);
}

/**
 * Incrementally extracts completed lyric line objects (plus title/artist if already
 * streamed) from an incomplete JSON buffer during Gemini Stage 3 streaming.
 * Uses a fast brace-depth scanner inside the `"lines": [` array so it runs in O(n)
 * without failing on truncated trailing JSON.
 */
export function extractStreamedLyricLines(rawPartialJson: string): StreamedLyricPreview {
  const result: StreamedLyricPreview = { lines: [], wordsCount: 0 };
  if (!rawPartialJson || typeof rawPartialJson !== 'string') return result;

  // Grab title & artist if already closed in the streamed prefix
  const titleMatch = /"title"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(rawPartialJson);
  if (titleMatch?.[1]) {
    try {
      result.title = JSON.parse(`"${titleMatch[1]}"`) as string;
    } catch {
      result.title = titleMatch[1];
    }
  }
  const artistMatch = /"artist"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(rawPartialJson);
  if (artistMatch?.[1]) {
    try {
      result.artist = JSON.parse(`"${artistMatch[1]}"`) as string;
    } catch {
      result.artist = artistMatch[1];
    }
  }

  const linesKeyIdx = rawPartialJson.indexOf('"lines"');
  if (linesKeyIdx < 0) return result;
  const arrStart = rawPartialJson.indexOf('[', linesKeyIdx);
  if (arrStart < 0) return result;

  let i = arrStart + 1;
  const n = rawPartialJson.length;
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  while (i < n) {
    const ch = rawPartialJson[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        const candidate = rawPartialJson.slice(objStart, i + 1);
        objStart = -1;
        try {
          const parsed = JSON.parse(candidate) as {
            text?: unknown;
            section?: unknown;
            start?: unknown;
            end?: unknown;
            words?: unknown;
          };
          const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
          const start = Number(parsed.start);
          const end = Number(parsed.end);
          if (text && Number.isFinite(start) && Number.isFinite(end)) {
            const safeWords: StreamedWordTiming[] = [];
            if (Array.isArray(parsed.words)) {
              for (const w of parsed.words) {
                if (!w || typeof w !== 'object') continue;
                const wr = w as { text?: unknown; start?: unknown; end?: unknown };
                const wt = typeof wr.text === 'string' ? wr.text.trim() : '';
                const ws = Number(wr.start);
                const we = Number(wr.end);
                if (wt && Number.isFinite(ws) && Number.isFinite(we)) {
                  safeWords.push({ text: wt, start: Math.max(0, ws), end: Math.max(ws, we) });
                }
              }
            }
            if (safeWords.length === 0) {
              const parts = text.split(/\s+/).filter(Boolean);
              const span = Math.max(0.05, end - start) / Math.max(1, parts.length);
              parts.forEach((p, idx) => {
                safeWords.push({
                  text: p,
                  start: Math.max(0, start + idx * span),
                  end: Math.max(0, start + (idx + 1) * span),
                });
              });
            }
            result.lines.push({
              text,
              ...(typeof parsed.section === 'string' && parsed.section.trim()
                ? { section: parsed.section.trim() }
                : {}),
              start: Math.max(0, start),
              end: Math.max(start, end),
              words: safeWords,
            });
            result.wordsCount += safeWords.length;
          }
        } catch {
          // Skip malformed partial object and continue scanning
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
    i++;
  }

  return result;
}

/**
 * Computes normalized progress statistics for the Precision Word Timing progress bar.
 */
export function computeWordSyncStats(params: {
  linesDone: number;
  wordsDone: number;
  estimatedTotalLines: number;
  lastLineEndSec?: number;
  durationSec?: number;
  isComplete?: boolean;
}): WordSyncProgressStats {
  const linesDone = Math.max(0, Math.floor(params.linesDone || 0));
  const wordsDone = Math.max(0, Math.floor(params.wordsDone || 0));
  const estTotal = Math.max(linesDone || 1, Math.floor(params.estimatedTotalLines || 0));

  if (params.isComplete) {
    return { linesDone, wordsDone, estimatedTotalLines: estTotal, progressPct: 100 };
  }

  let ratio = linesDone / estTotal;
  if (
    typeof params.lastLineEndSec === 'number' &&
    Number.isFinite(params.lastLineEndSec) &&
    typeof params.durationSec === 'number' &&
    Number.isFinite(params.durationSec) &&
    params.durationSec > 1
  ) {
    const timeRatio = Math.max(0, Math.min(1, params.lastLineEndSec / params.durationSec));
    ratio = Math.max(ratio, timeRatio);
  }

  const pct = linesDone === 0 ? 4 : Math.max(6, Math.min(98, Math.round(ratio * 100)));
  return {
    linesDone,
    wordsDone,
    estimatedTotalLines: estTotal,
    progressPct: pct,
  };
}
