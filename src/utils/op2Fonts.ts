/**
 * ourplaylist v2 Font changer faces (v21, 2026-12-26: "make sure I can choose the random fonts, and
 * install 50 of the best, most popular and elegant fonts"; v22: renamed Font changer, plus Mickten,
 * Berkshire Swash and Coolvetica Rg). 50 Google Fonts faces, SIL OFL or Apache 2.0, Latin subsets as
 * woff2 in public/fonts (licence beside each; fetched by scripts/fetch-op2-fonts.py, not package
 * dependencies), and the three faces the app already had in src/index.css / the device:
 *   - Mickten (Sronstudio, commercial): @font-face 'Mickten' (device copy or public/fonts/Mickten.woff2),
 *   - Berkshire Swash (SIL OFL): @font-face 'Berkshire Swash', the free look-alike that draws when
 *     Mickten is missing,
 *   - Coolvetica Rg (Typodermic, commercial): the Normal words face; draws when the device has it or
 *     the user uploaded their copy, else Onest (SIL OFL) draws.
 *
 * Loading is lazy: a face is registered (a FontFace on document.fonts) only when it is needed: the
 * faces the user selected (renderer, preview / export preloads) and, in the picker, the rows scrolled
 * into view. The first six (v20) keep their @font-face families in src/index.css (other styles use
 * "Thunder Script"), the browser fetches those only when they are used too.
 */

import { createFontLoadQueue, type FontLoadCallOptions, type FontLoadQueue } from './fontLoadQueue';

export type Op2FontGroup = 'script' | 'serif' | 'display';
export const OP2_FONT_GROUPS: ReadonlyArray<[Op2FontGroup, string]> = [
  ['script', 'Script'],
  ['serif', 'Serif italic'],
  ['display', 'Display'],
];

export interface Op2ElegantFont {
  id: string;
  label: string;
  group: Op2FontGroup;
  /** CSS family name (its own family per file, so the canvas never synthesises a slant or weight). */
  family: string;
  /** The woff2 in public/fonts. */
  file: string;
  /** The licence file beside it. */
  license: string;
  weight: number;
  /** CSS family (quoted) + fallbacks. */
  stack: string;
  /** document.fonts.load string. */
  load: string;
  /** Joined script: letter spacing would break the joins, so Text spacing leaves it alone. */
  connected: boolean;
  /** Registered by src/index.css (the v20 six), not on demand. */
  css: boolean;
}

const SCRIPT_FALLBACK = '"Snell Roundhand", "Apple Chancery", cursive';
const SERIF_FALLBACK = 'Georgia, "Times New Roman", serif';

