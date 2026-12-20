/**
 * Drawing kit for the riri v1 "CD case designs" (ririCases.ts): clear jewel-case plastic, realistic
 * discs (clear rim, print area, mirror band, stacking ring, clear clamp area, centre hole), chrome /
 * brushed metal fills, procedural textures (value-noise fbm, grain, glitter), print details
 * (barcodes, micro text, warning labels, stickers, tape, scribbled handwriting) and the static
 * holographic light that the disc turns under.
 *
 * Everything here runs ONCE when a design's cached bitmaps are built (see getRiriCaseArt), never per
 * frame. All coordinates are in the 1920x1080 design space of ririStyle.ts (disc drawing helpers use
 * disc-local coordinates with the centre at 0, 0). Deterministic: the same design always draws the
 * same pixels, so the preview and the export match.
 */
import { circle, g, makeCanvas, rng, roundRectPath, type AnyCanvas, type Ctx } from './ririDraw';

export const TAU = Math.PI * 2;

export const SANS = 'Arial, "Liberation Sans", Helvetica, sans-serif';
export const NARROW = '"Arial Narrow", "Liberation Sans Narrow", "Nimbus Sans Narrow", Arial, sans-serif';
export const MONO = '"Courier New", "Liberation Mono", "Nimbus Mono PS", monospace';
export const SERIF = '"Times New Roman", "Liberation Serif", "Nimbus Roman", Georgia, serif';

// ---- Colour -----------------------------------------------------------------------------------

export type RGB = [number, number, number];

export function hexRgb(hex: string): RGB {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : 'ffffff';
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgba(c: RGB, a = 1): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
}

/** Mix two colours (k = 0 -> a, 1 -> b). */
export function mix(a: RGB, b: RGB, k: number): RGB {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export const WHITE: RGB = [255, 255, 255];
export const BLACK: RGB = [0, 0, 0];

// ---- Noise ------------------------------------------------------------------------------------

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 0..1. */
export function vnoise(x: number, y: number, seed = 1): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal value noise, 0..1. */
export function fbm(x: number, y: number, octaves = 4, seed = 1): number {
  let amp = 0.5;
  let f = 1;
  let s = 0;
  let n = 0;
  for (let i = 0; i < octaves; i++) {
    s += amp * vnoise(x * f, y * f, seed + i * 17);
    n += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

/**
 * Fills every pixel of `c` from a function of the DESIGN coordinates of the pixel centre. `k` is
 * pixels per design px and (ox, oy) the design coordinate of the canvas's top-left corner.
 * `fn` writes r, g, b, a (0..255) into `out`; a = 0 leaves the pixel untouched.
 */
export function paintPixels(
  c: AnyCanvas,
  k: number,
  ox: number,
  oy: number,
  fn: (x: number, y: number, out: Float32Array) => void,
  region?: { x: number; y: number; w: number; h: number }
) {
  const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!ctx) return;
  const px0 = region ? Math.max(0, Math.floor((region.x - ox) * k)) : 0;
  const py0 = region ? Math.max(0, Math.floor((region.y - oy) * k)) : 0;
  const px1 = region ? Math.min(c.width, Math.ceil((region.x + region.w - ox) * k)) : c.width;
  const py1 = region ? Math.min(c.height, Math.ceil((region.y + region.h - oy) * k)) : c.height;
  const w = px1 - px0;
  const h = py1 - py0;
  if (w <= 0 || h <= 0) return;
  let img: ImageData;
  try {
    img = ctx.getImageData(px0, py0, w, h);
  } catch {
    return;
  }
  const d = img.data;
  const out = new Float32Array(4);
  for (let j = 0; j < h; j++) {
    const y = oy + (py0 + j + 0.5) / k;
    for (let i = 0; i < w; i++) {
      out[3] = 0;
      fn(ox + (px0 + i + 0.5) / k, y, out);
      const a = out[3];
      if (a <= 0) continue;
      const p = (j * w + i) * 4;
      const fa = Math.min(1, a / 255);
      const da = d[p + 3] / 255;
      // source-over with the existing pixel
      const oa = fa + da * (1 - fa);
      if (oa <= 0) continue;
      for (let ch = 0; ch < 3; ch++) d[p + ch] = (out[ch] * fa + d[p + ch] * da * (1 - fa)) / oa;
      d[p + 3] = oa * 255;
    }
  }
  ctx.putImageData(img, px0, py0);
}

/** A grain tile: grey speckle with alpha, drawn 'source-atop' so it only lands on the art. */
const grainTiles = new Map<string, AnyCanvas>();
export function grainTile(seed: number, amount: number): AnyCanvas | null {
  const key = `${seed}|${amount}`;
  const hit = grainTiles.get(key);
  if (hit) return hit;
  const c = makeCanvas(256, 256);
  const ctx = c?.getContext('2d') as Ctx | null;
  if (!c || !ctx) return null;
  const img = ctx.createImageData(256, 256);
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = r() < 0.5 ? 0 : 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = Math.round(r() * r() * 255 * amount);
  }
  ctx.putImageData(img, 0, 0);
  grainTiles.set(key, c);
  return c;
}

/** Bakes film grain onto a finished canvas (only where it already has pixels). */
export function bakeGrain(c: AnyCanvas, seed: number, amount: number) {
  const ctx = c.getContext('2d') as Ctx | null;
  const tile = grainTile(seed, amount);
  if (!ctx || !tile) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  const pat = ctx.createPattern(tile, 'repeat');
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.restore();
}

// ---- Shapes / fills ---------------------------------------------------------------------------

/** Polygon with chamfered corners: `cut` per corner [tl, tr, br, bl]. */
export function chamferPath(ctx: Ctx, x: number, y: number, w: number, h: number, cut: number | [number, number, number, number], newPath = true) {
  const [a, b, c, d] = Array.isArray(cut) ? cut : [cut, cut, cut, cut];
  if (newPath) ctx.beginPath();
  ctx.moveTo(x + a, y);
  ctx.lineTo(x + w - b, y);
  ctx.lineTo(x + w, y + b);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + d, y + h);
  ctx.lineTo(x, y + h - d);
  ctx.lineTo(x, y + a);
  ctx.closePath();
}

