/**
 * GPU presentation for the editor preview only. The shared renderLyricFrame still draws every
 * style and effect into a 2D canvas; Pixi uploads that same finished frame and composites/scales it
 * to the screen. The export pipeline continues to use the shared renderer directly.
 *
 * Pixi's auto-detection falls back when an API is unsupported, but a chosen renderer can still
 * fail during initialization (for example requestDevice() may reject). Try each backend on a
 * fresh canvas so a WebGPU initialization failure also gets a WebGL attempt.
 */
import type { Application, Sprite, Texture } from 'pixi.js';

export type PixiPreviewBackend = 'webgpu' | 'webgl';
export const PIXI_PREVIEW_PREFERENCE: readonly PixiPreviewBackend[] = ['webgpu', 'webgl'];
// A browser may expose navigator.gpu while requestAdapter/requestDevice never settles. Do not let
// that prevent the WebGL attempt. WebGL can take longer to start on a cold device; the 2D fallback
// remains visible throughout initialization.
export const PIXI_INIT_TIMEOUT_MS: Readonly<Record<PixiPreviewBackend, number>> = { webgpu: 4000, webgl: 12000 };

function destroyApplication(app: Application): void {
  if (app.renderer) {
    try { app.destroy(true, { children: true, texture: true, textureSource: true }); } catch { /* partial init */ }
  }
}

export interface PixiPreviewStageOptions {
  width: number;
  height: number;
}

export class PixiPreviewStage {
  readonly canvas: HTMLCanvasElement;
  readonly sourceCanvas: HTMLCanvasElement;
  readonly sourceCtx: CanvasRenderingContext2D;
  readonly backend: PixiPreviewBackend;
  private shownW = 0;
  private shownH = 0;
  private destroyed = false;
  private stopLossWatch: (() => void) | null = null;

  private constructor(
    private readonly app: Application,
    private readonly sprite: Sprite,
    private readonly texture: Texture,
    sourceCanvas: HTMLCanvasElement,
    sourceCtx: CanvasRenderingContext2D,
    backend: PixiPreviewBackend
  ) {
    this.canvas = app.canvas as HTMLCanvasElement;
    this.sourceCanvas = sourceCanvas;
    this.sourceCtx = sourceCtx;
    this.backend = backend;
  }

  static async create(opts: PixiPreviewStageOptions): Promise<PixiPreviewStage> {
    if (typeof document === 'undefined') throw new Error('Pixi preview requires a browser');
    // The dependency is loaded only for the editor preview; exports do not import it.
    const pixi = await import('pixi.js');
    const width = Math.max(2, Math.round(opts.width));
    const height = Math.max(2, Math.round(opts.height));
    const errors: string[] = [];
    for (const backend of PIXI_PREVIEW_PREFERENCE) {
      const app = new pixi.Application();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      try {
        const init = app.init({
          preference: [backend],
          width,
          height,
          resolution: 1,
          autoDensity: false,
          antialias: false,
          autoStart: false,
          sharedTicker: false,
          backgroundAlpha: 1,
          backgroundColor: 0x000000,
          hello: false,
        });
        // If a stalled init eventually finishes after we moved on, dispose its resources.
        void init.then(() => { if (timedOut) destroyApplication(app); }, () => {});
        await Promise.race([
          init,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              reject(new Error('GPU initialization timed out'));
            }, PIXI_INIT_TIMEOUT_MS[backend]);
          }),
        ]);
        const sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = width;
        sourceCanvas.height = height;
        const sourceCtx = sourceCanvas.getContext('2d', { alpha: false });
        if (!sourceCtx) throw new Error('No 2D context for the shared lyric renderer');
        const texture = new pixi.Texture({
          source: new pixi.CanvasSource({ resource: sourceCanvas, resolution: 1, autoDensity: false }),
        });
        const sprite = new pixi.Sprite(texture);
        app.stage.addChild(sprite);
        return new PixiPreviewStage(app, sprite, texture, sourceCanvas, sourceCtx, backend);
      } catch (error) {
        errors.push(`${backend}: ${error instanceof Error ? error.message : String(error)}`);
        // init can fail before Application has assigned its renderer.
        destroyApplication(app);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }
    throw new Error(`No Pixi GPU renderer available (${errors.join('; ')})`);
  }

  /** Set the governor's source resolution without resizing the visible stage. */
  setSourceSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (this.sourceCanvas.width !== w || this.sourceCanvas.height !== h) {
      this.sourceCanvas.width = w;
      this.sourceCanvas.height = h;
    }
  }

  /** Upload the completed shared-renderer frame and present it using the GPU. */
  present(dstW: number, dstH: number): void {
    if (this.destroyed) throw new Error('Pixi preview stage has been destroyed');
    const w = Math.max(2, Math.round(dstW));
    const h = Math.max(2, Math.round(dstH));
    if (this.shownW !== w || this.shownH !== h) {
      this.app.renderer.resize(w, h);
      this.shownW = w;
      this.shownH = h;
    }
    // source.update() uploads the changed pixels and tracks source size changes as well.
    this.texture.source.update();
    this.sprite.setSize(w, h);
    this.app.render();
  }

  /** Switch back to 2D if a context or device is lost while the editor is open. */
  onLost(callback: () => void): void {
    const onContextLost = () => { if (!this.destroyed) callback(); };
    this.canvas.addEventListener('webglcontextlost', onContextLost, { once: true });
    this.stopLossWatch = () => this.canvas.removeEventListener('webglcontextlost', onContextLost);
    const gpu = (this.app.renderer as unknown as { gpu?: { device?: { lost?: Promise<unknown> } } }).gpu;
    void gpu?.device?.lost?.then(onContextLost, onContextLost);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopLossWatch?.();
    this.app.destroy(true, { children: true, texture: true, textureSource: true });
  }
}
