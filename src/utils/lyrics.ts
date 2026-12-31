import { normalizeThemeId } from '../theme/accentThemes';
import { lineLayoutText } from './wordFinisher';
import { cleanLyricLinesBrackets } from './lyricClean';
import { dropTranslationLines } from './lyricLanguage';
import { knownStyleId, packStyleSettingsForCloud, presetDefaults, resolveStyleId } from './styleSettings';
import { normalizeAudioKey } from './audioIdentity';
import { FRACTAL_WARP_V2_DEFAULTS } from './fractalWarpV2';
import type {
  AspectRatio,
  LyricAnimationStyle,
  LyricLine,
  LyricProject,
  LyricStyleConfig,
  LyricWord,
  PublicSong,
  SavedStylePreset,
  TextCaseMode,
  UserPreferences,
  WatermarkMotionBlurDirection,
  WatermarkMode,
  WatermarkPosition,
} from '../types/studio';

export const MAX_LYRIC_LINES = 7500;
export const MAX_WORDS_PER_LINE = 1000;
export const MAX_LINE_TEXT_LENGTH = 8000;
export const CLOUD_MAX_LYRIC_LINES = 300;
export const CLOUD_MAX_WORDS_PER_LINE = 40;
export const CLOUD_MAX_LINE_TEXT_LENGTH = 320;
export const MAX_WAVEFORM_PEAKS = 240;
export const MAX_ID_LENGTH = 128;
export const MAX_TITLE_LENGTH = 160;
export const MAX_ARTIST_LENGTH = 160;
export const MAX_LANGUAGE_LENGTH = 64;
export const MAX_FILENAME_LENGTH = 240;