/** Chrome: a multi-band linear gradient (sky / horizon / ground reflections), tinted toward `tint`. */
export function chromeGradient(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, tint: RGB = [210, 214, 220], dark = 0.0): CanvasGradient {
  const gr = ctx.createLinearGradient(x0, y0, x1, y1);
  const T = (v: number) => rgba(mix([v, v, v], tint, 0.35).map((c) => c * (1 - dark)) as RGB);
  gr.addColorStop(0, T(250));
  gr.addColorStop(0.18, T(170));
  gr.addColorStop(0.36, T(60));
  gr.addColorStop(0.47, T(235));
  gr.addColorStop(0.55, T(120));
  gr.addColorStop(0.72, T(40));
  gr.addColorStop(0.86, T(150));
  gr.addColorStop(1, T(250));
  return gr;
}

/** Gunmetal panel fill. */
export function gunmetalGradient(ctx: Ctx, x0: number, y0: number, x1: number, y1: number): CanvasGradient {
  const gr = ctx.createLinearGradient(x0, y0, x1, y1);
  gr.addColorStop(0, '#7b8087');
  gr.addColorStop(0.25, '#3b3f45');
  gr.addColorStop(0.5, '#9aa0a8');
  gr.addColorStop(0.62, '#4a4f56');
  gr.addColorStop(0.85, '#22252a');
  gr.addColorStop(1, '#6c7178');
  return gr;
}

/** Bevel on the current path: light top-left edge, dark bottom-right edge (stroke offsets). */
export function bevelStroke(ctx: Ctx, path: () => void, lw = 2, light = 'rgba(255,255,255,0.75)', dark = 'rgba(0,0,0,0.7)') {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.translate(lw * 0.5, lw * 0.5);
  path();
  ctx.strokeStyle = dark;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.translate(-lw, -lw);
  path();
  ctx.strokeStyle = light;
  ctx.lineWidth = lw * 0.8;
  ctx.stroke();
  ctx.restore();
}

/** Brushed metal inside the current clip: fine parallel streaks. */
export function brushedStreaks(ctx: Ctx, box: { x: number; y: number; w: number; h: number }, seed: number, angle = 0, alpha = 0.18) {
  const r = rng(seed);
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.rotate(angle);
  const L = Math.hypot(box.w, box.h);
  for (let i = 0; i < L * 1.4; i++) {
    const y = -L / 2 + r() * L;
    const x = -L / 2 + r() * L * 0.6;
    ctx.fillStyle = r() < 0.5 ? `rgba(255,255,255,${(r() * alpha).toFixed(3)})` : `rgba(0,0,0,${(r() * alpha).toFixed(3)})`;
    ctx.fillRect(x, y, L * (0.2 + r() * 0.8), 0.6 + r() * 0.6);
  }
  ctx.restore();
}

/** Machined screw head (cross or hex) with a bright rim. */
export function boltHead(ctx: Ctx, x: number, y: number, r: number, kind: 'cross' | 'hex' | 'dome' = 'cross', rot = 0.4) {
  ctx.save();
  // recess shadow
  circle(ctx, x, y, r * 1.35);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fill();
  const gr = ctx.createRadialGradient(x - r * 0.4, y - r * 0.5, r * 0.1, x, y, r);
  gr.addColorStop(0, '#f4f6f8');
  gr.addColorStop(0.55, '#9ba1a8');
  gr.addColorStop(1, '#3a3e44');
  circle(ctx, x, y, r);
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = Math.max(0.6, r * 0.12);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.92, Math.PI * 1.05, Math.PI * 1.75);
  ctx.stroke();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = 'rgba(20,22,26,0.9)';
  if (kind === 'cross') {
    ctx.fillRect(-r * 0.62, -r * 0.13, r * 1.24, r * 0.26);
    ctx.fillRect(-r * 0.13, -r * 0.62, r * 0.26, r * 1.24);
  } else if (kind === 'hex') {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      ctx.lineTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** A soft radial glow (LED / light leak). */
export function glowDot(ctx: Ctx, x: number, y: number, r: number, color: RGB, core = 1) {
  const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, rgba(mix(color, WHITE, 0.85), core));
  gr.addColorStop(0.12, rgba(mix(color, WHITE, 0.4), core * 0.95));
  gr.addColorStop(0.35, rgba(color, 0.45 * core));
  gr.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gr;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** Four-point sparkle star. */
export function sparkle(ctx: Ctx, x: number, y: number, r: number, color = 'rgba(255,255,255,0.95)', thin = 0.16) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * thin;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** A faceted chrome star (n points), lit from the top left. */
export function chromeStar(ctx: Ctx, x: number, y: number, r: number, n = 8, inner = 0.22, tint: RGB = [220, 224, 230]) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - Math.PI / 2;
    const len = i % 2 === 0 ? r : r * 0.6;
    const a0 = a - Math.PI / n;
    const a1 = a + Math.PI / n;
    // two facets per point: lit and shaded halves
    for (const [aa, lit] of [
      [a0, true],
      [a1, false],
    ] as Array<[number, boolean]>) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.lineTo(Math.cos(aa) * r * inner, Math.sin(aa) * r * inner);
      ctx.closePath();
      const lightDot = Math.cos(a - -2.3);
      const v = lit ? 150 + 100 * Math.max(0, lightDot) : 40 + 70 * Math.max(0, lightDot);
      ctx.fillStyle = rgba(mix([v, v, v], tint, 0.25));
      ctx.fill();
    }
  }
  // centre ball
  const gr = ctx.createRadialGradient(-r * 0.06, -r * 0.08, 0, 0, 0, r * 0.2);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.5, '#b8bcc4');
  gr.addColorStop(1, '#2a2d33');
  circle(ctx, 0, 0, r * 0.2);
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.restore();
}

