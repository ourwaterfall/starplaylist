/**
 * liquid text v2: the "Dripping liquid text effect" (reference 1000033654, 2160x3840 = 9:16, 30 fps,
 * credited NOMAD VIKAS). Heavy rounded black caps (#262626) on a light grey (#F4F4F4), a small spaced
 * caption at the top and the handle (bold first word) at the bottom. One letter at a time sags,
 * oozes a long drip that pinches off and falls as a thin stretched drop with a light streak in it,
 * while the stub springs back into the letter; the next letter starts as the drop falls (L, then D,
 * then U, then the Q's tail in the reference, ~1.1 s apart).
 *
 * Measured on the reference (at 1080x1920): word cap 130 px (0.068 H), word width 62.5 % W at a
 * 112 % horizontal stretch of Gabarito Black, centred at 0.50 H; caption cap 45 px (0.023 H) at
 * 0.112 H in Roboto Regular with 0.04 em tracking; handle at 0.85 H; drip ooze 0.85-0.95 s to a
 * 1.8-2.2 cap length, drop ~1.5 cap long falling out of frame in ~0.4 s.
 *
 * Lyrics: the current line is the word block (wrapped to rows when long), words fade up as they are
 * sung, and the drips run along the bottom row. Everything is a pure function of the lyric clock.
 * All knobs live in ONE nested field `style.liquidTextV2` (Firestore 80-key cap).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

export const LIQUID_V2_VERSION = 1;

export interface LiquidV2Palette {
  id: string;
  label: string;
  bg: string;
  ink: string;
  /** Caption / handle colour. */
  sub: string;
  /** Light streak inside the falling drops. */
  shine: string;
}

/** The reference's grey + ink first, then variants in the same two-tone spirit. */
export const LIQUID_V2_PALETTES: LiquidV2Palette[] = [
  { id: 'reference', label: 'Reference grey', bg: '#F4F4F4', ink: '#262626', sub: '#262626', shine: '#F4F4F4' },
  { id: 'ink', label: 'Ink (inverted)', bg: '#141414', ink: '#F2F2F2', sub: '#E6E6E6', shine: '#141414' },
  { id: 'paper', label: 'Warm paper', bg: '#F3EEE4', ink: '#2A221B', sub: '#2A221B', shine: '#F3EEE4' },
  { id: 'blood', label: 'Blood', bg: '#F4F1EF', ink: '#B3121B', sub: '#3A0A0D', shine: '#FFD9DB' },
  { id: 'honey', label: 'Honey', bg: '#FFF6E2', ink: '#D98E04', sub: '#5A3B00', shine: '#FFF1C9' },
  { id: 'slime', label: 'Slime', bg: '#101410', ink: '#7CFF3A', sub: '#B9FF94', shine: '#E6FFD6' },
  { id: 'chocolate', label: 'Chocolate', bg: '#F5E9DD', ink: '#4A2A17', sub: '#4A2A17', shine: '#F5E9DD' },
  { id: 'ocean', label: 'Ocean', bg: '#EAF4FB', ink: '#0B4F8A', sub: '#0B2F52', shine: '#D9EEFF' },
  { id: 'bubblegum', label: 'Bubblegum', bg: '#FFE6F1', ink: '#E0337E', sub: '#7A1442', shine: '#FFF0F7' },
  { id: 'mercury', label: 'Mercury', bg: '#1C1F24', ink: '#C9CED6', sub: '#9AA1AB', shine: '#FFFFFF' },
  { id: 'gold', label: 'Molten gold', bg: '#121010', ink: '#E7B53C', sub: '#E7B53C', shine: '#FFF3C4' },
  { id: 'lilac', label: 'Lilac', bg: '#F1ECFA', ink: '#5B3FA8', sub: '#2E1F5C', shine: '#FBF8FF' },
  { id: 'mint', label: 'Mint', bg: '#E9F7F1', ink: '#0E7A57', sub: '#0B4532', shine: '#F4FFFA' },
  { id: 'tar', label: 'Tar on bone', bg: '#E9E4DA', ink: '#111111', sub: '#111111', shine: '#E9E4DA' },
];

