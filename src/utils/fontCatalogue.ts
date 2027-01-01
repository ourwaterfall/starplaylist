/**
 * 2026-12-31 One shared font list for every style.
 *
 * The user: "for all fonts remove all the fonts in font changer on ourplaylist v2 and add the font on
 * primo v2 the whole list, add all those fonts across all styles, and if a style has a default font
 * of its own keep it, and make sure all fonts are synced across all files".
 *
 * Primo v2's list (the 19 faces FONT_OPTIONS always offered: the app's classic families, the bundled
 * lyric font library and the display / script faces) is now the single source of truth. Every style's
 * font picker draws from SHARED_FONTS, and every style's renderer resolves a shared id or family
 * name through sharedFont(). Each style keeps its own default: a default that is not one of the 19
 * (Inter for ourplaylist v4, Onest for rincvz, Roboto for sir.erok v2, Instrument Serif for ezret,
 * the TypoEdit faces, ...) stays selectable as that style's own option and still resolves through the
 * style's legacy table, so old saves open exactly as before.
 *
 * Every face carries its CSS family, full stack, weight, document.fonts.load string and (when it is a
 * file in public/fonts) its woff2 and licence, so loading is shared too.
 */
import type { LyricFontFamily } from '../types/studio';

/**
 * The classic stacks live here (fonts.ts re-exports them) so the catalogue has no import cycle with
 * fonts.ts, which resolves shared faces through this module.
 */
export const ARIAL_STACK = '"Cadence Arial", "Arial", "Liberation Sans", "Arimo", "Helvetica Neue", Helvetica, sans-serif';
export const ARIAL_NARROW_STACK =
  '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif';
export const MICKTEN_STACK = '"Mickten", "Berkshire Swash", "Lobster Two", Georgia, cursive';
/** Vogue (the riri v2 face) is commercial and not bundled; Playfair Display (also a Didone) draws until it is uploaded. */
export const VOGUE_STACK = '"Vogue", "Playfair Display", "Bodoni Moda", Georgia, serif';

export type SharedFontGroup = 'sans' | 'serif' | 'script' | 'display' | 'mono';

export interface SharedFont {
  /** Stable slug (picker value, ourplaylist v2 face id). */
  id: string;
  /** The saved value in top-level fontFamily fields (Primo v2's LyricFontFamily name). */
  value: LyricFontFamily;
  label: string;
  /** One-line description (Primo v2's picker shows it). */
  style: string;
  group: SharedFontGroup;
  /** Primary CSS family the face is registered under. */
  family: string;
  /** Full canvas font-family stack (quoted family + fallbacks). */
  stack: string;
  weight: number;
  /** document.fonts.load descriptor. */
  load: string;
  /** Bundled file in public/fonts ('' when it comes from the device, an upload or Google Fonts). */
  file: string;
  /** Licence file beside it ('' when none is needed). */
  license: string;
  /** @font-face (or the Google Fonts stylesheet) already registers it. */
  css: boolean;
  /** Joined script: letter spacing would break the joins. */
  connected: boolean;
  /** Single-weight file: never draw it heavier (the browser would fake a bold). */
  fixed: boolean;
  /** Cap height / em (starting guess until the glyphs are measured). */
  capEm: number;
  /** Horizontal squeeze for big-word layouts (1 = natural width). */
  squeeze: number;
}

const BEBAS_FB = '"OPB Bebas Neue", "League Gothic", Impact, "Arial Narrow", sans-serif';
const LIB_FB = '"OPB Bebas Neue", "League Gothic", Impact, "Arial Narrow", sans-serif';

type Row = [
  id: string,
  value: LyricFontFamily,
  label: string,
  style: string,
  group: SharedFontGroup,
  family: string,
  stack: string,
  weight: number,
  file: string,
  license: string,
  css: boolean,
  fixed: boolean,
  capEm: number,
  squeeze: number,
  connected?: boolean,
];