// ---- Print details ----------------------------------------------------------------------------

/** Text with manual letter spacing (em fraction), left / centre / right aligned. */
export function spacedText(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  spacing = 0,
  align: 'left' | 'center' | 'right' = 'left'
) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const em = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '12');
  const chars = Array.from(text);
  const ws = chars.map((c) => ctx.measureText(c).width);
  const total = ws.reduce((a, b) => a + b, 0) + spacing * em * Math.max(0, chars.length - 1);
  let cx = align === 'left' ? x : align === 'center' ? x - total / 2 : x - total;
  chars.forEach((c, i) => {
    ctx.fillText(c, cx, y);
    cx += ws[i] + spacing * em;
  });
  ctx.restore();
  return total;
}

/** Text along a circle (disc-local), centred on angle `mid` (radians, 0 = right, clockwise). */
export function arcText(ctx: Ctx, text: string, r: number, mid: number, font: string, color: string, spacing = 0.08) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const em = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '12');
  const chars = Array.from(text);
  const ws = chars.map((c) => ctx.measureText(c).width + spacing * em);
  const total = ws.reduce((a, b) => a + b, 0);
  let a = mid - total / r / 2;
  chars.forEach((c, i) => {
    const aa = a + ws[i] / r / 2;
    ctx.save();
    ctx.rotate(aa);
    ctx.translate(r, 0);
    ctx.rotate(Math.PI / 2);
    ctx.fillText(c, 0, 0);
    ctx.restore();
    a += ws[i] / r;
  });
  ctx.restore();
}

