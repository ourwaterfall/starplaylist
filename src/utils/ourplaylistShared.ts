/**
 * Shared by ourplaylist v1 and v2: pure (DOM-free, unit-tested) pieces.
 *  - The big-word font list (12 bundled SIL OFL display faces + 5 personal-use library faces, see public/fonts/README-fonts.md).
 *  - Corner decorations (small shapes in two opposite corners that stay put or swap to the other
 *    two corners on every new line / word).
 *  - The word fill-in of a big word (the part already sung is filled, the rest outlined / dim).
 */

import { syllableStepAt, syllableSteps } from './syllableTiming';
import { OP_SYMBOL_PAINT_MODES, opSymbolWasOutline, sanitizeSymbol, type OpSymbolPaintMode } from './opSymbols';
import { OP2_TEXTFX_DEFAULTS, op2FontAltFaces, sanitizeFontList } from './op2TextFx';
import { OP2_FONTS_V20, op2FontLoadsFor } from './op2Fonts';
import { libFontById, libFontLoad } from './lyricFontLibrary';
import { sharedFont } from './fontCatalogue';

// ---- Big-word fonts --------------------------------------------------------------------------------

export interface OpBigFont {
  id: string;
  label: string;
  /** CSS family the @font-face (src/index.css) and the frame harness register it under. */
  family: string;
  weight: number;
  /** Cap height per em, used until the real glyphs are measured. */
  capEm: number;
  /** Horizontal squeeze at "Big width 100 %" (Anton is squeezed to 52 % as the reference). */
  squeeze: number;
  /** File in public/fonts. */
  file: string;
}

/** The 17 big-word faces (12 OFL, then 5 personal-use), best first. Anton (squeezed) is the ourplaylist v2 reference. */
export const OP_BIG_FONTS: OpBigFont[] = [
  { id: 'anton', label: 'Anton (reference)', family: 'Op2 Big', weight: 400, capEm: 0.86, squeeze: 0.52, file: 'Anton-Regular.woff' },
  { id: 'bebas', label: 'Bebas Neue', family: 'OPB Bebas Neue', weight: 400, capEm: 0.7, squeeze: 0.8, file: 'BebasNeue-Regular.woff2' },
  { id: 'league-gothic', label: 'League Gothic', family: 'League Gothic', weight: 400, capEm: 0.74, squeeze: 0.85, file: 'LeagueGothic-Regular.woff2' },
  { id: 'oswald', label: 'Oswald Bold', family: 'OPB Oswald', weight: 700, capEm: 0.81, squeeze: 0.7, file: 'Oswald-Bold.woff2' },
  { id: 'big-shoulders', label: 'Big Shoulders Black', family: 'OPB Big Shoulders', weight: 900, capEm: 0.8, squeeze: 0.75, file: 'BigShouldersDisplay-Black.woff2' },
  { id: 'six-caps', label: 'Six Caps', family: 'OPB Six Caps', weight: 400, capEm: 0.85, squeeze: 1, file: 'SixCaps-Regular.woff2' },
  { id: 'teko', label: 'Teko Bold', family: 'OPB Teko', weight: 700, capEm: 0.64, squeeze: 1, file: 'Teko-Bold.woff2' },
  { id: 'archivo-black', label: 'Archivo Black', family: 'OPB Archivo Black', weight: 400, capEm: 0.69, squeeze: 1, file: 'ArchivoBlack-Regular.woff2' },
  { id: 'bowlby', label: 'Bowlby One', family: 'OPB Bowlby One', weight: 400, capEm: 0.76, squeeze: 1, file: 'BowlbyOne-Regular.woff2' },
  { id: 'alfa-slab', label: 'Alfa Slab One', family: 'OPB Alfa Slab One', weight: 400, capEm: 0.78, squeeze: 1, file: 'AlfaSlabOne-Regular.woff2' },
  { id: 'dela-gothic', label: 'Dela Gothic One', family: 'OPB Dela Gothic One', weight: 400, capEm: 0.74, squeeze: 1, file: 'DelaGothicOne-Regular.woff2' },
  { id: 'rubik-mono', label: 'Rubik Mono One', family: 'OPB Rubik Mono One', weight: 400, capEm: 0.7, squeeze: 1, file: 'RubikMonoOne-Regular.woff2' },
  // 2026-12-29 lyric font library (lyricFontLibrary.ts): free for personal use only (README-fonts.md)
  { id: 'victory-striker', label: 'Victory Striker Sans (personal use)', family: 'Victory Striker Sans', weight: 400, capEm: 0.7, squeeze: 1, file: 'VictoryStrikerSansDemo.woff2' },
  { id: 'might', label: 'Might (personal use)', family: 'Might', weight: 400, capEm: 0.68, squeeze: 1, file: 'Might-Regular.woff2' },
  { id: 'breaking', label: 'Breaking (personal use)', family: 'Breaking', weight: 400, capEm: 0.68, squeeze: 1, file: 'Breaking-Regular.woff2' },
  { id: 'marathon', label: 'Marathon (personal use)', family: 'Marathon', weight: 400, capEm: 0.68, squeeze: 1, file: 'Marathon-Regular.woff2' },
  { id: 'biscora', label: 'Biscora (personal use)', family: 'Biscora', weight: 400, capEm: 0.68, squeeze: 1, file: 'Biscora-Regular.woff2' },
];