// [id, value, label, description, group, family, stack, weight, file, licence, css, fixed weight, capEm, squeeze, joined script]
const ROWS: Row[] = [
  [
    'coolvetica',
    'Coolvetica',
    'Coolvetica Rg',
    'Tight Neo-Grotesk Display',
    'display',
    'Coolvetica',
    '"Coolvetica", "Coolvetica Rg", "Plus Jakarta Sans", "Onest", sans-serif',
    400,
    '',
    '',
    true,
    true,
    0.72,
    1,
  ],
  [
    'arial',
    'Arial',
    'Arial',
    'Regular Sans (bundled Liberation Sans, same metrics, where Arial is missing)',
    'sans',
    'Cadence Arial',
    ARIAL_STACK,
    400,
    'LiberationSans-Regular.woff2',
    'LiberationSans-OFL.txt',
    true,
    false,
    0.72,
    1,
  ],
  [
    'arial-narrow',
    'Arial Narrow',
    'Arial Narrow',
    'Condensed Sans (Liberation Sans Narrow where missing)',
    'sans',
    'Arial Narrow',
    ARIAL_NARROW_STACK,
    400,
    'LiberationSansNarrow-Regular.ttf',
    'LiberationSansNarrow-License.txt',
    true,
    false,
    0.72,
    0.87,
  ],
  [
    'plus-jakarta-sans',
    'Plus Jakarta Sans',
    'Plus Jakarta Sans',
    'Modern Studio Sans',
    'sans',
    'Plus Jakarta Sans',
    '"Plus Jakarta Sans", "Coolvetica", sans-serif',
    500,
    '',
    'PlusJakartaSans-OFL.txt',
    false,
    false,
    0.72,
    1,
  ],
  [
    'fraunces',
    'Fraunces',
    'Fraunces',
    'Editorial Display Serif',
    'serif',
    'Fraunces',
    '"Fraunces", Georgia, serif',
    600,
    '',
    'Fraunces-OFL.txt',
    false,
    false,
    0.7,
    1,
  ],
  [
    'dm-sans',
    'DM Sans',
    'DM Sans',
    'Clean Geometric Sans',
    'sans',
    'DM Sans',
    '"DM Sans", "Plus Jakarta Sans", sans-serif',
    500,
    '',
    '',
    false,
    false,
    0.72,
    1,
  ],
  [
    'syne',
    'Syne',
    'Syne',
    'Avant-Garde Wide',
    'display',
    'Syne',
    '"Syne", "Plus Jakarta Sans", sans-serif',
    700,
    '',
    '',
    false,
    false,
    0.71,
    1,
  ],
  [
    'oswald',
    'Oswald',
    'Oswald',
    'Tall Condensed Poster',
    'display',
    'Oswald',
    '"Oswald", "Arial Narrow", "Liberation Sans Narrow", Impact, sans-serif',
    600,
    'Oswald-VF.woff2',
    'Oswald-OFL.txt',
    true,
    false,
    0.74,
    0.7,
  ],
  [
    'jetbrains-mono',
    'JetBrains Mono',
    'JetBrains Mono',
    'Monospace Timecode',
    'mono',
    'JetBrains Mono',
    '"JetBrains Mono", ui-monospace, monospace',
    500,
    '',
    '',
    false,
    false,
    0.73,
    1,
  ],
  [
    'playfair',
    'Playfair Display',
    'Playfair Display',
    'High-contrast Didone serif (ilham v1 glow)',
    'serif',
    'Playfair Display',
    '"Playfair Display", "Bodoni Moda", Georgia, serif',
    500,
    'PlayfairDisplay-VF.woff2',
    'PlayfairDisplay-OFL.txt',
    true,
    false,
    0.7,
    1,
  ],
  [
    'vogue',
    'Vogue',
    'Vogue',
    'Didone display serif (riri v2, ilham v2). Upload your licensed copy; Playfair Display draws until then',
    'serif',
    'Vogue',
    VOGUE_STACK,
    400,
    '',
    '',
    true,
    true,
    0.7,
    1,
  ],
  [
    'mickten',
    'Mickten',
    'Mickten',
    'Display script (bundled; ilham v2)',
    'script',
    'Mickten',
    MICKTEN_STACK,
    400,
    'Mickten.woff2',
    '',
    true,
    true,
    0.72,
    1,
    true,
  ],
  [
    'berkshireswash',
    'Berkshire Swash',
    'Berkshire Swash',
    'Bold calligraphic (free stand-in for Mickten)',
    'script',
    'Berkshire Swash',
    '"Berkshire Swash", "Lobster Two", Georgia, cursive',
    400,
    'BerkshireSwash-Regular.woff2',
    'BerkshireSwash-OFL.txt',
    true,
    true,
    0.72,
    1,
    true,
  ],
  [
    'bebas-neue',
    'Bebas Neue',
    'Bebas Neue',
    'Tall condensed caps (Dharma Type, free for commercial use)',
    'display',
    'OPB Bebas Neue',
    BEBAS_FB,
    400,
    'BebasNeue-Regular.woff2',
    'BebasNeue-OFL.txt',
    true,
    true,
    0.7,
    0.8,
  ],
  [
    'victory-striker',
    'Victory Striker Sans',
    'Victory Striker Sans',
    'Sporty condensed caps (Ahweproject demo, personal use)',
    'display',
    'Victory Striker Sans',
    `"Victory Striker Sans", ${LIB_FB}`,
    400,
    'VictoryStrikerSansDemo.woff2',
    'VictoryStrikerSansDemo-License.txt',
    true,
    true,
    0.7,
    0.8,
  ],
  [
    'might',
    'Might',
    'Might',
    'Heavy condensed caps (Funtype Co., personal use)',
    'display',
    'Might',
    `"Might", ${LIB_FB}`,
    400,
    'Might-Regular.woff2',
    'Might-License.txt',
    true,
    true,
    0.68,
    0.78,
  ],
  [
    'breaking',
    'Breaking',
    'Breaking',
    'Bold condensed caps (Funtype Co., personal use)',
    'display',
    'Breaking',
    `"Breaking", ${LIB_FB}`,
    400,
    'Breaking-Regular.woff2',
    'Breaking-License.txt',
    true,
    true,
    0.68,
    0.78,
  ],
  [
    'marathon',
    'Marathon',
    'Marathon',
    'Athletic condensed caps (Almairatype, personal use)',
    'display',
    'Marathon',
    `"Marathon", ${LIB_FB}`,
    400,
    'Marathon-Regular.woff2',
    'Marathon-License.txt',
    true,
    true,
    0.68,
    0.78,
  ],
  [
    'biscora',
    'Biscora',
    'Biscora',
    'Display condensed caps (Almairatype, personal use)',
    'display',
    'Biscora',
    `"Biscora", ${LIB_FB}`,
    400,
    'Biscora-Regular.woff2',
    'Biscora-License.txt',
    true,
    true,
    0.68,
    0.78,
  ],
];

