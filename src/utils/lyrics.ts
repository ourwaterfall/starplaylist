import { packStyleSettingsForCloud } from './styleSettings';
import type {
  LyricLine,
  LyricProject,
  LyricWord,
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
  rawWords?: Array<{ text?: string; start?: number; end?: number }>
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
    };
  });

  return normalized;
}

export function normalizeLyricLines(
  rawLines: Array<{
    id?: string;
    text?: string;
    section?: string;
    start?: number;
    end?: number;
    words?: Array<{ text?: string; start?: number; end?: number }>;
  }>,
  durationSec: number
): LyricLine[] {
  const safeDuration = Math.max(1, Number.isFinite(durationSec) ? durationSec : 180);
  const cleaned = rawLines
    .slice(0, MAX_LYRIC_LINES)
    .map((line, index) => ({
      id: line.id && /^[a-zA-Z0-9_-]{1,128}$/.test(line.id) ? line.id : createSafeId(`ln${index}`),
      text: String(line.text ?? '').trim().slice(0, MAX_LINE_TEXT_LENGTH),
      section: line.section ? String(line.section).trim().slice(0, 48) : undefined,
      start: Number.isFinite(Number(line.start)) ? Number(line.start) : index * 3,
      end: Number.isFinite(Number(line.end)) ? Number(line.end) : index * 3 + 2.8,
      words: line.words,
    }))
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.start - b.start);

  let prevEnd = 0;
  return cleaned.map((line, idx) => {
    const start = Number(clamp(Math.max(prevEnd, line.start), 0, Math.max(0, safeDuration - 0.15)).toFixed(3));
    const nextRawStart = idx < cleaned.length - 1 ? cleaned[idx + 1].start : safeDuration;
    const minEnd = start + 0.25;
    let end = clamp(line.end, minEnd, safeDuration);
    if (idx < cleaned.length - 1 && nextRawStart > minEnd && end > nextRawStart) {
      end = nextRawStart;
    }
    end = Number(Math.max(start + 0.15, end).toFixed(3));
    prevEnd = end;

    return {
      id: line.id,
      text: line.text,
      ...(line.section ? { section: line.section } : {}),
      start,
      end,
      words: normalizeWordTimings(line.text, start, end, line.words),
    };
  });
}

