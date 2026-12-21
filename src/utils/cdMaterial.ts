/**
 * Real-material detail for the code-drawn CD cases and discs (primo v1, thunderclouds v1): the
 * things that make a jewel case read as an object someone has handled rather than flat plastic.
 *
 *  - case: bevelled edges with a light-from-top-left specular line and fresnel-like edge lighting,
 *    the clear lid's inner reflections (a broad soft band and a doubled, refracted edge), micro
 *    scratches and scuffs, two fingerprint smudges, dust and a hair, a fine moulding grain,
 *    injection-moulding parting seams, sprue and ejector-pin marks, the hinge knuckles on the spine;
 *  - chrome: an embossed 3D bevel (environment bands + rim light + contact shadow) and ornate,
 *    mirrored crest ornaments (own drawing, no copied artwork);
 *  - disc: data-ring tracks, a holographic / iridescent rainbow sheen baked into the disc so it
 *    turns with the spin, the clear inner ring with moulded text and matrix code, a mirror band,
 *    a polycarbonate edge, and a halftone print texture on the label;
 *  - a fixed specular "bow-tie" over the disc (light does not spin with the disc).
 *
 * Everything here draws ONCE into the style's cached bitmaps (or a cached overlay), never per
 * frame, so the style library and the preview keep their frame rate. All randomness is seeded:
 * the same case always gets the same scratches, so preview, export and thumbnails agree.
 */
import { newCanvas, type ScratchCanvas } from './scratchCanvas';

type Ctx = CanvasRenderingContext2D;

/** Small fast seeded PRNG (mulberry32). */
export function cdRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Grain tile (shared, made once) --------------------------------------------------------------

let grainTile: ScratchCanvas | null | undefined;
/** 96 px tile of soft mid-grey noise (alpha only), for a fine moulded / printed grain. */
export function cdGrainTile(): ScratchCanvas | null {
  if (grainTile !== undefined) return grainTile;
  const N = 96;
  const c = newCanvas(N, N);
  const ctx = c?.getContext('2d') as Ctx | null;
  grainTile = null;
  if (!c || !ctx) return null;
  try {
    const img = ctx.createImageData(N, N);
    const rnd = cdRng(0x5eed);
    for (let i = 0; i < N * N; i++) {
      const v = rnd();
      const on = v > 0.5;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = on ? 255 : 0;
      img.data[i * 4 + 3] = Math.round(Math.abs(v - 0.5) * 2 * 90);
    }
    ctx.putImageData(img, 0, 0);
    grainTile = c;
  } catch {
    grainTile = null;
  }
  return grainTile;
}

function fillGrain(ctx: Ctx, x: number, y: number, w: number, h: number, alpha: number, scale = 1) {
  const tile = cdGrainTile();
  if (!tile) return;
  const pat = ctx.createPattern(tile as CanvasImageSource, 'repeat');
  if (!pat) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w / scale, h / scale);
  ctx.restore();
}

// ---- Case wear -----------------------------------------------------------------------------------

export interface CaseWearOptions {
  /** Case size, design px (drawn at 0,0 in the current transform). */
  w: number;
  h: number;
  /** Corner radius (round rect) or corner cut (octagon). */
  r: number;
  shape?: 'round' | 'cut';
  seed: number;
  /** Light plastic (frost / gold / outline) shows smudges darker; dark plastic shows them light. */
  light?: boolean;
  /** 0..1.5 overall wear. */
  amount?: number;
  /** Disc centre / radius (case local), for the circular scuffs from taking the disc out. */
  disc?: { x: number; y: number; r: number };
  /** Draw the hinge knuckles on the left spine. */
  hinge?: boolean;
  /** Draw the clear lid (reflection band, refracted edge). */
  lid?: boolean;
}