type Row = [id: string, label: string, group: Op2FontGroup, file: string, license: string, weight: number, connected: boolean, family?: string, stack?: string];
// [id, label, group, woff2, licence, weight, joined script, CSS family (one already in src/index.css), own CSS stack]
const ROWS: Row[] = [
  // ---- Script ----
  ['mickten', 'Mickten', 'script', 'Mickten.woff2', '', 400, true, 'Mickten', '"Mickten", "Berkshire Swash", "Lobster Two", Georgia, cursive'],
  ['berkshireswash', 'Berkshire Swash', 'script', 'BerkshireSwash-Regular.woff2', 'BerkshireSwash-OFL.txt', 400, true, 'Berkshire Swash', '"Berkshire Swash", "Lobster Two", Georgia, cursive'],
  ['greatvibes', 'Great Vibes', 'script', 'GreatVibes-Regular.woff2', 'GreatVibes-OFL.txt', 400, true, 'Op2 Great Vibes'],
  ['italianno', 'Italianno', 'script', 'Italianno-Regular.woff2', 'Italianno-OFL.txt', 400, true, 'Thunder Script'],
  ['allura', 'Allura', 'script', 'Allura-Regular.woff2', 'Allura-OFL.txt', 400, true, 'Op2 Allura'],
  ['parisienne', 'Parisienne', 'script', 'Parisienne-Regular.woff2', 'Parisienne-OFL.txt', 400, true, 'Op2 Parisienne'],
  ['alexbrush', 'Alex Brush', 'script', 'AlexBrush-Regular.woff2', 'AlexBrush-OFL.txt', 400, true],
  ['pinyonscript', 'Pinyon Script', 'script', 'PinyonScript-Regular.woff2', 'PinyonScript-OFL.txt', 400, true],
  ['tangerine', 'Tangerine', 'script', 'Tangerine-Bold.woff2', 'Tangerine-OFL.txt', 700, true],
  ['sacramento', 'Sacramento', 'script', 'Sacramento-Regular.woff2', 'Sacramento-OFL.txt', 400, true],
  ['dancingscript', 'Dancing Script', 'script', 'DancingScript-SemiBold.woff2', 'DancingScript-OFL.txt', 600, true],
  ['satisfy', 'Satisfy', 'script', 'Satisfy-Regular.woff2', 'Satisfy-LICENSE.txt', 400, true],
  ['kaushan', 'Kaushan Script', 'script', 'KaushanScript-Regular.woff2', 'KaushanScript-OFL.txt', 400, true],
  ['mrssaintdelafield', 'Mrs Saint Delafield', 'script', 'MrsSaintDelafield-Regular.woff2', 'MrsSaintDelafield-OFL.txt', 400, true],
  ['monsieurladoulaise', 'Monsieur La Doulaise', 'script', 'MonsieurLaDoulaise-Regular.woff2', 'MonsieurLaDoulaise-OFL.txt', 400, true],
  ['rougescript', 'Rouge Script', 'script', 'RougeScript-Regular.woff2', 'RougeScript-OFL.txt', 400, true],
  ['herrvonmuellerhoff', 'Herr Von Muellerhoff', 'script', 'HerrVonMuellerhoff-Regular.woff2', 'HerrVonMuellerhoff-OFL.txt', 400, true],
  ['petitformal', 'Petit Formal Script', 'script', 'PetitFormalScript-Regular.woff2', 'PetitFormalScript-OFL.txt', 400, true],
  ['euphoria', 'Euphoria Script', 'script', 'EuphoriaScript-Regular.woff2', 'EuphoriaScript-OFL.txt', 400, true],
  ['arizonia', 'Arizonia', 'script', 'Arizonia-Regular.woff2', 'Arizonia-OFL.txt', 400, true],
  ['pacifico', 'Pacifico', 'script', 'Pacifico-Regular.woff2', 'Pacifico-OFL.txt', 400, true],
  ['yellowtail', 'Yellowtail', 'script', 'Yellowtail-Regular.woff2', 'Yellowtail-LICENSE.txt', 400, true],
  ['cookie', 'Cookie', 'script', 'Cookie-Regular.woff2', 'Cookie-OFL.txt', 400, true],
  ['homemadeapple', 'Homemade Apple', 'script', 'HomemadeApple-Regular.woff2', 'HomemadeApple-LICENSE.txt', 400, true],
  // ---- Serif italic ----
  ['playfair', 'Playfair Display Italic', 'serif', 'PlayfairDisplay-MediumItalic.woff2', 'PlayfairDisplay-OFL.txt', 500, false, 'Op2 Playfair Italic'],
  ['cormorant', 'Cormorant Garamond Italic', 'serif', 'CormorantGaramond-MediumItalic.woff2', 'CormorantGaramond-OFL.txt', 500, false, 'Op2 Cormorant Italic'],
  ['bodonimoda', 'Bodoni Moda Italic', 'serif', 'BodoniModa-MediumItalic.woff2', 'BodoniModa-OFL.txt', 500, false],
  ['dmserif', 'DM Serif Display Italic', 'serif', 'DMSerifDisplay-Italic.woff2', 'DMSerifDisplay-OFL.txt', 400, false],
  ['librebaskerville', 'Libre Baskerville Italic', 'serif', 'LibreBaskerville-Italic.woff2', 'LibreBaskerville-OFL.txt', 400, false],
  ['lora', 'Lora Italic', 'serif', 'Lora-MediumItalic.woff2', 'Lora-OFL.txt', 500, false],
  ['ebgaramond', 'EB Garamond Italic', 'serif', 'EBGaramond-MediumItalic.woff2', 'EBGaramond-OFL.txt', 500, false],
  ['fraunces', 'Fraunces Italic', 'serif', 'Fraunces-SemiBoldItalic.woff2', 'Fraunces-OFL.txt', 600, false],
  ['instrumentserif', 'Instrument Serif Italic', 'serif', 'InstrumentSerif-Italic.woff2', 'InstrumentSerif-OFL.txt', 400, false],
  ['crimsonpro', 'Crimson Pro Italic', 'serif', 'CrimsonPro-MediumItalic.woff2', 'CrimsonPro-OFL.txt', 500, false],
  ['spectral', 'Spectral Italic', 'serif', 'Spectral-MediumItalic.woff2', 'Spectral-OFL.txt', 500, false],
  ['newsreader', 'Newsreader Italic', 'serif', 'Newsreader-MediumItalic.woff2', 'Newsreader-OFL.txt', 500, false],
  ['cardo', 'Cardo Italic', 'serif', 'Cardo-Italic.woff2', 'Cardo-OFL.txt', 400, false],
  ['sortsmillgoudy', 'Sorts Mill Goudy Italic', 'serif', 'SortsMillGoudy-Italic.woff2', 'SortsMillGoudy-OFL.txt', 400, false],
  // ---- Display ----
  ['coolvetica', 'Coolvetica Rg', 'display', '', '', 400, false, 'Coolvetica Rg', '"Coolvetica Rg", "Coolvetica", "Onest", "Gilroy", "Poppins", "Montserrat", "Arial Black", sans-serif'],
  ['cinzel', 'Cinzel', 'display', 'Cinzel-SemiBold.woff2', 'Cinzel-OFL.txt', 600, false],
  ['cinzeldecorative', 'Cinzel Decorative', 'display', 'CinzelDecorative-Bold.woff2', 'CinzelDecorative-OFL.txt', 700, false],
  ['prata', 'Prata', 'display', 'Prata-Regular.woff2', 'Prata-OFL.txt', 400, false],
  ['marcellus', 'Marcellus', 'display', 'Marcellus-Regular.woff2', 'Marcellus-OFL.txt', 400, false],
  ['italiana', 'Italiana', 'display', 'Italiana-Regular.woff2', 'Italiana-OFL.txt', 400, false],
  ['bellefair', 'Bellefair', 'display', 'Bellefair-Regular.woff2', 'Bellefair-OFL.txt', 400, false],
  ['gildadisplay', 'Gilda Display', 'display', 'GildaDisplay-Regular.woff2', 'GildaDisplay-OFL.txt', 400, false],
  ['abrilfatface', 'Abril Fatface', 'display', 'AbrilFatface-Regular.woff2', 'AbrilFatface-OFL.txt', 400, false],
  ['yesevaone', 'Yeseva One', 'display', 'YesevaOne-Regular.woff2', 'YesevaOne-OFL.txt', 400, false],
  ['rozhaone', 'Rozha One', 'display', 'RozhaOne-Regular.woff2', 'RozhaOne-OFL.txt', 400, false],
  ['gloock', 'Gloock', 'display', 'Gloock-Regular.woff2', 'Gloock-OFL.txt', 400, false],
  ['forum', 'Forum', 'display', 'Forum-Regular.woff2', 'Forum-OFL.txt', 400, false],
  ['poiretone', 'Poiret One', 'display', 'PoiretOne-Regular.woff2', 'PoiretOne-OFL.txt', 400, false],
  ['limelight', 'Limelight', 'display', 'Limelight-Regular.woff2', 'Limelight-OFL.txt', 400, false],
];

