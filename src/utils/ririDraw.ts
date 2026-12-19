/**
 * "riri v1" drawing helpers shared by the player, jewel case and ornament artwork (ririPlayer.ts,
 * ririJewel.ts, ririOrnaments.ts). Everything here runs ONCE when a cached bitmap is built, never
 * per frame: the per-pixel passes (edge enhance, grain, cheap blur) only touch the cached art.
 */
export type AnyCanvas = HTMLCanvasElement;
export type Ctx = CanvasRenderingContext2D;

export function makeCanvas(w: number, h: number): AnyCanvas | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Grey with alpha. */
export const g = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;

/** Deterministic PRNG (same art every build, preview == export). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function circle(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
}

export function ringStroke(ctx: Ctx, x: number, y: number, r: number, color: string, lw: number) {
  circle(ctx, x, y, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
}

export function roundRectPath(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | [number, number, number, number],
  newPath = true
) {
  const [tl, tr, br, bl] = (Array.isArray(r) ? r : [r, r, r, r]).map((v) => Math.max(0, Math.min(v, w / 2, h / 2)));
  if (newPath) ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** A moulded edge: bright line with a faint second line inside it (the reference's double edges). */
export function doubleEdgeRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, bright = 235, inset = 3) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = g(bright, 0.95);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  roundRectPath(ctx, x + inset, y + inset, w - 2 * inset, h - 2 * inset, Math.max(0, r - inset));
  ctx.strokeStyle = g(bright, 0.38);
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

type Pt = [number, number];

function bez(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
  const v = 1 - u;
  return [
    v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0],
    v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1],
  ];
}

/**
 * A calligraphic (tapered) stroke along a chain of cubic Béziers, filled as one smooth outline:
 * width goes w0 -> wMid -> w1 along the whole chain. Used for flourishes and antlers.
 */
export function taperStroke(ctx: Ctx, segs: Array<[Pt, Pt, Pt, Pt]>, w0: number, wMid: number, w1: number, steps = 28) {
  const pts: Pt[] = [];
  segs.forEach((s, i) => {
    for (let k = i === 0 ? 0 : 1; k <= steps; k++) pts.push(bez(s[0], s[1], s[2], s[3], k / steps));
  });
  const n = pts.length;
  if (n < 2) return;
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    const u = i / (n - 1);
    const w = (u < 0.5 ? w0 + (wMid - w0) * Math.sin((u / 0.5) * (Math.PI / 2)) : wMid + (w1 - wMid) * (1 - Math.cos(((u - 0.5) / 0.5) * (Math.PI / 2)))) / 2;
    left.push([pts[i][0] - ty * w, pts[i][1] + tx * w]);
    right.push([pts[i][0] + ty * w, pts[i][1] - tx * w]);
  }
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
  // round end cap
  const e = pts[n - 1];
  const we = Math.hypot(left[n - 1][0] - e[0], left[n - 1][1] - e[1]);
  ctx.arc(e[0], e[1], we, Math.atan2(left[n - 1][1] - e[1], left[n - 1][0] - e[0]), Math.atan2(right[n - 1][1] - e[1], right[n - 1][0] - e[0]), true);
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  const s0 = pts[0];
  const ws = Math.hypot(left[0][0] - s0[0], left[0][1] - s0[1]);
  ctx.arc(s0[0], s0[1], ws, Math.atan2(right[0][1] - s0[1], right[0][0] - s0[0]), Math.atan2(left[0][1] - s0[1], left[0][0] - s0[0]), true);
  ctx.closePath();
  ctx.fill();
}

/**
 * A spiral curl (the end of a scroll), drawn as a tapered stroke winding inward.
 * (x, y) is the start, `r` the outer radius, `turns` how far it winds, `dir` 1 = clockwise.
 */
export function curl(ctx: Ctx, x: number, y: number, r: number, startAng: number, turns: number, dir: 1 | -1, w0: number, w1: number) {
  const steps = Math.max(24, Math.round(turns * 40));
  // centre such that the spiral starts at (x, y)
  const cx = x - Math.cos(startAng) * r;
  const cy = y - Math.sin(startAng) * r;
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const a = startAng + dir * u * turns * Math.PI * 2;
    const rr = r * (1 - 0.78 * u);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  const segs: Array<[Pt, Pt, Pt, Pt]> = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    segs.push([a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3], b]);
  }
  taperStroke(ctx, segs, w0, (w0 + w1) / 2, w1, 2);
  // a small ball at the heart of the curl
  const end = pts[pts.length - 1];
  circle(ctx, end[0], end[1], Math.max(w1 * 0.9, r * 0.12));
  ctx.fill();
}