/** ourplaylist v1's own reference face for the huge first word (the line font, Arial Narrow). */
export const OP_BIG_FONT_LINE = 'line';
/** Prefix of a big font the user uploaded ("user:<registered family>"). */
export const OP_BIG_FONT_USER = 'user:';

export function opBigFontById(id: string): OpBigFont | null {
  return OP_BIG_FONTS.find((f) => f.id === id) ?? null;
}

/**
 * Validates a saved big-font choice: a shared-list face (the 19 faces every style now offers, old ids
 * such as 'bebas' / 'oswald' / the library ids migrate to their shared id), a bundled style face
 * that is not in the shared list (Anton, League Gothic, ...), an uploaded family, or `extra`.
 */
export function sanitizeBigFont(v: unknown, d: string, extra: readonly string[] = []): string {
  if (typeof v !== 'string') return d;
  const shared = sharedFont(v);
  if (shared) return shared.id;
  if (opBigFontById(v) || extra.includes(v)) return v;
  if (v.startsWith(OP_BIG_FONT_USER)) {
    const fam = v.slice(OP_BIG_FONT_USER.length).replace(/"/g, '').trim().slice(0, 80);
    return fam ? OP_BIG_FONT_USER + fam : d;
  }
  return d;
}

/** Every font load a style needs before its first exported frame (canvas font strings). */
export function opBigFontLoads(id: string): string[] {
  const shared = sharedFont(id);
  if (shared) return [shared.load];
  const f = opBigFontById(id);
  if (f) return [`${f.weight} 96px "${f.family}"`];
  if (id.startsWith(OP_BIG_FONT_USER)) return [`400 96px "${id.slice(OP_BIG_FONT_USER.length)}"`];
  return [];
}

/** ourplaylist v2's big-word face: Bebas Neue since v7 (a save before v7 still on the old default Anton moves to it, as migrateOp2 does). Shared-list id since 2026-12-31 ('bebas' migrates to it). */
export const OP2_BIG_FONT_DEFAULT = 'bebas-neue';
export function op2SavedBigFont(raw: { bigFont?: unknown; v?: unknown } | undefined): string {
  const f = raw?.bigFont;
  const v = typeof raw?.v === 'number' ? raw.v : 1;
  if (typeof f !== 'string' || (v < 7 && f === 'anton')) return OP2_BIG_FONT_DEFAULT;
  return f;
}

/**
 * Canvas font loads an ourplaylist v1 / v2 project needs before its first frame (the chosen big-word
 * face, the Onest line fallback and Coolvetica Rg when installed / uploaded). Empty for other styles.
 */
/** 2026-12-31 the ourplaylist v2 Font changer random-face loads only (the ones the preview may cap). */
export function ourplaylistRandomLoads(style: { animationStyle?: string; ourplaylist2?: unknown } | null | undefined): string[] {
  if (style?.animationStyle !== 'ourplaylist-v2') return [];
  const raw = style.ourplaylist2 as { v?: unknown; fontRandOn?: unknown; fontRandList?: unknown; fontRandPick?: unknown; fontRandAltA?: unknown; fontRandAltB?: unknown } | undefined;
  if (raw?.fontRandOn !== true) return [];
  const oldSave = typeof raw.v === 'number' && raw.v < 21;
  const ids = sanitizeFontList(raw.fontRandList, oldSave ? OP2_FONTS_V20 : OP2_TEXTFX_DEFAULTS.fontRandList);
  const alt = raw.fontRandPick === 'alternate' ? op2FontAltFaces(raw) : null;
  return op2FontLoadsFor(alt ? [...alt.filter((x) => !ids.includes(x)), ...ids] : ids);
}

export function ourplaylistFontLoads(style: { animationStyle?: string; ourplaylist?: unknown; ourplaylist2?: unknown } | null | undefined): string[] {
  const id = style?.animationStyle;
  if (id !== 'ourplaylist-v1' && id !== 'ourplaylist-v2') return [];
  const raw = (id === 'ourplaylist-v1' ? style?.ourplaylist : style?.ourplaylist2) as { bigFont?: unknown } | undefined;
  const big = id === 'ourplaylist-v1' ? (typeof raw?.bigFont === 'string' ? raw.bigFont : '') : op2SavedBigFont(raw as { bigFont?: unknown; v?: unknown } | undefined);
  // v16 Script overlay on ourplaylist v2 big words: Italianno ("Thunder Script", src/index.css)
  const script = id === 'ourplaylist-v2' && (raw as { scriptOn?: unknown } | undefined)?.scriptOn === true ? ['400 96px "Thunder Script"'] : [];
  // (v19's Liquid text v1 Bodoni face is no longer used since v20: the style keeps its own fonts)
  // v20 Font changer (big words; Random font until v22): the selected elegant faces
  const rf = id === 'ourplaylist-v2' ? (raw as { fontRandOn?: unknown; fontRandList?: unknown; fontRandPick?: unknown; fontRandAltA?: unknown; fontRandAltB?: unknown } | undefined) : undefined;
  // (only the selected faces are registered and loaded: v21 has 50 + v22's Mickten, Berkshire Swash
  // and Coolvetica Rg; a pre-v21 save that never chose = the v20 six)
  const oldSave = rf && typeof (rf as { v?: unknown }).v === 'number' && ((rf as { v: number }).v < 21);
  let elegant: string[] = [];
  if (rf?.fontRandOn === true) {
    const ids = sanitizeFontList(rf.fontRandList, oldSave ? OP2_FONTS_V20 : OP2_TEXTFX_DEFAULTS.fontRandList);
    // v22 Alternate two faces: its two faces load first (so the preview's eager cap keeps them)
    const alt = rf.fontRandPick === 'alternate' ? op2FontAltFaces(rf) : null;
    elegant = op2FontLoadsFor(alt ? [...alt.filter((x) => !ids.includes(x)), ...ids] : ids);
  }
  // 2026-12-31 the random-face loads alone (styleFontLoads caps these in preview; fixed loads are never cut)
  void elegant;
  // 2026-12-29 Normal words font from the lyric font library (ourplaylist v2 lineFont)
  const lf = id === 'ourplaylist-v2' ? libFontById((raw as { lineFont?: unknown } | undefined)?.lineFont) : null;
  // 2026-12-31 any shared-list face picked for the normal words (the whole 19 now, not only the six library faces)
  const sharedLine = id === 'ourplaylist-v2' ? sharedFont((raw as { lineFont?: unknown } | undefined)?.lineFont) : null;
  const lineLoads = [...(sharedLine ? [sharedLine.load] : []), ...(lf ? [libFontLoad(lf)] : [])];
  return ['800 48px "Onest"', '700 48px "Onest"', '400 48px "Coolvetica Rg"', ...opBigFontLoads(big), ...lineLoads, ...script, ...elegant];
}

// ---- Corner decorations ------------------------------------------------------------------------------

/** A side / corner symbol: any id of the symbol set (src/utils/opSymbols.ts). */
export type OpDecoShape = string;
/** The 8 original corner shapes (kept for their polygon helper); the picker offers all of OP_SYMBOL_IDS. */
export const OP_DECO_SHAPES: Array<[OpDecoShape, string]> = [
  ['sparkle', 'Sparkle'],
  ['star', 'Star'],
  ['star7', '7-point star'],
  ['asterisk', 'Asterisk'],
  ['diamond', 'Diamond'],
  ['heart', 'Heart'],
  ['ring', 'Ring'],
  ['cross', 'Cross'],
];
/** 'stay' = always the same corners; 'switch' = jump to the opposite corners on every new line / word. */
export type OpDecoMode = 'stay' | 'switch';
/**
 * Where the symbols sit: two opposite corners (top-left + bottom-right, top-right + bottom-left),
 * all four corners, the middle of the left and right edges ('sides'), or the two top / bottom corners.
 */
export type OpDecoPair = 'tlbr' | 'trbl' | 'all' | 'sides' | 'top' | 'bottom';
export const OP_DECO_PAIRS: readonly OpDecoPair[] = ['tlbr', 'trbl', 'all', 'sides', 'top', 'bottom'];
export type OpDecoSwitchOn = 'line' | 'word';
/**
 * Where the symbols sit:
 *  - 'peek' (ourplaylist v2 default since 2026-12-22, the user's reference video): each symbol's
 *    centre sits just inside its corner (decoPeek % of the short side in from both edges), so it
 *    is big and mostly in view with its spikes running off the edges, spinning around that point.
 *  - 'bleed': the centre ON the frame corner (sides: on the edge), only the inner quarter shows.
 *  - 'inset': the older look, the whole symbol inside the frame.
 */
export type OpDecoPlacement = 'peek' | 'bleed' | 'inset';
export const OP_DECO_PLACEMENTS: readonly OpDecoPlacement[] = ['peek', 'bleed', 'inset'];
/** 'ink' follows the text colour (so it swaps with the background on v2); 'custom' = decoColor. */
export type OpColorMode = 'ink' | 'custom';
export type OpCorner = 'tl' | 'tr' | 'bl' | 'br' | 'ml' | 'mr';

/** True for the symbols on the left half of the frame. */
export function opCornerIsLeft(c: OpCorner): boolean {
  return c === 'tl' || c === 'bl' || c === 'ml';
}

/** Peek: default distance of the centre in from both edges, % of the short side (the reference: ~4.5 %). */
export const OP_DECO_PEEK_INSET_DEFAULT = 4.5;
/** Peek: the centre's distance in from both corner edges, as a share of the symbol's reach (0.345: ~50 % of it shows). */
export const OP_DECO_PEEK_SHOW_IN = 0.345;
export const OP_DECO_PEEK_INSET_MAX = 20;

export interface OpDecoSettings {
  decoOn: boolean;
  decoShape: OpDecoShape;
  decoMode: OpDecoMode;
  decoPair: OpDecoPair;
  decoSwitchOn: OpDecoSwitchOn;
  /** Peek (centre just inside the corner), corner bleed (centre on the corner) or inset (whole symbol inside). */
  decoPlacement: OpDecoPlacement;
  /** Peek: how far the centre sits in from both edges of its corner, % of the frame's short side. */
  decoPeek: number;
  /** Size, 100 = 5.5 % of the layout unit (outer radius). */
  decoSize: number;
  /** Distance of the shape's centre from the frame edges, % of the layout unit. */
  decoInset: number;
  /** Spin, degrees per second (0 = still). The opposite corner spins the other way. */
  decoSpin: number;
  /**
   * Mirror pair: the left-hand symbol turns right (clockwise) and the right-hand one turns left
   * (anticlockwise), and the right-hand one is drawn mirrored (a moon / note faces inwards on both
   * sides). Off = the older look: the two diagonals spin opposite ways.
   */
  decoMirror: boolean;
  decoColorMode: OpColorMode;
  decoColor: string;
  /** Thickness, 0-100 %: pen width of outlines / lines (0 = hairline) and arm width of filled stars / bursts. */
  decoWeight: number;
  /** Filled, outline only, or both (a soft fill under the outline). */
  decoFill: OpSymbolPaintMode;
  /** Fill opacity in 'both' mode, %. */
  decoFillOpacity: number;
  /** Opacity of the whole symbol, %. */
  decoOpacity: number;
  /** Fixed rotation added to the spin, degrees. */
  decoRotate: number;
  /** Nudge toward the middle, % of the frame's short side (negative = toward / past the edge). */
  decoOffsetX: number;
  decoOffsetY: number;
  /** Soft glow in the symbol colour, %. */
  decoGlow: number;
  /** Points of the rounded star ('star-n'). */
  decoPoints: number;
}

export const OP_DECO_DEFAULTS: OpDecoSettings = {
  decoOn: true,
  decoShape: 'sparkle',
  decoMode: 'switch',
  decoPair: 'tlbr',
  decoSwitchOn: 'line',
  decoPlacement: 'inset',
  decoSize: 100,
  decoInset: 9,
  decoPeek: OP_DECO_PEEK_INSET_DEFAULT,
  decoSpin: 30,
  decoMirror: false,
  decoColorMode: 'ink',
  decoColor: '#FFFFFF',
  decoWeight: 30,
  decoFill: 'fill',
  decoFillOpacity: 35,
  decoOpacity: 100,
  decoRotate: 0,
  decoOffsetX: 0,
  decoOffsetY: 0,
  decoGlow: 0,
  decoPoints: 7,
};

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}

