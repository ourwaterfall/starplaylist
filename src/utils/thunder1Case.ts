/**
 * thunderclouds v1: the six CD case looks, the disc and the stickers, as cached bitmaps.
 *
 * The looks are sampled from their reference clips (src/assets/thunder/*.webp, the same approach as
 * riri v1): one front bitmap per look covering the case in design space, the disc print annulus
 * transparent so the user's picture shows on the spinning disc, the user's picture printed in that
 * annulus at render time. Brand marks and handle text were inpainted out of the bitmaps. If the
 * bitmaps cannot be loaded, the original procedural drawings (kept below) are used instead: they
 * are drawn in "case local" design px, (0, 0) = the case's top-left corner (THUNDER1_CASE), at
 * `res` bitmap px per design px, with PAD design px of margin on every side.
 *
 * Looks (one per reference clip): smoke (dark grey tray, label sticker with a photo window), frost
 * (light grey tray, warning sticker), gold (amber tray, warning sticker), amethyst (purple tray,
 * thorn wreath round the hub), chrome (black case in a bevelled chrome frame with a barcode strip)
 * and outline (clear case drawn as white double outlines with clips and a barcode label).
 */
import { THUNDER1_CASE, THUNDER1_DISC, THUNDER1_STICKER, type Thunder1Case, type Thunder1Settings } from './thunder1Style';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { ARIAL_NARROW_STACK } from './fonts';
import { caseShapePath, chromeEmboss, drawCaseBevel, drawCaseWear, drawClearLid, drawDiscSurface, drawOrnateCrest } from './cdMaterial';

type Ctx = CanvasRenderingContext2D;

