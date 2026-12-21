/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=style-thumbs): draws each style's library
 * thumbnail exactly the way a library card's live preview draws it (previewEngine: the style's own
 * defaults, the family's example lyrics, the bundled example photo, the app's @font-face fonts),
 * and returns it as a WebP data URL. scripts/style-thumbs/generate.mjs saves them to
 * public/style-thumbs/<style id>.webp. Never in production builds.
 *
 *   await window.styleThumbs.render('kenn-v1', 560)  -> { dataUrl, w, h, t }
 */
import type { AspectRatio, LyricAnimationStyle } from '../types/studio';
import { exampleForStyle, libraryItems } from '../data/styleLibrary';
import { ANIMATION_STYLES } from '../data/presets';
import { createPlayer, loadLibraryMedia, previewPixelSize, scheduler } from '../components/styleLibrary/previewEngine';
import { thumbPosterTime } from '../data/styleThumbs';
import { preloadThunder1 } from '../utils/thunder1Lazy';

async function loadAllFonts() {
  await Promise.allSettled(Array.from(document.fonts).map((f) => f.load()));
  await document.fonts.ready;
}

function aspectOf(id: LyricAnimationStyle): AspectRatio {
  const p = ANIMATION_STYLES.find((x) => x.id === id);
  return (p?.patch.aspectRatio as AspectRatio | undefined) ?? '16:9';
}

async function render(id: LyricAnimationStyle, longEdge = 560, quality = 0.8) {
  await loadAllFonts();
  await loadLibraryMedia();
  // lazily loaded renderers (thunderclouds v1) must be in place before the first frame
  await preloadThunder1();
  const aspect = aspectOf(id);
  const [aw, ah] = aspect.split(':').map(Number);
  const w0 = aw >= ah ? longEdge : (longEdge * aw) / ah;
  const h0 = aw >= ah ? (longEdge * ah) / aw : longEdge;
  const { w, h } = previewPixelSize(aspect, w0, h0, 'full');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w0 / 2) * 2 || w;
  canvas.height = Math.round(h0 / 2) * 2 || h;
  const ex = exampleForStyle(id, 'card');
  const player = createPlayer(canvas, id, ex.lyrics, ex.durationSec, 'card');
  player.visible = true;
  player.live = true;
  const t = thumbPosterTime(ex.lyrics);
  // play up to the poster frame at 30 fps (the renderers keep state between frames)
  for (let s = 0; s <= t; s += 1 / 30) {
    player.time = s;
    scheduler.draw(player);
  }
  player.time = t;
  scheduler.draw(player);
  // a lazily loaded layer (riri CD player photos) may arrive late: give it a moment and redraw
  await new Promise((r) => setTimeout(r, 600));
  for (let s = Math.max(0, t - 0.5); s <= t; s += 1 / 30) {
    player.time = s;
    scheduler.draw(player);
  }
  return { dataUrl: canvas.toDataURL('image/webp', quality), w: canvas.width, h: canvas.height, t };
}

declare global {
  interface Window {
    styleThumbs: { render: typeof render; ids: () => string[] };
  }
}
window.styleThumbs = { render, ids: () => libraryItems().map((i) => i.id) };
document.title = 'style-thumbs ready';
