/**
 * Procedural flowers for "ilham v2": a five-petal lily (reference clip 1, blue) and a layered
 * lotus with translucent veined leaves (reference clip 2, white). Drawn once with Canvas 2D
 * paths and gradients into a cached sprite (per kind / colour / size bucket), so a frame only
 * warps and draws a bitmap. Deterministic (seeded), so preview and export are identical.
 */
import type { IlhamFxFlowerKind } from '../types/studio';
import { fxHash } from './ilhamFx';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexRgb(hex: string): Rgb {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#2F5BFF';
  return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
}

function mix(a: Rgb, b: Rgb, k: number): Rgb {
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

function css(c: Rgb, a = 1): string {
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${a.toFixed(3)})`;
}

/** Colour ramp of a flower from its accent: deep shadow → body → pale edge → near-white tip. */
export function flowerPalette(accentHex: string): { deep: Rgb; body: Rgb; bright: Rgb; pale: Rgb; tip: Rgb; stamen: Rgb } {
  const a = hexRgb(accentHex);
  const black: Rgb = { r: 4, g: 6, b: 24 };
  const white: Rgb = { r: 246, g: 244, b: 255 };
  return {
    deep: mix(a, black, 0.7),
    body: a,
    bright: mix(a, white, 0.12),
    pale: mix(a, white, 0.62),
    tip: mix(a, white, 0.88),
    stamen: mix(a, { r: 200, g: 170, b: 255 }, 0.7),
  };
}

const SPRITES = new Map<string, HTMLCanvasElement>();

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Sprite size bucket: powers of 1.25 so resizing the frame rarely re-renders. */
export function flowerSpriteBucket(px: number): number {
  const p = Math.max(64, Math.min(1400, px));
  return Math.round(Math.pow(1.25, Math.ceil(Math.log(p) / Math.log(1.25))));
}

/**
 * The flower sprite: a square canvas, flower centred, diameter ≈ 0.86 of the side (the rest is
 * room for the warp). `seed` varies extra flowers.
 */
export function getFlowerSprite(kind: IlhamFxFlowerKind, accentHex: string, sizePx: number, seed = 0): HTMLCanvasElement | null {
  const side = flowerSpriteBucket(sizePx / 0.86);
  const key = `${kind}|${accentHex}|${side}|${seed}`;
  const hit = SPRITES.get(key);
  if (hit) return hit;
  const c = makeCanvas(side, side);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.translate(side / 2, side / 2);
  const R = side * 0.43;
  if (kind === 'lotus') drawLotus(ctx, R, accentHex, seed);
  else drawLily(ctx, R, accentHex, seed);
  if (SPRITES.size > 24) {
    const first = SPRITES.keys().next().value;
    if (first !== undefined) SPRITES.delete(first);
  }
  SPRITES.set(key, c);
  return c;
}

// ---------------------------------------------------------------------------------------------
// Lily
// ---------------------------------------------------------------------------------------------

/** One lily petal along +y (base at origin, tip at (tipBend*len, len)). */
function lilyPetalPath(ctx: CanvasRenderingContext2D, len: number, wid: number, tipBend: number) {
  const tipX = tipBend * len;
  ctx.beginPath();
  ctx.moveTo(0, len * 0.02);
  ctx.bezierCurveTo(-wid * 0.62, len * 0.12, -wid * 1.08, len * 0.34, -wid * 1.0, len * 0.52);
  ctx.bezierCurveTo(-wid * 0.95, len * 0.7, tipX - wid * 0.3, len * 0.88, tipX, len);
  ctx.bezierCurveTo(tipX + wid * 0.26, len * 0.87, wid * 0.96, len * 0.69, wid * 1.0, len * 0.5);
  ctx.bezierCurveTo(wid * 1.06, len * 0.32, wid * 0.58, len * 0.12, 0, len * 0.02);
  ctx.closePath();
}

function drawLily(ctx: CanvasRenderingContext2D, R: number, accent: string, seed: number) {
  const pal = flowerPalette(accent);
  const petals = 5;
  // Back-to-front order so the overlaps look like the reference (top petal behind the side ones).
  const order = [0, 2, 3, 1, 4];
  const base = -Math.PI / 2;
  // Soft dark halo under the whole flower (depth against the background).
  const halo = ctx.createRadialGradient(0, 0, R * 0.05, 0, 0, R * 1.05);
  halo.addColorStop(0, css(pal.deep, 0.55));
  halo.addColorStop(1, css(pal.deep, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, R * 1.05, 0, Math.PI * 2);
  ctx.fill();

  for (const k of order) {
    const h1 = fxHash(seed * 31 + k, 11);
    const h2 = fxHash(seed * 31 + k, 12);
    const h3 = fxHash(seed * 31 + k, 13);
    const ang = base + (k * Math.PI * 2) / petals + (h1 - 0.5) * 0.12;
    const len = R * (0.98 + h2 * 0.06);
    const wid = R * (0.33 + h3 * 0.04);
    const bend = (h1 - 0.5) * 0.12;
    ctx.save();
    ctx.rotate(ang - Math.PI / 2);

    // Drop shadow of the petal onto the ones behind (a little darker underside).
    ctx.save();
    ctx.translate(R * 0.012, R * 0.02);
    lilyPetalPath(ctx, len, wid, bend);
    ctx.fillStyle = css(pal.deep, 0.5);
    ctx.fill();
    ctx.restore();

    lilyPetalPath(ctx, len, wid, bend);
    // Body: deep at the throat → saturated → pale → near white tip.
    const g = ctx.createLinearGradient(0, 0, bend * len, len);
    g.addColorStop(0, css(pal.deep));
    g.addColorStop(0.14, css(mix(pal.deep, pal.body, 0.55)));
    g.addColorStop(0.32, css(pal.body));
    g.addColorStop(0.62, css(pal.body));
    g.addColorStop(0.84, css(pal.bright));
    g.addColorStop(1, css(mix(pal.bright, pal.pale, 0.7)));
    ctx.fillStyle = g;
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Curved petal: the outer flank catches the light (pale lavender sheen), the inner flank and
    // the crease along the midrib fall into shadow, as on the reference's lily.
    const sideL = ctx.createLinearGradient(-wid, 0, wid, 0);
    sideL.addColorStop(0, css(pal.tip, 0.72));
    sideL.addColorStop(0.22, css(pal.pale, 0.28));
    sideL.addColorStop(0.46, css(pal.body, 0));
    sideL.addColorStop(0.52, css(pal.deep, 0.32));
    sideL.addColorStop(0.62, css(pal.deep, 0.12));
    sideL.addColorStop(0.9, css(pal.body, 0));
    sideL.addColorStop(1, css(pal.pale, 0.35));
    ctx.fillStyle = sideL;
    ctx.fillRect(-wid * 1.2, 0, wid * 2.4, len * 1.05);
    // Broad soft sheen towards the tip on the lit flank.
    const gl = ctx.createRadialGradient(-wid * 0.5, len * 0.72, 0, -wid * 0.5, len * 0.72, wid * 1.15);
    gl.addColorStop(0, css(pal.tip, 0.5));
    gl.addColorStop(0.6, css(pal.pale, 0.15));
    gl.addColorStop(1, css(pal.pale, 0));
    ctx.fillStyle = gl;
    ctx.fillRect(-wid * 1.2, 0, wid * 2.4, len * 1.05);
    // Shadow where the petal leaves the throat.
    const throatShade = ctx.createLinearGradient(0, 0, 0, len * 0.45);
    throatShade.addColorStop(0, css(pal.deep, 0.85));
    throatShade.addColorStop(1, css(pal.deep, 0));
    ctx.fillStyle = throatShade;
    ctx.fillRect(-wid * 1.2, 0, wid * 2.4, len * 0.45);

    // Midrib and veins.
    ctx.lineCap = 'round';
    ctx.strokeStyle = css(pal.deep, 0.18);
    ctx.lineWidth = Math.max(1, R * 0.01);
    ctx.beginPath();
    ctx.moveTo(0, len * 0.12);
    ctx.quadraticCurveTo(bend * len * 0.4, len * 0.55, bend * len * 0.9, len * 0.92);
    ctx.stroke();
    ctx.strokeStyle = css(pal.pale, 0.22);
    ctx.lineWidth = Math.max(0.7, R * 0.004);
    for (let v = 1; v <= 4; v++) {
      for (const sgn of [-1, 1]) {
        const off = sgn * wid * (0.16 * v);
        ctx.beginPath();
        ctx.moveTo(off * 0.2, len * 0.18);
        ctx.quadraticCurveTo(off * 0.9, len * 0.5, off * 0.75 + bend * len * 0.6, len * (0.86 - v * 0.05));
        ctx.stroke();
      }
    }
    // Speckles (dark freckles) on the middle of the petal, and white dew glints.
    for (let d = 0; d < 18; d++) {
      const u = fxHash(seed * 97 + k * 13 + d, 21);
      const v = fxHash(seed * 97 + k * 13 + d, 22);
      const y = len * (0.25 + v * 0.55);
      const x = (u - 0.5) * wid * 1.3 * (1 - Math.abs(v - 0.4));
      const r = R * (0.004 + fxHash(d, k, 23) * 0.006);
      ctx.fillStyle = css(pal.deep, 0.55);
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.6, r, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let d = 0; d < 14; d++) {
      const u = fxHash(seed * 53 + k * 7 + d, 31);
      const v = fxHash(seed * 53 + k * 7 + d, 32);
      const y = len * (0.3 + v * 0.62);
      const x = (u - 0.5) * wid * 1.5 * (1 - v * 0.6);
      const r = R * (0.004 + fxHash(d, k, 33) * 0.007);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Bright rim (the glowing edge of every petal in the reference).
    lilyPetalPath(ctx, len, wid, bend);
    ctx.strokeStyle = css(pal.tip, 0.5);
    ctx.lineWidth = Math.max(1, R * 0.007);
    ctx.stroke();
    ctx.restore();
  }

  // Throat: deep centre with a soft gradient into the petals.
  const throat = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.4);
  throat.addColorStop(0, css(pal.deep, 1));
  throat.addColorStop(0.45, css(pal.deep, 0.6));
  throat.addColorStop(1, css(pal.deep, 0));
  ctx.fillStyle = throat;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.4, 0, Math.PI * 2);
  ctx.fill();

  // Stamens: six curved filaments with anthers, and a longer pistil.
  ctx.lineCap = 'round';
  for (let s = 0; s < 7; s++) {
    const pistil = s === 6;
    const a = -Math.PI / 2 + (s - 3) * 0.33 + (fxHash(seed, s, 41) - 0.5) * 0.25 + (pistil ? 0.05 : 0);
    const L = R * (pistil ? 0.4 : 0.26 + fxHash(seed, s, 42) * 0.1);
    const ex = Math.cos(a) * L;
    const ey = Math.sin(a) * L;
    const cx = Math.cos(a + 0.35) * L * 0.55;
    const cy = Math.sin(a + 0.35) * L * 0.55;
    ctx.strokeStyle = css(pal.stamen, 0.9);
    ctx.lineWidth = Math.max(1, R * (pistil ? 0.016 : 0.013));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
    ctx.fillStyle = pistil ? css(mix(pal.stamen, pal.tip, 0.5)) : css(mix(pal.stamen, pal.tip, 0.25));
    ctx.beginPath();
    ctx.ellipse(ex, ey, R * (pistil ? 0.026 : 0.038), R * (pistil ? 0.026 : 0.016), a + Math.PI / 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------------------------
// Lotus
// ---------------------------------------------------------------------------------------------

/** A lotus petal along −y (base at origin, tip up). */
function lotusPetalPath(ctx: CanvasRenderingContext2D, len: number, wid: number) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-wid * 0.95, -len * 0.08, -wid * 1.08, -len * 0.5, -wid * 0.62, -len * 0.76);
  ctx.quadraticCurveTo(-wid * 0.22, -len * 0.93, 0, -len);
  ctx.quadraticCurveTo(wid * 0.22, -len * 0.93, wid * 0.62, -len * 0.76);
  ctx.bezierCurveTo(wid * 1.08, -len * 0.5, wid * 0.95, -len * 0.08, 0, 0);
  ctx.closePath();
}

function drawLotusPetal(ctx: CanvasRenderingContext2D, len: number, wid: number, tint: Rgb, alpha: number, seed: number) {
  // Glass petal: a faint milky body, a brighter rim and tip, fine veins and one bright edge line.
  lotusPetalPath(ctx, len, wid);
  const g = ctx.createLinearGradient(0, 0, 0, -len);
  g.addColorStop(0, css(mix(tint, { r: 255, g: 222, b: 180 }, 0.4), alpha * 0.75));
  g.addColorStop(0.45, css(mix(tint, { r: 150, g: 155, b: 165 }, 0.45), alpha * 0.35));
  g.addColorStop(0.85, css(mix(tint, { r: 255, g: 255, b: 255 }, 0.6), alpha * 0.55));
  g.addColorStop(1, css({ r: 255, g: 255, b: 255 }, alpha * 0.85));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const s = ctx.createLinearGradient(-wid, 0, wid, 0);
  s.addColorStop(0, 'rgba(255,255,255,0.55)');
  s.addColorStop(0.18, 'rgba(255,255,255,0.0)');
  s.addColorStop(0.5, 'rgba(255,255,255,0.08)');
  s.addColorStop(0.82, 'rgba(255,255,255,0.0)');
  s.addColorStop(1, 'rgba(255,255,255,0.5)');
  ctx.fillStyle = s;
  ctx.fillRect(-wid * 1.2, -len * 1.05, wid * 2.4, len * 1.1);
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = Math.max(0.6, len * 0.005);
  for (let v = -2; v <= 2; v++) {
    ctx.beginPath();
    ctx.moveTo(v * wid * 0.05, -len * 0.04);
    ctx.quadraticCurveTo(v * wid * 0.34, -len * 0.5, v * wid * 0.12, -len * (0.9 - Math.abs(v) * 0.05));
    ctx.stroke();
  }
  void seed;
  ctx.restore();
  lotusPetalPath(ctx, len, wid);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = Math.max(1, len * 0.011);
  ctx.stroke();
}

/** A translucent leaf outline with a midrib and side veins (the lotus reference's glass leaves). */
function drawGlassLeaf(ctx: CanvasRenderingContext2D, len: number, wid: number, seed: number) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-wid, len * 0.2, -wid * 0.9, len * 0.75, 0, len);
  ctx.bezierCurveTo(wid * 0.9, len * 0.75, wid, len * 0.2, 0, 0);
  ctx.closePath();
  ctx.fillStyle = 'rgba(20,22,26,0.45)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245,248,255,0.8)';
  ctx.lineWidth = Math.max(1, len * 0.012);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(245,248,255,0.55)';
  ctx.lineWidth = Math.max(0.8, len * 0.008);
  ctx.beginPath();
  ctx.moveTo(0, len * 0.02);
  ctx.lineTo(0, len * 0.96);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.6, len * 0.005);
  for (let i = 1; i <= 6; i++) {
    const y = len * (0.1 + i * 0.12);
    const span = wid * Math.sin((Math.PI * (y / len)) * 0.95) * 0.85;
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(sgn * span * 0.5, y + len * 0.03, sgn * span, y + len * (0.09 + fxHash(seed, i, sgn) * 0.03));
      ctx.stroke();
      // fine branching
      ctx.beginPath();
      ctx.moveTo(sgn * span * 0.5, y + len * 0.025);
      ctx.lineTo(sgn * span * 0.62, y + len * 0.075);
      ctx.stroke();
    }
  }
}

function drawLotus(ctx: CanvasRenderingContext2D, R: number, accent: string, seed: number) {
  const tint = mix(hexRgb(accent), { r: 255, g: 255, b: 255 }, 0.82);
  // Glass leaves below and to the sides.
  ctx.save();
  ctx.translate(0, R * 0.22);
  const leaves: Array<[number, number, number]> = [
    [1.15, 0.78, 0.3],
    [-1.15, 0.76, 0.3],
    [0.55, 0.72, 0.28],
    [-0.5, 0.7, 0.28],
    [0.05, 0.62, 0.24],
  ];
  leaves.forEach(([ang, l, w], i) => {
    ctx.save();
    ctx.rotate(ang);
    drawGlassLeaf(ctx, R * l, R * w, seed * 7 + i);
    ctx.restore();
  });
  ctx.restore();

  // Back glow (the warm luminous core of the reference).
  const glow = ctx.createRadialGradient(0, -R * 0.05, 0, 0, -R * 0.05, R * 0.75);
  glow.addColorStop(0, 'rgba(255,245,225,0.14)');
  glow.addColorStop(1, 'rgba(255,245,225,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, -R * 0.05, R * 0.75, 0, Math.PI * 2);
  ctx.fill();

  const baseY = R * 0.28;
  ctx.save();
  ctx.translate(0, baseY);
  // Outer ring: wide petals fanned low; middle ring: upright cup; inner ring: small, warm.
  const rings: Array<{ n: number; spread: number; len: number; wid: number; alpha: number; warm: number }> = [
    { n: 6, spread: 1.25, len: 0.86, wid: 0.25, alpha: 0.8, warm: 0.05 },
    { n: 5, spread: 0.85, len: 0.84, wid: 0.25, alpha: 0.88, warm: 0.12 },
    { n: 3, spread: 0.42, len: 0.7, wid: 0.24, alpha: 0.95, warm: 0.25 },
  ];
  rings.forEach((ring, ri) => {
    // draw sides first, centre last (front)
    const idx = Array.from({ length: ring.n }, (_, i) => i).sort(
      (a, b) => Math.abs(b - (ring.n - 1) / 2) - Math.abs(a - (ring.n - 1) / 2)
    );
    for (const i of idx) {
      const u = ring.n === 1 ? 0 : i / (ring.n - 1) - 0.5;
      const ang = u * 2 * ring.spread + (fxHash(seed, ri, i) - 0.5) * 0.06;
      const len = R * ring.len * (1 - Math.abs(u) * 0.18) * (0.96 + fxHash(seed, ri, i + 50) * 0.08);
      ctx.save();
      ctx.rotate(ang);
      ctx.scale(1, 1 - Math.abs(u) * 0.15);
      drawLotusPetal(ctx, len, R * ring.wid, mix(tint, { r: 255, g: 220, b: 190 }, ring.warm), ring.alpha, seed + ri * 10 + i);
      ctx.restore();
    }
  });
  // Golden seed pod glow at the heart.
  const pod = ctx.createRadialGradient(0, -R * 0.3, 0, 0, -R * 0.3, R * 0.14);
  pod.addColorStop(0, 'rgba(255,214,120,0.95)');
  pod.addColorStop(0.5, 'rgba(255,190,110,0.55)');
  pod.addColorStop(1, 'rgba(255,190,110,0)');
  ctx.fillStyle = pod;
  ctx.beginPath();
  ctx.arc(0, -R * 0.3, R * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
