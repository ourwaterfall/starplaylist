/**
 * "ilham v1" lyric style: pure timing / layout logic.
 *
 * Everything here is a deterministic function of time and lyric data (no DOM, no Math.random),
 * so the live preview and the video export always produce the same frame for the same time.
 * Drawing lives in ilhamRenderer.ts.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { softPulse } from './cameraMotion';
import { WORD_FADE_IN_SEC, wordFadeAlpha } from './wordFade';

/** Styles that draw the imported video behind the lyrics (classic video backdrop, or ilham v1). */
export function styleUsesVideoBackdrop(style: Pick<LyricStyleConfig, 'backdropMode' | 'animationStyle'>): boolean {
  return (
    style.backdropMode === 'video' ||
    style.animationStyle === 'ilham-v1' ||
    style.animationStyle === 'ilham-v1-glow' ||
    // ourplaylist v1: the imported video is the background until clips are added
    style.animationStyle === 'ourplaylist-v1' ||
    // thunderclouds v2: the imported video is the dark night background until clips are added
    style.animationStyle === 'thunderclouds-v2' ||
    // riri v3: the imported video is its background video section until one is picked
    style.animationStyle === 'riri-v3' ||
    // thunderclouds v1: the imported video is the (graded) night-drive background
    style.animationStyle === 'thunderclouds-v1' ||
    // ilham v3: the imported video is the night-highway background, graded dark blue-grey
    style.animationStyle === 'ilham-v3' ||
    // ilham v5: the imported video is the (dark, grey) background, the lyrics over it
    style.animationStyle === 'ilham-v5'
  );
}

/**
 * Word entry, measured on the reference at 30 fps: the new word lands blurred and stretched
 * vertically (~1.35x tall) and is sharp after ~4 frames.
 */
export const ILHAM_WORD_ENTER_SEC = 0.13;
/**
 * While a new word lands, the words already on screen smear sideways (soft horizontal blur, no
 * copies) for ~4 frames, then are sharp again (reference: frames 12–14 of "you're my").
 */
export const ILHAM_NEIGHBOUR_SOFTEN_SEC = 0.14;
/** New-word vertical stretch at its first frame (scaleY = 1 + this). */
export const ILHAM_WORD_STRETCH = 0.35;
/** Phrase exit: the whole block blurs and fades. */
export const ILHAM_BLOCK_EXIT_SEC = 0.26;
/** How long a phrase lingers after its last word when the next phrase is not right behind it. */
export const ILHAM_HOLD_AFTER_END_SEC = 0.9;
/**
 * Max row width in em of regular Arial (measured before any text-width squeeze), fitted to the
 * reference's own wraps: "i got all i need" (6.17 em) and "the sweet life" fit; "when i got you"
 * (6.45 em), "i look around me," and "i'm stuck in the" wrap.
 */
export const ILHAM_MAX_ROW_EM = 6.3;
/** Shouted / bracketed rows are allowed to run wider ("I CAN'T WAKE UP", "[wake me up inside]"). */
export const ILHAM_MAX_CAPS_ROW_EM = 9.0;

export interface IlhamToken {
  text: string;
  /** The word as it finally reads while a word finisher shows part of it (layout only). */
  layout?: string;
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
  const safeStart = Number.isFinite(line.start) ? line.start : 0;
  const safeEnd = Number.isFinite(line.end) && line.end > safeStart ? line.end : safeStart + 0.5;
  const fromWords =
    Array.isArray(line.words) && line.words.length > 0
      ? line.words
          .filter(
            (w) =>
              w &&
              String(w.text || '').trim().length > 0 &&
              Number.isFinite(w.start) &&
              Number.isFinite(w.end)
          )
          .map((w) => ({
            text: String(w.text).trim(),
            layout: w.layoutText ? String(w.layoutText).trim() : undefined,
            start: w.start,
            end: Math.max(w.start, w.end),
            backing: w.backing === true,
          }))
      : [];

