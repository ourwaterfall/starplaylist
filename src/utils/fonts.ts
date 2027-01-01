/**
 * Canvas font stacks.
 *
 * "Arial Narrow" is the default for the condensed styles. It is used when the device has it
 * (Windows / macOS / Office installs); Android has no Arial Narrow and it cannot be redistributed,
 * so the app bundles Liberation Sans Narrow (metric-compatible with Arial Narrow; GPLv2 + font
 * exception, see public/fonts/LiberationSansNarrow-License.txt) as the fallback. A font the user
 * uploads (e.g. their own Arial Narrow file) goes first in the stack.
 */
/**
 * Regular (not condensed) Arial: "Cadence Arial" is an @font-face that resolves to the device's real
 * Arial when installed, else the bundled Liberation Sans (SIL OFL, metric-identical to Arial).
 */
import { libFontByName, libFontStack } from './lyricFontLibrary';
import { ARIAL_NARROW_STACK, ARIAL_STACK, MICKTEN_STACK, VOGUE_STACK, sharedFont } from './fontCatalogue';

// The four classic stacks are defined in fontCatalogue.ts (the shared font list) and re-exported here
// so every existing importer keeps working.
export { ARIAL_NARROW_STACK, ARIAL_STACK, MICKTEN_STACK, VOGUE_STACK };

/**
 * The weight the classic styles (Primo v1 / v2, Narrow Box) draw a family at: Coolvetica 400, Arial
 * Narrow the style's weight, the single-weight library faces 400 (a heavier weight would fake a bold),
 * any other family at least 500.
 */
export function classicFontWeight(fontFamily: string, styleWeight?: number): number {
  // 2026-12-31 every style shares one font list (fontCatalogue.ts): a single-weight shared face
  // (Coolvetica Rg, the six library faces, Vogue, Mickten, Berkshire Swash) is drawn at 400 so the
  // browser never fakes a bold, Arial Narrow takes the style's weight, anything else at least 500.
  const shared = sharedFont(fontFamily);
  if (shared) {
    if (shared.fixed) return 400;
    if (shared.value === 'Arial Narrow') return styleWeight || 400;
    return Math.max(500, styleWeight || 600);
  }
  if (fontFamily === 'Coolvetica' || libFontByName(fontFamily)) return 400;
  if (fontFamily === 'Arial Narrow') return styleWeight || 400;
  return Math.max(500, styleWeight || 600);
}

export function formatCanvasFontStack(fontFamily: string, customFamily?: string): string {
  let stack: string;
  // 2026-12-31 the shared catalogue (Primo v2's 19 faces) answers first, by family name, label or
  // shared id; the classic branches below stay as the fallback for anything else.
  const shared = sharedFont(fontFamily);
  const lib = libFontByName(fontFamily);
  if (shared) stack = shared.stack;
  else if (lib) stack = libFontStack(lib);
  else if (fontFamily === 'Arial') stack = ARIAL_STACK;
  else if (fontFamily === 'Arial Narrow') stack = ARIAL_NARROW_STACK;
  else if (fontFamily === 'Coolvetica') stack = '"Coolvetica", "Plus Jakarta Sans", sans-serif';
  else if (fontFamily === 'Fraunces') stack = '"Fraunces", Georgia, serif';
  else if (fontFamily === 'Playfair Display') stack = '"Playfair Display", "Bodoni Moda", Georgia, serif';
  else if (fontFamily === 'Berkshire Swash') stack = '"Berkshire Swash", "Lobster Two", Georgia, cursive';
  // Mickten (Sronstudio) is a commercial font and is not bundled: it is used when the device has it
  // or the user uploads their licensed copy; until then the closest free face (Berkshire Swash) draws.
  else if (fontFamily === 'Mickten') stack = MICKTEN_STACK;
  else if (fontFamily === 'Vogue') stack = VOGUE_STACK;
  else stack = `"${fontFamily}", "Coolvetica", "Plus Jakarta Sans", sans-serif`;
  const custom = (customFamily || '').replace(/"/g, '').trim();
  return custom ? `"${custom}", ${stack}` : stack;
}

const AVAILABLE = new Map<string, boolean>();
/**
 * True when `family` really draws on this device (installed, bundled or uploaded): its glyph widths
 * differ from the generic fallback's. `generation` busts the cache (e.g. the uploaded-font count).
 */
export function isFontFamilyAvailable(family: string, generation: number | string = 0): boolean {
  if (typeof document === 'undefined') return false;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  const key = `${family}|${generation}|${fonts ? fonts.size : 0}|${fonts ? fonts.status : ''}`;
  const hit = AVAILABLE.get(key);
  if (hit !== undefined) return hit;
  const c = document.createElement('canvas').getContext('2d');
  let ok = false;
  if (c) {
    const sample = 'For you, risk it all Wg';
    c.font = '40px monospace';
    const a = c.measureText(sample).width;
    c.font = `40px "${family.replace(/"/g, '')}", monospace`;
    ok = Math.abs(c.measureText(sample).width - a) > 0.5;
  }
  if (AVAILABLE.size > 50) AVAILABLE.clear();
  AVAILABLE.set(key, ok);
  return ok;
}

/**
 * kenn v1: the heavy geometric grotesk of the small lines (Onest, SIL OFL, bundled as a variable
 * font 100-900; u-shaped "y", single-storey "g", double-storey "a" like the reference) and the
 * ultra-condensed caps of the giant words (League Gothic, SIL OFL, squeezed by the renderer). See public/fonts/README-fonts.md.
 */
export const KENN_TEXT_STACK = '"Onest", "Gilroy", "Poppins", "Montserrat", "Arial Black", sans-serif';
export const KENN_SCRIPT_STACK = '"Allison", "Mrs Saint Delafield", "Great Vibes", "Brush Script MT", cursive';
export const KENN_GIANT_STACK = '"League Gothic", "Bebas Neue", "Oswald", Impact, "Arial Narrow", sans-serif';

/**
 * True when `font` (a canvas font string) draws with its real faces now: none of its @font-face
 * files is still to load. Measurements taken before that (a slow phone network, the first frames
 * after opening a project) are of the fallback face, so callers must not cache them. Always true
 * outside a browser (node harnesses register their fonts up front).
 */
let fontEpochN = 0;
let fontEpochHooked = false;
/** Bumped whenever a font face finishes loading or is added (uploaded fonts): measurement caches key on it. */
export function fontEpoch(): number {
  if (!fontEpochHooked && typeof document !== 'undefined') {
    fontEpochHooked = true;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    try {
      fonts?.addEventListener?.('loadingdone', () => {
        fontEpochN++;
      });
    } catch {
      // older browsers: the epoch only moves with bumpFontEpoch()
    }
  }
  return fontEpochN;
}
/** A font face was added by hand (document.fonts.add): cached measurements are stale. */
export function bumpFontEpoch(): void {
  fontEpochN++;
}

export function canvasFontReady(font: string): boolean {
  if (typeof document === 'undefined') return true;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts || typeof fonts.check !== 'function') return true;
  try {
    return fonts.check(font);
  } catch {
    return true;
  }
}