export const SHARED_FONTS: readonly SharedFont[] = ROWS.map(
  ([id, value, label, style, group, family, stack, weight, file, license, css, fixed, capEm, squeeze, connected]) => ({
    id,
    value,
    label,
    style,
    group,
    family,
    stack,
    weight,
    load: `${weight} 48px "${family}"`,
    file,
    license,
    css,
    connected: connected === true,
    fixed,
    capEm,
    squeeze,
  })
);

export const SHARED_FONT_GROUPS: ReadonlyArray<[SharedFontGroup, string]> = [
  ['sans', 'Sans'],
  ['serif', 'Serif'],
  ['script', 'Script'],
  ['display', 'Display'],
  ['mono', 'Mono'],
];

/** The Primo v2 font list (value / label / description), the single source of truth for FONT_OPTIONS. */
export const SHARED_FONT_OPTIONS: ReadonlyArray<{ value: LyricFontFamily; label: string; style: string }> = SHARED_FONTS.map((f) => ({
  value: f.value,
  label: f.label,
  style: f.style,
}));

/** Shared ids in catalogue order. */
export const SHARED_FONT_IDS: readonly string[] = SHARED_FONTS.map((f) => f.id);
export const SHARED_FONT_VALUES: readonly string[] = SHARED_FONTS.map((f) => f.value);
/** Every shared face's load string (preview / export preloads). */
export const SHARED_FONT_LOADS: readonly string[] = SHARED_FONTS.map((f) => f.load);

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const BY_ID = new Map<string, SharedFont>();
const BY_KEY = new Map<string, SharedFont>();
for (const f of SHARED_FONTS) {
  BY_ID.set(f.id, f);
  BY_KEY.set(norm(f.id), f);
  BY_KEY.set(norm(f.value), f);
  BY_KEY.set(norm(f.label), f);
  if (f.family) BY_KEY.set(norm(f.family), f);
}
/** Common legacy ids (other styles' old lists) that name one of the 19 shared faces. */
const ALIASES: Record<string, string> = {
  coolveticarg: 'coolvetica',
  coolvetica: 'coolvetica',
  arial: 'arial',
  liberation: 'arial',
  narrow: 'arial-narrow',
  narrowbold: 'arial-narrow',
  arialnarrow: 'arial-narrow',
  libnarrow: 'arial-narrow',
  condensed: 'arial-narrow',
  plusjakarta: 'plus-jakarta-sans',
  jakarta: 'plus-jakarta-sans',
  fraunces: 'fraunces',
  dmsans: 'dm-sans',
  syne: 'syne',
  oswald: 'oswald',
  oswaldbold: 'oswald',
  jetbrains: 'jetbrains-mono',
  playfair: 'playfair',
  playfairdisplay: 'playfair',
  playfairitalic: 'playfair',
  vogue: 'vogue',
  mickten: 'mickten',
  berkshire: 'berkshireswash',
  berkshireswash: 'berkshireswash',
  bebas: 'bebas-neue',
  bebasneue: 'bebas-neue',
  victorystriker: 'victory-striker',
  victory: 'victory-striker',
  might: 'might',
  breaking: 'breaking',
  marathon: 'marathon',
  biscora: 'biscora',
};
for (const [k, id] of Object.entries(ALIASES)) if (!BY_KEY.has(k)) BY_KEY.set(k, BY_ID.get(id)!);

