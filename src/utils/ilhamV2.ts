/**
 * "ilham v2" lyric style (rebuilt 2026-12-20 from two reference clips, 720x720 @ 30 fps, 25 s + 39 s):
 * pure timing / colour / motion logic. Drawing lives in ilhamFxRenderer.ts (it shares the riri v2
 * stack: small Didone capitals in front of a huge copy of the same words).
 *
 * What the references show:
 *  - Square frame on black, with a dim sci-fi HUD in the phrase colour: digit strings
 *    ("<2067-4566/12>", "CONT 65452318"), big blurred seven-segment digits, thin bracket lines,
 *    all soft, drifting slowly; tiny glowing particles float and twinkle.
 *  - Each phrase takes the next colour of a palette (red, purple, cyan, green, yellow) for the HUD,
 *    the glow and the accent row; now and then a phrase flashes white (white frame, near-black text,
 *    grey big copy).
 *  - Front text: white capitals; a one-row phrase, or the second row, is in the phrase colour with
 *    a strong glow. A landing word arrives tinted and glowing in the phrase colour and settles in
 *    ~0.35 s, while the block zooms (a phrase eases in from ~88 % size, or out from ~112 %, then keeps
 *    a slow push) and the letters ripple in a horizontal wave that calms down after the word lands.
 *  - The big copy behind lands in a deep version of the phrase colour and greys out over ~0.6 s,
 *    translucent.
 */

import { shuffledIndex } from './shuffleOrder';

export const ILHAM_V2_PALETTE: ReadonlyArray<string> = ['#FF2B2B', '#B44BFF', '#22D3FF', '#3BFF5A', '#FFE53B'];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const smoother = (v: number) => {
  const x = clamp01(v);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/**
 * The phrase's colour. In the references the colour holds for a couple of phrases and then moves on
 * (red, red, purple, ...), so phrases are grouped in pairs. Palette off = `accent` always.
 */
export function ilhamV2Accent(
  phraseIndex: number,
  palette: boolean,
  accent: string,
  colors: ReadonlyArray<string> = ILHAM_V2_PALETTE,
  order: 'order' | 'random' = 'order'
): string {
  if (!palette) return accent;
  const list = colors && colors.length ? colors : ILHAM_V2_PALETTE;
  const i = Math.max(0, Math.floor(Number.isFinite(phraseIndex) ? phraseIndex : 0));
  const g = Math.floor(i / 2);
  return list[ilhamV2ColorIndex(g, list.length, order)];
}

/**
 * Which colour of an `n`-colour list the phrase group `g` takes. 'order' walks the list; 'random'
 * picks deterministically (same picture in preview and export), never the same colour twice in a
 * row, and uses every colour once before repeating any (a fresh shuffle per round).
 */
export function ilhamV2ColorIndex(g: number, n: number, order: 'order' | 'random' = 'order'): number {
  const N = Math.max(1, Math.floor(n));
  const G = Math.max(0, Math.floor(g));
  if (order !== 'random') return G % N;
  return shuffledIndex(G, N, 7);
}

/** True when this phrase flashes white (every `every`-th phrase, 0 = never). */
export function ilhamV2Inverted(phraseIndex: number, every: number): boolean {
  const n = Math.round(Number.isFinite(every) ? every : 0);
  if (n <= 0 || !(phraseIndex >= 0)) return false;
  return (phraseIndex + 1) % n === 0;
}

/** A flash phrase lands in colour on black, then cuts to white this many seconds in (reference ~0.25 s). */
export const ILHAM_V2_FLASH_AT = 0.25;
/** The white flash eases in over this long (was a hard 1-frame cut, which read as low quality). */
export const ILHAM_V2_FLASH_IN = 0.12;
/** ...and eases back out over this long as its phrase leaves. */
export const ILHAM_V2_FLASH_OUT = 0.16;

/**
 * 0..1 how far a flash phrase has turned white `age` s in with `timeLeft` s to go: eased in from
 * ILHAM_V2_FLASH_AT over ILHAM_V2_FLASH_IN, eased out over the last ILHAM_V2_FLASH_OUT (never
 * lingers into the gap). 0 for a normal phrase.
 */
export function ilhamV2FlashMix(age: number, timeLeft: number, flashPhrase: boolean): number {
  if (!flashPhrase || !(age >= ILHAM_V2_FLASH_AT)) return 0;
  const inK = smooth((age - ILHAM_V2_FLASH_AT) / ILHAM_V2_FLASH_IN);
  const outK = Number.isFinite(timeLeft) ? smooth(Math.max(0, timeLeft) / ILHAM_V2_FLASH_OUT) : 1;
  return inK * outK;
}

/**
 * Which rows take the phrase colour: two-row phrases colour the second row (the reference's
 * "J'ÉTAIS CENSÉ / T'AIMER"); a one-row phrase of one or two words is all colour ("ATTACK",
 * "L'AVERSE"), longer single rows stay white.
 */
export function ilhamV2AccentRow(rowCount: number, row: number, wordsInRow: number): boolean {
  if (rowCount >= 2) return row === rowCount - 1;
  return wordsInRow <= 2;
}

/** Zoom slider 0..100 as a multiple of the reference amount (50 = 1, 0 = still). */
export function ilhamV2ZoomK(amount: number): number {
  return Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
}

/**
 * Zoom of the whole composition `age` s into the phrase for Zoom 0..100 (50 = reference): an
 * eased push-in of ~22 % over ~1.2 s, then a slow creep; on a flash phrase, the cut to white comes
 * with a punch-in (the reference's "ÉTERNEL" grows ~1.6x as it flips). Continuous, never shrinks.
 */
export function ilhamV2Zoom(age: number, phraseIndex: number, amount: number, flash = false): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
  if (k <= 0) return 1;
  const a = Math.max(0, Number.isFinite(age) ? age : 0);
  let z = 0.3 * easeOutCubic(a / 1.2) + 0.03 * Math.min(Math.max(0, a - 1.2), 4);
  if (flash) z += 0.7 * easeOutCubic((a - ILHAM_V2_FLASH_AT) / 0.45);
  void phraseIndex;
  return 1 + k * z;
}