export function sanitizeDeco(r: Record<string, unknown>, D: OpDecoSettings = OP_DECO_DEFAULTS): OpDecoSettings {
  return {
    decoOn: typeof r.decoOn === 'boolean' ? r.decoOn : D.decoOn,
    decoShape: sanitizeSymbol(r.decoShape, D.decoShape),
    decoMode: pick(r.decoMode, ['stay', 'switch'] as const, D.decoMode),
    decoPair: pick(r.decoPair, OP_DECO_PAIRS, D.decoPair),
    decoSwitchOn: pick(r.decoSwitchOn, ['line', 'word'] as const, D.decoSwitchOn),
    decoPlacement: pick(r.decoPlacement, OP_DECO_PLACEMENTS, D.decoPlacement),
    decoSize: num(r.decoSize, 30, OP_SYMBOL_MAX_SIZE, D.decoSize),
    decoInset: num(r.decoInset, 3, 30, D.decoInset),
    decoPeek: num(r.decoPeek, 0, OP_DECO_PEEK_INSET_MAX, D.decoPeek),
    decoSpin: num(r.decoSpin, -360, 360, D.decoSpin),
    decoMirror: typeof r.decoMirror === 'boolean' ? r.decoMirror : D.decoMirror,
    decoColorMode: pick(r.decoColorMode, ['ink', 'custom'] as const, D.decoColorMode),
    decoColor: hex(r.decoColor, D.decoColor),
    decoWeight: num(r.decoWeight, 0, 100, D.decoWeight),
    // a removed outline shape (star outline, heart outline) opens as its kept shape in outline mode
    decoFill: pick(r.decoFill, OP_SYMBOL_PAINT_MODES, opSymbolWasOutline(r.decoShape) ? 'outline' : D.decoFill),
    decoFillOpacity: num(r.decoFillOpacity, 0, 100, D.decoFillOpacity),
    decoOpacity: num(r.decoOpacity, 5, 100, D.decoOpacity),
    decoRotate: num(r.decoRotate, -180, 180, D.decoRotate),
    decoOffsetX: num(r.decoOffsetX, -OP_DECO_OFFSET_MAX, OP_DECO_OFFSET_MAX, D.decoOffsetX),
    decoOffsetY: num(r.decoOffsetY, -OP_DECO_OFFSET_MAX, OP_DECO_OFFSET_MAX, D.decoOffsetY),
    decoGlow: num(r.decoGlow, 0, 100, D.decoGlow),
    decoPoints: Math.round(num(r.decoPoints, 3, 12, D.decoPoints)),
  };
}

