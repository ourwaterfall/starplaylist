/**
 * The riri v4 planet (measured on the user's clip 1000039830, 2026-12-29): an outlined ball with a
 * dashed shading arc low on its left and a short highlight arc high on its right, a tilted ring round it
 * (its back half hidden behind the ball, its front half over it) and a small moon riding the ring. The
 * whole planet spins flat (in the picture plane) while the moon orbits; it never flips edge-on.
 *
 * Pure in time: the pose is a function of `t`, so the preview and the export match.
 */
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface RiriPlanetPose {
  /** In-plane turn of the planet, radians. */
  spin: number;
  /** The moon's place round the ring, radians (0 = right end of the ring). */
  orbit: number;
}

/** Slow flat spin (about 50 degrees a second, easing a little faster and slower) and the moon's orbit. */
export function ririPlanetPose(t: number): RiriPlanetPose {
  return { spin: t * 0.85 + 0.35 * Math.sin(t * 0.9), orbit: t * 1.9 };
}

/**
 * Draws the planet centred at (cx, cy). `r` = the ball's radius. `ink` = line colour, `fill` = the colour
 * inside the outlines (the background, so the ring's front half hides the ball behind it).
 */
export function drawRiriPlanet(ctx: Ctx, cx: number, cy: number, r: number, ink: string, fill: string, t: number, scale = 1): void {
  const { spin, orbit } = ririPlanetPose(t);
  const lw = Math.max(1.2, r * 0.13);
  const ringA = r * 1.42; // ring half-width
  const ringB = r * 0.42; // ring half-height
  const tilt = -0.42;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.scale(scale, scale);
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  // 1) back half of the ring (behind the ball)
  ctx.beginPath();
  ctx.ellipse(0, 0, ringA, ringB, tilt, Math.PI, Math.PI * 2);
  ctx.stroke();
  // 2) the ball: filled with the background so the back of the ring is hidden, then outlined
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
  // shading: a dashed arc low on the left, and a short highlight arc high on the right
  ctx.save();
  ctx.lineWidth = lw * 0.7;
  ctx.setLineDash([lw * 1.6, lw * 1.3]);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.74, Math.PI * 0.62, Math.PI * 1.05);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, -Math.PI * 0.42, -Math.PI * 0.18);
  ctx.stroke();
  ctx.restore();
  // 3) the front half of the ring, over the ball (a band: two strokes with the background between)
  ctx.beginPath();
  ctx.ellipse(0, 0, ringA, ringB, tilt, 0, Math.PI);
  ctx.lineWidth = lw * 2.6;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.lineWidth = lw * 0.9;
  ctx.strokeStyle = fill;
  ctx.stroke();
  // 4) the moon on the ring (in front when it is on the front half)
  const mx0 = ringA * Math.cos(orbit);
  const my0 = ringB * Math.sin(orbit);
  const mx = mx0 * Math.cos(tilt) - my0 * Math.sin(tilt);
  const my = mx0 * Math.sin(tilt) + my0 * Math.cos(tilt);
  const front = Math.sin(orbit) >= 0;
  const behind = !front && Math.hypot(mx, my) < r * 1.05;
  if (!behind) {
    ctx.beginPath();
    ctx.arc(mx, my, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}
