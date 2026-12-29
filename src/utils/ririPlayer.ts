/**
 * "riri v1" artwork: the photo-real CD players, the spinning disc and the light over it.
 *
 * Each realistic player (discman, crystal, jewel, deck) is one photographic body layer (generated,
 * keyed to transparency, with a baked soft contact shadow; WebP, ~50-120 KB, loaded only when that
 * player is picked), an optional clamp / puck layer that turns with the disc, and a procedural glass
 * layer (lid or case: specular bands, edge glints, dust, a fingerprint). The disc is drawn in code
 * with real CD proportions: clear centre with the stacking ring, mirror band, the user's picture
 * printed as the label, a mirrored data edge, and a turning metallic shimmer; the diffraction rainbow
 * is a separate light layer screened over it. 'classic' is the original drawn player (ririClassic.ts).
 *
 * Everything is graded with the tint once and cached, so a frame only composites a few bitmaps.
 * While a body image is still loading the player is simply not drawn (lyrics keep rendering, never
 * a black frame); a 'cadence-art-ready' window event asks the preview to redraw when it arrives.
 * No brand logos or brand text.
 */
import type { RiriPlayerStyle, RiriSettings, RiriTint } from '../types/studio';
import { RIRI_REAL_PLAYERS, ririPlayerGeometry, type Box, type RiriPlayerGeometry, type RiriRealPlayer } from './ririStyle';
import { circle, makeCanvas, postProcess, rng, smallBlur, type AnyCanvas, type Ctx } from './ririDraw';
import { DISC_R, drawDisc, drawSheen, TAU } from './ririCaseKit';
import { getRiriClassicArt, getRiriClassicDisc, preloadRiriClassic } from './ririClassic';

export type { AnyCanvas } from './ririDraw';
export { getRiriOrnament, type RiriOrnamentArt } from './ririOrnaments';

/** Cached procedural art is drawn at this many pixels per output pixel. */
export const RIRI_ART_OVERSAMPLE = 2;

// ---- Tint lookup tables -----------------------------------------------------------------------

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

/** Piecewise-linear luma -> colour ramp. */
function ramp(stops: Array<[number, RGB]>): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let j = 0;
    while (j < stops.length - 2 && v > stops[j + 1][0]) j++;
    const [a, ca] = stops[j];
    const [b, cb] = stops[j + 1];
    const k = Math.max(0, Math.min(1, (v - a) / Math.max(1e-6, b - a)));
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * k;
  }
  return lut;
}

/**
 * Colour ramp per tint. Purple is sampled on the reference (body 80/44/74, disc 109/93/120,
 * label 216/202/216, edges near white with a lilac cast); gold/sepia on clip 2; mono on clip 3.
 * 'none' returns null (keep the art neutral and the photo in its own colours).
 */
export function tintRamp(tint: RiriTint, custom = '#B07CC6'): Uint8ClampedArray | null {
  switch (tint) {
    case 'purple':
      return ramp([
        [0, [0, 0, 0]],
        [0.1, [16, 5, 16]],
        [0.2, [52, 22, 50]],
        [0.3, [78, 40, 72]],
        [0.45, [110, 92, 122]],
        [0.75, [196, 176, 204]],
        [0.9, [232, 220, 236]],
        [1, [252, 246, 255]],
      ]);
    case 'gold':
      return ramp([
        [0, [0, 0, 0]],
        [0.14, [34, 18, 4]],
        [0.32, [96, 58, 16]],
        [0.52, [176, 118, 48]],
        [0.75, [232, 186, 112]],
        [0.9, [250, 226, 176]],
        [1, [255, 250, 236]],
      ]);
    case 'mono-red':
      // clip 3: dark clear plastic, bright edges, white hub
      return ramp([
        [0, [0, 0, 0]],
        [0.25, [16, 16, 16]],
        [0.5, [104, 104, 104]],
        [0.8, [226, 226, 226]],
        [1, [255, 255, 255]],
      ]);
    case 'custom': {
      const c = hexToRgb(custom);
      const dark: RGB = [c[0] * 0.35, c[1] * 0.35, c[2] * 0.35];
      const light: RGB = [c[0] + (255 - c[0]) * 0.8, c[1] + (255 - c[1]) * 0.8, c[2] + (255 - c[2]) * 0.8];
      return ramp([
        [0, [0, 0, 0]],
        [0.3, dark],
        [0.55, c],
        [0.85, light],
        [1, [255, 255, 255]],
      ]);
    }
    default:
      return null;
  }
}