/** Largest nudge of a side / corner symbol, % of the short side. */
export const OP_DECO_OFFSET_MAX = 25;

/** Nudge of a side / corner symbol in px: positive X / Y move it toward the middle of the frame. */
export function opDecoNudge(corner: OpCorner, offX: number, offY: number, W: number, H: number): [number, number] {
  const short = Math.min(W, H) / 100;
  const sx = opCornerIsLeft(corner) ? 1 : -1;
  const sy = corner === 'ml' || corner === 'mr' ? 0 : corner === 'tl' || corner === 'tr' ? 1 : -1;
  return [sx * offX * short, (sy === 0 ? -1 : sy) * offY * short];
}

/** Largest symbol size, % (the size sliders go this far; shapes are kept inside the frame). */
export const OP_SYMBOL_MAX_SIZE = 800;

/** The corners lit at a given switch count (number of lines / words so far). */
export function opDecoCorners(mode: OpDecoMode, pair: OpDecoPair, switchIndex: number): OpCorner[] {
  if (pair === 'all') return ['tl', 'tr', 'bl', 'br'];
  const flip = mode === 'switch' && Math.abs(Math.floor(switchIndex)) % 2 === 1;
  if (pair === 'sides') return ['ml', 'mr'];
  if (pair === 'top' || pair === 'bottom') return (pair === 'top') !== flip ? ['tl', 'tr'] : ['bl', 'br'];
  const a: OpCorner[] = ['tl', 'br'];
  const b: OpCorner[] = ['tr', 'bl'];
  return (pair === 'tlbr') !== flip ? a : b;
}