/**
 * Wave warp: horizontal displacement (in font-size units) of the text at height `y` (font-size
 * units from the block top), `wordAge` s since the newest word landed. A ripple that calms right
 * after each word lands, with a faint constant shimmer. Warp 0..100 (50 = ref).
 */
export function ilhamV2WaveDx(y: number, t: number, wordAge: number, amount: number): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
  if (k <= 0) return 0;
  const wa = Math.max(0, Number.isFinite(wordAge) ? wordAge : 10);
  const amp = 0.035 * Math.exp(-wa / 0.25) + 0.005;
  return k * amp * Math.sin(2 * Math.PI * (y / 0.6 - t * 1.6));
}

/**
 * Landing word: fades in from a dim, deep phrase colour through a pale tint of it, then settles on
 * its final colour (white, or the phrase colour on the accent row) in ~0.45 s.
 * `tint` 0 = deep colour, 1 = pale tint; `settle` 0..1 toward the final colour.
 */
export function ilhamV2WordLand(age: number): { alpha: number; tint: number; settle: number; glow: number } {
  if (!(age > -1e-9)) return { alpha: 0, tint: 0, settle: 0, glow: 0 };
  // smoother fade-in (2026-12-20 request): opacity eases in over ~0.36 s (smootherstep, no
  // visible first frame), the tint and settle follow on the same longer curve
  return {
    alpha: smoother(age / 0.36),
    tint: smooth(age / 0.24),
    settle: smooth((age - 0.14) / 0.4),
    glow: (0.4 + 0.6 * Math.exp(-age / 0.45)) * smooth(age / 0.3),
  };
}

/** Big copy: alpha (eases in, slightly behind the front word). */
export function ilhamV2BigLand(age: number): { alpha: number; grey: number } {
  if (!(age > -1e-9)) return { alpha: 0, grey: 0 };
  return { alpha: smoother(age / 0.42), grey: smooth(age / 0.6) };
}

/**
 * Seven-segment-style squared glyphs (the HUD font of the references). Segments a..g on a
 * 1 x 2 box; '<' '>' '/' '-' are strokes.
 */
export const ILHAM_V2_SEGMENTS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abfgcd',
  '-': 'g',
};

export type IlhamV2HudKind = 'code' | 'digit' | 'block' | 'vline' | 'chevron' | 'frame';

export interface IlhamV2HudItem {
  kind: IlhamV2HudKind;
  text: string;
  /** Left / top in frame units. */
  x: number;
  y: number;
  /** Glyph height (code / digit / chevron) or block height, in frame heights. */
  size: number;
  /** Block / frame width in frame widths. */
  w: number;
  alpha: number;
  /** Depth blur in frame heights. */
  blur: number;
  /** Glitch this frame: horizontal tear offset in frame widths (0 = none). */
  tear: number;
}

const digits = (seed: number, n: number) => {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(ilhamV2Hash(seed, i, 7) * 10);
  return s;
};

/**
 * The "matrix glitch" HUD at time `t` for a phrase. Every element lives in short time slices
 * (0.12-0.45 s): each slice it may show or hide and jump to a new place, so the HUD flickers and
 * cuts like the reference, never slides. Deterministic in (phraseIndex, t).
 */
