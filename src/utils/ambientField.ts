/**
 * The ambient 3D field drawn behind the interface ("sound terrain"): a grid of points on a slowly
 * rolling wave surface, seen in perspective, with each row joined into a faint ribbon. Pure maths
 * + one 2D canvas; no WebGL, no dependencies. Interface only: never drawn into a video.
 *
 * Cheap by design: a few hundred points, a capped frame rate, a capped pixel ratio, and the caller
 * stops it whenever the video plays or exports, the tab is hidden, or motion is reduced.
 */

export interface FieldSize {
  width: number;
  height: number;
}

export interface FieldOptions {
  cols: number;
  rows: number;
  /** "r, g, b" of the field colour */
  rgb: string;
}

export const AMBIENT_PREF_KEY = 'cadence.ui.ambient';
export const AMBIENT_EVENT = 'cadence:ambient-pref';

/** The person's choice for the moving background (Settings → Appearance). On unless turned off. */
export function getAmbientPref(): boolean {
  try {
    return localStorage.getItem(AMBIENT_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setAmbientPref(on: boolean): void {
  try {
    localStorage.setItem(AMBIENT_PREF_KEY, on ? 'on' : 'off');
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AMBIENT_EVENT, { detail: on }));
}

/** Height of the surface at (x, z) and time t (seconds). Bounded to about ±0.55. */
export function waveHeight(x: number, z: number, t: number): number {
  return (
    0.34 * Math.sin(x * 0.85 + t * 0.55) * Math.cos(z * 0.5 - t * 0.35) +
    0.15 * Math.sin((x + z) * 1.45 + t * 0.9) +
    0.06 * Math.sin(x * 2.6 - z * 1.3 + t * 1.3)
  );
}

export interface ProjectedPoint {
  x: number;
  y: number;
  /** 0 (far) .. 1 (near) */
  near: number;
  /** wave height, for crest highlights */
  h: number;
}

/**
 * Projects the grid for time t into screen space. Returned row-major (rows of `cols` points),
 * far row first so near rows paint on top.
 */
export function projectField(size: FieldSize, opts: FieldOptions, t: number, out?: ProjectedPoint[]): ProjectedPoint[] {
  const { width: W, height: H } = size;
  const { cols, rows } = opts;
  const pts = out ?? [];
  const f = Math.min(W, H * 1.6) * 0.62;
  const horizon = H * 0.5;
  const camH = 1.25;
  const sway = Math.sin(t * 0.045) * 0.22;
  const cosA = Math.cos(sway);
  const sinA = Math.sin(sway);
  const zMin = 1.3;
  const zSpan = 8.5;
  const pivot = zMin + zSpan * 0.5;
  let i = 0;
  for (let v = rows - 1; v >= 0; v--) {
    const z0 = zMin + (v / (rows - 1)) * zSpan;
    for (let u = 0; u < cols; u++) {
      const x0 = (u / (cols - 1) - 0.5) * 9;
      // rotate around the field's centre so it slowly turns
      const dz = z0 - pivot;
      const x = x0 * cosA - dz * sinA;
      const z = pivot + x0 * sinA + dz * cosA;
      const h = waveHeight(x0, z0, t);
      const zc = Math.max(0.6, z);
      const p = pts[i] ?? (pts[i] = { x: 0, y: 0, near: 0, h: 0 });
      p.x = W / 2 + (x * f) / zc;
      p.y = horizon + ((camH - h) * f) / zc;
      p.near = 1 - (z0 - zMin) / zSpan;
      p.h = h;
      i++;
    }
  }
  pts.length = i;
  return pts;
}

/** Draws one frame. */
export function drawField(ctx: CanvasRenderingContext2D, size: FieldSize, opts: FieldOptions, t: number, scratch: ProjectedPoint[]): void {
  const { width: W, height: H } = size;
  const { cols, rows, rgb } = opts;
  ctx.clearRect(0, 0, W, H);
  const pts = projectField(size, opts, t, scratch);
  // ribbons: each row joined, far rows faint
  ctx.lineWidth = 1;
  for (let r = 0; r < rows; r++) {
    const base = r * cols;
    const near = pts[base].near;
    const a = 0.025 + 0.16 * near * near;
    ctx.strokeStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
    ctx.beginPath();
    for (let c = 0; c < cols; c++) {
      const p = pts[base + c];
      if (c === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }
  // points: crests catch more light
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    if (p.y < 0 || p.y > H || p.x < -4 || p.x > W + 4) continue;
    const crest = Math.max(0, p.h + 0.2) / 0.75;
    const a = Math.min(0.85, (0.05 + 0.5 * p.near) * (0.45 + 0.75 * crest));
    const s = 0.8 + 1.9 * p.near;
    ctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
    ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
  }
  // a soft horizon haze so the field fades into black instead of ending on a line
  const g = ctx.createLinearGradient(0, H * 0.38, 0, H * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H * 0.62);
  ctx.globalCompositeOperation = 'source-over';
}