export const LIQUID_V2_FONTS = [
  { id: 'gabarito', label: 'Gabarito Black (closest free face)', stack: '"Liquid Gabarito", "Gabarito", "Archivo Black", "Arial Black", sans-serif', weight: 900, load: '"Liquid Gabarito"' },
  { id: 'archivo', label: 'Archivo Black', stack: '"OPB Archivo Black", "Archivo Black", "Arial Black", sans-serif', weight: 400, load: '"OPB Archivo Black"' },
  { id: 'anton', label: 'Anton', stack: '"Op2 Big", "Anton", Impact, sans-serif', weight: 400, load: '"Op2 Big"' },
] as const;
export const LIQUID_SUB_STACK = '"Liquid Roboto", "Roboto", "Onest", "Helvetica Neue", Arial, sans-serif';

export interface LiquidTextV2Settings {
  v: number;
  palette: string;
  bg: string;
  ink: string;
  sub: string;
  shine: string;
  font: string;
  /** Word cap height, % of the reference (0.068 H). */
  textSize: number;
  /** Horizontal stretch of the word face, % (reference 112). */
  stretch: number;
  /** Widest the word block may be, % of the frame width. */
  maxWidth: number;
  /** Most words on one row. */
  rowWords: number;
  upper: boolean;
  /** Vertical centre of the block, % of the height. */
  posY: number;
  /** Word fade-up time, s. */
  wordFade: number;
  /** Line fade-out time, s. */
  lineFade: number;
  /** Drips on. */
  dripOn: boolean;
  /** A new drip every N seconds. */
  dripEvery: number;
  /** Ooze time before the drop lets go, s. */
  dripOoze: number;
  /** Drip length, % of the reference (2 x cap). */
  dripLength: number;
  /** Viscosity, %. */
  dripGoo: number;
  /** Drip width, % of the letter stem. */
  dripWidth: number;
  /** How many letters drip at once. */
  dripsAtOnce: number;
  /** Fall speed, %. */
  fallSpeed: number;
  /** The light streak in the drops. */
  shineOn: boolean;
  /** Caption at the top. */
  topOn: boolean;
  topText: string;
  /** Caption size, %. */
  topSize: number;
  /** Handle at the bottom. */
  wmShow: boolean;
  /** Handle text ('' = the family creator handle). */
  wmText: string;
  wmSize: number;
  seed: number;
}

export const LIQUID_V2_DEFAULTS: LiquidTextV2Settings = {
  v: LIQUID_V2_VERSION,
  palette: 'reference',
  bg: '#F4F4F4',
  ink: '#262626',
  sub: '#262626',
  shine: '#F4F4F4',
  font: 'gabarito',
  textSize: 100,
  stretch: 118,
  maxWidth: 82,
  rowWords: 3,
  upper: true,
  posY: 50,
  wordFade: 0.18,
  lineFade: 0.22,
  dripOn: true,
  dripEvery: 1.15,
  dripOoze: 0.9,
  dripLength: 100,
  dripGoo: 55,
  dripWidth: 100,
  dripsAtOnce: 1,
  fallSpeed: 100,
  shineOn: true,
  topOn: true,
  topText: 'DRIPPING LIQUID TEXT EFFECT',
  topSize: 100,
  wmShow: true,
  wmText: '',
  wmSize: 100,
  seed: 7,
};

export const LIQUID_V2_SPEC = {
  textSize: [40, 220],
  stretch: [70, 150],
  maxWidth: [40, 96],
  rowWords: [1, 6],
  posY: [25, 75],
  wordFade: [0, 1],
  lineFade: [0, 1],
  dripEvery: [0.4, 4],
  dripOoze: [0.3, 3],
  dripLength: [20, 300],
  dripGoo: [0, 100],
  dripWidth: [30, 200],
  dripsAtOnce: [1, 6],
  fallSpeed: [20, 300],
  topSize: [40, 250],
  wmSize: [40, 250],
} as const satisfies Partial<Record<keyof LiquidTextV2Settings, readonly [number, number]>>;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);