export function createSafeId(prefix = 'id'): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'id';
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${cleanPrefix}_${ts}_${rand}`.slice(0, MAX_ID_LENGTH);
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function formatTimecode(seconds: number, includeMs = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!includeMs) return base;
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${base}.${tenths}`;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const normalizedMs = ms === 1000 ? 999 : ms;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(normalizedMs).padStart(3, '0')}`;
}

export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(',', '.');
}

export function formatLrcTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function countSyllables(word: string): number {
  const cleaned = word.toLowerCase().replace(/[^a-z\u00C0-\u024F]/g, '');
  if (!cleaned) return 1;
  if (cleaned.length <= 3) return 1;
  const trimmed = cleaned.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy\u00C0-\u024F]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function distributeWordsProportionally(
  text: string,
  start: number,
  end: number
): LyricWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart + 0.12, end);
  const span = safeEnd - safeStart;

  const weights = tokens.map((word) => {
    const cleaned = word.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '');
    const syllables = countSyllables(word);
    const pauseBonus = /[,;:.!?—-]$/.test(word) ? 0.55 : 0;
    return Math.max(0.9, syllables * 1.15 + cleaned.length * 0.18 + pauseBonus);
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  let cursor = safeStart;
  return tokens.map((word, index) => {
    const share = (weights[index] / totalWeight) * span;
    const wordStart = Number(cursor.toFixed(3));
    const wordEnd = index === tokens.length - 1 ? Number(safeEnd.toFixed(3)) : Number((cursor + share).toFixed(3));
    cursor += share;
    return {
      text: word,
      start: wordStart,
      end: Math.max(wordStart + 0.02, wordEnd),
    };
  });
}

export function snapLinesToAudioOnsets(
  lines: LyricLine[],
  onsets: number[],
  durationSec: number,
  maxSnapSec = 0.12,
  vocalPhrases?: Array<{ start: number; end: number }>
): LyricLine[] {
  if ((!onsets || onsets.length === 0) && (!vocalPhrases || vocalPhrases.length === 0)) {
    return lines;
  }
  if (lines.length === 0) return lines;

  const sortedOnsets = [...(onsets || [])].filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const phraseStarts = (vocalPhrases || []).map((p) => p.start).filter((t) => Number.isFinite(t));
  const phraseEnds = (vocalPhrases || []).map((p) => p.end).filter((t) => Number.isFinite(t));
  const startCandidates = [...sortedOnsets, ...phraseStarts].sort((a, b) => a - b);
  const wordSnapSec = Math.min(0.07, maxSnapSec * 0.65);

  let prevEnd = 0;
  return lines.map((line, idx) => {
    const nextLineStart = idx < lines.length - 1 ? lines[idx + 1].start : durationSec;

    // 1. Snap line start to nearest vocal onset or phrase start
    let nextStart = line.start;
    let bestStartDist = maxSnapSec + 0.0001;
    for (const cand of startCandidates) {
      if (cand < prevEnd || cand >= line.end - 0.15) continue;
      const d = Math.abs(cand - line.start);
      if (d < bestStartDist) {
        bestStartDist = d;
        nextStart = cand;
      }
    }
    nextStart = Number(
      clamp(nextStart, prevEnd, Math.max(prevEnd, Math.min(durationSec - 0.2, line.end - 0.2))).toFixed(3)
    );
    if (Math.abs(nextStart - line.start) < 0.015) {
      nextStart = line.start;
    }

    // 2. Optionally tighten line end to nearby vocal phrase drop
    let nextEnd = line.end;
    if (phraseEnds.length > 0) {
      let bestEndDist = 0.1201;
      for (const pe of phraseEnds) {
        if (pe <= nextStart + 0.2 || pe > Math.min(durationSec, nextLineStart)) continue;
        const d = Math.abs(pe - line.end);
        if (d < bestEndDist) {
          bestEndDist = d;
          nextEnd = pe;
        }
      }
      nextEnd = Number(clamp(nextEnd, nextStart + 0.18, Math.min(durationSec, nextLineStart)).toFixed(3));
      if (Math.abs(nextEnd - line.end) < 0.02) {
        nextEnd = line.end;
      }
    }

    // 3. Snap word starts strictly within [nextStart, nextEnd]
    const rawWords = line.words || [];
    let newWords = rawWords;
    if (rawWords.length > 0) {
      const adjustedWords = rawWords.map((w) => ({ ...w }));
      let cursor = nextStart;
      for (let wIdx = 0; wIdx < adjustedWords.length; wIdx++) {
        const w = adjustedWords[wIdx];
        if (wIdx === 0) {
          const ws = nextStart;
          const maxWe = adjustedWords.length > 1 ? Math.max(ws + 0.03, adjustedWords[1].start) : nextEnd;
          const we = Number(clamp(w.end, ws + 0.03, Math.min(nextEnd, maxWe)).toFixed(3));
          adjustedWords[wIdx] = { ...w, start: ws, end: we };
          cursor = we;
          continue;
        }

        let targetStart = Math.max(cursor, w.start);
        if (sortedOnsets.length > 0) {
          const prevW = adjustedWords[wIdx - 1];
          // Allow pulling slightly back into the tail of the previous packed word if it stays >= 0.06s
          const minAllowedStart = Math.min(cursor, prevW.start + 0.06);
          const maxAllowedStart =
            wIdx < adjustedWords.length - 1
              ? Math.min(nextEnd - 0.05, adjustedWords[wIdx + 1].start - 0.03)
              : nextEnd - 0.03;

          let bestWordDist = wordSnapSec + 0.0001;
          let snappedW = targetStart;
          let didSnap = false;
          for (const o of sortedOnsets) {
            if (o < minAllowedStart || o > maxAllowedStart) continue;
            const d = Math.abs(o - w.start);
            if (d < bestWordDist) {
              bestWordDist = d;
              snappedW = o;
              didSnap = true;
            }
          }
          if (didSnap && Math.abs(snappedW - w.start) >= 0.015) {
            targetStart = Number(snappedW.toFixed(3));
            if (targetStart < prevW.end) {
              adjustedWords[wIdx - 1] = { ...prevW, end: targetStart };
              cursor = targetStart;
            }
          }
        }

        const ws = Number(clamp(targetStart, cursor, Math.max(cursor, nextEnd - 0.03)).toFixed(3));
        const rawEnd = wIdx === adjustedWords.length - 1 ? nextEnd : Math.max(ws + 0.03, w.end);
        const we = Number(clamp(rawEnd, ws + 0.03, nextEnd).toFixed(3));
        adjustedWords[wIdx] = { ...w, start: ws, end: we };
        cursor = we;
      }
      newWords = adjustedWords;
    }

    prevEnd = nextEnd;
    if (nextStart === line.start && nextEnd === line.end && newWords === rawWords) {
      return line;
    }
    return { ...line, start: nextStart, end: nextEnd, words: newWords };
  });
}

export function normalizeWordTimings(
  text: string,
  start: number,
  end: number,
  rawWords?: Array<{ text?: string; start?: number; end?: number; backing?: boolean }>
): LyricWord[] {
  const safeStart = Number(Math.max(0, start).toFixed(3));
  const safeEnd = Number(Math.max(safeStart + 0.12, end).toFixed(3));

  if (!Array.isArray(rawWords) || rawWords.length === 0) {
    return distributeWordsProportionally(text, safeStart, safeEnd);
  }

  const valid = rawWords
    .map((w) => ({
      text: String(w?.text ?? '').trim(),
      start: Number(w?.start),
      end: Number(w?.end),
      backing: w?.backing === true,
    }))
    .filter((w) => w.text.length > 0 && Number.isFinite(w.start) && Number.isFinite(w.end));

  if (valid.length === 0) {
    return distributeWordsProportionally(text, safeStart, safeEnd);
  }

  let cursor = safeStart;
  const normalized: LyricWord[] = valid.map((w, idx) => {
    const clampedStart = clamp(Math.max(cursor, w.start), safeStart, safeEnd - 0.02);
    const fallbackEnd = idx === valid.length - 1 ? safeEnd : clampedStart + 0.18;
    const clampedEnd = clamp(Math.max(clampedStart + 0.02, w.end), clampedStart + 0.02, safeEnd);
    cursor = Number.isFinite(clampedEnd) ? clampedEnd : fallbackEnd;
    return {
      text: w.text,
      start: Number(clampedStart.toFixed(3)),
      end: Number(Math.max(clampedStart + 0.02, clampedEnd).toFixed(3)),
      ...(w.backing ? { backing: true } : {}),
    };
  });

  return normalized;
}

function parseFiniteTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export interface RawLyricLineInput {
  id?: string;
  text?: string;
  section?: string;
  locked?: boolean;
  heard?: boolean;
  translation?: string;
  translationLang?: string;
  start?: number | string;
  end?: number | string;
  startSec?: number | string;
  endSec?: number | string;
  words?: Array<{ text?: string; start?: number | string; end?: number | string; startSec?: number | string; endSec?: number | string; backing?: boolean }>;
}

export function normalizeLyricLines(
  rawLines: RawLyricLineInput[],
  durationSec: number
): LyricLine[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) return [];

  const parsedLines = rawLines
    .slice(0, MAX_LYRIC_LINES)
    .map((line, index) => {
      const startVal = parseFiniteTime(line?.start) ?? parseFiniteTime(line?.startSec);
      const endVal = parseFiniteTime(line?.end) ?? parseFiniteTime(line?.endSec);
      const start = Math.max(0, startVal ?? index * 3);
      const end = endVal !== null && endVal > start ? endVal : start + 2.8;
      const rawWords = Array.isArray(line?.words)
        ? line.words.map((w) => ({
            text: w?.text,
            start: parseFiniteTime(w?.start) ?? parseFiniteTime(w?.startSec) ?? NaN,
            end: parseFiniteTime(w?.end) ?? parseFiniteTime(w?.endSec) ?? NaN,
            ...(w?.backing === true ? { backing: true } : {}),
          }))
        : undefined;
      return {
        id: line?.id && /^[a-zA-Z0-9_-]{1,128}$/.test(String(line.id)) ? String(line.id) : createSafeId(`ln${index}`),
        text: String(line?.text ?? '').trim().slice(0, MAX_LINE_TEXT_LENGTH),
        section: line?.section ? String(line.section).trim().slice(0, 48) : undefined,
        locked: line?.locked === true,
        heard: line?.heard === true,
        translation: typeof line?.translation === 'string' && line.translation.trim() ? String(line.translation).trim().slice(0, MAX_LINE_TEXT_LENGTH) : undefined,
        translationLang: typeof line?.translationLang === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(line.translationLang) ? String(line.translationLang) : undefined,
        start,
        end,
        words: rawWords,
      };
    })
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.start - b.start);

  if (parsedLines.length === 0) return [];

  // Never crush real lyrics into 0..1s when a caller passes durationSec = 0 / missing / NaN
  const maxRawEnd = parsedLines.reduce((acc, l) => Math.max(acc, l.end), 0);
  const inputDuration = Number.isFinite(durationSec) && durationSec > 1 ? durationSec : 0;
  const safeDuration = inputDuration > 0
    ? Math.max(1, inputDuration)
    : Math.max(180, maxRawEnd + 0.5);

  let prevEnd = 0;
  return parsedLines.map((line, idx) => {
    const start = Number(clamp(Math.max(prevEnd, line.start), 0, Math.max(0, safeDuration - 0.15)).toFixed(3));
    const nextRawStart = idx < parsedLines.length - 1 ? parsedLines[idx + 1].start : safeDuration;
    const minEnd = start + 0.25;
    let end = clamp(line.end, minEnd, safeDuration);
    if (idx < parsedLines.length - 1 && nextRawStart > minEnd && end > nextRawStart) {
      end = nextRawStart;
    }
    end = Number(Math.max(start + 0.15, end).toFixed(3));
    prevEnd = end;

    return {
      id: line.id,
      text: line.text,
      ...(line.section ? { section: line.section } : {}),
      ...(line.locked ? { locked: true } : {}),
      ...(line.heard ? { heard: true } : {}),
      ...(line.translation && line.translationLang ? { translation: line.translation, translationLang: line.translationLang } : {}),
      start,
      end,
      words: normalizeWordTimings(line.text, start, end, line.words),
    };
  });
}

/**
 * Defensive load-time sanitizer for lyrics coming from Firestore, localStorage, or public songs.
 * Preserves every valid line's real span even when the saved durationSec is 0 or shorter than the lyrics.
 */
export function sanitizeLoadedLyricLines(rawLyrics: unknown, durationSecHint?: number): LyricLine[] {
  if (!Array.isArray(rawLyrics) || rawLyrics.length === 0) return [];
  const entries = rawLyrics.filter((item): item is RawLyricLineInput => Boolean(item && typeof item === 'object'));
  if (entries.length === 0) return [];

  let maxRawEnd = 0;
  for (const item of entries) {
    const s = parseFiniteTime(item.start) ?? parseFiniteTime(item.startSec) ?? 0;
    const e = parseFiniteTime(item.end) ?? parseFiniteTime(item.endSec) ?? (s + 2.8);
    if (Number.isFinite(e) && e <= 7200) maxRawEnd = Math.max(maxRawEnd, e);
  }
  const hint = typeof durationSecHint === 'number' && Number.isFinite(durationSecHint) && durationSecHint > 1
    ? durationSecHint
    : 0;
  const effectiveDuration = Math.max(hint, maxRawEnd, 1);
  // saved projects from before clean lyrics: no brackets / tags once loaded (lyricClean.ts)
  const cleaned = cleanLyricLinesBrackets(normalizeLyricLines(entries, effectiveDuration));
  // projects imported before 2026-12-28 can hold translation lines of other lines (an English song with
  // squeezed / echoed Chinese lines): removed on load; genuine mixed-language lines stay (lyricLanguage.ts)
  const kept = dropTranslationLines(cleaned);
  return kept.dropped && kept.lines.length ? kept.lines : cleaned;
}

/** Effective track duration that never truncates valid lyric lines. */
export function computeEffectiveDurationSec(durationSec: number | undefined, lyrics: LyricLine[] | undefined): number {
  const safeBase = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  let maxLyricEnd = 0;
  if (Array.isArray(lyrics)) {
    for (const line of lyrics) {
      if (line && Number.isFinite(line.end) && line.end <= 7200) {
        maxLyricEnd = Math.max(maxLyricEnd, line.end);
      }
    }
  }
  return Math.max(safeBase, maxLyricEnd, 0);
}

function normalizeMatchKey(val: string | undefined): string {
  return (val || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Finds a matching public song with valid lyrics by publicSongId, mediaId, sourceFileName, or title+artist. */
export function findMatchingPublicSongWithLyrics(
  project: Pick<LyricProject, 'publicSongId' | 'mediaId'> & Partial<Pick<LyricProject, 'sourceFileName' | 'title' | 'artist'>>,
  publicSongs: PublicSong[]
): PublicSong | null {
  if (!Array.isArray(publicSongs) || publicSongs.length === 0) return null;
  if (project.publicSongId) {
    const byId = publicSongs.find(
      (s) => s.id === project.publicSongId && Array.isArray(s.lyrics) && s.lyrics.length > 0
    );
    if (byId) return byId;
  }
  if (project.mediaId) {
    const byMedia = publicSongs.find(
      (s) => s.mediaId === project.mediaId && Array.isArray(s.lyrics) && s.lyrics.length > 0
    );
    if (byMedia) return byMedia;
  }
  const projFile = normalizeMatchKey(project.sourceFileName);
  if (projFile.length >= 4) {
    const byFile = publicSongs.find(
      (s) => Array.isArray(s.lyrics) && s.lyrics.length > 0 && normalizeMatchKey(s.sourceFileName) === projFile
    );
    if (byFile) return byFile;
  }
  const projTitle = normalizeMatchKey(project.title);
  if (projTitle && projTitle !== 'untitled track' && projTitle.length >= 2) {
    const projArtist = normalizeMatchKey(project.artist);
    const byTitleArtist = publicSongs.find((s) => {
      if (!Array.isArray(s.lyrics) || s.lyrics.length === 0) return false;
      if (normalizeMatchKey(s.title) !== projTitle) return false;
      const songArtist = normalizeMatchKey(s.artist);
      if (!projArtist || projArtist === 'unknown artist' || !songArtist || songArtist === 'unknown artist') {
        return true;
      }
      return songArtist === projArtist;
    });
    if (byTitleArtist) return byTitleArtist;
  }
  return null;
}

/**
 * Automatically recovers missing lyrics (and missing duration/waveform) for a project
 * from its linked or matching-media public song while keeping the user's own private settings untouched.
 */
export function restoreProjectLyricsIfMissing<T extends LyricProject>(
  project: T,
  publicSongs: PublicSong[]
): { project: T; restored: boolean } {
  if (Array.isArray(project.lyrics) && project.lyrics.length > 0) {
    return { project, restored: false };
  }
  const match = findMatchingPublicSongWithLyrics(project, publicSongs);
  if (!match) {
    return { project, restored: false };
  }
  const safeLyrics = sanitizeLoadedLyricLines(match.lyrics, Math.max(project.durationSec || 0, match.durationSec || 0));
  if (safeLyrics.length === 0) {
    return { project, restored: false };
  }
  const nextDuration = computeEffectiveDurationSec(
    Math.max(project.durationSec || 0, match.durationSec || 0),
    safeLyrics
  );
  const nextPeaks =
    Array.isArray(project.waveformPeaks) && project.waveformPeaks.length > 0
      ? project.waveformPeaks
      : Array.isArray(match.waveformPeaks)
        ? [...match.waveformPeaks]
        : [];

  return {
    project: {
      ...project,
      lyrics: safeLyrics,
      durationSec: nextDuration || project.durationSec,
      waveformPeaks: nextPeaks,
      ...(!project.publicSongId ? { publicSongId: match.id } : {}),
    },
    restored: true,
  };
}

/**
 * Merges incoming project data over a fallback snapshot without accidentally replacing
 * populated lyrics with an empty array (e.g., from a stale cloud write or partial reload).
 */
export function mergeProjectPreservingLyrics(
  incoming: LyricProject,
  fallback: LyricProject | undefined,
  options?: { allowEmptyIncoming?: boolean }
): LyricProject {
  if (!fallback) return incoming;
  const incomingLyrics = Array.isArray(incoming.lyrics) ? incoming.lyrics : [];
  const fallbackLyrics = Array.isArray(fallback.lyrics) ? fallback.lyrics : [];
  const preserveFallback =
    !options?.allowEmptyIncoming && incomingLyrics.length === 0 && fallbackLyrics.length > 0;
  const resolvedLyrics = preserveFallback ? fallbackLyrics : incomingLyrics;
  const resolvedDuration = computeEffectiveDurationSec(
    Math.max(incoming.durationSec || 0, preserveFallback ? fallback.durationSec || 0 : 0),
    resolvedLyrics
  );
  const resolvedPeaks =
    Array.isArray(incoming.waveformPeaks) && incoming.waveformPeaks.length > 0
      ? incoming.waveformPeaks
      : Array.isArray(fallback.waveformPeaks)
        ? fallback.waveformPeaks
        : [];
  return {
    ...incoming,
    lyrics: resolvedLyrics,
    durationSec: resolvedDuration || incoming.durationSec || fallback.durationSec || 0,
    waveformPeaks: resolvedPeaks,
  };
}

export function applyTimingOffset(timeSec: number, offsetMs: number): number {
  const safeTime = Number.isFinite(timeSec) ? timeSec : 0;
  const safeOffset = Number.isFinite(offsetMs) ? offsetMs : 0;
  return Math.max(0, safeTime - safeOffset / 1000);
}

export interface ActiveLyricMatch {
  lineIndex: number;
  line: LyricLine | null;
  wordIndex: number;
  wordProgress: number; // 0..1 within active word
  lineProgress: number; // 0..1 within active line
  isInGap: boolean;
}

export function findActiveLyric(
  lines: LyricLine[],
  currentTimeSec: number,
  offsetMs = 0
): ActiveLyricMatch {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { lineIndex: -1, line: null, wordIndex: -1, wordProgress: 0, lineProgress: 0, isInGap: true };
  }

  const adjusted = applyTimingOffset(currentTimeSec, offsetMs);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !Number.isFinite(line.start) || !Number.isFinite(line.end)) continue;
    const lineStart = line.start;
    const lineEnd = Math.max(lineStart, line.end);
    if (adjusted >= lineStart && adjusted <= lineEnd) {
      const span = Math.max(0.05, lineEnd - lineStart);
      const lineProgress = clamp((adjusted - lineStart) / span, 0, 1);

      let wordIndex = -1;
      let wordProgress = 0;
      const words = Array.isArray(line.words) ? line.words : [];
      for (let w = 0; w < words.length; w++) {
        const word = words[w];
        if (!word || !Number.isFinite(word.start) || !Number.isFinite(word.end)) continue;
        if (adjusted >= word.start && adjusted <= word.end) {
          wordIndex = w;
          wordProgress = clamp((adjusted - word.start) / Math.max(0.02, word.end - word.start), 0, 1);
          break;
        }
        if (adjusted > word.end) {
          wordIndex = w;
          wordProgress = 1;
        }
      }

      return { lineIndex: i, line, wordIndex, wordProgress, lineProgress, isInGap: false };
    }
  }

  // Return nearest previous line index for quiet context while marking gap
  let prevIdx = -1;
  let prevEnd = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line && Number.isFinite(line.end) && line.end < adjusted && line.end >= prevEnd) {
      prevEnd = line.end;
      prevIdx = i;
    }
  }
  return { lineIndex: prevIdx, line: null, wordIndex: -1, wordProgress: 0, lineProgress: 0, isInGap: true };
}

export function applyTextCase(text: string, mode: TextCaseMode): string {
  switch (mode) {
    case 'upper':
      return text.toUpperCase();
    case 'lower':
      return text.toLowerCase();
    case 'title':
      return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
    default:
      return text;
  }
}

export function computeGlobalWordIndex(
  lines: LyricLine[],
  lineIndex: number,
  wordIndex: number
): number {
  if (lineIndex < 0) return 0;
  let total = 0;
  for (let i = 0; i < lineIndex && i < lines.length; i++) {
    const wc = lines[i].words?.length || lines[i].text.trim().split(/\s+/).filter(Boolean).length || 1;
    total += wc;
  }
  return total + Math.max(0, wordIndex);
}

export function computeBlackFlashAlpha(
  elapsedSec: number,
  enabled: boolean,
  intensityPct: number,
  speedPct: number
): number {
  if (!enabled || intensityPct <= 0 || elapsedSec < 0) return 0;
  const clampedSpeed = clamp(speedPct, 10, 100);
  const clampedIntensity = clamp(intensityPct, 0, 100);
  // Punchy shutter flash: razor-fast at high speed (0.03s), dramatic dip at low speed (0.24s)
  const decaySec = 0.03 + (1 - clampedSpeed / 100) * 0.21;
  if (elapsedSec >= decaySec) return 0;
  const progress = Math.max(0, 1 - elapsedSec / decaySec);
  return Math.min(0.98, (clampedIntensity / 100) * Math.pow(progress, 1.25));
}

/**
 * Punchy continuous dark flash pulse (strobe or beat-synced).
 * Scales from gentle breathing (0.6 Hz) up to rapid high-energy strobe (8.0 Hz)
 * with a tight cosine attack and smooth release so it hits hard without frame tearing.
 * Returns opacity in [0, 0.98] for a solid #000000 overlay frame.
 */
export function computeContinuousFlashAlpha(
  timeSec: number,
  enabled: boolean,
  intensityPct: number,
  speedPct: number,
  mode: 'strobe' | 'beat',
  bpm = 0
): number {
  if (!enabled || intensityPct <= 0 || timeSec < 0) return 0;
  const clampedIntensity = clamp(intensityPct, 0, 100) / 100;
  const clampedSpeed = clamp(speedPct, 10, 100);

  let periodSec: number;
  if (mode === 'beat') {
    const safeBpm = bpm >= 55 && bpm <= 220 ? bpm : 112;
    const baseBeat = 60 / safeBpm;
    // Speed scales beat subdivision from every 2 beats down to quarter-beats
    const mult = clampedSpeed >= 85 ? 0.25 : clampedSpeed >= 60 ? 0.5 : clampedSpeed >= 35 ? 1 : 2;
    periodSec = baseBeat * mult;
  } else {
    // Wide high-energy strobe range: 0.6 pulses/sec at 10% up to 8.0 pulses/sec at 100%
    const flashesPerSec = 0.6 + ((clampedSpeed - 10) / 90) * 7.4;
    periodSec = 1 / flashesPerSec;
  }

  // Wrap smoothly inside [0, 1)
  const rawPhase = ((timeSec % periodSec) + periodSec) % periodSec;
  const phase = rawPhase / periodSec;

  const duty = mode === 'strobe' ? 0.68 : 0.58;
  if (phase >= duty) return 0;

  const u = phase / duty; // 0..1 inside pulse
  const peakPos = mode === 'strobe' ? 0.24 : 0.28; // Tight fast attack, silky eased release
  let envelope: number;
  if (u <= peakPos) {
    const t = u / peakPos;
    envelope = 0.5 - 0.5 * Math.cos(Math.PI * t);
  } else {
    const t = (u - peakPos) / (1 - peakPos);
    const cosDown = 0.5 + 0.5 * Math.cos(Math.PI * t);
    envelope = Math.pow(cosDown, 1.25);
  }

  return Math.min(0.98, clampedIntensity * (mode === 'strobe' ? 1.0 : 0.96) * envelope);
}

/** Shutter the dark flash is averaged over (s): 1/60 s = a 180° shutter at 30 fps. */
export const FLASH_SHUTTER_SEC = 1 / 60;

/**
 * Dark flash strength at `timeSec`, averaged over FLASH_SHUTTER_SEC centred on it (same arguments
 * as computeContinuousFlashAlpha), like a camera's motion blur: fast strobes ramp smoothly from
 * frame to frame instead of stepping. Continuous in time, never above the un-averaged peak.
 */
export function shutteredFlashAlpha(
  timeSec: number,
  enabled: boolean,
  intensityPct: number,
  speedPct: number,
  mode: 'strobe' | 'beat',
  bpm = 0
): number {
  if (!enabled || !(intensityPct > 0) || !Number.isFinite(timeSec)) return 0;
  const n = 7;
  let sum = 0;
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1) - 0.5;
    const w = 1 - Math.abs(u) * 1.2;
    sum += w * computeContinuousFlashAlpha(Math.max(0, timeSec + u * FLASH_SHUTTER_SEC), enabled, intensityPct, speedPct, mode, bpm);
    wsum += w;
  }
  return Math.min(0.98, sum / wsum);
}

function seededInt(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/**
 * Deterministic watermark schedule:
 * In 'random' mode, walks cumulative steps of 1..6 lines starting at line 0
 * so the watermark consistently appears every 1-6 lines with zero frame flicker.
 */
export function shouldShowWatermark(
  mode: WatermarkMode,
  isBigWordLine: boolean,
  lineIndex: number,
  everyLines = 1
): boolean {
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  if (mode === 'big') return isBigWordLine;
  if (mode === 'normal') return !isBigWordLine;
  if (lineIndex < 0) return false;
  if (mode === 'every') return lineIndex % Math.round(clamp(everyLines, 1, 6)) === 0;

  let trigger = 0;
  let stepCount = 0;
  while (trigger <= lineIndex && stepCount < 500) {
    if (trigger === lineIndex) return true;
    const gap = 1 + (seededInt(trigger + 17) % 6); // 1..6 lines
    trigger += gap;
    stepCount++;
  }
  return false;
}

export interface MotionBlurSample {
  offsetX: number;
  offsetY: number;
  alpha: number;
}

export function computeMotionBlurTrail(params: {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  intensity: number;
  blend: number;
  direction: WatermarkMotionBlurDirection;
  samples: number;
}): MotionBlurSample[] {
  const { fromX, fromY, toX, toY, direction } = params;
  const sampleCount = Math.round(clamp(params.samples, 1, 6));
  const intensity = clamp(params.intensity, 0, 100) / 100;
  const blend = clamp(params.blend, 0, 100) / 100;
  if (intensity === 0 || blend === 0) return [];

  const dx = (toX - fromX) * intensity;
  const dy = (toY - fromY) * intensity;
  const signs = direction === 'both' ? [-1, 1] : direction === 'backward' ? [-1] : [1];
  return signs.flatMap((sign) =>
    Array.from({ length: sampleCount }, (_, index) => {
      const progress = (index + 1) / (sampleCount + 1);
      return {
        offsetX: dx * progress * sign,
        offsetY: dy * progress * sign,
        alpha: (blend * (1 - progress * 0.55)) / (sampleCount * signs.length),
      };
    })
  );
}

export function resolveWatermarkPosition(
  requested: WatermarkPosition,
  mode: WatermarkMode,
  lineIndex: number
): Exclude<WatermarkPosition, 'near-auto'> {
  if (requested !== 'near-auto') return requested;
  if (mode === 'random') {
    const pick = seededInt(Math.max(0, lineIndex) * 31 + 7) % 2;
    return pick === 0 ? 'above' : 'below';
  }
  return Math.max(0, lineIndex) % 2 === 0 ? 'below' : 'above';
}

/**
 * Single uniform font size for ALL big words regardless of word length.
 * Depends solely on canvas geometry, the user's Big words slider, and whether
 * the bottom symbol occupies lower frame space.
 */
export function computeUniformBigWordPx(
  width: number,
  height: number,
  bigWordSizePct: number,
  hasSymbol: boolean
): number {
  const pct = clamp(bigWordSizePct, 35, 100) / 100;
  const uniformRef = hasSymbol
    ? Math.min(width * 0.42, height * 0.62)
    : Math.min(width * 0.44, height * 0.66);
  // 0.44 at 35%, 0.62 at 74%, 0.74 at 100% — bold, balanced, identical for every word
  const factor = 0.28 + pct * 0.46;
  return Math.max(36, Math.round(uniformRef * factor));
}

export type WatermarkAnchor =
  | 'top-left-hug'
  | 'top-center-hug'
  | 'top-right-hug'
  | 'bottom-left-hug'
  | 'bottom-center-hug'
  | 'bottom-right-hug';

export interface WatermarkInkBounds {
  centerX: number;
  centerY: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface WatermarkSpawnLayout {
  anchor: WatermarkAnchor;
  x: number;
  y: number;
  textAlign: 'left' | 'center' | 'right';
  alphaFactor: number;
  scale: number;
}

function seededUnit(seed: number): number {
  return (seededInt(seed) % 10000) / 10000;
}

function pickAnchorFromPool(pool: readonly WatermarkAnchor[], spawnSeed: number): WatermarkAnchor {
  const idx = seededInt(spawnSeed * 43 + 19) % pool.length;
  if (pool.length > 1) {
    const prevIdx = seededInt((spawnSeed - 1) * 43 + 19) % pool.length;
    if (idx === prevIdx) {
      return pool[(idx + 1) % pool.length];
    }
  }
  return pool[idx];
}

export interface BoxedNarrowWordPlacement {
  text: string;
  x: number;
  y: number;
  width: number;
}

export interface BoxedNarrowLayoutResult {
  fontPx: number;
  items: BoxedNarrowWordPlacement[];
  inkBox: WatermarkInkBounds;
}

/**
 * Solves optimal font size, tight wrapping, and flush-left / full-justified
 * word coordinates inside a centered square bounding frame ("Narrow Box" style).
 */
export function computeBoxedNarrowLayout(params: {
  words: string[];
  boxLeft: number;
  boxCenterY: number;
  boxSize: number;
  lineSpacing: number;
  measureWidth: (text: string, fontPx: number) => number;
}): BoxedNarrowLayoutResult {
  const { words, boxLeft, boxCenterY, boxSize, lineSpacing, measureWidth } = params;
  const safeWords = words.filter(Boolean);
  if (safeWords.length === 0) {
    return {
      fontPx: Math.max(18, Math.round(boxSize * 0.2)),
      items: [],
      inkBox: {
        centerX: boxLeft + boxSize / 2,
        centerY: boxCenterY,
        left: boxLeft,
        right: boxLeft + boxSize,
        top: boxCenterY - boxSize * 0.2,
        bottom: boxCenterY + boxSize * 0.2,
      },
    };
  }

  const lineMult = clamp(lineSpacing || 1.06, 0.94, 1.28);
  const minPx = Math.max(14, Math.round(boxSize * 0.085));
  const maxPx = Math.max(
    minPx + 4,
    Math.round(boxSize * (safeWords.length === 1 ? 0.34 : safeWords.length <= 3 ? 0.26 : 0.22))
  );

  const packRowsAt = (px: number) => {
    const minSpace = px * 0.22;
    const rows: Array<Array<{ text: string; width: number }>> = [];
    let row: Array<{ text: string; width: number }> = [];
    let rowW = 0;
    let maxRowW = 0;

    for (const text of safeWords) {
      const w = Math.max(1, measureWidth(text, px));
      const addW = row.length === 0 ? w : minSpace + w;
      if (row.length > 0 && rowW + addW > boxSize) {
        maxRowW = Math.max(maxRowW, rowW);
        rows.push(row);
        row = [{ text, width: w }];
        rowW = w;
      } else {
        row.push({ text, width: w });
        rowW += addW;
      }
    }
    if (row.length > 0) {
      maxRowW = Math.max(maxRowW, rowW);
      rows.push(row);
    }

    const step = px * lineMult;
    const totalH = (rows.length - 1) * step + px;
    const fits = maxRowW <= boxSize * 1.005 && totalH <= boxSize * 0.96;
    return { rows, step, totalH, fits };
  };

  let lo = minPx;
  let hi = maxPx;
  let bestPx = minPx;
  for (let iter = 0; iter < 14 && lo <= hi; iter++) {
    const mid = Math.round((lo + hi) / 2);
    const attempt = packRowsAt(mid);
    if (attempt.fits) {
      bestPx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const finalPack = packRowsAt(bestPx);
  const startY = boxCenterY - ((finalPack.rows.length - 1) * finalPack.step) / 2;
  const items: BoxedNarrowWordPlacement[] = [];
  let minInkX = Infinity;
  let maxInkX = -Infinity;
  let minInkY = Infinity;
  let maxInkY = -Infinity;

  finalPack.rows.forEach((row, rIdx) => {
    const cy = startY + rIdx * finalPack.step;
    minInkY = Math.min(minInkY, cy - bestPx * 0.48);
    maxInkY = Math.max(maxInkY, cy + bestPx * 0.48);

    if (row.length === 1) {
      const item = row[0];
      items.push({ text: item.text, x: boxLeft, y: cy, width: item.width });
      minInkX = Math.min(minInkX, boxLeft);
      maxInkX = Math.max(maxInkX, boxLeft + item.width);
    } else {
      const totalWordsW = row.reduce((acc, w) => acc + w.width, 0);
      const justifyGap = Math.max(bestPx * 0.16, (boxSize - totalWordsW) / (row.length - 1));
      let cursorX = boxLeft;
      for (const item of row) {
        items.push({ text: item.text, x: cursorX, y: cy, width: item.width });
        minInkX = Math.min(minInkX, cursorX);
        maxInkX = Math.max(maxInkX, cursorX + item.width);
        cursorX += item.width + justifyGap;
      }
    }
  });

  if (!Number.isFinite(minInkX)) {
    minInkX = boxLeft;
    maxInkX = boxLeft + boxSize;
    minInkY = boxCenterY - bestPx * 0.5;
    maxInkY = boxCenterY + bestPx * 0.5;
  }

  return {
    fontPx: bestPx,
    items,
    inkBox: {
      centerX: (minInkX + maxInkX) / 2,
      centerY: (minInkY + maxInkY) / 2,
      left: minInkX,
      right: maxInkX,
      top: minInkY,
      bottom: maxInkY,
    },
  };
}

/**
 * Computes a tight above/below placement hugging close to the active lyric ink bounds
 * with a smooth 4-direction entrance slide (left, right, up, or down) that can be toggled off.
 */
export function computeWatermarkSpawnLayout(params: {
  width: number;
  height: number;
  wmPx: number;
  wmWidth: number;
  requestedPosition: WatermarkPosition;
  lineIndex: number;
  wordIndex: number;
  isBigWordLine: boolean;
  inkBox: WatermarkInkBounds;
  hasSymbol: boolean;
  spawnElapsedSec: number;
  spawnDurationSec: number;
  motionEnabled?: boolean;
  motionIntensity?: number;
}): WatermarkSpawnLayout {
  const {
    width,
    height,
    wmPx,
    wmWidth,
    requestedPosition,
    lineIndex,
    wordIndex,
    isBigWordLine,
    inkBox,
    hasSymbol,
    spawnElapsedSec,
    spawnDurationSec,
    motionEnabled = true,
    motionIntensity: requestedMotionIntensity = 100,
  } = params;
  const motionIntensity = clamp(requestedMotionIntensity, 0, 100) / 100;

  const scaleFactor = Math.min(width, height) / 720;
  const spawnSeed = Math.max(0, lineIndex) * 131 + (isBigWordLine ? Math.max(0, wordIndex) * 17 + 7 : 3);
  const gap = Math.max(4, Math.round(wmPx * 0.24));
  const halfH = wmPx * 0.5;
  const safePadX = width * 0.036;
  const safePadY = height * 0.04;
  const safeBottom = hasSymbol ? height * 0.84 : height - safePadY;

  let anchor: WatermarkAnchor;
  switch (requestedPosition) {
    case 'top-left':
      anchor = 'top-left-hug';
      break;
    case 'top-right':
      anchor = 'top-right-hug';
      break;
    case 'bottom-left':
      anchor = 'bottom-left-hug';
      break;
    case 'bottom-right':
      anchor = 'bottom-right-hug';
      break;
    case 'above':
      anchor = pickAnchorFromPool(['top-left-hug', 'top-center-hug', 'top-right-hug'], spawnSeed);
      break;
    case 'below':
      anchor = pickAnchorFromPool(['bottom-left-hug', 'bottom-center-hug', 'bottom-right-hug'], spawnSeed);
      break;
    case 'near-auto':
    default: {
      const pool: WatermarkAnchor[] = [
        'top-left-hug',
        'top-center-hug',
        'top-right-hug',
        'bottom-left-hug',
        'bottom-center-hug',
        'bottom-right-hug',
      ];
      anchor = pickAnchorFromPool(pool, spawnSeed);
      break;
    }
  }

  const inkW = Math.max(24, inkBox.right - inkBox.left);
  const hJitterUnit = seededUnit(spawnSeed * 71 + 11) * 2 - 1; // -1..1
  const maxJitterX = Math.min(width * 0.055, Math.max(8 * scaleFactor, inkW * 0.12));
  const jitterX = hJitterUnit * maxJitterX;

  let x = inkBox.centerX;
  let y = inkBox.bottom + gap + halfH;
  let textAlign: 'left' | 'center' | 'right' = 'center';
  const isTopAnchor = anchor.startsWith('top-');

  switch (anchor) {
    case 'top-left-hug':
      textAlign = 'left';
      x = inkBox.left + jitterX * 0.45;
      y = inkBox.top - gap - halfH;
      break;
    case 'top-center-hug':
      textAlign = 'center';
      x = inkBox.centerX + jitterX;
      y = inkBox.top - gap - halfH;
      break;
    case 'top-right-hug':
      textAlign = 'right';
      x = inkBox.right + jitterX * 0.45;
      y = inkBox.top - gap - halfH;
      break;
    case 'bottom-left-hug':
      textAlign = 'left';
      x = inkBox.left + jitterX * 0.45;
      y = inkBox.bottom + gap + halfH;
      break;
    case 'bottom-center-hug':
      textAlign = 'center';
      x = inkBox.centerX + jitterX;
      y = inkBox.bottom + gap + halfH;
      break;
    case 'bottom-right-hug':
      textAlign = 'right';
      x = inkBox.right + jitterX * 0.45;
      y = inkBox.bottom + gap + halfH;
      break;
  }

  let alphaFactor = 1;
  const scale = 1;

  if (motionEnabled) {
    const safeDur = Math.max(0.25, spawnDurationSec);
    const elapsed = Math.max(0, spawnElapsedSec);
    const enterT = clamp(elapsed / Math.min(0.28, safeDur * 0.45), 0, 1);
    const enterEase = 1 - Math.pow(1 - enterT, 3);
    const exitWindow = safeDur > 0.48 ? 0.14 : 0;
    const exitFactor =
      exitWindow > 0 && elapsed > safeDur - exitWindow
        ? clamp((safeDur - elapsed) / exitWindow, 0, 1)
        : 1;

    const progress = clamp(elapsed / safeDur, 0, 1);
    const dirs = isTopAnchor
      ? (['left', 'right', 'down', 'left', 'right'] as const)
      : (['left', 'right', 'up', 'left', 'right'] as const);
    const slideDir = dirs[seededInt(spawnSeed * 29 + 7) % dirs.length];
    const enterShift = (1 - enterEase) * (12 * scaleFactor) * motionIntensity;
    const glideDrift = (progress - 0.5) * (6 * scaleFactor) * motionIntensity;

    switch (slideDir) {
      case 'left':
        x += enterShift - glideDrift;
        break;
      case 'right':
        x += -enterShift + glideDrift;
        break;
      case 'up':
        y += enterShift - glideDrift;
        break;
      case 'down':
        y += -enterShift + glideDrift;
        break;
    }

    alphaFactor = clamp(enterEase * exitFactor, 0, 1);
  }

  // Clamp cleanly inside safe canvas boundaries and keep watermark close above/below inkBox
  const minX =
    textAlign === 'left'
      ? safePadX
      : textAlign === 'center'
        ? safePadX + wmWidth / 2
        : safePadX + wmWidth;
  const maxX =
    textAlign === 'left'
      ? width - safePadX - wmWidth
      : textAlign === 'center'
        ? width - safePadX - wmWidth / 2
        : width - safePadX;

  x = minX <= maxX ? clamp(x, minX, maxX) : width / 2;
  const minSafeY = safePadY + halfH;
  const maxSafeY = Math.max(minSafeY, safeBottom - halfH * 0.5);
  const clearance = Math.max(2, Math.round(wmPx * 0.1));
  if (isTopAnchor) {
    const ceiling = Math.max(minSafeY, inkBox.top - clearance - halfH);
    y = clamp(y, minSafeY, ceiling);
  } else {
    const floor = Math.min(maxSafeY, inkBox.bottom + clearance + halfH);
    y = clamp(y, floor, maxSafeY);
  }

  return {
    anchor,
    x,
    y,
    textAlign,
    alphaFactor,
    scale,
  };
}

export function splitLyricLine(line: LyricLine, splitTimeSec?: number): [LyricLine, LyricLine] {
  const words = line.text.trim().split(/\s+/).filter(Boolean);
  const midWord = Math.max(1, Math.floor(words.length / 2));
  const firstText = words.slice(0, midWord).join(' ') || line.text;
  const secondText = words.slice(midWord).join(' ') || '…';
  const defaultMid = line.start + (line.end - line.start) / 2;
  const splitAt = Number(clamp(splitTimeSec ?? defaultMid, line.start + 0.15, line.end - 0.15).toFixed(3));

  const first: LyricLine = {
    id: line.id,
    text: firstText,
    ...(line.section ? { section: line.section } : {}),
    start: line.start,
    end: splitAt,
    words: distributeWordsProportionally(firstText, line.start, splitAt),
  };
  const second: LyricLine = {
    id: createSafeId('ln'),
    text: secondText,
    ...(line.section ? { section: line.section } : {}),
    start: splitAt,
    end: line.end,
    words: distributeWordsProportionally(secondText, splitAt, line.end),
  };
  return [first, second];
}

export function mergeLyricLines(a: LyricLine, b: LyricLine): LyricLine {
  const mergedText = `${a.text.trim()} ${b.text.trim()}`.trim();
  const start = Math.min(a.start, b.start);
  const end = Math.max(a.end, b.end);
  return {
    id: a.id,
    text: mergedText,
    ...(a.section ? { section: a.section } : b.section ? { section: b.section } : {}),
    start,
    end,
    words: distributeWordsProportionally(mergedText, start, end),
  };
}

export function shiftAllLines(lines: LyricLine[], deltaSec: number, durationSec: number): LyricLine[] {
  return lines.map((line) => {
    const start = Number(clamp(line.start + deltaSec, 0, Math.max(0, durationSec - 0.2)).toFixed(3));
    const end = Number(clamp(line.end + deltaSec, start + 0.15, durationSec).toFixed(3));
    return {
      ...line,
      start,
      end,
      words: line.words.map((w) => {
        const ws = Number(clamp(w.start + deltaSec, start, end - 0.02).toFixed(3));
        const we = Number(clamp(w.end + deltaSec, ws + 0.02, end).toFixed(3));
        return { ...w, start: ws, end: we };
      }),
    };
  });
}

/**
 * Fixes timing that drifts across the song (words a little late at the start, more and more early
 * by the end, or the other way round): every time t becomes anchor + (t - anchor) * factor, so the
 * anchor (the first line, by default) stays put and the drift is undone evenly. This is what a
 * timing pass at the wrong tempo (a sped-up edit timed at the original speed) needs; a constant
 * offset cannot fix it. factor > 1 stretches (later towards the end), < 1 squeezes.
 */
export function stretchAllLines(lines: LyricLine[], factor: number, durationSec: number, anchorSec?: number): LyricLine[] {
  if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6 || lines.length === 0) return lines;
  const dur = Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 0);
  const anchor = Number.isFinite(anchorSec) ? (anchorSec as number) : Math.min(...lines.map((l) => l.start));
  const map = (t: number) => anchor + (t - anchor) * factor;
  const r = (t: number) => Number(t.toFixed(3));
  return lines.map((line) => {
    const start = r(clamp(map(line.start), 0, Math.max(0, dur - 0.2)));
    const end = r(clamp(map(line.end), start + 0.15, dur));
    return {
      ...line,
      start,
      end,
      words: line.words.map((w) => {
        const ws = r(clamp(map(w.start), start, Math.max(start, end - 0.02)));
        const we = r(clamp(map(w.end), ws + 0.02, end));
        return { ...w, start: ws, end: we };
      }),
    };
  });
}

// Exporters
// Exports never carry a bracket or tag in the lyric text (lyricClean.ts); the LRC time / header
// tags ([00:12.34], [ti:...]) are the format itself.
export function exportToSRT(lines: LyricLine[], offsetMs = 0): string {
  return cleanLyricLinesBrackets(lines)
    .map((line, i) => {
      const start = Math.max(0, line.start + offsetMs / 1000);
      const end = Math.max(start + 0.2, line.end + offsetMs / 1000);
      return `${i + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line.text.trim()}`;
    })
    .join('\n\n');
}

export function exportToVTT(lines: LyricLine[], offsetMs = 0): string {
  const cues = cleanLyricLinesBrackets(lines)
    .map((line) => {
      const start = Math.max(0, line.start + offsetMs / 1000);
      const end = Math.max(start + 0.2, line.end + offsetMs / 1000);
      return `${formatVttTime(start)} --> ${formatVttTime(end)}\n${line.text.trim()}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${cues}`;
}

export function exportToLRC(project: Pick<LyricProject, 'title' | 'artist' | 'album' | 'lyrics' | 'timingOffsetMs'>): string {
  const header = [
    `[ti:${project.title}]`,
    `[ar:${project.artist}]`,
    project.album ? `[al:${project.album}]` : '',
    `[offset:${Math.round(project.timingOffsetMs)}]`,
    '',
  ].filter((v, idx) => idx === 3 || idx === 4 || Boolean(v));

  const body = cleanLyricLinesBrackets(project.lyrics).map((line) => `[${formatLrcTime(line.start)}]${line.text.trim()}`);
  return [...header, ...body].join('\n');
}

export function exportToEnhancedLRC(project: Pick<LyricProject, 'title' | 'artist' | 'album' | 'lyrics' | 'timingOffsetMs'>): string {
  const header = [
    `[ti:${project.title}]`,
    `[ar:${project.artist}]`,
    project.album ? `[al:${project.album}]` : '',
    `[offset:${Math.round(project.timingOffsetMs)}]`,
    '',
  ].filter((v, idx) => idx === 3 || idx === 4 || Boolean(v));

  const body = cleanLyricLinesBrackets(project.lyrics).map((line) => {
    const words = line.words?.length ? line.words : distributeWordsProportionally(line.text, line.start, line.end);
    const tagged = words.map((w) => `<${formatLrcTime(w.start)}>${w.text}`).join(' ');
    return `[${formatLrcTime(line.start)}]${tagged}`;
  });
  return [...header, ...body].join('\n');
}

export function exportToTXT(project: Pick<LyricProject, 'title' | 'artist' | 'lyrics'>): string {
  const lines: string[] = [project.title, project.artist ? `by ${project.artist}` : '', ''];
  let prevSection = '';
  for (const line of cleanLyricLinesBrackets(project.lyrics)) {
    // a new section starts after a blank line (no "[Chorus]" header: lyrics only, no brackets)
    if (line.section && line.section !== prevSection) {
      if (prevSection) lines.push('');
      prevSection = line.section;
    }
    lines.push(line.text.trim());
  }
  return lines.join('\n').trim();
}

export function exportToJSON(project: LyricProject): string {
  return JSON.stringify(
    {
      title: project.title,
      artist: project.artist,
      album: project.album || '',
      genre: project.genre || '',
      language: project.language,
      mood: project.mood || '',
      bpm: project.bpm || 0,
      durationSec: project.durationSec,
      timingOffsetMs: project.timingOffsetMs,
      aspectRatio: project.aspectRatio,
      lyrics: project.lyrics,
    },
    null,
    2
  );
}

/** Fractal warp v2 nested settings: clamp to the ranges the panel and renderer use, keep only saved fields. */
export function cleanFractalWarpV2ForCloud(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const d = FRACTAL_WARP_V2_DEFAULTS;
  const num = (v: unknown, fallback: number, min: number, max: number, round = false): number | undefined => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    const c = Math.max(min, Math.min(max, v));
    return round ? Math.round(c) : c;
  };
  const out: Record<string, unknown> = {};
  for (const k of ['enabled', 'posXEnabled', 'posYEnabled', 'parallaxXEnabled', 'parallaxYEnabled', 'screenSpace'] as const) {
    if (typeof src[k] === 'boolean') out[k] = src[k];
  }
  const ranges: Array<[keyof typeof d, number, number, boolean?]> = [
    ['posX', -200, 200],
    ['posY', -200, 200],
    ['posXSpeed', -300, 300],
    ['posYSpeed', -300, 300],
    ['parallaxX', -200, 200],
    ['parallaxY', -200, 200],
    ['parallaxXSpeed', 0, 300],
    ['parallaxYSpeed', 0, 300],
    ['magnitude', -100, 100],
    ['detail', 10, 400],
    ['lacunarity', 100, 400],
    ['octaves', 1, 6, true],
  ];
  for (const [k, min, max, round] of ranges) {
    const v = num(src[k], d[k] as number, min, max, round);
    if (v !== undefined) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
// Sanitize payloads to match firebase-blueprint.json & firestore.rules verbatim
export function sanitizeProjectForCloud(project: LyricProject, ownerId: string) {
  const safeId = project.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH) || createSafeId('proj');
  const PROTECTED_STYLE_KEYS = new Set([
    'animationStyle',
    'riri',
    'finisher',
    'ourplaylist',
    'kenn',
    'natlus',
    'evx',
    'evx2',
    'dhan',
    'vibey',
    'primo',
    'ourplaylist2',
    'thunder2',
    'riri3',
    'vibeyV1',
    'rincvzV1',
    'ezretV1',
    'sirErokV1',
    'sirErokV2',
    'rainLyricsV1',
    'ilhamV5',
    'typographyEditV1',
    'typographyEditV2',
    'typographyEditV3',
    'typographyEditV4',
    'typographyEditV5',
    'thunder1',
    'rain',
    'deepGlow',
    'raindrops',
    'galaxy',
    'beatInvert',
    'tiktokWm',
    'activeColor',
    'solidColor',
    'fontFamily',
    'customFontFamily',
    'fontWeight',
    'normalTextSize',
    'bigWordSize',
    'aspectRatio',
    'fractalWarpEnabled',
    'fractalWarpOctaves',
    'fractalWarpMagnitude',
    'fractalWarpDetail',
    'fractalWarpLacunarity',
    'fractalWarpV2',
    'blackFlashEnabled',
    'blackFlashIntensity',
    'blackFlashSpeed',
    'blurProfanity',
    'watermarkText',
    'watermarkMode',
  ]);

  const trimToMaxKeys = (obj: Record<string, unknown>, maxKeys: number) => {
    const keys = Object.keys(obj);
    if (keys.length <= maxKeys) return;
    const droppable = keys.filter((k) => !PROTECTED_STYLE_KEYS.has(k));
    let excess = keys.length - maxKeys;
    for (let i = droppable.length - 1; i >= 0 && excess > 0; i--) {
      delete obj[droppable[i]];
      excess--;
    }
    if (excess > 0) {
      for (const k of Object.keys(obj).slice(maxKeys)) {
        delete obj[k];
      }
    }
  };

  const cleanStyle = (style: Record<string, unknown>, maxKeys = 79) => {
    const safe: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(style || {})) {
      if (v !== undefined && k !== 'filmGrain' && k !== 'styleSettings' && k !== 'customBackdropDataUrl') {
        safe[k] = v;
      }
    }
    if (typeof safe.fractalWarpOctaves === 'number' && Number.isFinite(safe.fractalWarpOctaves)) {
      safe.fractalWarpOctaves = Math.max(1, Math.min(9, Math.round(safe.fractalWarpOctaves)));
    }
    if (safe.fractalWarpV2 !== undefined) {
      const v2 = cleanFractalWarpV2ForCloud(safe.fractalWarpV2);
      if (v2) safe.fractalWarpV2 = v2;
      else delete safe.fractalWarpV2;
    }
    // Never store large base64 images inside Firestore documents; keep short non-data URLs if space permits
    if (
      typeof style?.customBackdropDataUrl === 'string' &&
      style.customBackdropDataUrl.length > 0 &&
      style.customBackdropDataUrl.length <= 500
    ) {
      safe.customBackdropDataUrl = style.customBackdropDataUrl;
    } else if (safe.backdropMode === 'image' && !safe.backdropPresetId) {
      safe.backdropPresetId = 'midnight-rain';
    }
    if (safe.backdropMode === 'video') {
      safe.backdropMode = 'image';
    }
    if (Array.isArray(safe.backgroundPhotoIds)) {
      safe.backgroundPhotoIds = (safe.backgroundPhotoIds as unknown[]).filter((x) => typeof x === 'string').slice(0, 24);
    }
    trimToMaxKeys(safe, maxKeys);
    return safe;
  };
  const safeStyle = cleanStyle((project.style || {}) as unknown as Record<string, unknown>, 79);
  // Each style's own settings ride inside the style map (Firestore rules cap style map size at <= 80 keys).
  safeStyle.styleSettings = packStyleSettingsForCloud(
    project.styleSettings,
    project.style.animationStyle,
    (s) => cleanStyle(s, 79)
  );

  const boundedLyrics = (Array.isArray(project.lyrics) ? project.lyrics : [])
    .filter((line) => line && typeof line.text === 'string' && line.text.trim().length > 0)
    .slice(0, CLOUD_MAX_LYRIC_LINES)
    .map((line, idx) => {
      const startNum = parseFiniteTime(line.start) ?? idx * 3;
      const rawEnd = parseFiniteTime(line.end);
      const endNum = rawEnd !== null && rawEnd > startNum ? rawEnd : startNum + 2.8;
      const start = Number(clamp(startNum, 0, 7200).toFixed(3));
      const end = Number(clamp(Math.max(start + 0.12, endNum), 0, 7200).toFixed(3));
      const safeWords = (Array.isArray(line.words) ? line.words : [])
        .slice(0, CLOUD_MAX_WORDS_PER_LINE)
        .map((w) => {
          const ws = parseFiniteTime(w?.start) ?? start;
          const we = parseFiniteTime(w?.end) ?? Math.max(ws + 0.02, end);
          return {
            text: String(w?.text || '').slice(0, 64),
            start: Number(clamp(ws, 0, 7200).toFixed(3)),
            end: Number(clamp(Math.max(ws + 0.02, we), 0, 7200).toFixed(3)),
            ...(w?.backing === true ? { backing: true } : {}),
          };
        })
        .filter((w) => w.text.length > 0);
      return {
        id: String(line.id || `ln${idx}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `ln${idx}`,
        text: line.text.slice(0, CLOUD_MAX_LINE_TEXT_LENGTH),
        ...(line.section ? { section: String(line.section).slice(0, 48) } : {}),
        start,
        end,
        words: safeWords,
      };
    });

  const boundedPeaks = (Array.isArray(project.waveformPeaks) ? project.waveformPeaks : [])
    .slice(0, MAX_WAVEFORM_PEAKS)
    .map((p) => Number(clamp(Number(p), 0, 1).toFixed(3)));

  const safePublicSongId =
    typeof project.publicSongId === 'string'
      ? project.publicSongId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH)
      : '';
  const safeMediaId =
    typeof project.mediaId === 'string'
      ? project.mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH)
      : '';
  const safeMediaMimeType =
    typeof project.mediaMimeType === 'string'
      ? project.mediaMimeType.trim().slice(0, 100)
      : '';
  const safeAudioKey = normalizeAudioKey(project.audioKey);

  return {
    id: safeId,
    ownerId,
    title: (project.title || 'Untitled Track').trim().slice(0, MAX_TITLE_LENGTH) || 'Untitled Track',
    artist: (project.artist || 'Unknown Artist').trim().slice(0, MAX_ARTIST_LENGTH),
    album: (project.album || '').trim().slice(0, MAX_TITLE_LENGTH),
    genre: (project.genre || '').trim().slice(0, 80),
    language: (project.language || 'English').trim().slice(0, MAX_LANGUAGE_LENGTH),
    mood: (project.mood || '').trim().slice(0, 80),
    bpm: Math.round(clamp(Number(project.bpm) || 0, 0, 320)),
    durationSec: Number(clamp(project.durationSec || 0, 0, 7200).toFixed(3)),
    sourceFileName: (project.sourceFileName || '').trim().slice(0, MAX_FILENAME_LENGTH),
    sourceType: project.sourceType,
    hasLocalAudio: Boolean(project.hasLocalAudio),
    ...(safePublicSongId ? { publicSongId: safePublicSongId } : {}),
    ...(safeMediaId ? { mediaId: safeMediaId } : {}),
    ...(safeMediaMimeType ? { mediaMimeType: safeMediaMimeType } : {}),
    ...(safeAudioKey ? { audioKey: safeAudioKey } : {}),
    aspectRatio: project.aspectRatio,
    timingOffsetMs: Math.round(clamp(project.timingOffsetMs || 0, -10000, 10000)),
    lyrics: boundedLyrics,
    waveformPeaks: boundedPeaks,
    style: safeStyle,
    ...(project.usingCurrentStyle ? { usingCurrentStyle: true } : {}),
    ...(project.styleBeforeCurrent?.style
      ? {
          styleBeforeCurrent: {
            style: cleanStyle(project.styleBeforeCurrent.style as unknown as Record<string, unknown>, 79),
            ...(project.styleBeforeCurrent.aspectRatio ? { aspectRatio: project.styleBeforeCurrent.aspectRatio } : {}),
          },
        }
      : {}),
  };
}

