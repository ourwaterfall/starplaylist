/**
 * Cover constraint for a moving background picture (photo or video frame).
 *
 * The picture is drawn as: frame point p = frameCentre + offset + R(rot) · (scale · q), where q is
 * a point of the source relative to its own centre (|q.x| ≤ srcW/2, |q.y| ≤ srcH/2). The frame is
 * fully covered (no edge of the picture ever visible, no black around it) exactly when all four
 * frame corners map back inside the source. Rotating the frame corners into the picture's axes:
 *
 *   halfX = (W/2)|cos θ| + (H/2)|sin θ|      (half-extent of the rotated frame along the picture x)
 *   halfY = (W/2)|sin θ| + (H/2)|cos θ|
 *
 * so the smallest scale that covers is max(2·halfX / srcW, 2·halfY / srcH), and at a scale s the
 * offset (expressed in the picture's axes) may move at most s·srcW/2 − halfX horizontally and
 * s·srcH/2 − halfY vertically. Both conditions are exact (not a bounding-circle approximation), so
 * motion keeps as much freedom as possible while the picture never leaves the frame.
 *
 * Pure math, no DOM: shared by the renderer and its unit tests.
 */

export interface CoverInput {
  /** Frame size in px. */
  frameW: number;
  frameH: number;
  /** Source size in px (any shape: portrait, landscape, panorama). */
  srcW: number;
  srcH: number;
  /** Desired scale (frame px per source px) from the motion terms. */
  scale: number;
  /** Roll in radians. */
  rot: number;
  /** Desired offset of the picture centre from the frame centre, frame px. */
  offsetX: number;
  offsetY: number;
  /** Extra frame px kept covered on every side (hides anti-aliased edges). Default 2. */
  bleedPx?: number;
}

export interface CoverResult {
  scale: number;
  offsetX: number;
  offsetY: number;
  /** The minimum scale that covers the frame at this roll. */
  minScale: number;
}

function halfExtents(frameW: number, frameH: number, rot: number, bleed: number): [number, number] {
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  const w = frameW / 2 + bleed;
  const h = frameH / 2 + bleed;
  return [w * c + h * s, w * s + h * c];
}

/** Smallest scale (frame px per source px) at which the rolled frame fits inside the source. */
export function minCoverScale(frameW: number, frameH: number, srcW: number, srcH: number, rot = 0, bleedPx = 0): number {
  const [hx, hy] = halfExtents(frameW, frameH, rot, bleedPx);
  return Math.max((2 * hx) / Math.max(1e-6, srcW), (2 * hy) / Math.max(1e-6, srcH));
}

/**
 * Applies the cover constraint after every motion term: the scale bottoms out at the cover scale
 * (zoom-outs never go below it), then the offset is clamped so the frame stays inside the picture.
 */
export function constrainCover(input: CoverInput): CoverResult {
  const { frameW, frameH, srcW, srcH, rot } = input;
  const bleed = input.bleedPx ?? 2;
  const minScale = minCoverScale(frameW, frameH, srcW, srcH, rot, bleed);
  const want = Number.isFinite(input.scale) ? input.scale : minScale;
  const scale = Math.max(want, minScale);
  const [hx, hy] = halfExtents(frameW, frameH, rot, bleed);
  const maxX = Math.max(0, (scale * srcW) / 2 - hx);
  const maxY = Math.max(0, (scale * srcH) / 2 - hy);
  // Offset in the picture's axes: o' = R(-rot) · o.
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const ox = Number.isFinite(input.offsetX) ? input.offsetX : 0;
  const oy = Number.isFinite(input.offsetY) ? input.offsetY : 0;
  let px = ox * c + oy * s;
  let py = -ox * s + oy * c;
  px = Math.max(-maxX, Math.min(maxX, px));
  py = Math.max(-maxY, Math.min(maxY, py));
  // Back to frame axes: o = R(rot) · o'.
  return { scale, offsetX: px * c - py * s, offsetY: px * s + py * c, minScale };
}

/**
 * Maps a frame point (frame px, origin top-left) back to source px (origin top-left) through the
 * same transform the renderer draws with. Used by tests to prove the corners stay inside.
 */
export function frameToSource(
  x: number,
  y: number,
  frameW: number,
  frameH: number,
  srcW: number,
  srcH: number,
  r: Pick<CoverResult, 'scale' | 'offsetX' | 'offsetY'>,
  rot: number
): { x: number; y: number } {
  const dx = x - frameW / 2 - r.offsetX;
  const dy = y - frameH / 2 - r.offsetY;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return { x: (dx * c + dy * s) / r.scale + srcW / 2, y: (-dx * s + dy * c) / r.scale + srcH / 2 };
}