export interface Thunder1DiscSource {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

/** Margin around the case in every bitmap (design px). */
export const THUNDER1_ART_PAD = 70;
const PAD = THUNDER1_ART_PAD;
const W = THUNDER1_CASE.w;
const H = THUNDER1_CASE.h;
/** Disc centre in case-local design px. */
export const T1_DISC_LX = THUNDER1_DISC.cx - THUNDER1_CASE.x;
export const T1_DISC_LY = THUNDER1_DISC.cy - THUNDER1_CASE.y;

/** Bitmap resolution step (bitmap px per design px), rounded so the cache is not rebuilt every frame. */
export function thunder1ArtRes(framePxPerDesign: number): number {
  const r = Math.min(1.25, Math.max(0.25, framePxPerDesign * 1.08));
  return Math.ceil(r * 8) / 8;
}

const cache = new Map<string, ScratchCanvas>();
function cached(key: string, w: number, h: number, draw: (ctx: Ctx) => void): ScratchCanvas | null {
  const hit = cache.get(key);
  if (hit) {
    // refresh LRU order
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const c = newCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  if (!c) return null;
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) return null;
  draw(ctx);
  if (cache.size > 14) cache.delete(cache.keys().next().value as string);
  cache.set(key, c);
  return c;
}

/** Drop cached bitmaps (tests). */
export function clearThunder1Art() {
  cache.clear();
}

// ---- Reference-sampled artwork (the six looks as in the reference clips) --------------------------
//
// Each look's case is a bitmap sampled from its reference clip (src/assets/thunder/front_<look>.webp,
// 750 x 720 design px covering THUNDER1_ART_BOX): tray, frames, crests, holes, stickers, advisory
// badges, barcodes, wear and bevels as in the clip. The disc print annulus is transparent so the
// user's picture shows on the disc; the hub and every static decoration over the annulus stay in
// the bitmap. The label sticker's photo window is see-through, so the spinning disc shows through
// it as in the clip. Each look's own sticker is cut out of the front and drawn as its overlay bitmap
// (the label carries the user's text in its text row, the advisory badge as sampled), so the Sticker
// setting 'none' hides it and the disc shows through. When a bitmap cannot be loaded the procedural
// drawings below are used.

/** Design-space box of the sampled front bitmaps (design px). */
export const THUNDER1_ART_BOX = { x: 1090, y: 160, w: 750, h: 720 };
/** Extra radius around the disc print radius in the sampled disc bitmap (design px). */
const SAMPLED_DISC_PAD = 2;

type Thunder1StickerAsset = 'sticker_label' | 'sticker_advisory_gold' | 'sticker_advisory_frost';

export interface Thunder1LookArt {
  /** Front bitmap box (design px). */
  box: { x: number; y: number; w: number; h: number };
  /** Disc print annulus measured on the clip: centre, outer radius r, hub radius rIn (design px). */
  disc: { cx: number; cy: number; r: number; rIn: number };
  /** Sticker that belongs to the look's artwork. */
  sticker?: {
    kind: 'label' | 'advisory';
    asset: Thunder1StickerAsset;
    box: { x: number; y: number; w: number; h: number };
    /** Corner radius of the card (design px). */
    r: number;
    /** Label card: see-through photo window and the text row (design px). */
    window?: { x: number; y: number; w: number; h: number };
    text?: { x: number; y: number; w: number; h: number };
  };
}

/** Per-look geometry measured on the reference clips (design px). */
export const THUNDER1_LOOK_ART: Record<Thunder1Case, Thunder1LookArt> = {
  smoke: {
    box: THUNDER1_ART_BOX,
    disc: { cx: 1493.65, cy: 514.3, r: 271, rIn: 138 },
    sticker: {
      kind: 'label',
      asset: 'sticker_label',
      box: { x: 1215, y: 445, w: 153, h: 135 },
      r: 8,
      window: { x: 1217, y: 488, w: 149, h: 90 },
      text: { x: 1215, y: 461, w: 152, h: 26 },
    },
  },
  chrome: { box: THUNDER1_ART_BOX, disc: { cx: 1489.59, cy: 519.27, r: 225, rIn: 90 } },
  outline: { box: THUNDER1_ART_BOX, disc: { cx: 1471.58, cy: 524.36, r: 207, rIn: 60 } },
  gold: {
    box: THUNDER1_ART_BOX,
    disc: { cx: 1493.09, cy: 515.09, r: 271, rIn: 96 },
    sticker: { kind: 'advisory', asset: 'sticker_advisory_gold', box: { x: 1181, y: 433, w: 214, h: 161 }, r: 6 },
  },
  amethyst: { box: THUNDER1_ART_BOX, disc: { cx: 1498.28, cy: 516.63, r: 272, rIn: 102 } },
  frost: {
    box: THUNDER1_ART_BOX,
    disc: { cx: 1493.09, cy: 513.98, r: 271, rIn: 91 },
    sticker: { kind: 'advisory', asset: 'sticker_advisory_frost', box: { x: 1204, y: 431, w: 191, h: 169 }, r: 6 },
  },
};

const ART_URLS: Record<Thunder1Case, string> = {
  smoke: new URL('../assets/thunder/front_smoke.webp', import.meta.url).href,
  chrome: new URL('../assets/thunder/front_chrome.webp', import.meta.url).href,
  outline: new URL('../assets/thunder/front_outline.webp', import.meta.url).href,
  gold: new URL('../assets/thunder/front_gold.webp', import.meta.url).href,
  amethyst: new URL('../assets/thunder/front_amethyst.webp', import.meta.url).href,
  frost: new URL('../assets/thunder/front_frost.webp', import.meta.url).href,
};
const STICKER_URLS: Record<Thunder1StickerAsset, string> = {
  sticker_label: new URL('../assets/thunder/sticker_label.webp', import.meta.url).href,
  sticker_advisory_gold: new URL('../assets/thunder/sticker_advisory_gold.webp', import.meta.url).href,
  sticker_advisory_frost: new URL('../assets/thunder/sticker_advisory_frost.webp', import.meta.url).href,
};

interface ArtImage {
  img: HTMLImageElement | null;
  ready: boolean;
  failed: boolean;
  promise: Promise<void>;
}
const artImages = new Map<string, ArtImage>();
function loadArtImage(url: string): ArtImage {
  const hit = artImages.get(url);
  if (hit) return hit;
  const st: ArtImage = { img: null, ready: false, failed: false, promise: Promise.resolve() };
  if (typeof Image === 'undefined') {
    st.failed = true;
    artImages.set(url, st);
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
  artImages.set(url, st);
  return st;
}

/** Starts loading the sampled look bitmaps and stickers (resolves once they are usable or failed). */
export function preloadThunder1Art(): Promise<void> {
  const urls = [...Object.values(ART_URLS), ...Object.values(STICKER_URLS)];
  return Promise.all(urls.map((u) => loadArtImage(u).promise)).then(() => undefined);
}

/** Where the renderer puts the bitmaps and how it spins the disc, for the active artwork. */
export interface Thunder1Geom {
  /** Front (and back) bitmap box in design px. */
  box: { x: number; y: number; w: number; h: number };
  /** Disc centre, print radius and the bitmap's extra radius (design px). */
  disc: { cx: number; cy: number; r: number; pad: number };
  /** Sticker bitmap box and pad; null: the look has no sticker overlay. */
  sticker: { x: number; y: number; w: number; h: number; pad: number } | null;
  /** True while the sampled artwork is the active path (loaded or loading): no drawn specular. */
  sampled: boolean;
}

export function thunder1Geom(ps: Pick<Thunder1Settings, 'caseLook'>): Thunder1Geom {
  const look = ps.caseLook;
  if (!loadArtImage(ART_URLS[look]).failed) {
    const art = THUNDER1_LOOK_ART[look];
    const sk = art.sticker;
    return {
      box: art.box,
      disc: { cx: art.disc.cx, cy: art.disc.cy, r: art.disc.r, pad: SAMPLED_DISC_PAD },
      sticker: sk ? { x: sk.box.x, y: sk.box.y, w: sk.box.w, h: sk.box.h, pad: THUNDER1_STICKER_PAD } : null,
      sampled: true,
    };
  }
  return {
    box: { x: THUNDER1_CASE.x - PAD, y: THUNDER1_CASE.y - PAD, w: W + PAD * 2, h: H + PAD * 2 },
    disc: { cx: THUNDER1_DISC.cx, cy: THUNDER1_DISC.cy, r: THUNDER1_DISC.r, pad: 6 },
    sticker: { x: THUNDER1_STICKER.x, y: THUNDER1_STICKER.y, w: THUNDER1_STICKER.w, h: THUNDER1_STICKER.h, pad: THUNDER1_STICKER_PAD },
    sampled: false,
  };
}

/** Tints a sampled bitmap with the user's case colour (luma -> colour ramp, alpha kept). */
function tintSampled(ctx: Ctx, w: number, h: number, hex: string) {
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const c = parseHex(hex);
  const stops: Array<[number, Rgb]> = [
    [0, BLACK],
    [0.3, mix(c, BLACK, 0.65)],
    [0.55, c],
    [0.85, mix(c, WHITE, 0.8)],
    [1, WHITE],
  ];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let j = 0;
    while (j < stops.length - 2 && v > stops[j + 1][0]) j++;
    const [a, ca] = stops[j];
    const [b, cb] = stops[j + 1];
    const k = clamp((v - a) / Math.max(1e-6, b - a), 0, 1);
    lut[i * 3] = ca.r + (cb.r - ca.r) * k;
    lut[i * 3 + 1] = ca.g + (cb.g - ca.g) * k;
    lut[i * 3 + 2] = ca.b + (cb.b - ca.b) * k;
  }
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * 3;
    d[i] = lut[y];
    d[i + 1] = lut[y + 1];
    d[i + 2] = lut[y + 2];
  }
  ctx.putImageData(img, 0, 0);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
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

// ---- Colours -------------------------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
}
function parseHex(h: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(h);
  const n = m ? parseInt(m[1], 16) : 0x808080;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgba(c: Rgb, k = 1, a = 1): string {
  return `rgba(${Math.round(clamp(c.r * k, 0, 255))},${Math.round(clamp(c.g * k, 0, 255))},${Math.round(clamp(c.b * k, 0, 255))},${a})`;
}
function mix(a: Rgb, b: Rgb, k: number): Rgb {
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

/** Each look's accent colour (measured mean of the tray in its clip). */
export const THUNDER1_CASE_COLORS: Record<Thunder1Case, string> = {
  smoke: '#38383B',
  frost: '#707074',
  gold: '#E3A33C',
  amethyst: '#6A2CC4',
  chrome: '#D8D8DC',
  outline: '#F2F2F2',
};

export function thunder1CaseColor(ps: Pick<Thunder1Settings, 'caseLook' | 'caseColor'>): string {
  return ps.caseColor || THUNDER1_CASE_COLORS[ps.caseLook];
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

// ---- Shared tray (smoke / frost / gold / amethyst) ------------------------------------------------

/** Round holes along the tray rim (case-local centre, radius). */
const TRAY_HOLES: Array<[number, number, number]> = [
  [30, 26, 11], [62, 24, 7], [94, 22, 5], [W - 32, 28, 11], [W - 64, 24, 7],
  [W - 20, 120, 6], [W - 20, 300, 6], [W - 20, 470, 6],
  [28, H - 30, 11], [60, H - 26, 7], [W - 34, H - 30, 11], [W - 66, H - 26, 7], [W / 2 - 40, H - 18, 5], [W / 2 + 20, H - 18, 5],
  [18, 160, 6], [18, 330, 6],
];
/** Clear window in the lower left corner of the tray. */
export const T1_WINDOW = { x: 46, y: 388, w: 205, h: 152, r: 14 };

function trayBack(ctx: Ctx, c: Rgb, light: boolean) {
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, rgba(c, light ? 0.95 : 0.85));
  g.addColorStop(0.5, rgba(c, light ? 0.7 : 0.55));
  g.addColorStop(1, rgba(c, light ? 0.85 : 0.75));
  roundRect(ctx, 0, 0, W, H, THUNDER1_CASE.r);
  ctx.fillStyle = g;
  ctx.fill();
  // the disc well
  ctx.beginPath();
  ctx.arc(T1_DISC_LX, T1_DISC_LY, THUNDER1_DISC.r + 12, 0, Math.PI * 2);
  ctx.fillStyle = rgba(mix(c, BLACK, 0.82), 1, 1);
  ctx.fill();
}

function trayFront(ctx: Ctx, c: Rgb, light: boolean, amount = 1) {
  const hi = mix(c, WHITE, light ? 0.65 : 0.45);
  const lo = mix(c, BLACK, 0.55);
  // the rim: everything outside a circle just inside the disc edge, so the tray overlaps the disc
  ctx.save();
  roundRect(ctx, 0, 0, W, H, THUNDER1_CASE.r);
  ctx.arc(T1_DISC_LX, T1_DISC_LY, THUNDER1_DISC.r + 4, 0, Math.PI * 2, true);
  ctx.clip('evenodd');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, rgba(c, light ? 1.05 : 1.15));
  g.addColorStop(0.55, rgba(c, light ? 0.8 : 0.75));
  g.addColorStop(1, rgba(c, 1));
  ctx.fillStyle = g;
  ctx.globalAlpha = amount;
  ctx.fillRect(0, 0, W, H);
  // moulded ridges
  ctx.strokeStyle = rgba(hi, 1, 0.5);
  ctx.lineWidth = 2;
  roundRect(ctx, 9, 9, W - 18, H - 18, 8);
  ctx.stroke();
  ctx.strokeStyle = rgba(lo, 1, 0.8);
  ctx.lineWidth = 3;
  roundRect(ctx, 15, 15, W - 30, H - 30, 6);
  ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
  // outer edge highlight
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(hi, 1, 0.75);
  roundRect(ctx, 1.5, 1.5, W - 3, H - 3, THUNDER1_CASE.r);
  ctx.stroke();
  // ring around the well
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = rgba(hi, 1, 0.55);
  ctx.beginPath();
  ctx.arc(T1_DISC_LX, T1_DISC_LY, THUNDER1_DISC.r + 4, 0, Math.PI * 2);
  ctx.stroke();
  // holes
  for (const [x, y, r] of TRAY_HOLES) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = rgba(BLACK, 1, 0.92);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.28);
    ctx.strokeStyle = rgba(hi, 1, 0.85);
    ctx.stroke();
  }
  // notches along the top and the right side
  ctx.fillStyle = rgba(lo, 1, 0.9);
  for (const [x, y, w, h] of [
    [150, 5, 44, 8], [310, 5, 80, 8], [W - 10, 170, 6, 70], [W - 10, 360, 6, 70], [5, 200, 6, 90],
  ] as Array<[number, number, number, number]>) {
    roundRect(ctx, x, y, w, h, 3);
    ctx.fill();
  }
  // the clear corner window (over the disc)
  const wdw = T1_WINDOW;
  roundRect(ctx, wdw.x, wdw.y, wdw.w, wdw.h, wdw.r);
  ctx.fillStyle = rgba(mix(c, WHITE, 0.2), 1, 0.16);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = rgba(hi, 1, 0.7);
  ctx.stroke();
}