/**
 * Most top-level keys a style map may carry when written to Firestore. Every version of
 * firestore.rules that was ever deployed caps style maps at `size() <= 80`, so the client stays at
 * 79 whatever rules are live (the repo's rules now allow more, but they only apply once deployed).
 */
export const CLOUD_STYLE_MAX_KEYS = 79;

/**
 * A copy Firestore accepts: `undefined` anywhere (top level or nested) is left out, since the web
 * SDK refuses the whole write with "Unsupported field value: undefined" otherwise; non-finite
 * numbers are dropped too. Arrays keep their order (undefined items become null).
 */
export function stripUndefinedDeep<T>(value: T): T {
  const walk = (v: unknown, inArray: boolean): unknown => {
    if (v === undefined) return inArray ? null : undefined;
    if (typeof v === 'number') return Number.isFinite(v) ? v : inArray ? null : undefined;
    if (typeof v === 'function' || typeof v === 'symbol') return inArray ? null : undefined;
    if (Array.isArray(v)) return v.map((x) => walk(x, true));
    if (v && typeof v === 'object') {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) return v; // Timestamp, Bytes, sentinels
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const c = walk(x, false);
        if (c !== undefined) out[k] = c;
      }
      return out;
    }
    return v;
  };
  return walk(value, false) as T;
}

