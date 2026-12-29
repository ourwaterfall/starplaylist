/**
 * Style library thumbnails: one small pre-rendered WebP per style in public/style-thumbs/, so the
 * library and the Style tab show every style as a plain <img> (no live canvas per card).
 *
 * Adding a style: add its library entry (data/styleLibrary.ts), then run
 *   npx vite build --mode harness --outDir dist-harness && node scripts/style-thumbs/generate.mjs <style id>
 * which renders the card's example frame with the real renderer and writes
 * public/style-thumbs/<style id>.webp. styleThumbs.test.ts fails until the file exists. Until then
 * (or if the file fails to load) a card shows the style's swatch colours instead.
 *
 * Pure (no DOM), so it can be unit tested.
 */
import type { LyricAnimationStyle, LyricLine } from '../types/studio';

/** Bump when thumbnails are regenerated or added, so phones do not keep showing cached old ones (3: the ourplaylist v2 two-colour card replaced its v1 purple / navy one; 5: typography edit v1-v5 cards added; 6: sir.erok v2 re-made for the Telephone reference; 7: every library thumbnail re-rendered 2026-12-29). */
export const STYLE_THUMB_VERSION = 7;

/** Public URL of a style's thumbnail (served as a static file, never bundled). */
export function styleThumbUrl(id: LyricAnimationStyle | string): string {
  return `/style-thumbs/${id}.webp?v=${STYLE_THUMB_VERSION}`;
}

/** Repo path of a style's thumbnail file (for the generator and the tests). */
export function styleThumbFile(id: LyricAnimationStyle | string): string {
  return `public/style-thumbs/${id}.webp`;
}

/** Long edge of a generated thumbnail in pixels (sharp at DPR 2 on a ~360 px wide phone card). */
export const STYLE_THUMB_LONG_EDGE = 560;

/**
 * The frame a thumbnail shows: most of the first example line sung, so the look is on screen with
 * words (the same moment the live card used as its poster frame).
 */
export function thumbPosterTime(lyrics: LyricLine[]): number {
  const first = lyrics[0];
  if (!first) return 1;
  const words = first.words ?? [];
  const lastWord = words[words.length - 1];
  const end = lastWord ? lastWord.end : first.end;
  return Math.round((first.start + (end - first.start) * 0.8) * 1000) / 1000;
}