// ---- Amethyst crest -------------------------------------------------------------------------------

/** Spiky "tribal" crest along the top and a thorn stem on the right (own drawing). */
function amethystCrest(ctx: Ctx, c: Rgb) {
  const hi = mix(c, WHITE, 0.6);
  const g = ctx.createLinearGradient(0, -60, 0, 40);
  g.addColorStop(0, rgba(hi, 1, 1));
  g.addColorStop(0.5, rgba(c, 1.05, 1));
  g.addColorStop(1, rgba(mix(c, BLACK, 0.5), 1, 1));
  ctx.fillStyle = g;
  ctx.strokeStyle = rgba(mix(c, WHITE, 0.8), 1, 0.9);
  ctx.lineWidth = 2;
  // mirrored horn blades sweeping out and up from the top edge, with a bright edge line
  const horn = (x0: number, dir: number, w: number, h: number) => {
    ctx.beginPath();
    ctx.moveTo(x0, 30);
    ctx.quadraticCurveTo(x0 + dir * w * 0.15, -h * 0.95, x0 + dir * w, -h);
    ctx.quadraticCurveTo(x0 + dir * w * 0.7, -h * 0.25, x0 + dir * w * 0.45, 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.strokeStyle = rgba(WHITE, 1, 0.55);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0 + dir * w * 0.08, 8);
    ctx.quadraticCurveTo(x0 + dir * w * 0.18, -h * 0.8, x0 + dir * w * 0.92, -h * 0.97);
    ctx.stroke();
    ctx.restore();
  };
  const mid = W / 2;
  for (const [off, w, h] of [
    [18, 150, 46],
    [120, 140, 62],
    [215, 95, 40],
  ] as Array<[number, number, number]>) {
    horn(mid - off, -1, w, h);
    horn(mid + off, 1, w, h);
  }
  // corner horns curling outwards at both top corners
  horn(40, -1, 60, 30);
  horn(W - 40, 1, 60, 30);
  // centre crown
  ctx.beginPath();
  ctx.moveTo(mid - 34, 34);
  ctx.lineTo(mid - 16, -18);
  ctx.lineTo(mid, -52);
  ctx.lineTo(mid + 16, -18);
  ctx.lineTo(mid + 34, 34);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // thorn stem down the right side with a bloom
  ctx.lineWidth = 7;
  ctx.strokeStyle = rgba(c, 1.1, 1);
  ctx.beginPath();
  ctx.moveTo(W - 30, 110);
  ctx.bezierCurveTo(W + 10, 190, W - 50, 260, W - 10, 360);
  ctx.stroke();
  ctx.fillStyle = rgba(hi, 1, 1);
  for (let i = 0; i < 7; i++) {
    const y = 130 + i * 34;
    const x = W - 22 + Math.sin(i * 1.3) * 18;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 26, y - 9);
    ctx.lineTo(x + 4, y + 8);
    ctx.closePath();
    ctx.fill();
  }
  // bloom: a few petals
  ctx.save();
  ctx.translate(W - 48, 150);
  for (let i = 0; i < 5; i++) {
    ctx.rotate((Math.PI * 2) / 5);
    ctx.beginPath();
    ctx.ellipse(0, -26, 17, 32, 0, 0, Math.PI * 2);
    const pg = ctx.createLinearGradient(0, -58, 0, 0);
    pg.addColorStop(0, rgba(mix(c, WHITE, 0.75), 1, 0.95));
    pg.addColorStop(1, rgba(c, 1, 0.95));
    ctx.fillStyle = pg;
    ctx.fill();
  }
  ctx.restore();
}