/**
 * Trim a style map to CLOUD_STYLE_MAX_KEYS top-level keys: first keys that hold exactly the
 * style's own default (every loader merges the style's defaults back in, so nothing is lost), then
 * the least important ones. Mutates and returns `safe`.
 */
export function capStyleKeysForCloud(safe: Record<string, unknown>, max = CLOUD_STYLE_MAX_KEYS): Record<string, unknown> {
  if (Object.keys(safe).length > max) {
    // keep presence markers a loader checks ('textWidthPct', see normalizeStyleObject)
    const id = knownStyleId(safe.animationStyle) ? safe.animationStyle : null;
    if (id) {
      const defaults = presetDefaults(id) as unknown as Record<string, unknown>;
      const PRESENCE = new Set(['animationStyle', 'textWidthPct']);
      for (const k of Object.keys(safe)) {
        if (Object.keys(safe).length <= max) break;
        if (PRESENCE.has(k) || !(k in defaults)) continue;
        const d = defaults[k];
        const v = safe[k];
        const same = v === d || (typeof v === 'object' && v !== null && JSON.stringify(v) === JSON.stringify(d));
        if (same) delete safe[k];
      }
    }
  }
  if (Object.keys(safe).length > max) {
    const keys = Object.keys(safe);
    const keep = new Set(['animationStyle', 'riri', 'ourplaylist', 'kenn', 'natlus', 'evx', 'evx2', 'primo', 'ourplaylist2', 'thunder2', 'riri3', 'thunder1', 'vibeyV1', 'rincvzV1', 'ezretV1', 'sirErokV1', 'sirErokV2', 'rainLyricsV1', 'ilhamV5', 'typographyEditV1', 'typographyEditV2', 'typographyEditV3', 'typographyEditV4', 'typographyEditV5', 'deepGlow', 'finisher', 'ilhamFx', 'textWidthPct', 'activeColor', 'solidColor', 'fontFamily', 'normalTextSize', 'bigWordSize', 'fractalWarpEnabled', 'fractalWarpOctaves', 'fractalWarpV2', 'blackFlashEnabled', 'blurProfanity', 'tiktokWm', 'beatInvert', 'watermarkText', 'watermarkCreator']);
    const droppable = keys.filter((k) => !keep.has(k));
    let excess = keys.length - max;
    for (let i = droppable.length - 1; i >= 0 && excess > 0; i--) {
      delete safe[droppable[i]];
      excess--;
    }
    if (excess > 0) {
      for (const extraKey of Object.keys(safe).slice(max)) {
        delete safe[extraKey];
      }
    }
  }
  return safe;
}