export interface PostFx {
  /** Unsharp mask amount (local contrast). */
  unsharp?: number;
  /** Blur radius of the unsharp mask, as a fraction of the shorter side (default 0.004). */
  radiusFrac?: number;
  /** Bright rim added on edges (Sobel magnitude), 0..2. */
  edge?: number;
  /** Film grain amplitude in luma levels (0..40). */
  grain?: number;
  /** Gentle S-curve mix 0..1. */
  curve?: number;
  seed?: number;
}

/**
 * The reference's edge-enhanced look, baked once into a cached bitmap: luma unsharp mask (bright
 * outlines with dark halos), a Sobel edge rim that makes every moulded edge glow, an S-curve that
 * crushes the mid shadows, and a fixed film grain. Colour is kept (the luma change is applied as a
 * gain, plus a neutral lift where the pixel is near black). Alpha is untouched.
 */
export function postProcess(c: AnyCanvas, fx: PostFx) {
  const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!ctx) return;
  const w = c.width;
  const h = c.height;
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const d = img.data;
  const N = w * h;
  const L = new Float32Array(N);
  for (let i = 0, p = 0; p < N; i += 4, p++) {
    L[p] = d[i + 3] === 0 ? 0 : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  const unsharp = fx.unsharp ?? 0;
  const edgeK = fx.edge ?? 0;
  const grain = fx.grain ?? 0;
  const curve = fx.curve ?? 0;
  let B: Float32Array | null = null;
  if (unsharp > 0) {
    const r = Math.max(1, Math.round(Math.min(w, h) * (fx.radiusFrac ?? 0.004)));
    const tmp = new Float32Array(N);
    B = new Float32Array(N);
    const box = (src: Float32Array, dst: Float32Array, horiz: boolean) => {
      const n = horiz ? w : h;
      const m = horiz ? h : w;
      const inv = 1 / (2 * r + 1);
      for (let j = 0; j < m; j++) {
        const idx = (k: number) => (horiz ? j * w + k : k * w + j);
        let acc = 0;
        for (let k = -r; k <= r; k++) acc += src[idx(Math.min(n - 1, Math.max(0, k)))];
        for (let k = 0; k < n; k++) {
          dst[idx(k)] = acc * inv;
          acc += src[idx(Math.min(n - 1, k + r + 1))] - src[idx(Math.max(0, k - r))];
        }
      }
    };
    box(L, tmp, true);
    box(tmp, B, false);
    box(B, tmp, true);
    box(tmp, B, false);
  }
  const rnd = rng(fx.seed ?? 7);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      if (d[i + 3] === 0) continue;
      let v = L[p];
      if (B) v += unsharp * (L[p] - B[p]);
      if (edgeK > 0 && x > 0 && y > 0 && x < w - 1 && y < h - 1) {
        const a = L[p - w - 1];
        const b = L[p - w];
        const c2 = L[p - w + 1];
        const dd = L[p - 1];
        const f = L[p + 1];
        const gg = L[p + w - 1];
        const hh = L[p + w];
        const ii = L[p + w + 1];
        const gx = c2 + 2 * f + ii - a - 2 * dd - gg;
        const gy = gg + 2 * hh + ii - a - 2 * b - c2;
        v += edgeK * Math.min(255, Math.hypot(gx, gy) * 0.25);
      }
      if (curve > 0) {
        const n = Math.max(0, Math.min(1, v / 255));
        const s = n < 0.5 ? 2 * n * n : 1 - 2 * (1 - n) * (1 - n);
        v = 255 * (n * (1 - curve) + s * curve);
      }
      if (grain > 0) v += (rnd() + rnd() - 1) * grain;
      v = Math.max(0, Math.min(255, v));
      const base = L[p];
      if (base > 8) {
        const k = v / base;
        d[i] = Math.min(255, d[i] * k);
        d[i + 1] = Math.min(255, d[i + 1] * k);
        d[i + 2] = Math.min(255, d[i + 2] * k);
      } else {
        const add = v - base;
        d[i] = Math.max(0, Math.min(255, d[i] + add));
        d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + add));
        d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + add));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * A cheap, filter-free soft blur: the canvas stepped down by halves to 1/`factor` size. Drawing the
 * small result scaled back up gives a smooth bloom. Works on every browser (no ctx.filter).
 */