/** Grades a canvas in place: luma through the ramp (alpha kept). */
export function applyRamp(c: AnyCanvas, lut: Uint8ClampedArray | null, contrast = 0) {
  const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!ctx) return;
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, c.width, c.height);
  } catch {
    return;
  }
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (contrast) y = Math.max(0, Math.min(255, (y - 128) * (1 + contrast) + 128));
    if (lut) {
      const k = Math.round(y) * 3;
      d[i] = lut[k];
      d[i + 1] = lut[k + 1];
      d[i + 2] = lut[k + 2];
    } else if (contrast) {
      const g = y / Math.max(1, 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = Math.min(255, d[i] * g);
      d[i + 1] = Math.min(255, d[i + 1] * g);
      d[i + 2] = Math.min(255, d[i + 2] * g);
    }
  }
  ctx.putImageData(img, 0, 0);
}



// ---- Photographic layers ------------------------------------------------------------------------

const ASSET_URLS: Record<RiriRealPlayer, { body: string; hub: string | null }> = {
  discman: {
    body: new URL('../assets/riri/discman_body.webp', import.meta.url).href,
    hub: new URL('../assets/riri/discman_hub.webp', import.meta.url).href,
  },
  crystal: { body: new URL('../assets/riri/crystal_body.webp', import.meta.url).href, hub: null },
  jewel: { body: new URL('../assets/riri/jewel_body.webp', import.meta.url).href, hub: null },
  deck: {
    body: new URL('../assets/riri/deck_body.webp', import.meta.url).href,
    hub: new URL('../assets/riri/deck_hub.webp', import.meta.url).href,
  },
};

interface LoadState {
  img: HTMLImageElement | null;
  ready: boolean;
  failed: boolean;
  promise: Promise<void>;
}
const images = new Map<string, LoadState>();

function loadImage(url: string): LoadState {
  const hit = images.get(url);
  if (hit) return hit;
  const st: LoadState = { img: null, ready: false, failed: false, promise: Promise.resolve() };
  if (typeof Image === 'undefined') {
    st.failed = true;
    images.set(url, st);
    return st;
  }
  const img = new Image();
  img.decoding = 'async';
  st.img = img;
  st.promise = new Promise<void>((resolve) => {
    img.onload = () => {
      st.ready = true;
      resolve();
      try {
        window.dispatchEvent(new Event('cadence-art-ready'));
      } catch {
        /* ignore */
      }
    };
    img.onerror = () => {
      st.failed = true;
      resolve();
    };
  });
  img.src = url;
  images.set(url, st);
  return st;
}

export function isRealPlayer(p: RiriPlayerStyle): p is RiriRealPlayer {
  return p in RIRI_REAL_PLAYERS;
}

/** Starts loading a player's images (only that player's); resolves when they are usable. */
export function preloadRiriPlayer(player: RiriPlayerStyle): Promise<void> {
  if (!isRealPlayer(player)) return preloadRiriClassic();
  const u = ASSET_URLS[player];
  const jobs = [loadImage(u.body).promise];
  if (u.hub) jobs.push(loadImage(u.hub).promise);
  return Promise.all(jobs).then(() => undefined);
}

// ---- Player art ---------------------------------------------------------------------------------

export interface RiriPlayerArt {
  geo: RiriPlayerGeometry;
  /** Body (drawn at geo.image). */
  back: AnyCanvas;
  /** Glass over the disc (drawn at `frontBox`), or null. */
  front: AnyCanvas | null;
  frontBox: Box;
  /** Clamp / puck turning with the disc (drawn at geo.hub), or null. */
  hub: AnyCanvas | null;
  /** Small blurred copy of the body (camera-glow bloom). */
  glow: AnyCanvas | null;
  /** Pixels per design px of the procedural bitmaps. */
  k: number;
}

const artCache = new Map<string, RiriPlayerArt>();

