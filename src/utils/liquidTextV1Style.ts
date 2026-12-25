/**
 * liquid text v1: the matrix-green liquid edit (reference 1000033653, 1080x1080 = 1:1, 30 fps, 26.9 s).
 *
 * Measured on the reference:
 * - Background: near black (#020403) with a blurred, flickering green HUD (big seven-segment-like
 *   digits, small number strings, brackets, chevrons, thin rules, soft green glows at the edges); its
 *   layout changes about every 0.6 s, always soft.
 * - Lines: small spaced serif caps (front cap ~0.045 H as the block zooms, tracking ~0.18 em, row pitch 1.6 cap), one
 *   lyric line per screen in up to two balanced rows ("THAT'S / OKAY BABY,"), laid out at full width
 *   and revealed word by word in place (fade-up ~0.3 s). Lines alternate white (#F2F2F2, a soft white
 *   glow) and green (#3BD24F); behind each, the same line ~3.2x bigger and faint (grey #8C8C8C /
 *   dark green #1B6B2C at ~45 %), its words appearing with the front ones.
 * - The whole block zooms in slowly (~5 %/s) while the echo drifts left.
 * - Liquid melt (the green lines): ~0.15 s after the last word lands, the letters stretch down
 *   (the last row: up to ~4x tall, cap tops fixed) and the glyph bottoms run into long vertical
 *   liquid streaks, the echo melting further, while a white sheen slides across the green letters.
 * - Exit: a quick sideways smear + fade (~0.25 s), then the next line.
 *
 * Everything is a pure function of the lyric clock (preview = export), with eased continuous motion.
 * All knobs live in ONE nested field `style.liquidTextV1` (Firestore 80-key cap).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

export const LIQUID_V1_VERSION = 1;

export interface LiquidV1Palette {
  id: string;
  label: string;
  bg: string;
  /** Plain lines and their echo. */
  ink: string;
  echo: string;
  /** Accent (melting) lines and their echo. */
  accent: string;
  accentEcho: string;
  /** HUD elements. */
  hud: string;
}

/** The reference's matrix green first, then other terminal colours. */
export const LIQUID_V1_PALETTES: LiquidV1Palette[] = [
  { id: 'matrix', label: 'Matrix (reference)', bg: '#020403', ink: '#F2F2F2', echo: '#8C8C8C', accent: '#3BD24F', accentEcho: '#1B6B2C', hud: '#2FA35A' },
  { id: 'toxic', label: 'Toxic lime', bg: '#030401', ink: '#F4F6EE', echo: '#8F948A', accent: '#A6F23A', accentEcho: '#4C7417', hud: '#7DB82E' },
  { id: 'amber', label: 'Amber terminal', bg: '#060300', ink: '#FFF1DC', echo: '#9A8D7A', accent: '#FFB02E', accentEcho: '#7A4C0C', hud: '#D98A1C' },
  { id: 'cyan', label: 'Cyan grid', bg: '#010406', ink: '#EEF8FF', echo: '#86939C', accent: '#2ED8F2', accentEcho: '#0E5E6E', hud: '#1FA7C0' },
  { id: 'blood', label: 'Red alert', bg: '#060101', ink: '#FFEDED', echo: '#9C8A8A', accent: '#FF2E3B', accentEcho: '#7A0F16', hud: '#C21F2A' },
  { id: 'violet', label: 'Violet', bg: '#040208', ink: '#F4EEFF', echo: '#918A9E', accent: '#A86BFF', accentEcho: '#4B2A80', hud: '#7E4FD0' },
  { id: 'ice', label: 'Ice', bg: '#020306', ink: '#FFFFFF', echo: '#8E96A6', accent: '#8EC5FF', accentEcho: '#2E4F7A', hud: '#5D8FD0' },
  { id: 'rose', label: 'Neon rose', bg: '#060205', ink: '#FFF0F7', echo: '#9C8A94', accent: '#FF4FA3', accentEcho: '#7A1F4F', hud: '#D23A86' },
  { id: 'gold', label: 'Gold', bg: '#050402', ink: '#FFF8E6', echo: '#9A9480', accent: '#E8C25A', accentEcho: '#6E5A1E', hud: '#B8952E' },
  { id: 'mono', label: 'Mono', bg: '#030303', ink: '#F2F2F2', echo: '#8C8C8C', accent: '#BDBDBD', accentEcho: '#505050', hud: '#6E6E6E' },
  { id: 'emerald', label: 'Emerald', bg: '#010503', ink: '#EFFFF6', echo: '#88978E', accent: '#19E68C', accentEcho: '#0A6B40', hud: '#14B070' },
  { id: 'sunset', label: 'Sunset', bg: '#060302', ink: '#FFF3EA', echo: '#9C9088', accent: '#FF7A3D', accentEcho: '#7A3214', hud: '#D2602A' },
];

