/**
 * sir.erok v2 disc / media artwork for every `cdStyle`:
 *  - 'classic' stays in the renderer (the project's CD picture in the original white line-art case);
 *  - 'xray' is the reference look: a clear see-through disc with glowing rings in a glowing white
 *    wireframe jewel case on black;
 *  - the other 14 are genuinely different physical objects, each drawn procedurally in its own
 *    silhouette, structure, material and printed details: a compact cassette (two spinning reels, paper
 *    label), a MiniDisc in its cartridge (disc in the window, sliding metal shutter), an 8 cm mini CD
 *    sliding out of a printed card sleeve, a 12" vinyl LP in a paper sleeve, a 7" single in a picture
 *    sleeve, a vinyl picture disc in a clear PVC sleeve, a CD in a cardboard digipak gatefold, a CD in
 *    a tinted slim jewel case with a printed booklet, a CD-R in a tyvek envelope with a round window
 *    and marker writing, a spindle of CDs in a cake box, a CD in a clear plastic wallet sleeve, a 3.5"
 *    floppy disk, a reel-to-reel tape reel and an 8-track cartridge.
 *
 * Every object is built from cached bitmaps (one per layer / size / picture / ink) and drawn in the
 * tilted disc plane with a few drawImage calls per frame; rotating parts (discs, reels) are square
 * sprites spun about their own centre with `erok2Spin`, so 60 fps holds. Objects with a printed face
 * print the user's CD picture (or the built-in print) when there is one and fall back to a drawn
 * design when there is not.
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
const SANS = '"Helvetica Neue", Arial, "DejaVu Sans", sans-serif';
const NARROW = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';

function ctxOf(cv: ScratchCanvas): C2 | null {
  try {
    return (cv.getContext('2d') as unknown as C2 | null) ?? null;
  } catch {
    return null;
  }
}

/** Deterministic 0..1 generator (mulberry32). */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return [255, 255, 255];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function lin(c: C2, x0: number, y0: number, x1: number, y1: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
function rad(c: C2, cx: number, cy: number, r0: number, r1: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createRadialGradient(cx, cy, Math.max(0, r0), cx, cy, Math.max(r0 + 0.0001, r1));
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
function conic(c: C2, deg: number, cx: number, cy: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createConicGradient((deg * PI) / 180, cx, cy);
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
function fillRR(c: C2, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
  rr(c, x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
}
function strokeRR(c: C2, x: number, y: number, w: number, h: number, r: number, stroke: string | CanvasGradient, lw: number, alpha = 1) {
  c.save();
  c.globalAlpha *= alpha;
  rr(c, x, y, w, h, r);
  c.strokeStyle = stroke;
  c.lineWidth = lw;
  c.stroke();
  c.restore();
}

interface TextOpts {
  w?: number;
  align?: CanvasTextAlign;
  base?: CanvasTextBaseline;
  fam?: string;
  rot?: number;
  alpha?: number;
  spacing?: number;
  italic?: boolean;
}
/** Canvas text in plane units. */
function txt(c: C2, s: string, x: number, y: number, px: number, col: string, o: TextOpts = {}) {
  if (px <= 0 || !s) return;
  c.save();
  c.globalAlpha *= o.alpha ?? 1;
  c.fillStyle = col;
  c.font = `${o.italic ? 'italic ' : ''}${o.w ?? 700} ${px}px ${o.fam ?? SANS}`;
  c.textAlign = o.align ?? 'left';
  c.textBaseline = o.base ?? 'alphabetic';
  if (o.spacing) {
    try {
      (c as unknown as { letterSpacing: string }).letterSpacing = `${o.spacing}px`;
    } catch {
      /* unsupported */
    }
  }
  if (o.rot) {
    c.translate(x, y);
    c.rotate(o.rot);
    c.fillText(s, 0, 0);
  } else c.fillText(s, x, y);
  c.restore();
}
/** Centred stacked lines of text. */
function txtLines(c: C2, lines: ReadonlyArray<string>, x: number, y: number, px: number, lh: number, col: string, o: TextOpts = {}) {
  const n = lines.length;
  for (let i = 0; i < n; i++) txt(c, lines[i], x, y + (i - (n - 1) / 2) * lh, px, col, { ...o, align: 'center', base: 'middle' });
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

function toMono(c: C2, w: number, h: number) {
  try {
    const im = c.getImageData(0, 0, w, h);
    const d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    c.putImageData(im, 0, 0);
  } catch {
    /* tainted or unsupported: keep colour */
  }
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
  mono: boolean;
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

interface Layer {
  cv: ScratchCanvas;
  x0: number;
  y0: number;
  w: number;
  h: number;
}

type CacheMap = Map<string, unknown>;
const bigCache: CacheMap = new Map();
const smallCache: CacheMap = new Map();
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
  return `${sc.style}|${key}|${resTag(sc)}|${sc.ink}|${sc.light ? 1 : 0}|${sc.src ? sc.src.id : '-'}|${sc.print ? 1 : 0}|${sc.mono ? 1 : 0}`;
}

/** A cached bitmap covering plane rect (x0, y0, w, h); `draw` works in plane units. */
function layer(sc: Scene, key: string, x0: number, y0: number, w: number, h: number, draw: (c: C2) => void, grainA = 0): Layer | null {
  const map = cacheFor(sc);
  const k = artKey(sc, key);
  const hit = cacheGet(map, k);
  if (hit !== undefined) return hit as Layer | null;
  const res = resTag(sc);
  const W = Math.max(1, Math.ceil(w * res));
  const H = Math.max(1, Math.ceil(h * res));
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(map, k, null, BIG_CAP) as null;
  c.save();
  c.scale(res, res);
  c.translate(-x0, -y0);
  draw(c);
  c.restore();
  if (grainA > 0) grainDevice(c, W, H, grainA);
  const val: Layer = { cv, x0, y0, w, h };
  return cachePut(map, k, val, map === bigCache ? BIG_CAP : SMALL_CAP) as Layer;
}

/** A cached square sprite centred on the origin with half-size `half` plane units (drawn with drawSprite). */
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

/** Draws a cached layer in plane space (caller is inside applyPlane). */
function drawLayer(c: C2, L: Layer | null, dx = 0, dy = 0) {
  if (!L) return;
  c.drawImage(L.cv as unknown as CanvasImageSource, L.x0 + dx, L.y0 + dy, L.w, L.h);
}

/** Draws a square sprite centred at plane point (cx, cy) with half-size `half` plane units, rotated by `rot`. */
function drawSprite(c: C2, _sc: Scene, cv: ScratchCanvas | null, cx: number, cy: number, half: number, rot: number) {
  if (!cv) return;
  c.save();
  // caller is already inside the tilted plane (drawErok2CdArt): move in plane units and scale the sprite
  c.translate(cx, cy);
  c.scale(half, half);
  if (rot) c.rotate(rot);
  c.drawImage(cv as unknown as CanvasImageSource, -1, -1, 2, 2);
  c.restore();
}

// ---- CD / vinyl disc painters (sprites centred on the origin) ---------------------------------------

interface CdPaintOpts {
  /** Radius of the printed area (fraction of the disc radius). */
  picR?: number;
  /** Solid label colour when there is no picture. */
  labelCol?: string;
  labelText?: ReadonlyArray<string>;
  labelTextCol?: string;
  /** CD-R dye sheen (green / blue / gold diffraction). */
  dye?: boolean;
  holeR?: number;
  /** Radius of the clear hub ring (fraction of the disc radius, default 0.37). */
  hubR?: number;
}
/** Silver CD with data rings, clear hub, centre hole and the picture printed across the face. */
function paintCd(c: C2, r: number, d: { src: CdPicture | null; print: boolean; mono: boolean }, o: CdPaintOpts = {}) {
  const picR = o.picR ?? 0.955;
  c.save();
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.clip();
  // silver base
  c.fillStyle = rad(c, 0, 0, r * 0.05, r * 1.02, [
    [0, '#f8fafd'],
    [0.32, '#d3dae3'],
    [0.58, '#f1f5fa'],
    [0.8, '#b2bbc7'],
    [1, '#e3e9f0'],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  // conic sheen
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = conic(c, 20, 0, 0, [
    [0, 'rgba(255,255,255,0)'],
    [0.07, 'rgba(255,255,255,0.3)'],
    [0.15, 'rgba(255,255,255,0)'],
    [0.48, 'rgba(200,220,255,0)'],
    [0.56, 'rgba(255,255,255,0.22)'],
    [0.64, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  c.restore();
  // data rings
  for (let i = 0; i < 56; i++) {
    const r0 = r * (0.38 + (0.57 * i) / 55);
    ring(c, 0, 0, r0, Math.max(0.002, r * 0.0024), i % 2 ? 'rgba(255,255,255,0.1)' : 'rgba(50,70,100,0.1)');
  }
  if (o.dye) {
    c.save();
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = conic(c, 40, 0, 0, [
      [0, 'rgba(120,205,170,0.16)'],
      [0.25, 'rgba(150,190,255,0.14)'],
      [0.5, 'rgba(245,205,150,0.13)'],
      [0.75, 'rgba(135,225,200,0.16)'],
      [1, 'rgba(120,205,170,0.16)'],
    ]);
    c.beginPath();
    c.arc(0, 0, r * 0.985, 0, TAU);
    c.fill();
    c.restore();
  }
  // printed face
  if (d.src) {
    c.save();
    c.beginPath();
    c.arc(0, 0, r * picR, 0, TAU);
    c.clip();
    drawPic(c, d.src, d.print, d.mono, -r * picR, -r * picR, r * picR * 2, r * picR * 2, 'cover');
    c.restore();
  } else if (o.labelCol) {
    c.fillStyle = o.labelCol;
    c.beginPath();
    c.arc(0, 0, r * picR, 0, TAU);
    c.fill();
    ring(c, 0, 0, r * picR * 0.985, Math.max(0.004, r * 0.012), 'rgba(0,0,0,0.35)');
    if (o.labelText && o.labelText.length) {
      txtLines(c, o.labelText, 0, 0, r * 0.12, r * 0.15, o.labelTextCol ?? '#ffffff', { w: 800, spacing: r * 0.012 });
    }
  } else if (o.labelText && o.labelText.length) {
    txtLines(c, o.labelText, 0, 0, r * 0.11, r * 0.14, o.labelTextCol ?? 'rgba(40,55,75,0.8)', { w: 800, spacing: r * 0.01 });
  }
  // clear hub ring
  const hubR = r * (o.hubR ?? 0.37);
  c.fillStyle = rad(c, 0, 0, r * 0.08, r * 0.37, [
    [0, 'rgba(238,243,249,0.9)'],
    [0.55, 'rgba(255,255,255,0.55)'],
    [0.86, 'rgba(208,218,230,0.5)'],
    [1, 'rgba(208,218,230,0)'],
  ]);
  c.beginPath();
  c.arc(0, 0, hubR, 0, TAU);
  c.fill();
  ring(c, 0, 0, hubR * 0.95, r * 0.012, 'rgba(255,255,255,0.78)');
  ring(c, 0, 0, hubR * 0.81, r * 0.008, 'rgba(110,125,140,0.45)');
  ring(c, 0, 0, r * 0.15, r * 0.012, 'rgba(255,255,255,0.82)');
  // rim
  ring(c, 0, 0, r * 0.985, r * 0.032, 'rgba(255,255,255,0.75)');
  ring(c, 0, 0, r * 0.962, r * 0.008, 'rgba(90,105,120,0.55)');
  c.restore();
  // centre hole
  const hr = r * (o.holeR ?? 0.075);
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, hr, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, hr + r * 0.009, r * 0.012, 'rgba(255,255,255,0.7)');
}

interface VinylPaintOpts {
  labelR?: number;
  labelCol?: string;
  labelText?: ReadonlyArray<string>;
  labelTextCol?: string;
  /** Picture in the centre label (default true). */
  labelPic?: boolean;
}
/** Black grooved vinyl with a paper label (or the picture on the label). */
function paintVinyl(c: C2, r: number, d: { src: CdPicture | null; print: boolean; mono: boolean }, o: VinylPaintOpts = {}) {
  const labelR = r * (o.labelR ?? 0.335);
  c.save();
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.clip();
  c.fillStyle = rad(c, 0, 0, r * 0.2, r, [
    [0, '#131317'],
    [0.7, '#0c0c0f'],
    [1, '#070708'],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  const rnd = mulberry(33);
  const gaps = [0.575, 0.7, 0.83];
  for (let i = 0; i < 124; i++) {
    const r0 = r * (0.355 + (0.625 * i) / 123);
    if (gaps.some((g) => Math.abs(r0 / r - g) < 0.007)) continue;
    ring(c, 0, 0, r0, Math.max(0.002, r * 0.0026), i % 2 ? `rgba(255,255,255,${0.05 + rnd() * 0.035})` : `rgba(0,0,0,${0.35 + rnd() * 0.2})`);
  }
  for (const g of gaps) {
    ring(c, 0, 0, r * g, Math.max(0.003, r * 0.007), 'rgba(255,255,255,0.16)');
    ring(c, 0, 0, r * (g - 0.008), Math.max(0.003, r * 0.009), 'rgba(0,0,0,0.55)');
  }
  // vinyl gloss wedges
  const gloss = c.createConicGradient(-0.5, 0, 0);
  for (let i = 0; i <= 48; i++) {
    const a = i / 48;
    const v =
      Math.pow(Math.max(0, Math.cos(a * TAU)), 14) +
      Math.pow(Math.max(0, Math.cos((a - 0.5) * TAU)), 14) +
      0.35 * Math.pow(Math.max(0, Math.cos((a - 0.08) * TAU)), 3) +
      0.35 * Math.pow(Math.max(0, Math.cos((a - 0.58) * TAU)), 3);
    gloss.addColorStop(a, `rgba(220,230,255,${Math.min(0.5, 0.22 * v)})`);
  }
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = gloss;
  c.fillRect(-r, -r, r * 2, r * 2);
  c.restore();
  ring(c, 0, 0, r * 0.985, Math.max(0.004, r * 0.022), 'rgba(255,255,255,0.32)');
  ring(c, 0, 0, r * 0.962, Math.max(0.002, r * 0.007), 'rgba(0,0,0,0.65)');
  // centre label
  c.fillStyle = o.labelCol ?? '#f2e8d5';
  c.beginPath();
  c.arc(0, 0, labelR, 0, TAU);
  c.fill();
  ring(c, 0, 0, labelR * 0.94, Math.max(0.004, r * 0.011), 'rgba(0,0,0,0.45)');
  ring(c, 0, 0, labelR * 0.8, Math.max(0.002, r * 0.004), 'rgba(0,0,0,0.22)');
  if (d.src && o.labelPic !== false) {
    c.save();
    c.beginPath();
    c.arc(0, 0, labelR * 0.88, 0, TAU);
    c.clip();
    drawPic(c, d.src, d.print, d.mono, -labelR * 0.88, -labelR * 0.88, labelR * 1.76, labelR * 1.76, 'cover');
    c.restore();
  } else if (o.labelText && o.labelText.length) {
    txtLines(c, o.labelText, 0, 0, labelR * 0.26, labelR * 0.34, o.labelTextCol ?? '#3c1e18', { w: 800, spacing: labelR * 0.02 });
  }
  c.fillStyle = rad(c, 0, 0, labelR * 0.84, labelR, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.26)'],
  ]);
  c.beginPath();
  c.arc(0, 0, labelR, 0, TAU);
  c.fill();
  ring(c, 0, 0, labelR, Math.max(0.003, r * 0.009), 'rgba(0,0,0,0.6)');
  c.restore();
  // spindle hole
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, r * 0.04, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, r * 0.048, r * 0.009, 'rgba(255,255,255,0.45)');
}

/** A soft diagonal gloss streak inside the current clip. */
function glossStreak(c: C2, x: number, y: number, w: number, h: number, pos: number, width: number, alpha: number) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = lin(c, x, y, x + w, y + h, [
    [0, 'rgba(255,255,255,0)'],
    [Math.max(0, pos - width * 2), 'rgba(255,255,255,0)'],
    [Math.max(0, pos - width * 0.4), `rgba(255,255,255,${alpha * 0.45})`],
    [pos, `rgba(255,255,255,${alpha})`],
    [Math.min(1, pos + width * 0.3), `rgba(255,255,255,${alpha * 0.4})`],
    [Math.min(1, pos + width * 1.7), 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(x, y, w, h);
  c.restore();
}

/** Deterministic paper fibres inside the current clip. */
function fibres(c: C2, x: number, y: number, w: number, h: number, n: number, col: string, seed = 7) {
  const rnd = mulberry(seed);
  c.save();
  c.strokeStyle = col;
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const fx = x + rnd() * w;
    const fy = y + rnd() * h;
    const len = (0.02 + rnd() * 0.07) * Math.min(w, h);
    const a = rnd() * TAU;
    c.globalAlpha = 0.25 + rnd() * 0.5;
    c.lineWidth = 0.003 + rnd() * 0.004;
    c.beginPath();
    c.moveTo(fx, fy);
    c.lineTo(fx + Math.cos(a) * len, fy + Math.sin(a) * len);
    c.stroke();
  }
  c.restore();
}

// ---- live overlay bitmaps (rotating layers like the vinyl gloss) -----------------------------------

/** Cached sprites used by the picker thumbnails. */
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

function drawXray(c: C2, sc: Scene) {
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
// 2. Compact Cassette: landscape shell, two spinning reels, paper label with the picture
// =====================================================================================================

const CAS = {
  x0: -0.89,
  x1: 0.89,
  y0: -0.56,
  y1: 0.56,
  reelL: -0.4,
  reelR: 0.4,
  reelY: 0.09,
  winX0: -0.74,
  winX1: 0.74,
  winY0: -0.145,
  winY1: 0.355,
} as const;

function cassetteScrew(c: C2, x: number, y: number) {
  c.fillStyle = '#0b0c0f';
  c.beginPath();
  c.arc(x, y, 0.024, 0, TAU);
  c.fill();
  ring(c, x, y, 0.024, 0.007, 'rgba(255,255,255,0.22)');
  c.strokeStyle = 'rgba(255,255,255,0.25)';
  c.lineWidth = 0.006;
  c.beginPath();
  c.moveTo(x - 0.014, y);
  c.lineTo(x + 0.014, y);
  c.moveTo(x, y - 0.014);
  c.lineTo(x, y + 0.014);
  c.stroke();
}

function cassetteReel(sc: Scene, tapeR: number): ScratchCanvas | null {
  return sprite(sc, `cas-reel-${tapeR.toFixed(3)}`, 0.27, (c) => {
    // wound tape pack
    c.fillStyle = rad(c, 0, 0, 0.05, tapeR, [
      [0, '#4b3424'],
      [0.55, '#302015'],
      [0.9, '#1c130c'],
      [1, '#0f0a07'],
    ]);
    c.beginPath();
    c.arc(0, 0, tapeR, 0, TAU);
    c.fill();
    for (let i = 0; i < 34; i++) {
      const r0 = tapeR * (0.45 + (0.55 * i) / 33);
      ring(c, 0, 0, r0, 0.0036, i % 2 ? 'rgba(255,220,180,0.075)' : 'rgba(0,0,0,0.28)');
    }
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = conic(c, 0, 0, 0, [
      [0, 'rgba(255,220,180,0.14)'],
      [0.12, 'rgba(255,220,180,0)'],
      [0.5, 'rgba(255,220,180,0.1)'],
      [0.62, 'rgba(255,220,180,0)'],
      [1, 'rgba(255,220,180,0.14)'],
    ]);
    c.beginPath();
    c.arc(0, 0, tapeR, 0, TAU);
    c.fill();
    c.restore();
    ring(c, 0, 0, tapeR, 0.008, 'rgba(255,235,210,0.2)');
    // white toothed hub
    c.fillStyle = rad(c, 0, 0, 0.03, 0.118, [
      [0, '#fdfbf4'],
      [0.62, '#e4decf'],
      [1, '#b7b0a0'],
    ]);
    c.beginPath();
    c.arc(0, 0, 0.115, 0, TAU);
    c.fill();
    ring(c, 0, 0, 0.115, 0.009, 'rgba(40,36,30,0.6)');
    for (let k = 0; k < 6; k++) {
      c.save();
      c.rotate((k * TAU) / 6 + 0.26);
      c.fillStyle = 'rgba(40,36,30,0.85)';
      c.fillRect(-0.013, 0.062, 0.026, 0.05);
      c.restore();
    }
    // rotation marker dot
    c.fillStyle = 'rgba(198,72,40,0.92)';
    c.beginPath();
    c.arc(0.082, -0.03, 0.013, 0, TAU);
    c.fill();
    // spindle hole
    c.fillStyle = '#14161a';
    c.beginPath();
    c.arc(0, 0, 0.055, 0, TAU);
    c.fill();
    ring(c, 0, 0, 0.055, 0.008, 'rgba(40,36,30,0.7)');
  });
}

function drawCassetteBack(c: C2) {
  c.save();
  rr(c, CAS.x0, CAS.y0, CAS.x1 - CAS.x0, CAS.y1 - CAS.y0, 0.06);
  c.clip();
  c.fillStyle = lin(c, 0, CAS.y0, 0, CAS.y1, [
    [0, '#4b5159'],
    [0.12, '#2d3239'],
    [0.55, '#1d2126'],
    [1, '#0f1114'],
  ]);
  c.fillRect(-0.95, -0.62, 1.9, 1.24);
  // top edge highlight
  c.fillStyle = lin(c, 0, CAS.y0, 0, CAS.y0 + 0.07, [
    [0, 'rgba(255,255,255,0.24)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(CAS.x0, CAS.y0, CAS.x1 - CAS.x0, 0.07);
  // window recess (dark interior seen behind the reels)
  fillRR(c, CAS.winX0 - 0.02, CAS.winY0 - 0.02, CAS.winX1 - CAS.winX0 + 0.04, CAS.winY1 - CAS.winY0 + 0.04, 0.05, rad(c, 0, 0.1, 0.05, 0.9, [
    [0, '#0a0b0e'],
    [1, '#171a1e'],
  ]));
  // bottom head area: raised trapezoid with the openings
  c.fillStyle = lin(c, 0, 0.38, 0, 0.56, [
    [0, '#2b3036'],
    [1, '#15181c'],
  ]);
  c.beginPath();
  c.moveTo(-0.54, 0.56);
  c.lineTo(-0.41, 0.385);
  c.lineTo(0.41, 0.385);
  c.lineTo(0.54, 0.56);
  c.closePath();
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.13)';
  c.lineWidth = 0.008;
  c.stroke();
  for (const hx of [-0.3, 0.3]) {
    c.fillStyle = '#060709';
    c.beginPath();
    c.arc(hx, 0.475, 0.036, 0, TAU);
    c.fill();
    ring(c, hx, 0.475, 0.036, 0.008, 'rgba(255,255,255,0.2)');
  }
  fillRR(c, -0.13, 0.41, 0.26, 0.14, 0.02, '#060709');
  strokeRR(c, -0.13, 0.41, 0.26, 0.14, 0.02, 'rgba(255,255,255,0.17)', 0.008);
  c.restore();
  // outer bevel
  strokeRR(c, CAS.x0, CAS.y0, CAS.x1 - CAS.x0, CAS.y1 - CAS.y0, 0.06, 'rgba(255,255,255,0.22)', 0.012);
  strokeRR(c, CAS.x0 + 0.012, CAS.y0 + 0.012, CAS.x1 - CAS.x0 - 0.024, CAS.y1 - CAS.y0 - 0.024, 0.05, 'rgba(0,0,0,0.55)', 0.01);
}

function drawCassetteFront(c: C2, sc: Scene) {
  // label strip on the upper half
  const lx0 = -0.8;
  const lx1 = 0.8;
  const ly0 = -0.5;
  const ly1 = CAS.winY0 - 0.005;
  c.save();
  c.beginPath();
  c.rect(lx0, ly0, lx1 - lx0, ly1 - ly0);
  c.clip();
  c.fillStyle = lin(c, 0, ly0, 0, ly1, [
    [0, '#f7f2e4'],
    [0.6, '#efe7d5'],
    [1, '#e2d8c2'],
  ]);
  c.fillRect(lx0, ly0, lx1 - lx0, ly1 - ly0);
  // top colour band
  c.fillStyle = lin(c, lx0, 0, lx1, 0, [
    [0, '#d2571f'],
    [0.55, '#e0702c'],
    [1, '#b9461a'],
  ]);
  c.fillRect(lx0, ly0, lx1 - lx0, 0.078);
  txt(c, 'SIR EROK', lx0 + 0.045, ly0 + 0.054, 0.068, '#fff6e8', { w: 800, spacing: 0.012 });
  txt(c, 'SIDE A', lx1 - 0.045, ly0 + 0.052, 0.045, 'rgba(255,246,232,0.92)', { w: 700, align: 'right', spacing: 0.008 });
  // printed lines
  const hasPic = !!sc.src;
  const tx1 = hasPic ? 0.38 : lx1 - 0.05;
  txt(c, 'MIXTAPE', lx0 + 0.045, ly0 + 0.175, hasPic ? 0.105 : 0.12, '#22252b', { w: 900, spacing: 0.008 });
  c.strokeStyle = 'rgba(34,37,43,0.75)';
  c.lineWidth = 0.008;
  c.beginPath();
  c.moveTo(lx0 + 0.045, ly0 + 0.195);
  c.lineTo(tx1 - 0.02, ly0 + 0.195);
  c.stroke();
  txt(c, 'TYPE I  ·  NORMAL POSITION  ·  90 MIN', lx0 + 0.045, ly0 + 0.24, 0.036, 'rgba(60,52,42,0.8)', { w: 600, spacing: 0.004 });
  txt(c, 'for the night drive', lx0 + 0.05, ly0 + 0.305, 0.056, '#2a3a68', { w: 700, italic: true, fam: SANS });
  // ruled writing lines
  c.strokeStyle = 'rgba(120,110,95,0.35)';
  c.lineWidth = 0.004;
  for (const yy of [ly0 + 0.268, ly0 + 0.318]) {
    c.beginPath();
    c.moveTo(lx0 + 0.045, yy);
    c.lineTo(tx1 - 0.02, yy);
    c.stroke();
  }
  if (sc.src) {
    // picture square at the right of the label
    const px = 0.42;
    const py = ly0 + 0.092;
    const ps = 0.28;
    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.fillRect(px - 0.006, py - 0.002, ps + 0.02, ps + 0.02);
    c.fillStyle = '#fbf7ec';
    c.fillRect(px - 0.012, py - 0.012, ps + 0.024, ps + 0.024);
    drawPic(c, sc.src, sc.print, sc.mono, px, py, ps, ps, 'cover');
    strokeRR(c, px, py, ps, ps, 0.004, 'rgba(0,0,0,0.35)', 0.005);
  }
  c.restore();
  // label shadow / edge
  c.strokeStyle = 'rgba(0,0,0,0.5)';
  c.lineWidth = 0.007;
  c.strokeRect(lx0, ly0, lx1 - lx0, ly1 - ly0);
  // window frame: double bevel around the transparent window
  strokeRR(c, CAS.winX0, CAS.winY0, CAS.winX1 - CAS.winX0, CAS.winY1 - CAS.winY0, 0.05, 'rgba(255,255,255,0.28)', 0.014);
  strokeRR(c, CAS.winX0 - 0.008, CAS.winY0 - 0.008, CAS.winX1 - CAS.winX0 + 0.016, CAS.winY1 - CAS.winY0 + 0.016, 0.055, 'rgba(0,0,0,0.7)', 0.012);
  strokeRR(c, CAS.winX0 + 0.01, CAS.winY0 + 0.01, CAS.winX1 - CAS.winX0 - 0.02, CAS.winY1 - CAS.winY0 - 0.02, 0.04, 'rgba(255,255,255,0.12)', 0.006);
  // bottom shell: groove and title
  c.strokeStyle = 'rgba(255,255,255,0.1)';
  c.lineWidth = 0.007;
  c.beginPath();
  c.moveTo(CAS.x0 + 0.05, 0.372);
  c.lineTo(CAS.x1 - 0.05, 0.372);
  c.stroke();
  txt(c, 'COMPACT CASSETTE', 0, 0.435, 0.042, 'rgba(205,212,220,0.62)', { w: 700, align: 'center', spacing: 0.02 });
  // corner screws
  for (const [sx, sy] of [
    [-0.82, -0.49],
    [0.82, -0.49],
    [-0.82, 0.49],
    [0.82, 0.49],
  ] as const) {
    cassetteScrew(c, sx, sy);
  }
  // gloss over the shell
  c.save();
  rr(c, CAS.x0, CAS.y0, CAS.x1 - CAS.x0, CAS.y1 - CAS.y0, 0.06);
  c.clip();
  glossStreak(c, -0.95, -0.62, 1.9, 1.24, 0.3, 0.07, 0.1);
  c.restore();
}

function styleCassette(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'cas-back', -0.95, -0.62, 1.9, 1.24, drawCassetteBack));
  drawSprite(c, sc, cassetteReel(sc, 0.235), CAS.reelL, CAS.reelY, 0.27, sc.spin);
  drawSprite(c, sc, cassetteReel(sc, 0.19), CAS.reelR, CAS.reelY, 0.27, sc.spin);
  drawLayer(c, layer(sc, 'cas-front', -0.95, -0.62, 1.9, 1.24, (cc) => drawCassetteFront(cc, sc), 0.05));
}

// =====================================================================================================
// 3. MiniDisc in its cartridge: smoky square shell, disc in the round window, sliding metal shutter
// =====================================================================================================

function mdBodyPath(c: C2) {
  const x0 = -0.69;
  const x1 = 0.69;
  const y0 = -0.67;
  const y1 = 0.67;
  const r = 0.085;
  const cut = 0.15;
  c.beginPath();
  c.moveTo(x0 + r, y0);
  c.lineTo(x1 - r, y0);
  c.quadraticCurveTo(x1, y0, x1, y0 + r);
  c.lineTo(x1, y1 - cut);
  c.lineTo(x1 - cut, y1);
  c.lineTo(x0 + r, y1);
  c.quadraticCurveTo(x0, y1, x0, y1 - r);
  c.lineTo(x0, y0 + r);
  c.quadraticCurveTo(x0, y0, x0 + r, y0);
  c.closePath();
}

function paintMinidiscFace(c: C2, r: number, d: { src: CdPicture | null; print: boolean; mono: boolean }) {
  c.save();
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.clip();
  // platinum reflective surface
  c.fillStyle = rad(c, -r * 0.25, -r * 0.3, r * 0.05, r * 1.1, [
    [0, '#fbfdff'],
    [0.3, '#d5dde7'],
    [0.55, '#f3f6fa'],
    [0.78, '#aeb9c6'],
    [1, '#e6ecf2'],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = conic(c, 30, 0, 0, [
    [0, 'rgba(255,255,255,0)'],
    [0.06, 'rgba(255,255,255,0.32)'],
    [0.14, 'rgba(255,255,255,0)'],
    [0.46, 'rgba(190,215,255,0)'],
    [0.54, 'rgba(220,235,255,0.26)'],
    [0.62, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(-r, -r, r * 2, r * 2);
  c.restore();
  for (let i = 0; i < 40; i++) {
    const r0 = r * (0.36 + (0.6 * i) / 39);
    ring(c, 0, 0, r0, Math.max(0.0018, r * 0.0026), i % 2 ? 'rgba(255,255,255,0.12)' : 'rgba(50,70,100,0.1)');
  }
  // printed label area
  if (d.src) {
    c.save();
    c.beginPath();
    c.arc(0, 0, r * 0.72, 0, TAU);
    c.clip();
    drawPic(c, d.src, d.print, d.mono, -r * 0.72, -r * 0.72, r * 1.44, r * 1.44, 'cover');
    c.restore();
  } else {
    c.fillStyle = lin(c, -r * 0.7, -r * 0.7, r * 0.7, r * 0.7, [
      [0, '#1b8a8f'],
      [0.55, '#0f5f6e'],
      [1, '#0b3c52'],
    ]);
    c.beginPath();
    c.arc(0, 0, r * 0.72, 0, TAU);
    c.fill();
    txt(c, 'MINIDISC', 0, -r * 0.12, r * 0.22, 'rgba(255,255,255,0.95)', { w: 900, align: 'center', base: 'middle', spacing: r * 0.02 });
    txt(c, '80 MIN  ·  MD', 0, r * 0.16, r * 0.11, 'rgba(210,240,245,0.9)', { w: 700, align: 'center', base: 'middle', spacing: r * 0.01 });
  }
  ring(c, 0, 0, r * 0.72, r * 0.02, 'rgba(255,255,255,0.55)');
  ring(c, 0, 0, r * 0.7, r * 0.01, 'rgba(40,60,80,0.35)');
  // metal centre clamp
  c.fillStyle = rad(c, 0, 0, r * 0.05, r * 0.36, [
    [0, '#f2f5f8'],
    [0.5, '#b8c1cb'],
    [0.82, '#eef2f6'],
    [1, '#8e99a5'],
  ]);
  c.beginPath();
  c.arc(0, 0, r * 0.34, 0, TAU);
  c.fill();
  ring(c, 0, 0, r * 0.34, r * 0.03, 'rgba(255,255,255,0.7)');
  ring(c, 0, 0, r * 0.31, r * 0.012, 'rgba(40,50,60,0.55)');
  for (let k = 0; k < 6; k++) {
    c.save();
    c.rotate((k * TAU) / 6);
    c.fillStyle = 'rgba(30,40,50,0.7)';
    c.beginPath();
    c.arc(r * 0.22, 0, r * 0.035, 0, TAU);
    c.fill();
    c.restore();
  }
  ring(c, 0, 0, r * 0.15, r * 0.03, 'rgba(255,255,255,0.8)');
  ring(c, 0, 0, r * 0.98, r * 0.028, 'rgba(255,255,255,0.7)');
  c.restore();
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, r * 0.095, r * 0.014, 'rgba(255,255,255,0.7)');
}

function mdScrew(c: C2, x: number, y: number) {
  c.fillStyle = '#0d1117';
  c.beginPath();
  c.arc(x, y, 0.019, 0, TAU);
  c.fill();
  ring(c, x, y, 0.019, 0.006, 'rgba(255,255,255,0.28)');
  c.strokeStyle = 'rgba(255,255,255,0.3)';
  c.lineWidth = 0.005;
  c.beginPath();
  c.moveTo(x - 0.011, y);
  c.lineTo(x + 0.011, y);
  c.stroke();
}

function drawMdBack(c: C2) {
  c.save();
  mdBodyPath(c);
  c.clip();
  c.fillStyle = lin(c, -0.7, -0.7, 0.7, 0.7, [
    [0, '#5b7188'],
    [0.3, '#33465b'],
    [0.65, '#1d2a38'],
    [1, '#111923'],
  ]);
  c.fillRect(-0.76, -0.74, 1.52, 1.48);
  // subtle top-left sheen
  c.fillStyle = lin(c, -0.69, -0.67, 0.1, 0.1, [
    [0, 'rgba(255,255,255,0.22)'],
    [0.45, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(-0.76, -0.74, 1.52, 1.48);
  // window recess (dark behind the disc)
  c.fillStyle = rad(c, 0, -0.02, 0.2, 0.58, [
    [0, '#0b1016'],
    [1, '#161f2a'],
  ]);
  c.beginPath();
  c.arc(0, -0.02, 0.565, 0, TAU);
  c.fill();
  // bottom shutter track
  fillRR(c, -0.52, 0.4, 1.04, 0.22, 0.03, '#0a0d12');
  c.restore();
  // body bevel
  c.save();
  mdBodyPath(c);
  c.strokeStyle = 'rgba(255,255,255,0.26)';
  c.lineWidth = 0.014;
  c.stroke();
  c.restore();
  // inner panel line
  c.save();
  c.globalAlpha = 0.5;
  strokeRR(c, -0.62, -0.6, 1.24, 0.56, 0.04, 'rgba(255,255,255,0.14)', 0.008);
  c.restore();
}

function drawMdFront(c: C2, sc: Scene) {
  // window bezel
  c.save();
  c.globalCompositeOperation = 'source-over';
  ring(c, 0, -0.02, 0.565, 0.034, conic(c, 200, 0, -0.02, [
    [0, '#e8eef5'],
    [0.25, '#7f8ea0'],
    [0.5, '#eef3f8'],
    [0.75, '#6a7888'],
    [1, '#e8eef5'],
  ]));
  ring(c, 0, -0.02, 0.55, 0.014, 'rgba(5,8,12,0.85)');
  ring(c, 0, -0.02, 0.585, 0.008, 'rgba(0,0,0,0.55)');
  c.restore();
  // top label
  c.save();
  rr(c, -0.55, -0.615, 1.1, 0.17, 0.022);
  c.clip();
  c.fillStyle = lin(c, 0, -0.615, 0, -0.445, [
    [0, '#f8f4e8'],
    [0.6, '#eee7d5'],
    [1, '#dfd5bf'],
  ]);
  c.fillRect(-0.55, -0.615, 1.1, 0.17);
  c.fillStyle = '#14515f';
  c.fillRect(-0.55, -0.615, 1.1, 0.045);
  txt(c, 'MINIDISC', -0.51, -0.547, 0.068, '#152a3a', { w: 900, spacing: 0.012 });
  txt(c, '80 MIN  ·  DIGITAL AUDIO', -0.51, -0.487, 0.032, 'rgba(55,50,42,0.82)', { w: 700, spacing: 0.004 });
  txt(c, 'MD', -0.51, -0.452, 0.026, 'rgba(55,50,42,0.7)', { w: 700, spacing: 0.008 });
  if (sc.src) {
    c.fillStyle = '#fbf7ec';
    c.fillRect(0.355, -0.598, 0.15, 0.14);
    drawPic(c, sc.src, sc.print, sc.mono, 0.362, -0.591, 0.136, 0.126, 'cover');
  }
  c.restore();
  strokeRR(c, -0.55, -0.615, 1.1, 0.17, 0.022, 'rgba(0,0,0,0.55)', 0.008);
  // embossed side ribs
  c.save();
  c.strokeStyle = 'rgba(255,255,255,0.13)';
  c.lineWidth = 0.008;
  for (const x of [-0.635, -0.615, 0.615, 0.635]) {
    c.beginPath();
    c.moveTo(x, -0.4);
    c.lineTo(x, 0.3);
    c.stroke();
  }
  c.restore();
  // write-protect tab bottom-left
  fillRR(c, -0.66, 0.52, 0.12, 0.1, 0.02, 'rgba(10,14,20,0.8)');
  strokeRR(c, -0.66, 0.52, 0.12, 0.1, 0.02, 'rgba(255,255,255,0.25)', 0.006);
  c.fillStyle = 'rgba(230,90,60,0.9)';
  c.beginPath();
  c.arc(-0.6, 0.57, 0.018, 0, TAU);
  c.fill();
  // screws
  for (const [sx, sy] of [
    [-0.6, -0.53],
    [0.6, -0.53],
    [-0.6, 0.35],
    [0.6, 0.35],
  ] as const) {
    mdScrew(c, sx, sy);
  }
  // MD mark above the slot
  txt(c, 'MD', 0.55, 0.38, 0.05, 'rgba(225,235,245,0.65)', { w: 900, align: 'right', spacing: 0.006 });
  // slot edges
  strokeRR(c, -0.52, 0.4, 1.04, 0.22, 0.03, 'rgba(0,0,0,0.6)', 0.01);
  // gloss
  c.save();
  mdBodyPath(c);
  c.clip();
  glossStreak(c, -0.76, -0.74, 1.52, 1.48, 0.32, 0.08, 0.13);
  c.restore();
}

function drawMdShutter(c: C2) {
  // brushed metal sliding shutter
  c.save();
  rr(c, -0.45, 0.41, 0.9, 0.2, 0.028);
  c.clip();
  c.fillStyle = lin(c, 0, 0.41, 0, 0.61, [
    [0, '#f3f6f9'],
    [0.2, '#c2cad3'],
    [0.45, '#eef2f6'],
    [0.7, '#98a3ae'],
    [0.88, '#d8dee5'],
    [1, '#8793a0'],
  ]);
  c.fillRect(-0.45, 0.41, 0.9, 0.2);
  // brushed lines
  const rnd = mulberry(91);
  for (let i = 0; i < 46; i++) {
    const y = 0.414 + rnd() * 0.192;
    c.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(30,40,50,0.14)';
    c.lineWidth = 0.003;
    c.beginPath();
    c.moveTo(-0.45, y);
    c.lineTo(0.45, y);
    c.stroke();
  }
  // slot window
  fillRR(c, -0.12, 0.452, 0.3, 0.116, 0.02, '#0a0c10');
  strokeRR(c, -0.12, 0.452, 0.3, 0.116, 0.02, 'rgba(255,255,255,0.35)', 0.006);
  // small notch and arrow
  c.fillStyle = 'rgba(20,25,32,0.75)';
  c.beginPath();
  c.moveTo(0.27, 0.51);
  c.lineTo(0.33, 0.48);
  c.lineTo(0.33, 0.54);
  c.closePath();
  c.fill();
  c.restore();
  strokeRR(c, -0.45, 0.41, 0.9, 0.2, 0.028, 'rgba(0,0,0,0.55)', 0.01);
  glossStreak(c, -0.45, 0.41, 0.9, 0.2, 0.36, 0.07, 0.2);
}

function styleMinidisc(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'md-back', -0.76, -0.74, 1.52, 1.48, drawMdBack));
  drawSprite(c, sc, sprite(sc, 'md-disc', 0.56, (cc) => paintMinidiscFace(cc, 0.54, sc)), 0, -0.02, 0.56, sc.spin);
  drawLayer(c, layer(sc, 'md-front', -0.76, -0.74, 1.52, 1.48, (cc) => drawMdFront(cc, sc), 0.04));
  // the shutter drifts slightly along its track
  const dx = 0.055 * Math.sin(sc.t * 1.15);
  drawLayer(c, layer(sc, 'md-shutter', -0.5, 0.38, 1.0, 0.26, drawMdShutter, 0.03), dx, 0);
}

// =====================================================================================================
// 4. 8 cm mini CD sliding out of a printed card sleeve
// =====================================================================================================

function drawMinicdSleeve(c: C2, sc: Scene) {
  // soft shadow under the card
  fillRR(c, -0.81, -0.77, 1.47, 1.6, 0.03, 'rgba(0,0,0,0.35)');
  c.save();
  rr(c, -0.85, -0.8, 1.47, 1.6, 0.03);
  c.clip();
  c.fillStyle = lin(c, -0.85, -0.8, 0.62, 0.8, [
    [0, '#f8f1e2'],
    [0.5, '#efe5d0'],
    [1, '#dfd2b8'],
  ]);
  c.fillRect(-0.85, -0.8, 1.47, 1.6);
  if (sc.src) {
    // album art panel
    c.fillStyle = 'rgba(0,0,0,0.22)';
    c.fillRect(-0.755, -0.455, 0.7, 0.7);
    c.fillStyle = '#fbf7ec';
    c.fillRect(-0.77, -0.47, 0.7, 0.7);
    drawPic(c, sc.src, sc.print, sc.mono, -0.755, -0.455, 0.67, 0.67, 'cover');
    strokeRR(c, -0.755, -0.455, 0.67, 0.67, 0.004, 'rgba(0,0,0,0.3)', 0.006);
  } else {
    // drawn sunburst artwork
    c.save();
    rr(c, -0.77, -0.47, 0.7, 0.7, 0.01);
    c.clip();
    c.fillStyle = lin(c, -0.77, -0.47, -0.07, 0.23, [
      [0, '#0f4c5c'],
      [0.6, '#12606b'],
      [1, '#0b3a4a'],
    ]);
    c.fillRect(-0.77, -0.47, 0.7, 0.7);
    c.fillStyle = lin(c, 0, -0.35, 0, 0.2, [
      [0, '#ffcf70'],
      [0.55, '#f08a3c'],
      [1, '#d9532b'],
    ]);
    c.beginPath();
    c.arc(-0.42, -0.13, 0.25, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(255,246,225,0.7)';
    c.lineWidth = 0.012;
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      c.arc(-0.42, -0.13, 0.3 + i * 0.055, 0.25, PI - 0.25);
      c.stroke();
    }
    c.fillStyle = 'rgba(255,246,225,0.85)';
    c.fillRect(-0.77, 0.12, 0.7, 0.11);
    txt(c, 'SIR EROK  ·  MINI CD', -0.42, 0.175, 0.05, '#12303a', { w: 800, align: 'center', base: 'middle', spacing: 0.008 });
    c.restore();
    strokeRR(c, -0.77, -0.47, 0.7, 0.7, 0.01, 'rgba(0,0,0,0.35)', 0.008);
  }
  // typography
  txt(c, 'SIR EROK', -0.78, -0.635, 0.15, '#16233c', { w: 900, spacing: 0.01 });
  txt(c, 'MINI CD  ·  SINGLE', -0.77, -0.53, 0.05, '#b23b1e', { w: 800, spacing: 0.018 });
  // bottom colour blocks
  const blocks: ReadonlyArray<readonly [number, number, string, string]> = [
    [-0.78, 0.33, '#12505c', '01'],
    [-0.25, 0.33, '#d95a2b', '02'],
    [0.28, 0.33, '#16233c', '03'],
  ];
  for (const [bx, by, col, label] of blocks) {
    fillRR(c, bx, by, 0.49, 0.2, 0.012, col);
    txt(c, label, bx + 0.035, by + 0.14, 0.08, 'rgba(255,250,240,0.9)', { w: 900 });
    txt(c, 'TRACK', bx + 0.14, by + 0.09, 0.026, 'rgba(255,250,240,0.72)', { w: 700, spacing: 0.006 });
    txt(c, 'SIR EROK', bx + 0.14, by + 0.145, 0.036, 'rgba(255,250,240,0.92)', { w: 800 });
  }
  // barcode strip
  const rnd = mulberry(52);
  let bx = -0.78;
  while (bx < 0.3) {
    const w = 0.008 + rnd() * 0.018;
    c.fillStyle = 'rgba(28,30,34,0.85)';
    c.fillRect(bx, 0.61, w, 0.115);
    bx += w + 0.006 + rnd() * 0.012;
  }
  txt(c, '5 060123 456789', -0.78, 0.755, 0.03, 'rgba(40,36,30,0.75)', { w: 600, spacing: 0.004 });
  txt(c, 'STEREO', 0.58, 0.755, 0.03, 'rgba(40,36,30,0.75)', { w: 700, align: 'right', spacing: 0.006 });
  // thin frame
  strokeRR(c, -0.81, -0.76, 1.39, 1.52, 0.015, 'rgba(60,48,32,0.4)', 0.006);
  // thumb notch cut into the right edge
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0.62, 0, 0.095, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
  // card edge highlight and notch rim
  strokeRR(c, -0.85, -0.8, 1.47, 1.6, 0.03, 'rgba(255,255,255,0.35)', 0.008);
  strokeRR(c, -0.85, -0.8, 1.47, 1.6, 0.03, 'rgba(60,48,32,0.5)', 0.006);
}

function styleMinicd(c: C2, sc: Scene) {
  const disc = sprite(sc, 'minicd-disc', 0.66, (cc) => paintCd(cc, 0.64, sc, { picR: 0.95, labelCol: '#e2572f', labelText: ['SIR EROK', 'MINI CD'] }));
  drawSprite(c, sc, disc, 0.3, 0, 0.66, sc.spin);
  drawLayer(c, layer(sc, 'minicd-sleeve', -0.88, -0.84, 1.54, 1.68, (cc) => drawMinicdSleeve(cc, sc), 0.07));
}

// =====================================================================================================
// 5. 12" vinyl LP in a printed paper sleeve
// =====================================================================================================

const SLEEVE = { x0: -1.32, y0: -1.05, w: 2.22, h: 2.13 } as const;

function drawVinylSleeve(c: C2) {
  const X0 = SLEEVE.x0;
  const Y0 = SLEEVE.y0;
  const W = SLEEVE.w;
  const H = SLEEVE.h;
  c.save();
  rr(c, X0, Y0, W, H, 0.03);
  c.clip();
  c.fillStyle = lin(c, X0, Y0, X0 + W, Y0 + H, [
    [0, '#f4eee0'],
    [0.4, '#e8dfcc'],
    [0.75, '#d8cdb8'],
    [1, '#c9bda6'],
  ]);
  c.fillRect(X0, Y0, W, H);
  fibres(c, X0, Y0, W, H, 280, 'rgba(120,100,70,0.45)', 5);
  // record ring wear
  c.fillStyle = rad(c, 0.02, 0.02, 0.86, 1.04, [
    [0, 'rgba(60,44,30,0)'],
    [0.7, 'rgba(60,44,30,0.14)'],
    [1, 'rgba(60,44,30,0)'],
  ]);
  c.fillRect(X0, Y0, W, H);
  ring(c, 0.02, 0.02, 0.985, 0.014, 'rgba(90,70,50,0.25)');
  // printed border
  const b = 0.055;
  c.strokeStyle = 'rgba(42,34,28,0.85)';
  c.lineWidth = 0.014;
  c.strokeRect(X0 + b + 0.14, Y0 + b, W - b * 2 - 0.14, H - b * 2);
  c.strokeStyle = 'rgba(42,34,28,0.45)';
  c.lineWidth = 0.006;
  c.strokeRect(X0 + b + 0.16, Y0 + b + 0.03, W - b * 2 - 0.2, H - b * 2 - 0.06);
  // dark spine band on the left with vertical text
  const bandW = 0.24;
  c.fillStyle = lin(c, X0 + b, 0, X0 + b + bandW, 0, [
    [0, '#1d1a18'],
    [0.85, '#26221f'],
    [1, '#151312'],
  ]);
  c.fillRect(X0 + b, Y0 + b, bandW, H - b * 2);
  c.strokeStyle = 'rgba(214,196,164,0.65)';
  c.lineWidth = 0.007;
  c.beginPath();
  c.moveTo(X0 + b + bandW + 0.03, Y0 + b);
  c.lineTo(X0 + b + bandW + 0.03, Y0 + H - b);
  c.stroke();
  c.save();
  c.translate(X0 + b + bandW / 2, Y0 + H / 2);
  c.rotate(-PI / 2);
  txt(c, 'SIR EROK  ·  SIDE A  ·  33⅓ RPM  ·  STEREO', 0, 0.008, 0.105, 'rgba(236,224,198,0.92)', { w: 700, align: 'center', base: 'middle', spacing: 0.012 });
  c.restore();
  // bottom strip text on the visible paper edge
  txt(c, 'HI-FI VINYL  ·  LONG PLAY  ·  MASTERED FOR THE NIGHT', X0 + W - b - 0.03, Y0 + H - b - 0.055, 0.062, 'rgba(42,34,28,0.8)', { w: 700, align: 'right', base: 'middle', spacing: 0.01 });
  // soft corner shading
  c.fillStyle = lin(c, X0, Y0, X0 + W, Y0 + H, [
    [0, 'rgba(255,255,255,0.14)'],
    [0.3, 'rgba(255,255,255,0)'],
    [0.75, 'rgba(60,44,30,0)'],
    [1, 'rgba(60,44,30,0.22)'],
  ]);
  c.fillRect(X0, Y0, W, H);
  c.restore();
  // edge line
  strokeRR(c, X0, Y0, W, H, 0.03, 'rgba(40,32,26,0.5)', 0.008);
}

function styleVinyl(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'vinyl-sleeve', SLEEVE.x0, SLEEVE.y0, SLEEVE.w, SLEEVE.h, drawVinylSleeve, 0.1));
  const disc = sprite(sc, 'vinyl-disc', 1.01, (cc) => paintVinyl(cc, 1.0, sc, { labelR: 0.335, labelText: ['SIDE A', '33⅓ RPM · STEREO'] }));
  drawSprite(c, sc, disc, 0, 0, 1.01, sc.spin);
}

// =====================================================================================================
// 6. 7" single in a picture sleeve
// =====================================================================================================

function drawSingleSleeve(c: C2, sc: Scene) {
  const X0 = -0.82;
  const Y0 = -0.8;
  const W = 1.6;
  const H = 1.6;
  // shadow
  fillRR(c, X0 + 0.03, Y0 + 0.04, W, H, 0.025, 'rgba(0,0,0,0.32)');
  c.save();
  rr(c, X0, Y0, W, H, 0.025);
  c.clip();
  if (sc.src) {
    c.fillStyle = '#f3e8d2';
    c.fillRect(X0, Y0, W, H);
    drawPic(c, sc.src, sc.print, sc.mono, X0 + 0.07, Y0 + 0.07, W - 0.14, H - 0.38, 'cover');
    // cream frame
    c.strokeStyle = '#f3e8d2';
    c.lineWidth = 0.05;
    c.strokeRect(X0 + 0.045, Y0 + 0.045, W - 0.09, H - 0.34);
  } else {
    // retro sunburst
    c.fillStyle = '#f3e8d2';
    c.fillRect(X0, Y0, W, H);
    const cols = ['#e2622f', '#f0b429', '#1f7a7a', '#f3e8d2', '#e2622f', '#16233c'];
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * TAU;
      const a1 = ((i + 1) / 24) * TAU;
      c.fillStyle = cols[i % cols.length];
      c.beginPath();
      c.moveTo(0.18, 0);
      c.arc(0.18, 0, 1.6, a0, a1);
      c.closePath();
      c.fill();
    }
    // inner disc ring behind the hole area
    c.fillStyle = 'rgba(243,232,210,0.9)';
    c.beginPath();
    c.arc(0.18, 0, 0.42, 0, TAU);
    c.fill();
  }
  // bottom title band
  c.fillStyle = lin(c, X0, 0.44, X0 + W, 0.8, [
    [0, '#f7edd8'],
    [1, '#e6d8bc'],
  ]);
  c.fillRect(X0, 0.44, W, 0.36);
  c.strokeStyle = 'rgba(30,25,20,0.75)';
  c.lineWidth = 0.012;
  c.beginPath();
  c.moveTo(X0 + 0.05, 0.44);
  c.lineTo(X0 + W - 0.05, 0.44);
  c.stroke();
  txt(c, 'SIR EROK', X0 + 0.09, 0.605, 0.17, '#1c1a24', { w: 900, spacing: 0.012 });
  txt(c, 'SIDE A  ·  45 RPM  ·  STEREO', X0 + 0.095, 0.705, 0.046, 'rgba(40,32,26,0.8)', { w: 700, spacing: 0.014 });
  txt(c, '7"', X0 + W - 0.09, 0.63, 0.15, '#c2451f', { w: 900, align: 'right' });
  txt(c, 'SINGLE', X0 + W - 0.09, 0.71, 0.042, 'rgba(40,32,26,0.8)', { w: 800, align: 'right', spacing: 0.014 });
  // spindle hole punched through the sleeve
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0.18, 0, 0.305, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
  // paper edge around the hole and the sleeve outline
  ring(c, 0.18, 0, 0.308, 0.014, 'rgba(250,240,220,0.85)');
  ring(c, 0.18, 0, 0.318, 0.006, 'rgba(30,25,20,0.6)');
  strokeRR(c, X0, Y0, W, H, 0.025, 'rgba(255,255,255,0.3)', 0.008);
  strokeRR(c, X0, Y0, W, H, 0.025, 'rgba(40,32,26,0.5)', 0.006);
}

function styleSingle7(c: C2, sc: Scene) {
  const disc = sprite(sc, 's7-disc', 0.8, (cc) => paintVinyl(cc, 0.78, sc, { labelR: 0.35, labelCol: '#f2b632', labelText: ['SIR EROK', 'SIDE A · 45 RPM'], labelTextCol: '#241a08' }));
  drawSprite(c, sc, disc, 0.18, 0, 0.8, sc.spin);
  drawLayer(c, layer(sc, 's7-sleeve', -0.86, -0.84, 1.68, 1.68, (cc) => drawSingleSleeve(cc, sc), 0.06));
}

// =====================================================================================================
// 7. Picture disc in a clear PVC sleeve with a card header
// =====================================================================================================

function paintPictureDisc(c: C2, sc: Scene) {
  c.save();
  // clear vinyl rim
  c.beginPath();
  c.arc(0, 0, 1.0, 0, TAU);
  c.clip();
  c.fillStyle = rad(c, 0, 0, 0.7, 1.02, [
    [0, 'rgba(220,235,250,0.1)'],
    [0.7, 'rgba(205,225,245,0.22)'],
    [1, 'rgba(230,242,255,0.3)'],
  ]);
  c.fillRect(-1, -1, 2, 2);
  // grooves in the clear rim
  for (let i = 0; i < 16; i++) {
    const r0 = 0.875 + (0.115 * i) / 15;
    ring(c, 0, 0, r0, 0.0024, i % 2 ? 'rgba(255,255,255,0.18)' : 'rgba(80,100,125,0.14)');
  }
  // printed picture disc face
  c.save();
  c.beginPath();
  c.arc(0, 0, 0.875, 0, TAU);
  c.clip();
  if (sc.src) drawPic(c, sc.src, sc.print, sc.mono, -0.875, -0.875, 1.75, 1.75, 'cover');
  else {
    c.fillStyle = lin(c, -0.875, -0.875, 0.875, 0.875, [
      [0, '#1a5f6e'],
      [0.5, '#123f58'],
      [1, '#0c2740'],
    ]);
    c.fillRect(-0.875, -0.875, 1.75, 1.75);
    c.fillStyle = lin(c, 0, -0.55, 0, 0.4, [
      [0, '#ffd27a'],
      [0.6, '#f08a3c'],
      [1, '#d9532b'],
    ]);
    c.beginPath();
    c.arc(0, -0.08, 0.36, 0, TAU);
    c.fill();
    txt(c, 'SIR EROK', 0, 0.5, 0.2, 'rgba(255,246,230,0.95)', { w: 900, align: 'center', base: 'middle', spacing: 0.02 });
    txt(c, 'PICTURE DISC', 0, 0.64, 0.075, 'rgba(255,246,230,0.8)', { w: 700, align: 'center', base: 'middle', spacing: 0.02 });
  }
  // glossy picture sheen
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = conic(c, 20, 0, 0, [
    [0, 'rgba(255,255,255,0)'],
    [0.08, 'rgba(255,255,255,0.22)'],
    [0.16, 'rgba(255,255,255,0)'],
    [0.5, 'rgba(255,255,255,0)'],
    [0.58, 'rgba(255,255,255,0.18)'],
    [0.66, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(-0.9, -0.9, 1.8, 1.8);
  c.restore();
  c.restore();
  ring(c, 0, 0, 0.875, 0.022, 'rgba(20,30,40,0.5)');
  ring(c, 0, 0, 0.878, 0.008, 'rgba(255,255,255,0.5)');
  ring(c, 0, 0, 0.99, 0.026, 'rgba(255,255,255,0.6)');
  ring(c, 0, 0, 0.965, 0.008, 'rgba(90,110,135,0.5)');
  // clear hub
  c.fillStyle = rad(c, 0, 0, 0.04, 0.17, [
    [0, 'rgba(240,247,255,0.75)'],
    [0.7, 'rgba(215,230,245,0.45)'],
    [1, 'rgba(215,230,245,0)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.17, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.165, 0.012, 'rgba(255,255,255,0.7)');
  ring(c, 0, 0, 0.11, 0.008, 'rgba(100,120,140,0.45)');
  c.restore();
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, 0.048, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, 0.056, 0.012, 'rgba(255,255,255,0.65)');
}

function drawPictureSleeve(c: C2, sc: Scene) {
  const [ir, ig, ib] = hexRgb(sc.ink);
  const edge = `rgba(${ir},${ig},${ib},0.55)`;
  const edgeSoft = `rgba(${ir},${ig},${ib},0.3)`;
  // card header strip
  c.save();
  rr(c, -1.13, -1.1, 2.26, 0.38, 0.02);
  c.clip();
  c.fillStyle = lin(c, -1.13, -1.1, 1.13, -0.72, [
    [0, '#f2e8d2'],
    [0.5, '#e6d9bd'],
    [1, '#d3c3a2'],
  ]);
  c.fillRect(-1.13, -1.1, 2.26, 0.38);
  fibres(c, -1.13, -1.1, 2.26, 0.38, 90, 'rgba(120,100,70,0.45)', 9);
  txt(c, 'SIR EROK', -1.05, -0.845, 0.15, '#1b2433', { w: 900, spacing: 0.012 });
  txt(c, 'PICTURE DISC  ·  LIMITED EDITION', -1.04, -0.775, 0.042, 'rgba(60,46,30,0.82)', { w: 700, spacing: 0.016 });
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, -0.935, 0.068, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, -0.935, 0.068, 0.02, 'rgba(255,255,255,0.5)');
  ring(c, 0, -0.935, 0.082, 0.008, 'rgba(60,46,30,0.55)');
  c.restore();
  strokeRR(c, -1.13, -1.1, 2.26, 0.38, 0.02, 'rgba(60,46,30,0.55)', 0.008);
  // clear PVC bag
  c.save();
  rr(c, -1.13, -0.73, 2.26, 1.91, 0.015);
  c.clip();
  c.fillStyle = lin(c, -1.13, -0.73, 1.13, 1.18, [
    [0, 'rgba(205,225,250,0.1)'],
    [0.45, 'rgba(180,205,235,0.04)'],
    [0.7, 'rgba(220,238,255,0.09)'],
    [1, 'rgba(170,195,225,0.07)'],
  ]);
  c.fillRect(-1.13, -0.73, 2.26, 1.91);
  glossStreak(c, -1.13, -0.73, 2.26, 1.91, 0.24, 0.06, 0.15);
  glossStreak(c, -1.13, -0.73, 2.26, 1.91, 0.62, 0.04, 0.1);
  // soft wrinkles
  c.strokeStyle = 'rgba(255,255,255,0.12)';
  c.lineWidth = 0.008;
  c.beginPath();
  c.moveTo(-1.05, 0.5);
  c.quadraticCurveTo(-0.6, 0.72, -0.35, 1.08);
  c.moveTo(0.95, -0.2);
  c.quadraticCurveTo(0.82, 0.3, 1.02, 0.72);
  c.stroke();
  c.restore();
  // seams: outline, bottom heat seal, right seam
  strokeRR(c, -1.13, -0.73, 2.26, 1.91, 0.015, edge, 0.014);
  c.strokeStyle = edgeSoft;
  c.lineWidth = 0.01;
  c.beginPath();
  c.moveTo(-1.1, 1.135);
  c.lineTo(1.1, 1.135);
  c.moveTo(-1.1, 1.16);
  c.lineTo(1.1, 1.16);
  c.moveTo(1.1, -0.7);
  c.lineTo(1.1, 1.16);
  c.stroke();
}

function stylePicturedisc(c: C2, sc: Scene) {
  const disc = sprite(sc, 'pd-disc', 1.02, (cc) => paintPictureDisc(cc, sc));
  drawSprite(c, sc, disc, 0, 0, 1.02, sc.spin);
  drawLayer(c, layer(sc, 'pd-sleeve', -1.15, -1.12, 2.3, 2.32, (cc) => drawPictureSleeve(cc, sc), 0.03));
}

// =====================================================================================================
// 8. Cardboard digipak gatefold: printed left panel, black tray with the disc on the right
// =====================================================================================================

function drawDigipakBack(c: C2, sc: Scene) {
  const lp = { x: -1.62, y: -0.8, w: 1.54, h: 1.6 };
  const rp = { x: -0.04, y: -0.8, w: 1.54, h: 1.6 };
  // soft shadow
  fillRR(c, lp.x + 0.04, lp.y + 0.05, 3.14, 1.62, 0.02, 'rgba(0,0,0,0.35)');
  // cardboard body (both panels + spine)
  c.fillStyle = lin(c, lp.x, lp.y, rp.x + rp.w, rp.y + rp.h, [
    [0, '#e2d6bd'],
    [0.5, '#d2c4a6'],
    [1, '#bfae8d'],
  ]);
  c.fillRect(-1.66, -0.82, 3.2, 1.64);
  // left panel art
  c.save();
  rr(c, lp.x, lp.y, lp.w, lp.h, 0.015);
  c.clip();
  if (sc.src) {
    drawPic(c, sc.src, sc.print, sc.mono, lp.x + 0.05, lp.y + 0.05, lp.w - 0.1, lp.h - 0.1, 'cover');
    c.fillStyle = lin(c, 0, 0.25, 0, 0.8, [
      [0, 'rgba(0,0,0,0)'],
      [1, 'rgba(0,0,0,0.72)'],
    ]);
    c.fillRect(lp.x, 0.2, lp.w, 0.62);
    txt(c, 'SIR EROK', lp.x + 0.1, 0.68, 0.17, '#ffffff', { w: 900, spacing: 0.01 });
    txt(c, 'THE ALBUM  ·  DELUXE EDITION', lp.x + 0.105, 0.76, 0.042, 'rgba(255,255,255,0.82)', { w: 700, spacing: 0.014 });
  } else {
    c.fillStyle = lin(c, lp.x, lp.y, lp.x + lp.w, lp.y + lp.h, [
      [0, '#0f3d4a'],
      [0.55, '#0b2b3a'],
      [1, '#071c29'],
    ]);
    c.fillRect(lp.x, lp.y, lp.w, lp.h);
    // big sun and stripes
    c.fillStyle = lin(c, 0, -0.45, 0, 0.25, [
      [0, '#ffd27a'],
      [0.55, '#f08a3c'],
      [1, '#d9532b'],
    ]);
    c.beginPath();
    c.arc(-0.85, -0.18, 0.5, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,246,225,0.16)';
    for (let i = 0; i < 5; i++) c.fillRect(lp.x, 0.12 + i * 0.09, lp.w, 0.035);
    txt(c, 'SIR EROK', lp.x + 0.1, 0.6, 0.19, '#fff6e4', { w: 900, spacing: 0.012 });
    txt(c, 'THE ALBUM  ·  DELUXE EDITION', lp.x + 0.105, 0.69, 0.042, 'rgba(255,246,228,0.82)', { w: 700, spacing: 0.014 });
  }
  // booklet peeking out at the top edge
  c.fillStyle = 'rgba(250,246,236,0.92)';
  c.fillRect(lp.x + 0.12, lp.y - 0.012, lp.w - 0.24, 0.045);
  c.strokeStyle = 'rgba(120,110,95,0.5)';
  c.lineWidth = 0.005;
  c.beginPath();
  c.moveTo(lp.x + 0.14, lp.y + 0.012);
  c.lineTo(lp.x + lp.w - 0.14, lp.y + 0.012);
  c.stroke();
  c.restore();
  strokeRR(c, lp.x, lp.y, lp.w, lp.h, 0.015, 'rgba(60,48,30,0.55)', 0.008);
  // right panel: black plastic tray
  c.save();
  rr(c, rp.x, rp.y, rp.w, rp.h, 0.015);
  c.clip();
  c.fillStyle = lin(c, rp.x, rp.y, rp.x + rp.w, rp.y + rp.h, [
    [0, '#1c1f24'],
    [0.5, '#131519'],
    [1, '#0a0b0e'],
  ]);
  c.fillRect(rp.x, rp.y, rp.w, rp.h);
  // disc recess
  c.fillStyle = rad(c, 0.73, 0, 0.1, 0.72, [
    [0, '#07080a'],
    [0.75, '#0d0f12'],
    [1, '#1a1d22'],
  ]);
  c.beginPath();
  c.arc(0.73, 0, 0.7, 0, TAU);
  c.fill();
  ring(c, 0.73, 0, 0.7, 0.03, 'rgba(255,255,255,0.12)');
  ring(c, 0.73, 0, 0.69, 0.012, 'rgba(0,0,0,0.75)');
  // tray ribs
  c.strokeStyle = 'rgba(255,255,255,0.06)';
  c.lineWidth = 0.008;
  for (let i = 0; i < 5; i++) {
    c.beginPath();
    c.moveTo(rp.x + 0.04, rp.y + 0.12 + i * 0.06);
    c.lineTo(rp.x + 0.2, rp.y + 0.12 + i * 0.06);
    c.stroke();
  }
  c.restore();
  strokeRR(c, rp.x, rp.y, rp.w, rp.h, 0.015, 'rgba(0,0,0,0.65)', 0.01);
  // spine fold between the panels
  c.fillStyle = 'rgba(70,55,35,0.55)';
  c.fillRect(-0.085, -0.82, 0.012, 1.64);
  c.fillStyle = 'rgba(255,255,255,0.22)';
  c.fillRect(-0.04, -0.82, 0.01, 1.64);
  // cardboard edge bevel
  c.strokeStyle = 'rgba(255,250,235,0.4)';
  c.lineWidth = 0.01;
  c.beginPath();
  c.moveTo(lp.x, lp.y);
  c.lineTo(rp.x + rp.w, rp.y);
  c.stroke();
}

function drawDigipakFront(c: C2) {
  // tray ring around the disc
  ring(c, 0.73, 0, 0.7, 0.034, conic(c, 210, 0.73, 0, [
    [0, 'rgba(230,236,242,0.55)'],
    [0.25, 'rgba(70,80,92,0.6)'],
    [0.5, 'rgba(240,244,248,0.5)'],
    [0.75, 'rgba(60,70,82,0.6)'],
    [1, 'rgba(230,236,242,0.55)'],
  ]));
  ring(c, 0.73, 0, 0.682, 0.01, 'rgba(0,0,0,0.7)');
  // tray clips
  for (let k = 0; k < 4; k++) {
    const a = (k * TAU) / 4 + PI / 4;
    const x = 0.73 + Math.cos(a) * 0.675;
    const y = Math.sin(a) * 0.675;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    fillRR(c, -0.045, -0.03, 0.09, 0.06, 0.02, 'rgba(190,200,210,0.6)');
    strokeRR(c, -0.045, -0.03, 0.09, 0.06, 0.02, 'rgba(0,0,0,0.5)', 0.006);
    c.restore();
  }
  // centre hub
  c.fillStyle = rad(c, 0.73, 0, 0.01, 0.115, [
    [0, '#2a2e34'],
    [0.65, '#15181c'],
    [1, '#0a0c0f'],
  ]);
  c.beginPath();
  c.arc(0.73, 0, 0.11, 0, TAU);
  c.fill();
  ring(c, 0.73, 0, 0.11, 0.016, 'rgba(255,255,255,0.3)');
  ring(c, 0.73, 0, 0.05, 0.014, 'rgba(255,255,255,0.45)');
  // tray edge text and gloss
  txt(c, 'SIR EROK  ·  DIGIPAK', 1.42, 0.765, 0.032, 'rgba(190,198,206,0.55)', { w: 700, align: 'right', spacing: 0.008 });
  c.save();
  rr(c, -0.04, -0.8, 1.54, 1.6, 0.015);
  c.clip();
  glossStreak(c, -0.04, -0.8, 1.54, 1.6, 0.3, 0.08, 0.08);
  c.restore();
  // panel edges
  strokeRR(c, -1.62, -0.8, 1.54, 1.6, 0.015, 'rgba(255,255,255,0.3)', 0.008);
  strokeRR(c, -0.04, -0.8, 1.54, 1.6, 0.015, 'rgba(255,255,255,0.14)', 0.008);
  // spine highlight
  c.fillStyle = 'rgba(255,255,255,0.25)';
  c.fillRect(-0.06, -0.8, 0.012, 1.6);
}

function styleDigipak(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'digi-back', -1.68, -0.88, 3.2, 1.76, (cc) => drawDigipakBack(cc, sc), 0.07));
  const disc = sprite(sc, 'digi-disc', 0.65, (cc) => paintCd(cc, 0.64, sc, { picR: 0.955, labelCol: '#1c6e7a', labelText: ['SIR EROK', 'DIGIPAK'] }));
  drawSprite(c, sc, disc, 0.73, 0, 0.65, sc.spin);
  drawLayer(c, layer(sc, 'digi-front', -1.68, -0.88, 3.2, 1.76, drawDigipakFront));
}

// =====================================================================================================
// 9. Tinted slim jewel case with a printed booklet behind a black tray
// =====================================================================================================

function drawSlimBack(c: C2, sc: Scene) {
  // tinted translucent shell
  fillRR(c, -1.06, -0.96, 1.96, 1.92, 0.04, 'rgba(0,0,0,0.35)');
  c.save();
  rr(c, -1.02, -0.92, 1.88, 1.84, 0.035);
  c.clip();
  c.fillStyle = lin(c, -1.02, -0.92, 0.86, 0.92, [
    [0, 'rgba(130,180,240,0.42)'],
    [0.45, 'rgba(60,105,170,0.4)'],
    [1, 'rgba(20,45,95,0.48)'],
  ]);
  c.fillRect(-1.02, -0.92, 1.88, 1.84);
  // booklet
  c.fillStyle = '#f4f0e6';
  c.fillRect(-0.95, -0.86, 1.72, 1.72);
  c.save();
  c.beginPath();
  c.rect(-0.94, -0.85, 1.7, 1.7);
  c.clip();
  if (sc.src) drawPic(c, sc.src, sc.print, sc.mono, -0.94, -0.85, 1.7, 1.7, 'cover');
  else {
    c.fillStyle = lin(c, -0.94, -0.85, 0.76, 0.85, [
      [0, '#123b52'],
      [0.55, '#0c2a3f'],
      [1, '#081a2c'],
    ]);
    c.fillRect(-0.94, -0.85, 1.7, 1.7);
    c.fillStyle = lin(c, 0, -0.6, 0, 0.1, [
      [0, '#ffd27a'],
      [0.6, '#ef8a3c'],
      [1, '#d4502a'],
    ]);
    c.beginPath();
    c.arc(-0.1, -0.22, 0.36, 0, TAU);
    c.fill();
    txt(c, 'SIR EROK', -0.84, 0.46, 0.16, 'rgba(255,246,230,0.95)', { w: 900, spacing: 0.01 });
    txt(c, 'THE SINGLE', -0.835, 0.57, 0.052, 'rgba(255,246,230,0.75)', { w: 700, spacing: 0.018 });
  }
  c.restore();
  // black tray and disc seat
  c.fillStyle = rad(c, 0, 0, 0.3, 0.9, [
    [0, '#101216'],
    [0.75, '#16191e'],
    [1, '#0a0b0e'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.88, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.87, 0.03, 'rgba(255,255,255,0.12)');
  ring(c, 0, 0, 0.855, 0.012, 'rgba(0,0,0,0.8)');
  // tray hub
  c.fillStyle = '#1d2025';
  c.beginPath();
  c.arc(0, 0, 0.14, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.14, 0.018, 'rgba(255,255,255,0.22)');
  c.restore();
  strokeRR(c, -1.02, -0.92, 1.88, 1.84, 0.035, 'rgba(200,225,255,0.5)', 0.012);
}

function drawSlimFront(c: C2) {
  // blue spine strip with vertical title on the left
  c.save();
  rr(c, -1.02, -0.92, 0.17, 1.84, 0.02);
  c.clip();
  c.fillStyle = lin(c, -1.02, 0, -0.85, 0, [
    [0, '#1e58b0'],
    [0.5, '#15408c'],
    [1, '#0c2a60'],
  ]);
  c.fillRect(-1.02, -0.92, 0.17, 1.84);
  c.save();
  c.translate(-0.935, 0);
  c.rotate(-PI / 2);
  txt(c, 'SIR EROK  ·  CD SINGLE', 0, 0.004, 0.075, 'rgba(240,247,255,0.95)', { w: 800, align: 'center', base: 'middle', spacing: 0.012 });
  c.restore();
  c.restore();
  strokeRR(c, -1.02, -0.92, 0.17, 1.84, 0.02, 'rgba(10,25,55,0.7)', 0.008);
  // plastic tint over the booklet / tray
  c.save();
  rr(c, -0.85, -0.92, 1.71, 1.84, 0.02);
  c.clip();
  c.fillStyle = lin(c, -0.85, -0.92, 0.86, 0.92, [
    [0, 'rgba(150,200,255,0.12)'],
    [0.5, 'rgba(90,140,210,0.05)'],
    [1, 'rgba(40,80,150,0.1)'],
  ]);
  c.fillRect(-0.85, -0.92, 1.71, 1.84);
  glossStreak(c, -0.85, -0.92, 1.71, 1.84, 0.24, 0.07, 0.16);
  glossStreak(c, -0.85, -0.92, 1.71, 1.84, 0.68, 0.04, 0.1);
  c.restore();
  // tray ring rim
  ring(c, 0, 0, 0.855, 0.03, conic(c, 200, 0, 0, [
    [0, 'rgba(225,238,255,0.5)'],
    [0.25, 'rgba(60,80,110,0.55)'],
    [0.5, 'rgba(235,245,255,0.45)'],
    [0.75, 'rgba(50,70,100,0.55)'],
    [1, 'rgba(225,238,255,0.5)'],
  ]));
  ring(c, 0, 0, 0.83, 0.008, 'rgba(10,15,25,0.55)');
  // clear hub ring over the disc hole
  c.fillStyle = rad(c, 0, 0, 0.03, 0.145, [
    [0, 'rgba(240,248,255,0.65)'],
    [0.65, 'rgba(190,215,245,0.3)'],
    [1, 'rgba(190,215,245,0)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.145, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.14, 0.018, 'rgba(235,245,255,0.55)');
  ring(c, 0, 0, 0.095, 0.012, 'rgba(20,30,45,0.5)');
  // latch notch on the right edge
  fillRR(c, 0.79, -0.1, 0.065, 0.2, 0.02, 'rgba(220,238,255,0.35)');
  strokeRR(c, 0.79, -0.1, 0.065, 0.2, 0.02, 'rgba(20,40,70,0.5)', 0.006);
  // hinge clips top-left / bottom-left
  for (const yy of [-0.92, 0.86] as const) {
    fillRR(c, -0.85, yy, 0.09, 0.06, 0.015, 'rgba(225,240,255,0.4)');
    strokeRR(c, -0.85, yy, 0.09, 0.06, 0.015, 'rgba(15,35,70,0.5)', 0.006);
  }
  // shell outline bevel
  strokeRR(c, -1.02, -0.92, 1.88, 1.84, 0.035, 'rgba(215,235,255,0.55)', 0.012);
  strokeRR(c, -1.01, -0.91, 1.86, 1.82, 0.03, 'rgba(10,25,55,0.55)', 0.008);
}

function styleSlimcase(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'slim-back', -1.08, -0.98, 2.0, 1.96, (cc) => drawSlimBack(cc, sc), 0.03));
  const disc = sprite(sc, 'slim-disc', 0.8, (cc) => paintCd(cc, 0.79, sc, { picR: 0.955, labelCol: '#1f7a8a', labelText: ['SIR EROK', 'CD SINGLE'] }));
  drawSprite(c, sc, disc, 0, 0, 0.8, sc.spin);
  drawLayer(c, layer(sc, 'slim-front', -1.08, -0.98, 2.0, 1.96, drawSlimFront));
}

// =====================================================================================================
// 10. CD-R in a tyvek envelope: paper fibres, flap, round window, red marker writing and a stamp
// =====================================================================================================

function envelopeBody(c: C2) {
  rr(c, -1.06, -1.02, 2.02, 2.04, 0.02);
}

function drawEnvelopeBack(c: C2) {
  fillRR(c, -1.02, -0.97, 2.02, 2.06, 0.02, 'rgba(0,0,0,0.35)');
  c.save();
  envelopeBody(c);
  c.clip();
  c.fillStyle = lin(c, -1.06, -1.02, 0.96, 1.02, [
    [0, '#f6f1e5'],
    [0.5, '#ece4d2'],
    [1, '#dcd2bd'],
  ]);
  c.fillRect(-1.06, -1.02, 2.02, 2.04);
  fibres(c, -1.06, -1.02, 2.02, 2.04, 420, 'rgba(150,135,105,0.4)', 11);
  fibres(c, -1.06, -1.02, 2.02, 2.04, 160, 'rgba(255,255,255,0.6)', 13);
  c.restore();
}

function drawEnvelopeFront(c: C2, sc: Scene) {
  c.save();
  envelopeBody(c);
  c.clip();
  c.fillStyle = lin(c, -1.06, -1.02, 0.96, 1.02, [
    [0, '#f8f3e7'],
    [0.5, '#efe7d5'],
    [1, '#e0d6c1'],
  ]);
  c.fillRect(-1.06, -1.02, 2.02, 2.04);
  fibres(c, -1.06, -1.02, 2.02, 2.04, 420, 'rgba(150,135,105,0.38)', 11);
  fibres(c, -1.06, -1.02, 2.02, 2.04, 140, 'rgba(255,255,255,0.55)', 13);
  // fold seam on the left (envelope construction)
  c.strokeStyle = 'rgba(130,115,90,0.25)';
  c.lineWidth = 0.008;
  c.beginPath();
  c.moveTo(-0.72, -1.02);
  c.lineTo(-1.06, 0.05);
  c.moveTo(-0.72, 1.02);
  c.lineTo(-1.06, 0.05);
  c.stroke();
  // round window punched through the paper
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, 0.43, 0, TAU);
  c.fill();
  c.restore();
  // clear film in the window
  c.save();
  c.beginPath();
  c.arc(0, 0, 0.43, 0, TAU);
  c.clip();
  c.fillStyle = 'rgba(225,238,252,0.07)';
  c.fillRect(-0.43, -0.43, 0.86, 0.86);
  glossStreak(c, -0.43, -0.43, 0.86, 0.86, 0.36, 0.09, 0.16);
  c.restore();
  ring(c, 0, 0, 0.43, 0.016, 'rgba(110,95,70,0.65)');
  ring(c, 0, 0, 0.445, 0.008, 'rgba(255,255,255,0.5)');
  // flap folded down over the top
  const flapShadow = () => {
    c.beginPath();
    c.moveTo(-1.06, -1.02);
    c.lineTo(0, -0.31);
    c.lineTo(0.96, -1.02);
    c.closePath();
  };
  c.save();
  c.translate(0, 0.028);
  flapShadow();
  c.fillStyle = 'rgba(90,75,50,0.35)';
  c.fill();
  c.restore();
  c.save();
  flapShadow();
  c.clip();
  c.fillStyle = lin(c, 0, -1.02, 0, -0.31, [
    [0, '#faf5ea'],
    [0.6, '#f0e8d6'],
    [1, '#e4dac4'],
  ]);
  c.fillRect(-1.06, -1.02, 2.02, 0.71);
  fibres(c, -1.06, -1.02, 2.02, 0.71, 160, 'rgba(150,135,105,0.35)', 17);
  c.restore();
  c.strokeStyle = 'rgba(130,112,82,0.55)';
  c.lineWidth = 0.012;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-1.06, -1.02);
  c.lineTo(0, -0.31);
  c.lineTo(0.96, -1.02);
  c.stroke();
  // red marker writing
  c.save();
  c.globalAlpha = 0.92;
  txt(c, 'SIR EROK', -0.86, 0.46, 0.21, '#c23a2b', { w: 800, italic: true, rot: -0.05, spacing: 0.006 });
  c.strokeStyle = '#c23a2b';
  c.lineWidth = 0.014;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-0.85, 0.5);
  c.quadraticCurveTo(-0.45, 0.56, -0.02, 0.5);
  c.stroke();
  txt(c, 'MIXTAPE 01', -0.84, 0.7, 0.13, '#c23a2b', { w: 700, italic: true, rot: -0.03 });
  txt(c, 'TO: YOU', -0.84, 0.87, 0.085, '#c23a2b', { w: 700, italic: true, rot: -0.02 });
  c.restore();
  // stamp top-right
  const st = { x: 0.5, y: -0.93, w: 0.34, h: 0.3 };
  c.save();
  c.fillStyle = '#fbf7ec';
  c.fillRect(st.x - 0.015, st.y - 0.015, st.w + 0.03, st.h + 0.03);
  c.fillStyle = lin(c, st.x, st.y, st.x + st.w, st.y + st.h, [
    [0, '#1c3f78'],
    [0.6, '#12305e'],
    [1, '#0b2042'],
  ]);
  c.fillRect(st.x, st.y, st.w, st.h);
  c.fillStyle = '#f4e6c4';
  c.beginPath();
  c.arc(st.x + st.w / 2, st.y + st.h * 0.4, 0.07, 0, TAU);
  c.fill();
  c.fillStyle = '#12305e';
  c.beginPath();
  c.arc(st.x + st.w / 2, st.y + st.h * 0.4, 0.045, 0, TAU);
  c.fill();
  txt(c, 'SIR EROK', st.x + st.w / 2, st.y + st.h * 0.72, 0.045, '#f4e6c4', { w: 800, align: 'center', base: 'middle', spacing: 0.004 });
  txt(c, 'POST  01', st.x + st.w / 2, st.y + st.h * 0.87, 0.03, 'rgba(244,230,196,0.8)', { w: 700, align: 'center', base: 'middle', spacing: 0.004 });
  // perforated edge dots
  c.fillStyle = '#fbf7ec';
  for (let i = 0; i <= 8; i++) {
    c.beginPath();
    c.arc(st.x - 0.015 + (i * (st.w + 0.03)) / 8, st.y - 0.015, 0.012, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(st.x - 0.015 + (i * (st.w + 0.03)) / 8, st.y + st.h + 0.015, 0.012, 0, TAU);
    c.fill();
  }
  c.restore();
  // thumb notch on the right edge (reveals the disc edge)
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0.96, 0.02, 0.06, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0.96, 0.02, 0.06, 0.01, 'rgba(110,95,70,0.55)');
  c.restore();
  // outer edge
  strokeRR(c, -1.06, -1.02, 2.02, 2.04, 0.02, 'rgba(120,105,80,0.55)', 0.01);
  strokeRR(c, -1.055, -1.015, 2.01, 2.03, 0.018, 'rgba(255,255,255,0.35)', 0.006);
}

function styleEnvelope(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'env-back', -1.12, -1.12, 2.24, 2.24, drawEnvelopeBack, 0.08));
  const disc = sprite(sc, 'env-disc', 1.0, (cc) => paintCd(cc, 0.98, sc, { picR: 0.46, dye: true, hubR: 0.17, holeR: 0.075, labelCol: '#f7f5ef', labelText: ['SIR EROK', 'MIX 01'], labelTextCol: '#26262a' }));
  drawSprite(c, sc, disc, 0.05, 0, 1.0, sc.spin);
  drawLayer(c, layer(sc, 'env-front', -1.12, -1.12, 2.24, 2.24, (cc) => drawEnvelopeFront(cc, sc), 0.07));
}

function inkCol(sc: Scene, a: number): string {
  const [r, g, b] = hexRgb(sc.ink);
  return `rgba(${r},${g},${b},${a})`;
}

// =====================================================================================================
// 11. Spindle of CDs in a clear cake box
// =====================================================================================================

function drawSpindleBack(c: C2) {
  c.fillStyle = 'rgba(0,0,0,0.38)';
  c.beginPath();
  c.arc(0.03, 0.05, 1.17, 0, TAU);
  c.fill();
  // translucent tub
  c.fillStyle = rad(c, -0.25, -0.3, 0.1, 1.25, [
    [0, 'rgba(215,235,255,0.34)'],
    [0.5, 'rgba(140,175,215,0.34)'],
    [0.85, 'rgba(80,112,150,0.42)'],
    [1, 'rgba(50,75,105,0.5)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 1.16, 0, TAU);
  c.fill();
  // stack of discs seen edge-on
  for (let i = 0; i < 9; i++) {
    const r0 = 0.94 + i * 0.0105;
    ring(c, 0, 0, r0, 0.0055, i % 2 ? 'rgba(245,248,252,0.6)' : 'rgba(15,20,28,0.45)');
  }
  // tub wall ribs
  for (let i = 0; i < 54; i++) {
    const a = (i / 54) * TAU;
    c.strokeStyle = i % 2 ? 'rgba(255,255,255,0.2)' : 'rgba(20,35,55,0.22)';
    c.lineWidth = 0.012;
    c.beginPath();
    c.moveTo(Math.cos(a) * 1.035, Math.sin(a) * 1.035);
    c.lineTo(Math.cos(a) * 1.155, Math.sin(a) * 1.155);
    c.stroke();
  }
}

function drawSpindleFront(c: C2, sc: Scene) {
  // lid rim
  ring(c, 0, 0, 1.085, 0.145, conic(c, 20, 0, 0, [
    [0, 'rgba(235,246,255,0.34)'],
    [0.12, 'rgba(255,255,255,0.14)'],
    [0.3, 'rgba(90,120,155,0.3)'],
    [0.5, 'rgba(235,246,255,0.3)'],
    [0.62, 'rgba(255,255,255,0.12)'],
    [0.8, 'rgba(90,120,155,0.3)'],
    [1, 'rgba(235,246,255,0.34)'],
  ]));
  ring(c, 0, 0, 1.16, 0.018, inkCol(sc, 0.5));
  ring(c, 0, 0, 1.155, 0.008, 'rgba(255,255,255,0.55)');
  ring(c, 0, 0, 1.015, 0.016, inkCol(sc, 0.42));
  ring(c, 0, 0, 1.022, 0.008, 'rgba(255,255,255,0.5)');
  // three lid clips
  for (let k = 0; k < 3; k++) {
    const a = -PI / 2 + (k * TAU) / 3;
    c.save();
    c.translate(Math.cos(a) * 1.085, Math.sin(a) * 1.085);
    c.rotate(a);
    fillRR(c, -0.075, -0.085, 0.15, 0.17, 0.03, 'rgba(230,242,255,0.5)');
    strokeRR(c, -0.075, -0.085, 0.15, 0.17, 0.03, inkCol(sc, 0.45), 0.01);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.fillRect(-0.04, -0.06, 0.03, 0.12);
    c.restore();
  }
  // spindle hub
  c.fillStyle = rad(c, 0, 0, 0.02, 0.2, [
    [0, 'rgba(245,250,255,0.7)'],
    [0.55, 'rgba(200,220,245,0.45)'],
    [1, 'rgba(150,175,205,0.2)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.2, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.2, 0.018, 'rgba(255,255,255,0.65)');
  ring(c, 0, 0, 0.14, 0.012, inkCol(sc, 0.4));
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3 + 0.3;
    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = 0.014;
    c.beginPath();
    c.moveTo(Math.cos(a) * 0.07, Math.sin(a) * 0.07);
    c.lineTo(Math.cos(a) * 0.18, Math.sin(a) * 0.18);
    c.stroke();
  }
  // spindle pin
  c.fillStyle = rad(c, 0, 0, 0.005, 0.07, [
    [0, '#e8eef5'],
    [0.6, '#9aa7b6'],
    [1, '#4e5a68'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.065, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.065, 0.014, 'rgba(20,30,45,0.65)');
  ring(c, 0, 0, 0.03, 0.01, 'rgba(255,255,255,0.6)');
  // gloss over the lid
  c.save();
  c.beginPath();
  c.arc(0, 0, 1.16, 0, TAU);
  c.clip();
  glossStreak(c, -1.16, -1.16, 2.32, 2.32, 0.3, 0.07, 0.14);
  glossStreak(c, -1.16, -1.16, 2.32, 2.32, 0.66, 0.04, 0.08);
  c.restore();
}

function styleSpindle(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'spindle-back', -1.22, -1.22, 2.44, 2.44, drawSpindleBack, 0.04));
  const disc = sprite(sc, 'spindle-disc', 0.94, (cc) => paintCd(cc, 0.92, sc, { picR: 0.955, labelCol: '#2a6f8a', labelText: ['SIR EROK', 'CD-R 80'] }));
  drawSprite(c, sc, disc, 0, 0, 0.94, sc.spin);
  drawLayer(c, layer(sc, 'spindle-front', -1.22, -1.22, 2.44, 2.44, (cc) => drawSpindleFront(cc, sc)));
}

// =====================================================================================================
// 12. CD in a clear plastic wallet sleeve with a flap and snap
// =====================================================================================================

function drawWalletBack(c: C2, sc: Scene) {
  fillRR(c, -1.06, -0.98, 2.24, 2.16, 0.05, 'rgba(0,0,0,0.35)');
  // clear plastic back
  c.save();
  rr(c, -1.1, -1.02, 2.2, 2.12, 0.05);
  c.clip();
  c.fillStyle = lin(c, -1.1, -1.02, 1.1, 1.1, [
    [0, 'rgba(205,225,250,0.18)'],
    [0.5, 'rgba(170,198,230,0.1)'],
    [1, 'rgba(195,218,245,0.14)'],
  ]);
  c.fillRect(-1.1, -1.02, 2.2, 2.12);
  // paper insert
  c.fillStyle = '#f6f2e8';
  c.fillRect(-0.96, -0.9, 1.92, 1.88);
  c.save();
  c.beginPath();
  c.rect(-0.93, -0.87, 1.86, 1.82);
  c.clip();
  if (sc.src) drawPic(c, sc.src, sc.print, sc.mono, -0.93, -0.87, 1.86, 1.82, 'cover');
  else {
    c.fillStyle = lin(c, -0.93, -0.87, 0.93, 0.95, [
      [0, '#f7efe0'],
      [0.55, '#efe2cc'],
      [1, '#dfd0b5'],
    ]);
    c.fillRect(-0.93, -0.87, 1.86, 1.82);
    c.fillStyle = lin(c, 0, -0.7, 0, 0.1, [
      [0, '#e04a2a'],
      [0.6, '#c7321c'],
      [1, '#9e2414'],
    ]);
    c.beginPath();
    c.arc(0, -0.32, 0.44, 0, TAU);
    c.fill();
    txt(c, 'SIR EROK', 0, 0.42, 0.22, '#1c1a24', { w: 900, align: 'center', base: 'middle', spacing: 0.02 });
    txt(c, 'THE COLLECTION', 0, 0.56, 0.06, 'rgba(40,32,26,0.8)', { w: 700, align: 'center', base: 'middle', spacing: 0.02 });
    strokeRR(c, -0.86, -0.8, 1.72, 1.68, 0.01, 'rgba(40,32,26,0.55)', 0.008);
  }
  c.restore();
  strokeRR(c, -0.96, -0.9, 1.92, 1.88, 0.01, 'rgba(255,255,255,0.6)', 0.012);
  c.restore();
  strokeRR(c, -1.1, -1.02, 2.2, 2.12, 0.05, inkCol(sc, 0.5), 0.012);
}

function drawWalletFront(c: C2, sc: Scene) {
  // clear front film
  c.save();
  rr(c, -1.1, -1.02, 2.2, 2.12, 0.05);
  c.clip();
  c.fillStyle = lin(c, -1.1, -1.02, 1.1, 1.1, [
    [0, 'rgba(215,235,255,0.12)'],
    [0.45, 'rgba(170,200,235,0.03)'],
    [0.7, 'rgba(210,232,255,0.1)'],
    [1, 'rgba(160,190,225,0.06)'],
  ]);
  c.fillRect(-1.1, -1.02, 2.2, 2.12);
  glossStreak(c, -1.1, -1.02, 2.2, 2.12, 0.26, 0.06, 0.16);
  glossStreak(c, -1.1, -1.02, 2.2, 2.12, 0.63, 0.035, 0.1);
  // soft plastic wrinkles
  c.strokeStyle = 'rgba(255,255,255,0.13)';
  c.lineWidth = 0.01;
  c.beginPath();
  c.moveTo(-1.0, 0.62);
  c.quadraticCurveTo(-0.55, 0.78, -0.3, 1.05);
  c.moveTo(0.98, -0.1);
  c.quadraticCurveTo(0.84, 0.4, 1.02, 0.8);
  c.stroke();
  c.restore();
  // folded flap at the top
  c.save();
  const flap = () => {
    c.beginPath();
    c.moveTo(-1.1, -1.02);
    c.lineTo(1.1, -1.02);
    c.lineTo(1.1, -0.64);
    c.quadraticCurveTo(1.1, -0.56, 1.02, -0.56);
    c.lineTo(-1.02, -0.56);
    c.quadraticCurveTo(-1.1, -0.56, -1.1, -0.64);
    c.closePath();
  };
  c.save();
  c.translate(0, 0.02);
  flap();
  c.fillStyle = 'rgba(0,0,0,0.28)';
  c.fill();
  c.restore();
  flap();
  c.clip();
  c.fillStyle = lin(c, -1.1, -1.02, 1.1, -0.56, [
    [0, 'rgba(225,242,255,0.26)'],
    [0.5, 'rgba(185,212,242,0.14)'],
    [1, 'rgba(215,235,255,0.2)'],
  ]);
  c.fillRect(-1.1, -1.02, 2.2, 0.46);
  glossStreak(c, -1.1, -1.02, 2.2, 0.46, 0.3, 0.1, 0.18);
  c.restore();
  // flap edge and seam
  c.strokeStyle = inkCol(sc, 0.5);
  c.lineWidth = 0.012;
  c.beginPath();
  c.moveTo(-1.1, -0.56);
  c.lineTo(1.1, -0.56);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.4)';
  c.lineWidth = 0.008;
  c.beginPath();
  c.moveTo(-1.08, -0.58);
  c.lineTo(1.08, -0.58);
  c.stroke();
  // snap button
  c.fillStyle = rad(c, 0, -0.78, 0.01, 0.09, [
    [0, 'rgba(255,255,255,0.85)'],
    [0.65, 'rgba(210,228,248,0.6)'],
    [1, 'rgba(150,175,205,0.5)'],
  ]);
  c.beginPath();
  c.arc(0, -0.78, 0.085, 0, TAU);
  c.fill();
  ring(c, 0, -0.78, 0.085, 0.016, inkCol(sc, 0.5));
  ring(c, 0, -0.78, 0.05, 0.012, 'rgba(255,255,255,0.7)');
  c.fillStyle = 'rgba(120,145,175,0.45)';
  c.beginPath();
  c.arc(0, -0.78, 0.032, 0, TAU);
  c.fill();
  // heat-sealed edges (double seam lines)
  c.strokeStyle = inkCol(sc, 0.4);
  c.lineWidth = 0.01;
  c.beginPath();
  c.moveTo(-1.02, 1.0);
  c.lineTo(-1.02, -0.48);
  c.moveTo(1.02, 1.0);
  c.lineTo(1.02, -0.48);
  c.moveTo(-1.02, 1.0);
  c.lineTo(1.02, 1.0);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.32)';
  c.lineWidth = 0.006;
  c.beginPath();
  c.moveTo(-0.99, 0.97);
  c.lineTo(-0.99, -0.48);
  c.moveTo(0.99, 0.97);
  c.lineTo(0.99, -0.48);
  c.moveTo(-0.99, 0.97);
  c.lineTo(0.99, 0.97);
  c.stroke();
  // thumb notch on the right edge
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(1.1, 0.16, 0.075, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 1.1, 0.16, 0.075, 0.01, inkCol(sc, 0.45));
  // outline
  strokeRR(c, -1.1, -1.02, 2.2, 2.12, 0.05, inkCol(sc, 0.55), 0.014);
  strokeRR(c, -1.09, -1.01, 2.18, 2.1, 0.048, 'rgba(255,255,255,0.35)', 0.007);
}

function styleWallet(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'wallet-back', -1.16, -1.14, 2.32, 2.3, (cc) => drawWalletBack(cc, sc), 0.04));
  const disc = sprite(sc, 'wallet-disc', 0.88, (cc) => paintCd(cc, 0.86, sc, { picR: 0.955, labelCol: '#b8452a', labelText: ['SIR EROK', 'THE COLLECTION'] }));
  drawSprite(c, sc, disc, 0, 0.02, 0.88, sc.spin);
  drawLayer(c, layer(sc, 'wallet-front', -1.16, -1.14, 2.32, 2.3, (cc) => drawWalletFront(cc, sc)));
}

// =====================================================================================================
// 13. 3.5" floppy disk: cobalt shell, metal shutter, paper label with the picture
// =====================================================================================================

function floppyPath(c: C2) {
  const x0 = -0.8;
  const x1 = 0.8;
  const y0 = -0.8;
  const y1 = 0.8;
  const cut = 0.22;
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1 - cut, y0);
  c.lineTo(x1, y0 + cut);
  c.lineTo(x1, y1);
  c.lineTo(x0, y1);
  c.closePath();
}

function drawFloppy(c: C2, sc: Scene) {
  const base = layer(sc, 'floppy-base', -0.88, -0.88, 1.76, 1.76, (cc) => {
    // shadow
    fillRR(cc, -0.77, -0.74, 1.62, 1.64, 0.03, 'rgba(0,0,0,0.36)');
    cc.save();
    floppyPath(cc);
    cc.clip();
    cc.fillStyle = lin(cc, -0.8, -0.8, 0.8, 0.8, [
      [0, '#3d5c94'],
      [0.35, '#223a66'],
      [0.75, '#13233f'],
      [1, '#0a1426'],
    ]);
    cc.fillRect(-0.88, -0.88, 1.76, 1.76);
    // top-left bevel sheen
    cc.fillStyle = lin(cc, -0.8, -0.8, 0.1, 0.1, [
      [0, 'rgba(255,255,255,0.26)'],
      [0.5, 'rgba(255,255,255,0)'],
    ]);
    cc.fillRect(-0.88, -0.88, 1.76, 1.76);
    // bottom grip ridges
    for (let i = 0; i < 5; i++) {
      fillRR(cc, -0.48, 0.6 + i * 0.032, 0.96, 0.016, 0.008, 'rgba(255,255,255,0.14)');
    }
    // write-protect notch bottom-left
    fillRR(cc, -0.8, 0.56, 0.14, 0.24, 0.02, '#060a12');
    // arrow mark bottom-left
    cc.fillStyle = 'rgba(255,255,255,0.4)';
    cc.beginPath();
    cc.moveTo(-0.62, 0.66);
    cc.lineTo(-0.54, 0.72);
    cc.lineTo(-0.54, 0.6);
    cc.closePath();
    cc.fill();
    // metal shutter
    cc.save();
    rr(cc, -0.36, -0.8, 0.72, 0.44, 0.025);
    cc.clip();
    cc.fillStyle = lin(cc, 0, -0.8, 0, -0.36, [
      [0, '#f4f7fa'],
      [0.18, '#c6ced8'],
      [0.42, '#eef2f6'],
      [0.68, '#96a1ad'],
      [0.86, '#d9dfe6'],
      [1, '#8792a0'],
    ]);
    cc.fillRect(-0.36, -0.8, 0.72, 0.44);
    const rnd = mulberry(73);
    for (let i = 0; i < 54; i++) {
      const y = -0.796 + rnd() * 0.432;
      cc.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.25)' : 'rgba(30,40,55,0.15)';
      cc.lineWidth = 0.003;
      cc.beginPath();
      cc.moveTo(-0.36, y);
      cc.lineTo(0.36, y);
      cc.stroke();
    }
    // shutter slot
    fillRR(cc, -0.1, -0.72, 0.36, 0.25, 0.02, '#0a0d13');
    strokeRR(cc, -0.1, -0.72, 0.36, 0.25, 0.02, 'rgba(255,255,255,0.35)', 0.007);
    // bent tab
    fillRR(cc, 0.22, -0.6, 0.12, 0.18, 0.015, 'rgba(230,236,243,0.9)');
    strokeRR(cc, 0.22, -0.6, 0.12, 0.18, 0.015, 'rgba(40,50,65,0.5)', 0.006);
    cc.restore();
    strokeRR(cc, -0.36, -0.8, 0.72, 0.44, 0.025, 'rgba(0,0,0,0.55)', 0.01);
    cc.restore();
    strokeRR(cc, -0.8, -0.8, 1.6, 1.6, 0.03, 'rgba(255,255,255,0.32)', 0.012);
    strokeRR(cc, -0.795, -0.795, 1.59, 1.59, 0.03, 'rgba(0,0,0,0.5)', 0.008);
    // label
    cc.save();
    rr(cc, -0.68, -0.34, 1.36, 0.96, 0.022);
    cc.clip();
    cc.fillStyle = lin(cc, 0, -0.34, 0, 0.62, [
      [0, '#fbf9f3'],
      [0.6, '#f2eee4'],
      [1, '#e4ded0'],
    ]);
    cc.fillRect(-0.68, -0.34, 1.36, 0.96);
    cc.fillStyle = lin(cc, -0.68, 0, 0.68, 0, [
      [0, '#2b5fa8'],
      [0.6, '#1d4785'],
      [1, '#123264'],
    ]);
    cc.fillRect(-0.68, -0.34, 1.36, 0.1);
    txt(cc, 'SIR EROK', -0.63, -0.263, 0.068, '#f4f8ff', { w: 800, spacing: 0.012 });
    txt(cc, '1.44 MB', 0.63, -0.266, 0.042, 'rgba(230,240,255,0.9)', { w: 700, align: 'right', spacing: 0.006 });
    if (sc.src) {
      cc.fillStyle = 'rgba(0,0,0,0.22)';
      cc.fillRect(-0.02, -0.2, 0.64, 0.66);
      cc.fillStyle = '#fbf7ec';
      cc.fillRect(-0.03, -0.21, 0.64, 0.66);
      drawPic(cc, sc.src, sc.print, sc.mono, -0.015, -0.195, 0.61, 0.63, 'cover');
      strokeRR(cc, -0.015, -0.195, 0.61, 0.63, 0.004, 'rgba(0,0,0,0.35)', 0.005);
      txt(cc, 'MIXTAPE', -0.63, -0.11, 0.085, '#1c2a44', { w: 900, italic: true });
      cc.strokeStyle = 'rgba(60,90,140,0.4)';
      cc.lineWidth = 0.005;
      for (const yy of [0.02, 0.14, 0.26]) {
        cc.beginPath();
        cc.moveTo(-0.63, yy);
        cc.lineTo(-0.08, yy);
        cc.stroke();
      }
      txt(cc, 'SIDE A', -0.63, 0.4, 0.055, '#2b5fa8', { w: 800, spacing: 0.008 });
    } else {
      cc.strokeStyle = 'rgba(60,90,140,0.4)';
      cc.lineWidth = 0.005;
      for (const yy of [-0.12, 0.0, 0.12, 0.24]) {
        cc.beginPath();
        cc.moveTo(-0.63, yy);
        cc.lineTo(0.63, yy);
        cc.stroke();
      }
      txt(cc, 'SIR EROK', -0.63, -0.03, 0.12, '#1c2a44', { w: 900, italic: true });
      txt(cc, 'MIXTAPE  ·  SIDE A', -0.62, 0.23, 0.055, '#2b5fa8', { w: 800, spacing: 0.008 });
    }
    txt(cc, 'FORMATTED  ·  IBM PC  ·  HIGH DENSITY', 0, 0.56, 0.03, 'rgba(60,70,85,0.75)', { w: 600, align: 'center', spacing: 0.006 });
    cc.restore();
    strokeRR(cc, -0.68, -0.34, 1.36, 0.96, 0.022, 'rgba(0,0,0,0.45)', 0.008);
    // HD mark
    txt(cc, 'HD', 0.68, 0.74, 0.09, 'rgba(255,255,255,0.32)', { w: 900, align: 'right' });
    // gloss
    cc.save();
    floppyPath(cc);
    cc.clip();
    glossStreak(cc, -0.88, -0.88, 1.76, 1.76, 0.34, 0.07, 0.1);
    cc.restore();
  }, 0.05);
  drawLayer(c, base);
  // live glint sweeping over the metal shutter
  const g = 0.5 + 0.5 * Math.sin(sc.t * 1.4);
  c.save();
  rr(c, -0.36, -0.8, 0.72, 0.44, 0.025);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = lin(c, -0.36 + g * 0.72 - 0.12, 0, -0.36 + g * 0.72 + 0.12, 0.2, [
    [0, 'rgba(255,255,255,0)'],
    [0.5, 'rgba(255,255,255,0.22)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(-0.36, -0.8, 0.72, 0.44);
  c.restore();
}

function styleFloppy(c: C2, sc: Scene) {
  drawFloppy(c, sc);
}

// =====================================================================================================
// 14. Reel-to-reel tape reel: aluminium flange with three spokes over the wound tape
// =====================================================================================================

const REEL_METAL: ReadonlyArray<readonly [number, string]> = [
  [0, '#f4f7fa'],
  [0.14, '#aab4c0'],
  [0.3, '#eef2f6'],
  [0.46, '#8792a0'],
  [0.62, '#e8edf2'],
  [0.78, '#98a3b0'],
  [0.9, '#f2f5f8'],
  [1, '#b4bec9'],
];

function paintReel(c: C2) {
  // wound tape pack
  c.fillStyle = rad(c, 0, 0, 0.1, 0.75, [
    [0, '#5a3f2a'],
    [0.55, '#3a2818'],
    [0.9, '#241810'],
    [1, '#150e09'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.75, 0, TAU);
  c.fill();
  for (let i = 0; i < 46; i++) {
    const r0 = 0.32 + (0.42 * i) / 45;
    ring(c, 0, 0, r0, 0.0038, i % 2 ? 'rgba(255,220,180,0.08)' : 'rgba(0,0,0,0.3)');
  }
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = conic(c, 0, 0, 0, [
    [0, 'rgba(255,220,180,0.14)'],
    [0.12, 'rgba(255,220,180,0)'],
    [0.5, 'rgba(255,220,180,0.1)'],
    [0.62, 'rgba(255,220,180,0)'],
    [1, 'rgba(255,220,180,0.14)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.75, 0, TAU);
  c.fill();
  c.restore();
  const metal = () => conic(c, 20, 0, 0, REEL_METAL);
  // outer rim
  ring(c, 0, 0, 0.93, 0.145, metal());
  ring(c, 0, 0, 1.0, 0.018, 'rgba(255,255,255,0.65)');
  ring(c, 0, 0, 0.995, 0.008, 'rgba(40,50,62,0.55)');
  ring(c, 0, 0, 0.862, 0.014, 'rgba(30,40,50,0.65)');
  ring(c, 0, 0, 0.87, 0.008, 'rgba(255,255,255,0.5)');
  // three spokes
  for (let k = 0; k < 3; k++) {
    c.save();
    c.rotate((k * TAU) / 3 + PI / 6);
    fillRR(c, 0.28, -0.105, 0.62, 0.21, 0.07, metal());
    strokeRR(c, 0.28, -0.105, 0.62, 0.21, 0.07, 'rgba(30,40,50,0.55)', 0.012);
    strokeRR(c, 0.3, -0.095, 0.58, 0.19, 0.06, 'rgba(255,255,255,0.45)', 0.008);
    c.restore();
  }
  // small rim holes between the spokes
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3 + PI / 6 + PI / 3;
    const hx = Math.cos(a) * 0.93;
    const hy = Math.sin(a) * 0.93;
    c.fillStyle = 'rgba(20,26,34,0.55)';
    c.beginPath();
    c.arc(hx, hy, 0.045, 0, TAU);
    c.fill();
    ring(c, hx, hy, 0.045, 0.012, 'rgba(255,255,255,0.5)');
  }
  // hub
  c.fillStyle = rad(c, 0, 0, 0.02, 0.36, [
    [0, '#f2f5f8'],
    [0.45, '#b4bec9'],
    [0.8, '#eef2f6'],
    [1, '#8a95a2'],
  ]);
  c.beginPath();
  c.arc(0, 0, 0.35, 0, TAU);
  c.fill();
  ring(c, 0, 0, 0.35, 0.02, 'rgba(30,40,50,0.6)');
  ring(c, 0, 0, 0.3, 0.014, 'rgba(255,255,255,0.6)');
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3;
    c.fillStyle = 'rgba(20,26,34,0.6)';
    c.beginPath();
    c.arc(Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.045, 0, TAU);
    c.fill();
    ring(c, Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.045, 0.01, 'rgba(255,255,255,0.5)');
  }
  // brushed metal streaks
  c.save();
  c.globalCompositeOperation = 'lighter';
  const rnd = mulberry(41);
  for (let i = 0; i < 80; i++) {
    const a = rnd() * TAU;
    const r0 = 0.36 + rnd() * 0.12;
    const r1 = 0.86 + rnd() * 0.13;
    c.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
    c.lineWidth = 0.004 + rnd() * 0.006;
    c.beginPath();
    c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    c.stroke();
  }
  c.restore();
  // conic gloss over the whole reel
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = conic(c, 15, 0, 0, [
    [0, 'rgba(255,255,255,0)'],
    [0.07, 'rgba(255,255,255,0.22)'],
    [0.15, 'rgba(255,255,255,0)'],
    [0.5, 'rgba(255,255,255,0)'],
    [0.57, 'rgba(255,255,255,0.18)'],
    [0.65, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.beginPath();
  c.arc(0, 0, 1.0, 0, TAU);
  c.fill();
  c.restore();
  // centre hole punched through
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0, 0.1, 0, TAU);
  c.fill();
  c.restore();
  ring(c, 0, 0, 0.1, 0.016, 'rgba(255,255,255,0.6)');
  ring(c, 0, 0, 0.115, 0.01, 'rgba(30,40,50,0.55)');
}

function styleReel(c: C2, sc: Scene) {
  const disc = sprite(sc, 'reel', 1.02, paintReel);
  drawSprite(c, sc, disc, 0, 0, 1.02, sc.spin);
}

// =====================================================================================================
// 15. 8-track cartridge: tall charcoal shell, wrap label, single spinning reel
// =====================================================================================================

function eighttrackPath(c: C2) {
  const x0 = -0.88;
  const x1 = 0.88;
  const y0 = -0.65;
  const y1 = 0.65;
  const r = 0.07;
  const cut = 0.13;
  c.beginPath();
  c.moveTo(x0 + r, y0);
  c.lineTo(x1 - r, y0);
  c.quadraticCurveTo(x1, y0, x1, y0 + r);
  c.lineTo(x1, y1 - r);
  c.quadraticCurveTo(x1, y1, x1 - r, y1);
  c.lineTo(x0 + cut, y1);
  c.lineTo(x0, y1 - cut);
  c.lineTo(x0, y0 + r);
  c.quadraticCurveTo(x0, y0, x0 + r, y0);
  c.closePath();
}

function drawEightBack(c: C2) {
  fillRR(c, -0.85, -0.61, 1.76, 1.3, 0.06, 'rgba(0,0,0,0.36)');
  c.save();
  eighttrackPath(c);
  c.clip();
  c.fillStyle = lin(c, -0.88, -0.65, 0.88, 0.65, [
    [0, '#454a52'],
    [0.25, '#2b2f36'],
    [0.65, '#1b1e23'],
    [1, '#101216'],
  ]);
  c.fillRect(-0.9, -0.68, 1.8, 1.36);
  // window recess
  c.fillStyle = rad(c, 0, 0.16, 0.05, 0.34, [
    [0, '#090b0e'],
    [1, '#15181c'],
  ]);
  c.beginPath();
  c.arc(0, 0.16, 0.325, 0, TAU);
  c.fill();
  // head opening along the bottom
  fillRR(c, -0.36, 0.52, 0.72, 0.13, 0.02, '#07080b');
  for (const hx of [-0.22, -0.07, 0.08, 0.23]) {
    c.fillStyle = '#101318';
    c.beginPath();
    c.arc(hx, 0.585, 0.028, 0, TAU);
    c.fill();
    ring(c, hx, 0.585, 0.028, 0.006, 'rgba(255,255,255,0.18)');
  }
  c.restore();
  c.save();
  eighttrackPath(c);
  c.strokeStyle = 'rgba(255,255,255,0.24)';
  c.lineWidth = 0.014;
  c.stroke();
  c.restore();
}

function drawEightReel(sc: Scene): ScratchCanvas | null {
  return sprite(sc, 'et-reel', 0.31, (c) => {
    c.fillStyle = rad(c, 0, 0, 0.05, 0.29, [
      [0, '#4b3424'],
      [0.55, '#302015'],
      [0.9, '#1c130c'],
      [1, '#0f0a07'],
    ]);
    c.beginPath();
    c.arc(0, 0, 0.29, 0, TAU);
    c.fill();
    for (let i = 0; i < 34; i++) {
      const r0 = 0.13 + (0.16 * i) / 33;
      ring(c, 0, 0, r0, 0.0036, i % 2 ? 'rgba(255,220,180,0.075)' : 'rgba(0,0,0,0.28)');
    }
    c.fillStyle = rad(c, 0, 0, 0.02, 0.14, [
      [0, '#fdfbf4'],
      [0.62, '#e4decf'],
      [1, '#b7b0a0'],
    ]);
    c.beginPath();
    c.arc(0, 0, 0.13, 0, TAU);
    c.fill();
    ring(c, 0, 0, 0.13, 0.01, 'rgba(40,36,30,0.6)');
    for (let k = 0; k < 6; k++) {
      c.save();
      c.rotate((k * TAU) / 6 + 0.26);
      c.fillStyle = 'rgba(40,36,30,0.85)';
      c.fillRect(-0.014, 0.07, 0.028, 0.056);
      c.restore();
    }
    c.fillStyle = 'rgba(198,72,40,0.92)';
    c.beginPath();
    c.arc(0.09, -0.035, 0.014, 0, TAU);
    c.fill();
    c.fillStyle = '#14161a';
    c.beginPath();
    c.arc(0, 0, 0.06, 0, TAU);
    c.fill();
    ring(c, 0, 0, 0.06, 0.009, 'rgba(40,36,30,0.7)');
  });
}

function drawEightFront(c: C2, sc: Scene) {
  // wrap label
  c.save();
  rr(c, -0.82, -0.6, 1.64, 0.9, 0.022);
  c.clip();
  if (sc.src) {
    c.fillStyle = '#fbf7ec';
    c.fillRect(-0.82, -0.6, 1.64, 0.9);
    drawPic(c, sc.src, sc.print, sc.mono, -0.78, -0.56, 1.56, 0.82, 'cover');
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect(-0.82, 0.18, 1.64, 0.12);
    txt(c, 'SIR EROK  ·  8-TRACK STEREO', 0, 0.24, 0.045, '#ffffff', { w: 800, align: 'center', base: 'middle', spacing: 0.014 });
  } else {
    c.fillStyle = lin(c, 0, -0.6, 0, 0.3, [
      [0, '#f8f2e4'],
      [0.6, '#efe6d2'],
      [1, '#e0d4ba'],
    ]);
    c.fillRect(-0.82, -0.6, 1.64, 0.9);
    c.fillStyle = lin(c, -0.82, 0, 0.82, 0, [
      [0, '#d95a2b'],
      [0.6, '#c9461e'],
      [1, '#a53412'],
    ]);
    c.fillRect(-0.82, -0.6, 1.64, 0.14);
    txt(c, '8-TRACK  ·  STEREO', -0.76, -0.505, 0.068, '#fff5e6', { w: 800, spacing: 0.014 });
    txt(c, 'PROGRAM 1', 0.76, -0.51, 0.042, 'rgba(255,245,230,0.9)', { w: 700, align: 'right', spacing: 0.008 });
    txt(c, 'SIR EROK', -0.76, -0.28, 0.17, '#1c1a24', { w: 900, spacing: 0.012 });
    txt(c, 'MIDNIGHT MIX', -0.755, -0.17, 0.058, '#b23b1e', { w: 800, spacing: 0.018 });
    c.strokeStyle = 'rgba(60,50,40,0.45)';
    c.lineWidth = 0.006;
    for (const yy of [-0.08, 0.02, 0.12]) {
      c.beginPath();
      c.moveTo(-0.76, yy);
      c.lineTo(0.76, yy);
      c.stroke();
    }
    txt(c, '01  NIGHT DRIVE', -0.74, -0.035, 0.045, 'rgba(45,38,30,0.85)', { w: 700, spacing: 0.004 });
    txt(c, '02  TREASURE', -0.74, 0.065, 0.045, 'rgba(45,38,30,0.85)', { w: 700, spacing: 0.004 });
    txt(c, '03  RAILS', -0.74, 0.165, 0.045, 'rgba(45,38,30,0.85)', { w: 700, spacing: 0.004 });
  }
  // round window punched through the label
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(0, 0.16, 0.31, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
  strokeRR(c, -0.82, -0.6, 1.64, 0.9, 0.022, 'rgba(0,0,0,0.55)', 0.009);
  // window bezel
  ring(c, 0, 0.16, 0.315, 0.03, conic(c, 200, 0, 0.16, [
    [0, '#e6ecf2'],
    [0.25, '#7c8896'],
    [0.5, '#eef2f6'],
    [0.75, '#68737f'],
    [1, '#e6ecf2'],
  ]));
  ring(c, 0, 0.16, 0.302, 0.012, 'rgba(5,8,12,0.85)');
  ring(c, 0, 0.16, 0.332, 0.008, 'rgba(0,0,0,0.55)');
  // bottom shell details
  txt(c, '8-TRACK  ·  STEREO', 0.82, 0.45, 0.04, 'rgba(210,218,226,0.6)', { w: 700, align: 'right', spacing: 0.01 });
  fillRR(c, -0.82, 0.42, 0.28, 0.08, 0.02, 'rgba(10,13,18,0.75)');
  strokeRR(c, -0.82, 0.42, 0.28, 0.08, 0.02, 'rgba(255,255,255,0.2)', 0.006);
  // screws
  for (const [sx, sy] of [
    [-0.82, -0.59],
    [0.82, -0.59],
    [-0.82, 0.59],
    [0.82, 0.59],
  ] as const) {
    c.fillStyle = '#0b0c0f';
    c.beginPath();
    c.arc(sx, sy, 0.022, 0, TAU);
    c.fill();
    ring(c, sx, sy, 0.022, 0.007, 'rgba(255,255,255,0.22)');
  }
  // top ridges
  for (let i = 0; i < 7; i++) {
    fillRR(c, -0.5 + i * 0.15, -0.635, 0.09, 0.022, 0.01, 'rgba(255,255,255,0.12)');
  }
  // gloss
  c.save();
  eighttrackPath(c);
  c.clip();
  glossStreak(c, -0.9, -0.68, 1.8, 1.36, 0.32, 0.07, 0.1);
  c.restore();
}

function styleEighttrack(c: C2, sc: Scene) {
  drawLayer(c, layer(sc, 'et-back', -0.92, -0.7, 1.84, 1.4, drawEightBack));
  drawSprite(c, sc, drawEightReel(sc), 0, 0.16, 0.31, sc.spin);
  drawLayer(c, layer(sc, 'et-front', -0.92, -0.7, 1.84, 1.4, (cc) => drawEightFront(cc, sc), 0.04));
}

// =====================================================================================================
// Dispatcher
// =====================================================================================================

const STYLE_DRAW: Record<string, (c: C2, sc: Scene) => void> = {
  cassette: styleCassette,
  minidisc: styleMinidisc,
  minicd: styleMinicd,
  vinyl: styleVinyl,
  single7: styleSingle7,
  picturedisc: stylePicturedisc,
  digipak: styleDigipak,
  slimcase: styleSlimcase,
  envelope: styleEnvelope,
  spindle: styleSpindle,
  wallet: styleWallet,
  floppy: styleFloppy,
  reel: styleReel,
  eighttrack: styleEighttrack,
};

/**
 * Draws the media object for `input.style` into the tilted disc plane, centred on the stage position
 * `discX, discY` (one plane unit = disc radius `R`). 'classic' is handled by the renderer.
 */
export function drawErok2CdArt(c: C2, input: Erok2ArtInput): void {
  if (input.style === 'classic') return;
  const sc: Scene = { ...input, basis: basisOf(input.yaw, input.pitch) };
  if (sc.style === 'xray') {
    drawXray(c, sc);
    return;
  }
  const fn = STYLE_DRAW[sc.style] ?? styleVinyl;
  c.save();
  applyPlane(c, sc);
  fn(c, sc);
  c.restore();
}

// =====================================================================================================
// Picker thumbnails
// =====================================================================================================

const thumbCaches = new Map<string, ScratchCanvas | null>();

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
 * A small square preview of a CD style for the picker: the media object on a dark rounded tile at
 * `size` px (disc radius = size * 0.29), drawn with the same code as the renderer.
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
  const R = S * 0.29;
  const yaw = 15;
  const pitch = 0;
  const discX = S * 0.56;
  const discY = S * 0.5;
  const basis = basisOf(yaw, pitch);
  if (style === 'classic') {
    const sc: Scene = { style, discX, discY, R, pxR: R * 1.25, yaw, pitch, spin: 0.5, t: 0.4, ink, light: false, src: printPicture(), print: true, mono: false, basis };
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
  } else {
    drawErok2CdArt(c, { style, discX, discY, R, pxR: R * 1.25, yaw, pitch, spin: 0.5, t: 0.4, ink, light: false, src: printPicture(), print: true, mono: false });
  }
  c.restore();
  return cachePut(thumbCaches, key, cv, 48) as ScratchCanvas;
}