function tintKey(s: Pick<RiriSettings, 'tint' | 'tintColor'>) {
  return s.tint === 'custom' ? `custom:${s.tintColor}` : s.tint;
}

/** Quantised bitmap scale so tiny camera / resize changes never redraw. */
export function artScale(pxPerDesign: number): number {
  return Math.max(0.25, Math.min(2, Math.ceil(pxPerDesign * 8) / 8));
}

/** A copy of an image on a canvas, graded with the tint. */
function gradedCopy(img: HTMLImageElement, lut: Uint8ClampedArray | null): AnyCanvas | null {
  const c = makeCanvas(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const ctx = c?.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!c || !ctx) return null;
  ctx.drawImage(img, 0, 0);
  if (lut) applyRamp(c, lut);
  return c;
}

/** Soft blob (fingerprint / smudge) made of faint concentric ridges. */
function fingerprint(ctx: Ctx, x: number, y: number, r: number, rot: number, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, 1.35);
  for (let i = 3; i < r; i += 2.2) {
    ctx.beginPath();
    ctx.ellipse(0, 0, i, i * 0.92, 0, 0.3, TAU - 0.2);
    ctx.strokeStyle = `rgba(255,255,255,${(alpha * (1 - i / r)).toFixed(3)})`;
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Glass layer: a clear lid over the disc ('lid', a circle a little larger than the disc) or the
 * lid of a jewel case ('case', the whole body). Specular bands from the upper-left light, a bright
 * edge glint and a darker opposite edge (refraction), fine dust, a scratch or two and a fingerprint.
 */
function drawGlass(ctx: Ctx, kind: 'lid' | 'case', geo: RiriPlayerGeometry, seed: number) {
  const r = rng(seed);
  const { cx, cy } = geo.disc;
  const R = kind === 'lid' ? geo.disc.r * 1.035 : 0;
  const b = geo.body;
  const inset = kind === 'case' ? 6 : 0;
  const clip = () => {
    ctx.beginPath();
    if (kind === 'lid') ctx.arc(cx, cy, R, 0, TAU);
    else ctx.rect(b.x + inset, b.y + inset, b.w - 2 * inset, b.h - 2 * inset);
  };
  const ext = kind === 'lid' ? { x: cx - R, y: cy - R, w: 2 * R, h: 2 * R } : { x: b.x, y: b.y, w: b.w, h: b.h };
  ctx.save();
  clip();
  ctx.clip();
  // broad soft glare + one crisp streak, diagonal from the upper left
  const diag = (pos: number, width: number, a: number) => {
    const L = Math.hypot(ext.w, ext.h);
    const x0 = ext.x + ext.w * pos;
    const gr = ctx.createLinearGradient(x0 - width, ext.y, x0 + width, ext.y + width * 0.6);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, `rgba(255,255,255,${a})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.translate(x0, ext.y + ext.h / 2);
    ctx.rotate(0.62);
    ctx.translate(-x0, -(ext.y + ext.h / 2));
    ctx.fillStyle = gr;
    ctx.fillRect(x0 - width, ext.y - L, 2 * width, 3 * L);
    ctx.restore();
  };
  diag(0.22, ext.w * 0.16, 0.075);
  diag(0.36, ext.w * 0.025, 0.11);
  diag(0.78, ext.w * 0.06, 0.035);
  // light pooling toward the lit corner
  const pool = ctx.createRadialGradient(ext.x + ext.w * 0.12, ext.y + ext.h * 0.1, 0, ext.x + ext.w * 0.12, ext.y + ext.h * 0.1, ext.w * 0.7);
  pool.addColorStop(0, 'rgba(255,255,255,0.07)');
  pool.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = pool;
  ctx.fillRect(ext.x, ext.y, ext.w, ext.h);
  // dust and micro scratches
  for (let i = 0; i < 140; i++) {
    const x = ext.x + r() * ext.w;
    const y = ext.y + r() * ext.h;
    ctx.fillStyle = `rgba(255,255,255,${(0.08 + r() * 0.22).toFixed(3)})`;
    const s = 0.5 + r() * 1.1;
    ctx.fillRect(x, y, s, s);
  }
  for (let i = 0; i < 7; i++) {
    const x = ext.x + r() * ext.w;
    const y = ext.y + r() * ext.h;
    const a = r() * Math.PI;
    const l = 10 + r() * 40;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 3, y + Math.sin(a) * l * 0.5 - 3, x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.strokeStyle = `rgba(255,255,255,${(0.05 + r() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
  fingerprint(ctx, ext.x + ext.w * 0.7, ext.y + ext.h * 0.28, ext.w * 0.05, 0.5, 0.06);
  ctx.restore();
  // edges: bright glint on the lit side, dark refraction band opposite
  if (kind === 'lid') {
    ctx.lineCap = 'round';
    const arc = (a0: number, a1: number, color: string, lw: number, rr = R - 1) => {
      ctx.beginPath();
      ctx.arc(cx, cy, rr, a0, a1);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.stroke();
    };
    arc(Math.PI * 1.05, Math.PI * 1.45, 'rgba(255,255,255,0.55)', 1.6);
    arc(Math.PI * 1.15, Math.PI * 1.32, 'rgba(255,255,255,0.85)', 1);
    arc(Math.PI * 0.05, Math.PI * 0.45, 'rgba(0,0,0,0.35)', 3, R - 2);
    arc(0, TAU, 'rgba(255,255,255,0.12)', 0.8, R - 0.5);
  } else {
    const e = (x0: number, y0: number, x1: number, y1: number, color: string, lw: number) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.stroke();
    };
    e(b.x + 8, b.y + 4, b.x + b.w * 0.75, b.y + 4, 'rgba(255,255,255,0.35)', 1.2);
    e(b.x + 4, b.y + 8, b.x + 4, b.y + b.h * 0.7, 'rgba(255,255,255,0.22)', 1);
    e(b.x + b.w - 4, b.y + b.h * 0.3, b.x + b.w - 4, b.y + b.h - 6, 'rgba(0,0,0,0.25)', 2);
  }
}

/**
 * The player bitmaps for a style. Returns null while a photographic body is still loading (the
 * player is then left out of the frame for a moment; the lyrics keep drawing).
 */
export function getRiriPlayerArt(
  player: RiriPlayerStyle,
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  pxPerDesign: number
): RiriPlayerArt | null {
  const k = artScale(pxPerDesign);
  const key = `${player}|${tintKey(s)}|${k}`;
  const hit = artCache.get(key);
  if (hit) return hit;
  const geo = ririPlayerGeometry(player);
  let art: RiriPlayerArt | null = null;
  if (!isRealPlayer(player)) {
    const c = getRiriClassicArt(s, pxPerDesign);
    if (!c) return null;
    art = { geo, back: c.back, front: c.front, frontBox: c.frontBox, hub: null, glow: smallBlur(c.back, 8), k: c.k };
  } else {
    const spec = RIRI_REAL_PLAYERS[player];
    const urls = ASSET_URLS[player];
    const body = loadImage(urls.body);
    const hubImg = urls.hub ? loadImage(urls.hub) : null;
    if (!body.ready || (hubImg && !hubImg.ready && !hubImg.failed)) return null;
    const lut = tintRamp(s.tint, s.tintColor);
    const back = body.img ? gradedCopy(body.img, lut) : null;
    if (!back) return null;
    // the LED keyed out with the green screen: light it again (green when untinted)
    if (spec.led) {
      const bctx = back.getContext('2d') as Ctx;
      const [lx, ly] = [spec.led[0] + spec.pad, spec.led[1] + spec.pad];
      const col = s.tint === 'none' ? '90,255,140' : s.tint === 'mono-red' ? '255,40,40' : '255,240,255';
      const lg = bctx.createRadialGradient(lx, ly, 0, lx, ly, 9);
      lg.addColorStop(0, `rgba(${col},1)`);
      lg.addColorStop(0.45, `rgba(${col},0.55)`);
      lg.addColorStop(1, `rgba(${col},0)`);
      bctx.fillStyle = lg;
      bctx.fillRect(lx - 9, ly - 9, 18, 18);
    }
    const hub = hubImg?.ready && hubImg.img ? gradedCopy(hubImg.img, lut) : null;
    let front: AnyCanvas | null = null;
    const frontBox = spec.glass === 'case' ? geo.body : { x: geo.disc.cx - geo.disc.r * 1.05, y: geo.disc.cy - geo.disc.r * 1.05, w: geo.disc.r * 2.1, h: geo.disc.r * 2.1 };
    if (spec.glass !== 'none') {
      front = makeCanvas(frontBox.w * k, frontBox.h * k);
      const fctx = front?.getContext('2d') as Ctx | null;
      if (front && fctx) {
        fctx.setTransform(k, 0, 0, k, -frontBox.x * k, -frontBox.y * k);
        drawGlass(fctx, spec.glass, geo, player.length * 7);
      }
    }
    art = { geo, back, front, frontBox, hub, glow: smallBlur(back, 4), k };
  }
  if (artCache.size > 8) artCache.delete(artCache.keys().next().value as string);
  artCache.set(key, art);
  return art;
}

// ---- Disc ---------------------------------------------------------------------------------------

export interface RiriDiscSource {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

const discCache = new Map<string, AnyCanvas>();
/** Radius of the printed label and of the mirrored data edge outside it (disc units, R = 292). */
const PRINT_OUT = 281;

/** Silver data surface with a metallic shimmer that turns with the disc (disc-local, R = 292). */
function dataSurface(ctx: Ctx, r0: number, r1: number, seed: number) {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, TAU);
  ctx.arc(0, 0, r0, 0, TAU, true);
  ctx.clip('evenodd');
  const rad = ctx.createRadialGradient(0, 0, r0, 0, 0, r1);
  rad.addColorStop(0, '#8f949c');
  rad.addColorStop(0.5, '#c8ccd2');
  rad.addColorStop(1, '#9aa0a8');
  ctx.fillStyle = rad;
  ctx.fillRect(-r1, -r1, 2 * r1, 2 * r1);
  if (typeof ctx.createConicGradient === 'function') {
    // anisotropic metal: bright and dark sectors (turn with the disc, so the spin reads)
    const cg = ctx.createConicGradient(0.3, 0, 0);
    const stops = [0, 0.09, 0.2, 0.31, 0.43, 0.55, 0.66, 0.78, 0.9, 1];
    stops.forEach((o, i) => cg.addColorStop(o, i % 2 ? 'rgba(20,22,28,0.35)' : 'rgba(255,255,255,0.4)'));
    ctx.fillStyle = cg;
    ctx.fillRect(-r1, -r1, 2 * r1, 2 * r1);
    // faint iridescent tint baked in (hue around the disc)
    const hc = ctx.createConicGradient(1.1, 0, 0);
    for (let i = 0; i <= 12; i++) hc.addColorStop(i / 12, `hsla(${(i * 67) % 360},80%,60%,0.12)`);
    ctx.fillStyle = hc;
    ctx.fillRect(-r1, -r1, 2 * r1, 2 * r1);
  }
  // pressed grooves: fine concentric rings
  for (let rr = r0 + 0.6; rr < r1; rr += 0.9) {
    circle(ctx, 0, 0, rr);
    ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.12).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.14).toFixed(3)})`;
    ctx.lineWidth = 0.45;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The mirror band between the clear clamp area and the label: a real mirror, so mostly the dark
 * room it reflects, with bright and dark sectors (turning with the disc) and fine pressed rings.
 */
function mirrorBand(ctx: Ctx) {
  const r0 = DISC_R.clampOut + 1;
  const r1 = DISC_R.mirrorOut;
  const r = rng(17);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, TAU);
  ctx.arc(0, 0, r0, 0, TAU, true);
  ctx.clip('evenodd');
  const rad = ctx.createRadialGradient(0, 0, r0, 0, 0, r1);
  rad.addColorStop(0, '#2c3036');
  rad.addColorStop(0.45, '#6d737c');
  rad.addColorStop(0.8, '#3d4249');
  rad.addColorStop(1, '#8a9099');
  ctx.fillStyle = rad;
  ctx.fillRect(-r1, -r1, 2 * r1, 2 * r1);
  if (typeof ctx.createConicGradient === 'function') {
    const cg = ctx.createConicGradient(-0.8, 0, 0);
    const st: Array<[number, string]> = [
      [0, 'rgba(255,255,255,0.55)'], [0.06, 'rgba(255,255,255,0.05)'], [0.22, 'rgba(0,0,0,0.35)'], [0.38, 'rgba(255,255,255,0.12)'],
      [0.5, 'rgba(255,255,255,0.45)'], [0.57, 'rgba(255,255,255,0.04)'], [0.74, 'rgba(0,0,0,0.4)'], [0.9, 'rgba(255,255,255,0.1)'], [1, 'rgba(255,255,255,0.55)'],
    ];
    for (const [o, c] of st) cg.addColorStop(o, c);
    ctx.fillStyle = cg;
    ctx.fillRect(-r1, -r1, 2 * r1, 2 * r1);
  }
  for (let rr = r0; rr < r1; rr += 1.1) {
    circle(ctx, 0, 0, rr);
    ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.2).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.16).toFixed(3)})`;
    ctx.lineWidth = 0.55;
    ctx.stroke();
  }
  ctx.restore();
  for (const [rr, col, lw] of [
    [r1, 'rgba(255,255,255,0.5)', 0.9],
    [r0, 'rgba(255,255,255,0.35)', 0.8],
  ] as Array<[number, string, number]>) {
    circle(ctx, 0, 0, rr);
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/**
 * The disc bitmap (unrotated, disc-local, drawn at 2 x `discR` design px): real CD proportions,
 * the user's picture printed as the label, a mirrored data edge, the clear centre (the player's
 * spindle / tray shows through it). Classic draws the original disc instead.
 */
export function getRiriDisc(
  src: RiriDiscSource | null,
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  pxPerDesign: number,
  player: RiriPlayerStyle = 'discman'
): AnyCanvas | null {
  if (!isRealPlayer(player)) return getRiriClassicDisc(src, s, pxPerDesign);
  const discR = ririPlayerGeometry(player).disc.r;
  const k = artScale(pxPerDesign) * (discR / DISC_R.rim);
  const key = `${src?.id ?? 'plain'}|${tintKey(s)}|${k.toFixed(3)}`;
  const hit = discCache.get(key);
  if (hit) return hit;
  const R = DISC_R.rim;
  const size = Math.ceil(2 * R * k) + 4;
  const c = makeCanvas(size, size);
  const ctx = c?.getContext('2d') as Ctx | null;
  if (!c || !ctx) return null;
  const lut = tintRamp(s.tint, s.tintColor);
  let pic: AnyCanvas | null = null;
  if (src && src.image.width > 0 && src.image.height > 0) {
    const ps = Math.ceil(2 * PRINT_OUT * k);
    pic = makeCanvas(ps, ps);
    const pctx = pic?.getContext('2d') as Ctx | null;
    if (pic && pctx) {
      const iw = src.image.width;
      const ih = src.image.height;
      const sq = Math.min(iw, ih);
      pctx.imageSmoothingQuality = 'high';
      try {
        pctx.drawImage(src.image, (iw - sq) / 2, (ih - sq) / 2, sq, sq, 0, 0, ps, ps);
      } catch {
        pic = null;
      }
      if (pic) postProcess(pic, { unsharp: 0.7, radiusFrac: 0.006, grain: 4, curve: 0.25, seed: 21 });
    }
  }
  ctx.setTransform(k, 0, 0, k, size / 2, size / 2);
  drawDisc(ctx, {
    R,
    printFrom: DISC_R.mirrorOut,
    clear: [214, 222, 232],
    mirror: false,
    grooves: pic ? 0 : 0.12,
    seed: 5,
    face: (fc) => {
      if (pic) {
        // mirrored data edge beyond the print, then the printed label (satin ink, thin white
        // underprint showing at its edges)
        dataSurface(fc, PRINT_OUT - 1, R, 11);
        fc.save();
        fc.beginPath();
        fc.arc(0, 0, PRINT_OUT, 0, TAU);
        fc.clip();
        fc.drawImage(pic, -PRINT_OUT, -PRINT_OUT, 2 * PRINT_OUT, 2 * PRINT_OUT);
        // satin print: a soft vignette toward the edges
        const v = fc.createRadialGradient(0, 0, DISC_R.mirrorOut, 0, 0, PRINT_OUT);
        v.addColorStop(0, 'rgba(0,0,0,0.18)');
        v.addColorStop(0.25, 'rgba(0,0,0,0)');
        v.addColorStop(0.9, 'rgba(0,0,0,0)');
        v.addColorStop(1, 'rgba(0,0,0,0.22)');
        fc.fillStyle = v;
        fc.fillRect(-PRINT_OUT, -PRINT_OUT, 2 * PRINT_OUT, 2 * PRINT_OUT);
        fc.restore();
        for (const [rr, col, lw] of [
          [PRINT_OUT, 'rgba(255,255,255,0.55)', 0.9],
          [PRINT_OUT + 1.2, 'rgba(0,0,0,0.35)', 0.8],
          [DISC_R.mirrorOut + 0.6, 'rgba(255,255,255,0.5)', 0.9],
        ] as Array<[number, string, number]>) {
          circle(fc, 0, 0, rr);
          fc.strokeStyle = col;
          fc.lineWidth = lw;
          fc.stroke();
        }
      } else {
        dataSurface(fc, DISC_R.mirrorOut, R, 11);
      }
    },
  });
  ctx.setTransform(k, 0, 0, k, size / 2, size / 2);
  mirrorBand(ctx);
  if (lut) applyRamp(c, lut);
  if (pic) {
    pic.width = 1;
    pic.height = 1;
  }
  if (discCache.size > 6) discCache.delete(discCache.keys().next().value as string);
  discCache.set(key, c);
  return c;
}

const discGlowCache = new WeakMap<AnyCanvas, AnyCanvas | null>();

/** Small blurred copy of a disc bitmap (bloom source; rotated with the disc). */
export function getRiriDiscGlow(disc: AnyCanvas): AnyCanvas | null {
  if (discGlowCache.has(disc)) return discGlowCache.get(disc) ?? null;
  const gl = smallBlur(disc, 8);
  discGlowCache.set(disc, gl);
  return gl;
}

// ---- Light over the disc -----------------------------------------------------------------------

const sheenCache = new Map<string, AnyCanvas>();

/**
 * Diffraction rainbow + specular bow-tie of a pressed disc (disc-local, drawn at 2 x disc radius),
 * screened over the disc. The renderer turns it slowly with time, the camera and the spin, so the
 * rainbow slides across the surface while the print turns under it. Null for Classic.
 */
export function getRiriSheen(
  player: RiriPlayerStyle,
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  hasPicture: boolean,
  pxPerDesign: number
): AnyCanvas | null {
  if (!isRealPlayer(player)) return null;
  const discR = ririPlayerGeometry(player).disc.r;
  const k = artScale(pxPerDesign) * (discR / DISC_R.rim) * 0.5; // smooth light: half resolution is plenty
  const key = `${tintKey(s)}|${hasPicture ? 1 : 0}|${k.toFixed(3)}`;
  const hit = sheenCache.get(key);
  if (hit) return hit;
  const R = DISC_R.rim;
  const size = Math.ceil(2 * R * k) + 2;
  const c = makeCanvas(size, size);
  const ctx = c?.getContext('2d') as Ctx | null;
  if (!c || !ctx) return null;
  ctx.setTransform(k, 0, 0, k, size / 2, size / 2);
  const sat = s.tint === 'none' ? 95 : s.tint === 'mono-red' ? 70 : 75;
  drawSheen(ctx, { R, holo: hasPicture ? 0.34 : 0.55, spec: hasPicture ? 0.32 : 0.5, sat, from: hasPicture ? PRINT_OUT - 6 : DISC_R.mirrorOut - 30 });
  if (hasPicture) {
    // a softer rainbow over the printed label too (satin ink still diffracts a little)
    ctx.globalAlpha = 0.45;
    drawSheen(ctx, { R: PRINT_OUT, holo: 0.18, spec: 0.12, sat, from: DISC_R.mirrorOut });
    ctx.globalAlpha = 1;
  }
  if (sheenCache.size > 6) sheenCache.delete(sheenCache.keys().next().value as string);
  sheenCache.set(key, c);
  return c;
}

/** Test hook: drop every cached bitmap. */
export function clearRiriArtCaches() {
  artCache.clear();
  discCache.clear();
  sheenCache.clear();
}
export type { RiriTint };
