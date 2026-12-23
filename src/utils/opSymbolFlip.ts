/**
 * Symbol mirror on each reveal step (ourplaylist v2, 2026-12-23).
 *
 * Root cause of "the symbols don't invert / mirror on the syllables": until now only the small
 * bottom star was mirrored (a canvas scale(-1, 1) before its spin), and every symbol in the set is
 * left-right symmetric with a point at the top, so a mirror only showed as the spin angle jumping
 * from +a to -a, often by a degree or two (invisible), and the spin then ran backwards. The big
 * corner symbols were never mirrored at all.
 *
 * Here a symbol's pose after k flips is `rotate(phi) . mirror^(m0 + k)` on screen, phi = its own
 * spin angle + an offset that changes only at a flip, so between flips it keeps spinning the same
 * way at the same speed, and each flip is:
 *  - a shape with a left and a right (moon, lightning): a true left-right flip about its own centre
 *    (the pose at the flip moment is mirrored horizontally);
 *  - a symmetric shape (stars, bursts, sparkles, heart, flower...): a mirror about the axis half-way
 *    between two points, which on screen turns it by half a point step, so every point jumps to
 *    where a gap was - always visible, whatever the spin angle is at that moment.
 * The transform's x-scale sign toggles exactly once per flip either way.
 */
import { opSymbolInfo } from './opSymbols';

const TAU = Math.PI * 2;

/**
 * Rotational period of symbol `id` (radians; the turn after which it looks the same), 0 for a round
 * one (ring, dot: nothing to flip). `points` is star-n's point count.
 */
export function opSymbolPeriod(id: string, points = 7): number {
  switch (id) {
    case 'star-n':
      return TAU / Math.max(3, Math.min(16, Math.round(points)));
    case 'star':
    case 'flower':
      return TAU / 5;
    case 'star6':
    case 'spike-burst':
    case 'sun':
    case 'hexagon':
    case 'snowflake':
      return TAU / 6;
    case 'star7':
      return TAU / 7;
    case 'sparkle':
    case 'sparkle8':
    case 'flare':
    case 'compass':
    case 'cross':
      return TAU / 4;
    case 'nova':
      return TAU / 8;
    case 'starburst':
      return TAU / 16;
    case 'asterisk':
      return TAU / 6;
    case 'diamond':
    case 'infinity':
      return Math.PI;
    case 'ring':
    case 'dot':
      return 0;
    default:
      return TAU; // heart, moon, lightning, anything new: only a full turn looks the same
  }
}

/** Has a left and a right (a moon, a bolt): mirrored as a true horizontal flip. */
export function opSymbolDirectional(id: string): boolean {
  return opSymbolInfo(id)?.directional === true;
}

export interface OpFlipPose {
  /** Screen angle (radians, clockwise positive): the symbol's own spin plus the flips' offset. */
  phi: number;
  /** Flips so far (each one toggles the x-scale sign). */
  count: number;
}

/**
 * Pose of a symbol at `t` after the flips in `times` (sorted). `phi0(t)` is its screen angle with
 * no flips (spin + fixed rotation, already in screen terms).
 */
export function opFlipPose(times: readonly number[], t: number, phi0: (t: number) => number, id: string, points = 7): OpFlipPose {
  return flipPoseWith(times, t, phi0, opSymbolDirectional(id), opSymbolPeriod(id, points));
}

/**
 * The same pose for any symbol set (the app's bottom symbol, riri v3's planet): `directional` = it
 * has a left and a right (true horizontal flip), else it turns by half of `period` (0 = round: only
 * the x-scale sign toggles). `limit` caps how many of `times` count (default: those <= t), for a
 * renderer whose own step counter decides (it then still toggles exactly once per step).
 */
export function flipPoseWith(times: readonly number[], t: number, phi0: (t: number) => number, directional: boolean, period: number, limit = Number.POSITIVE_INFINITY): OpFlipPose {
  const half = period / 2;
  let c = 0;
  let k = 0;
  for (const x of times) {
    if (k >= limit || (limit === Number.POSITIVE_INFINITY && x > t + 1e-9)) break;
    // directional: mirror the pose at the flip horizontally (rot(p).M -> M.rot(p).M = rot(-p));
    // symmetric: the mirror about the between-points axis = half a point step on screen
    c = directional ? -c - 2 * phi0(x) : c + half;
    k++;
  }
  return { phi: phi0(t) + c, count: k };
}

/** How many of the sorted `times` are <= t (binary search). */
export function flipCountAt(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Sets `ctx` to draw a symbol centred at (x, y) in pose `phi` with `mirrored` (canvas units, from
 * the identity): x-scale -1 when mirrored, about the symbol's own centre, so its anchor (and its
 * crop at a frame corner) stays put.
 */
export function opApplyPose(ctx: CanvasRenderingContext2D, x: number, y: number, phi: number, mirrored: boolean): void {
  ctx.setTransform(mirrored ? -1 : 1, 0, 0, 1, x, y);
  // scale(-1,1).rotate(-phi) == rotate(phi).scale(-1,1): the mirrored shape at screen angle phi
  ctx.rotate(mirrored ? -phi : phi);
}
