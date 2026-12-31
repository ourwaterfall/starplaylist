/**
 * sir.erok v2 disc / case artwork for every `cdStyle`:
 *  - 'classic' stays in the renderer (the project's CD picture in the original white line-art case);
 *  - 'xray' is the reference look: a clear see-through disc with glowing rings in a glowing white
 *    wireframe jewel case on black;
 *  - the other 14 are detailed painted jewel-case fronts (750 x 720 design px bitmaps): the six
 *    thunderclouds looks sampled from the reference clips (src/assets/thunder/front_<look>.webp:
 *    gold tray, amethyst crest, frost tray, clear outline, chrome X-frame, smoke tray) and eight
 *    ornate cases in the same style (src/assets/erok2cd/<id>.webp, 1500 x 1440): rose gold
 *    filigree, obsidian silver, glacier ice, pink kawaii, matte black serpent, cyber neon, Carrara
 *    marble and magma lava.
 *
 * Every case front is a complete artwork: tray texture, moulded cut-outs, bevels, wear, stickers,
 * advisory badges, barcodes, crests, glowing trims and hub. Its disc print annulus is transparent, so
 * the user's CD picture (or the built-in print), spun about the disc centre, shows through the tray
 * opening while the hub and every decoration over the disc stay in front. The disc print is a cached
 * sprite and the case front is a bitmap drawn in the same tilted case plane, so 60 fps holds.
 *
 * `cdMono` (Black and white CD) turns the whole CD monochrome: the case bitmap is used through a
 * cached pre-rendered greyscale copy (desaturated with a slight contrast lift), the disc print and
 * the X-ray ink go through the same tone curve, so every frame just draws bitmaps.
 */
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { EROK2_CASE, erok2Project, type Erok2CdStyle } from './sirErokV2Style';

type C2 = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Drawable = CanvasImageSource & { width: number; height: number };
export interface CdPicture {
  id: string;
  img: Drawable;
}

const TAU = Math.PI * 2;
const PI = Math.PI;


function ctxOf(cv: ScratchCanvas): C2 | null {
  try {
    return (cv.getContext('2d') as unknown as C2 | null) ?? null;
  } catch {
    return null;
  }
}


function hexRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return [255, 255, 255];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
function rad(c: C2, cx: number, cy: number, r0: number, r1: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createRadialGradient(cx, cy, Math.max(0, r0), cx, cy, Math.max(r0 + 0.0001, r1));
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
function ring(c: C2, cx: number, cy: number, r: number, w: number, style: string | CanvasGradient, alpha = 1) {
  if (r <= 0 || w <= 0 || alpha <= 0) return;
  c.save();
  c.globalAlpha *= alpha;
  c.lineWidth = w;
  c.strokeStyle = style;
  c.beginPath();
  c.arc(cx, cy, r, 0, TAU);
  c.stroke();
  c.restore();
}
/** Rounded-rectangle path. */
function rr(c: C2, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.max(0, Math.min(r, Math.min(Math.abs(w), Math.abs(h)) / 2));
  c.beginPath();
  c.moveTo(x + q, y);
  c.lineTo(x + w - q, y);
  c.quadraticCurveTo(x + w, y, x + w, y + q);
  c.lineTo(x + w, y + h - q);
  c.quadraticCurveTo(x + w, y + h, x + w - q, y + h);
  c.lineTo(x + q, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - q);
  c.lineTo(x, y + q);
  c.quadraticCurveTo(x, y, x + q, y);
  c.closePath();
}

// ---- grain (device pixels, laid over existing pixels) ----------------------------------------------

let noiseTile: ScratchCanvas | null = null;
function noiseTileCanvas(): ScratchCanvas | null {
  if (noiseTile) return noiseTile;
  const cv = newCanvas(128, 128);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return null;
  const im = c.createImageData(128, 128);
  let s = 0x9e3779b9;
  for (let i = 0; i < im.data.length; i += 4) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const v = s >>> 24;
    im.data[i] = v;
    im.data[i + 1] = v;
    im.data[i + 2] = v;
    im.data[i + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  noiseTile = cv;
  return cv;
}
function grainDevice(c: C2, w: number, h: number, alpha: number) {
  const t = noiseTileCanvas();
  if (!t) return;
  const pat = c.createPattern(t as unknown as CanvasImageSource, 'repeat');
  if (!pat) return;
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.globalAlpha = alpha;
  c.fillStyle = pat;
  c.fillRect(0, 0, w, h);
  c.restore();
}

/**
 * Turns a bitmap greyscale. `lift` > 0 adds a gentle S-curve (contrast around mid-grey, shadows a
 * touch deeper, highlights a touch brighter) so a black-and-white case keeps its texture and depth
 * instead of going flat grey.
 */
function toMono(c: C2, w: number, h: number, lift = 0) {
  try {
    const im = c.getImageData(0, 0, w, h);
    const d = im.data;
    const k = 1 + lift * 0.22;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let v = y;
      if (lift > 0) {
        const t = y / 255 - 0.5;
        v = 255 * (0.5 + t * k + lift * 0.1 * t * (1 - 4 * t * t));
        v = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    c.putImageData(im, 0, 0);
  } catch {
    /* tainted or unsupported: keep colour */
  }
}
/** The neutral grey of an ink colour, for black-and-white mode. */
export function cdMonoInk(ink: string): string {
  const [r, g, b] = hexRgb(ink);
  const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  return `#${[y, y, y].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function drawCover(c: C2, img: Drawable, x: number, y: number, w: number, h: number, mode: 'cover' | 'fill') {
  const iw = img.width || 1;
  const ih = img.height || 1;
  if (mode === 'fill') {
    c.drawImage(img as unknown as CanvasImageSource, x, y, w, h);
    return;
  }
  const sc = Math.max(w / iw, h / ih);
  const dw = iw * sc;
  const dh = ih * sc;
  c.drawImage(img as unknown as CanvasImageSource, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** Draws the user's picture (or built-in print) into a rectangle, cover-fitted, clipped, optional mono. */
function drawPic(c: C2, src: CdPicture | null, print: boolean, mono: boolean, x: number, y: number, w: number, h: number, mode: 'cover' | 'fill' = 'cover', radius = 0) {
  if (!src) return;
  c.save();
  if (radius > 0) rr(c, x, y, w, h, radius);
  else {
    c.beginPath();
    c.rect(x, y, w, h);
  }
  c.clip();
  if (mono) {
    const tr = c.getTransform();
    const sc = Math.max(8, Math.abs(tr.a) || 64);
    const tw = Math.max(4, Math.min(1400, Math.ceil(w * sc)));
    const th = Math.max(4, Math.min(1400, Math.ceil(h * sc)));
    const tmp = newCanvas(tw, th);
    const tc = tmp ? ctxOf(tmp) : null;
    if (tmp && tc) {
      tc.fillStyle = '#000';
      tc.fillRect(0, 0, tw, th);
      drawCover(tc, src.img, 0, 0, tw, th, mode);
      toMono(tc, tw, th);
      c.drawImage(tmp as unknown as CanvasImageSource, x, y, w, h);
    }
  } else drawCover(c, src.img, x, y, w, h, mode);
  c.restore();
}


// ---- scene, plane mapping and bitmap caches ---------------------------------------------------------

export interface Erok2ArtInput {
  style: Erok2CdStyle;
  /** Stage geometry (px at base scale). */
  discX: number;
  discY: number;
  R: number;
  /** Disc radius in bitmap pixels (stage px * zoom), used to pick the bitmap resolution. */
  pxR: number;
  yaw: number;
  pitch: number;
  /** Current spin angle (radians), from erok2Spin. */
  spin: number;
  /** Lyric clock (s) for subtle live motion (shutter, glints). */
  t: number;
  ink: string;
  light: boolean;
  src: CdPicture | null;
  print: boolean;
  /** Black and white picture: the disc print alone is greyscale. */
  mono: boolean;
  /** Black and white CD: the whole CD (case artwork, tray, hub, disc print, X-ray ink) is monochrome. */
  cdMono: boolean;
}
interface PlaneBasis {
  exx: number;
  exy: number;
  eyx: number;
  eyy: number;
  cx0: number;
  cy0: number;
}
interface Scene extends Erok2ArtInput {
  basis: PlaneBasis;
}

function basisOf(yaw: number, pitch: number): PlaneBasis {
  const pR = erok2Project(1, 0, yaw, pitch);
  const pL = erok2Project(-1, 0, yaw, pitch);
  const pD = erok2Project(0, 1, yaw, pitch);
  const pU = erok2Project(0, -1, yaw, pitch);
  return {
    exx: (pR.x - pL.x) / 2,
    exy: (pR.y - pL.y) / 2,
    eyx: (pD.x - pU.x) / 2,
    eyy: (pD.y - pU.y) / 2,
    cx0: (pR.x + pL.x + pD.x + pU.x) / 4,
    cy0: (pR.y + pL.y + pD.y + pU.y) / 4,
  };
}

/** Applies the tilted disc-plane transform, centred at plane point (cx, cy), scaled so 1 local unit = s plane units. */
function applyPlane(c: C2, sc: Scene, cx = 0, cy = 0, s = 1) {
  const b = sc.basis;
  c.translate(sc.discX + (b.cx0 + cx * b.exx + cy * b.eyx) * sc.R, sc.discY + (b.cy0 + cx * b.exy + cy * b.eyy) * sc.R);
  c.transform(b.exx * sc.R * s, b.exy * sc.R * s, b.eyx * sc.R * s, b.eyy * sc.R * s, 0, 0);
}

type CacheMap = Map<string, unknown>;
const bigCache: CacheMap = new Map();
const smallCache: CacheMap = new Map();
/** Picker tiles (cdStyleThumb), dropped when a bitmap arrives or the print picture changes. */
const thumbCaches = new Map<string, ScratchCanvas | null>();
const BIG_CAP = 26;
const SMALL_CAP = 96;

function cacheFor(sc: Scene): CacheMap {
  return sc.pxR >= 96 ? bigCache : smallCache;
}
function cacheGet(map: CacheMap, key: string): unknown {
  if (!map.has(key)) return undefined;
  const v = map.get(key);
  map.delete(key);
  map.set(key, v);
  return v;
}
function cachePut(map: CacheMap, key: string, val: unknown, cap: number): unknown {
  if (map.size >= cap) {
    const first = map.keys().next();
    if (!first.done) map.delete(first.value);
  }
  map.set(key, val);
  return val;
}
function resTag(sc: Scene): number {
  return sc.pxR >= 96 ? Math.round(sc.pxR) : Math.max(16, Math.round(sc.pxR * 2) / 2);
}
function artKey(sc: Scene, key: string): string {
  return `${sc.style}|${key}|${resTag(sc)}|${sc.ink}|${sc.light ? 1 : 0}|${sc.src ? sc.src.id : '-'}|${sc.print ? 1 : 0}|${sc.mono ? 1 : 0}|${sc.cdMono ? 1 : 0}`;
}

/** A cached square sprite centred on the origin with half-size `half` plane units. */
function sprite(sc: Scene, key: string, half: number, draw: (c: C2) => void, grainA = 0): ScratchCanvas | null {
  const map = cacheFor(sc);
  const k = artKey(sc, key);
  const hit = cacheGet(map, k);
  if (hit !== undefined) return hit as ScratchCanvas | null;
  const res = resTag(sc);
  const S = Math.max(2, Math.ceil(2 * half * res));
  const cv = newCanvas(S, S);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(map, k, null, BIG_CAP) as null;
  c.save();
  c.scale(res, res);
  // plane (0, 0) must land on the sprite centre: device = (p + half) * res
  c.translate(half, half);
  draw(c);
  c.restore();
  if (grainA > 0) grainDevice(c, S, S, grainA);
  return cachePut(map, k, cv, map === bigCache ? BIG_CAP : SMALL_CAP) as ScratchCanvas;
}

/** The built-in print picture used when there is no CD image (also the picker thumbnails' disc picture). */
let printPic: CdPicture | null = null;
export function setErok2PrintPicture(img: Drawable | null): void {
  printPic = img ? { id: 'erok2-print', img } : null;
  smallCache.clear();
  thumbCaches.clear();
}
function printPicture(): CdPicture | null {
  return printPic;
}

// =====================================================================================================
// 1. X-ray Glass (the reference): clear see-through disc + glowing white wireframe jewel case
// =====================================================================================================

function paintXrayDisc(c: C2, r: number, ink: string) {
  const [ir, ig, ib] = hexRgb(ink);
  const col = (a: number) => `rgba(${ir},${ig},${ib},${a})`;
  const ds = Math.max(1, Math.abs(c.getTransform().a) || 1);
  c.save();
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.clip();
  // clear glass: only a faint haze so the page shows through the disc
  c.fillStyle = rad(c, 0, 0, r * 0.08, r, [
    [0, col(0.1)],
    [0.34, col(0.05)],
    [0.74, col(0.022)],
    [1, col(0.06)],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  // faint grooves across the clear data area
  for (let i = 0; i < 36; i++) {
    const rad0 = r * (0.39 + (0.56 * i) / 35);
    ring(c, 0, 0, rad0, Math.max(0.0016, r * 0.0022), col(0.035 + 0.04 * (((i * 7) % 3) / 2)));
  }
  // fine radial glass streaks
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < 168; i++) {
    const a = (i / 168) * TAU + ((i * 37) % 11) * 0.004;
    const r0 = r * (0.38 + (0.04 * ((i * 13) % 5)) / 4);
    const r1 = r * 0.965;
    c.strokeStyle = col(0.015 + 0.02 * (((i * 29) % 7) / 6));
    c.lineWidth = Math.max(0.0012, r * (0.0012 + (0.002 * ((i * 11) % 5)) / 4));
    c.beginPath();
    c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    c.stroke();
  }
  c.restore();
  // two opposite soft reflections: the only thing that shows the clear disc turning
  const sheen = c.createConicGradient(0.5, 0, 0);
  for (let i = 0; i <= 48; i++) {
    const a = i / 48;
    const v = Math.pow(Math.max(0, Math.cos(a * TAU)), 8) + Math.pow(Math.max(0, Math.cos((a - 0.5) * TAU)), 10);
    sheen.addColorStop(a, col(0.085 * v));
  }
  c.fillStyle = sheen;
  c.fillRect(-r, -r, r * 2, r * 2);
  // bright rings: the rim, the grooved band and the multi-ring hub of the reference
  c.save();
  c.shadowColor = ink;
  c.shadowBlur = r * 0.04 * ds;
  const rings: ReadonlyArray<readonly [number, number, number]> = [
    [0.985, 0.022, 0.95],
    [0.955, 0.007, 0.55],
    [0.93, 0.004, 0.3],
    [0.42, 0.003, 0.28],
    [0.405, 0.007, 0.5],
    [0.365, 0.006, 0.55],
    [0.345, 0.02, 0.95],
    [0.325, 0.006, 0.7],
    [0.305, 0.013, 0.9],
    [0.288, 0.004, 0.55],
    [0.272, 0.017, 0.92],
    [0.252, 0.005, 0.6],
    [0.236, 0.011, 0.8],
    [0.214, 0.004, 0.5],
    [0.196, 0.008, 0.7],
    [0.168, 0.004, 0.45],
    [0.142, 0.009, 0.75],
    [0.118, 0.016, 0.95],
  ];
  for (const [rr0, w, a] of rings) ring(c, 0, 0, r * rr0, Math.max(0.002, r * w), ink, a);
  // the four hub grip holes (punched, ringed)
  for (let k = 0; k < 4; k++) {
    const a = (k * PI) / 2 + PI / 4;
    const hx = Math.cos(a) * r * 0.205;
    const hy = Math.sin(a) * r * 0.205;
    c.save();
    c.shadowBlur = 0;
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    c.beginPath();
    c.arc(hx, hy, r * 0.024, 0, TAU);
    c.fill();
    c.restore();
    ring(c, hx, hy, r * 0.024, Math.max(0.002, r * 0.008), ink, 0.85);
  }
  c.restore();
  // the dark centre hole, then its crisp bright lip
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(0, 0, r * 0.1, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, r * 0.108, Math.max(0.0025, r * 0.012), ink, 0.9);
  c.restore();
}

interface XShape {
  pts: ReadonlyArray<readonly [number, number]>;
  close: boolean;
  w: number;
  a: number;
}
const xSeg = (x0: number, y0: number, x1: number, y1: number, n = 6): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  return pts;
};
const xRrect = (x0: number, y0: number, x1: number, y1: number, r: number): [number, number][] => {
  const pts: [number, number][] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  arc(x1 - r, y0 + r, -Math.PI / 2);
  pts.push(...xSeg(x1, y0 + r, x1, y1 - r, 8));
  arc(x1 - r, y1 - r, 0);
  pts.push(...xSeg(x1 - r, y1, x0 + r, y1, 8));
  arc(x0 + r, y1 - r, Math.PI / 2);
  pts.push(...xSeg(x0, y1 - r, x0, y0 + r, 8));
  arc(x0 + r, y0 + r, Math.PI);
  pts.push(...xSeg(x0 + r, y0, x1 - r, y0, 8));
  return pts;
};
const xCircle = (cx: number, cy: number, r: number, n = 40): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([cx + Math.cos((i / n) * TAU) * r, cy + Math.sin((i / n) * TAU) * r]);
  return pts;
};
let xrayShapes: XShape[] | null = null;
function buildXrayShapes(): XShape[] {
  if (xrayShapes) return xrayShapes;
  const C = EROK2_CASE;
  const items: XShape[] = [];
  // front face outline and the lid line just inside it
  items.push({ pts: xRrect(C.left, C.top, C.spineX0, C.bottom, 0.05), close: true, w: 0.011, a: 0.62 });
  items.push({ pts: xSeg(C.left + 0.12, C.top + 0.035, C.spineX0 - 0.1, C.top + 0.035, 10), close: false, w: 0.008, a: 0.45 });
  items.push({ pts: xSeg(C.left + 0.12, C.bottom - 0.035, C.spineX0 - 0.1, C.bottom - 0.035, 10), close: false, w: 0.008, a: 0.4 });
  // left edge: a double bar broken by the clasp
  for (const yy of [
    [C.top + 0.06, -0.2],
    [0.2, C.bottom - 0.06],
  ] as const) {
    items.push({ pts: xSeg(C.left + 0.04, yy[0], C.left + 0.04, yy[1]), close: false, w: 0.016, a: 0.85 });
    items.push({ pts: xSeg(C.left + 0.085, yy[0] + 0.02, C.left + 0.085, yy[1] - 0.02), close: false, w: 0.008, a: 0.45 });
  }
  items.push({ pts: [[C.left + 0.04, -0.2], [C.left + 0.1, -0.15], [C.left + 0.1, 0.15], [C.left + 0.04, 0.2]], close: false, w: 0.01, a: 0.6 });
  // spine on the right: two tall bars with rounded ends
  items.push({ pts: xRrect(C.spineX0, -C.spineH, C.right, C.spineH, 0.04), close: true, w: 0.016, a: 0.95 });
  items.push({ pts: xSeg((C.spineX0 + C.right) / 2 + 0.01, -C.spineH + 0.05, (C.spineX0 + C.right) / 2 + 0.01, C.spineH - 0.05, 10), close: false, w: 0.01, a: 0.6 });
  items.push({ pts: xSeg(C.spineX1, -C.spineH + 0.08, C.spineX1, C.spineH - 0.08, 10), close: false, w: 0.007, a: 0.4 });
  // the tray ring around the disc
  items.push({ pts: xCircle(0, 0, 1.035, 72), close: true, w: 0.009, a: 0.42 });
  // inner frame
  items.push({ pts: xRrect(C.left + 0.085, C.top + 0.085, C.spineX0 - 0.075, C.bottom - 0.085, 0.03), close: true, w: 0.005, a: 0.3 });
  // corner brackets
  const br = 0.15;
  for (const [x, y, sx, sy] of [
    [C.left + 0.03, C.top + 0.03, 1, 1],
    [C.spineX0 - 0.03, C.top + 0.03, -1, 1],
    [C.left + 0.03, C.bottom - 0.03, 1, -1],
    [C.spineX0 - 0.03, C.bottom - 0.03, -1, -1],
  ] as const) {
    items.push({ pts: [[x, y + sy * br], [x, y], [x + sx * br, y]], close: false, w: 0.012, a: 0.8 });
    items.push({ pts: [[x + sx * 0.02, y + sy * (br - 0.05)], [x + sx * 0.02, y + sy * 0.02], [x + sx * (br - 0.05), y + sy * 0.02]], close: false, w: 0.005, a: 0.45 });
  }
  // lid tabs along the top and bottom edges
  for (const cx of [-0.78, -0.15, 0.48]) {
    for (const yy of [C.top + 0.055, C.bottom - 0.1] as const) {
      items.push({ pts: xRrect(cx - 0.1, yy, cx + 0.1, yy + 0.045, 0.015), close: true, w: 0.006, a: 0.5 });
    }
  }
  // side clips on the left edge
  for (const cy of [-0.68, 0.68]) {
    items.push({ pts: xRrect(C.left + 0.032, cy - 0.075, C.left + 0.098, cy + 0.075, 0.02), close: true, w: 0.007, a: 0.6 });
    items.push({ pts: xSeg(C.left + 0.065, cy - 0.05, C.left + 0.065, cy + 0.05), close: false, w: 0.005, a: 0.45 });
  }
  // outer tray ring, hub recess and four tray studs
  items.push({ pts: xCircle(0, 0, 1.075, 72), close: true, w: 0.006, a: 0.32 });
  items.push({ pts: xCircle(0, 0, 0.4, 48), close: true, w: 0.005, a: 0.28 });
  for (let k = 0; k < 4; k++) {
    const a = (k * PI) / 2 + PI / 4;
    items.push({ pts: xCircle(Math.cos(a) * 0.52, Math.sin(a) * 0.52, 0.028, 14), close: true, w: 0.007, a: 0.45 });
  }
  // spine ribs and hinge pins
  for (let i = 0; i < 7; i++) {
    const y = -C.spineH + 0.18 + (i * (C.spineH * 2 - 0.36)) / 6;
    items.push({ pts: xSeg(C.spineX0 + 0.03, y, C.right - 0.03, y, 4), close: false, w: 0.006, a: 0.5 });
  }
  for (const cy of [-0.78, 0.78]) {
    items.push({ pts: xCircle(C.spineX0 - 0.035, cy, 0.03, 16), close: true, w: 0.008, a: 0.6 });
    items.push({ pts: xCircle(C.spineX0 - 0.035, cy, 0.012, 12), close: true, w: 0.006, a: 0.55 });
  }
  xrayShapes = items;
  return items;
}

interface XCase {
  cv: ScratchCanvas;
  ox: number;
  oy: number;
  px: number;
}
function xrayCaseBitmap(sc: Scene): XCase | null {
  const R0 = Math.max(8, Math.round(sc.pxR * 2) / 2);
  const map = bigCache;
  const k = `xray-case|${R0}|${sc.yaw.toFixed(2)}|${sc.pitch.toFixed(2)}|${sc.ink}|${sc.light ? 1 : 0}`;
  const hit = cacheGet(map, k);
  if (hit !== undefined) return hit as XCase | null;
  const W = Math.ceil(R0 * 3.2);
  const H = Math.ceil(R0 * 3.0);
  const ox = W * 0.54;
  const oy = H / 2;
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(map, k, null, BIG_CAP) as null;
  c.clearRect(0, 0, W, H);
  const P = (x: number, y: number) => {
    const q = erok2Project(x, y, sc.yaw, sc.pitch);
    return [ox + q.x * R0, oy + q.y * R0] as const;
  };
  const items = buildXrayShapes();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = sc.ink;
  const glowA = 0.17;
  const glowW = 3.8;
  for (const glow of [true, false]) {
    if (glow) {
      c.save();
      c.shadowColor = sc.ink;
      c.shadowBlur = R0 * 0.03;
    }
    for (const it of items) {
      c.globalAlpha = glow ? Math.min(1, it.a * glowA) : it.a;
      c.lineWidth = Math.max(0.6, it.w * R0 * (glow ? glowW : 1));
      c.beginPath();
      it.pts.forEach(([x, y], i) => {
        const [X, Y] = P(x, y);
        if (i === 0) c.moveTo(X, Y);
        else c.lineTo(X, Y);
      });
      if (it.close) c.closePath();
      c.stroke();
    }
    if (glow) c.restore();
  }
  c.globalAlpha = 1;
  const val: XCase = { cv, ox, oy, px: R0 };
  return cachePut(map, k, val, BIG_CAP) as XCase;
}

function drawXray(c: C2, sc0: Scene) {
  // Black and white CD: the wireframe and disc rings use the neutral grey of the ink
  const sc = sc0.cdMono ? { ...sc0, ink: cdMonoInk(sc0.ink) } : sc0;
  // the clear disc in the tilted plane
  const disc = sprite(sc, 'xray-disc', 1, (cc) => paintXrayDisc(cc, 1, sc.ink));
  c.save();
  applyPlane(c, sc);
  if (disc) {
    c.rotate(sc.spin);
    c.drawImage(disc as unknown as CanvasImageSource, -1, -1, 2, 2);
  }
  c.restore();
  // the glowing wireframe case in true perspective
  const cb = xrayCaseBitmap(sc);
  if (cb) {
    const s = sc.R / cb.px;
    c.drawImage(cb.cv as unknown as CanvasImageSource, sc.discX - cb.ox * s, sc.discY - cb.oy * s, cb.cv.width * s, cb.cv.height * s);
  }
}


// =====================================================================================================
// 2. Painted case artwork: the six thunderclouds looks + twelve new ornate jewel cases
// =====================================================================================================

/** Design box of every case artwork bitmap (design px; the bitmaps are 750 x 720 or 1500 x 1440 px). */
const ART_W = 750;
const ART_H = 720;
/** Width of the case body in disc radii: the classic jewel case front spans x -1.2 .. 0.98. */
const CASE_SPAN = 2.18;
/** Extra radius around the print radius (design px) so the print tucks under the tray rim. */
const CASE_DISC_PAD = 1.5;

/**
 * One painted case artwork, measured on its 750 x 720 design bitmap: disc centre, print radius (the
 * outer edge of the transparent tray opening) and hub radius in design px, and `k`, the plane units
 * per design px (chosen so the case body is CASE_SPAN wide, the same footprint as the classic case).
 */
interface CaseArt {
  cx: number;
  cy: number;
  r: number;
  hub: number;
  k: number;
  url: string;
}

const CASE_ART: Partial<Record<Erok2CdStyle, CaseArt>> = {
  // ---- the six thunderclouds looks (sampled from the reference clips, 750 x 720) ----
  gold: { cx: 403.1, cy: 355.1, r: 271, hub: 96, k: 0.0034713, url: new URL('../assets/thunder/front_gold.webp', import.meta.url).href },
  amethyst: { cx: 405, cy: 355, r: 271.5, hub: 97, k: 0.003298, url: new URL('../assets/thunder/front_amethyst.webp', import.meta.url).href },
  frost: { cx: 403, cy: 354, r: 271, hub: 91, k: 0.0034769, url: new URL('../assets/thunder/front_frost.webp', import.meta.url).href },
  outline: { cx: 400, cy: 362, r: 207, hub: 60, k: 0.0034603, url: new URL('../assets/thunder/front_outline.webp', import.meta.url).href },
  chrome: { cx: 400, cy: 358, r: 225, hub: 90, k: 0.0034936, url: new URL('../assets/thunder/front_chrome.webp', import.meta.url).href },
  smoke: { cx: 403, cy: 355, r: 271, hub: 138, k: 0.0034713, url: new URL('../assets/thunder/front_smoke.webp', import.meta.url).href },
  // ---- the eight ornate cases (1500 x 1440; same tray geometry as the look each is built on) ----
  rosegold: { cx: 403, cy: 355, r: 271, hub: 96, k: 0.0034713, url: new URL('../assets/erok2cd/rosegold.webp', import.meta.url).href },
  obsidian: { cx: 405, cy: 355, r: 271.5, hub: 97, k: 0.003298, url: new URL('../assets/erok2cd/obsidian.webp', import.meta.url).href },
  glacier: { cx: 403, cy: 354, r: 271, hub: 91, k: 0.0034769, url: new URL('../assets/erok2cd/glacier.webp', import.meta.url).href },
  kawaii: { cx: 403, cy: 354, r: 271, hub: 91, k: 0.0034769, url: new URL('../assets/erok2cd/kawaii.webp', import.meta.url).href },
  serpent: { cx: 403, cy: 355, r: 271, hub: 138, k: 0.0034713, url: new URL('../assets/erok2cd/serpent.webp', import.meta.url).href },
  cyber: { cx: 400, cy: 358, r: 225, hub: 90, k: 0.0034936, url: new URL('../assets/erok2cd/cyber.webp', import.meta.url).href },
  marble: { cx: 403, cy: 355, r: 271, hub: 96, k: 0.0034713, url: new URL('../assets/erok2cd/marble.webp', import.meta.url).href },
  magma: { cx: 403, cy: 355, r: 271, hub: 96, k: 0.0034713, url: new URL('../assets/erok2cd/magma.webp', import.meta.url).href },
};

interface CaseImage {
  img: HTMLImageElement | null;
  ready: boolean;
  failed: boolean;
  promise: Promise<void>;
}
const caseImages = new Map<string, CaseImage>();
function loadCaseImage(url: string): CaseImage {
  const hit = caseImages.get(url);
  if (hit) return hit;
  const st: CaseImage = { img: null, ready: false, failed: false, promise: Promise.resolve() };
  if (typeof Image === 'undefined') {
    st.failed = true;
    caseImages.set(url, st);
    return st;
  }
  const img = new Image();
  img.decoding = 'async';
  st.img = img;
  st.promise = new Promise<void>((resolve) => {
    img.onload = () => {
      st.ready = true;
      resolve();
      // picker tiles drawn before this case arrived are stale: drop them and ask every preview to redraw
      thumbCaches.clear();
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
  caseImages.set(url, st);
  return st;
}

/**
 * Starts loading the case artworks: the given style's front only, or all 14 when no style is given
 * (resolves once they are usable or failed).
 */
export function preloadErok2CaseArt(style?: Erok2CdStyle): Promise<void> {
  const art = style ? CASE_ART[style] : undefined;
  const urls = style ? (art ? [art.url] : []) : Object.values(CASE_ART).map((a) => (a as CaseArt).url);
  return Promise.all(urls.map((u) => loadCaseImage(u).promise)).then(() => undefined);
}

/** The spinning disc print of a case style: the user's picture clipped to the tray opening. */
function caseDiscSprite(sc: Scene, art: CaseArt): ScratchCanvas | null {
  const half = (art.r + CASE_DISC_PAD) * art.k;
  return sprite(sc, 'case-disc', half, (cc) => {
    cc.save();
    cc.beginPath();
    cc.arc(0, 0, half, 0, TAU);
    cc.clip();
    cc.fillStyle = '#16171c';
    cc.fillRect(-half, -half, half * 2, half * 2);
    if (sc.src) drawPic(cc, sc.src, sc.print, sc.mono || sc.cdMono, -half, -half, half * 2, half * 2, 'cover');
    else {
      // no picture: a plain dark disc with faint data rings
      for (let i = 0; i < 9; i++) {
        ring(cc, 0, 0, half * (0.42 + i * 0.06), Math.max(0.004, half * 0.012), `rgba(255,255,255,${0.05 + 0.03 * (i % 2)})`);
      }
    }
    cc.restore();
  });
}

/** Pre-rendered greyscale copies of the case fronts (Black and white CD), keyed by artwork url. */
const monoCases = new Map<string, ScratchCanvas | null>();
const MONO_CAP = 6;
function caseMonoBitmap(url: string, img: HTMLImageElement): CanvasImageSource | null {
  const hit = monoCases.get(url);
  if (hit !== undefined) return hit as CanvasImageSource | null;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  const cv = newCanvas(w, h);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return null;
  c.drawImage(img as unknown as CanvasImageSource, 0, 0, w, h);
  toMono(c, w, h, 0.55);
  if (monoCases.size >= MONO_CAP) {
    const first = monoCases.keys().next();
    if (!first.done) monoCases.delete(first.value);
  }
  monoCases.set(url, cv);
  return cv as unknown as CanvasImageSource;
}
/** Draws the painted case: the spinning disc print, then the case front bitmap over it. */
function drawCaseArt(c: C2, sc: Scene) {
  const art = CASE_ART[sc.style];
  if (!art) return;
  const st = loadCaseImage(art.url);
  if (!st.ready || !st.img) return; // the redraw comes with 'cadence-art-ready' when the bitmap arrives
  const front = sc.cdMono ? caseMonoBitmap(art.url, st.img) : (st.img as unknown as CanvasImageSource);
  if (!front) return;
  const half = (art.r + CASE_DISC_PAD) * art.k;
  const disc = caseDiscSprite(sc, art);
  c.save();
  applyPlane(c, sc);
  if (disc) {
    c.save();
    c.rotate(sc.spin);
    c.drawImage(disc as unknown as CanvasImageSource, -half, -half, half * 2, half * 2);
    c.restore();
  }
  // design (0, 0) lands at plane (-cx * k, -cy * k), so the artwork's disc centre sits on the plane origin
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(front, -art.cx * art.k, -art.cy * art.k, ART_W * art.k, ART_H * art.k);
  c.restore();
}

// =====================================================================================================
// Dispatcher
// =====================================================================================================

/**
 * Draws the disc / case artwork for `input.style` into the tilted case plane, centred on the stage
 * position `discX, discY` (one plane unit = disc radius `R`). 'classic' is handled by the renderer.
 */
export function drawErok2CdArt(c: C2, input: Erok2ArtInput): void {
  if (input.style === 'classic') return;
  const sc: Scene = { ...input, basis: basisOf(input.yaw, input.pitch) };
  if (sc.style === 'xray') {
    drawXray(c, sc);
    return;
  }
  if (CASE_ART[sc.style]) {
    drawCaseArt(c, sc);
    return;
  }
  drawCaseArt(c, { ...sc, style: 'gold' });
}

// =====================================================================================================
// Picker thumbnails
// =====================================================================================================

function paintClassicDisc(c: C2, r: number, src: CdPicture | null, print: boolean) {
  c.save();
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.clip();
  c.fillStyle = '#151515';
  c.fillRect(-r, -r, 2 * r, 2 * r);
  if (src) drawPic(c, src, print, false, -r, -r, 2 * r, 2 * r, print ? 'fill' : 'cover');
  c.restore();
  if (print) return;
  c.fillStyle = rad(c, 0, 0, r * 0.15, r * 0.34, [
    [0, 'rgba(8,8,8,0.92)'],
    [0.85, 'rgba(14,14,14,0.86)'],
    [1, 'rgba(20,20,20,0)'],
  ]);
  c.beginPath();
  c.arc(0, 0, r * 0.34, 0, TAU);
  c.fill();
  for (const [rr, a] of [
    [0.33, 0.28],
    [0.27, 0.22],
    [0.2, 0.35],
    [0.155, 0.5],
  ] as const) {
    ring(c, 0, 0, r * rr, Math.max(0.6, r * 0.006), `rgba(255,255,255,${a})`);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, r * 0.075, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, r - Math.max(1, r * 0.03) / 2, Math.max(1, r * 0.03), 'rgba(240,240,240,0.92)');
  ring(c, 0, 0, r * 0.975, Math.max(0.6, r * 0.008), 'rgba(160,160,160,0.6)');
}

interface LineShape {
  pts: ReadonlyArray<readonly [number, number]>;
  close: boolean;
  w: number;
  a: number;
}
const segPts = (x0: number, y0: number, x1: number, y1: number, n = 6): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  return pts;
};
const rrectLinePts = (x0: number, y0: number, x1: number, y1: number, rad: number): [number, number][] => {
  const pts: [number, number][] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * (PI / 2);
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
  };
  arc(x1 - rad, y0 + rad, -PI / 2);
  pts.push(...segPts(x1, y0 + rad, x1, y1 - rad, 8));
  arc(x1 - rad, y1 - rad, 0);
  pts.push(...segPts(x1 - rad, y1, x0 + rad, y1, 8));
  arc(x0 + rad, y1 - rad, PI / 2);
  pts.push(...segPts(x0, y1 - rad, x0, y0 + rad, 8));
  arc(x0 + rad, y0 + rad, PI);
  pts.push(...segPts(x0 + rad, y0, x1 - rad, y0, 8));
  return pts;
};
const circleLinePts = (cx: number, cy: number, rad: number, n = 40): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([cx + Math.cos((i / n) * TAU) * rad, cy + Math.sin((i / n) * TAU) * rad]);
  return pts;
};
/** The classic jewel case line art (base shapes, unchanged from the original renderer). */
function classicBaseShapes(): LineShape[] {
  const C = EROK2_CASE;
  const items: LineShape[] = [];
  items.push({ pts: rrectLinePts(C.left, C.top, C.spineX0, C.bottom, 0.05), close: true, w: 0.011, a: 0.62 });
  items.push({ pts: segPts(C.left + 0.12, C.top + 0.035, C.spineX0 - 0.1, C.top + 0.035, 10), close: false, w: 0.008, a: 0.45 });
  items.push({ pts: segPts(C.left + 0.12, C.bottom - 0.035, C.spineX0 - 0.1, C.bottom - 0.035, 10), close: false, w: 0.008, a: 0.4 });
  for (const yy of [
    [C.top + 0.06, -0.2],
    [0.2, C.bottom - 0.06],
  ] as const) {
    items.push({ pts: segPts(C.left + 0.04, yy[0], C.left + 0.04, yy[1]), close: false, w: 0.016, a: 0.85 });
    items.push({ pts: segPts(C.left + 0.085, yy[0] + 0.02, C.left + 0.085, yy[1] - 0.02), close: false, w: 0.008, a: 0.45 });
  }
  items.push({ pts: [[C.left + 0.04, -0.2], [C.left + 0.1, -0.15], [C.left + 0.1, 0.15], [C.left + 0.04, 0.2]], close: false, w: 0.01, a: 0.6 });
  items.push({ pts: rrectLinePts(C.spineX0, -C.spineH, C.right, C.spineH, 0.04), close: true, w: 0.016, a: 0.95 });
  items.push({ pts: segPts((C.spineX0 + C.right) / 2 + 0.01, -C.spineH + 0.05, (C.spineX0 + C.right) / 2 + 0.01, C.spineH - 0.05, 10), close: false, w: 0.01, a: 0.6 });
  items.push({ pts: segPts(C.spineX1, -C.spineH + 0.08, C.spineX1, C.spineH - 0.08, 10), close: false, w: 0.007, a: 0.4 });
  items.push({ pts: circleLinePts(0, 0, 1.035, 72), close: true, w: 0.009, a: 0.42 });
  return items;
}
const classicCaseCache = new Map<string, { cv: ScratchCanvas; ox: number; oy: number; px: number } | null>();
/** The classic (base) line art for the picker's classic tile. */
function classicCaseThumb(px: number, yaw: number, pitch: number, ink: string): { cv: ScratchCanvas; ox: number; oy: number; px: number } | null {
  const R = Math.max(8, Math.round(px * 2) / 2);
  const key = `${R}|${yaw.toFixed(2)}|${pitch.toFixed(2)}|${ink}`;
  if (classicCaseCache.has(key)) return classicCaseCache.get(key) ?? null;
  const W = Math.ceil(R * 3.2);
  const H = Math.ceil(R * 3.0);
  const ox = W * 0.54;
  const oy = H / 2;
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) {
    classicCaseCache.set(key, null);
    return null;
  }
  c.clearRect(0, 0, W, H);
  const P = (x: number, y: number) => {
    const q = erok2Project(x, y, yaw, pitch);
    return [ox + q.x * R, oy + q.y * R] as const;
  };
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = ink;
  const items = classicBaseShapes();
  for (const glow of [true, false]) {
    for (const it of items) {
      c.globalAlpha = glow ? it.a * 0.12 : it.a;
      c.lineWidth = Math.max(0.6, it.w * R * (glow ? 3.4 : 1));
      c.beginPath();
      it.pts.forEach(([x, y], i) => {
        const [X, Y] = P(x, y);
        if (i === 0) c.moveTo(X, Y);
        else c.lineTo(X, Y);
      });
      if (it.close) c.closePath();
      c.stroke();
    }
  }
  c.globalAlpha = 1;
  const val = { cv, ox, oy, px: R };
  if (classicCaseCache.size > 8) classicCaseCache.clear();
  classicCaseCache.set(key, val);
  return val;
}

/**
 * A small square preview of a CD style for the picker: the disc / case on a dark rounded tile at
 * `size` px, drawn with the same code as the renderer. Painted cases fill the tile (the case body is
 * 86 % of its width); classic and xray keep the disc at 29 % of the tile.
 */
export function cdStyleThumb(style: Erok2CdStyle, size: number, ink = '#FFFFFF'): ScratchCanvas | null {
  const S = Math.max(24, Math.round(size));
  const key = `${style}|${S}|${ink}`;
  if (thumbCaches.has(key)) return thumbCaches.get(key) ?? null;
  const cv = newCanvas(S, S);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) {
    thumbCaches.set(key, null);
    return null;
  }
  c.clearRect(0, 0, S, S);
  const rad0 = S * 0.16;
  c.save();
  c.beginPath();
  c.moveTo(rad0, 0);
  c.arcTo(S, 0, S, S, rad0);
  c.arcTo(S, S, 0, S, rad0);
  c.arcTo(0, S, 0, 0, rad0);
  c.arcTo(0, 0, S, 0, rad0);
  c.closePath();
  c.clip();
  c.fillStyle = style === 'classic' || style === 'xray' ? '#0a0a0d' : '#0e0e14';
  c.fillRect(0, 0, S, S);
  const yaw = 15;
  const pitch = 0;
  if (style === 'classic') {
    const R = S * 0.29;
    const discX = S * 0.56;
    const discY = S * 0.5;
    const basis = basisOf(yaw, pitch);
    const sc: Scene = { style, discX, discY, R, pxR: R * 1.25, yaw, pitch, spin: 0.5, t: 0.4, ink, light: false, src: printPicture(), print: true, mono: false, cdMono: false, basis };
    const disc = sprite(sc, 'classic-disc', 1, (cc) => paintClassicDisc(cc, 0.995, sc.src, true));
    if (disc) {
      c.save();
      applyPlane(c, sc);
      c.rotate(0.5);
      c.drawImage(disc as unknown as CanvasImageSource, -1, -1, 2, 2);
      c.restore();
    }
    const cb = classicCaseThumb(R, yaw, pitch, ink);
    if (cb) {
      const sc2 = R / cb.px;
      c.drawImage(cb.cv as unknown as CanvasImageSource, discX - cb.ox * sc2, discY - cb.oy * sc2, cb.cv.width * sc2, cb.cv.height * sc2);
    }
  } else if (CASE_ART[style]) {
    const R = (S * 0.86) / CASE_SPAN;
    drawErok2CdArt(c, { style, discX: S * 0.52, discY: S * 0.5, R, pxR: R * 1.25, yaw, pitch, spin: 0.5, t: 0.4, ink, light: false, src: printPicture(), print: true, mono: false, cdMono: false });
  } else {
    const R = S * 0.29;
    drawErok2CdArt(c, { style, discX: S * 0.56, discY: S * 0.5, R, pxR: R * 1.25, yaw, pitch, spin: 0.5, t: 0.4, ink, light: false, src: printPicture(), print: true, mono: false, cdMono: false });
  }
  c.restore();
  return cachePut(thumbCaches, key, cv, 48) as ScratchCanvas;
}