/** Barcode (deterministic bar widths), optional digits under it. */
export function barcode(ctx: Ctx, x: number, y: number, w: number, h: number, seed: number, color = '#fff', digits?: string) {
  const r = rng(seed);
  ctx.save();
  ctx.fillStyle = color;
  let cx = x;
  const unit = w / 95;
  // guard bars
  const bars: number[] = [1, 1, 1];
  while (bars.reduce((a, b) => a + b, 0) < 92) bars.push(1 + Math.floor(r() * 3.2));
  let on = true;
  for (const b of bars) {
    if (cx + b * unit > x + w) break;
    if (on) ctx.fillRect(cx, y, b * unit * 0.92, h);
    cx += b * unit;
    on = !on;
  }
  if (digits) {
    ctx.font = `${Math.max(6, h * 0.22)}px ${MONO}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(digits, x, y + h + h * 0.06);
  }
  ctx.restore();
}

/** Rows of tiny "printed copy" (blocks of thin bars of random length) inside a box. */
export function microCopy(ctx: Ctx, x: number, y: number, w: number, lines: number, lh: number, seed: number, color = 'rgba(255,255,255,0.7)', h = 0.45) {
  const r = rng(seed);
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < lines; i++) {
    let cx = x;
    const end = i === lines - 1 ? x + w * (0.3 + r() * 0.5) : x + w;
    while (cx < end) {
      const ww = Math.min(end - cx, lh * (0.6 + r() * 2.4));
      ctx.fillRect(cx, y + i * lh, ww, lh * h);
      cx += ww + lh * (0.35 + r() * 0.25);
    }
  }
  ctx.restore();
}

/** Small round "seal" / spec icons: CE-like rings, recycle triangles, crosshair. */
export function specIcon(ctx: Ctx, kind: 'ring' | 'tri' | 'cross' | 'bin' | 'globe', x: number, y: number, s: number, color = 'rgba(255,255,255,0.9)') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(0.8, s * 0.09);
  ctx.translate(x, y);
  if (kind === 'ring') {
    ctx.beginPath();
    ctx.arc(-s * 0.28, 0, s * 0.38, Math.PI * 0.25, Math.PI * 1.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(s * 0.32, 0, s * 0.38, Math.PI * 0.25, Math.PI * 1.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.12, 0);
    ctx.lineTo(s * 0.5, 0);
    ctx.stroke();
  } else if (kind === 'tri') {
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU - Math.PI / 2;
      ctx.lineTo(Math.cos(a) * s * 0.5, Math.sin(a) * s * 0.5);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.font = `700 ${s * 0.36}px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('5', 0, s * 0.08);
  } else if (kind === 'cross') {
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.3, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(s * 0.18, 0);
      ctx.lineTo(s * 0.55, 0);
      ctx.stroke();
    }
  } else if (kind === 'bin') {
    ctx.strokeRect(-s * 0.25, -s * 0.3, s * 0.5, s * 0.6);
    ctx.beginPath();
    ctx.moveTo(-s * 0.45, -s * 0.45);
    ctx.lineTo(s * 0.45, s * 0.45);
    ctx.moveTo(s * 0.45, -s * 0.45);
    ctx.lineTo(-s * 0.45, s * 0.45);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.45, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.2, s * 0.45, 0, 0, TAU);
    ctx.stroke();
    for (const yy of [-0.22, 0, 0.22]) {
      const hw = Math.sqrt(Math.max(0, 0.45 * 0.45 - yy * yy)) * s;
      ctx.beginPath();
      ctx.moveTo(-hw, yy * s);
      ctx.lineTo(hw, yy * s);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Handwriting: a cursive-looking scribble of `words` loops, baseline y, from x over width w. Not real
 * letters: a continuous pen line of loops, humps and descenders with pressure-like width changes.
 */
export function scribble(ctx: Ctx, x: number, y: number, w: number, size: number, seed: number, color = 'rgba(255,255,255,0.92)', lw = 1.6) {
  const r = rng(seed);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let cx = x;
  while (cx < x + w - size) {
    const wordW = Math.min(x + w - cx, size * (1.6 + r() * 3));
    ctx.beginPath();
    ctx.moveTo(cx, y);
    let px = cx;
    const end = cx + wordW;
    while (px < end) {
      const kind = r();
      const step = size * (0.35 + r() * 0.35);
      if (kind < 0.18) {
        // tall loop (l, k, h)
        ctx.bezierCurveTo(px + step * 0.9, y - size * 0.4, px + step * 0.9, y - size * 1.45, px + step * 0.45, y - size * 1.35);
        ctx.bezierCurveTo(px + step * 0.1, y - size * 1.2, px + step * 0.3, y - size * 0.3, px + step, y);
      } else if (kind < 0.3) {
        // descender loop (g, y)
        ctx.bezierCurveTo(px + step * 0.6, y - size * 0.5, px + step, y - size * 0.4, px + step * 0.8, y + size * 0.7);
        ctx.bezierCurveTo(px + step * 0.6, y + size * 0.95, px + step * 0.2, y + size * 0.6, px + step * 1.1, y - size * 0.05);
      } else {
        // small hump / o
        const hgt = size * (0.35 + r() * 0.25);
        ctx.bezierCurveTo(px + step * 0.15, y - hgt, px + step * 0.8, y - hgt * 1.05, px + step, y - (r() < 0.3 ? hgt * 0.4 : 0));
      }
      px += step;
    }
    ctx.lineWidth = lw * (0.8 + r() * 0.5);
    ctx.stroke();
    // an i-dot or crossbar now and then
    if (r() < 0.6) {
      ctx.beginPath();
      const tx = cx + wordW * (0.2 + r() * 0.6);
      ctx.moveTo(tx - size * 0.3, y - size * (0.75 + r() * 0.2));
      ctx.lineTo(tx + size * 0.35, y - size * (0.8 + r() * 0.2));
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
    }
    cx = end + size * (0.45 + r() * 0.4);
  }
  ctx.restore();
}

/** Drop shadow + fill for a sticker shape, with a thin bright die-cut edge and a lifted corner. */
export function stickerShape(ctx: Ctx, path: () => void, fill: string | CanvasGradient, opts: { shadow?: number; edge?: string } = {}) {
  ctx.save();
  ctx.shadowColor = `rgba(0,0,0,${opts.shadow ?? 0.6})`;
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 4;
  path();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
  ctx.save();
  path();
  ctx.strokeStyle = opts.edge ?? 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();
}

/** Translucent tape strip with torn ends, fibres and a light fold. */
export function tapeStrip(ctx: Ctx, cx: number, cy: number, w: number, h: number, ang: number, seed: number, tint: RGB = [236, 230, 214], alpha = 0.55) {
  const r = rng(seed);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    const n = 9;
    for (let i = 1; i <= n; i++) ctx.lineTo(-w / 2 + (w * i) / n, -h / 2 + (r() - 0.5) * 1.2);
    for (let i = 0; i <= 7; i++) ctx.lineTo(w / 2 + (r() - 0.5) * 6, -h / 2 + (h * i) / 7);
    for (let i = n; i >= 0; i--) ctx.lineTo(-w / 2 + (w * i) / n, h / 2 + (r() - 0.5) * 1.2);
    for (let i = 7; i >= 0; i--) ctx.lineTo(-w / 2 + (r() - 0.5) * 6, -h / 2 + (h * i) / 7);
    ctx.closePath();
  };
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  path();
  const gr = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  gr.addColorStop(0, rgba(tint, alpha * 0.85));
  gr.addColorStop(0.45, rgba(mix(tint, WHITE, 0.4), alpha));
  gr.addColorStop(1, rgba(mix(tint, BLACK, 0.1), alpha * 0.8));
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  path();
  ctx.clip();
  for (let i = 0; i < w * 0.8; i++) {
    ctx.fillStyle = `rgba(255,255,255,${(r() * 0.12).toFixed(3)})`;
    ctx.fillRect(-w / 2 + r() * w, -h / 2 + r() * h, 0.6, 1 + r() * h * 0.3);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(-w / 2, -h * 0.08, w, h * 0.06);
  ctx.restore();
  ctx.restore();
}

// ---- Clear plastic jewel case -----------------------------------------------------------------

export interface JewelOpts {
  /** Case outline (design px). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Tray / insert colour behind the disc. */
  interior: string;
  /** 0..1 brightness of the moulded edges (crisp clear plastic = 1, smoky = 0.6). */
  edge: number;
  /** Hinge spine on the left. */
  spine: boolean;
  /** Plastic tint of the walls. */
  tint?: RGB;
  /** Draw the tray rosette (the spindle teeth that hold the disc). */
  rosette?: boolean;
  /** Corner radius. */
  radius?: number;
  seed?: number;
}

/** The tray side of a jewel case: interior, walls (thick clear plastic), spine and rosette. */
export function jewelBack(ctx: Ctx, o: JewelOpts, disc: { cx: number; cy: number; r: number }) {
  const { x, y, w, h } = o;
  const rad = o.radius ?? 6;
  const tint = o.tint ?? [220, 228, 236];
  ctx.save();
  // the interior
  roundRectPath(ctx, x + 6, y + 6, w - 12, h - 12, rad);
  ctx.fillStyle = o.interior;
  ctx.fill();
  const vg = ctx.createRadialGradient(disc.cx, disc.cy, disc.r * 0.6, disc.cx, disc.cy, Math.hypot(w, h) * 0.6);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = vg;
  ctx.fill();
  // thick clear walls: a bright band along every side that fades inward
  const wall = 14;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [x, 0, x + wall, 0, x, y, wall, h],
    [x + w, 0, x + w - wall, 0, x + w - wall, y, wall, h],
    [0, y, 0, y + wall, x, y, w, wall],
    [0, y + h, 0, y + h - wall, x, y + h - wall, w, wall],
  ] as Array<[number, number, number, number, number, number, number, number]>) {
    const gr = ctx.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, rgba(tint, 0.32 * o.edge));
    gr.addColorStop(0.35, rgba(tint, 0.08 * o.edge));
    gr.addColorStop(1, rgba(tint, 0.02));
    ctx.fillStyle = gr;
    ctx.fillRect(rx, ry, rw, rh);
  }
  // disc well: a moulded groove just outside the disc edge
  ctx.strokeStyle = rgba(tint, 0.22 * o.edge);
  ctx.lineWidth = 1.2;
  circle(ctx, disc.cx, disc.cy, disc.r + 7);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 2;
  circle(ctx, disc.cx, disc.cy, disc.r + 4);
  ctx.stroke();
  // finger notches on the tray (left and right of the disc)
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(disc.cx + sx * (disc.r + 4), disc.cy, 26, sx > 0 ? -Math.PI / 2 : Math.PI / 2, sx > 0 ? Math.PI / 2 : (3 * Math.PI) / 2);
    ctx.strokeStyle = rgba(tint, 0.3 * o.edge);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  // corner tabs (L-shaped mouldings that hold the booklet)
  const tab = 34;
  for (const [cx, cy, sx, sy] of [
    [x + 22, y + 22, 1, 1],
    [x + w - 22, y + 22, -1, 1],
    [x + 22, y + h - 22, 1, -1],
    [x + w - 22, y + h - 22, -1, -1],
  ] as Array<[number, number, number, number]>) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * tab, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * tab);
    ctx.strokeStyle = rgba(tint, 0.5 * o.edge);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.strokeStyle = rgba(tint, 0.16 * o.edge);
    ctx.lineWidth = 7;
    ctx.stroke();
  }
  if (o.spine) {
    const sx = x + 2;
    const sw = 34;
    const gr = ctx.createLinearGradient(sx, 0, sx + sw, 0);
    gr.addColorStop(0, rgba(tint, 0.42 * o.edge));
    gr.addColorStop(0.3, rgba(tint, 0.1 * o.edge));
    gr.addColorStop(0.65, rgba(tint, 0.18 * o.edge));
    gr.addColorStop(1, rgba(tint, 0.05));
    ctx.fillStyle = gr;
    ctx.fillRect(sx, y + 4, sw, h - 8);
    ctx.strokeStyle = rgba(tint, 0.55 * o.edge);
    ctx.lineWidth = 1;
    for (const lx of [sx + sw, sx + sw - 6, sx + 9]) {
      ctx.beginPath();
      ctx.moveTo(lx, y + 8);
      ctx.lineTo(lx, y + h - 8);
      ctx.stroke();
    }
    // hinge knuckles
    for (const ky of [y + 10, y + h - 46]) {
      roundRectPath(ctx, sx + 2, ky, sw - 6, 36, 4);
      const kg = ctx.createLinearGradient(sx, 0, sx + sw, 0);
      kg.addColorStop(0, rgba(tint, 0.65 * o.edge));
      kg.addColorStop(0.5, rgba(tint, 0.2 * o.edge));
      kg.addColorStop(1, rgba(tint, 0.45 * o.edge));
      ctx.fillStyle = kg;
      ctx.fill();
      ctx.strokeStyle = rgba(WHITE, 0.7 * o.edge);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
  }
  if (o.rosette !== false) {
    // the spindle rosette (static under the turning disc, seen through the hole)
    const { cx, cy } = disc;
    circle(ctx, cx, cy, 44);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      roundRectPath(ctx, 14, -4.5, 22, 9, 3);
      const tg = ctx.createLinearGradient(14, 0, 36, 0);
      tg.addColorStop(0, rgba(tint, 0.42 * o.edge));
      tg.addColorStop(1, rgba(tint, 0.1 * o.edge));
      ctx.fillStyle = tg;
      ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = rgba(tint, 0.6 * o.edge);
    ctx.lineWidth = 1.2;
    circle(ctx, cx, cy, 13);
    ctx.stroke();
    circle(ctx, cx, cy, 44);
    ctx.stroke();
  }
  ctx.restore();
}