export function smallBlur(src: AnyCanvas, factor = 8): AnyCanvas | null {
  let cur: AnyCanvas = src;
  let f = 1;
  while (f < factor) {
    const next = makeCanvas(Math.max(1, cur.width / 2), Math.max(1, cur.height / 2));
    const nctx = next?.getContext('2d') as Ctx | null;
    if (!next || !nctx) return null;
    nctx.imageSmoothingEnabled = true;
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(cur, 0, 0, next.width, next.height);
    if (cur !== src) {
      cur.width = 1;
      cur.height = 1;
    }
    cur = next;
    f *= 2;
  }
  return cur === src ? null : cur;
}

/** Draws `src` blurred (downscale/upscale) under the sharp copy: a soft glow without ctx.filter. */
export function drawWithGlow(dst: Ctx, src: AnyCanvas, glowAlpha: number, factor = 4) {
  const small = smallBlur(src, factor);
  if (small) {
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = glowAlpha;
    dst.imageSmoothingQuality = 'high';
    dst.drawImage(small, 0, 0, src.width, src.height);
    dst.globalAlpha = glowAlpha * 0.6;
    dst.drawImage(small, -src.width * 0.004, -src.height * 0.004, src.width * 1.008, src.height * 1.008);
    dst.restore();
    small.width = 1;
    small.height = 1;
  }
  dst.save();
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalAlpha = 1;
  dst.drawImage(src, 0, 0);
  dst.restore();
}

