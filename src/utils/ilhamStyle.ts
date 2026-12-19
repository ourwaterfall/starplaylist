/**
 * "ilham v1" lyric style: pure timing / layout logic.
 *
 * Everything here is a deterministic function of time and lyric data (no DOM, no Math.random),
 * so the live preview and the video export always produce the same frame for the same time.
 * Drawing lives in ilhamRenderer.ts.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

export const ILHAM_DEFAULT_WATERMARK = '@ilhmzhm';

/** Styles that draw the imported video behind the lyrics (classic video backdrop, or ilham v1). */
export function styleUsesVideoBackdrop(style: Pick<LyricStyleConfig, 'backdropMode' | 'animationStyle'>): boolean {
  return style.backdropMode === 'video' || style.animationStyle === 'ilham-v1';
}

/** Word entry: horizontal smear that resolves sharp. */
export const ILHAM_WORD_ENTER_SEC = 0.16;
/** Phrase exit: whole block blurs out sideways and fades. */
export const ILHAM_BLOCK_EXIT_SEC = 0.22;
/** How long a phrase lingers after its last word when the next phrase is not right behind it. */
export const ILHAM_HOLD_AFTER_END_SEC = 0.9;
/** Max row width in em for lowercase phrases (≈ "i got all i need" fits, "i'm stuck in the" wraps). */
export const ILHAM_MAX_ROW_EM = 5.2;
/** Shouted / bracketed rows are allowed to run wider ("I CAN'T WAKE UP", "[wake me up inside]"). */
export const ILHAM_MAX_CAPS_ROW_EM = 7.4;

export interface IlhamToken {
  text: string;
  start: number;
  end: number;
  /** Part of a [backing vocal] group: always placed on its own row(s) under the main words. */
  bracket: boolean;
  /** Shouted word (mostly capitals). */
  caps: boolean;
  /** Elongated held note such as "OOOHHHHHH" or "MEEEE". */
  held: boolean;
}

export interface IlhamRowLayout {
  tokenIdx: number[];
  bracket: boolean;
}

export function ilhamHash(a: number, b = 0, c = 0): number {
  // Small integer hash → [0, 1). Stable across platforms.
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ ((b | 0) + 0x632be5ab), 0xc2b2ae35);
  h = Math.imul(h ^ ((c | 0) + 0x27d4eb2f), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 100000) / 100000;
}

export function isCapsWord(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length < 2) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length >= 0.75;
}

export function isHeldWord(text: string, durationSec: number): boolean {
  if (/([A-Za-z])\1{2,}/.test(text)) return true;
  return isCapsWord(text) && durationSec >= 1.1;
}

/** Splits a lyric line into timed tokens, tagging [bracketed] backing vocals, shouted and held words. */
export function buildIlhamTokens(line: LyricLine): IlhamToken[] {
  const fromWords =
    line.words && line.words.length > 0
      ? line.words
          .filter((w) => String(w.text || '').trim().length > 0)
          .map((w) => ({ text: String(w.text).trim(), start: w.start, end: w.end }))
      : [];

  let raw = fromWords;
  if (raw.length === 0) {
    const parts = line.text.split(/\s+/).filter(Boolean);
    const span = Math.max(0.05, line.end - line.start) / Math.max(1, parts.length);
    raw = parts.map((text, i) => ({ text, start: line.start + i * span, end: line.start + (i + 1) * span }));
  }

  let inBracket = false;
  return raw.map((w) => {
    const opens = w.text.includes('[');
    const closes = w.text.includes(']');
    const bracket = inBracket || opens;
    if (opens) inBracket = true;
    if (closes) inBracket = false;
    const dur = Math.max(0, w.end - w.start);
    return {
      text: w.text,
      start: w.start,
      end: w.end,
      bracket,
      caps: isCapsWord(w.text),
      held: isHeldWord(w.text, dur),
    };
  });
}

/** True when most of the main (non-bracket) words of the phrase are shouted. */
export function isCapsPhrase(tokens: IlhamToken[]): boolean {
  const main = tokens.filter((t) => !t.bracket && /[A-Za-z]/.test(t.text));
  if (main.length === 0) return false;
  return main.filter((t) => t.caps).length / main.length >= 0.6;
}