/** The lid side: bright moulded edges, refraction fringes, glare, scuffs and dust. */
export function jewelFront(ctx: Ctx, o: JewelOpts) {
  const { x, y, w, h } = o;
  const rad = o.radius ?? 6;
  const tint = o.tint ?? [228, 234, 240];
  const e = o.edge;
  const r = rng(o.seed ?? 5);
  ctx.save();
  // edges: outer, wall-inner and lip lines
  const line = (inset: number, a: number, lw: number) => {
    roundRectPath(ctx, x + inset, y + inset, w - 2 * inset, h - 2 * inset, Math.max(1, rad - inset * 0.5));
    ctx.strokeStyle = rgba(mix(tint, WHITE, 0.5), a * e);
    ctx.lineWidth = lw;
    ctx.stroke();
  };
  line(0.8, 0.95, 1.8);
  line(4, 0.4, 1);
  line(13, 0.55, 1.2);
  line(16, 0.18, 0.8);
  // refraction fringes on the top and right walls
  const fr = ctx.createLinearGradient(x, y, x + w, y);
  fr.addColorStop(0, 'rgba(255,80,80,0)');
  fr.addColorStop(0.3, `rgba(255,120,200,${0.22 * e})`);
  fr.addColorStop(0.55, `rgba(90,200,255,${0.25 * e})`);
  fr.addColorStop(0.8, `rgba(255,230,120,${0.22 * e})`);
  fr.addColorStop(1, 'rgba(255,80,80,0)');
  ctx.fillStyle = fr;
  ctx.fillRect(x + 20, y + 6, w - 40, 2);
  ctx.fillRect(x + 20, y + h - 8, w - 40, 1.5);
  const fv = ctx.createLinearGradient(x, y, x, y + h);
  fv.addColorStop(0, 'rgba(120,200,255,0)');
  fv.addColorStop(0.4, `rgba(255,140,220,${0.2 * e})`);
  fv.addColorStop(0.7, `rgba(120,255,200,${0.2 * e})`);
  fv.addColorStop(1, 'rgba(120,200,255,0)');
  ctx.fillStyle = fv;
  ctx.fillRect(x + w - 8, y + 20, 2, h - 40);
  // clip tabs on the right edge of the lid
  for (const ty of [y + h * 0.22, y + h * 0.78]) {
    roundRectPath(ctx, x + w - 6, ty - 22, 10, 44, 3);
    ctx.fillStyle = rgba(tint, 0.25 * e);
    ctx.fill();
    ctx.strokeStyle = rgba(WHITE, 0.75 * e);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // hot corners
  for (const [cx, cy] of [
    [x + 3, y + 3],
    [x + w - 3, y + 3],
    [x + w - 3, y + h - 3],
    [x + 3, y + h - 3],
  ]) {
    const hg = ctx.createRadialGradient(cx, cy, 0, cx, cy, 14);
    hg.addColorStop(0, `rgba(255,255,255,${0.85 * e})`);
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg;
    ctx.fillRect(cx - 14, cy - 14, 28, 28);
  }
  // glare: wide soft diagonal band + a thin sharp streak, clipped to the lid
  roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, rad);
  ctx.save();
  ctx.clip();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(-0.62);
  const L = Math.hypot(w, h);
  const gb = ctx.createLinearGradient(0, -L / 2, 0, L / 2);
  gb.addColorStop(0, 'rgba(255,255,255,0)');
  gb.addColorStop(0.18, `rgba(255,255,255,${0.085 * e})`);
  gb.addColorStop(0.26, `rgba(255,255,255,${0.02 * e})`);
  gb.addColorStop(0.3, `rgba(255,255,255,${0.11 * e})`);
  gb.addColorStop(0.33, 'rgba(255,255,255,0)');
  gb.addColorStop(0.78, 'rgba(255,255,255,0)');
  gb.addColorStop(0.84, `rgba(255,255,255,${0.05 * e})`);
  gb.addColorStop(0.9, 'rgba(255,255,255,0)');
  ctx.fillStyle = gb;
  ctx.fillRect(-L / 2, -L / 2, L, L);
  ctx.restore();
  // scuffs and dust on the lid
  ctx.save();
  roundRectPath(ctx, x + 4, y + 4, w - 8, h - 8, rad);
  ctx.clip();
  ctx.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const sx = x + r() * w;
    const sy = y + r() * h;
    const len = 4 + r() * r() * 60;
    const a = -0.6 + (r() - 0.5) * 1.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len);
    ctx.strokeStyle = `rgba(255,255,255,${(0.05 + r() * 0.16) * e})`;
    ctx.lineWidth = 0.4 + r() * 0.5;
    ctx.stroke();
  }
  // swirl marks (wiped plastic)
  for (let i = 0; i < 10; i++) {
    const sx = x + r() * w;
    const sy = y + r() * h;
    const rr = 20 + r() * 90;
    const a0 = r() * TAU;
    ctx.beginPath();
    ctx.arc(sx, sy, rr, a0, a0 + 0.4 + r() * 0.9);
    ctx.strokeStyle = `rgba(255,255,255,${(0.03 + r() * 0.05) * e})`;
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(255,255,255,${(0.08 + r() * 0.35) * e})`;
    const s = 0.5 + r() * r() * 2.2;
    ctx.fillRect(x + r() * w, y + r() * h, s, s);
  }
  ctx.restore();
  ctx.restore();
}

// ---- Disc ---------------------------------------------------------------------------------------

/** Real CD proportions for a 292 px disc (120 mm): hole 7.5 mm, clamp to 16.5, mirror to 23 mm. */
export const DISC_R = { hole: 36, clampOut: 80, stack: 72, mirrorOut: 112, rim: 292 };

export interface DiscOpts {
  /** Outer radius. */
  R: number;
  /** Print / data face drawn inside an annulus (r from `printFrom` to R - 2). Disc-local coords. */
  face: (ctx: Ctx) => void;
  printFrom?: number;
  /** Clear plastic tint of the hub / rim. */
  clear?: RGB;
  /** Silver mirror band between the clamp area and the print (most printed discs show one). */
  mirror?: boolean;
  /** Concentric groove banding over the face (0 = none). */
  grooves?: number;
  seed?: number;
}

/** A disc in disc-local coordinates (centre 0, 0). */
export function drawDisc(ctx: Ctx, o: DiscOpts) {
  const R = o.R;
  const clear = o.clear ?? [210, 220, 230];
  const printFrom = o.printFrom ?? DISC_R.mirrorOut;
  const r = rng(o.seed ?? 3);
  ctx.save();
  // clear outer rim
  circle(ctx, 0, 0, R);
  ctx.fillStyle = rgba(clear, 0.16);
  ctx.fill();
  // face
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R - 2.5, 0, TAU);
  ctx.arc(0, 0, printFrom, 0, TAU, true);
  ctx.clip('evenodd');
  o.face(ctx);
  if (o.grooves && o.grooves > 0) {
    for (let rr = printFrom + 1; rr < R - 2; rr += 1.3) {
      circle(ctx, 0, 0, rr);
      ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * o.grooves).toFixed(3)})` : `rgba(255,255,255,${(r() * o.grooves * 0.7).toFixed(3)})`;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }
  // a faint print-edge shadow (ink sits on the disc)
  circle(ctx, 0, 0, R - 2.5);
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  // rim edge lines
  circle(ctx, 0, 0, R - 0.6);
  ctx.strokeStyle = rgba(mix(clear, WHITE, 0.6), 0.85);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  circle(ctx, 0, 0, R - 2.6);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  if (o.mirror !== false && printFrom > DISC_R.clampOut + 4) {
    // mirror band: silver with fine rings
    ctx.beginPath();
    ctx.arc(0, 0, printFrom, 0, TAU);
    ctx.arc(0, 0, DISC_R.clampOut, 0, TAU, true);
    const mg = ctx.createRadialGradient(0, 0, DISC_R.clampOut, 0, 0, printFrom);
    mg.addColorStop(0, '#5b6068');
    mg.addColorStop(0.4, '#c9ced6');
    mg.addColorStop(0.7, '#8d939c');
    mg.addColorStop(1, '#d9dde3');
    ctx.fillStyle = mg;
    ctx.fill('evenodd');
    for (let rr = DISC_R.clampOut + 1; rr < printFrom; rr += 1.1) {
      circle(ctx, 0, 0, rr);
      ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.18).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.25).toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.stroke();
    }
    circle(ctx, 0, 0, printFrom);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // clear clamp area with the stacking ring
  ctx.beginPath();
  ctx.arc(0, 0, DISC_R.clampOut, 0, TAU);
  ctx.arc(0, 0, DISC_R.hole, 0, TAU, true);
  ctx.fillStyle = rgba(clear, 0.1);
  ctx.fill('evenodd');
  for (const [rr, a, lw] of [
    [DISC_R.clampOut, 0.65, 1],
    [DISC_R.stack + 3, 0.5, 1.4],
    [DISC_R.stack, 0.25, 3],
    [DISC_R.stack - 3, 0.5, 0.8],
    [52, 0.18, 0.8],
    [DISC_R.hole + 1, 0.85, 1.4],
  ] as Array<[number, number, number]>) {
    circle(ctx, 0, 0, rr);
    ctx.strokeStyle = rgba(mix(clear, WHITE, 0.5), a);
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  // moulded micro-text ring on the clamp area (matrix code)
  for (let a = 0; a < TAU - 0.4; ) {
    const len = 0.015 + r() * 0.05;
    ctx.beginPath();
    ctx.arc(0, 0, 60, a, a + len);
    ctx.strokeStyle = rgba(mix(clear, WHITE, 0.4), 0.3);
    ctx.lineWidth = 2.2;
    ctx.stroke();
    a += len + 0.012;
  }
  // punch the centre hole
  ctx.globalCompositeOperation = 'destination-out';
  circle(ctx, 0, 0, DISC_R.hole);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
}

