/**
 * thunderclouds v1 is loaded on demand: its renderer, case drawings and maths stay out of the main
 * bundle (and out of the style library's first paint) until a project or a library card uses it.
 *
 * renderLyricFrame is synchronous, so the first frames after a switch draw a plain dark frame while
 * the chunk and the sampled look bitmaps load (a few ms from cache); when they arrive the live
 * preview is told to redraw ('cadence-art-ready', the same event the riri CD players use). The
 * export awaits preloadThunder1() before its first frame, so exported videos never contain a
 * placeholder frame.
 */
import type { Thunder1FrameOptions } from './thunder1Renderer';

type Mod = typeof import('./thunder1Renderer');
let mod: Mod | null = null;
let loading: Promise<Mod> | null = null;

export function preloadThunder1(): Promise<Mod> {
  if (mod) return Promise.resolve(mod);
  if (!loading) {
    loading = import('./thunder1Renderer').then(
      async (m) => {
        // the sampled look bitmaps load with the chunk, so the first paint is already the artwork
        await m.preloadThunder1Art().catch(() => undefined);
        mod = m;
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence-art-ready'));
        return m;
      },
      (err) => {
        loading = null;
        throw err;
      }
    );
  }
  return loading;
}

export function thunder1Loaded(): boolean {
  return mod !== null;
}

/** Draws the frame when the renderer is loaded; otherwise a dark placeholder (and starts loading). */
export function renderThunder1Lazy(o: Thunder1FrameOptions): void {
  if (mod) {
    mod.renderThunder1Frame(o);
    return;
  }
  void preloadThunder1().catch(() => undefined);
  const { ctx, width, height } = o;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#05080f';
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