export function liquidTextV2Settings(style: Pick<LyricStyleConfig, 'liquidTextV2'> | null | undefined): LiquidTextV2Settings {
  const r = (style?.liquidTextV2 && typeof style.liquidTextV2 === 'object' ? style.liquidTextV2 : {}) as Record<string, unknown>;
  const D = LIQUID_V2_DEFAULTS;
  const out = { ...D };
  const o = out as unknown as Record<string, unknown>;
  for (const [k, [lo, hi]] of Object.entries(LIQUID_V2_SPEC)) {
    const v = r[k];
    o[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : (D as unknown as Record<string, unknown>)[k];
  }
  out.rowWords = Math.round(out.rowWords);
  out.dripsAtOnce = Math.round(out.dripsAtOnce);
  for (const k of ['upper', 'dripOn', 'shineOn', 'topOn', 'wmShow'] as const) out[k] = typeof r[k] === 'boolean' ? (r[k] as boolean) : D[k];
  for (const k of ['bg', 'ink', 'sub', 'shine'] as const) out[k] = hex(r[k], D[k]);
  out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || LIQUID_V2_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  out.font = typeof r.font === 'string' && (LIQUID_V2_FONTS.some((f) => f.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font;
  out.topText = typeof r.topText === 'string' ? r.topText.slice(0, 64) : D.topText;
  out.wmText = typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  out.v = LIQUID_V2_VERSION;
  return out;
}

export function liquidV2Colors(s: Pick<LiquidTextV2Settings, 'palette' | 'bg' | 'ink' | 'sub' | 'shine'>): Omit<LiquidV2Palette, 'id' | 'label'> {
  const p = LIQUID_V2_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, ink: p.ink, sub: p.sub, shine: p.shine } : { bg: s.bg, ink: s.ink, sub: s.sub, shine: s.shine };
}

export function liquidV2Face(font: string): { stack: string; weight: number } {
  const f = LIQUID_V2_FONTS.find((x) => x.id === font);
  if (f) return { stack: f.stack, weight: f.weight };
  if (font.startsWith('custom:')) return { stack: `"${font.slice(7).replace(/"/g, '')}", ${LIQUID_V2_FONTS[0].stack}`, weight: 900 };
  return { stack: LIQUID_V2_FONTS[0].stack, weight: 900 };
}

/** Splits a line's words into rows of at most `max` words, balanced (3 + 2, not 4 + 1). */
export function liquidRows<T>(words: T[], max: number): T[][] {
  const n = words.length;
  if (!n) return [];
  const rows = Math.ceil(n / Math.max(1, max));
  const per = Math.ceil(n / rows);
  const out: T[][] = [];
  for (let i = 0; i < n; i += per) out.push(words.slice(i, i + per));
  return out;
}

/**
 * Which drip column the j-th drip of a line uses: the reference goes first letter, last letter, then
 * the widest round bottoms (L, D, U, then the Q's tail of LIQUID; the thin I stems wait), then repeats.
 */
export function liquidDripOrder(widths: readonly number[]): number[] {
  const n = widths.length;
  if (n <= 0) return [];
  if (n === 1) return [0];
  const rest = widths.map((w, i) => ({ w, i })).slice(1, n - 1).sort((a, b) => b.w - a.w || b.i - a.i).map((x) => x.i);
  return [0, n - 1, ...rest];
}

/** The line on screen at t (held through short gaps) and how visible it is. */
export function liquidLineAt(lines: readonly LyricLine[], t: number, hold = 1.2): { index: number; alpha: number } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (t < l.start) continue;
    const next = lines[i + 1];
    const until = next ? Math.min(next.start, l.end + hold) : l.end + hold;
    if (t >= until) return null;
    return { index: i, alpha: 1 };
  }
  return null;
}

export const LIQUID_V2_FONT_LOADS: readonly string[] = ['900 64px "Liquid Gabarito"', '400 32px "Liquid Roboto"', '700 32px "Liquid Roboto"'];

export function liquidTextV2FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'liquidTextV2'> | null | undefined): string[] {
  if (style?.animationStyle !== 'liquid-text-v2') return [];
  const s = liquidTextV2Settings(style);
  const out = new Set<string>(LIQUID_V2_FONT_LOADS);
  const f = LIQUID_V2_FONTS.find((x) => x.id === s.font);
  if (f) out.add(`${f.weight} 64px ${f.load}`);
  else if (s.font.startsWith('custom:')) out.add(`900 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