  let raw: Array<{ text: string; layout?: string; start: number; end: number; backing?: boolean }> = fromWords;
  if (raw.length === 0) {
    const parts = String(line.text || '').split(/\s+/).filter(Boolean);
    const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
    raw = parts.map((text, i) => ({
      text,
      start: safeStart + i * span,
      end: safeStart + (i + 1) * span,
    }));
  }

  let inBracket = false;
  return raw.map((w) => {
    // the finished word decides the token's kind, so it never changes while the word finishes
    const full = w.layout || w.text;
    const opens = full.includes('[');
    const closes = full.includes(']');
    // lyrics no longer keep brackets (lyricClean.ts): a saved backing-vocal word counts the same
    const bracket = inBracket || opens || w.backing === true;
    if (opens) inBracket = true;
    if (closes) inBracket = false;
    const dur = Math.max(0, w.end - w.start);
    return {
      text: w.text,
      ...(w.layout && w.layout !== w.text ? { layout: w.layout } : {}),
      start: w.start,
      end: w.end,
      bracket,
      caps: isCapsWord(full),
      held: isHeldWord(full, dur),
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
    const w = measure(tok.layout ?? tok.text);
    const kind = tok.bracket ? 'bracket' : 'main';
    const limitEm = tok.bracket || tok.caps ? ILHAM_MAX_CAPS_ROW_EM : ILHAM_MAX_ROW_EM;
    const limit = limitEm * fontPx;
    const cur = open[kind];
    const startsNewGroup = tok.bracket && ((tok.layout ?? tok.text).includes('[') || (idx > 0 && !tokens[idx - 1].bracket));
    if (!cur || startsNewGroup || cur.w + spaceW + w > limit) {
      const row = { tokenIdx: [idx], bracket: tok.bracket };
      rows.push(row);
      open[kind] = { row, w };
    } else {
      cur.row.tokenIdx.push(idx);
      cur.w += spaceW + w;
    }
  });
  // No orphan: a phrase's last word alone on its row rejoins the row above when that row stays
  // within 10 % of the limit (reference: "you're my flash" is one row, 6.7 em).
  const main = rows.filter((r) => !r.bracket);
  if (main.length >= 2) {
    const last = main[main.length - 1];
    const prev = main[main.length - 2];
    const lastTok = tokens[last.tokenIdx[0]];
    if (last.tokenIdx.length === 1 && !lastTok.caps) {
      const rowW = (r: IlhamRowLayout) =>
        r.tokenIdx.reduce((acc, i) => acc + measure(tokens[i].layout ?? tokens[i].text), 0) + Math.max(0, r.tokenIdx.length - 1) * spaceW;
      if (rowW(prev) + spaceW + rowW(last) <= ILHAM_MAX_ROW_EM * fontPx * 1.1) {
        prev.tokenIdx.push(...last.tokenIdx);
        rows.splice(rows.indexOf(last), 1);
      }
    }
  }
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
  if (!Array.isArray(lines) || lines.length === 0 || !Number.isFinite(t)) {
    return { lineIndex: -1, exitT: 1, visible: false };
  }
  let idx = -1;
  let bestStart = -Infinity;
  let nextStart = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const ls = lines[i]?.start;
    if (!Number.isFinite(ls)) continue;
    if (ls <= t) {
      if (ls >= bestStart) {
        bestStart = ls;
        idx = i;
      }
    } else if (ls < nextStart) {
      nextStart = ls;
    }
  }
  if (idx < 0) return { lineIndex: -1, exitT: 1, visible: false };
  const line = lines[idx];
  const lineStart = Number.isFinite(line.start) ? line.start : 0;
  const lineEnd = Number.isFinite(line.end) && line.end >= lineStart ? line.end : lineStart + 0.5;
  const holdEnd = lineEnd + ILHAM_HOLD_AFTER_END_SEC;
  const goneAt = Number.isFinite(nextStart) ? Math.min(nextStart, holdEnd) : holdEnd;
  if (t >= goneAt) return { lineIndex: idx, exitT: 1, visible: false };
  const exitDur = Math.min(ILHAM_BLOCK_EXIT_SEC, Math.max(0.06, (goneAt - lineStart) * 0.3));
  const exitT = Math.max(0, Math.min(1, (t - (goneAt - exitDur)) / exitDur));
  return { lineIndex: idx, exitT, visible: true };
}