export const OP2_ELEGANT_FONTS: readonly Op2ElegantFont[] = ROWS.map(([id, label, group, file, license, weight, connected, cssFamily, ownStack]) => {
  const family = cssFamily ?? `Op2F ${label}`;
  const fb = group === 'script' ? SCRIPT_FALLBACK : SERIF_FALLBACK;
  return { id, label, group, family, file, license, weight, connected, css: !!cssFamily, stack: ownStack ?? `"${family}", ${fb}`, load: `${weight} 96px "${family}"` };
});
export const OP2_ELEGANT_IDS: readonly string[] = OP2_ELEGANT_FONTS.map((f) => f.id);
const BY_ID = new Map(OP2_ELEGANT_FONTS.map((f) => [f.id, f]));
export const op2ElegantFont = (id: string | null | undefined): Op2ElegantFont | undefined => (id ? BY_ID.get(id) : undefined);

/** The v20 six (an old save that never chose keeps picking from these). */
export const OP2_FONTS_V20: readonly string[] = ['italianno', 'greatvibes', 'playfair', 'cormorant', 'allura', 'parisienne'];
/** The default selection for new projects: a curated eight. */
export const OP2_FONTS_DEFAULT: readonly string[] = ['greatvibes', 'italianno', 'alexbrush', 'pinyonscript', 'playfair', 'cormorant', 'bodonimoda', 'dmserif'];