export const LIQUID_V1_FONTS = [
  { id: 'playfair', label: 'Playfair Display (closest free Didone)', stack: '"Playfair Display", "Bodoni Moda", Didot, Georgia, serif', load: '"Playfair Display"' },
  { id: 'bodoni', label: 'Bodoni Moda', stack: '"Bodoni Moda", "Playfair Display", Didot, Georgia, serif', load: '"Bodoni Moda"' },
] as const;
export const LIQUID_HUD_STACK = '"League Gothic", "OPB Bebas Neue", Impact, sans-serif';

export type LiquidMeltOn = 'accent' | 'all' | 'none';

export interface LiquidTextV1Settings {
  v: number;
  palette: string;
  bg: string;
  ink: string;
  echo: string;
  accent: string;
  accentEcho: string;
  hud: string;
  font: string;
  fontWeight: number;
  /** Front cap height, % of the reference (0.039 H). */
  textSize: number;
  /** Letter spacing, em. */
  tracking: number;
  /** Most words on one row. */
  rowWords: number;
  /** Lines alternate plain / accent; off = all plain. */
  alternate: boolean;
  /** Start with an accent line. */
  startAccent: boolean;
  /** Word fade-up, s. */
  wordFade: number;
  /** Slow zoom of the block, %/s. */
  zoom: number;
  /** Glow on the plain lines, %. */
  glow: number;
  /** The giant faint line behind. */
  echoOn: boolean;
  /** Echo size, x the front. */
  echoScale: number;
  /** Echo opacity, %. */
  echoOpacity: number;
  /** Echo drift, % of W per second. */
  echoDrift: number;
  /** Liquid melt on which lines. */
  meltOn: LiquidMeltOn;
  /** Wait after the last word before melting, s. */
  meltDelay: number;
  /** Melt time, s. */
  meltSec: number;
  /** How tall the letters stretch, % (100 = 4.2x). */
  meltStretch: number;
  /** Streak length, % (100 = 6 caps). */
  meltDrip: number;
  /** White sheen across accent lines. */
  sheenOn: boolean;
  /** Sideways smear exit. */
  smearOn: boolean;
  smearSec: number;
  /** Background HUD. */
  hudOn: boolean;
  /** HUD opacity, %. */
  hudOpacity: number;
  /** HUD changes every N seconds. */
  hudEvery: number;
  /** Soft edge glows, %. */
  hudGlow: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  seed: number;
}

export const LIQUID_V1_DEFAULTS: LiquidTextV1Settings = {
  v: LIQUID_V1_VERSION,
  palette: 'matrix',
  bg: '#020403',
  ink: '#F2F2F2',
  echo: '#8C8C8C',
  accent: '#3BD24F',
  accentEcho: '#1B6B2C',
  hud: '#2FA35A',
  font: 'playfair',
  fontWeight: 600,
  textSize: 100,
  tracking: 0.18,
  rowWords: 3,
  alternate: true,
  startAccent: false,
  wordFade: 0.3,
  zoom: 5,
  glow: 100,
  echoOn: true,
  echoScale: 3.2,
  echoOpacity: 45,
  echoDrift: 1.2,
  meltOn: 'accent',
  meltDelay: 0.15,
  meltSec: 0.75,
  meltStretch: 100,
  meltDrip: 100,
  sheenOn: true,
  smearOn: true,
  smearSec: 0.25,
  hudOn: true,
  hudOpacity: 100,
  hudEvery: 0.6,
  hudGlow: 100,
  wmShow: false,
  wmText: '',
  wmSize: 100,
  seed: 11,
};

export const LIQUID_V1_SPEC = {
  fontWeight: [400, 900],
  textSize: [40, 250],
  tracking: [0, 0.5],
  rowWords: [1, 6],
  wordFade: [0, 1.5],
  zoom: [0, 15],
  glow: [0, 200],
  echoScale: [1.5, 5],
  echoOpacity: [0, 100],
  echoDrift: [-5, 5],
  meltDelay: [0, 2],
  meltSec: [0.2, 3],
  meltStretch: [0, 250],
  meltDrip: [0, 300],
  smearSec: [0.05, 1],
  hudOpacity: [0, 200],
  hudEvery: [0.2, 3],
  hudGlow: [0, 200],
  wmSize: [40, 250],
} as const satisfies Partial<Record<keyof LiquidTextV1Settings, readonly [number, number]>>;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);

