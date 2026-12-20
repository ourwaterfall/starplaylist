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

export const ILHAM_V2_PALETTE: ReadonlyArray<string> = ['#FF2B2B', '#B44BFF', '#22D3FF', '#3BFF5A', '#FFE53B'];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);

/** The phrase's colour: the palette entry for `phraseIndex` when the palette is on, else `accent`. */
export function ilhamV2Accent(phraseIndex: number, palette: boolean, accent: string): string {
  if (!palette) return accent;
  const i = Math.max(0, Math.floor(Number.isFinite(phraseIndex) ? phraseIndex : 0));
  return ILHAM_V2_PALETTE[i % ILHAM_V2_PALETTE.length];
}

/** True when this phrase flashes white (every `every`-th phrase, 0 = never). */
export function ilhamV2Inverted(phraseIndex: number, every: number): boolean {
  const n = Math.round(Number.isFinite(every) ? every : 0);
  if (n <= 0 || !(phraseIndex >= 0)) return false;
  return (phraseIndex + 1) % n === 0;
}

/**
 * Block zoom `age` s into the phrase for Zoom 0..100 (50 = reference). Even phrases ease in from
 * ~88 %, odd ones ease out from ~112 %; both settle in ~0.6 s and keep a slow push-in. Continuous.
 */
export function ilhamV2Zoom(age: number, phraseIndex: number, amount: number): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
  if (k <= 0) return 1;
  const a = Math.max(0, Number.isFinite(age) ? age : 0);
  const from = phraseIndex % 2 === 0 ? -0.12 : 0.12;
  const entry = from * (1 - easeOutCubic(a / 0.6));
  const push = 0.025 * Math.min(a, 4);
  return 1 + k * (entry + push);
}

/**
 * Wave warp: horizontal displacement (in font-size units) of the text at height `y` (font-size
 * units from the block top), `age` s into the phrase, `wordAge` s since the newest word landed.
 * A wave that calms after each word lands, with a faint constant ripple. Warp 0..100 (50 = ref).
 */
export function ilhamV2WaveDx(y: number, t: number, wordAge: number, amount: number): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 50;
  if (k <= 0) return 0;
  const wa = Math.max(0, Number.isFinite(wordAge) ? wordAge : 10);
  const amp = 0.055 * Math.exp(-wa / 0.4) + 0.01;
  return k * amp * Math.sin(2 * Math.PI * (y / 0.85 - t * 1.4));
}

/** Front word colour progress 0..1 (phrase colour → final colour) and its glow 0..1. */
export function ilhamV2WordLand(age: number): { alpha: number; settle: number; glow: number } {
  if (!(age > -1e-9)) return { alpha: 0, settle: 0, glow: 0 };
  return { alpha: smooth(age / 0.12), settle: smooth(age / 0.35), glow: 0.35 + 0.65 * Math.exp(-age / 0.35) };
}

/** Big copy: alpha and how far it has greyed out (0 = deep phrase colour, 1 = grey). */
export function ilhamV2BigLand(age: number): { alpha: number; grey: number } {
  if (!(age > -1e-9)) return { alpha: 0, grey: 0 };
  return { alpha: 0.62 * smooth(age / 0.18), grey: smooth(age / 0.6) };
}

/** Deterministic hash → [0, 1). */
export function ilhamV2Hash(a: number, b = 0, c = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35) ^ Math.imul((c | 0) + 0x27d4eb2f, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

export interface IlhamV2HudItem {
  kind: 'code' | 'digit' | 'line';
  text: string;
  /** Position in frame units; y drifts with time. */
  x: number;
  y: number;
  /** Size in frame heights. */
  size: number;
  alpha: number;
}

const digits = (seed: number, n: number) => {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(ilhamV2Hash(seed, i, 7) * 10);
  return s;
};

/** HUD items for a phrase (seeded by its index), drifting with `t`. */
export function ilhamV2Hud(phraseIndex: number, t: number): IlhamV2HudItem[] {
  const p = Math.max(0, phraseIndex) + 1;
  const out: IlhamV2HudItem[] = [];
  const drift = (i: number) => (Number.isFinite(t) ? t : 0) * (0.006 + 0.01 * ilhamV2Hash(p, i, 3));
  for (let i = 0; i < 6; i++) {
    const r = ilhamV2Hash(p, i, 1);
    const seed = p * 31 + i;
    const text =
      r < 0.35 ? `<${digits(seed, 4)}-${digits(seed + 1, 4)}/${digits(seed + 2, 2)}>` : r < 0.65 ? `CONT ${digits(seed, 8)}` : r < 0.85 ? `${digits(seed, 14)}` : `ERROR-${digits(seed, 6)}`;
    out.push({
      kind: 'code',
      text,
      x: 0.02 + 0.55 * ilhamV2Hash(p, i, 2),
      y: ((0.08 + 0.86 * ilhamV2Hash(p, i, 4) - drift(i)) % 1 + 1) % 1,
      size: 0.035 + 0.02 * ilhamV2Hash(p, i, 5),
      alpha: 0.35 + 0.4 * ilhamV2Hash(p, i, 6),
    });
  }
  for (let i = 0; i < 2; i++) {
    out.push({
      kind: 'digit',
      text: String(Math.floor(ilhamV2Hash(p, i + 20, 1) * 10)),
      x: i === 0 ? 0.02 + 0.08 * ilhamV2Hash(p, i, 8) : 0.82 + 0.1 * ilhamV2Hash(p, i, 8),
      y: ((0.25 + 0.5 * ilhamV2Hash(p, i + 20, 4) - drift(i + 20)) % 1 + 1) % 1,
      size: 0.2 + 0.08 * ilhamV2Hash(p, i + 20, 5),
      alpha: 0.5,
    });
  }
  for (let i = 0; i < 3; i++) {
    out.push({
      kind: 'line',
      text: '',
      x: 0.03 + 0.2 * ilhamV2Hash(p, i + 40, 2),
      y: ((0.1 + 0.8 * ilhamV2Hash(p, i + 40, 4) - drift(i + 40)) % 1 + 1) % 1,
      size: 0.35 + 0.4 * ilhamV2Hash(p, i + 40, 5),
      alpha: 0.5,
    });
  }
  return out;
}

export interface IlhamV2Particle {
  x: number;
  y: number;
  /** radius in frame heights */
  r: number;
  alpha: number;
}

/** Floating, twinkling particles (continuous in t). */
export function ilhamV2Particles(t: number, count = 34): IlhamV2Particle[] {
  const tt = Number.isFinite(t) ? t : 0;
  const out: IlhamV2Particle[] = [];
  for (let i = 0; i < count; i++) {
    const vx = (ilhamV2Hash(i, 1) - 0.5) * 0.02;
    const vy = -0.008 - 0.02 * ilhamV2Hash(i, 2);
    const x = (((ilhamV2Hash(i, 3) + vx * tt) % 1) + 1) % 1;
    const y = (((ilhamV2Hash(i, 4) + vy * tt) % 1) + 1) % 1;
    const tw = 0.5 + 0.5 * Math.sin(tt * (1.5 + 2.5 * ilhamV2Hash(i, 5)) + 6.28 * ilhamV2Hash(i, 6));
    out.push({ x, y, r: 0.0015 + 0.003 * ilhamV2Hash(i, 7), alpha: 0.25 + 0.75 * tw * tw });
  }
  return out;
}
