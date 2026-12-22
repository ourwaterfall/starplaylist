/**
 * ourplaylist v2 is exactly two colours (v10, the user: "there should only be 2 colors
 * inverting"). This measures a rendered frame against that: the share of its pixels that are
 * neither of the pair's two colours nor a blend between them. Anti-aliased edges (text, star,
 * bursts) are blends of the two, so they lie on the straight line between them in RGB; anything
 * off that line (a third background, a third text colour, black from a strobe) counts.
 *
 * Pure (no DOM), used by the tests and the contact-sheet script.
 */

function rgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Off-line distance (0-255 RGB units) below which a pixel counts as one of the two colours or a blend of them. */
export const OP2_PAIR_TOLERANCE = 6;

/** Distance of an RGB pixel from the segment between colours a and b. */
export function op2DistanceFromPair(px: [number, number, number], a: string, b: string): number {
  const A = rgb(a);
  const B = rgb(b);
  const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
  let k = ((px[0] - A[0]) * d[0] + (px[1] - A[1]) * d[1] + (px[2] - A[2]) * d[2]) / len2;
  k = Math.max(0, Math.min(1, k));
  const q = [A[0] + d[0] * k, A[1] + d[1] * k, A[2] + d[2] * k];
  return Math.hypot(px[0] - q[0], px[1] - q[1], px[2] - q[2]);
}

/** Share (0-1) of the RGBA pixels in `data` that are not the two colours or a blend of them. */
export function op2OffPairShare(data: ArrayLike<number>, dark: string, light: string, tol = OP2_PAIR_TOLERANCE): number {
  const n = Math.floor(data.length / 4);
  if (!n) return 0;
  const cache = new Map<number, boolean>();
  let off = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const key = (r << 16) | (g << 8) | b;
    let bad = cache.get(key);
    if (bad === undefined) {
      bad = op2DistanceFromPair([r, g, b], dark, light) > tol;
      cache.set(key, bad);
    }
    if (bad) off++;
  }
  return off / n;
}
