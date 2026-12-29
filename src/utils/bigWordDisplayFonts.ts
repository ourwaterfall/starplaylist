/**
 * The big-word display faces the user asked for on 2026-12-29 ("add these fonts for the big words on
 * ourplaylist v2 and primo v2 and other styles that have big words"; screenshots of 1001fonts.com):
 * Bebas Neue (already bundled, SIL OFL) and five bold condensed faces that are FREE FOR PERSONAL USE
 * ONLY (each readme kept beside its woff2 in public/fonts; see public/fonts/README-fonts.md).
 *
 * No imports, so every style module can use it: ourplaylist v1 / v2 and Primo v2 get them through
 * OP_BIG_FONTS (ourplaylistShared.ts); ezret v1, rincvz v1 and rain lyrics v1 append
 * displayBigFontEntries() to their own giant-word lists.
 */

export interface DisplayBigFont {
  id: string;
  label: string;
  /** CSS family registered by src/index.css (and scripts/style-frames/render.ts). */
  family: string;
  weight: number;
  /** Cap height per em, measured from the font's own outlines (H). */
  capEm: number;
  /** Already condensed: no extra squeeze in ourplaylist v1 / v2. */
  squeeze: number;
  file: string;
  personalUse: true;
}

export const DISPLAY_BIG_FONTS: readonly DisplayBigFont[] = [
  { id: 'victory-striker', label: 'Victory Striker Sans', family: 'OPB Victory Striker', weight: 400, capEm: 1.119, squeeze: 1, file: 'VictoryStrikerSansDemo-Regular.woff2', personalUse: true },
  { id: 'might', label: 'Might', family: 'OPB Might', weight: 400, capEm: 0.68, squeeze: 1, file: 'Might-Regular.woff2', personalUse: true },
  { id: 'marathon', label: 'Marathon', family: 'OPB Marathon', weight: 400, capEm: 0.68, squeeze: 1, file: 'Marathon-Regular.woff2', personalUse: true },
  { id: 'breaking', label: 'Breaking', family: 'OPB Breaking', weight: 400, capEm: 0.68, squeeze: 1, file: 'Breaking-Regular.woff2', personalUse: true },
  { id: 'biscora', label: 'Biscora', family: 'OPB Biscora', weight: 400, capEm: 0.68, squeeze: 1, file: 'Biscora-Regular.woff2', personalUse: true },
];

/** Every requested face, Bebas Neue first. */
export const BIG_WORD_DISPLAY_FONT_IDS: readonly string[] = ['bebas', ...DISPLAY_BIG_FONTS.map((f) => f.id)];

/**
 * Average capital advance per cap height at natural width (A-Z, measured from the font files), so a
 * style that squeezes giant words to a reference letter width gives a new face the width it tuned for
 * Bebas Neue: squeeze(new) = squeeze(bebas) * width(bebas) / width(new), never above 1.
 */
export const DISPLAY_FONT_WIDTH: Readonly<Record<string, number>> = {
  bebas: 0.556,
  'victory-striker': 0.4,
  might: 0.414,
  marathon: 0.368,
  breaking: 0.384,
  biscora: 0.38,
};

export function displayFontSqueeze(id: string, bebasSqueeze: number): number {
  const w = DISPLAY_FONT_WIDTH[id] ?? DISPLAY_FONT_WIDTH.bebas;
  return Math.min(1, Math.round(((bebasSqueeze * DISPLAY_FONT_WIDTH.bebas) / w) * 100) / 100);
}

/**
 * A style's own giant-word list entries for the five new faces: CSS stack (`fallback` after the face),
 * weight, document.fonts load string, the matching squeeze and the picker note.
 */
export function displayBigFontEntries(bebasSqueeze: number, fallback: string) {
  return DISPLAY_BIG_FONTS.map((f) => ({
    id: f.id,
    label: f.label,
    family: `"${f.family}", ${fallback}`,
    weight: f.weight,
    squeeze: displayFontSqueeze(f.id, bebasSqueeze),
    load: `${f.weight} 96px "${f.family}"`,
    note: 'personal',
  }));
}
