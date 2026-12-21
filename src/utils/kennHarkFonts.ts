/**
 * kenn v1 (draft) fonts, bundled with the app (src/assets/kennHark, SIL OFL, see README there) and
 * loaded with the FontFace API. Family names are unique to this style so they never clash with
 * another style's faces. Android / older browsers that cannot load them fall back to the stacks
 * below (Inter / Arial Black class for lines, Impact / Arial Narrow for the condensed giant words).
 */
const SANS_URL = new URL('../assets/kennHark/KennSans-ExtraBold.woff2', import.meta.url).href;
const COND_URL = new URL('../assets/kennHark/BigShouldersDisplay-ExtraBold.woff2', import.meta.url).href;
const SCRIPT_URL = new URL('../assets/kennHark/Sacramento-Regular.woff2', import.meta.url).href;

export const KH_SANS = '"Kenn Hark Sans", "Inter", "Onest", "Arial Black", Arial, sans-serif';
export const KH_COND = '"Kenn Hark Condensed", "League Gothic", Impact, "Arial Narrow", sans-serif';
export const KH_SCRIPT = '"Kenn Hark Script", "Brush Script MT", cursive';

let loading: Promise<boolean> | null = null;
let ready = false;

export function kennHarkFontsReady(): boolean {
  return ready;
}

/** Start (once) and await the three faces. Resolves false when the browser cannot load them. */
export function ensureKennHarkFonts(): Promise<boolean> {
  if (loading) return loading;
  if (typeof document === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) {
    loading = Promise.resolve(false);
    return loading;
  }
  const faces = [
    new FontFace('Kenn Hark Sans', `url(${SANS_URL}) format("woff2")`, { weight: '800', display: 'swap' }),
    new FontFace('Kenn Hark Condensed', `url(${COND_URL}) format("woff2")`, { weight: '800', display: 'swap' }),
    new FontFace('Kenn Hark Script', `url(${SCRIPT_URL}) format("woff2")`, { weight: '400', display: 'swap' }),
  ];
  loading = Promise.all(
    faces.map((f) =>
      f
        .load()
        .then((ff) => {
          document.fonts.add(ff);
          return true;
        })
        .catch(() => false)
    )
  ).then((ok) => {
    ready = ok.every(Boolean);
    return ready;
  });
  return loading;
}