// ---- lazy loading -----------------------------------------------------------------------------------

interface FontFaceLike {
  load(): Promise<unknown>;
}
interface FontEnv {
  FontFace: new (family: string, source: string, desc?: { weight?: string; style?: string; display?: string }) => FontFaceLike;
  fonts: { add(f: FontFaceLike): unknown; load(font: string): Promise<unknown>; check?(font: string): boolean };
}
let envOverride: FontEnv | null | undefined;
let op2Queue: FontLoadQueue | null = null;

/** Tests: a fake FontFace / document.fonts (null = none, undefined = the browser's). */
export function setOp2FontEnv(env: FontEnv | null | undefined): void {
  envOverride = env;
  registered.clear();
  loading.clear();
  op2Queue?.clear();
  op2Queue = null;
}
function env(): FontEnv | null {
  if (envOverride !== undefined) return envOverride;
  const g = globalThis as unknown as { FontFace?: FontEnv['FontFace']; document?: { fonts?: FontEnv['fonts'] } };
  return g.FontFace && g.document?.fonts ? { FontFace: g.FontFace, fonts: g.document.fonts } : null;
}

function getOp2Queue(e: FontEnv): FontLoadQueue {
  if (!op2Queue) {
    op2Queue = createFontLoadQueue({
      concurrency: 2,
      gapMs: envOverride !== undefined ? 0 : 45,
      loader: (descriptor) => e.fonts.load(descriptor),
    });
  }
  return op2Queue;
}

const registered = new Set<string>();
const loading = new Map<string, Promise<boolean>>();

/** The ids registered so far (tests / diagnostics). */
export const op2RegisteredFonts = (): string[] => [...registered];

/**
 * Registers face `id` on document.fonts (no download yet: the browser fetches it when it is first used
 * or loaded), so `document.fonts.load(face.load)` works for it. The v20 six are already in the CSS.
 */
export function op2RegisterFont(id: string): Op2ElegantFont | undefined {
  const f = op2ElegantFont(id);
  if (!f || registered.has(id)) return f;
  const e = env();
  if (!e) return f;
  registered.add(id);
  if (!f.css) {
    try {
      e.fonts.add(new e.FontFace(f.family, `url(/fonts/${f.file}) format('woff2')`, { weight: String(f.weight), style: 'normal', display: 'swap' }));
    } catch {
      registered.delete(id);
    }
  }
  return f;
}

/** Registers and loads face `id` through a paced queue; resolves true once ready (evicts failures so retries recover). */
export function op2EnsureFont(id: string, opts?: FontLoadCallOptions): Promise<boolean> {
  const hit = loading.get(id);
  if (hit) return hit;
  const f = op2RegisterFont(id);
  const e = env();
  if (!f || !e) return Promise.resolve(false);
  const p = getOp2Queue(e)
    .loadOne(f.load, opts)
    .then((ok) => {
      if (!ok) loading.delete(id);
      return ok;
    });
  loading.set(id, p);
  return p;
}

/** Registers the selected faces and returns their load strings (preview / export preloads). */
export function op2FontLoadsFor(ids: readonly string[]): string[] {
  return ids.map((id) => op2RegisterFont(id)?.load).filter((x): x is string => !!x);
}