/**
 * Greedy wrap of the whole phrase into short stacked rows. The final layout is used from the
 * first word on, so words never jump between rows as the phrase builds up.
 */
export function layoutIlhamRows(
  tokens: IlhamToken[],
  measure: (text: string) => number,
  fontPx: number
): IlhamRowLayout[] {
  const rows: IlhamRowLayout[] = [];
  const spaceW = measure(' ') || fontPx * 0.22;
  // Main words and [backing vocals] wrap independently, so interleaved timing never splits a row.
  const open: Record<'main' | 'bracket', { row: IlhamRowLayout; w: number } | null> = { main: null, bracket: null };

  tokens.forEach((tok, idx) => {
    const w = measure(tok.text);
    const kind = tok.bracket ? 'bracket' : 'main';
    const limitEm = tok.bracket || tok.caps ? ILHAM_MAX_CAPS_ROW_EM : ILHAM_MAX_ROW_EM;
    const limit = limitEm * fontPx;
    const cur = open[kind];
    const startsNewGroup = tok.bracket && tok.text.includes('[');
    if (!cur || startsNewGroup || cur.w + spaceW + w > limit) {
      const row = { tokenIdx: [idx], bracket: tok.bracket };
      rows.push(row);
      open[kind] = { row, w };
    } else {
      cur.row.tokenIdx.push(idx);
      cur.w += spaceW + w;
    }
  });
  // Backing vocals always sit under the main words, even when they are sung first.
  return [...rows.filter((r) => !r.bracket), ...rows.filter((r) => r.bracket)];
}

/**
 * Held notes ("OOOHHHHHHHH") grow letter by letter while the note rings: about a third of the
 * letters land on the onset, the rest stretch out across the word's duration.
 */
export function ilhamDisplayText(tok: IlhamToken, t: number): string {
  if (!tok.held) return tok.text;
  const chars = Array.from(tok.text);
  const prog = Math.max(0, Math.min(1, (t - tok.start) / Math.max(0.25, (tok.end - tok.start) * 0.85)));
  const n = Math.max(1, Math.min(chars.length, Math.ceil(chars.length * (0.35 + 0.65 * prog))));
  return chars.slice(0, n).join('');
}

export interface IlhamPhraseWindow {
  lineIndex: number;
  /** 0 → fully visible, 1 → fully gone (block blurred out sideways). */
  exitT: number;
  visible: boolean;
}

/**
 * The phrase on screen at `t`: the last line that has started. It stays until the next phrase
 * starts (or a short hold after its end), and blurs out over the final ILHAM_BLOCK_EXIT_SEC.
 */
export function findIlhamPhrase(lines: LyricLine[], t: number): IlhamPhraseWindow {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].start <= t) idx = i;
    else break;
  }
  if (idx < 0) return { lineIndex: -1, exitT: 1, visible: false };
  const line = lines[idx];
  const next = lines[idx + 1];
  const holdEnd = line.end + ILHAM_HOLD_AFTER_END_SEC;
  const goneAt = next ? Math.min(next.start, holdEnd) : holdEnd;
  if (t >= goneAt) return { lineIndex: idx, exitT: 1, visible: false };
  const exitDur = Math.min(ILHAM_BLOCK_EXIT_SEC, Math.max(0.06, (goneAt - line.start) * 0.3));
  const exitT = Math.max(0, Math.min(1, (t - (goneAt - exitDur)) / exitDur));
  return { lineIndex: idx, exitT, visible: true };
}

export type IlhamWatermarkPhase = 'idle' | 'typing' | 'hold' | 'erasing';

export interface IlhamWatermarkState {
  visibleChars: number;
  cursorOn: boolean;
  phase: IlhamWatermarkPhase;
}

const WM_IDLE_SEC = 1.6;
const WM_TYPE_PER_CHAR = 0.17;
const WM_HOLD_SEC = 2.2;
const WM_ERASE_PER_CHAR = 0.18;
const WM_BLINK_PERIOD = 1.0;