export function caseShapePath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, shape: 'round' | 'cut' = 'round') {
  ctx.beginPath();
  if (shape === 'cut') {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.lineTo(x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.lineTo(x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.lineTo(x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.closePath();
    return;
  }
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** Bevelled edge: a light top-left / dark bottom-right rim, an inner specular line and fresnel glow. */
export function drawCaseBevel(ctx: Ctx, o: CaseWearOptions) {
  const { w, h, r } = o;
  const shape = o.shape ?? 'round';
  const k = o.amount ?? 1;
  ctx.save();
  // outer bevel: lit from the top left
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `rgba(255,255,255,${0.55 * k})`);
  g.addColorStop(0.35, `rgba(255,255,255,${0.12 * k})`);
  g.addColorStop(0.65, `rgba(0,0,0,${0.15 * k})`);
  g.addColorStop(1, `rgba(0,0,0,${0.45 * k})`);
  ctx.strokeStyle = g;
  ctx.lineWidth = 4;
  caseShapePath(ctx, 2, 2, w - 4, h - 4, Math.max(1, r - 2), shape);
  ctx.stroke();
  // the bright specular line just inside the bevel (top and left edges catch the key light)
  const s = ctx.createLinearGradient(0, 0, w * 0.7, h * 0.7);
  s.addColorStop(0, `rgba(255,255,255,${0.85 * k})`);
  s.addColorStop(0.3, `rgba(255,255,255,${0.25 * k})`);
  s.addColorStop(0.55, 'rgba(255,255,255,0)');
  ctx.strokeStyle = s;
  ctx.lineWidth = 1.2;
  caseShapePath(ctx, 5, 5, w - 10, h - 10, Math.max(1, r - 4), shape);
  ctx.stroke();
  // fresnel: the plastic brightens towards grazing angles at the rim (a soft band hugging the edge)
  ctx.save();
  caseShapePath(ctx, 0, 0, w, h, r, shape);
  ctx.clip();
  ctx.strokeStyle = `rgba(255,255,255,${0.07 * k})`;
  for (const [lw, a] of [
    [26, 0.5],
    [14, 0.8],
    [6, 1],
  ] as Array<[number, number]>) {
    ctx.globalAlpha = a;
    ctx.lineWidth = lw;
    caseShapePath(ctx, 0, 0, w, h, r, shape);
    ctx.stroke();
  }
  ctx.restore();
  // contact shadow under the bottom-right edge
  ctx.strokeStyle = `rgba(0,0,0,${0.35 * k})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w - r, h + 1);
  ctx.lineTo(r, h + 1);
  ctx.moveTo(w + 1, r);
  ctx.lineTo(w + 1, h - r);
  ctx.stroke();
  ctx.restore();
}

/** Clear lid: a broad soft reflection band, a second faint one, and the refracted doubled edge. */
export function drawClearLid(ctx: Ctx, o: CaseWearOptions) {
  const { w, h, r } = o;
  const shape = o.shape ?? 'round';
  const k = o.amount ?? 1;
  ctx.save();
  caseShapePath(ctx, 0, 0, w, h, r, shape);
  ctx.clip();
  const band = (x0: number, wBand: number, a: number) => {
    const g = ctx.createLinearGradient(x0, 0, x0 + wBand, wBand * 0.35);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.85})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    // a skewed band from the top edge to the bottom edge
    ctx.moveTo(x0, -10);
    ctx.lineTo(x0 + wBand, -10);
    ctx.lineTo(x0 + wBand - h * 0.42, h + 10);
    ctx.lineTo(x0 - h * 0.42, h + 10);
    ctx.closePath();
    ctx.fill();
  };
  band(w * 0.52, w * 0.32, 0.075 * k);
  band(w * 0.9, w * 0.08, 0.06 * k);
  band(w * 0.18, w * 0.05, 0.035 * k);
  // the top edge seen through the lid's thickness: a faint refracted copy of the rim, offset inward
  ctx.strokeStyle = `rgba(255,255,255,${0.1 * k})`;
  ctx.lineWidth = 1;
  caseShapePath(ctx, 9, 8, w - 17, h - 15, Math.max(1, r - 6), shape);
  ctx.stroke();
  ctx.strokeStyle = `rgba(0,0,0,${0.18 * k})`;
  caseShapePath(ctx, 10.5, 9.5, w - 20, h - 18, Math.max(1, r - 7), shape);
  ctx.stroke();
  // soft corner glints where the lid's edge refracts the key light
  for (const [x, y, rr, a] of [
    [14, 12, 40, 0.16],
    [w - 18, h - 16, 30, 0.07],
  ] as Array<[number, number, number, number]>) {
    const cg = ctx.createRadialGradient(x, y, 0, x, y, rr);
    cg.addColorStop(0, `rgba(255,255,255,${a * k})`);
    cg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  ctx.restore();
}

/** Scratches, scuffs, fingerprints, dust, a hair, grain, moulding seams, sprue / ejector marks, hinge. */
export function drawCaseWear(ctx: Ctx, o: CaseWearOptions) {
  const { w, h, r } = o;
  const shape = o.shape ?? 'round';
  const k = o.amount ?? 1;
  const rnd = cdRng(o.seed);
  const ink = o.light ? '20,20,24' : '255,255,255';
  ctx.save();
  caseShapePath(ctx, 0, 0, w, h, r, shape);
  ctx.clip();

  // fine moulding grain over the whole case
  fillGrain(ctx, 0, 0, w, h, 0.05 * k, 0.6);

  // micro scratches: short, mostly straight hairlines with a dominant wipe direction
  ctx.lineCap = 'round';
  const dir = -0.5 + rnd() * 0.3;
  for (let i = 0; i < 170; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 6 + rnd() * rnd() * 70;
    const a = (rnd() < 0.7 ? dir : rnd() * Math.PI) + (rnd() - 0.5) * 0.5;
    const bend = (rnd() - 0.5) * len * 0.25;
    ctx.strokeStyle = `rgba(${ink},${(0.04 + rnd() * 0.12) * k})`;
    ctx.lineWidth = 0.35 + rnd() * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    ctx.quadraticCurveTo((x + ex) / 2 - Math.sin(a) * bend, (y + ey) / 2 + Math.cos(a) * bend, ex, ey);
    ctx.stroke();
  }
  // circular scuffs around the disc (the disc taken in and out of the tray)
  if (o.disc) {
    for (let i = 0; i < 26; i++) {
      const rr = o.disc.r * (0.35 + rnd() * 0.75);
      const a0 = rnd() * Math.PI * 2;
      ctx.strokeStyle = `rgba(${ink},${(0.03 + rnd() * 0.06) * k})`;
      ctx.lineWidth = 0.4 + rnd() * 0.6;
      ctx.beginPath();
      ctx.arc(o.disc.x, o.disc.y, rr, a0, a0 + 0.15 + rnd() * 0.7);
      ctx.stroke();
    }
  }
  // scuff patches: dense clusters of tiny marks near the corners
  for (let p = 0; p < 3; p++) {
    const cx = (p === 0 ? 0.12 : p === 1 ? 0.86 : 0.3 + rnd() * 0.4) * w;
    const cy = (p === 0 ? 0.88 : p === 1 ? 0.14 : 0.08) * h;
    for (let i = 0; i < 28; i++) {
      const x = cx + (rnd() - 0.5) * 50;
      const y = cy + (rnd() - 0.5) * 30;
      const a = rnd() * Math.PI;
      const len = 2 + rnd() * 7;
      ctx.strokeStyle = `rgba(${ink},${(0.06 + rnd() * 0.12) * k})`;
      ctx.lineWidth = 0.5 + rnd() * 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  // fingerprints: an oily haze with whorl ridges
  for (let f = 0; f < 2; f++) {
    const fx = (f === 0 ? 0.78 + rnd() * 0.1 : 0.1 + rnd() * 0.15) * w;
    const fy = (f === 0 ? 0.68 + rnd() * 0.15 : 0.2 + rnd() * 0.2) * h;
    const fr = 22 + rnd() * 10;
    const rot = rnd() * Math.PI;
    const haze = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr * 1.4);
    haze.addColorStop(0, `rgba(${ink},${0.05 * k})`);
    haze.addColorStop(1, `rgba(${ink},0)`);
    ctx.fillStyle = haze;
    ctx.fillRect(fx - fr * 1.5, fy - fr * 1.5, fr * 3, fr * 3);
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(rot);
    ctx.lineWidth = 0.9;
    for (let i = 1; i <= 11; i++) {
      const rx = (i / 11) * fr;
      ctx.strokeStyle = `rgba(${ink},${(0.045 - i * 0.002) * k})`;
      ctx.beginPath();
      // ridges break up into arcs, as real prints do
      const a0 = rnd() * 0.8;
      ctx.ellipse(0, i * 0.4, rx, rx * 1.35, 0, a0, a0 + Math.PI * (1.2 + rnd() * 0.7));
      ctx.stroke();
    }
    ctx.restore();
  }
  // dust specks and a hair
  for (let i = 0; i < 70; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rr = 0.3 + rnd() * rnd() * 1.6;
    ctx.fillStyle = `rgba(${rnd() < 0.8 ? '235,235,235' : '40,40,40'},${(0.25 + rnd() * 0.45) * k})`;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  {
    const x = w * (0.55 + rnd() * 0.3);
    const y = h * (0.1 + rnd() * 0.2);
    ctx.strokeStyle = `rgba(225,225,225,${0.22 * k})`;
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 12, y + 6, x + 4, y + 18, x + 20, y + 26);
    ctx.stroke();
  }
  ctx.restore();

  // parting seams (top and bottom), sprue and ejector-pin marks
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${0.16 * k})`;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(r + 4, 3.2);
  ctx.lineTo(w - r - 4, 3.2);
  ctx.moveTo(r + 4, h - 3.2);
  ctx.lineTo(w - r - 4, h - 3.2);
  ctx.stroke();
  ctx.strokeStyle = `rgba(0,0,0,${0.22 * k})`;
  ctx.beginPath();
  ctx.moveTo(r + 4, 4.2);
  ctx.lineTo(w - r - 4, 4.2);
  ctx.stroke();
  // sprue gate: a small cut-off nub on the bottom edge
  const sx = w * 0.5 + 18;
  ctx.fillStyle = `rgba(0,0,0,${0.25 * k})`;
  ctx.fillRect(sx - 6, h - 4, 12, 3);
  ctx.strokeStyle = `rgba(255,255,255,${0.3 * k})`;
  ctx.lineWidth = 0.6;
  ctx.strokeRect(sx - 6, h - 4, 12, 3);
  // ejector-pin marks: faint shallow circles
  for (const [x, y] of [
    [w * 0.25, h * 0.06],
    [w * 0.75, h * 0.06],
    [w * 0.25, h * 0.94],
    [w * 0.75, h * 0.94],
  ] as Array<[number, number]>) {
    ctx.strokeStyle = `rgba(255,255,255,${0.09 * k})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(0,0,0,${0.16 * k})`;
    ctx.beginPath();
    ctx.arc(x + 0.6, y + 0.6, 5, 0.2 * Math.PI, 1.2 * Math.PI);
    ctx.stroke();
  }
  // hinge knuckles on the left spine
  if (o.hinge) {
    for (const [y0, hh] of [
      [h * 0.08, h * 0.12],
      [h * 0.8, h * 0.12],
    ] as Array<[number, number]>) {
      const g = ctx.createLinearGradient(-4, 0, 6, 0);
      g.addColorStop(0, `rgba(0,0,0,${0.5 * k})`);
      g.addColorStop(0.5, `rgba(255,255,255,${0.35 * k})`);
      g.addColorStop(1, `rgba(0,0,0,${0.25 * k})`);
      ctx.fillStyle = g;
      caseShapePath(ctx, -3, y0, 8, hh, 3);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---- Chrome bevel + ornate crest --------------------------------------------------------------------

/** Environment-mapped chrome fill (sky / horizon / ground bands), for a path already set. */
export function chromeGradient(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, tint: [number, number, number] = [235, 235, 240]): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  const [r, gg, b] = tint;
  const c = (k: number) => `rgb(${Math.round(Math.min(255, r * k))},${Math.round(Math.min(255, gg * k))},${Math.round(Math.min(255, b * k))})`;
  const stops: Array<[number, number]> = [
    [0, 1.05],
    [0.18, 0.62],
    [0.32, 1.08],
    [0.42, 0.2],
    [0.5, 0.08],
    [0.58, 0.5],
    [0.7, 0.95],
    [0.82, 0.35],
    [1, 0.85],
  ];
  for (const [p, k] of stops) g.addColorStop(p, c(k));
  return g;
}

/**
 * Embossed chrome stroke along the current path: a dark contact shadow, the chrome body with
 * environment bands, a rim light on its upper-left side and a thin dark inner groove.
 */
export function chromeEmboss(ctx: Ctx, width: number, box: { w: number; h: number }, tint?: [number, number, number]) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.translate(1.8, 2.4);
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.lineWidth = width + 3;
  ctx.stroke();
  ctx.translate(-1.8, -2.4);
  ctx.strokeStyle = chromeGradient(ctx, 0, 0, box.w * 0.35, box.h, tint);
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.translate(-width * 0.18, -width * 0.18);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = Math.max(0.8, width * 0.16);
  ctx.stroke();
  ctx.translate(width * 0.36, width * 0.36);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = Math.max(0.6, width * 0.1);
  ctx.stroke();
  ctx.restore();
}

/**
 * Ornate crest (own drawing): mirrored thorny scroll blades along an edge, filled with chrome and
 * embossed, with a centre spike. `y` = the edge, `dir` = -1 grows upward, +1 downward.
 */
export function drawOrnateCrest(ctx: Ctx, cx: number, y: number, span: number, height: number, dir: 1 | -1, tint?: [number, number, number]) {
  const blade = (side: 1 | -1, off: number, len: number, hgt: number, curl: number) => {
    const x0 = cx + side * off;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.bezierCurveTo(x0 + side * len * 0.2, y + dir * hgt * 0.9, x0 + side * len * 0.75, y + dir * hgt * 1.05, x0 + side * len, y + dir * hgt * curl);
    ctx.bezierCurveTo(x0 + side * len * 0.72, y + dir * hgt * 0.5, x0 + side * len * 0.4, y + dir * hgt * 0.25, x0 + side * len * 0.3, y);
    ctx.closePath();
  };
  const parts: Array<[number, number, number, number]> = [
    [span * 0.04, span * 0.34, height * 0.95, 0.55],
    [span * 0.3, span * 0.24, height * 0.7, 0.95],
    [span * 0.5, span * 0.18, height * 0.45, 0.4],
  ];
  for (const side of [-1, 1] as const) {
    for (const [off, len, hgt, curl] of parts) {
      blade(side, off, len, hgt, curl);
      ctx.save();
      ctx.fillStyle = chromeGradient(ctx, cx - span / 2, y + dir * height, cx + span / 2, y, tint);
      ctx.fill();
      ctx.restore();
      chromeEmboss(ctx, 1.6, { w: span, h: height }, tint);
    }
  }
  // centre spike
  ctx.beginPath();
  ctx.moveTo(cx - span * 0.05, y);
  ctx.quadraticCurveTo(cx - span * 0.015, y + dir * height * 0.6, cx, y + dir * height * 1.25);
  ctx.quadraticCurveTo(cx + span * 0.015, y + dir * height * 0.6, cx + span * 0.05, y);
  ctx.closePath();
  ctx.save();
  ctx.fillStyle = chromeGradient(ctx, cx, y + dir * height * 1.25, cx + span * 0.05, y, tint);
  ctx.fill();
  ctx.restore();
  chromeEmboss(ctx, 1.4, { w: span, h: height }, tint);
}

// ---- Disc surface ---------------------------------------------------------------------------------

export interface DiscSurfaceOptions {
  /** Disc centre and radius in the bitmap (px). */
  c: number;
  r: number;
  /** Radii (px) of the printed area's inner edge and the clear hub ring's outer edge. */
  printIn: number;
  hubOut: number;
  hasPicture: boolean;
  seed: number;
  /** Molded ring text (no trademarks). */
  ringText?: string;
  /** 0..1.5 sheen strength. */
  sheen?: number;
}

function conic(ctx: Ctx, a0: number, cx: number, cy: number): CanvasGradient | null {
  const fn = (ctx as Ctx & { createConicGradient?: (a: number, x: number, y: number) => CanvasGradient }).createConicGradient;
  return typeof fn === 'function' ? fn.call(ctx, a0, cx, cy) : null;
}

/** Holographic sheen, data rings, polycarbonate edge, print texture: drawn into the disc bitmap. */
export function drawDiscSurface(ctx: Ctx, o: DiscSurfaceOptions) {
  const { c, r } = o;
  const k = o.sheen ?? 1;
  const rnd = cdRng(o.seed);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.arc(c, c, o.printIn, 0, Math.PI * 2, true);
  ctx.clip('evenodd');
  // label print texture: a fine halftone screen + ink grain (the picture is printed, not glossy)
  if (o.hasPicture) {
    const step = Math.max(2, r / 90);
    ctx.fillStyle = 'rgba(0,0,0,0.07)';
    for (let y = c - r; y < c + r; y += step) {
      const odd = Math.round((y - c) / step) % 2 ? step / 2 : 0;
      for (let x = c - r + odd; x < c + r; x += step) {
        ctx.fillRect(x, y, step * 0.42, step * 0.42);
      }
    }
    fillGrain(ctx, c - r, c - r, 2 * r, 2 * r, 0.08, Math.max(0.3, r / 500));
  }
  // data-ring tracks: many fine concentric rings, a few session gaps
  ctx.lineWidth = Math.max(0.35, r / 900);
  for (let i = 0; i < 70; i++) {
    const rr = o.printIn + ((r - o.printIn) * (i + rnd() * 0.6)) / 70;
    ctx.strokeStyle = `rgba(255,255,255,${(o.hasPicture ? 0.025 : 0.05) + rnd() * 0.03})`;
    ctx.beginPath();
    ctx.arc(c, c, rr, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const f of [0.38, 0.71]) {
    ctx.strokeStyle = `rgba(0,0,0,${o.hasPicture ? 0.08 : 0.14})`;
    ctx.lineWidth = Math.max(0.6, r / 300);
    ctx.beginPath();
    ctx.arc(c, c, o.printIn + (r - o.printIn) * f, 0, Math.PI * 2);
    ctx.stroke();
  }
  // holographic / iridescent rainbow: two opposite lobes of spectral colour, screened on
  const g = conic(ctx, -0.6, c, c);
  ctx.globalCompositeOperation = 'screen';
  const hues = ['rgba(255,60,60,', 'rgba(255,200,40,', 'rgba(70,255,120,', 'rgba(60,170,255,', 'rgba(190,80,255,'];
  const base = (o.hasPicture ? 0.11 : 0.3) * k;
  if (g) {
    const lobe = (start: number) => {
      hues.forEach((h, i) => g.addColorStop(Math.min(1, start + 0.02 + i * 0.022), `${h}${base})`));
      g.addColorStop(Math.min(1, start + 0.14), 'rgba(0,0,0,0)');
    };
    g.addColorStop(0, 'rgba(0,0,0,0)');
    lobe(0.04);
    g.addColorStop(0.3, 'rgba(0,0,0,0)');
    lobe(0.54);
    g.addColorStop(0.8, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(c - r, c - r, 2 * r, 2 * r);
  } else {
    for (const a0 of [-0.4, Math.PI - 0.4]) {
      hues.forEach((h, i) => {
        ctx.fillStyle = `${h}${base * 0.8})`;
        ctx.beginPath();
        ctx.moveTo(c, c);
        ctx.arc(c, c, r, a0 + i * 0.14, a0 + (i + 1) * 0.14);
        ctx.closePath();
        ctx.fill();
      });
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();

  // the polycarbonate edge: a thin dark line and a bright lip
  ctx.save();
  ctx.lineWidth = Math.max(0.8, r / 220);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.arc(c, c, r - ctx.lineWidth * 1.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath();
  ctx.arc(c, c, r - ctx.lineWidth * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  // mirror band just outside the hub (the unprinted metallised ring)
  const mb0 = o.hubOut;
  const mb1 = o.printIn;
  if (mb1 > mb0 + 1) {
    const mg = ctx.createRadialGradient(c, c, mb0, c, c, mb1);
    mg.addColorStop(0, 'rgba(255,255,255,0.15)');
    mg.addColorStop(0.5, 'rgba(255,255,255,0.32)');
    mg.addColorStop(1, 'rgba(255,255,255,0.08)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(c, c, mb1, 0, Math.PI * 2);
    ctx.arc(c, c, mb0, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
  }
  // moulded ring text (and a matrix code) on the clear inner ring
  const text = o.ringText ?? 'DIGITAL AUDIO \u2022 STEREO \u2022 74 MIN \u2022 MADE BY HAND \u2022 ';
  const tr = o.hubOut * 0.9;
  const px = Math.max(5, o.hubOut * 0.075);
  ctx.font = `600 ${px}px "Liberation Sans Narrow", "Arial Narrow", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.34)';
  const chars = Array.from(text.repeat(3)).slice(0, Math.floor((2 * Math.PI * tr) / (px * 0.62)));
  const stepA = (2 * Math.PI) / Math.max(1, chars.length);
  ctx.translate(c, c);
  chars.forEach((ch, i) => {
    ctx.save();
    ctx.rotate(i * stepA);
    ctx.translate(0, -tr);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
  ctx.rotate(Math.PI * 0.62);
  ctx.font = `500 ${px * 0.8}px "Liberation Sans Narrow", "Arial Narrow", sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillText('TC-0471-A1  \u00b7  L027  \u00b7  03', 0, -o.hubOut * 0.72);
  ctx.restore();
}

// ---- Fixed specular over the disc (does not spin) ------------------------------------------------

const specCache = new Map<string, ScratchCanvas>();
/** A bow-tie of reflected light across the disc (disc-centred square bitmap of side 2r px). */
export function getDiscSpecular(rPx: number, strength = 1): ScratchCanvas | null {
  const size = Math.max(8, Math.ceil(rPx * 2));
  const key = `${size}|${strength}`;
  const hit = specCache.get(key);
  if (hit) return hit;
  const c = newCanvas(size, size);
  const ctx = c?.getContext('2d') as Ctx | null;
  if (!c || !ctx) return null;
  const m = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(m, m, m, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(m, m);
  ctx.rotate(-0.75);
  for (const s of [1, -1]) {
    const g = ctx.createLinearGradient(0, 0, 0, s * m);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, `rgba(255,255,255,${0.2 * strength})`);
    g.addColorStop(1, `rgba(255,255,255,${0.05 * strength})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-m * 0.16, s * m);
    ctx.lineTo(m * 0.16, s * m);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  if (specCache.size > 8) specCache.delete(specCache.keys().next().value as string);
  specCache.set(key, c);
  return c;
}