/** Clear edge kept between a symbol and the frame border, share of the frame's short side. */
export const OP_DECO_EDGE = 0.025;
/** How far a symbol reaches past its nominal radius (spikes / rounded shapes drawn up to ~1.12 r). */
export const OP_DECO_REACH = 1.12;
/** Smallest a symbol is shrunk to when it has to make room for the text, share of the short side. */
export const OP_DECO_MIN_R = 0.012;

/** A rectangle in frame px (the lyric text box the symbols keep clear of). */
export interface OpRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Centre of a side / corner symbol in frame px, anchored in its corner (2026-12-22 fix: big sizes
 * used to slide towards the middle and cover the lyrics). The centre sits `insetPct` % of the
 * layout unit from the edges, or further in only as far as the symbol needs to stay fully inside
 * the frame with a small clear edge (OP_DECO_EDGE of the short side).
 */
export function opDecoCentre(corner: OpCorner, W: number, H: number, u: number, insetPct: number, r = 0): [number, number] {
  const d = (insetPct / 100) * u;
  const edge = OP_DECO_EDGE * Math.min(W, H);
  const e = Math.max(d, r > 0 ? r * OP_DECO_REACH + edge : 0);
  const dx = Math.min(W / 2, e);
  const dy = Math.min(H / 2, e);
  const x = opCornerIsLeft(corner) ? dx : W - dx;
  const y = corner === 'ml' || corner === 'mr' ? H / 2 : corner === 'tl' || corner === 'tr' ? dy : H - dy;
  return [x, y];
}

function circleHitsRect(cx: number, cy: number, reach: number, b: OpRect): boolean {
  const nx = Math.max(b.x0, Math.min(cx, b.x1));
  const ny = Math.max(b.y0, Math.min(cy, b.y1));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < reach * reach;
}

/**
 * Where a side / corner symbol is drawn and how big: anchored in its corner (opDecoCentre), never
 * bigger than its own quarter of the frame (so two symbols never meet and none reaches the middle),
 * and shrunk just enough to keep clear of the lyric text box `avoid` (with a small gap). Works the
 * same on 16:9, 4:3, 9:16 and 1:1. Pure: the preview and the export place them identically.
 */
export function opDecoPlace(
  corner: OpCorner,
  W: number,
  H: number,
  u: number,
  insetPct: number,
  r: number,
  avoid?: OpRect | null
): { x: number; y: number; r: number } {
  const short = Math.max(1, Math.min(W, H));
  const edge = OP_DECO_EDGE * short;
  const d = (insetPct / 100) * u;
  const side = corner === 'ml' || corner === 'mr';
  // its quarter: from its corner to the middle (sides: half the width, the middle third of the height)
  const roomX = W / 2 - edge;
  const roomY = side ? H / 6 : H / 2 - edge;
  const fits = (rr: number) => {
    const e = Math.max(d, rr * OP_DECO_REACH + edge);
    return e + rr * OP_DECO_REACH <= roomX + 1e-6 && (side || e + rr * OP_DECO_REACH <= roomY + 1e-6) && (!side || rr * OP_DECO_REACH <= roomY + 1e-6);
  };
  const clear = (rr: number) => {
    if (!avoid) return true;
    const [cx, cy] = opDecoCentre(corner, W, H, u, insetPct, rr);
    const gap = edge * 0.5;
    return !circleHitsRect(cx, cy, rr * OP_DECO_REACH + gap, avoid);
  };
  const ok = (rr: number) => fits(rr) && clear(rr);
  const minR = Math.min(Math.max(0, r), OP_DECO_MIN_R * short);
  let best = Math.max(0, r);
  if (!ok(best)) {
    // both tests only get harder as the symbol grows: binary search the largest size that passes
    let lo = minR;
    let hi = best;
    if (!ok(lo)) best = lo;
    else {
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        if (ok(mid)) lo = mid;
        else hi = mid;
      }
      best = lo;
    }
  }
  const [x, y] = opDecoCentre(corner, W, H, u, insetPct, best);
  return { x, y, r: best };
}