/** Micro scratches and dust on a clear lid, clipped by the caller. Deterministic. */
export function scratchesAndDust(ctx: Ctx, box: { x: number; y: number; w: number; h: number }, seed: number, density = 1, swirl?: { cx: number; cy: number }) {
  const rnd = rng(seed);
  ctx.save();
  ctx.lineCap = 'round';
  // fine straight-ish scratches
  for (let i = 0; i < Math.round(46 * density); i++) {
    const x = box.x + rnd() * box.w;
    const y = box.y + rnd() * box.h;
    const len = 8 + rnd() * rnd() * 90;
    const a = rnd() * Math.PI;
    const bend = (rnd() - 0.5) * len * 0.25;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a) * len * 0.5 - Math.sin(a) * bend, y + Math.sin(a) * len * 0.5 + Math.cos(a) * bend, x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.strokeStyle = g(255, 0.07 + rnd() * 0.16);
    ctx.lineWidth = 0.35 + rnd() * 0.6;
    ctx.stroke();
  }
  // circular wipe marks around the disc (how a lid gets cleaned)
  if (swirl) {
    for (let i = 0; i < Math.round(26 * density); i++) {
      const r = 120 + rnd() * 190;
      const a0 = rnd() * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(swirl.cx, swirl.cy, r, a0, a0 + 0.08 + rnd() * 0.35);
      ctx.strokeStyle = g(255, 0.05 + rnd() * 0.09);
      ctx.lineWidth = 0.4 + rnd() * 0.5;
      ctx.stroke();
    }
  }
  // dust: sharp specks and a few soft out-of-focus ones
  for (let i = 0; i < Math.round(80 * density); i++) {
    const x = box.x + rnd() * box.w;
    const y = box.y + rnd() * box.h;
    if (rnd() < 0.82) {
      circle(ctx, x, y, 0.4 + rnd() * rnd() * 1.6);
      ctx.fillStyle = g(255, 0.22 + rnd() * 0.45);
      ctx.fill();
    } else {
      const r = 2 + rnd() * 4;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, g(255, 0.16));
      gr.addColorStop(1, g(255, 0));
      ctx.fillStyle = gr;
      circle(ctx, x, y, r);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Screw head with a slot (or cross), seated in a moulded boss. */
export function screw(ctx: Ctx, x: number, y: number, r: number, slotAng: number, cross = false, bright = 235) {
  // boss
  circle(ctx, x, y, r * 1.55);
  ctx.fillStyle = g(62, 0.6);
  ctx.fill();
  ringStroke(ctx, x, y, r * 1.55, g(bright, 0.6), 1.2);
  ringStroke(ctx, x, y, r * 1.3, g(20, 0.7), 1);
  // head: domed silver
  circle(ctx, x, y, r);
  const hg = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  hg.addColorStop(0, g(250));
  hg.addColorStop(0.55, g(175));
  hg.addColorStop(1, g(85));
  ctx.fillStyle = hg;
  ctx.fill();
  ringStroke(ctx, x, y, r, g(255, 0.9), 1.1);
  // slot(s)
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(slotAng);
  ctx.fillStyle = g(15);
  ctx.fillRect(-r * 0.82, -r * 0.13, r * 1.64, r * 0.26);
  if (cross) ctx.fillRect(-r * 0.13, -r * 0.82, r * 0.26, r * 1.64);
  ctx.fillStyle = g(255, 0.55);
  ctx.fillRect(-r * 0.8, r * 0.13, r * 1.6, Math.max(0.5, r * 0.07));
  ctx.restore();
}

/** Empty moulded screw hole: dark well, bright rim, faint second rim. */
export function screwHole(ctx: Ctx, x: number, y: number, r: number, bright = 235) {
  circle(ctx, x, y, r * 1.45);
  ctx.fillStyle = g(70, 0.55);
  ctx.fill();
  ringStroke(ctx, x, y, r * 1.45, g(bright, 0.55), 1.2);
  circle(ctx, x, y, r);
  const wg = ctx.createRadialGradient(x + r * 0.2, y + r * 0.25, 0, x, y, r);
  wg.addColorStop(0, g(2));
  wg.addColorStop(0.75, g(10));
  wg.addColorStop(1, g(45));
  ctx.fillStyle = wg;
  ctx.fill();
  ringStroke(ctx, x, y, r, g(bright), 2);
  ringStroke(ctx, x, y, r * 0.72, g(bright, 0.18), 0.8);
  // a sliver of light on the far wall of the hole
  ctx.beginPath();
  ctx.arc(x, y, r * 0.82, Math.PI * 0.15, Math.PI * 0.75);
  ctx.strokeStyle = g(bright, 0.45);
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Spur gear (top view) with teeth, a hub and lightening holes. */
export function gear(ctx: Ctx, x: number, y: number, r: number, teeth: number, rot = 0, bright = 220) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  const ro = r;
  const ri = r * 0.84;
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / teeth;
    const p = (a: number, rr: number) => [Math.cos(a) * rr, Math.sin(a) * rr] as const;
    const s = (a1 - a0) / 8;
    const pts = [p(a0, ri), p(a0 + 2 * s, ri), p(a0 + 3 * s, ro), p(a0 + 5 * s, ro), p(a0 + 6 * s, ri), p(a1, ri)];
    pts.forEach(([px, py], k) => (i === 0 && k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  }
  ctx.closePath();
  ctx.fillStyle = g(70, 0.75);
  ctx.fill();
  ctx.strokeStyle = g(bright, 0.9);
  ctx.lineWidth = 1;
  ctx.stroke();
  ringStroke(ctx, 0, 0, r * 0.62, g(bright, 0.55), 0.9);
  circle(ctx, 0, 0, r * 0.26);
  ctx.fillStyle = g(150);
  ctx.fill();
  ringStroke(ctx, 0, 0, r * 0.26, g(250), 1);
  circle(ctx, 0, 0, r * 0.09);
  ctx.fillStyle = g(10);
  ctx.fill();
  if (r > 14) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      circle(ctx, Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45, r * 0.1);
      ctx.fillStyle = g(15, 0.8);
      ctx.fill();
      ctx.strokeStyle = g(bright, 0.5);
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Coil spring between two points (top view), with hooked ends. */
export function spring(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, coils: number, width: number, bright = 230) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = (shift: number) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    const steps = coils * 12;
    for (let i = 0; i <= steps; i++) {
      const u = 0.08 + (0.84 * i) / steps;
      const s = Math.sin((i / steps) * coils * Math.PI * 2) * width * 0.5;
      ctx.lineTo(x0 + dx * u + nx * s + shift, y0 + dy * u + ny * s + shift);
    }
    ctx.lineTo(x1, y1);
  };
  path(0.6);
  ctx.strokeStyle = g(20, 0.8);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  path(0);
  ctx.strokeStyle = g(bright);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
}

/**
 * Bakes a highlight bloom into a cached bitmap: only pixels brighter than `threshold` (luma) are
 * blurred (by stepping down, no ctx.filter) and added back with 'lighter'. This is the soft glow on
 * the reference's bright moulded edges; it costs nothing per frame.
 */
export function bakeBloom(c: AnyCanvas, threshold: number, alpha: number, factor = 8) {
  const half = makeCanvas(c.width / 2, c.height / 2);
  const hctx = half?.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!half || !hctx) return;
  hctx.drawImage(c, 0, 0, half.width, half.height);
  try {
    const img = hctx.getImageData(0, 0, half.width, half.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const k = Math.max(0, (y - threshold) / Math.max(1, 255 - threshold));
      d[i] *= k;
      d[i + 1] *= k;
      d[i + 2] *= k;
      d[i + 3] = Math.round(d[i + 3] * Math.min(1, k * 1.5));
    }
    hctx.putImageData(img, 0, 0);
  } catch {
    return;
  }
  const small = smallBlur(half, Math.max(2, factor / 2));
  half.width = 1;
  half.height = 1;
  if (!small) return;
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, c.width, c.height);
  ctx.restore();
  small.width = 1;
  small.height = 1;
}