export function cleanStyleForCloudMap(rawStyle: LyricStyleConfig | Record<string, unknown>): LyricStyleConfig {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stripUndefinedDeep(rawStyle || {}) as Record<string, unknown>)) {
    if (v !== undefined && k !== 'filmGrain' && k !== 'styleSettings') {
      safe[k] = v;
    }
  }
  if (typeof safe.fractalWarpOctaves === 'number' && Number.isFinite(safe.fractalWarpOctaves)) {
    safe.fractalWarpOctaves = Math.max(1, Math.min(9, Math.round(safe.fractalWarpOctaves)));
  }
  if (safe.fractalWarpV2 !== undefined) {
    const v2 = cleanFractalWarpV2ForCloud(safe.fractalWarpV2);
    if (v2) safe.fractalWarpV2 = v2;
    else delete safe.fractalWarpV2;
  }
  if (typeof safe.customBackdropDataUrl === 'string' && safe.customBackdropDataUrl.length > 500) {
    delete safe.customBackdropDataUrl;
    if (safe.backdropMode === 'image' && !safe.backdropPresetId) {
      safe.backdropPresetId = 'midnight-rain';
    }
  }
  if (safe.backdropMode === 'video') {
    safe.backdropMode = 'image';
  }
  if (Array.isArray(safe.backgroundPhotoIds)) {
    safe.backgroundPhotoIds = (safe.backgroundPhotoIds as unknown[]).filter((x) => typeof x === 'string').slice(0, 24);
  }
  capStyleKeysForCloud(safe);
  return safe as unknown as LyricStyleConfig;
}