/** Outer radius of a bleed symbol at size 100 %, share of the frame's short side (a quarter shows). */
export const OP_DECO_BLEED_R = 0.14;
/** A bleed symbol never reaches further than this share of the short side from its corner. */
export const OP_DECO_BLEED_MAX_REACH = 0.42;

/** The point a bleed symbol spins around: the frame corner itself (sides: the middle of the edge). */
export function opDecoBleedCentre(corner: OpCorner, W: number, H: number): [number, number] {
  const x = opCornerIsLeft(corner) ? 0 : W;
  const y = corner === 'ml' || corner === 'mr' ? H / 2 : corner === 'tl' || corner === 'tr' ? 0 : H;
  return [x, y];
}

/**
 * Corner bleed placement: the centre is the frame corner, so the symbol is cropped by both edges
 * and spins around the corner point. Its radius is `r` (from opDecoRadius), capped so it never
 * reaches the middle of the frame, and shrunk only when its visible part would touch the lyric
 * text box `avoid` (with a small gap); below the smallest size it is hidden (r = 0) rather than
 * drawn over the words. Same on 16:9, 9:16, 4:3 and 1:1.
 */
export function opDecoBleedPlace(corner: OpCorner, W: number, H: number, r: number, avoid?: OpRect | null): { x: number; y: number; r: number } {
  const short = Math.max(1, Math.min(W, H));
  const [x, y] = opDecoBleedCentre(corner, W, H);
  const side = corner === 'ml' || corner === 'mr';
  const maxReach = Math.min(OP_DECO_BLEED_MAX_REACH * short, side ? Math.min(W / 2, H / 3) : Math.min(W, H) / 2);
  const want = Math.max(0, Math.min(r, maxReach / OP_DECO_REACH));
  return { x, y, r: shrinkClear(x, y, want, short, avoid) };
}

/**
 * Outer radius of a peek symbol at size 100 %, share of the frame's short side. The reference
 * (16:9): bursts whose longest spikes reach about a third of the frame height from a centre ~4.5 %
 * in from the corner.
 */
export const OP_DECO_PEEK_R = 0.34;

/** The point a peek symbol spins around: `insetPct` % of the short side in from both edges (sides: the middle of the edge). */
export function opDecoPeekCentre(corner: OpCorner, W: number, H: number, insetPct: number): [number, number] {
  const d = (Math.max(0, insetPct) / 100) * Math.min(W, H);
  const dx = Math.min(W / 2, d);
  const dy = Math.min(H / 2, d);
  const x = opCornerIsLeft(corner) ? dx : W - dx;
  const y = corner === 'ml' || corner === 'mr' ? H / 2 : corner === 'tl' || corner === 'tr' ? dy : H - dy;
  return [x, y];
}

