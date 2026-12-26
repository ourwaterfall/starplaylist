/**
 * "Keep lyrics sharp" for the raindrops: draws the current frame a second time with every piece of
 * text left out, so the rain can run over the background only and the lyrics are put back on top
 * untouched (no blur, no refraction, no drops over the words; fonts and colours exactly as drawn).
 *
 * Works for every style without touching the style renderers, by watching the canvas 2D API:
 *  - while a frame is drawn normally, any canvas that receives text (fillText / strokeText), or a
 *    copy of a canvas that holds text, is remembered as "holds text" (a WeakSet, nothing else is
 *    kept). That catches text sprites that styles cache and re-use across frames;
 *  - during the background pass, fillText / strokeText draw nothing, and drawImage skips a source
 *    that holds text unless that source was itself redrawn during this pass (a scene / layer
 *    canvas the style clears and repaints every frame is kept; a cached word bitmap is left out);
 *  - a frame whose normal pass drew no text at all (an instrumental gap) needs no background pass
 *    (`frameHasText`).
 *
 * The background pass runs right after the normal pass with the same inputs, so the styles' own
 * content-keyed caches are already warm and are only read, never rebuilt with blank text.
 */
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Fn = (...args: unknown[]) => unknown;

const holdsText = new WeakSet<object>();
/** canvas -> the pass it was last drawn into. */
const touched = new WeakMap<object, number>();
/** The last normal pass that drew any text (directly, or a cached text sprite). */
let textPass = -1;
const patched = new WeakSet<object>();
let pass = 0;
let suppressing = false;

/** A text sprite made in an earlier pass and not redrawn in this one (a cached word bitmap). */
function isCachedText(s: object): boolean {
  return holdsText.has(s) && touched.get(s) !== pass;
}

function canvasOf(ctx: unknown): object | null {
  const c = (ctx as { canvas?: unknown } | null)?.canvas;
  return c && typeof c === 'object' ? (c as object) : null;
}

function patch(proto: Record<string, unknown>): void {
  if (!proto || patched.has(proto)) return;
  patched.add(proto);
  const wrapText = (name: 'fillText' | 'strokeText') => {
    const orig = proto[name] as Fn | undefined;
    if (typeof orig !== 'function') return;
    proto[name] = function (this: unknown) {
      const c = canvasOf(this);
      if (c) touched.set(c, pass);
      if (suppressing) return undefined;
      textPass = pass;
      if (c) holdsText.add(c);
      // eslint-disable-next-line prefer-rest-params
      return orig.apply(this, arguments as unknown as unknown[]);
    };
  };
  wrapText('fillText');
  wrapText('strokeText');
  const drawImage = proto.drawImage as Fn | undefined;
  if (typeof drawImage === 'function') {
    proto.drawImage = function (this: unknown, src: unknown) {
      const c = canvasOf(this);
      const s = src && typeof src === 'object' ? (src as object) : null;
      if (suppressing) {
        if (c) touched.set(c, pass);
        // a text sprite drawn in an earlier pass (cached): not part of the background
        if (s && isCachedText(s)) return undefined;
      } else if (c) {
        if (s && holdsText.has(s)) {
          holdsText.add(c);
          if (isCachedText(s)) textPass = pass;
        }
        touched.set(c, pass);
      }
      // eslint-disable-next-line prefer-rest-params
      return drawImage.apply(this, arguments as unknown as unknown[]);
    };
  }
  // any other drawing marks the canvas as repainted in this background pass
  for (const name of ['clearRect', 'fillRect', 'putImageData', 'fill', 'stroke']) {
    const orig = proto[name] as Fn | undefined;
    if (typeof orig !== 'function') continue;
    proto[name] = function (this: unknown) {
      const c = canvasOf(this);
      if (c) touched.set(c, pass);
      // eslint-disable-next-line prefer-rest-params
      return orig.apply(this, arguments as unknown as unknown[]);
    };
  }
}

/**
 * Starts watching text on this context's kind of canvas (and the browser's 2D contexts). Cheap to
 * call every frame. Call it before the first lyric frame is drawn so cached text sprites made from
 * then on are known.
 */
export function watchText(ctx?: Ctx2D | null): void {
  if (typeof CanvasRenderingContext2D !== 'undefined') patch(CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>);
  if (typeof OffscreenCanvasRenderingContext2D !== 'undefined') patch(OffscreenCanvasRenderingContext2D.prototype as unknown as Record<string, unknown>);
  if (ctx) patch(Object.getPrototypeOf(ctx) as Record<string, unknown>);
}

/** Starts a frame's normal pass (call before the style draws). */
export function beginTextFrame(): void {
  pass++;
}

/**
 * Whether the current frame's normal pass drew any text at all (on any canvas, or a cached text
 * sprite). Conservative on purpose: text drawn on a layer and composited later still counts.
 */
export function frameHasText(): boolean {
  return textPass === pass;
}

/** Runs `draw` (a full frame into its own canvas) with all text left out. */
export function withoutText<T>(draw: () => T): T {
  pass++;
  suppressing = true;
  try {
    return draw();
  } finally {
    suppressing = false;
  }
}

/** Whether text is being left out right now (the background pass): nothing drawn, nothing to measure. */
export function textSuppressed(): boolean {
  return suppressing;
}

/** Tests: does this canvas hold text? */
export function _holdsText(c: object): boolean {
  return holdsText.has(c);
}