/**
 * Smooth beat envelope (0..1) for the camera zoom pulse and the lyric block pulse: phrase start,
 * each new row and each shouted word. Eased attack, exponential release: never a hard jump.
 */
export function computeIlhamBeat(
  tokens: IlhamToken[],
  rows: IlhamRowLayout[],
  lineStart: number,
  t: number
): number {
  let beat = softPulse(t, lineStart, 0.12, 0.42) * 0.9;
  rows.forEach((row, rIdx) => {
    if (rIdx === 0 || row.bracket) return;
    beat = Math.max(beat, softPulse(t, tokens[row.tokenIdx[0]].start, 0.12, 0.36) * 0.4);
  });
  for (const tok of tokens) {
    if (tok.caps) beat = Math.max(beat, softPulse(t, tok.start, 0.1, 0.32) * 0.6);
  }
  return Math.min(1, beat);
}

export interface IlhamWordReveal {
  /** 0..1 opacity. */
  alpha: number;
  /** 0 sharp … 1 fully blurred. */
  blur: number;
  /** Extra vertical scale (0 = none) while the word lands. */
  stretch?: number;
  /** 0..1 sideways smear of an older word while a newer one lands. */
  smear?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);

/**
 * Word reveal: the new word fades in blurred and vertically stretched, sharp after
 * ILHAM_WORD_ENTER_SEC; the words already visible smear sideways briefly (a smooth sine bump),
 * then return sharp. `newestStart` is the start time of the newest visible word in the phrase.
 */
export function computeWordReveal(tokStart: number, newestStart: number, t: number): IlhamWordReveal {
  const age = t - tokStart;
  if (age < 0) return { alpha: 0, blur: 1 };
  if (age < ILHAM_WORD_ENTER_SEC) {
    const p = easeOutCubic(age / ILHAM_WORD_ENTER_SEC);
    // opacity eases in from nothing over WORD_FADE_IN_SEC (smooth, never a pop); blur + stretch
    // still resolve on the reference's quick ~4-frame landing
    return { alpha: wordFadeAlpha(age), blur: 1 - p, stretch: ILHAM_WORD_STRETCH * (1 - p) };
  }
  if (age < WORD_FADE_IN_SEC) {
    const fade = wordFadeAlpha(age);
    const sinceNewest = t - newestStart;
    if (newestStart > tokStart && sinceNewest >= 0 && sinceNewest < ILHAM_NEIGHBOUR_SOFTEN_SEC) {
      const bump = Math.sin(Math.PI * (sinceNewest / ILHAM_NEIGHBOUR_SOFTEN_SEC));
      return { alpha: fade, blur: 0.3 * bump, smear: bump };
    }
    return { alpha: fade, blur: 0 };
  }
  const sinceNewest = t - newestStart;
  if (newestStart > tokStart && sinceNewest >= 0 && sinceNewest < ILHAM_NEIGHBOUR_SOFTEN_SEC) {
    const bump = Math.sin(Math.PI * (sinceNewest / ILHAM_NEIGHBOUR_SOFTEN_SEC));
    return { alpha: 1, blur: 0.3 * bump, smear: bump };
  }
  return { alpha: 1, blur: 0 };
}

/**
 * Toned-down glitch for shouted words: a short, decaying horizontal slice offset right on the
 * shouted word's onset (no duplicated slices, no random bursts). Returns 0..1 strength.
 */
export function computeIlhamGlitch(tokens: IlhamToken[], _lineIndex: number, t: number): number {
  let g = 0;
  for (const tok of tokens) {
    if (!tok.caps || t < tok.start) continue;
    const age = t - tok.start;
    if (age < 0.16) g = Math.max(g, Math.pow(1 - age / 0.16, 2));
  }
  return g * 0.6;
}