export function applyTimingOffset(timeSec: number, offsetMs: number): number {
  return Math.max(0, timeSec - offsetMs / 1000);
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
  if (lines.length === 0) {
    return { lineIndex: -1, line: null, wordIndex: -1, wordProgress: 0, lineProgress: 0, isInGap: true };
  }

  const adjusted = applyTimingOffset(currentTimeSec, offsetMs);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (adjusted >= line.start && adjusted <= line.end) {
      const span = Math.max(0.05, line.end - line.start);
      const lineProgress = clamp((adjusted - line.start) / span, 0, 1);

      let wordIndex = -1;
      let wordProgress = 0;
      const words = line.words || [];
      for (let w = 0; w < words.length; w++) {
        const word = words[w];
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
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].end < adjusted) {
      prevIdx = i;
      break;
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
  // Crisp dark shutter flash: fast decay at high speed, dramatic dip at low speed
  const decaySec = 0.06 + (1 - clampedSpeed / 100) * 0.28;
  if (elapsedSec >= decaySec) return 0;
  const progress = Math.max(0, 1 - elapsedSec / decaySec);
  return (clampedIntensity / 100) * Math.pow(progress, 1.35);
}

/**
 * Independent continuous dark black flash (strobe or beat-synced).
 * Returns opacity in [0, 1] for a solid #000000 overlay frame.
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
    // Speed scales beat subdivision from every 2 beats down to half-beats
    const mult = clampedSpeed >= 75 ? 0.5 : clampedSpeed >= 40 ? 1 : 2;
    periodSec = baseBeat * mult;
  } else {
    // Strobe rate: ~1.2 flashes/sec at 10% up to ~10 flashes/sec at 100%
    const flashesPerSec = 1.2 + (clampedSpeed / 100) * 8.8;
    periodSec = 1 / flashesPerSec;
  }

  const phase = (timeSec % periodSec) / periodSec;
  const duty = mode === 'strobe' ? 0.36 : 0.28;
  if (phase >= duty) return 0;
  // Steep shutter drop to real dark black, then crisp lift back to canvas
  const localT = phase / duty;
  const envelope = localT < 0.22 ? 1 : Math.pow(1 - (localT - 0.22) / 0.78, 1.4);
  return clampedIntensity * envelope;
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

// Exporters
export function exportToSRT(lines: LyricLine[], offsetMs = 0): string {
  return lines
    .map((line, i) => {
      const start = Math.max(0, line.start + offsetMs / 1000);
      const end = Math.max(start + 0.2, line.end + offsetMs / 1000);
      return `${i + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line.text.trim()}`;
    })
    .join('\n\n');
}

export function exportToVTT(lines: LyricLine[], offsetMs = 0): string {
  const cues = lines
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

  const body = project.lyrics.map((line) => `[${formatLrcTime(line.start)}]${line.text.trim()}`);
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

  const body = project.lyrics.map((line) => {
    const words = line.words?.length ? line.words : distributeWordsProportionally(line.text, line.start, line.end);
    const tagged = words.map((w) => `<${formatLrcTime(w.start)}>${w.text}`).join(' ');
    return `[${formatLrcTime(line.start)}]${tagged}`;
  });
  return [...header, ...body].join('\n');
}

export function exportToTXT(project: Pick<LyricProject, 'title' | 'artist' | 'lyrics'>): string {
  const lines: string[] = [project.title, project.artist ? `by ${project.artist}` : '', ''];
  let prevSection = '';
  for (const line of project.lyrics) {
    if (line.section && line.section !== prevSection) {
      if (prevSection) lines.push('');
      lines.push(`[${line.section}]`);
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

// Sanitize payloads to match firebase-blueprint.json & firestore.rules verbatim
export function sanitizeProjectForCloud(project: LyricProject, ownerId: string) {
  const safeId = project.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_ID_LENGTH) || createSafeId('proj');
  const cleanStyle = (style: Record<string, unknown>) => {
    const safe: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(style || {})) {
      if (v !== undefined && k !== 'filmGrain' && k !== 'styleSettings') safe[k] = v;
    }
    // Never store large base64 images inside Firestore documents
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
    return safe;
  };
  const safeStyle = cleanStyle((project.style || {}) as unknown as Record<string, unknown>);
  // Each style's own settings ride inside the style map (Firestore rules accept any style map value).
  safeStyle.styleSettings = packStyleSettingsForCloud(project.styleSettings, project.style.animationStyle, cleanStyle);

  const boundedLyrics = project.lyrics.slice(0, CLOUD_MAX_LYRIC_LINES).map((line) => ({
    id: line.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'ln',
    text: line.text.slice(0, CLOUD_MAX_LINE_TEXT_LENGTH),
    ...(line.section ? { section: line.section.slice(0, 48) } : {}),
    start: Number(clamp(line.start, 0, 7200).toFixed(3)),
    end: Number(clamp(line.end, 0, 7200).toFixed(3)),
    words: (line.words || []).slice(0, CLOUD_MAX_WORDS_PER_LINE).map((w) => ({
      text: String(w.text || '').slice(0, 64),
      start: Number(clamp(w.start, 0, 7200).toFixed(3)),
      end: Number(clamp(w.end, 0, 7200).toFixed(3)),
    })),
  }));

  const boundedPeaks = (project.waveformPeaks || [])
    .slice(0, MAX_WAVEFORM_PEAKS)
    .map((p) => Number(clamp(Number(p), 0, 1).toFixed(3)));

  return {
    id: safeId,
    ownerId,
    title: (project.title || 'Untitled Track').trim().slice(0, MAX_TITLE_LENGTH),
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
    aspectRatio: project.aspectRatio,
    timingOffsetMs: Math.round(clamp(project.timingOffsetMs || 0, -10000, 10000)),
    lyrics: boundedLyrics,
    waveformPeaks: boundedPeaks,
    style: safeStyle,
  };
}

export function sanitizePreferencesForCloud(prefs: UserPreferences, ownerId: string) {
  const safeStyle: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prefs.defaultStyle || {})) {
    if (
      v !== undefined &&
      k !== 'customBackdropDataUrl' &&
      k !== 'filmGrain' &&
      k !== 'styleSettings' &&
      k !== 'backgroundPhotoIds'
    ) {
      safeStyle[k] = v;
    }
  }
  return {
    ownerId,
    theme: prefs.theme,
    defaultAspectRatio: prefs.defaultAspectRatio,
    defaultTimingOffsetMs: Math.round(clamp(prefs.defaultTimingOffsetMs, -5000, 5000)),
    autoSaveEnabled: Boolean(prefs.autoSaveEnabled),
    defaultExportResolution: prefs.defaultExportResolution,
    defaultExportFps: ([24, 30, 60].includes(prefs.defaultExportFps) ? prefs.defaultExportFps : 30) as 24 | 30 | 60,
    defaultStyle: safeStyle,
  };
}