/** A shared face by id, saved family name, label or a common legacy id (null for anything else). */
export function sharedFont(value: unknown): SharedFont | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  return BY_ID.get(v) ?? BY_KEY.get(norm(v)) ?? null;
}

/** True when `v` is a shared face id or saved family name. */
export function isSharedFont(v: unknown): boolean {
  return sharedFont(v) !== null;
}

/** The shared face id of `v` (migrating a legacy id / family name), or null. */
export function sharedFontId(v: unknown): string | null {
  return sharedFont(v)?.id ?? null;
}

/** Face picker options: the shared 19, plus the style's own default / current value when it is not one of them. */
export function sharedFaceOptions(extra: ReadonlyArray<{ id: string; label: string }> = []): Array<{ id: string; label: string }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; label: string }> = [];
  for (const e of extra) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  for (const f of SHARED_FONTS) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    out.push({ id: f.id, label: f.label });
  }
  return out;
}

/** The shared load strings for any values found in `values` (shared ids, family names, 'custom:<family>'). */
export function sharedFontLoads(values: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== 'string' || !v) continue;
    const f = sharedFont(v);
    if (f) {
      out.push(f.load);
      continue;
    }
    if (v.startsWith('custom:')) {
      const fam = v.slice(7).replace(/"/g, '').trim();
      if (fam) out.push(`400 64px "${fam}"`);
    }
  }
  return out;
}

/**
 * Walks a whole style object and returns the shared font loads for every font choice found in it
 * (any string that names a shared face, plus uploaded 'custom:<family>' values). One call in
 * fontsForAnimationStyle therefore covers every style's own fields without a per-style list.
 */
export function sharedFontLoadsInStyle(style: unknown): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const visit = (v: unknown, depth: number): void => {
    if (depth > 6 || v == null) return;
    if (typeof v === 'string') {
      const f = sharedFont(v);
      if (f) {
        if (!seen.has(f.load)) {
          seen.add(f.load);
          found.push(f.load);
        }
      } else if (v.startsWith('custom:') && v.length > 7) {
        const fam = v.slice(7).replace(/"/g, '').trim();
        const load = `400 64px "${fam}"`;
        if (fam && !seen.has(load)) {
          seen.add(load);
          found.push(load);
        }
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        // ourplaylist v2's Font changer random list has its own loader (and preview cap): skip it here
        if (k === 'fontRandList') continue;
        visit(x, depth + 1);
      }
    }
  };
  visit(style, 0);
  return found;
}