/**
 * Typewriter watermark loop measured from the reference clips: a blinking "|" alone, then the
 * handle typed one letter at a time (~6 letters/s), held, erased letter by letter, and again.
 * The cursor is solid while typing or erasing and blinks while idle or holding.
 */
export function computeIlhamWatermarkState(t: number, text: string): IlhamWatermarkState {
  const n = Array.from(text).length;
  const typeDur = n * WM_TYPE_PER_CHAR;
  const eraseDur = n * WM_ERASE_PER_CHAR;
  const cycle = WM_IDLE_SEC + typeDur + WM_HOLD_SEC + eraseDur;
  const local = ((t % cycle) + cycle) % cycle;
  const blink = ((t % WM_BLINK_PERIOD) + WM_BLINK_PERIOD) % WM_BLINK_PERIOD < WM_BLINK_PERIOD * 0.55;

  if (local < WM_IDLE_SEC) return { visibleChars: 0, cursorOn: blink, phase: 'idle' };
  let x = local - WM_IDLE_SEC;
  if (x < typeDur) {
    return { visibleChars: Math.min(n, Math.floor(x / WM_TYPE_PER_CHAR) + 1), cursorOn: true, phase: 'typing' };
  }
  x -= typeDur;
  if (x < WM_HOLD_SEC) return { visibleChars: n, cursorOn: blink, phase: 'hold' };
  x -= WM_HOLD_SEC;
  return {
    visibleChars: Math.max(0, n - Math.floor(x / WM_ERASE_PER_CHAR) - 1),
    cursorOn: true,
    phase: 'erasing',
  };
}

/** Exponential impulse envelope used for beat pulses (camera shake, zoom blur, smears). */
export function impulse(t: number, t0: number, decaySec: number, preSec = 0): number {
  if (t < t0 - preSec) return 0;
  if (t < t0) return preSec > 0 ? (t - (t0 - preSec)) / preSec : 0;
  return Math.exp(-(t - t0) / decaySec);
}

export interface IlhamPulseState {
  /** Strength 0..1 of the strongest recent beat (phrase start, new row, shouted word). */
  beat: number;
  /** Strength 0..1 of a row-break vertical smear. */
  rowSmear: number;
  /** Seed that changes per pulse, for deterministic shake direction. */
  seed: number;
}

export function computeIlhamPulses(
  tokens: IlhamToken[],
  rows: IlhamRowLayout[],
  lineIndex: number,
  lineStart: number,
  t: number
): IlhamPulseState {
  let beat = impulse(t, lineStart, 0.22) * 0.9;
  let rowSmear = 0;
  let seed = lineIndex * 131;
  rows.forEach((row, rIdx) => {
    if (rIdx === 0 || row.bracket) return;
    const first = tokens[row.tokenIdx[0]];
    const s = impulse(t, first.start, 0.07, 0.1);
    if (s > rowSmear) {
      rowSmear = s;
      seed = lineIndex * 131 + rIdx * 17;
    }
    beat = Math.max(beat, impulse(t, first.start, 0.2) * 0.7);
  });
  tokens.forEach((tok, i) => {
    if (tok.caps) {
      const s = impulse(t, tok.start, 0.18) * 0.75;
      if (s > beat) {
        beat = s;
        seed = lineIndex * 131 + i * 7 + 3;
      }
    }
  });
  return { beat: Math.min(1, beat), rowSmear: Math.min(1, rowSmear), seed };
}

/**
 * Glitch slicing for shouted phrases: on for a short burst after every shouted word, plus
 * sparse deterministic bursts while a shouted phrase holds. Returns 0..1 strength.
 */
export function computeIlhamGlitch(tokens: IlhamToken[], lineIndex: number, t: number): number {
  let g = 0;
  for (const tok of tokens) {
    if (!tok.caps || t < tok.start) continue;
    const age = t - tok.start;
    if (age < 0.14) g = Math.max(g, 1 - age / 0.14);
  }
  if (isCapsPhrase(tokens)) {
    const bucket = Math.floor(t / 0.1);
    if (ilhamHash(bucket, lineIndex, 11) < 0.07) g = Math.max(g, 0.45 + ilhamHash(bucket, lineIndex, 12) * 0.4);
  }
  return g;
}