export function sanitizeStylePresetForCloud(
  preset: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  ownerId: string
) {
  const safeId = preset.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH) || createSafeId('preset');
  const safeStyleId: LyricAnimationStyle = knownStyleId(preset.styleId) ? preset.styleId : 'kinetic-flip';
  const validRatios: AspectRatio[] = ['16:9', '4:3', '9:16', '1:1'];
  const safeRatio: AspectRatio = validRatios.includes(preset.aspectRatio) ? preset.aspectRatio : '16:9';
  const cleanedStyle = cleanStyleForCloudMap({
    ...presetDefaults(safeStyleId),
    ...(preset.style || {}),
    animationStyle: safeStyleId,
  });

  return {
    id: safeId,
    ownerId,
    name: (preset.name || 'Custom preset').trim().slice(0, 80) || 'Custom preset',
    styleId: safeStyleId,
    aspectRatio: safeRatio,
    style: cleanedStyle,
  };
}

export function sanitizePublicSongForCloud(
  song: Omit<PublicSong, 'createdAt' | 'updatedAt'> & Partial<Pick<PublicSong, 'createdAt' | 'updatedAt'>>,
  createdBy: string
) {
  const safeId = song.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH) || createSafeId('song');
  const safeMediaId = song.mediaId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH);
  const boundedLyrics = (Array.isArray(song.lyrics) ? song.lyrics : [])
    .filter((line) => line && typeof line.text === 'string' && line.text.trim().length > 0)
    .slice(0, CLOUD_MAX_LYRIC_LINES)
    .map((line, idx) => {
      const startNum = parseFiniteTime(line.start) ?? idx * 3;
      const rawEnd = parseFiniteTime(line.end);
      const endNum = rawEnd !== null && rawEnd > startNum ? rawEnd : startNum + 2.8;
      const start = Number(clamp(startNum, 0, 7200).toFixed(3));
      const end = Number(clamp(Math.max(start + 0.12, endNum), 0, 7200).toFixed(3));
      const safeWords = (Array.isArray(line.words) ? line.words : [])
        .slice(0, CLOUD_MAX_WORDS_PER_LINE)
        .map((w) => {
          const ws = parseFiniteTime(w?.start) ?? start;
          const we = parseFiniteTime(w?.end) ?? Math.max(ws + 0.02, end);
          return {
            text: String(w?.text || '').slice(0, 64),
            start: Number(clamp(ws, 0, 7200).toFixed(3)),
            end: Number(clamp(Math.max(ws + 0.02, we), 0, 7200).toFixed(3)),
            ...(w?.backing === true ? { backing: true } : {}),
          };
        })
        .filter((w) => w.text.length > 0);
      return {
        id: String(line.id || `ln${idx}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `ln${idx}`,
        text: line.text.slice(0, CLOUD_MAX_LINE_TEXT_LENGTH),
        ...(line.section ? { section: String(line.section).slice(0, 48) } : {}),
        start,
        end,
        words: safeWords,
      };
    });
  const boundedPeaks = (Array.isArray(song.waveformPeaks) ? song.waveformPeaks : [])
    .slice(0, MAX_WAVEFORM_PEAKS)
    .map((p) => Number(clamp(Number(p), 0, 1).toFixed(3)));

  return {
    id: safeId,
    visibility: 'public' as const,
    createdBy,
    creatorName: (song.creatorName || 'Creator').trim().slice(0, 80) || 'Creator',
    title: (song.title || 'Untitled Track').trim().slice(0, MAX_TITLE_LENGTH) || 'Untitled Track',
    artist: (song.artist || 'Unknown Artist').trim().slice(0, MAX_ARTIST_LENGTH),
    album: (song.album || '').trim().slice(0, MAX_TITLE_LENGTH),
    genre: (song.genre || '').trim().slice(0, 80),
    language: (song.language || 'English').trim().slice(0, MAX_LANGUAGE_LENGTH),
    mood: (song.mood || '').trim().slice(0, 80),
    bpm: Math.round(clamp(Number(song.bpm) || 0, 0, 320)),
    durationSec: Number(clamp(song.durationSec || 0, 0, 7200).toFixed(3)),
    sourceFileName: (song.sourceFileName || '').trim().slice(0, MAX_FILENAME_LENGTH),
    sourceType: (song.sourceType === 'video' ? 'video' : 'audio') as 'audio' | 'video',
    mediaId: safeMediaId,
    mediaMimeType: (song.mediaMimeType || 'audio/mpeg').trim().slice(0, 100) || 'audio/mpeg',
    ...(typeof song.mediaSizeBytes === 'number' && Number.isFinite(song.mediaSizeBytes)
      ? { mediaSizeBytes: Math.round(clamp(song.mediaSizeBytes, 0, 104857600)) }
      : {}),
    ...(normalizeAudioKey(song.audioKey) ? { audioKey: normalizeAudioKey(song.audioKey) as string } : {}),
    lyrics: boundedLyrics,
    waveformPeaks: boundedPeaks,
  };
}

/**
 * Instantiates a private, user-owned LyricProject from a PublicSong.
 * Strictly initializes visual styling from the current user's own preferences/defaults
 * so another creator's settings are never copied or shared.
 */
export function createProjectFromPublicSong(
  song: PublicSong,
  ownerId: string,
  preferences: Pick<UserPreferences, 'defaultStyle' | 'defaultAspectRatio' | 'defaultTimingOffsetMs'>
): LyricProject {
  const now = Date.now();
  const preferredStyleId: LyricAnimationStyle = resolveStyleId(preferences.defaultStyle?.animationStyle) ?? 'kinetic-flip';
  const freshBase = presetDefaults(preferredStyleId);
  const userOwnStyle = cleanStyleForCloudMap({
    ...freshBase,
    // a retired default style (ilham v4) starts on its successor's own look
    ...(knownStyleId(preferences.defaultStyle?.animationStyle) ? preferences.defaultStyle || {} : {}),
    animationStyle: preferredStyleId,
    backgroundPhotoIds: [],
  });

  return {
    id: createSafeId('proj'),
    ownerId,
    publicSongId: song.id,
    mediaId: song.mediaId,
    mediaMimeType: song.mediaMimeType,
    ...(normalizeAudioKey(song.audioKey) ? { audioKey: normalizeAudioKey(song.audioKey) as string } : {}),
    title: song.title,
    artist: song.artist,
    ...(song.album ? { album: song.album } : {}),
    ...(song.genre ? { genre: song.genre } : {}),
    language: song.language || 'English',
    ...(song.mood ? { mood: song.mood } : {}),
    bpm: song.bpm || 0,
    durationSec: song.durationSec,
    ...(song.sourceFileName ? { sourceFileName: song.sourceFileName } : {}),
    sourceType: song.sourceType,
    hasLocalAudio: false,
    aspectRatio: userOwnStyle.aspectRatio || preferences.defaultAspectRatio || '16:9',
    timingOffsetMs: Number.isFinite(preferences.defaultTimingOffsetMs) ? preferences.defaultTimingOffsetMs : 0,
    lyrics: cleanLyricLinesBrackets(structuredClone(song.lyrics || [])),
    waveformPeaks: [...(song.waveformPeaks || [])],
    style: userOwnStyle,
    styleSettings: {},
    createdAt: now,
    updatedAt: now,
  };
}

export function sanitizePreferencesForCloud(prefs: UserPreferences, ownerId: string) {
  const safeStyle: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stripUndefinedDeep((prefs.defaultStyle || {}) as unknown as Record<string, unknown>))) {
    if (
      v !== undefined &&
      k !== 'customBackdropDataUrl' &&
      k !== 'filmGrain' &&
      k !== 'styleSettings' &&
      k !== 'backgroundPhotoIds' &&
      // one song's "Translate lyrics" is not a default for new uploads (2026-12-28)
      k !== 'lyricsTranslate'
    ) {
      safeStyle[k] = v;
    }
  }
  // firestore.rules caps defaultStyle at 80 keys; a default style merged from several styles
  // (local + cloud copies, or the union of every style's own keys) can exceed it, which made every
  // preferences write fail with "Missing or insufficient permissions".
  capStyleKeysForCloud(safeStyle);

  const validRatios = ['16:9', '4:3', '9:16', '1:1'];
  return {
    ownerId,
    theme: normalizeThemeId(prefs.theme),
    defaultAspectRatio: (validRatios.includes(prefs.defaultAspectRatio) ? prefs.defaultAspectRatio : '16:9') as AspectRatio,
    defaultTimingOffsetMs: Math.round(clamp(Number(prefs.defaultTimingOffsetMs) || 0, -5000, 5000)),
    autoSaveEnabled: Boolean(prefs.autoSaveEnabled),
    defaultExportResolution: (prefs.defaultExportResolution === '720p' ? '720p' : '1080p') as '720p' | '1080p',
    defaultExportFps: ([24, 30, 60].includes(prefs.defaultExportFps) ? prefs.defaultExportFps : 60) as 24 | 30 | 60,
    defaultStyle: safeStyle,
    currentStylePinned: Boolean(prefs.currentStylePinned),
  };
}

/** A kinetic-flip lyric line longer than this (words or characters) is shown in two halves. */
export const KINETIC_SPLIT_MIN_WORDS = 7;
export const KINETIC_SPLIT_MIN_CHARS = 30;

/**
 * Where to cut a long line: a word index k (first half = words[0..k)) that balances the two halves'
 * characters, preferring a cut after a comma / dash / natural phrase break. -1 when the line is
 * short enough to stay whole.
 */
export function kineticSplitIndex(words: string[]): number {
  const n = words.length;
  const chars = words.join(' ').length;
  if (n < 2 || (n < KINETIC_SPLIT_MIN_WORDS && chars < KINETIC_SPLIT_MIN_CHARS)) return -1;
  const lo = Math.max(1, Math.ceil(n * 0.3));
  const hi = Math.min(n - 1, Math.floor(n * 0.7));
  let best = Math.round(n / 2);
  let bestScore = Infinity;
  for (let k = lo; k <= hi; k++) {
    const left = words.slice(0, k).join(' ').length;
    const right = words.slice(k).join(' ').length;
    let score = Math.abs(left - right) / Math.max(1, chars);
    if (/[,;:!?\u2014-]$/.test(words[k - 1])) score -= 0.4;
    if (/^(and|but|or|for|to|cause|'cause|cuz|when|while|if|that|so|because)$/i.test(words[k])) score -= 0.08;
    if (score < bestScore) {
      bestScore = score;
      best = k;
    }
  }
  return best;
}

/**
 * kinetic flip: a long active line is cut in half; before the second half's first word is sung the
 * first half shows (as the small line), then the second half takes over as big words. Returns the
 * match for the half on screen and whether it is the big half, or null when the line stays whole.
 */
export function splitKineticMatch(match: ActiveLyricMatch, timeSec: number): { match: ActiveLyricMatch; big: boolean } | null {
  const line = match.line;
  if (!line) return null;
  // split by the finished words (word finisher), so the cut never moves while a word finishes
  const tokens = lineLayoutText(line).trim().split(/\s+/).filter(Boolean);
  const shown = String(line.text || '').trim().split(/\s+/).filter(Boolean);
  const timed = Array.isArray(line.words) && line.words.length === tokens.length && line.words.every((w) => w && Number.isFinite(w.start) && Number.isFinite(w.end));
  const k = kineticSplitIndex(tokens);
  if (k < 0) return null;
  let words: LyricWord[];
  if (timed) words = line.words!.map((w, i) => ({ ...w, text: shown.length === tokens.length ? shown[i] : tokens[i] }));
  else {
    // no word timings: spread the line by characters
    const total = tokens.reduce((s, w) => s + w.length + 1, 0);
    const dur = Math.max(0.05, line.end - line.start);
    let acc = 0;
    words = tokens.map((w) => {
      const start = line.start + (acc / total) * dur;
      acc += w.length + 1;
      return { text: w, start, end: line.start + (acc / total) * dur };
    });
  }
  const cut = words[k].start;
  const big = timeSec >= cut;
  const part = big ? words.slice(k) : words.slice(0, k);
  const start = big ? cut : line.start;
  const end = big ? line.end : Math.max(start, cut);
  const sub: LyricLine = { ...line, id: `${line.id}${big ? '#b' : '#a'}`, text: part.map((w) => w.text).join(' '), words: part, start, end };
  let wordIndex = -1;
  let wordProgress = 0;
  for (let i = 0; i < part.length; i++) {
    const w = part[i];
    if (timeSec >= w.start && timeSec <= w.end) {
      wordIndex = i;
      wordProgress = clamp((timeSec - w.start) / Math.max(0.02, w.end - w.start), 0, 1);
      break;
    }
    if (timeSec > w.end) wordIndex = i;
  }
  return {
    big,
    match: {
      ...match,
      line: sub,
      wordIndex,
      wordProgress,
      lineProgress: clamp((timeSec - start) / Math.max(0.05, end - start), 0, 1),
    },
  };
}
