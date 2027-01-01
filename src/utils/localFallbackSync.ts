/**
 * Zero-quota local fallback alignment (pure, zero Node/DOM deps — safe for Vite and Node 22 ESM).
 *
 * Used only when every free Gemini model hits its rate limit (429) or times out, AND we still have
 * real lyrics from LRCLIB (human-synced LRC or plain), Shazam/Genius, user input, or a verbatim
 * draft transcript. Produces the same `{ lines, title, artist, album, genre, isIdentified }` shape
 * expected by `postProcessAlignedResult` and the client preview/timeline.
 */
import { parseSyncedLrc, repairAlignedLines, tokenizeLine } from './syncCore.ts';

export interface EnergyHintLite {
  firstActiveSec?: number;
  lastActiveSec?: number;
  vocalPhrases?: Array<{ start: number; end: number }>;
}

export interface LocalFallbackInput {
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  durationSec: number;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  energyHints?: EnergyHintLite | null;
}

export interface LocalFallbackWord {
  text: string;
  start: number;
  end: number;
}

export interface LocalFallbackLine {
  text: string;
  start: number;
  end: number;
  words: LocalFallbackWord[];
}

export interface LocalFallbackResult {
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  isIdentified: boolean;
  lines: LocalFallbackLine[];
  stageUsed: 'lrclib_synced_fallback' | 'local_energy_fallback';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function wordWeight(word: string): number {
  const letters = word.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '').length;
  return Math.max(1.5, Math.min(12, letters || word.length || 1));
}

function distributeWords(text: string, start: number, end: number): LocalFallbackWord[] {
  const tokens = tokenizeLine(text);
  if (tokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart + tokens.length * 0.08, end);
  const span = safeEnd - safeStart;
  const weights = tokens.map(wordWeight);
  const totalW = weights.reduce((a, b) => a + b, 0) || tokens.length;

  let cursor = safeStart;
  return tokens.map((token, i) => {
    const share = (weights[i] / totalW) * span;
    const wStart = cursor;
    const wEnd = i === tokens.length - 1 ? safeEnd : Math.min(safeEnd, wStart + share);
    cursor = wEnd;
    return {
      text: token,
      start: round3(wStart),
      end: round3(Math.max(wStart + 0.04, wEnd)),
    };
  });
}

function stripHeaderLines(raw: string): string[] {
  return String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter((l) => l.length > 0 && !/^(verse|chorus|bridge|intro|outro|pre-?chorus|hook|refrain|instrumental)(\s+\d+)?:?$/i.test(l));
}

function buildFromSyncedLrc(syncedLyrics: string, durationSec: number): LocalFallbackLine[] {
  const entries = parseSyncedLrc(syncedLyrics);
  if (entries.length === 0) return [];

  const rawLines: LocalFallbackLine[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const text = e.text.trim();
    if (!text) continue; // empty entry marks end of the previous line
    const tokens = tokenizeLine(text);
    if (tokens.length === 0) continue;

    const start = Math.max(0, Math.min(durationSec - 0.15, e.time));
    const nextEntry = entries[i + 1];
    const maxLineLen = Math.max(1.6, Math.min(9.5, tokens.length * 0.72));
    const rawEnd = nextEntry ? nextEntry.time - 0.04 : start + maxLineLen;
    const end = Math.max(start + Math.min(0.6, tokens.length * 0.15), Math.min(durationSec, Math.min(start + maxLineLen, rawEnd)));

    rawLines.push({
      text,
      start: round3(start),
      end: round3(end),
      words: distributeWords(text, start, end),
    });
  }

  if (rawLines.length === 0) return [];
  const { lines } = repairAlignedLines(rawLines, durationSec, { honestEnds: false });
  return lines.map((l) => ({
    text: l.text,
    start: l.start,
    end: l.end,
    words: l.words,
  }));
}