/** Largest radius `r` (<= want, >= a small floor) whose reach keeps clear of `avoid`; 0 when even the floor hits it. */
function shrinkClear(x: number, y: number, want: number, short: number, avoid?: OpRect | null): number {
  let best = Math.max(0, want);
  if (!avoid) return best;
  const gap = OP_DECO_EDGE * short * 0.5;
  const clear = (rr: number) => !circleHitsRect(x, y, rr * OP_DECO_REACH + gap, avoid);
  if (clear(best)) return best;
  const minR = Math.min(best, OP_DECO_MIN_R * short * 2);
  if (!clear(minR)) return 0;
  let lo = minR;
  let hi = best;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (clear(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Peek placement (ourplaylist v2 default): the centre sits just inside the corner (opDecoPeekCentre),
 * so most of a big symbol is in view and its spikes run off both edges; it spins around that point.
 * Never reaches past the middle of the short side (two corners never meet), and shrinks only when
 * it would touch the lyric text box `avoid` (with a small gap); below the smallest size it is hidden
 * (r = 0) rather than drawn over the words. Same on 16:9, 9:16, 4:3 and 1:1.
 */
export function opDecoPeekPlace(corner: OpCorner, W: number, H: number, insetPct: number, r: number, avoid?: OpRect | null): { x: number; y: number; r: number } {
  const short = Math.max(1, Math.min(W, H));
  const side = corner === 'ml' || corner === 'mr';
  const d = Math.min(short / 2, (Math.max(0, insetPct) / 100) * short);
  // 2026-12-22 (the user: "the very corner", then "make it 50 % showing"): the centre sits in the corner itself,
  // the same distance in from both edges, OP_DECO_PEEK_SHOW_IN of the symbol's reach - so about half
  // of it is in the frame and the rest runs off the two edges. Bigger symbol, further in; the reach
  // never passes the middle of the short side (two corners never meet).
  const k = OP_DECO_PEEK_SHOW_IN;
  const room = side ? Math.min(W / 2, H / 2) : short / 2;
  const maxR = room / ((1 + k) * OP_DECO_REACH);
  const want = Math.max(0, Math.min(r, maxR));
  const at = (rr: number): [number, number] => {
    const inset = Math.max(d, rr * OP_DECO_REACH * k);
    const ix = Math.min(W / 2, inset);
    const iy = Math.min(H / 2, inset);
    const x = opCornerIsLeft(corner) ? ix : W - ix;
    const y = side ? H / 2 : corner === 'tl' || corner === 'tr' ? iy : H - iy;
    return [x, y];
  };
  // shrink only as far as needed to keep clear of the lyrics (the centre follows the size)
  const gap = OP_DECO_EDGE * short * 0.5;
  const clear = (rr: number) => {
    if (!avoid) return true;
    const [x, y] = at(rr);
    return !circleHitsRect(x, y, rr * OP_DECO_REACH + gap, avoid);
  };
  let best = want;
  if (!clear(best)) {
    const minR = Math.min(best, OP_DECO_MIN_R * short * 2);
    if (!clear(minR)) best = 0;
    else {
      let lo = minR;
      let hi = best;
      for (let n = 0; n < 24; n++) {
        const mid = (lo + hi) / 2;
        if (clear(mid)) lo = mid;
        else hi = mid;
      }
      best = lo;
    }
  }
  const [x, y] = at(best);
  return { x, y, r: best };
}

/** Nominal outer radius of a side / corner symbol before placement (layout unit `u` for inset). */
export function opDecoRadius(d: Pick<OpDecoSettings, 'decoPlacement' | 'decoSize'>, W: number, H: number, u: number, insetR = 0.055): number {
  const k = d.decoSize / 100;
  if (d.decoPlacement === 'peek') return OP_DECO_PEEK_R * Math.min(W, H) * k;
  return d.decoPlacement === 'bleed' ? OP_DECO_BLEED_R * Math.min(W, H) * k : insetR * u * k;
}

/** Where a symbol goes for its placement mode (peek: just inside the corner; bleed: on the corner; inset: opDecoPlace). */
export function opDecoPlaceFor(
  d: Pick<OpDecoSettings, 'decoPlacement' | 'decoInset'> & { decoPeek?: number },
  corner: OpCorner,
  W: number,
  H: number,
  u: number,
  r: number,
  avoid?: OpRect | null
): { x: number; y: number; r: number } {
  if (d.decoPlacement === 'peek') return opDecoPeekPlace(corner, W, H, d.decoPeek ?? OP_DECO_PEEK_INSET_DEFAULT, r, avoid);
  return d.decoPlacement === 'bleed' ? opDecoBleedPlace(corner, W, H, r, avoid) : opDecoPlace(corner, W, H, u, d.decoInset, r, avoid);
}

/**
 * How the symbol in `corner` turns at `t`: draw it with transform `scale(flipX ? -1 : 1, 1)` then
 * `rotate(angle)`. `screenAngle` is the resulting turn on screen (clockwise positive).
 * Mirror pair: left-hand symbols turn right (clockwise for a positive speed); right-hand ones are
 * their mirror image, so they turn left and face the other way. Otherwise the two diagonals spin
 * opposite ways (the original look).
 */
export function opDecoSpin(corner: OpCorner, t: number, degPerSec: number, mirror: boolean): { angle: number; flipX: boolean; screenAngle: number } {
  const base = (t * degPerSec * Math.PI) / 180;
  if (mirror) {
    const left = opCornerIsLeft(corner);
    return { angle: base, flipX: !left, screenAngle: left ? base : -base };
  }
  const dir = corner === 'tl' || corner === 'br' || corner === 'ml' ? 1 : -1;
  return { angle: base * dir, flipX: false, screenAngle: base * dir };
}

/** Polygon of a filled shape (centre 0,0, outer radius r), or null for the stroked shapes. */
export function opDecoPolygon(shape: OpDecoShape, r: number, angle: number): Array<[number, number]> | null {
  const star = (n: number, inner: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n * 2; i++) {
      const rr = i % 2 === 0 ? r : r * inner;
      const a = angle - Math.PI / 2 + (i * Math.PI) / n;
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    return pts;
  };
  if (shape === 'star') return star(5, 0.45);
  if (shape === 'star7') return star(7, 0.6);
  if (shape === 'diamond') return star(2, 0.55);
  if (shape === 'sparkle') {
    // 4-point sparkle with concave sides (quadratic curves approximated by points)
    const pts: Array<[number, number]> = [];
    const steps = 6;
    for (let i = 0; i < 4; i++) {
      const a0 = angle - Math.PI / 2 + (i * Math.PI) / 2;
      const a1 = a0 + Math.PI / 2;
      const p0: [number, number] = [Math.cos(a0) * r, Math.sin(a0) * r];
      const p1: [number, number] = [Math.cos(a1) * r, Math.sin(a1) * r];
      const am = (a0 + a1) / 2;
      const c: [number, number] = [Math.cos(am) * r * 0.12, Math.sin(am) * r * 0.12];
      for (let k = 0; k < steps; k++) {
        const q = k / steps;
        pts.push([(1 - q) * (1 - q) * p0[0] + 2 * (1 - q) * q * c[0] + q * q * p1[0], (1 - q) * (1 - q) * p0[1] + 2 * (1 - q) * q * c[1] + q * q * p1[1]]);
      }
    }
    return pts;
  }
  if (shape === 'heart') {
    const pts: Array<[number, number]> = [];
    const k = r / 18;
    for (let i = 0; i < 40; i++) {
      const th = (i / 40) * Math.PI * 2;
      const x = 16 * Math.sin(th) ** 3;
      const y = -(13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th)) - 2;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      pts.push([(x * ca - y * sa) * k, (x * sa + y * ca) * k]);
    }
    return pts;
  }
  return null;
}

// ---- Word fill-in --------------------------------------------------------------------------------------

/** 'syllable': fills one syllable at a time ("SHA" then "SHADOW"); 'smooth': a continuous sweep over the word's duration. */
export type OpFillMode = 'syllable' | 'smooth';
/** How the part not sung yet looks. */
export type OpUnfilled = 'outline' | 'dim';

/**
 * How much of a word is filled at `t`: `frac` (0-1) of its width for the smooth sweep, or the filled
 * leading text for syllables (`prefix`, its width is measured by the renderer). `chunks` are the
 * word's syllables as cumulative text with their share of the word's time (wordChunks()).
 */
export function opFillAt(
  word: { text: string; start: number; end: number },
  t: number,
  mode: OpFillMode,
  chunks: Array<{ text: string; share: number }>
): { frac: number; prefix: string | null } {
  const dur = Math.max(1e-3, word.end - word.start);
  const p = Math.max(0, Math.min(1, (t - word.start) / dur));
  if (t >= word.end) return { frac: 1, prefix: null };
  if (mode === 'smooth') return { frac: p, prefix: null };
  if (chunks.length <= 1) return { frac: t >= word.start ? 1 : 0, prefix: null };
  // syllables at the shared syllable timing (syllableTiming.ts)
  const k = opSyllableAt(word, t, chunks);
  const prefix = k < 0 ? '' : chunks[k].text;
  return { frac: prefix.length / Math.max(1, word.text.length), prefix: prefix || null };
}

/** Index of the syllable chunk being sung at `t` (shared syllable timing), -1 before the word. */
export function opSyllableAt(word: { start: number; end: number }, t: number, chunks: Array<{ text: string; share: number }>): number {
  const st = syllableSteps(chunks.map((c) => c.text), word.start, word.end, { shares: chunks.map((c) => c.share) });
  const i = syllableStepAt(st, t + 1e-6);
  return i < 0 ? -1 : st.idx[i];
}

/**
 * Fill style. 'v1' (default): what has been sung stays filled ("SHA" -> "SHADOW"). 'v2': only the
 * syllable being sung right now is filled; the syllables already sung go back to unfilled and the
 * ones still to come wait unfilled ("[SHA]dow" -> "sha[DOW]" -> "shadow"), so the fill moves along
 * the word marking just the sung part.
 */
export type OpFillStyle = 'v1' | 'v2';
export const OP_FILL_STYLES: readonly OpFillStyle[] = ['v1', 'v2'];

/**
 * The filled span of a word at `t`, as two leading texts of the word: the fill covers the part from
 * the end of `from` to the end of `to` (their widths are measured by the renderer), or, when the
 * prefixes are null, the fractions `fromFrac` - `toFrac` of the word's width (the smooth sweep).
 * 'v1' is opFillAt (from the start of the word). 'v2' fills only the syllable sung at `t` (by the
 * syllable timing; the smooth sweep has no syllables, so it uses them too) and nothing before the
 * word starts or once it has ended.
 */
export function opFillSpan(
  word: { text: string; start: number; end: number },
  t: number,
  mode: OpFillMode,
  chunks: Array<{ text: string; share: number }>,
  style: OpFillStyle = 'v1'
): { from: string | null; to: string | null; fromFrac: number; toFrac: number } {
  if (style !== 'v2') {
    const f = opFillAt(word, t, mode, chunks);
    return { from: f.prefix === null ? null : '', to: f.prefix, fromFrac: 0, toFrac: f.frac };
  }
  const none = { from: null, to: null, fromFrac: 0, toFrac: 0 };
  if (!(t >= word.start) || t >= word.end) return none;
  if (chunks.length <= 1) return { from: null, to: null, fromFrac: 0, toFrac: 1 };
  const k = Math.max(0, opSyllableAt(word, t, chunks));
  const n = Math.max(1, word.text.length);
  const from = k > 0 ? chunks[k - 1].text : '';
  const to = chunks[k].text;
  return { from, to, fromFrac: from.length / n, toFrac: to.length / n };
}

/** Quick fill colours offered next to the colour picker. */
export const OP_FILL_SWATCHES = ['#FFFFFF', '#F2E6C9', '#FF2D3D', '#FF4FA3', '#FFB000', '#F5E400', '#5CFF7A', '#36E0E0', '#4F8BFF', '#B57BFF', '#111111'];