export function liquidTextV1Settings(style: Pick<LyricStyleConfig, 'liquidTextV1'> | null | undefined): LiquidTextV1Settings {
  const r = (style?.liquidTextV1 && typeof style.liquidTextV1 === 'object' ? style.liquidTextV1 : {}) as Record<string, unknown>;
  const D = LIQUID_V1_DEFAULTS;
  const out = { ...D };
  const o = out as unknown as Record<string, unknown>;
  for (const [k, [lo, hi]] of Object.entries(LIQUID_V1_SPEC)) {
    const v = r[k];
    o[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : (D as unknown as Record<string, unknown>)[k];
  }
  out.rowWords = Math.round(out.rowWords);
  out.fontWeight = Math.round(out.fontWeight / 100) * 100;
  for (const k of ['alternate', 'startAccent', 'echoOn', 'sheenOn', 'smearOn', 'hudOn', 'wmShow'] as const) out[k] = typeof r[k] === 'boolean' ? (r[k] as boolean) : D[k];
  for (const k of ['bg', 'ink', 'echo', 'accent', 'accentEcho', 'hud'] as const) out[k] = hex(r[k], D[k]);
  out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || LIQUID_V1_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  out.font = typeof r.font === 'string' && (LIQUID_V1_FONTS.some((f) => f.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font;
  out.meltOn = r.meltOn === 'accent' || r.meltOn === 'all' || r.meltOn === 'none' ? r.meltOn : D.meltOn;
  out.wmText = typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  out.v = LIQUID_V1_VERSION;
  return out;
}

export function liquidV1Colors(s: Pick<LiquidTextV1Settings, 'palette' | 'bg' | 'ink' | 'echo' | 'accent' | 'accentEcho' | 'hud'>): Omit<LiquidV1Palette, 'id' | 'label'> {
  const p = LIQUID_V1_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, ink: p.ink, echo: p.echo, accent: p.accent, accentEcho: p.accentEcho, hud: p.hud } : { bg: s.bg, ink: s.ink, echo: s.echo, accent: s.accent, accentEcho: s.accentEcho, hud: s.hud };
}

export function liquidV1Stack(font: string): string {
  const f = LIQUID_V1_FONTS.find((x) => x.id === font);
  if (f) return f.stack;
  if (font.startsWith('custom:')) return `"${font.slice(7).replace(/"/g, '')}", ${LIQUID_V1_FONTS[0].stack}`;
  return LIQUID_V1_FONTS[0].stack;
}

/**
 * Splits a line into one row (short lines: at most 9 letters, or one word) or balanced rows of at
 * most `max` words, the split that evens the letter counts (ties: the longer row second), like the
 * reference's "WAIT FOR ME / TO COME HOME", "AND IF YOU / HURT ME", "THAT'S / OKAY BABY,".
 */
export function liquidV1Rows<T extends { text: string }>(words: T[], max: number): T[][] {
  const n = words.length;
  if (!n) return [];
  const len = (ws: T[]) => ws.reduce((a, w) => a + w.text.replace(/[^\p{L}\p{N}]/gu, '').length, 0);
  if (n === 1 || (len(words) <= 9 && n <= max)) return [words];
  const rowsNeeded = Math.max(2, Math.ceil(n / Math.max(1, max)));
  if (rowsNeeded > 2) {
    const per = Math.ceil(n / rowsNeeded);
    const out: T[][] = [];
    for (let i = 0; i < n; i += per) out.push(words.slice(i, i + per));
    return out;
  }
  let best = 1;
  let bestD = Infinity;
  for (let k = 1; k < n; k++) {
    if (k > max || n - k > max) continue;
    const d = Math.abs(len(words.slice(0, k)) - len(words.slice(k))) - (len(words.slice(k)) >= len(words.slice(0, k)) ? 0.5 : 0);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return [words.slice(0, best), words.slice(best)];
}

/** Is line i an accent (green) line? */
export function liquidV1IsAccent(i: number, s: Pick<LiquidTextV1Settings, 'alternate' | 'startAccent'>): boolean {
  if (!s.alternate) return false;
  return (i % 2 === 1) !== s.startAccent;
}

/** The melt amount (0..1) of a line at t: eases in after the last word, until the line leaves. */
export function liquidV1Melt(lastWordStart: number, s: Pick<LiquidTextV1Settings, 'meltDelay' | 'meltSec'>, t: number): number {
  const u = (t - lastWordStart - s.meltDelay) / Math.max(0.05, s.meltSec);
  if (u <= 0) return 0;
  // the letters give way at once and slow down as they run (ease-out), then keep creeping a little
  const x = Math.min(1, u);
  return 0.88 * x * (2 - x) + 0.12 * Math.min(1, Math.max(0, u - 1) * 0.5);
}

/** The line on screen at t and its exit progress (0 = fully up, 1 = gone). */
export function liquidV1LineAt(lines: readonly LyricLine[], t: number, smearSec: number, hold = 1.0): { index: number; exit: number; until: number } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (t < l.start) continue;
    const next = lines[i + 1];
    const until = next ? Math.min(next.start - 0.05, l.end + hold) : l.end + hold;
    if (t >= until) return null;
    const exit = smearSec > 0 ? Math.max(0, Math.min(1, (t - (until - smearSec)) / smearSec)) : 0;
    return { index: i, exit, until };
  }
  return null;
}

export const LIQUID_V1_FONT_LOADS: readonly string[] = ['600 64px "Playfair Display"', '400 64px "Playfair Display"', '400 64px "League Gothic"'];

export function liquidTextV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'liquidTextV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'liquid-text-v1') return [];
  const s = liquidTextV1Settings(style);
  const out = new Set<string>(LIQUID_V1_FONT_LOADS);
  const f = LIQUID_V1_FONTS.find((x) => x.id === s.font);
  if (f) out.add(`${s.fontWeight} 64px ${f.load}`);
  else if (s.font.startsWith('custom:')) out.add(`${s.fontWeight} 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