export function ilhamV2Hud(phraseIndex: number, t: number): IlhamV2HudItem[] {
  const p = Math.max(0, Math.floor(phraseIndex)) + 1;
  const tt = Number.isFinite(t) ? t : 0;
  const out: IlhamV2HudItem[] = [];
  const spec: Array<[IlhamV2HudKind, number]> = [
    ['code', 7],
    ['digit', 2],
    ['block', 3],
    ['vline', 2],
    ['chevron', 3],
    ['frame', 1],
  ];
  let id = 0;
  for (const [kind, count] of spec) {
    for (let j = 0; j < count; j++, id++) {
      const dur = 0.12 + 0.33 * ilhamV2Hash(id, 11);
      const off = dur * ilhamV2Hash(id, 12);
      const k = Math.floor((tt + off) / dur);
      const h = (n: number) => ilhamV2Hash(id * 977 + p, k, n);
      if (h(1) > (kind === 'code' ? 0.78 : kind === 'block' ? 0.55 : 0.6)) continue;
      const glitch = h(9) < 0.22;
      const tear = glitch ? (h(10) - 0.5) * 0.08 : 0;
      if (kind === 'code') {
        // strings hold their text for the phrase (seeded by row), only the slice moves them a little
        const row = Math.floor(ilhamV2Hash(p, id, 3) * 8);
        const n = 10 + Math.floor(ilhamV2Hash(p, id, 4) * 7);
        const seed = p * 131 + id;
        const r = ilhamV2Hash(p, id, 5);
        const text = r < 0.45 ? `<${digits(seed, n)}` : r < 0.75 ? `<${digits(seed, 4)}-${digits(seed + 1, 4)}/${digits(seed + 2, 2)}>` : `${digits(seed, n)}>`;
        out.push({
          kind,
          text,
          x: 0.02 + 0.12 * ilhamV2Hash(p, id, 6) + (h(2) - 0.5) * 0.03,
          y: 0.06 + row * 0.115 + (h(3) - 0.5) * 0.02,
          size: 0.032 + 0.016 * ilhamV2Hash(p, id, 7),
          w: 0,
          alpha: 0.3 + 0.45 * h(4),
          blur: h(5) < 0.4 ? 0.004 + 0.006 * h(6) : 0.001,
          tear,
        });
      } else if (kind === 'digit') {
        out.push({
          kind,
          text: String(Math.floor(h(2) * 10)),
          x: j === 0 ? 0.88 + 0.08 * h(3) : -0.02 + 0.06 * h(3),
          y: 0.12 + 0.5 * h(4),
          size: 0.22 + 0.14 * h(5),
          w: 0,
          alpha: 0.45 + 0.4 * h(6),
          blur: 0.002 + 0.01 * h(7),
          tear,
        });
      } else if (kind === 'block') {
        const edge = h(2) < 0.5;
        out.push({
          kind,
          text: '',
          x: edge ? (h(3) < 0.5 ? -0.02 : 0.82) + 0.1 * h(4) : 0.1 + 0.7 * h(4),
          y: 0.02 + 0.9 * h(5),
          size: 0.03 + 0.14 * h(6),
          w: 0.04 + 0.22 * h(7),
          alpha: 0.1 + 0.22 * h(8),
          blur: 0.012 + 0.02 * h(11),
          tear,
        });
      } else if (kind === 'vline') {
        out.push({ kind, text: '', x: j === 0 ? 0.06 + 0.05 * h(2) : 0.9 + 0.06 * h(2), y: 0, size: 1, w: 0, alpha: 0.35 + 0.3 * h(3), blur: 0.001, tear: 0 });
      } else if (kind === 'chevron') {
        out.push({
          kind,
          text: h(2) < 0.5 ? '>' : '<',
          x: h(3) < 0.5 ? 0.02 + 0.06 * h(4) : 0.9 + 0.06 * h(4),
          y: 0.05 + 0.9 * h(5),
          size: 0.03 + 0.02 * h(6),
          w: 0,
          alpha: 0.5 + 0.4 * h(7),
          blur: 0.0015,
          tear: 0,
        });
      } else {
        out.push({ kind, text: '', x: 0.02 + 0.1 * h(2), y: 0.25 + 0.3 * h(3), size: 0.05 + 0.04 * h(4), w: 0.03 + 0.02 * h(5), alpha: 0.4, blur: 0.002, tear: 0 });
      }
    }
  }
  return out;
}

/** Glitch cracks through the letters: thin jagged seams, flickering (reference: hairline lightning). */
export interface IlhamV2Crack {
  /** x of the seam in block-width units (0..1). */
  x: number;
  /** jagged offsets along the seam (block-height units of x shift), one per step */
  path: number[];
  alpha: number;
}

export function ilhamV2Cracks(phraseIndex: number, t: number): IlhamV2Crack[] {
  const p = Math.max(0, Math.floor(phraseIndex)) + 1;
  const tt = Number.isFinite(t) ? t : 0;
  const out: IlhamV2Crack[] = [];
  for (let i = 0; i < 4; i++) {
    const k = Math.floor(tt * 10 + ilhamV2Hash(p, i, 1) * 10);
    if (ilhamV2Hash(p * 7 + i, k, 2) > 0.55) continue;
    const path: number[] = [];
    for (let j = 0; j < 14; j++) path.push((ilhamV2Hash(p * 13 + i, k, 30 + j) - 0.5) * 0.18);
    out.push({ x: ilhamV2Hash(p, i, 3) * 0.9 + 0.05 + (ilhamV2Hash(p, k, 4) - 0.5) * 0.04, path, alpha: 0.45 + 0.5 * ilhamV2Hash(p, k, 5) });
  }
  return out;
}
/** Deterministic hash → [0, 1). */
export function ilhamV2Hash(a: number, b = 0, c = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35) ^ Math.imul((c | 0) + 0x27d4eb2f, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