// ---- Holographic light (static over the turning disc) -----------------------------------------

export interface SheenOpts {
  R: number;
  /** 0..1 rainbow strength on the face. */
  holo: number;
  /** 0..1 white specular streak strength. */
  spec: number;
  /** Rainbow saturation (%). */
  sat?: number;
  /** Inner radius of the rainbow. */
  from?: number;
  /** Light angle (radians). */
  light?: number;
  /** Rainbow lobes (2 = bow-tie of a real CD). */
  lobes?: number;
  /** Tint the specular toward a colour (brushed metal). */
  specTint?: RGB;
}

/**
 * The diffraction rainbow + specular light in disc-local coords: hue runs out along the radius and
 * around the angle (two lobes along the light axis, like a real CD), plus a faint full-circle rainbow
 * on the clear rim. Screened over the disc each frame and turned only slightly, so the disc's own
 * print visibly spins under a light that shimmers.
 */
export function drawSheen(ctx: Ctx, o: SheenOpts) {
  const R = o.R;
  const from = o.from ?? DISC_R.mirrorOut - 30;
  const L = o.light ?? -2.35;
  const lobes = o.lobes ?? 2;
  const sat = o.sat ?? 90;
  const stepA = 0.018;
  const stepR = 2.5;
  ctx.save();
  if (o.holo > 0) {
    for (let a = 0; a < TAU; a += stepA) {
      // lobe profile along the light axis
      const prof = Math.pow(Math.abs(Math.cos(((a - L) * lobes) / 2)), 6);
      const base = o.holo * (0.12 + 0.88 * prof);
      if (base < 0.01) continue;
      for (let rr = from; rr < R; rr += stepR) {
        const t = (rr - from) / (R - from);
        const hue = (t * 320 + ((a - L) * 180) / Math.PI * 0.9 + 360 * 4) % 360;
        const al = base * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05)));
        ctx.beginPath();
        ctx.arc(0, 0, Math.min(R, rr + stepR + 0.6), a, a + stepA + 0.004);
        ctx.arc(0, 0, rr, a + stepA + 0.004, a, true);
        ctx.closePath();
        ctx.fillStyle = `hsla(${hue.toFixed(0)},${sat}%,60%,${al.toFixed(3)})`;
        ctx.fill();
      }
    }
  }
  if (o.spec > 0) {
    const tint = o.specTint ?? WHITE;
    const conic = typeof ctx.createConicGradient === 'function' ? ctx.createConicGradient(L, 0, 0) : null;
    if (conic) {
      // smooth bow-tie: two soft lobes along the light axis (the anisotropic sheen of a pressed disc)
      for (let i = 0; i <= 72; i++) {
        const th = (i / 72) * TAU;
        const c = Math.abs(Math.cos(th));
        const lobe = Math.pow(c, 10) * (Math.cos(th) > 0 ? 1 : 0.6) + 0.18 * Math.pow(c, 2);
        conic.addColorStop(i / 72, rgba(tint, +(o.spec * 0.55 * lobe).toFixed(4)));
      }
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.arc(0, 0, DISC_R.clampOut - 6, 0, TAU, true);
      ctx.fillStyle = conic;
      ctx.fill('evenodd');
    } else {
      for (const side of [0, Math.PI]) {
        ctx.save();
        ctx.rotate(L + side);
        const sg = ctx.createLinearGradient(0, -R * 0.22, 0, R * 0.22);
        sg.addColorStop(0, rgba(tint, 0));
        sg.addColorStop(0.5, rgba(tint, (side ? 0.55 : 1) * o.spec * 0.5));
        sg.addColorStop(1, rgba(tint, 0));
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(DISC_R.clampOut, -6);
        ctx.lineTo(R, -R * 0.2);
        ctx.lineTo(R, R * 0.2);
        ctx.lineTo(DISC_R.clampOut, 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    // hot spot on the rim
    const hx = Math.cos(L) * (R - 6);
    const hy = Math.sin(L) * (R - 6);
    const hs = ctx.createRadialGradient(hx, hy, 0, hx, hy, 26);
    hs.addColorStop(0, `rgba(255,255,255,${0.8 * o.spec})`);
    hs.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hs;
    ctx.fillRect(hx - 26, hy - 26, 52, 52);
  }
  // rim rainbow all the way round
  for (let a = 0; a < TAU; a += 0.03) {
    const hue = ((a / TAU) * 720 + 30) % 360;
    ctx.beginPath();
    ctx.arc(0, 0, R - 0.5, a, a + 0.034);
    ctx.arc(0, 0, R - 3.5, a + 0.034, a, true);
    ctx.closePath();
    ctx.fillStyle = `hsla(${hue.toFixed(0)},${sat}%,62%,0.35)`;
    ctx.fill();
  }
  // keep it on the disc (centre hole stays dark)
  ctx.globalCompositeOperation = 'destination-out';
  circle(ctx, 0, 0, DISC_R.hole + 2);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-in';
  circle(ctx, 0, 0, R + 1);
  ctx.fill();
  ctx.restore();
}

/** Glitter field (disc-local): dense sparkle dots with a few coloured flakes and star glints. */
export function glitter(ctx: Ctx, R: number, from: number, seed: number, density = 1, tint: RGB = WHITE) {
  const r = rng(seed);
  const n = Math.round(9000 * density);
  for (let i = 0; i < n; i++) {
    const rr = Math.sqrt(from * from + r() * (R * R - from * from));
    const a = r() * TAU;
    const v = r();
    const b = v * v * v;
    const hueFlake = r() < 0.06;
    ctx.fillStyle = hueFlake ? `hsla(${Math.floor(r() * 360)},80%,70%,${(0.3 + b * 0.7).toFixed(3)})` : rgba(mix(WHITE, tint, 0.5), 0.12 + b * 0.88);
    const s = 0.6 + r() * 1.3;
    ctx.fillRect(Math.cos(a) * rr - s / 2, Math.sin(a) * rr - s / 2, s, s);
  }
  for (let i = 0; i < Math.round(26 * density); i++) {
    const rr = from + r() * (R - from);
    const a = r() * TAU;
    sparkle(ctx, Math.cos(a) * rr, Math.sin(a) * rr, 3 + r() * 6, 'rgba(255,255,255,0.9)', 0.12);
  }
}

/** Shrink-wrap: wrinkles, stretched highlights and a crinkled corner over a box. */
export function shrinkWrap(ctx: Ctx, box: { x: number; y: number; w: number; h: number }, seed: number, strength = 1) {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x - 4, box.y - 4, box.w + 8, box.h + 8);
  ctx.clip();
  ctx.lineCap = 'round';
  // long stretched highlights
  for (let i = 0; i < 16; i++) {
    const x0 = box.x + r() * box.w;
    const y0 = box.y + r() * box.h;
    const len = 60 + r() * 260;
    const a = -0.9 + (r() - 0.5) * 0.5;
    const x1 = x0 + Math.cos(a) * len;
    const y1 = y0 + Math.sin(a) * len;
    const gr = ctx.createLinearGradient(x0, y0, x1, y1);
    const al = (0.05 + r() * 0.16) * strength;
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, `rgba(255,255,255,${al.toFixed(3)})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = gr;
    ctx.lineWidth = 1 + r() * 7;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo((x0 + x1) / 2 + (r() - 0.5) * 30, (y0 + y1) / 2 + (r() - 0.5) * 30, x1, y1);
    ctx.stroke();
  }
  // crinkles near the edges
  for (let i = 0; i < 90; i++) {
    const edge = Math.floor(r() * 4);
    const t = r();
    const d = r() * r() * 70;
    const x0 = edge === 0 ? box.x + t * box.w : edge === 1 ? box.x + box.w - d : edge === 2 ? box.x + t * box.w : box.x + d;
    const y0 = edge === 0 ? box.y + d : edge === 1 ? box.y + t * box.h : edge === 2 ? box.y + box.h - d : box.y + t * box.h;
    const len = 6 + r() * 26;
    const a = r() * TAU;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(a) * len, y0 + Math.sin(a) * len);
    ctx.lineTo(x0 + Math.cos(a + 0.6) * len * 0.6, y0 + Math.sin(a + 0.6) * len * 0.6);
    ctx.strokeStyle = `rgba(255,255,255,${((0.08 + r() * 0.25) * strength).toFixed(3)})`;
    ctx.lineWidth = 0.6 + r() * 0.8;
    ctx.stroke();
  }
  // a big soft sheet glare
  const gg = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
  gg.addColorStop(0, `rgba(255,255,255,${0.1 * strength})`);
  gg.addColorStop(0.3, 'rgba(255,255,255,0)');
  gg.addColorStop(0.62, `rgba(255,255,255,${0.06 * strength})`);
  gg.addColorStop(0.7, 'rgba(255,255,255,0)');
  ctx.fillStyle = gg;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}

export { circle, g, makeCanvas, rng, roundRectPath };
export type { AnyCanvas, Ctx };