// ---- Chrome / outline frames ---------------------------------------------------------------------

/** Octagon-ish path with cut corners, inset `i`. */
function cutRect(ctx: Ctx, i: number, cut: number) {
  ctx.beginPath();
  ctx.moveTo(i + cut, i);
  ctx.lineTo(W - i - cut, i);
  ctx.lineTo(W - i, i + cut);
  ctx.lineTo(W - i, H - i - cut);
  ctx.lineTo(W - i - cut, H - i);
  ctx.lineTo(i + cut, H - i);
  ctx.lineTo(i, H - i - cut);
  ctx.lineTo(i, i + cut);
  ctx.closePath();
}

function barcode(ctx: Ctx, x: number, y: number, w: number, h: number, seed = 7) {
  let s = seed;
  let xx = x;
  ctx.fillStyle = '#060606';
  while (xx < x + w) {
    s = (s * 9301 + 49297) % 233280;
    const bw = 1 + (s % 4);
    ctx.fillRect(xx, y, bw, h);
    xx += bw + 1 + ((s >> 3) % 3);
  }
}

/** Bottom label strip (chrome: dark with a white tag; outline: white with a barcode). */
function labelStrip(ctx: Ctx, x: number, y: number, w: number, h: number, dark: boolean, text: string) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 4);
  ctx.fillStyle = dark ? '#0d0d0d' : '#f4f4f4';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = dark ? 'rgba(235,235,235,0.9)' : 'rgba(40,40,40,0.9)';
  ctx.stroke();
  const ix = x + 8;
  const iy = y + 8;
  const ih = h - 16;
  if (dark) {
    roundRect(ctx, ix, iy, w * 0.38, ih, 3);
    ctx.fillStyle = '#eeeeee';
    ctx.fill();
    ctx.fillStyle = '#0a0a0a';
    ctx.font = `700 ${ih * 0.42}px ${ARIAL_NARROW_STACK}`;
    ctx.textBaseline = 'middle';
    ctx.fillText((text || 'VOL. 01').toUpperCase().slice(0, 14), ix + 8, iy + ih * 0.34, w * 0.38 - 16);
    ctx.fillRect(ix + 8, iy + ih * 0.66, w * 0.38 - 16, 3);
    roundRect(ctx, x + w * 0.42, iy, w * 0.26, ih, 3);
    ctx.fillStyle = '#e8e8e8';
    ctx.fill();
    barcode(ctx, x + w * 0.42 + 6, iy + 5, w * 0.26 - 12, ih - 10);
    const gg = ctx.createLinearGradient(x + w * 0.7, 0, x + w - 8, 0);
    gg.addColorStop(0, '#d0d0d0');
    gg.addColorStop(1, '#3a3a3a');
    ctx.fillStyle = gg;
    roundRect(ctx, x + w * 0.71, iy, w * 0.29 - 8, ih, 3);
    ctx.fill();
  } else {
    barcode(ctx, ix + 4, iy + 2, w * 0.22, ih - 4);
    ctx.fillStyle = '#111';
    ctx.font = `700 ${ih * 0.2}px ${ARIAL_NARROW_STACK}`;
    ctx.textBaseline = 'top';
    const tx = x + w * 0.6;
    const lines = [(text || 'NO. 001').toUpperCase().slice(0, 12), 'SIDE A', 'STEREO'];
    lines.forEach((l, i) => ctx.fillText(l, tx, iy + 2 + i * ih * 0.3, w * 0.2));
    ctx.fillStyle = '#9a9a9a';
    roundRect(ctx, x + w * 0.82, iy, w * 0.18 - 8, ih, 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---- Case back / front ---------------------------------------------------------------------------

function artKey(part: string, ps: Thunder1Settings, res: number) {
  return `${part}|${ps.caseLook}|${thunder1CaseColor(ps)}|${ps.stickerText}|${res}`;
}

/** Procedural fallback: the case parts under the disc. */
function procCaseBack(ps: Thunder1Settings, res: number): ScratchCanvas | null {
  return cached(artKey('back', ps, res), (W + PAD * 2) * res, (H + PAD * 2) * res, (ctx) => {
    ctx.scale(res, res);
    ctx.translate(PAD, PAD);
    const c = parseHex(thunder1CaseColor(ps));
    switch (ps.caseLook) {
      case 'chrome': {
        cutRect(ctx, 8, 44);
        ctx.fillStyle = '#060606';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(T1_DISC_LX, T1_DISC_LY, THUNDER1_DISC.r + 10, 0, Math.PI * 2);
        ctx.fillStyle = '#000';
        ctx.fill();
        break;
      }
      case 'outline': {
        // a dark square panel behind the disc, the rest is clear
        roundRect(ctx, 52, 40, W - 104, H - 130, 4);
        ctx.fillStyle = 'rgba(8,8,8,0.92)';
        ctx.fill();
        break;
      }
      default:
        trayBack(ctx, ps.caseLook === 'smoke' ? c : mix(c, BLACK, 0.25), ps.caseLook === 'frost');
    }
  });
}

/** Procedural fallback: the case parts over the disc (rim, holes, frames, strips). */
function procCaseFront(ps: Thunder1Settings, res: number): ScratchCanvas | null {
  return cached(artKey('front', ps, res), (W + PAD * 2) * res, (H + PAD * 2) * res, (ctx) => {
    ctx.scale(res, res);
    ctx.translate(PAD, PAD);
    const c = parseHex(thunder1CaseColor(ps));
    switch (ps.caseLook) {
      case 'smoke':
        trayFront(ctx, c, false);
        break;
      case 'frost':
        trayFront(ctx, c, false, 0.85);
        break;
      case 'gold':
        trayFront(ctx, c, true);
        break;
      case 'amethyst': {
        trayFront(ctx, c, false);
        amethystCrest(ctx, c);
        // purple-chrome 3D bevel around the tray and an ornate crest over the horns
        const tint: [number, number, number] = [Math.min(255, c.r * 1.9 + 60), Math.min(255, c.g * 1.6 + 40), Math.min(255, c.b * 1.3 + 40)];
        caseShapePath(ctx, 3, 3, W - 6, H - 6, THUNDER1_CASE.r);
        chromeEmboss(ctx, 7, { w: W, h: H }, tint);
        drawOrnateCrest(ctx, W / 2, 6, W * 0.5, 40, -1, tint);
        break;
      }
      case 'chrome': {
        // thick bevelled chrome frame with cut corners (embossed 3D chrome), an inner rim, the ring
        // around the disc, ornate crests on the top and bottom edges and a side spine
        const box = { w: W, h: H };
        cutRect(ctx, 6, 46);
        chromeEmboss(ctx, 13, box);
        cutRect(ctx, 22, 36);
        chromeEmboss(ctx, 4.5, box);
        ctx.beginPath();
        ctx.arc(T1_DISC_LX, T1_DISC_LY, THUNDER1_DISC.r + 6, 0, Math.PI * 2);
        chromeEmboss(ctx, 6, box);
        drawOrnateCrest(ctx, W / 2, 2, W * 0.62, 44, -1);
        drawOrnateCrest(ctx, W * 0.62, H - 2, W * 0.42, 30, 1);
        // side tabs
        ctx.fillStyle = rgba(mix(c, BLACK, 0.3), 1, 1);
        for (const y of [150, 330]) {
          roundRect(ctx, W - 14, y, 18, 80, 4);
          ctx.fill();
        }
        // spine text, vertical on the left
        ctx.save();
        ctx.translate(40, H / 2 + 10);
        ctx.rotate(Math.PI / 2);
        ctx.font = `700 34px ${ARIAL_NARROW_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = rgba(mix(c, WHITE, 0.4), 1, 0.85);
        ctx.fillText((ps.stickerText || 'THUNDERCLOUDS').toUpperCase().slice(0, 18), 0, 0);
        ctx.restore();
        labelStrip(ctx, 24, 468, 405, 70, true, ps.stickerText);
        break;
      }
      case 'outline': {
        // white double outline with clips, a small corner sticker and a barcode label
        ctx.strokeStyle = 'rgba(245,245,245,0.95)';
        ctx.lineWidth = 6;
        roundRect(ctx, 3, 3, W - 6, H - 6, 16);
        ctx.stroke();
        ctx.lineWidth = 3;
        roundRect(ctx, 18, 18, W - 36, H - 36, 10);
        ctx.stroke();
        ctx.lineWidth = 2;
        roundRect(ctx, 52, 40, W - 104, H - 130, 4);
        ctx.stroke();
        ctx.fillStyle = 'rgba(245,245,245,0.95)';
        for (const y of [120, 250, 380]) {
          roundRect(ctx, W - 12, y, 14, 60, 4);
          ctx.fill();
        }
        roundRect(ctx, -6, 200, 14, 120, 4);
        ctx.fill();
        // corner sticker (top left), plain stripes
        ctx.save();
        ctx.translate(30, 6);
        ctx.rotate(-0.01);
        roundRect(ctx, 0, 0, 236, 84, 4);
        ctx.fillStyle = '#ececec';
        ctx.fill();
        ctx.fillStyle = '#1a1a1a';
        ctx.font = `700 30px ${ARIAL_NARROW_STACK}`;
        ctx.textBaseline = 'middle';
        ctx.fillText((ps.stickerText || 'SIDE A').toUpperCase().slice(0, 12), 120, 44, 106);
        for (let i = 0; i < 5; i++) ctx.fillRect(12 + i * 18, 14, 8, 56);
        ctx.restore();
        labelStrip(ctx, 64, 498, W - 120, 62, false, ps.stickerText);
        break;
      }
    }
    // real material: clear lid reflections, wear (scratches, scuffs, prints, dust, seams), bevel
    const look = ps.caseLook;
    const light = look === 'frost' || look === 'gold' || look === 'outline';
    const wear = {
      w: W,
      h: H,
      r: look === 'chrome' ? 46 : look === 'outline' ? 16 : THUNDER1_CASE.r,
      shape: (look === 'chrome' ? 'cut' : 'round') as 'cut' | 'round',
      seed: 0x7c1 + THUNDER1_LOOK_SEED[look],
      light: light && look !== 'outline',
      amount: look === 'outline' ? 0.7 : 1,
      disc: { x: T1_DISC_LX, y: T1_DISC_LY, r: THUNDER1_DISC.r },
      hinge: look !== 'chrome',
    };
    drawClearLid(ctx, wear);
    drawCaseWear(ctx, wear);
    if (look !== 'chrome') drawCaseBevel(ctx, wear);
  });
}

const THUNDER1_LOOK_SEED: Record<Thunder1Case, number> = { smoke: 1, frost: 2, gold: 3, amethyst: 4, chrome: 5, outline: 6 };

// ---- Disc ----------------------------------------------------------------------------------------

function gradePixels(ctx: Ctx, w: number, h: number, ps: Thunder1Settings) {
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const d = img.data;
  const c = ps.contrast / 100;
  const b = ps.brightness / 100;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let bl = d[i + 2];
    if (ps.mono) {
      const y = 0.299 * r + 0.587 * g + 0.114 * bl;
      r = g = bl = y;
    }
    d[i] = clamp((r * b - 128) * c + 128, 0, 255);
    d[i + 1] = clamp((g * b - 128) * c + 128, 0, 255);
    d[i + 2] = clamp((bl * b - 128) * c + 128, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
}

type HubStyle = 'dark' | 'white' | 'gold' | 'gear' | 'clear';
export function thunder1HubStyle(look: Thunder1Case): HubStyle {
  switch (look) {
    case 'smoke':
      return 'dark';
    case 'frost':
      return 'white';
    case 'gold':
      return 'gold';
    case 'amethyst':
      return 'gear';
    default:
      return 'clear';
  }
}

/** Procedural fallback: the disc (picture, rim, hub) as a square bitmap of diameter 2*(r+pad)*res. */
function procDisc(src: Thunder1DiscSource | null, ps: Thunder1Settings, res: number): ScratchCanvas | null {
  const R = THUNDER1_DISC.r;
  const pad = 6;
  const D = Math.ceil(2 * (R + pad) * res);
  const hub = thunder1HubStyle(ps.caseLook);
  const accent = parseHex(thunder1CaseColor(ps));
  const key = `disc|${src?.id ?? 'plain'}|${ps.mono ? 1 : 0}|${ps.contrast}|${ps.brightness}|${ps.picZoom}|${hub}|${thunder1CaseColor(ps)}|${res}`;
  return cached(key, D, D, (ctx) => {
    const c = D / 2;
    const r = R * res;
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    if (src && src.image.width > 0) {
      const iw = src.image.width;
      const ih = src.image.height;
      const k = (Math.max((2 * r) / iw, (2 * r) / ih) * ps.picZoom) / 100;
      ctx.drawImage(src.image, c - (iw * k) / 2, c - (ih * k) / 2, iw * k, ih * k);
      gradePixels(ctx, D, D, ps);
    } else {
      // plain dark disc with soft grooves
      const g = ctx.createRadialGradient(c, c, r * 0.3, c, c, r);
      g.addColorStop(0, '#3a3a3a');
      g.addColorStop(0.6, '#1c1c1c');
      g.addColorStop(1, '#2c2c2c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, D, D);
      for (let i = 0; i < 9; i++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.05 + 0.03 * (i % 2)})`;
        ctx.lineWidth = r * 0.012;
        ctx.beginPath();
        ctx.arc(c, c, r * (0.45 + i * 0.06), 0, Math.PI * 2);
        ctx.stroke();
      }
      // a light sheen wedge so the spin reads
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, -0.4, 0.25);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // outer rim
    const rim = ctx.createRadialGradient(c, c, r * 0.93, c, c, r);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(1, 'rgba(255,255,255,0.55)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fill();
    // hub
    const hr = THUNDER1_DISC.hub * res;
    const ring = THUNDER1_DISC.hubRing * res;
    const circle = (rr: number, fill: string | CanvasGradient) => {
      ctx.beginPath();
      ctx.arc(c, c, rr, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    const strokeRing = (rr: number, w: number, col: string) => {
      ctx.lineWidth = w * res;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.arc(c, c, rr, 0, Math.PI * 2);
      ctx.stroke();
    };
    switch (hub) {
      case 'dark':
        circle(ring, '#2b2b2b');
        circle(hr, '#0b0b0b');
        strokeRing(hr * 0.78, 7, 'rgba(80,80,80,1)');
        strokeRing(hr * 0.5, 6, 'rgba(60,60,60,1)');
        circle(hr * 0.28, '#3c3c3c');
        circle(THUNDER1_DISC.hole * res * 1.4, '#050505');
        break;
      case 'white': {
        circle(ring, '#101010');
        const g = ctx.createRadialGradient(c, c, 0, c, c, hr * 0.9);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.8, '#f1f1f1');
        g.addColorStop(1, '#bdbdbd');
        circle(hr * 0.9, g);
        circle(THUNDER1_DISC.hole * res, '#0a0a0a');
        break;
      }
      case 'gold': {
        circle(ring, rgba(mix(accent, BLACK, 0.7)));
        strokeRing(hr * 0.95, 9, rgba(accent, 1.1));
        const g = ctx.createRadialGradient(c, c, 0, c, c, hr * 0.7);
        g.addColorStop(0, '#fafafa');
        g.addColorStop(1, '#9a9a9a');
        circle(hr * 0.6, g);
        strokeRing(hr * 0.6, 4, rgba(accent, 0.9));
        circle(THUNDER1_DISC.hole * res, '#151515');
        break;
      }
      case 'gear': {
        // toothed gear ring in the case colour around a silver centre
        ctx.save();
        ctx.translate(c, c);
        ctx.beginPath();
        const teeth = 28;
        for (let i = 0; i <= teeth * 2; i++) {
          const a = (i / (teeth * 2)) * Math.PI * 2;
          const rr = i % 2 ? ring * 1.08 : ring * 0.96;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fillStyle = rgba(accent, 1.05);
        ctx.fill();
        ctx.restore();
        const g = ctx.createRadialGradient(c, c, 0, c, c, hr * 0.85);
        g.addColorStop(0, '#f3f3f3');
        g.addColorStop(0.6, '#8d8d8d');
        g.addColorStop(1, '#d6d6d6');
        circle(hr * 0.82, g);
        strokeRing(hr * 0.82, 4, rgba(mix(accent, WHITE, 0.5)));
        circle(THUNDER1_DISC.hole * res, '#202020');
        break;
      }
      case 'clear': {
        // clear plastic hub: a bright glowing ring and a pale centre
        const glow = ctx.createRadialGradient(c, c, hr * 0.7, c, c, ring * 1.25);
        glow.addColorStop(0, 'rgba(255,255,255,0)');
        glow.addColorStop(0.55, 'rgba(255,255,255,0.75)');
        glow.addColorStop(1, 'rgba(255,255,255,0)');
        circle(ring * 1.25, glow);
        const g = ctx.createRadialGradient(c, c, 0, c, c, hr);
        g.addColorStop(0, '#d8d8d8');
        g.addColorStop(0.7, '#8e8e8e');
        g.addColorStop(1, '#efefef');
        circle(hr, g);
        strokeRing(hr * 0.55, 3, 'rgba(255,255,255,0.7)');
        circle(THUNDER1_DISC.hole * res * 0.9, '#1a1a1a');
        break;
      }
    }
    // pressed-disc detail: data tracks, rainbow sheen (turns with the spin), edge, ring text
    drawDiscSurface(ctx, { c, r, printIn: ring * 1.06, hubOut: ring, hasPicture: Boolean(src && src.image.width > 0), seed: 0xd15c });
  });
}

// ---- Stickers ------------------------------------------------------------------------------------

/** Sticker bitmap pad around the sticker box (design px). */
export const THUNDER1_STICKER_PAD = 8;
/** Procedural fallback: sticker bitmap (label or advisory), in sticker-local design px with a small pad. */
function procSticker(ps: Thunder1Settings, src: Thunder1DiscSource | null, res: number): ScratchCanvas | null {
  if (ps.sticker === 'none') return null;
  const S = THUNDER1_STICKER;
  const pad = THUNDER1_STICKER_PAD;
  const key = `sticker|${ps.sticker}|${ps.stickerText}|${src?.id ?? ''}|${thunder1CaseColor(ps)}|${ps.caseLook}|${res}`;
  return cached(key, (S.w + pad * 2) * res, (S.h + pad * 2) * res, (ctx) => {
    ctx.scale(res, res);
    ctx.translate(pad, pad);
    const accent = parseHex(thunder1CaseColor(ps));
    if (ps.sticker === 'advisory') {
      // a tinted tab, then a generic black-and-white warning label
      roundRect(ctx, 0, 0, S.w, S.h, 6);
      ctx.fillStyle = rgba(mix(accent, BLACK, 0.55), 1, 0.85);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgba(mix(accent, WHITE, 0.4), 1, 0.8);
      ctx.stroke();
      const x = 12;
      const y = 14;
      const w = S.w - 24;
      const h = S.h - 28;
      ctx.fillStyle = '#f4f4f4';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#070707';
      ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
      const fit = (text: string, maxW: number, px: number) => {
        let size = px;
        ctx.font = `700 ${size}px ${ARIAL_NARROW_STACK}`;
        const m = ctx.measureText(text).width;
        if (m > maxW && m > 0) size = (size * maxW) / m;
        ctx.font = `700 ${size}px ${ARIAL_NARROW_STACK}`;
      };
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#f4f4f4';
      fit('PARENTAL', w - 24, 36);
      ctx.fillText('PARENTAL', x + w / 2, y + 40);
      ctx.fillRect(x + 10, y + 48, w - 20, 44);
      ctx.fillStyle = '#070707';
      fit('ADVISORY', w - 32, 40);
      ctx.fillText('ADVISORY', x + w / 2, y + 85);
      ctx.fillStyle = '#f4f4f4';
      fit('EXPLICIT LYRICS', w - 24, 24);
      ctx.fillText('EXPLICIT LYRICS', x + w / 2, y + h - 12);
      return;
    }
    // label: a dark tab with a card: header text over a small graded copy of the CD picture
    roundRect(ctx, 0, 0, S.w, S.h, 8);
    ctx.fillStyle = 'rgba(14,14,14,0.95)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(200,200,200,0.55)';
    ctx.stroke();
    const cx = 16;
    const cy = 18;
    const cw = S.w - 32;
    const ch = S.h - 36;
    roundRect(ctx, cx, cy, cw, ch, 4);
    ctx.fillStyle = '#e9e9e9';
    ctx.fill();
    ctx.fillStyle = '#121212';
    ctx.fillRect(cx + 3, cy + 3, cw - 6, 36);
    const head = ps.stickerText.trim();
    if (head) {
      ctx.fillStyle = '#f5f5f5';
      ctx.font = `600 26px ${ARIAL_NARROW_STACK}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(head, cx + 10, cy + 22, cw - 20);
    } else {
      ctx.fillStyle = 'rgba(240,240,240,0.85)';
      ctx.fillRect(cx + 10, cy + 16, cw * 0.55, 9);
    }
    // picture strip
    const px = cx + 6;
    const py = cy + 46;
    const pw = cw - 12;
    const ph = ch - 54;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();
    if (src && src.image.width > 0) {
      const iw = src.image.width;
      const ih = src.image.height;
      const k = Math.max(pw / iw, ph / ih);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(src.image, px + pw / 2 - (iw * k) / 2, py + ph / 2 - (ih * k) / 2, iw * k, ih * k);
      ctx.globalAlpha = 1;
      try {
        const gx = Math.round((px + pad) * res);
        const gy = Math.round((py + pad) * res);
        const img = ctx.getImageData(gx, gy, Math.max(1, Math.round(pw * res)), Math.max(1, Math.round(ph * res)));
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const v = clamp(y * 1.1 + 30, 0, 255);
          d[i] = d[i + 1] = d[i + 2] = v;
        }
        ctx.putImageData(img, gx, gy);
      } catch {
        /* tainted / unsupported: keep the colour copy */
      }
    } else {
      const g = ctx.createLinearGradient(px, py, px + pw, py + ph);
      g.addColorStop(0, '#cfcfcf');
      g.addColorStop(1, '#8a8a8a');
      ctx.fillStyle = g;
      ctx.fillRect(px, py, pw, ph);
    }
    ctx.restore();
    // small print lines
    ctx.fillStyle = 'rgba(20,20,20,0.75)';
    for (let i = 0; i < 3; i++) ctx.fillRect(px + 4, py + 6 + i * 12, pw * (0.5 - i * 0.1), 4);
  });
}

// ---- Sampled bitmaps (the reference clips) -------------------------------------------------------

/** The look's front bitmap, scaled to `res` (design px box -> bitmap px), optionally tinted. */
function sampledFront(ps: Thunder1Settings, res: number): ScratchCanvas | null {
  const look = ps.caseLook;
  const st = loadArtImage(ART_URLS[look]);
  if (!st.ready || !st.img) return null;
  const art = THUNDER1_LOOK_ART[look];
  const w = art.box.w * res;
  const h = art.box.h * res;
  const color = ps.caseColor || '';
  return cached(`sfront|${look}|${color}|${res}`, w, h, (ctx) => {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(st.img as CanvasImageSource, 0, 0, w, h);
    if (color) tintSampled(ctx, w, h, color);
  });
}

/**
 * The user's picture printed on the disc: a square bitmap of diameter 2*(r+pad)*res (centre in the
 * middle) clipped to the look's print radius. The hub and every decoration over the annulus are in
 * the front bitmap, which is drawn over this.
 */
function sampledDisc(src: Thunder1DiscSource | null, ps: Thunder1Settings, res: number): ScratchCanvas | null {
  const art = THUNDER1_LOOK_ART[ps.caseLook];
  const R = art.disc.r;
  const D = Math.ceil(2 * (R + SAMPLED_DISC_PAD) * res);
  const key = `sdisc|${ps.caseLook}|${src?.id ?? 'plain'}|${ps.mono ? 1 : 0}|${ps.contrast}|${ps.brightness}|${ps.picZoom}|${res}`;
  return cached(key, D, D, (ctx) => {
    const c = D / 2;
    const r = R * res;
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    if (src && src.image.width > 0) {
      const iw = src.image.width;
      const ih = src.image.height;
      const k = (Math.max((2 * r) / iw, (2 * r) / ih) * ps.picZoom) / 100;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src.image, c - (iw * k) / 2, c - (ih * k) / 2, iw * k, ih * k);
      gradePixels(ctx, D, D, ps);
    } else {
      // no picture: a plain dark disc in the print ring, as before
      const g = ctx.createRadialGradient(c, c, r * 0.3, c, c, r);
      g.addColorStop(0, '#3a3a3a');
      g.addColorStop(0.6, '#1c1c1c');
      g.addColorStop(1, '#2c2c2c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, D, D);
      for (let i = 0; i < 9; i++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.05 + 0.03 * (i % 2)})`;
        ctx.lineWidth = r * 0.012;
        ctx.beginPath();
        ctx.arc(c, c, r * (0.5 + i * 0.055), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  });
}

/**
 * The look's own sticker (label card with the user's text, or the advisory badge), in its sampled
 * box with THUNDER1_STICKER_PAD of margin. Hidden when the sticker setting is 'none'; looks whose
 * artwork has no sticker return null (the sticker is part of their sampled front).
 */
function sampledSticker(ps: Thunder1Settings, _src: Thunder1DiscSource | null, res: number): ScratchCanvas | null {
  if (ps.sticker === 'none') return null;
  const sk = THUNDER1_LOOK_ART[ps.caseLook].sticker;
  if (!sk) return null;
  const st = loadArtImage(STICKER_URLS[sk.asset]);
  if (!st.ready || !st.img) return null;
  const pad = THUNDER1_STICKER_PAD;
  const key = `ssticker|${ps.caseLook}|${ps.sticker}|${ps.stickerText}|${res}`;
  return cached(key, (sk.box.w + pad * 2) * res, (sk.box.h + pad * 2) * res, (ctx) => {
    ctx.scale(res, res);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(st.img as CanvasImageSource, pad, pad, sk.box.w, sk.box.h);
    if (sk.kind !== 'label' || !sk.text) return;
    const head = ps.stickerText.trim();
    if (!head) return;
    const t = sk.text;
    const tx = pad + (t.x - sk.box.x);
    const ty = pad + (t.y - sk.box.y);
    const maxW = t.w - 6;
    let size = t.h * 0.88;
    ctx.save();
    ctx.fillStyle = '#f1f1f1';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `700 ${size}px ${ARIAL_NARROW_STACK}`;
    const m = ctx.measureText(head).width;
    if (m > maxW && m > 0) {
      size = (size * maxW) / m;
      ctx.font = `700 ${size}px ${ARIAL_NARROW_STACK}`;
    }
    ctx.fillText(head, tx + 3, ty + t.h * 0.55);
    ctx.restore();
  });
}

// ---- Public bitmaps: sampled artwork when its images are usable, else the procedural drawings ---

/** The case parts under the disc. The sampled front bitmap has the whole case, so there are none. */
export function getThunder1CaseBack(ps: Thunder1Settings, res: number): ScratchCanvas | null {
  return loadArtImage(ART_URLS[ps.caseLook]).failed ? procCaseBack(ps, res) : null;
}

/** The case front over the disc (rim, holes, frames, strips, stickers, wear). */
export function getThunder1CaseFront(ps: Thunder1Settings, res: number): ScratchCanvas | null {
  return loadArtImage(ART_URLS[ps.caseLook]).failed ? procCaseFront(ps, res) : sampledFront(ps, res);
}

/** The spinning disc: the user's picture clipped to the look's print radius, graded. */
export function getThunder1Disc(src: Thunder1DiscSource | null, ps: Thunder1Settings, res: number): ScratchCanvas | null {
  return loadArtImage(ART_URLS[ps.caseLook]).failed ? procDisc(src, ps, res) : sampledDisc(src, ps, res);
}

/** Sticker overlay bitmap (sticker-local design px with THUNDER1_STICKER_PAD of margin). */
export function getThunder1Sticker(ps: Thunder1Settings, src: Thunder1DiscSource | null, res: number): ScratchCanvas | null {
  return loadArtImage(ART_URLS[ps.caseLook]).failed ? procSticker(ps, src, res) : sampledSticker(ps, src, res);
}