function buildFromPlainLyrics(plainLyrics: string, durationSec: number, energyHints?: EnergyHintLite | null): LocalFallbackLine[] {
  const texts = stripHeaderLines(plainLyrics);
  if (texts.length === 0) return [];

  const firstActive =
    typeof energyHints?.firstActiveSec === 'number' && Number.isFinite(energyHints.firstActiveSec)
      ? Math.max(0, Math.min(durationSec * 0.4, energyHints.firstActiveSec))
      : Math.min(2, durationSec * 0.05);
  const lastActive =
    typeof energyHints?.lastActiveSec === 'number' && Number.isFinite(energyHints.lastActiveSec) && energyHints.lastActiveSec > firstActive + 2
      ? Math.min(durationSec, energyHints.lastActiveSec)
      : Math.max(firstActive + 2, durationSec - Math.min(1.5, durationSec * 0.04));

  const span = Math.max(2, lastActive - firstActive);
  const weights = texts.map((t) => Math.max(2, tokenizeLine(t).length));
  const totalW = weights.reduce((a, b) => a + b, 0) || texts.length;

  const validPhrases = Array.isArray(energyHints?.vocalPhrases)
    ? energyHints!.vocalPhrases!.filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start + 0.3)
    : [];

  const rawLines: LocalFallbackLine[] = [];
  if (validPhrases.length === texts.length) {
    // 1:1 phrase match: snap every line directly onto its measured vocal phrase
    for (let i = 0; i < texts.length; i++) {
      const p = validPhrases[i];
      const start = Math.max(0, Math.min(durationSec - 0.15, p.start));
      const end = Math.max(start + 0.3, Math.min(durationSec, p.end));
      rawLines.push({
        text: texts[i],
        start: round3(start),
        end: round3(end),
        words: distributeWords(texts[i], start, end),
      });
    }
  } else {
    let cursor = firstActive;
    for (let i = 0; i < texts.length; i++) {
      const alloc = (weights[i] / totalW) * span;
      const gap = Math.min(0.18, alloc * 0.08);
      const start = cursor;
      const end = Math.min(lastActive, i === texts.length - 1 ? lastActive : start + Math.max(0.45, alloc - gap));
      cursor = i === texts.length - 1 ? lastActive : start + alloc;
      rawLines.push({
        text: texts[i],
        start: round3(start),
        end: round3(Math.max(start + 0.3, end)),
        words: distributeWords(texts[i], start, Math.max(start + 0.3, end)),
      });
    }
  }

  const { lines } = repairAlignedLines(rawLines, durationSec, { honestEnds: false });
  return lines.map((l) => ({
    text: l.text,
    start: l.start,
    end: l.end,
    words: l.words,
  }));
}

/**
 * Build a complete, playable lyric timing object without calling any LLM.
 * Prefers human-timed LRCLIB synced lyrics when available, else aligns plain lyrics
 * onto the measured active vocal span / vocal phrases.
 */
export function buildLocalFallbackAlignment(input: LocalFallbackInput): LocalFallbackResult | null {
  const durationSec = Math.max(1, Number(input.durationSec) || 180);
  const title = String(input.title || '').trim();
  const artist = String(input.artist || '').trim();
  const album = String(input.album || '').trim() || undefined;
  const genre = String(input.genre || '').trim() || undefined;

  if (input.syncedLyrics && input.syncedLyrics.trim()) {
    const lines = buildFromSyncedLrc(input.syncedLyrics, durationSec);
    if (lines.length > 0) {
      return {
        title,
        artist,
        ...(album ? { album } : {}),
        ...(genre ? { genre } : {}),
        isIdentified: Boolean(title),
        lines,
        stageUsed: 'lrclib_synced_fallback',
      };
    }
  }

  if (input.plainLyrics && input.plainLyrics.trim()) {
    const lines = buildFromPlainLyrics(input.plainLyrics, durationSec, input.energyHints);
    if (lines.length > 0) {
      return {
        title,
        artist,
        ...(album ? { album } : {}),
        ...(genre ? { genre } : {}),
        isIdentified: Boolean(title),
        lines,
        stageUsed: 'local_energy_fallback',
      };
    }
  }

  return null;
}

/** Safely parse the JSON `energyHints` form field sent by the browser. */
export function parseEnergyHintsLite(raw: string): EnergyHintLite | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as EnergyHintLite;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
