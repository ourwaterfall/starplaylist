/**
 * sir.erok v2 disc + jewel-case artwork for every CD style (`cdStyle`): 'classic' is the original look
 * (the project's CD image printed on the disc inside the white line-art jewel case) and 15 procedural
 * designs — X-ray glass (the reference image: a clear see-through disc in a glowing white line-art
 * case on black), holographic foil, liquid chrome, brushed gold, neon wireframe, vinyl record in a
 * paper sleeve, frosted glass, CD-R rainbow, obsidian & gold, blueprint schematic, pearl porcelain,
 * oil-slick aurora, carbon fibre, diamond-cut crystal and soft-touch pastel.
 *
 * Everything is drawn into cached bitmaps (one per style / size / pose), exactly like the classic
 * disc + case: the per-frame cost is a handful of drawImage calls plus, where a style has one, a
 * cached translucent "live" overlay (a sheen sweep, a neon glow that flickers, crystal glints that
 * twinkle) drawn with its own slow rotation so the disc shimmers as it spins. No per-frame drawing
 * into the bitmaps and no filters.
 *
 * The disc bitmaps are drawn flat (square, the disc inscribed) and the renderer maps them into the
 * tilted disc plane and spins them; the case bitmaps are drawn in the tilted case's own perspective
 * (the same erok2Project as the classic line art) so every style stays aligned with the disc.
 */
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { EROK2_CASE, erok2Project, type Erok2CdStyle } from './sirErokV2Style';

type C2 = CanvasRenderingContext2D;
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

function linear(c: C2, x0: number, y0: number, x1: number, y1: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
function radial(c: C2, cx: number, cy: number, r0: number, r1: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createRadialGradient(cx, cy, Math.max(0, r0), cx, cy, Math.max(r0 + 0.01, r1));
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
function conic(c: C2, deg: number, cx: number, cy: number, stops: ReadonlyArray<readonly [number, string]>): CanvasGradient {
  const g = c.createConicGradient((deg * PI) / 180, cx, cy);
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
/** A full hue wheel (n stops) for conic rainbows. */
function hueStops(n: number, sat: number, lig: number, alpha: number, offset = 0): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  for (let i = 0; i <= n; i++) out.push([i / n, `hsla(${(((offset + (i * 360) / n) % 360) + 360) % 360}, ${sat}%, ${lig}%, ${alpha})`]);
  return out;
}

function ring(c: C2, cx: number, cy: number, rad: number, w: number, style: string | CanvasGradient, alpha = 1) {
  if (rad <= 0 || w <= 0 || alpha <= 0) return;
  c.save();
  c.globalAlpha = alpha;
  c.lineWidth = w;
  c.strokeStyle = style;
  c.beginPath();
  c.arc(cx, cy, rad, 0, TAU);
  c.stroke();
  c.restore();
}

/** Soft grain (a cached noise tile laid over the existing pixels only). */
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
function grain(c: C2, w: number, h: number, alpha: number) {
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

function toMono(c: C2, size: number) {
  try {
    const im = c.getImageData(0, 0, size, size);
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

/**
 * The disc picture as its own circle-clipped bitmap (the project's CD image, cover-fitted; the
 * built-in print fills the square), black and white when asked. Used by the styles that print it.
 */
function pictureCanvas(size: number, src: CdPicture | null, print: boolean, mono: boolean, cx: number, cy: number, rad: number): ScratchCanvas | null {
  if (!src) return null;
  const cv = newCanvas(size, size);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return null;
  c.save();
  c.beginPath();
  c.arc(cx, cy, rad, 0, TAU);
  c.clip();
  const iw = src.img.width || 1;
  const ih = src.img.height || 1;
  if (print) c.drawImage(src.img as unknown as CanvasImageSource, cx - rad, cy - rad, rad * 2, rad * 2);
  else {
    const sc = Math.max((rad * 2) / iw, (rad * 2) / ih);
    const dw = iw * sc;
    const dh = ih * sc;
    c.drawImage(src.img as unknown as CanvasImageSource, cx - dw / 2, cy - dh / 2, dw, dh);
  }
  c.restore();
  if (mono) toMono(c, size);
  return cv;
}

/** What a disc style needs to draw its face. */
export interface CdDiscData {
  src: CdPicture | null;
  /** The source is the built-in print (fills the square) rather than a cover-fitted photo. */
  print: boolean;
  mono: boolean;
  /** Page ink (white on the dark page, near-black on the flipped light page). */
  ink: string;
  light: boolean;
}
type DiscFn = (c: C2, S: number, r: number, d: CdDiscData) => void;

// ---- the classic disc (the original discBitmap, unchanged) ------------------------------------------

const discClassic: DiscFn = (c, S, r, d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = '#151515';
  c.fillRect(0, 0, S, S);
  if (d.src) {
    const iw = d.src.img.width || 1;
    const ih = d.src.img.height || 1;
    if (d.print) c.drawImage(d.src.img as unknown as CanvasImageSource, 0, 0, S, S);
    else {
      const sc = Math.max(S / iw, S / ih);
      const dw = iw * sc;
      const dh = ih * sc;
      c.drawImage(d.src.img as unknown as CanvasImageSource, (S - dw) / 2, (S - dh) / 2, dw, dh);
    }
  }
  c.restore();
  if (d.mono) toMono(c, S);
  if (d.print) return;
  // clear hub: dark plastic ring with fine bright rings, black centre hole
  const hub = c.createRadialGradient(r, r, r * 0.15, r, r, r * 0.34);
  hub.addColorStop(0, 'rgba(8,8,8,0.92)');
  hub.addColorStop(0.85, 'rgba(14,14,14,0.86)');
  hub.addColorStop(1, 'rgba(20,20,20,0)');
  c.fillStyle = hub;
  c.beginPath();
  c.arc(r, r, r * 0.34, 0, TAU);
  c.fill();
  c.lineWidth = Math.max(0.6, r * 0.006);
  for (const [rr, a] of [
    [0.33, 0.28],
    [0.27, 0.22],
    [0.2, 0.35],
    [0.155, 0.5],
  ] as const) {
    c.strokeStyle = `rgba(255,255,255,${a})`;
    c.beginPath();
    c.arc(r, r, r * rr, 0, TAU);
    c.stroke();
  }
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(r, r, r * 0.075, 0, TAU);
  c.fill();
  c.globalCompositeOperation = 'source-over';
  // rim: a bright thin edge and a grey inner line
  c.lineWidth = Math.max(1, r * 0.03);
  c.strokeStyle = 'rgba(240,240,240,0.92)';
  c.beginPath();
  c.arc(r, r, r - c.lineWidth / 2, 0, TAU);
  c.stroke();
  c.lineWidth = Math.max(0.6, r * 0.008);
  c.strokeStyle = 'rgba(160,160,160,0.6)';
  c.beginPath();
  c.arc(r, r, r * 0.955, 0, TAU);
  c.stroke();
};

// ---- 1. X-ray glass (the reference image) ----------------------------------------------------------

const discXray: DiscFn = (c, S, r, d) => {
  const ink = d.ink;
  const [ir, ig, ib] = hexRgb(ink);
  const col = (a: number) => `rgba(${ir},${ig},${ib},${a})`;
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  // clear glass: only a faint haze so the page shows through the disc
  c.fillStyle = radial(c, r, r, r * 0.08, r, [
    [0, col(0.1)],
    [0.34, col(0.05)],
    [0.74, col(0.022)],
    [1, col(0.06)],
  ]);
  c.fillRect(0, 0, S, S);
  // faint grooves across the clear data area
  for (let i = 0; i < 36; i++) {
    const rad = r * (0.39 + (0.56 * i) / 35);
    ring(c, r, r, rad, Math.max(0.5, r * 0.0022), col(0.035 + 0.04 * (((i * 7) % 3) / 2)), 1);
  }
  // fine radial glass streaks
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < 168; i++) {
    const a = (i / 168) * TAU + ((i * 37) % 11) * 0.004;
    const r0 = r * (0.38 + (0.04 * ((i * 13) % 5)) / 4);
    const r1 = r * 0.965;
    c.strokeStyle = col(0.015 + 0.02 * (((i * 29) % 7) / 6));
    c.lineWidth = Math.max(0.5, r * (0.0012 + (0.002 * ((i * 11) % 5)) / 4));
    c.beginPath();
    c.moveTo(r + Math.cos(a) * r0, r + Math.sin(a) * r0);
    c.lineTo(r + Math.cos(a) * r1, r + Math.sin(a) * r1);
    c.stroke();
  }
  c.restore();
  // two opposite soft reflections: the only thing that shows the clear disc turning
  const sheen = c.createConicGradient(0.5, r, r);
  for (let i = 0; i <= 48; i++) {
    const a = i / 48;
    const v = Math.pow(Math.max(0, Math.cos(a * TAU)), 8) + Math.pow(Math.max(0, Math.cos((a - 0.5) * TAU)), 10);
    sheen.addColorStop(a, col(0.085 * v));
  }
  c.fillStyle = sheen;
  c.fillRect(0, 0, S, S);
  // bright rings: the rim, the grooved band and the multi-ring hub of the reference
  c.save();
  c.shadowColor = ink;
  c.shadowBlur = r * 0.04;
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
  for (const [rr, w, a] of rings) ring(c, r, r, r * rr, Math.max(0.7, r * w), ink, a);
  // the four hub grip holes (punched, ringed)
  for (let k = 0; k < 4; k++) {
    const a = (k * PI) / 2 + PI / 4;
    const hx = r + Math.cos(a) * r * 0.205;
    const hy = r + Math.sin(a) * r * 0.205;
    c.save();
    c.shadowBlur = 0;
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    c.beginPath();
    c.arc(hx, hy, r * 0.024, 0, TAU);
    c.fill();
    c.restore();
    ring(c, hx, hy, r * 0.024, Math.max(0.7, r * 0.008), ink, 0.85);
  }
  c.restore();
  // the dark centre hole, then its crisp bright lip
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.1, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.108, Math.max(0.8, r * 0.012), ink, 0.9);
  c.restore();
};

// ---- 2. Holographic foil ---------------------------------------------------------------------------

const discHolo: DiscFn = (c, S, r, d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = conic(c, 0, r, r, hueStops(12, 88, 62, 1));
  c.fillRect(0, 0, S, S);
  if (d.src) {
    const pic = pictureCanvas(S, d.src, d.print, d.mono, r, r, r);
    if (pic) c.drawImage(pic as unknown as CanvasImageSource, 0, 0);
    // iridescent foil over the printed picture
    c.save();
    c.globalCompositeOperation = 'overlay';
    c.globalAlpha = 0.74;
    c.fillStyle = conic(c, 0, r, r, hueStops(12, 100, 60, 1));
    c.fillRect(0, 0, S, S);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'soft-light';
    c.globalAlpha = 0.5;
    c.fillStyle = conic(c, 40, r, r, hueStops(12, 100, 72, 1));
    c.fillRect(0, 0, S, S);
    c.restore();
  }
  // radial diffraction rays
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 240; i++) {
    const a = (i / 240) * TAU + ((i * 53) % 13) * 0.006;
    const r0 = r * (0.36 + (0.03 * ((i * 7) % 5)) / 4);
    c.strokeStyle = `hsla(${(i * 37) % 360}, 100%, 82%, ${0.045 + 0.1 * (((i * 17) % 7) / 6)})`;
    c.lineWidth = Math.max(0.5, r * 0.0035);
    c.beginPath();
    c.moveTo(r + Math.cos(a) * r0, r + Math.sin(a) * r0);
    c.lineTo(r + Math.cos(a) * r * 0.99, r + Math.sin(a) * r * 0.99);
    c.stroke();
  }
  c.restore();
  // rainbow rings
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (const [rr, w, a] of [
    [0.965, 0.012, 0.55],
    [0.9, 0.006, 0.32],
    [0.72, 0.004, 0.22],
    [0.5, 0.004, 0.18],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.8, r * w), conic(c, rr * 220, r, r, hueStops(12, 100, 70, a)), 1);
  }
  c.restore();
  // diagonal specular sweep
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = linear(c, 0, 0, S, S, [
    [0, 'rgba(255,255,255,0)'],
    [0.36, 'rgba(255,255,255,0.05)'],
    [0.47, 'rgba(255,255,255,0.32)'],
    [0.52, 'rgba(255,255,255,0.1)'],
    [0.62, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  // pearl-silver clear hub
  c.fillStyle = radial(c, r, r, r * 0.14, r * 0.36, [
    [0, 'rgba(18,20,26,0.92)'],
    [0.75, 'rgba(38,42,52,0.86)'],
    [1, 'rgba(58,62,74,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.36, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.85],
    [0.3, 0.005, 0.5],
    [0.255, 0.008, 0.6],
    [0.2, 0.004, 0.45],
    [0.155, 0.006, 0.55],
    [0.12, 0.014, 0.9],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), '#f4f6fb', a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  c.save();
  c.shadowColor = '#ffffff';
  c.shadowBlur = r * 0.03;
  ring(c, r, r, r * 0.986, Math.max(1.2, r * 0.024), conic(c, 30, r, r, hueStops(12, 60, 92, 1)), 1);
  c.restore();
  ring(c, r, r, r * 0.958, Math.max(0.6, r * 0.006), 'rgba(255,255,255,0.55)', 1);
  c.restore();
};

// ---- 3. Liquid chrome ------------------------------------------------------------------------------

const discChrome: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  // the reflection of a bright studio rolled into the disc
  c.fillStyle = conic(c, -30, r, r, [
    [0.0, '#f7fafd'],
    [0.05, '#c9d3dd'],
    [0.09, '#5d6773'],
    [0.13, '#1d232b'],
    [0.17, '#3a4450'],
    [0.21, '#aeb9c6'],
    [0.26, '#f4f8fc'],
    [0.3, '#ffffff'],
    [0.34, '#cfd8e2'],
    [0.39, '#78828f'],
    [0.44, '#252b34'],
    [0.5, '#12161c'],
    [0.55, '#4a5563'],
    [0.6, '#d7e0ea'],
    [0.64, '#ffffff'],
    [0.68, '#b8c3cf'],
    [0.73, '#5a6472'],
    [0.78, '#20262e'],
    [0.83, '#3e4854'],
    [0.88, '#c2ccd8'],
    [0.93, '#f6f9fc'],
    [0.97, '#9aa5b2'],
    [1.0, '#f7fafd'],
  ]);
  c.fillRect(0, 0, S, S);
  // lathe-turned micro rings
  for (let i = 0; i < 90; i++) {
    const rad = r * (0.3 + (0.69 * i) / 89);
    ring(c, r, r, rad, Math.max(0.5, r * 0.0022), i % 2 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.06)', 1);
  }
  // roundness: centre lift, rim falloff
  c.fillStyle = radial(c, r, r, r * 0.2, r, [
    [0, 'rgba(255,255,255,0.22)'],
    [0.45, 'rgba(255,255,255,0)'],
    [0.82, 'rgba(0,0,0,0.1)'],
    [1, 'rgba(0,0,0,0.42)'],
  ]);
  c.fillRect(0, 0, S, S);
  // soft specular pool
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(r * 0.55, r * 0.42);
  c.rotate(-0.6);
  const hg = c.createRadialGradient(0, 0, 0, 0, 0, r * 0.62);
  hg.addColorStop(0, 'rgba(255,255,255,0.5)');
  hg.addColorStop(0.4, 'rgba(255,255,255,0.14)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  c.scale(1, 0.42);
  c.fillStyle = hg;
  c.beginPath();
  c.arc(0, 0, r * 0.62, 0, TAU);
  c.fill();
  c.restore();
  // dark machined hub
  c.fillStyle = radial(c, r, r, r * 0.12, r * 0.37, [
    [0, 'rgba(8,10,14,0.95)'],
    [0.8, 'rgba(24,28,36,0.9)'],
    [1, 'rgba(40,46,56,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a, col] of [
    [0.345, 0.014, 0.85, '#e8eef5'],
    [0.325, 0.006, 0.5, '#9fb0c2'],
    [0.29, 0.01, 0.7, '#cbd6e2'],
    [0.24, 0.005, 0.45, '#8896a8'],
    [0.19, 0.008, 0.55, '#b6c3d2'],
    [0.155, 0.004, 0.4, '#7e8b9c'],
    [0.118, 0.014, 0.9, '#eef3f9'],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), col, a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  // bevel rim
  ring(
    c,
    r,
    r,
    r * 0.986,
    Math.max(1.5, r * 0.028),
    linear(c, 0, 0, S, S, [
      [0, '#ffffff'],
      [0.4, '#b9c4d0'],
      [0.6, '#ffffff'],
      [1, '#8d99a7'],
    ]),
    0.95
  );
  ring(c, r, r, r * 0.952, Math.max(0.7, r * 0.008), 'rgba(10,14,20,0.55)', 1);
  ring(c, r, r, r * 0.935, Math.max(0.6, r * 0.005), 'rgba(255,255,255,0.5)', 1);
  c.restore();
};

// ---- 4. Brushed gold -------------------------------------------------------------------------------

const discGold: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.82, r * 0.78, r * 0.05, r * 1.25, [
    [0, '#fff6cf'],
    [0.22, '#f3d581'],
    [0.48, '#d9a541'],
    [0.72, '#b07a25'],
    [0.9, '#7d5216'],
    [1, '#5c3a0e'],
  ]);
  c.fillRect(0, 0, S, S);
  c.save();
  c.globalCompositeOperation = 'overlay';
  c.globalAlpha = 0.6;
  c.fillStyle = conic(c, -50, r, r, [
    [0, '#fff2c0'],
    [0.1, '#a8701f'],
    [0.18, '#ffe9a8'],
    [0.28, '#8a5a17'],
    [0.38, '#f8dd94'],
    [0.5, '#7a4c12'],
    [0.58, '#ffeab0'],
    [0.68, '#a06c1e'],
    [0.78, '#f6da8e'],
    [0.88, '#8b5b18'],
    [1, '#fff2c0'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  // radial brushed metal streaks
  const rnd = mulberry(7);
  c.save();
  c.globalCompositeOperation = 'overlay';
  for (let i = 0; i < 520; i++) {
    const a = rnd() * TAU;
    const r0 = r * (0.375 + rnd() * 0.02);
    const r1 = r * 0.985;
    const light = rnd() > 0.5;
    c.strokeStyle = light ? `rgba(255,244,200,${0.04 + rnd() * 0.12})` : `rgba(60,34,4,${0.04 + rnd() * 0.1})`;
    c.lineWidth = Math.max(0.5, r * (0.001 + rnd() * 0.0028));
    c.beginPath();
    c.moveTo(r + Math.cos(a) * r0, r + Math.sin(a) * r0);
    c.lineTo(r + Math.cos(a) * r1, r + Math.sin(a) * r1);
    c.stroke();
  }
  c.restore();
  // concentric lathe rings
  for (let i = 0; i < 70; i++) {
    const rad = r * (0.38 + (0.6 * i) / 69);
    ring(c, r, r, rad, Math.max(0.5, r * 0.002), i % 2 ? 'rgba(255,240,190,0.07)' : 'rgba(70,42,8,0.07)', 1);
  }
  // engraved rings (light above, shadow below)
  for (const rr of [0.63, 0.56]) {
    ring(c, r, r + r * 0.004, r * rr, Math.max(1, r * 0.008), 'rgba(255,236,170,0.55)', 1);
    ring(c, r, r - r * 0.002, r * rr, Math.max(1, r * 0.006), 'rgba(74,44,8,0.55)', 1);
  }
  // dark bronze hub with gold rings
  c.fillStyle = radial(c, r, r, r * 0.12, r * 0.37, [
    [0, 'rgba(26,15,4,0.95)'],
    [0.8, 'rgba(52,32,8,0.9)'],
    [1, 'rgba(80,52,14,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.014, 0.9],
    [0.3, 0.005, 0.5],
    [0.255, 0.008, 0.7],
    [0.2, 0.004, 0.4],
    [0.155, 0.006, 0.6],
    [0.118, 0.014, 0.9],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), '#ffe9a8', a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  // polished bevel
  ring(
    c,
    r,
    r,
    r * 0.986,
    Math.max(1.5, r * 0.03),
    linear(c, 0, 0, S, S, [
      [0, '#fff3c2'],
      [0.3, '#d9a541'],
      [0.55, '#fff0b4'],
      [0.8, '#9a6a1e'],
      [1, '#f6dd94'],
    ]),
    1
  );
  ring(c, r, r, r * 0.948, Math.max(0.7, r * 0.007), 'rgba(80,48,8,0.5)', 1);
  c.restore();
};

// ---- 5. Neon wireframe -----------------------------------------------------------------------------

function neonArt(c: C2, r: number, blur: number, core: number) {
  const cyan = '#22e6ff';
  const mag = '#ff2bd6';
  const vio = '#8f5bff';
  c.save();
  c.shadowBlur = blur;
  c.lineCap = 'round';
  c.shadowColor = cyan;
  ring(c, r, r, r * 0.985, core * 1.5, cyan, 1);
  ring(c, r, r, r * 0.955, core * 0.8, cyan, 0.8);
  c.shadowColor = mag;
  ring(c, r, r, r * 0.78, core, mag, 0.95);
  c.shadowColor = cyan;
  ring(c, r, r, r * 0.62, core * 0.8, cyan, 0.8);
  c.shadowColor = vio;
  ring(c, r, r, r * 0.47, core * 0.8, vio, 0.75);
  // spokes between the rings
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU;
    const col = i % 2 ? cyan : mag;
    c.shadowColor = col;
    c.strokeStyle = col;
    c.globalAlpha = i % 3 === 0 ? 0.55 : 0.28;
    c.lineWidth = core * (i % 6 === 0 ? 0.9 : 0.55);
    c.beginPath();
    const r0 = r * (i % 6 === 0 ? 0.62 : 0.8);
    const r1 = r * 0.955;
    c.moveTo(r + Math.cos(a) * r0, r + Math.sin(a) * r0);
    c.lineTo(r + Math.cos(a) * r1, r + Math.sin(a) * r1);
    c.stroke();
  }
  c.globalAlpha = 1;
  // hub
  c.shadowColor = mag;
  ring(c, r, r, r * 0.36, core * 1.8, mag, 1);
  ring(c, r, r, r * 0.325, core * 0.6, '#ff9ae9', 0.7);
  c.shadowColor = cyan;
  ring(c, r, r, r * 0.255, core * 1.3, cyan, 0.95);
  c.shadowColor = '#ffffff';
  ring(c, r, r, r * 0.115, core * 1.4, '#eaffff', 1);
  for (let k = 0; k < 4; k++) {
    const a = (k * PI) / 2 + PI / 4;
    c.shadowColor = cyan;
    c.fillStyle = cyan;
    c.beginPath();
    c.arc(r + Math.cos(a) * r * 0.205, r + Math.sin(a) * r * 0.205, r * 0.014, 0, TAU);
    c.fill();
  }
  c.restore();
}

const discNeon: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r, r, 0, r, [
    [0, '#0b1024'],
    [0.55, '#070a18'],
    [0.9, '#04060f'],
    [1, '#0a1430'],
  ]);
  c.fillRect(0, 0, S, S);
  // stars
  const rnd = mulberry(21);
  for (let i = 0; i < 140; i++) {
    const a = rnd() * TAU;
    const rr = Math.sqrt(rnd()) * r * 0.94;
    c.fillStyle = `rgba(140,200,255,${0.08 + rnd() * 0.25})`;
    c.beginPath();
    c.arc(r + Math.cos(a) * rr, r + Math.sin(a) * rr, Math.max(0.6, r * 0.004 * (0.5 + rnd())), 0, TAU);
    c.fill();
  }
  neonArt(c, r, r * 0.06, Math.max(1.2, r * 0.012));
  neonArt(c, r, 0, Math.max(0.8, r * 0.004));
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
};

// ---- 6. Vinyl record -------------------------------------------------------------------------------

const discVinyl: DiscFn = (c, S, r, d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r, r, r * 0.2, r, [
    [0, '#111114'],
    [0.7, '#0b0b0d'],
    [1, '#060607'],
  ]);
  c.fillRect(0, 0, S, S);
  // grooves (with the gaps between tracks)
  const rnd = mulberry(33);
  const gaps = [0.575, 0.7, 0.83];
  for (let i = 0; i < 124; i++) {
    const rad = r * (0.355 + (0.625 * i) / 123);
    if (gaps.some((g) => Math.abs(rad / r - g) < 0.007)) continue;
    ring(c, r, r, rad, Math.max(0.5, r * 0.0022), i % 2 ? `rgba(255,255,255,${0.045 + rnd() * 0.03})` : `rgba(0,0,0,${0.35 + rnd() * 0.2})`, 1);
  }
  for (const g of gaps) {
    ring(c, r, r, r * g, Math.max(0.8, r * 0.006), 'rgba(255,255,255,0.14)', 1);
    ring(c, r, r, r * (g - 0.008), Math.max(0.8, r * 0.008), 'rgba(0,0,0,0.5)', 1);
  }
  // vinyl gloss: two opposite soft wedges (a classic record sheen)
  const gloss = c.createConicGradient(-0.5, r, r);
  for (let i = 0; i <= 48; i++) {
    const a = i / 48;
    const v =
      Math.pow(Math.max(0, Math.cos(a * TAU)), 14) +
      Math.pow(Math.max(0, Math.cos((a - 0.5) * TAU)), 14) +
      0.35 * Math.pow(Math.max(0, Math.cos((a - 0.08) * TAU)), 3) +
      0.35 * Math.pow(Math.max(0, Math.cos((a - 0.58) * TAU)), 3);
    gloss.addColorStop(a, `rgba(220,230,255,${Math.min(0.5, 0.2 * v)})`);
  }
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = gloss;
  c.fillRect(0, 0, S, S);
  c.restore();
  // rim lip
  ring(c, r, r, r * 0.985, Math.max(1.2, r * 0.02), 'rgba(255,255,255,0.3)', 1);
  ring(c, r, r, r * 0.965, Math.max(0.6, r * 0.006), 'rgba(0,0,0,0.6)', 1);
  // centre label: cream paper, or the user's picture cropped to the label
  const lr = r * 0.335;
  c.fillStyle = '#f2e8d5';
  c.beginPath();
  c.arc(r, r, lr, 0, TAU);
  c.fill();
  ring(c, r, r, lr * 0.94, Math.max(1, r * 0.01), 'rgba(120,40,30,0.75)', 1);
  ring(c, r, r, lr * 0.8, Math.max(1, r * 0.004), 'rgba(120,40,30,0.4)', 1);
  if (d.src) {
    const lsize = Math.max(16, Math.round(lr * 2));
    const pic = pictureCanvas(lsize, d.src, d.print, d.mono, lsize / 2, lsize / 2, lsize * 0.43);
    if (pic) {
      c.save();
      c.beginPath();
      c.arc(r, r, lr * 0.86, 0, TAU);
      c.clip();
      c.drawImage(pic as unknown as CanvasImageSource, r - lr, r - lr, lr * 2, lr * 2);
      c.restore();
    }
  } else {
    c.save();
    c.fillStyle = 'rgba(70,36,28,0.82)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 ${Math.max(6, r * 0.085)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText('SIDE A', r, r - lr * 0.52);
    c.font = `600 ${Math.max(5, r * 0.05)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText('33 1/3 RPM · STEREO', r, r + lr * 0.56);
    c.restore();
  }
  // label edge shading
  c.fillStyle = radial(c, r, r, lr * 0.84, lr, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.24)'],
  ]);
  c.beginPath();
  c.arc(r, r, lr, 0, TAU);
  c.fill();
  ring(c, r, r, lr, Math.max(1, r * 0.008), 'rgba(0,0,0,0.55)', 1);
  // spindle hole
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.038, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.046, Math.max(0.8, r * 0.008), 'rgba(255,255,255,0.4)', 1);
  c.restore();
};

// ---- 7. Frosted glass ------------------------------------------------------------------------------

const discFrosted: DiscFn = (c, S, r, d) => {
  const light = d.light;
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.85, r * 0.8, r * 0.05, r * 1.25, [
    [0, light ? 'rgba(255,255,255,0.78)' : 'rgba(232,240,252,0.64)'],
    [0.55, light ? 'rgba(232,240,252,0.62)' : 'rgba(196,212,234,0.48)'],
    [0.9, light ? 'rgba(214,226,244,0.56)' : 'rgba(150,170,200,0.42)'],
    [1, light ? 'rgba(240,246,255,0.66)' : 'rgba(214,228,246,0.5)'],
  ]);
  c.fillRect(0, 0, S, S);
  grain(c, S, S, 0.13);
  // soft blurred rings
  c.save();
  c.shadowColor = 'rgba(255,255,255,0.8)';
  c.shadowBlur = r * 0.03;
  for (const [rr, w, a] of [
    [0.955, 0.014, 0.55],
    [0.9, 0.006, 0.32],
    [0.62, 0.004, 0.2],
    [0.4, 0.008, 0.3],
    [0.355, 0.014, 0.55],
    [0.26, 0.006, 0.35],
    [0.15, 0.01, 0.5],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.8, r * w), `rgba(255,255,255,${a})`, 1);
  }
  c.restore();
  // soft highlight arcs
  c.save();
  c.globalCompositeOperation = 'lighter';
  const hl = (a0: number, a1: number, rad: number, w: number, alpha: number) => {
    c.strokeStyle = `rgba(255,255,255,${alpha})`;
    c.lineWidth = w;
    c.lineCap = 'round';
    c.shadowColor = '#ffffff';
    c.shadowBlur = r * 0.05;
    c.beginPath();
    c.arc(r, r, rad, a0, a1);
    c.stroke();
  };
  hl(PI * 1.05, PI * 1.42, r * 0.82, r * 0.07, 0.35);
  hl(PI * 0.08, PI * 0.36, r * 0.82, r * 0.05, 0.22);
  c.restore();
  // hub
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(245,250,255,0.85)'],
    [0.7, 'rgba(220,232,246,0.65)'],
    [1, 'rgba(210,224,240,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  c.save();
  c.shadowColor = '#ffffff';
  c.shadowBlur = r * 0.025;
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.7],
    [0.3, 0.005, 0.4],
    [0.25, 0.008, 0.55],
    [0.19, 0.004, 0.4],
    [0.135, 0.012, 0.8],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), `rgba(255,255,255,${a})`, 1);
  }
  c.restore();
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  // glassy rim
  ring(c, r, r, r * 0.985, Math.max(1.4, r * 0.024), light ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.9)', 1);
  ring(c, r, r, r * 0.958, Math.max(0.7, r * 0.006), light ? 'rgba(120,146,184,0.55)' : 'rgba(150,175,210,0.55)', 1);
  c.restore();
};

// ---- 8. CD-R rainbow -------------------------------------------------------------------------------

const discCdr: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.8, r * 0.78, r * 0.05, r * 1.3, [
    [0, '#faf8f4'],
    [0.4, '#e2ded7'],
    [0.75, '#c2beb7'],
    [1, '#a6a39d'],
  ]);
  c.fillRect(0, 0, S, S);
  // diffraction: two offset conic rainbows
  c.save();
  c.globalCompositeOperation = 'overlay';
  c.globalAlpha = 0.85;
  c.fillStyle = conic(c, 20, r, r, [
    [0, 'hsla(0,100%,60%,0.9)'],
    [0.08, 'hsla(45,100%,60%,0.9)'],
    [0.16, 'hsla(95,100%,58%,0.9)'],
    [0.25, 'hsla(160,100%,58%,0.9)'],
    [0.33, 'hsla(200,100%,62%,0.9)'],
    [0.42, 'hsla(250,100%,66%,0.9)'],
    [0.5, 'hsla(300,100%,66%,0.9)'],
    [0.58, 'hsla(345,100%,62%,0.9)'],
    [0.66, 'hsla(30,100%,62%,0.9)'],
    [0.75, 'hsla(120,100%,58%,0.9)'],
    [0.84, 'hsla(210,100%,62%,0.9)'],
    [0.92, 'hsla(280,100%,66%,0.9)'],
    [1, 'hsla(0,100%,60%,0.9)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  c.save();
  c.globalCompositeOperation = 'screen';
  c.globalAlpha = 0.35;
  c.fillStyle = conic(c, -35, r, r, hueStops(12, 100, 60, 1));
  c.fillRect(0, 0, S, S);
  c.restore();
  // radial diffraction rays
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * TAU;
    c.strokeStyle = `hsla(${(i * 41) % 360}, 100%, 78%, ${0.035 + 0.05 * (((i * 13) % 7) / 6)})`;
    c.lineWidth = Math.max(0.5, r * 0.004);
    c.beginPath();
    c.moveTo(r + Math.cos(a) * r * 0.4, r + Math.sin(a) * r * 0.4);
    c.lineTo(r + Math.cos(a) * r * 0.985, r + Math.sin(a) * r * 0.985);
    c.stroke();
  }
  c.restore();
  for (let i = 0; i < 60; i++) {
    const rad = r * (0.4 + (0.58 * i) / 59);
    ring(c, r, r, rad, Math.max(0.5, r * 0.002), i % 2 ? 'rgba(255,255,255,0.08)' : 'rgba(60,60,66,0.06)', 1);
  }
  // the CD-R write-zone rings near the hub
  ring(c, r, r, r * 0.455, Math.max(1, r * 0.008), 'rgba(40,40,48,0.45)', 1);
  ring(c, r, r, r * 0.445, Math.max(0.7, r * 0.004), 'rgba(255,255,255,0.5)', 1);
  ring(c, r, r, r * 0.515, Math.max(0.8, r * 0.004), 'rgba(255,255,255,0.3)', 1);
  // clear hub
  c.fillStyle = radial(c, r, r, r * 0.12, r * 0.37, [
    [0, 'rgba(14,14,16,0.92)'],
    [0.82, 'rgba(28,28,32,0.86)'],
    [1, 'rgba(40,40,46,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.8],
    [0.3, 0.005, 0.45],
    [0.25, 0.008, 0.55],
    [0.19, 0.004, 0.4],
    [0.15, 0.006, 0.5],
    [0.118, 0.014, 0.9],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), '#f0f2f6', a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.985, Math.max(1.3, r * 0.022), 'rgba(250,250,252,0.9)', 1);
  ring(c, r, r, r * 0.955, Math.max(0.6, r * 0.006), 'rgba(120,120,130,0.5)', 1);
  c.restore();
};

// ---- 9. Obsidian & gold ----------------------------------------------------------------------------

const goldGrad = (c: C2, S: number) =>
  linear(c, 0, 0, S, S, [
    [0, '#fff0bd'],
    [0.3, '#d9a94a'],
    [0.55, '#fff3c6'],
    [0.8, '#a3732a'],
    [1, '#e8c070'],
  ]);

const discObsidian: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.78, r * 0.72, r * 0.04, r * 1.25, [
    [0, '#23262d'],
    [0.35, '#13151a'],
    [0.7, '#0a0b0f'],
    [1, '#030304'],
  ]);
  c.fillRect(0, 0, S, S);
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = 0.55;
  c.fillStyle = conic(c, -40, r, r, [
    [0, 'rgba(70,80,96,0)'],
    [0.08, 'rgba(90,102,120,0.5)'],
    [0.16, 'rgba(70,80,96,0)'],
    [0.5, 'rgba(60,70,86,0)'],
    [0.58, 'rgba(84,96,112,0.42)'],
    [0.66, 'rgba(60,70,86,0)'],
    [1, 'rgba(70,80,96,0)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  for (let i = 0; i < 46; i++) {
    const rad = r * (0.38 + (0.59 * i) / 45);
    ring(c, r, r, rad, Math.max(0.5, r * 0.0022), 'rgba(255,255,255,0.045)', 1);
  }
  // glossy highlight
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(r * 0.58, r * 0.46);
  c.rotate(-0.65);
  const hg = c.createRadialGradient(0, 0, 0, 0, 0, r * 0.6);
  hg.addColorStop(0, 'rgba(200,214,235,0.26)');
  hg.addColorStop(0.5, 'rgba(160,176,200,0.08)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  c.scale(1, 0.35);
  c.fillStyle = hg;
  c.beginPath();
  c.arc(0, 0, r * 0.6, 0, TAU);
  c.fill();
  c.restore();
  const gold = goldGrad(c, S);
  c.save();
  c.shadowColor = 'rgba(255,205,110,0.8)';
  c.shadowBlur = r * 0.02;
  ring(c, r, r, r * 0.985, Math.max(1.6, r * 0.024), gold, 1);
  c.restore();
  ring(c, r, r, r * 0.9, Math.max(0.8, r * 0.006), gold, 0.85);
  ring(c, r, r, r * 0.62, Math.max(0.7, r * 0.004), gold, 0.6);
  ring(c, r, r, r * 0.585, Math.max(0.6, r * 0.003), gold, 0.35);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + PI / 8;
    c.fillStyle = gold;
    c.beginPath();
    c.arc(r + Math.cos(a) * r * 0.76, r + Math.sin(a) * r * 0.76, Math.max(1, r * 0.011), 0, TAU);
    c.fill();
  }
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(2,2,3,0.96)'],
    [0.8, 'rgba(14,14,18,0.92)'],
    [1, 'rgba(26,26,32,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.95],
    [0.3, 0.004, 0.5],
    [0.26, 0.007, 0.8],
    [0.2, 0.004, 0.45],
    [0.15, 0.006, 0.7],
    [0.118, 0.014, 0.95],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), gold, a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
};

// ---- 10. Blueprint schematic -----------------------------------------------------------------------

const discBlueprint: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.5, r * 0.45, r * 0.1, r * 1.3, [
    [0, '#225aa8'],
    [0.5, '#1a4a92'],
    [1, '#10336c'],
  ]);
  c.fillRect(0, 0, S, S);
  grain(c, S, S, 0.09);
  // grid
  const step = r * 0.1;
  c.save();
  c.strokeStyle = 'rgba(190,220,255,0.13)';
  c.lineWidth = Math.max(0.5, r * 0.002);
  c.beginPath();
  for (let x = -r; x <= r + 0.01; x += step) {
    c.moveTo(r + x, 0);
    c.lineTo(r + x, S);
  }
  for (let y = -r; y <= r + 0.01; y += step) {
    c.moveTo(0, r + y);
    c.lineTo(S, r + y);
  }
  c.stroke();
  c.strokeStyle = 'rgba(210,235,255,0.24)';
  c.lineWidth = Math.max(0.7, r * 0.0035);
  c.beginPath();
  for (let x = -r; x <= r + 0.01; x += step * 5) {
    c.moveTo(r + x, 0);
    c.lineTo(r + x, S);
  }
  for (let y = -r; y <= r + 0.01; y += step * 5) {
    c.moveTo(0, r + y);
    c.lineTo(S, r + y);
  }
  c.stroke();
  c.restore();
  // white technical drawing
  const wcol = (a: number) => `rgba(232,243,255,${a})`;
  c.save();
  c.strokeStyle = wcol(0.9);
  c.fillStyle = wcol(0.9);
  ring(c, r, r, r * 0.975, Math.max(1.4, r * 0.014), wcol(0.95), 1);
  ring(c, r, r, r * 0.945, Math.max(0.7, r * 0.004), wcol(0.55), 1);
  c.save();
  c.setLineDash([r * 0.03, r * 0.022]);
  ring(c, r, r, r * 0.63, Math.max(0.8, r * 0.005), wcol(0.55), 1);
  c.restore();
  ring(c, r, r, r * 0.36, Math.max(1, r * 0.006), wcol(0.85), 1);
  ring(c, r, r, r * 0.3, Math.max(0.7, r * 0.004), wcol(0.55), 1);
  ring(c, r, r, r * 0.13, Math.max(1.2, r * 0.01), wcol(0.9), 1);
  // crosshair
  c.save();
  c.setLineDash([r * 0.04, r * 0.02]);
  c.lineWidth = Math.max(0.8, r * 0.004);
  c.strokeStyle = wcol(0.6);
  c.beginPath();
  c.moveTo(r - r * 0.97, r);
  c.lineTo(r + r * 0.97, r);
  c.moveTo(r, r - r * 0.97);
  c.lineTo(r, r + r * 0.97);
  c.stroke();
  c.restore();
  // degree ticks around the rim
  c.strokeStyle = wcol(0.85);
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * TAU;
    const major = i % 6 === 0;
    const r0 = r * (major ? 0.9 : 0.935);
    const r1 = r * 0.945;
    c.lineWidth = Math.max(0.7, r * (major ? 0.006 : 0.003));
    c.beginPath();
    c.moveTo(r + Math.cos(a) * r0, r + Math.sin(a) * r0);
    c.lineTo(r + Math.cos(a) * r1, r + Math.sin(a) * r1);
    c.stroke();
  }
  // dimension line with end dots
  const da = -PI * 0.25;
  c.lineWidth = Math.max(0.8, r * 0.004);
  c.beginPath();
  c.moveTo(r + Math.cos(da) * r * 0.38, r + Math.sin(da) * r * 0.38);
  c.lineTo(r + Math.cos(da) * r * 0.92, r + Math.sin(da) * r * 0.92);
  c.stroke();
  for (const rr of [0.38, 0.92]) {
    c.beginPath();
    c.arc(r + Math.cos(da) * r * rr, r + Math.sin(da) * r * rr, Math.max(1.5, r * 0.012), 0, TAU);
    c.fill();
  }
  // labels
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `700 ${Math.max(7, r * 0.075)}px "Courier New", ui-monospace, monospace`;
  c.fillText('Ø 120.0', r + Math.cos(da) * r * 0.66 + r * 0.1, r + Math.sin(da) * r * 0.66 - r * 0.05);
  c.font = `600 ${Math.max(6, r * 0.052)}px "Courier New", ui-monospace, monospace`;
  c.fillText('SIDE A · 700 MB · 80 MIN', r, r + r * 0.5);
  c.fillText('REF 001 · SCALE 1:1', r, r + r * 0.8);
  c.font = `700 ${Math.max(6, r * 0.05)}px "Courier New", ui-monospace, monospace`;
  for (const [a, t] of [
    [-PI * 0.75, 'I'],
    [-PI * 0.25, 'II'],
    [PI * 0.25, 'III'],
    [PI * 0.75, 'IV'],
  ] as const) {
    c.fillText(t, r + Math.cos(a) * r * 0.52, r + Math.sin(a) * r * 0.52);
  }
  c.restore();
  for (const [rr, w, a] of [
    [0.345, 0.01, 0.85],
    [0.25, 0.006, 0.55],
    [0.19, 0.004, 0.45],
    [0.15, 0.006, 0.6],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), wcol(a), 1);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.09, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.1, Math.max(1, r * 0.01), wcol(0.9), 1);
  c.restore();
};

// ---- 11. Pearl porcelain ---------------------------------------------------------------------------

const discPearl: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.82, r * 0.76, r * 0.05, r * 1.25, [
    [0, '#ffffff'],
    [0.4, '#f6f1ec'],
    [0.72, '#e9e1dc'],
    [0.92, '#d8cfcc'],
    [1, '#c9bfc0'],
  ]);
  c.fillRect(0, 0, S, S);
  // pearlescent pastel bands (soft-light, twice, offset)
  c.save();
  c.globalCompositeOperation = 'soft-light';
  c.globalAlpha = 0.9;
  c.fillStyle = conic(c, 10, r, r, [
    [0, 'rgba(255,196,222,1)'],
    [0.12, 'rgba(196,236,255,1)'],
    [0.25, 'rgba(206,255,222,1)'],
    [0.37, 'rgba(255,236,190,1)'],
    [0.5, 'rgba(226,196,255,1)'],
    [0.62, 'rgba(255,196,222,1)'],
    [0.75, 'rgba(196,236,255,1)'],
    [0.87, 'rgba(206,255,222,1)'],
    [1, 'rgba(255,196,222,1)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  c.save();
  c.globalCompositeOperation = 'soft-light';
  c.globalAlpha = 0.6;
  c.fillStyle = conic(c, 130, r, r, [
    [0, 'rgba(190,226,255,1)'],
    [0.2, 'rgba(255,206,236,1)'],
    [0.4, 'rgba(214,255,232,1)'],
    [0.6, 'rgba(255,238,200,1)'],
    [0.8, 'rgba(214,206,255,1)'],
    [1, 'rgba(190,226,255,1)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  // glossy highlight
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(r * 0.6, r * 0.46);
  c.rotate(-0.6);
  const hg = c.createRadialGradient(0, 0, 0, 0, 0, r * 0.62);
  hg.addColorStop(0, 'rgba(255,255,255,0.55)');
  hg.addColorStop(0.45, 'rgba(255,255,255,0.12)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  c.scale(1, 0.4);
  c.fillStyle = hg;
  c.beginPath();
  c.arc(0, 0, r * 0.62, 0, TAU);
  c.fill();
  c.restore();
  c.fillStyle = radial(c, r * 0.25, r * 0.22, r * 0.2, r * 1.1, [
    [0, 'rgba(0,0,0,0)'],
    [0.75, 'rgba(120,100,110,0)'],
    [1, 'rgba(90,70,84,0.22)'],
  ]);
  c.fillRect(0, 0, S, S);
  // embossed rings and dots
  for (const rr of [0.72, 0.64]) {
    ring(c, r, r + r * 0.005, r * rr, Math.max(1, r * 0.008), 'rgba(255,255,255,0.85)', 1);
    ring(c, r, r - r * 0.002, r * rr, Math.max(1, r * 0.006), 'rgba(150,132,150,0.45)', 1);
  }
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * TAU;
    const x = r + Math.cos(a) * r * 0.82;
    const y = r + Math.sin(a) * r * 0.82;
    c.fillStyle = 'rgba(150,132,150,0.4)';
    c.beginPath();
    c.arc(x, y - r * 0.001, Math.max(0.7, r * 0.007), 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.8)';
    c.beginPath();
    c.arc(x, y + r * 0.004, Math.max(0.8, r * 0.008), 0, TAU);
    c.fill();
  }
  // porcelain hub
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(236,232,238,0.95)'],
    [0.7, 'rgba(214,208,220,0.85)'],
    [1, 'rgba(200,194,208,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.85],
    [0.3, 0.004, 0.45],
    [0.255, 0.008, 0.6],
    [0.19, 0.004, 0.4],
    [0.15, 0.006, 0.55],
    [0.118, 0.012, 0.85],
  ] as const) {
    ring(c, r, r + r * 0.003, r * rr, Math.max(0.6, r * w * 0.7), 'rgba(140,124,150,0.35)', a);
    ring(c, r, r, r * rr, Math.max(0.7, r * w), 'rgba(255,255,255,0.95)', a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  // platinum rim
  ring(
    c,
    r,
    r,
    r * 0.986,
    Math.max(1.4, r * 0.022),
    linear(c, 0, 0, S, S, [
      [0, '#ffffff'],
      [0.35, '#c9c6d4'],
      [0.6, '#ffffff'],
      [0.85, '#a7a3b5'],
      [1, '#f2f0f8'],
    ]),
    1
  );
  ring(c, r, r, r * 0.956, Math.max(0.6, r * 0.005), 'rgba(140,132,156,0.4)', 1);
  c.restore();
};

// ---- 12. Oil-slick aurora --------------------------------------------------------------------------

function auroraBlobs(c: C2, S: number, r: number) {
  const blob = (x: number, y: number, rad: number, rgb: [number, number, number], a: number) => {
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);
    g.addColorStop(0.5, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a * 0.38})`);
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
    c.restore();
  };
  blob(r * 0.32, r * 0.3, r * 0.85, [0, 229, 190], 0.75);
  blob(r * 1.05, r * 0.38, r * 0.8, [138, 60, 255], 0.8);
  blob(r * 0.72, r * 1.02, r * 0.85, [255, 60, 200], 0.7);
  blob(r * 0.2, r * 0.95, r * 0.7, [40, 120, 255], 0.7);
  blob(r * 1.2, r * 1.0, r * 0.65, [60, 255, 140], 0.55);
}

const discAurora: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = '#05060c';
  c.fillRect(0, 0, S, S);
  auroraBlobs(c, S, r);
  // luminous interference ribbons
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  const rnd = mulberry(51);
  for (let i = 0; i < 9; i++) {
    const ph = rnd() * TAU;
    const amp = r * (0.05 + rnd() * 0.09);
    const freq = 2 + Math.floor(rnd() * 3);
    const y0 = r * (0.12 + 0.76 * rnd());
    const hue = Math.floor(rnd() * 360);
    c.strokeStyle = `hsla(${hue}, 100%, 62%, 0.3)`;
    c.lineWidth = r * (0.02 + rnd() * 0.05);
    c.shadowColor = `hsla(${hue}, 100%, 60%, 0.9)`;
    c.shadowBlur = r * 0.07;
    c.beginPath();
    for (let k = 0; k <= 40; k++) {
      const u = k / 40;
      const x = -r * 0.1 + u * r * 1.2;
      const y = y0 + Math.sin(u * freq * PI + ph) * amp + Math.sin(u * 7 + ph * 2) * amp * 0.3;
      if (k === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }
  c.restore();
  // glossy highlight + rim darkening
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = linear(c, 0, 0, S, S, [
    [0, 'rgba(255,255,255,0.22)'],
    [0.32, 'rgba(255,255,255,0.05)'],
    [0.6, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  c.fillStyle = radial(c, r, r, r * 0.62, r, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.42)'],
  ]);
  c.fillRect(0, 0, S, S);
  // iridescent rim
  c.save();
  c.shadowColor = '#8b5cff';
  c.shadowBlur = r * 0.035;
  ring(c, r, r, r * 0.985, Math.max(1.6, r * 0.024), conic(c, 0, r, r, hueStops(12, 100, 66, 1)), 1);
  c.restore();
  ring(c, r, r, r * 0.955, Math.max(0.7, r * 0.006), 'rgba(255,255,255,0.4)', 1);
  // dark hub with iridescent rings
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(3,4,10,0.95)'],
    [0.8, 'rgba(14,16,28,0.9)'],
    [1, 'rgba(28,30,48,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.9],
    [0.3, 0.004, 0.5],
    [0.255, 0.008, 0.75],
    [0.2, 0.004, 0.45],
    [0.15, 0.006, 0.65],
    [0.118, 0.012, 0.9],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), conic(c, rr * 300, r, r, hueStops(12, 100, 70, a)), 1);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
};

// ---- 13. Carbon fibre ------------------------------------------------------------------------------

/** 2x2 twill carbon weave written straight into the pixels (cached bitmap, so the loop runs once). */
function paintWeave(c: C2, W: number, H: number, cell: number, seed = 0) {
  let im: ImageData;
  try {
    im = c.createImageData(W, H);
  } catch {
    return;
  }
  const data = im.data;
  // cos profile lookup (bundle roundness)
  const N = 32;
  const prof = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) prof[i] = Math.cos(((i / N - 0.5) * PI));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const gx = x / cell;
      const gy = y / cell;
      const i = Math.floor(gx);
      const j = Math.floor(gy);
      const fx = gx - i;
      const fy = gy - j;
      const warp = (i + j + seed) % 4 < 2;
      const u = warp ? fx : fy;
      const edge = Math.min(u, 1 - u);
      const p = Math.max(0, prof[Math.min(N, Math.max(0, Math.round(u * N)))]);
      let v = (warp ? 44 : 30) + 36 * Math.pow(p, 0.7) * (warp ? 1 : 0.72);
      v *= 0.8 + 0.26 * Math.min(1, edge * 3);
      // broad diagonal sheen
      v += 12 * Math.max(0, 1 - Math.abs(((gx + gy) % 18) / 18 - 0.5) * 2.2);
      const n = Math.max(0, Math.min(255, v));
      const q = (y * W + x) * 4;
      data[q] = n * 0.95;
      data[q + 1] = n;
      data[q + 2] = n * 1.08;
      data[q + 3] = 255;
    }
  }
  c.putImageData(im, 0, 0);
}

const discCarbon: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  {
    // putImageData ignores the clip, so the weave is painted on a scratch canvas and drawn through it
    const tmp = newCanvas(S, S);
    const tc = tmp ? ctxOf(tmp) : null;
    if (tmp && tc) {
      paintWeave(tc, S, S, Math.max(3, r * 0.048));
      c.drawImage(tmp as unknown as CanvasImageSource, 0, 0);
    }
  }
  // clear coat gloss
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = linear(c, 0, 0, S, S, [
    [0, 'rgba(255,255,255,0.24)'],
    [0.3, 'rgba(255,255,255,0.06)'],
    [0.55, 'rgba(255,255,255,0)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(0, 0, S, S);
  c.restore();
  c.fillStyle = radial(c, r, r, r * 0.6, r, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.45)'],
  ]);
  c.fillRect(0, 0, S, S);
  // red accent ring
  c.save();
  c.shadowColor = 'rgba(255,40,56,0.9)';
  c.shadowBlur = r * 0.03;
  ring(
    c,
    r,
    r,
    r * 0.9,
    Math.max(2, r * 0.045),
    linear(c, 0, 0, S, S, [
      [0, '#ff5560'],
      [0.35, '#ff2030'],
      [0.6, '#c8000e'],
      [0.8, '#ff3040'],
      [1, '#a80009'],
    ]),
    1
  );
  c.restore();
  ring(c, r, r, r * 0.928, Math.max(0.8, r * 0.004), 'rgba(255,255,255,0.35)', 1);
  ring(c, r, r, r * 0.872, Math.max(0.8, r * 0.004), 'rgba(0,0,0,0.5)', 1);
  // dark hub with a red ring
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(10,10,12,0.95)'],
    [0.8, 'rgba(22,22,26,0.9)'],
    [1, 'rgba(34,34,40,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a, col] of [
    [0.345, 0.012, 0.8, '#c9ced6'],
    [0.3, 0.005, 0.4, '#8d949e'],
    [0.26, 0.01, 0.95, '#ff2a38'],
    [0.2, 0.004, 0.4, '#9aa1ab'],
    [0.15, 0.006, 0.55, '#c9ced6'],
    [0.118, 0.012, 0.85, '#e6e9ee'],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), col, a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.985, Math.max(1.2, r * 0.018), 'rgba(200,206,216,0.55)', 1);
  c.restore();
};

// ---- 14. Diamond-cut crystal -----------------------------------------------------------------------

const discCrystal: DiscFn = (c, S, r, d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = radial(c, r * 0.8, r * 0.75, r * 0.05, r * 1.25, [
    [0, '#fbfdff'],
    [0.35, '#dcecf9'],
    [0.7, '#b3d3ec'],
    [1, '#7fa8cc'],
  ]);
  c.fillRect(0, 0, S, S);
  // brilliant-cut facets: rings of sectors, each facet a gradient quadrilateral
  const sectors = 24;
  const ringR = [0.0, 0.3, 0.55, 0.78, 0.93, 1.0];
  const rnd = mulberry(77);
  for (let ri = 0; ri < ringR.length - 1; ri++) {
    const r0 = r * ringR[ri];
    const r1 = r * ringR[ri + 1];
    for (let k = 0; k < sectors; k++) {
      const a0 = (k / sectors) * TAU;
      const a1 = ((k + 1) / sectors) * TAU;
      const pts: Array<[number, number]> = [
        [r + Math.cos(a0) * r0, r + Math.sin(a0) * r0],
        [r + Math.cos(a0) * r1, r + Math.sin(a0) * r1],
        [r + Math.cos(a1) * r1, r + Math.sin(a1) * r1],
        [r + Math.cos(a1) * r0, r + Math.sin(a1) * r0],
      ];
      const bright = 0.55 + 0.45 * rnd();
      const cool = rnd() > 0.5;
      const tone = cool ? [196, 226, 250] : [242, 249, 255];
      const g = c.createLinearGradient(pts[0][0], pts[0][1], pts[2][0], pts[2][1]);
      g.addColorStop(0, `rgba(${tone[0]},${tone[1]},${tone[2]},${0.2 + 0.55 * bright})`);
      g.addColorStop(1, `rgba(${Math.round(tone[0] * 0.7)},${Math.round(tone[1] * 0.8)},${Math.round(tone[2] * 0.9)},${0.12 + 0.28 * (1 - bright)})`);
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      c.lineTo(pts[1][0], pts[1][1]);
      c.lineTo(pts[2][0], pts[2][1]);
      c.lineTo(pts[3][0], pts[3][1]);
      c.closePath();
      c.fill();
      c.strokeStyle = `rgba(255,255,255,${0.22 + 0.3 * rnd()})`;
      c.lineWidth = Math.max(0.6, r * 0.003);
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      c.lineTo(pts[1][0], pts[1][1]);
      c.stroke();
      c.strokeStyle = `rgba(255,255,255,${0.1 + 0.2 * rnd()})`;
      c.beginPath();
      c.moveTo(pts[1][0], pts[1][1]);
      c.lineTo(pts[2][0], pts[2][1]);
      c.stroke();
    }
  }
  // a few static glints
  const glint = (x: number, y: number, len: number, a: number) => {
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = `rgba(255,255,255,${a})`;
    c.lineWidth = Math.max(0.8, r * 0.006);
    c.lineCap = 'round';
    c.shadowColor = '#ffffff';
    c.shadowBlur = r * 0.03;
    c.beginPath();
    c.moveTo(x - len, y);
    c.lineTo(x + len, y);
    c.moveTo(x, y - len);
    c.lineTo(x, y + len);
    c.stroke();
    c.restore();
  };
  glint(r * 0.55, r * 0.5, r * 0.09, 0.85);
  glint(r * 1.36, r * 1.28, r * 0.07, 0.7);
  glint(r * 0.62, r * 1.42, r * 0.05, 0.6);
  // ice hub
  const lc = d.light ? '#5f8fc4' : '#f2fbff';
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(232,244,255,0.95)'],
    [0.7, 'rgba(190,220,246,0.85)'],
    [1, 'rgba(170,205,236,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w, a] of [
    [0.345, 0.012, 0.9],
    [0.3, 0.004, 0.5],
    [0.255, 0.008, 0.7],
    [0.19, 0.004, 0.45],
    [0.15, 0.006, 0.6],
    [0.118, 0.012, 0.9],
  ] as const) {
    ring(c, r, r, r * rr, Math.max(0.7, r * w), lc, a);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.985, Math.max(1.5, r * 0.024), lc, 0.95);
  ring(c, r, r, r * 0.955, Math.max(0.7, r * 0.006), d.light ? 'rgba(95,143,196,0.5)' : 'rgba(160,210,245,0.6)', 1);
  c.restore();
};

// ---- 15. Soft-touch pastel -------------------------------------------------------------------------

const discPastel: DiscFn = (c, S, r, _d) => {
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = linear(c, 0, 0, S, S, [
    [0, '#ffe1ee'],
    [0.3, '#f3dcff'],
    [0.55, '#dcecff'],
    [0.78, '#dff6f0'],
    [1, '#fff0d8'],
  ]);
  c.fillRect(0, 0, S, S);
  c.fillStyle = radial(c, r * 0.78, r * 0.72, r * 0.05, r * 1.2, [
    [0, 'rgba(255,255,255,0.45)'],
    [0.5, 'rgba(255,255,255,0.06)'],
    [1, 'rgba(110,96,150,0.16)'],
  ]);
  c.fillRect(0, 0, S, S);
  grain(c, S, S, 0.1);
  // embossed raised rings
  for (const [rr, w] of [
    [0.86, 0.03],
    [0.72, 0.024],
    [0.56, 0.02],
    [0.42, 0.018],
  ] as const) {
    ring(c, r + r * 0.004, r + r * 0.005, r * rr, Math.max(1.4, r * w), 'rgba(110,88,140,0.22)', 1);
    ring(c, r - r * 0.003, r - r * 0.003, r * rr, Math.max(1.2, r * w * 0.8), 'rgba(255,255,255,0.7)', 1);
  }
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU;
    const x = r + Math.cos(a) * r * 0.64;
    const y = r + Math.sin(a) * r * 0.64;
    c.fillStyle = 'rgba(110,88,140,0.2)';
    c.beginPath();
    c.arc(x + r * 0.004, y + r * 0.005, Math.max(1, r * 0.011), 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.beginPath();
    c.arc(x, y, Math.max(0.9, r * 0.01), 0, TAU);
    c.fill();
  }
  // pastel hub
  c.fillStyle = radial(c, r, r, r * 0.1, r * 0.37, [
    [0, 'rgba(255,255,255,0.75)'],
    [0.7, 'rgba(240,226,250,0.6)'],
    [1, 'rgba(226,214,244,0)'],
  ]);
  c.beginPath();
  c.arc(r, r, r * 0.37, 0, TAU);
  c.fill();
  for (const [rr, w] of [
    [0.345, 0.012],
    [0.26, 0.008],
    [0.15, 0.01],
  ] as const) {
    ring(c, r + r * 0.003, r + r * 0.004, r * rr, Math.max(1, r * w), 'rgba(110,88,140,0.25)', 1);
    ring(c, r, r, r * rr, Math.max(0.9, r * w * 0.8), 'rgba(255,255,255,0.85)', 1);
  }
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.beginPath();
  c.arc(r, r, r * 0.085, 0, TAU);
  c.fill();
  c.restore();
  ring(c, r, r, r * 0.094, Math.max(1, r * 0.012), 'rgba(255,255,255,0.8)', 1);
  // raised rim
  ring(c, r, r, r * 0.984, Math.max(1.6, r * 0.026), 'rgba(255,255,255,0.85)', 1);
  ring(c, r, r, r * 0.955, Math.max(0.8, r * 0.008), 'rgba(110,88,140,0.22)', 1);
  c.restore();
};

const DISC_DRAW: Record<Erok2CdStyle, DiscFn> = {
  classic: discClassic,
  xray: discXray,
  holo: discHolo,
  chrome: discChrome,
  gold: discGold,
  neon: discNeon,
  vinyl: discVinyl,
  frosted: discFrosted,
  cdr: discCdr,
  obsidian: discObsidian,
  blueprint: discBlueprint,
  pearl: discPearl,
  aurora: discAurora,
  carbon: discCarbon,
  crystal: discCrystal,
  pastel: discPastel,
};

// ---- jewel case line art ---------------------------------------------------------------------------

interface Shape {
  pts: ReadonlyArray<readonly [number, number]>;
  close: boolean;
  w: number;
  a: number;
}
const seg = (x0: number, y0: number, x1: number, y1: number, n = 6): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  return pts;
};
const rrectPts = (x0: number, y0: number, x1: number, y1: number, rad: number): [number, number][] => {
  const pts: [number, number][] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
  };
  arc(x1 - rad, y0 + rad, -Math.PI / 2);
  pts.push(...seg(x1, y0 + rad, x1, y1 - rad, 8));
  arc(x1 - rad, y1 - rad, 0);
  pts.push(...seg(x1 - rad, y1, x0 + rad, y1, 8));
  arc(x0 + rad, y1 - rad, Math.PI / 2);
  pts.push(...seg(x0, y1 - rad, x0, y0 + rad, 8));
  arc(x0 + rad, y0 + rad, Math.PI);
  pts.push(...seg(x0 + rad, y0, x1 - rad, y0, 8));
  return pts;
};
const circlePts = (cx: number, cy: number, rad: number, n = 40): [number, number][] => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([cx + Math.cos((i / n) * TAU) * rad, cy + Math.sin((i / n) * TAU) * rad]);
  return pts;
};
let baseShapes: Shape[] | null = null;
let richShapes: Shape[] | null = null;
/**
 * The jewel case in case coordinates (the classic list, unchanged), and with `rich` the extra
 * detail used by the new styles: inner frame, corner brackets, lid tabs, side clips, an outer tray
 * ring, spine ribs and hinge pins.
 */
function buildCaseShapes(rich: boolean): Shape[] {
  if (!rich && baseShapes) return baseShapes;
  if (rich && richShapes) return richShapes;
  const C = EROK2_CASE;
  const items: Shape[] = [];
  // front face outline and the lid line just inside it
  items.push({ pts: rrectPts(C.left, C.top, C.spineX0, C.bottom, 0.05), close: true, w: 0.011, a: 0.62 });
  items.push({ pts: seg(C.left + 0.12, C.top + 0.035, C.spineX0 - 0.1, C.top + 0.035, 10), close: false, w: 0.008, a: 0.45 });
  items.push({ pts: seg(C.left + 0.12, C.bottom - 0.035, C.spineX0 - 0.1, C.bottom - 0.035, 10), close: false, w: 0.008, a: 0.4 });
  // left edge: a double bar broken by the clasp
  for (const yy of [
    [C.top + 0.06, -0.2],
    [0.2, C.bottom - 0.06],
  ] as const) {
    items.push({ pts: seg(C.left + 0.04, yy[0], C.left + 0.04, yy[1]), close: false, w: 0.016, a: 0.85 });
    items.push({ pts: seg(C.left + 0.085, yy[0] + 0.02, C.left + 0.085, yy[1] - 0.02), close: false, w: 0.008, a: 0.45 });
  }
  items.push({ pts: [[C.left + 0.04, -0.2], [C.left + 0.1, -0.15], [C.left + 0.1, 0.15], [C.left + 0.04, 0.2]], close: false, w: 0.01, a: 0.6 });
  // spine on the right: two tall bars with rounded ends
  items.push({ pts: rrectPts(C.spineX0, -C.spineH, C.right, C.spineH, 0.04), close: true, w: 0.016, a: 0.95 });
  items.push({ pts: seg((C.spineX0 + C.right) / 2 + 0.01, -C.spineH + 0.05, (C.spineX0 + C.right) / 2 + 0.01, C.spineH - 0.05, 10), close: false, w: 0.01, a: 0.6 });
  items.push({ pts: seg(C.spineX1, -C.spineH + 0.08, C.spineX1, C.spineH - 0.08, 10), close: false, w: 0.007, a: 0.4 });
  // the tray ring around the disc
  items.push({ pts: circlePts(0, 0, 1.035, 72), close: true, w: 0.009, a: 0.42 });
  if (rich) {
    // inner frame
    items.push({ pts: rrectPts(C.left + 0.085, C.top + 0.085, C.spineX0 - 0.075, C.bottom - 0.085, 0.03), close: true, w: 0.005, a: 0.3 });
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
        items.push({ pts: rrectPts(cx - 0.1, yy, cx + 0.1, yy + 0.045, 0.015), close: true, w: 0.006, a: 0.5 });
      }
    }
    // side clips on the left edge
    for (const cy of [-0.68, 0.68]) {
      items.push({ pts: rrectPts(C.left + 0.032, cy - 0.075, C.left + 0.098, cy + 0.075, 0.02), close: true, w: 0.007, a: 0.6 });
      items.push({ pts: seg(C.left + 0.065, cy - 0.05, C.left + 0.065, cy + 0.05), close: false, w: 0.005, a: 0.45 });
    }
    // outer tray ring, hub recess and four tray studs
    items.push({ pts: circlePts(0, 0, 1.075, 72), close: true, w: 0.006, a: 0.32 });
    items.push({ pts: circlePts(0, 0, 0.4, 48), close: true, w: 0.005, a: 0.28 });
    for (let k = 0; k < 4; k++) {
      const a = (k * PI) / 2 + PI / 4;
      items.push({ pts: circlePts(Math.cos(a) * 0.52, Math.sin(a) * 0.52, 0.028, 14), close: true, w: 0.007, a: 0.45 });
    }
    // spine ribs and hinge pins
    for (let i = 0; i < 7; i++) {
      const y = -C.spineH + 0.18 + (i * (C.spineH * 2 - 0.36)) / 6;
      items.push({ pts: seg(C.spineX0 + 0.03, y, C.right - 0.03, y, 4), close: false, w: 0.006, a: 0.5 });
    }
    for (const cy of [-0.78, 0.78]) {
      items.push({ pts: circlePts(C.spineX0 - 0.035, cy, 0.03, 16), close: true, w: 0.008, a: 0.6 });
      items.push({ pts: circlePts(C.spineX0 - 0.035, cy, 0.012, 12), close: true, w: 0.006, a: 0.55 });
    }
  }
  if (rich) richShapes = items;
  else baseShapes = items;
  return items;
}

// Gradient placeholders: the case spec is a pure table, so gradients are described here and built in
// the bitmap's pixel space by resolveGradient.
interface GradHack {
  __lin?: boolean;
  __conic?: boolean;
  stops: ReadonlyArray<readonly [number, string]>;
}
const linHack = (...stops: ReadonlyArray<readonly [number, string]>) => ({ __lin: true, stops }) as unknown as CanvasGradient;
const conHack = (stops: ReadonlyArray<readonly [number, string]>) => ({ __conic: true, stops }) as unknown as CanvasGradient;
function resolveGradient(c: C2, g: string | CanvasGradient, W: number, H: number): string | CanvasGradient {
  const h = g as unknown as GradHack;
  if (h && h.__lin && h.stops) return linear(c, 0, 0, W, H, h.stops);
  if (h && h.__conic && h.stops) return conic(c, 0, W / 2, H / 2, h.stops);
  return g;
}
const GOLD_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0, '#fff0bd'],
  [0.3, '#d9a94a'],
  [0.55, '#fff3c6'],
  [0.8, '#a3732a'],
  [1, '#e8c070'],
];

interface CaseStyleSpec {
  rich: boolean;
  ink: (ink: string, light: boolean) => string | CanvasGradient;
  glowA: number;
  glowW: number;
  shadow?: (R: number, ink: string, light: boolean) => { color: string; blur: number };
}
function caseSpec(style: Erok2CdStyle): CaseStyleSpec | null {
  switch (style) {
    case 'xray':
      return { rich: true, ink: (ink) => ink, glowA: 0.17, glowW: 3.8, shadow: (R, ink) => ({ color: ink, blur: R * 0.03 }) };
    case 'holo':
      return { rich: true, ink: () => conHack(hueStops(12, 80, 86, 1)), glowA: 0.16, glowW: 3.4 };
    case 'chrome':
      return { rich: true, ink: () => linHack([0, '#ffffff'], [0.35, '#aab6c4'], [0.6, '#ffffff'], [1, '#6f7b8a']), glowA: 0.16, glowW: 3.2 };
    case 'gold':
      return { rich: true, ink: () => linHack(...GOLD_STOPS), glowA: 0.16, glowW: 3.2, shadow: (R) => ({ color: 'rgba(255,190,90,0.55)', blur: R * 0.025 }) };
    case 'neon':
      return { rich: true, ink: () => '#3fe9ff', glowA: 0.34, glowW: 4.4, shadow: (R) => ({ color: 'rgba(40,225,255,0.9)', blur: R * 0.07 }) };
    case 'frosted':
      return { rich: true, ink: (_ink, light) => (light ? '#6f8bb0' : '#e6f0fb'), glowA: 0.14, glowW: 3.2, shadow: (R, _ink, light) => ({ color: light ? 'rgba(255,255,255,0.6)' : 'rgba(200,225,255,0.7)', blur: R * 0.02 }) };
    case 'cdr':
      return { rich: true, ink: (_ink, light) => (light ? '#566070' : '#f2f5fa'), glowA: 0.13, glowW: 3.2 };
    case 'obsidian':
      return { rich: true, ink: () => linHack(...GOLD_STOPS), glowA: 0.18, glowW: 3.2, shadow: (R) => ({ color: 'rgba(255,190,90,0.55)', blur: R * 0.025 }) };
    case 'blueprint':
      return { rich: true, ink: () => '#e4f2ff', glowA: 0.14, glowW: 3.0 };
    case 'pearl':
      return { rich: true, ink: (_ink, light) => (light ? '#8b8092' : '#fffaf7'), glowA: 0.14, glowW: 3.0, shadow: (R) => ({ color: 'rgba(255,250,245,0.6)', blur: R * 0.02 }) };
    case 'aurora':
      return { rich: true, ink: () => conHack(hueStops(12, 92, 72, 1)), glowA: 0.22, glowW: 3.4, shadow: (R) => ({ color: 'rgba(150,110,255,0.65)', blur: R * 0.04 }) };
    case 'carbon':
      return { rich: true, ink: (_ink, light) => (light ? '#3e444c' : '#c5ccd5'), glowA: 0.13, glowW: 3.2 };
    case 'crystal':
      return { rich: true, ink: (_ink, light) => (light ? '#4b76a6' : '#f0faff'), glowA: 0.16, glowW: 3.2, shadow: (R) => ({ color: 'rgba(170,220,255,0.75)', blur: R * 0.03 }) };
    case 'pastel':
      return { rich: true, ink: (_ink, light) => (light ? '#8f7aa6' : '#ffffff'), glowA: 0.12, glowW: 3.0, shadow: (R) => ({ color: 'rgba(255,255,255,0.55)', blur: R * 0.02 }) };
    case 'vinyl':
      return null;
    default:
      return null;
  }
}

interface CaseBitmap {
  cv: ScratchCanvas;
  ox: number;
  oy: number;
  px: number;
}

function cachePut<T>(map: Map<string, T>, key: string, val: T, cap: number): T {
  if (map.size >= cap) {
    const first = map.keys().next();
    if (!first.done) map.delete(first.value);
  }
  map.set(key, val);
  return val;
}

const caseCaches = new Map<string, CaseBitmap | null>();
const CASE_CAP = 10;
/**
 * The jewel case line art for a CD style (frame px; `px` = disc radius in frame px). Origin (ox, oy)
 * is the disc centre inside the bitmap. Null for 'classic' (the renderer keeps its own) and 'vinyl'.
 */
export function cdCaseBitmap(style: Erok2CdStyle, px: number, yaw: number, pitch: number, ink: string, light: boolean): CaseBitmap | null {
  if (style === 'classic' || style === 'vinyl') return null;
  const R = Math.max(8, Math.round(px * 2) / 2);
  const key = `${style}|${R}|${yaw.toFixed(2)}|${pitch.toFixed(2)}|${ink}|${light ? 1 : 0}`;
  if (caseCaches.has(key)) return caseCaches.get(key) ?? null;
  const W = Math.ceil(R * 3.2);
  const H = Math.ceil(R * 3.0);
  const ox = W * 0.54;
  const oy = H / 2;
  const spec = caseSpec(style);
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c || !spec) return cachePut(caseCaches, key, null, CASE_CAP);
  c.clearRect(0, 0, W, H);
  const P = (x: number, y: number) => {
    const q = erok2Project(x, y, yaw, pitch);
    return [ox + q.x * R, oy + q.y * R] as const;
  };
  const items = buildCaseShapes(spec.rich);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = resolveGradient(c, spec.ink(ink, light), W, H);
  const sh = spec.shadow ? spec.shadow(R, ink, light) : null;
  // soft glow pass (and an optional coloured bloom), then the crisp lines
  for (const glow of [true, false]) {
    if (glow && sh) {
      c.save();
      c.shadowColor = sh.color;
      c.shadowBlur = sh.blur;
    }
    for (const it of items) {
      c.globalAlpha = glow ? Math.min(1, it.a * spec.glowA) : it.a;
      c.lineWidth = Math.max(0.6, it.w * R * (glow ? spec.glowW : 1));
      c.beginPath();
      it.pts.forEach(([x, y], i) => {
        const [X, Y] = P(x, y);
        if (i === 0) c.moveTo(X, Y);
        else c.lineTo(X, Y);
      });
      if (it.close) c.closePath();
      c.stroke();
    }
    if (glow && sh) c.restore();
  }
  c.globalAlpha = 1;
  return cachePut(caseCaches, key, { cv, ox, oy, px: R }, CASE_CAP);
}

// ---- jewel case back (the filled case behind the disc) ---------------------------------------------

const backCaches = new Map<string, CaseBitmap | null>();
/**
 * The filled body of the case (drawn behind the disc, under the line art) for the styles that have an
 * opaque / translucent case: obsidian, frosted, blueprint, pearl, pastel, carbon, crystal, holo, chrome,
 * gold, neon, cdr, aurora. Null for classic, xray (clear) and vinyl (paper sleeve).
 */
export function cdCaseBackBitmap(style: Erok2CdStyle, px: number, yaw: number, pitch: number, ink: string, light: boolean): CaseBitmap | null {
  if (style === 'classic' || style === 'xray' || style === 'vinyl') return null;
  const R = Math.max(8, Math.round(px * 2) / 2);
  const key = `${style}|${R}|${yaw.toFixed(2)}|${pitch.toFixed(2)}|${light ? 1 : 0}`;
  if (backCaches.has(key)) return backCaches.get(key) ?? null;
  const W = Math.ceil(R * 3.2);
  const H = Math.ceil(R * 3.0);
  const ox = W * 0.54;
  const oy = H / 2;
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(backCaches, key, null, 6);
  c.clearRect(0, 0, W, H);
  const P = (x: number, y: number) => {
    const q = erok2Project(x, y, yaw, pitch);
    return [ox + q.x * R, oy + q.y * R] as const;
  };
  const path = (pts: ReadonlyArray<readonly [number, number]>, close = true) => {
    c.beginPath();
    pts.forEach(([x, y], i) => {
      const [X, Y] = P(x, y);
      if (i === 0) c.moveTo(X, Y);
      else c.lineTo(X, Y);
    });
    if (close) c.closePath();
  };
  const C = EROK2_CASE;
  const face = rrectPts(C.left, C.top, C.spineX0, C.bottom, 0.05);
  const spine = rrectPts(C.spineX0, -C.spineH, C.right, C.spineH, 0.04);
  const a = P(C.left, C.top);
  const b = P(C.right, C.bottom);
  const diag = (stops: ReadonlyArray<readonly [number, string]>) => linear(c, a[0], a[1], b[0], b[1], stops);
  const band = (alpha: number, pos = 0.46, warm = false) => {
    const col = warm ? '255,236,190' : '255,255,255';
    return linear(c, a[0], a[1], b[0], b[1], [
      [0, `rgba(${col},0)`],
      [Math.max(0, pos - 0.12), `rgba(${col},0)`],
      [pos, `rgba(${col},${alpha})`],
      [Math.min(1, pos + 0.08), `rgba(${col},${alpha * 0.35})`],
      [Math.min(1, pos + 0.22), `rgba(${col},0)`],
      [1, `rgba(${col},0)`],
    ]);
  };
  const fillBoth = (fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    path(face);
    c.fill();
    path(spine);
    c.fill();
  };
  const clipBoth = () => {
    c.beginPath();
    for (const pts of [face, spine]) {
      pts.forEach(([x, y], i) => {
        const [X, Y] = P(x, y);
        if (i === 0) c.moveTo(X, Y);
        else c.lineTo(X, Y);
      });
      c.closePath();
    }
    c.clip();
  };
  c.save();
  switch (style) {
    case 'obsidian': {
      fillBoth(
        diag([
          [0, 'rgba(34,37,44,0.94)'],
          [0.35, 'rgba(16,18,22,0.94)'],
          [0.7, 'rgba(8,9,12,0.95)'],
          [1, 'rgba(3,3,4,0.96)'],
        ])
      );
      fillBoth(band(0.13, 0.4));
      c.fillStyle = 'rgba(0,0,0,0.35)';
      path(spine);
      c.fill();
      break;
    }
    case 'frosted': {
      fillBoth(
        diag([
          [0, 'rgba(244,249,255,0.3)'],
          [0.45, 'rgba(220,232,246,0.18)'],
          [1, 'rgba(200,216,236,0.26)'],
        ])
      );
      fillBoth(band(0.2, 0.42));
      break;
    }
    case 'blueprint': {
      fillBoth(
        diag([
          [0, 'rgba(36,92,170,0.94)'],
          [0.55, 'rgba(24,72,146,0.94)'],
          [1, 'rgba(15,50,108,0.95)'],
        ])
      );
      // perspective grid on the front face
      c.save();
      path(face);
      c.clip();
      const grid = (step: number, alpha: number, w: number) => {
        c.strokeStyle = `rgba(196,224,255,${alpha})`;
        c.lineWidth = Math.max(0.5, w * R);
        c.beginPath();
        for (let x = C.left; x <= C.spineX0 + 0.001; x += step) {
          const [X0, Y0] = P(x, C.top);
          const [X1, Y1] = P(x, C.bottom);
          c.moveTo(X0, Y0);
          c.lineTo(X1, Y1);
        }
        for (let y = C.top; y <= C.bottom + 0.001; y += step) {
          const [X0, Y0] = P(C.left, y);
          const [X1, Y1] = P(C.spineX0, y);
          c.moveTo(X0, Y0);
          c.lineTo(X1, Y1);
        }
        c.stroke();
      };
      grid(0.1, 0.14, 0.002);
      grid(0.5, 0.24, 0.0035);
      c.restore();
      c.save();
      path(spine);
      c.clip();
      c.strokeStyle = 'rgba(196,224,255,0.2)';
      c.lineWidth = Math.max(0.5, R * 0.003);
      c.beginPath();
      for (let y = -C.spineH; y <= C.spineH + 0.001; y += 0.1) {
        const [X0, Y0] = P(C.spineX0, y);
        const [X1, Y1] = P(C.right, y);
        c.moveTo(X0, Y0);
        c.lineTo(X1, Y1);
      }
      c.stroke();
      c.restore();
      break;
    }
    case 'pearl': {
      fillBoth(
        diag([
          [0, 'rgba(255,251,248,0.96)'],
          [0.35, 'rgba(246,238,236,0.95)'],
          [0.62, 'rgba(255,248,246,0.95)'],
          [0.85, 'rgba(232,222,226,0.95)'],
          [1, 'rgba(246,238,240,0.95)'],
        ])
      );
      fillBoth(band(0.3, 0.45));
      c.fillStyle = 'rgba(190,176,196,0.25)';
      path(spine);
      c.fill();
      c.strokeStyle = 'rgba(126,108,130,0.42)';
      c.lineWidth = Math.max(1, R * 0.009);
      path(face);
      c.stroke();
      break;
    }
    case 'pastel': {
      fillBoth(
        diag([
          [0, 'rgba(255,224,238,0.95)'],
          [0.28, 'rgba(240,220,255,0.95)'],
          [0.52, 'rgba(216,234,255,0.95)'],
          [0.76, 'rgba(220,246,238,0.95)'],
          [1, 'rgba(255,240,214,0.95)'],
        ])
      );
      fillBoth(band(0.26, 0.44));
      c.fillStyle = 'rgba(140,120,170,0.14)';
      path(spine);
      c.fill();
      c.strokeStyle = 'rgba(120,100,150,0.42)';
      c.lineWidth = Math.max(1, R * 0.009);
      path(face);
      c.stroke();
      break;
    }
    case 'carbon': {
      // twill weave painted into a scratch bitmap, then masked to the case polygons
      const tmp = newCanvas(W, H);
      const tc = tmp ? ctxOf(tmp) : null;
      if (tmp && tc) {
        paintWeave(tc, W, H, Math.max(3, R * 0.055));
        c.save();
        clipBoth();
        c.drawImage(tmp as unknown as CanvasImageSource, 0, 0);
        c.restore();
      }
      fillBoth(band(0.16, 0.4));
      c.fillStyle = 'rgba(0,0,0,0.3)';
      path(spine);
      c.fill();
      break;
    }
    case 'crystal': {
      fillBoth(
        diag([
          [0, 'rgba(232,245,255,0.34)'],
          [0.5, 'rgba(176,212,240,0.2)'],
          [1, 'rgba(140,182,222,0.3)'],
        ])
      );
      c.save();
      path(face);
      c.clip();
      c.strokeStyle = 'rgba(255,255,255,0.26)';
      c.lineWidth = Math.max(0.6, R * 0.004);
      c.beginPath();
      for (let i = -8; i <= 8; i++) {
        const [X0, Y0] = P(C.left + i * 0.3, C.top);
        const [X1, Y1] = P(C.left + i * 0.3 + 1.9, C.bottom);
        c.moveTo(X0, Y0);
        c.lineTo(X1, Y1);
        const [X2, Y2] = P(C.left + i * 0.3, C.top);
        const [X3, Y3] = P(C.left + i * 0.3 - 1.9, C.bottom);
        c.moveTo(X2, Y2);
        c.lineTo(X3, Y3);
      }
      c.stroke();
      c.restore();
      fillBoth(band(0.3, 0.45));
      break;
    }
    case 'holo': {
      fillBoth('rgba(238,242,255,0.12)');
      c.save();
      clipBoth();
      c.globalAlpha = 0.22;
      c.fillStyle = conic(c, 0, W / 2, H / 2, hueStops(12, 90, 68, 1));
      c.fillRect(0, 0, W, H);
      c.restore();
      break;
    }
    case 'chrome': {
      fillBoth(
        diag([
          [0, 'rgba(236,243,250,0.3)'],
          [0.3, 'rgba(140,152,168,0.2)'],
          [0.5, 'rgba(246,250,255,0.32)'],
          [0.7, 'rgba(96,108,124,0.2)'],
          [1, 'rgba(210,220,232,0.26)'],
        ])
      );
      fillBoth(band(0.26, 0.46));
      break;
    }
    case 'gold': {
      fillBoth(
        diag([
          [0, 'rgba(72,46,14,0.86)'],
          [0.4, 'rgba(36,22,6,0.88)'],
          [0.7, 'rgba(20,12,3,0.9)'],
          [1, 'rgba(48,30,8,0.88)'],
        ])
      );
      fillBoth(band(0.14, 0.42, true));
      break;
    }
    case 'neon': {
      fillBoth(
        diag([
          [0, 'rgba(14,22,58,0.92)'],
          [0.5, 'rgba(7,11,32,0.93)'],
          [1, 'rgba(3,5,16,0.95)'],
        ])
      );
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = 'rgba(40,200,255,0.35)';
      c.lineWidth = Math.max(1, R * 0.02);
      c.shadowColor = 'rgba(40,210,255,0.9)';
      c.shadowBlur = R * 0.08;
      path(face);
      c.stroke();
      c.restore();
      break;
    }
    case 'cdr': {
      fillBoth(
        diag([
          [0, 'rgba(244,247,252,0.22)'],
          [0.5, 'rgba(214,222,234,0.14)'],
          [1, 'rgba(238,242,250,0.2)'],
        ])
      );
      fillBoth(band(0.2, 0.44));
      break;
    }
    case 'aurora': {
      fillBoth(
        diag([
          [0, 'rgba(12,14,28,0.9)'],
          [0.5, 'rgba(6,7,16,0.92)'],
          [1, 'rgba(10,8,24,0.9)'],
        ])
      );
      c.save();
      c.beginPath();
      path(face);
      path(spine);
      c.clip();
      c.globalAlpha = 0.3;
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = conic(c, 30, W / 2, H / 2, hueStops(12, 100, 58, 1));
      c.fillRect(0, 0, W, H);
      c.restore();
      break;
    }
    default:
      break;
  }
  c.restore();
  c.globalAlpha = 1;
  return cachePut(backCaches, key, { cv, ox, oy, px: R }, 6);
}

// ---- vinyl paper sleeve (drawn in the disc plane, behind the record) --------------------------------

export interface PlaneBack {
  cv: ScratchCanvas;
  /** Plane units (disc radius = 1) of the bitmap's top-left corner and its size. */
  x0: number;
  y0: number;
  w: number;
  h: number;
}
const SLEEVE = { x0: -1.32, y0: -1.05, w: 2.22, h: 2.13 } as const;
let sleeveCache: { key: string; val: PlaneBack | null } | null = null;
/** The record's paper sleeve for the vinyl style: peeks out to the left and below the disc. */
export function cdPlaneBackBitmap(style: Erok2CdStyle, px: number): PlaneBack | null {
  if (style !== 'vinyl') return null;
  const R = Math.max(8, Math.round(px));
  const key = `${R}`;
  if (sleeveCache && sleeveCache.key === key) return sleeveCache.val;
  const W = Math.ceil(SLEEVE.w * R);
  const H = Math.ceil(SLEEVE.h * R);
  const cv = newCanvas(W, H);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) {
    sleeveCache = { key, val: null };
    return null;
  }
  const U = (x: number) => (x - SLEEVE.x0) * R;
  const V = (y: number) => (y - SLEEVE.y0) * R;
  c.clearRect(0, 0, W, H);
  // paper body (slightly rounded corners)
  c.save();
  c.beginPath();
  const rad = R * 0.03;
  c.moveTo(rad, 0);
  c.lineTo(W - rad, 0);
  c.quadraticCurveTo(W, 0, W, rad);
  c.lineTo(W, H - rad);
  c.quadraticCurveTo(W, H, W - rad, H);
  c.lineTo(rad, H);
  c.quadraticCurveTo(0, H, 0, H - rad);
  c.lineTo(0, rad);
  c.quadraticCurveTo(0, 0, rad, 0);
  c.closePath();
  c.clip();
  c.fillStyle = linear(c, 0, 0, W, H, [
    [0, '#f4eee0'],
    [0.4, '#e8dfcc'],
    [0.75, '#d8cdb8'],
    [1, '#c9bda6'],
  ]);
  c.fillRect(0, 0, W, H);
  // paper fibres
  grain(c, W, H, 0.11);
  // record ring wear
  const cx = U(0.02);
  const cy = V(0.02);
  c.fillStyle = radial(c, cx, cy, R * 0.86, R * 1.04, [
    [0, 'rgba(60,44,30,0)'],
    [0.7, 'rgba(60,44,30,0.14)'],
    [1, 'rgba(60,44,30,0)'],
  ]);
  c.fillRect(0, 0, W, H);
  ring(c, cx, cy, R * 0.985, Math.max(1, R * 0.012), 'rgba(90,70,50,0.25)', 1);
  // printed border
  const b = R * 0.055;
  c.strokeStyle = 'rgba(42,34,28,0.85)';
  c.lineWidth = Math.max(1, R * 0.014);
  c.strokeRect(b + R * 0.14, b, W - b * 2 - R * 0.14, H - b * 2);
  c.strokeStyle = 'rgba(42,34,28,0.45)';
  c.lineWidth = Math.max(0.7, R * 0.006);
  c.strokeRect(b + R * 0.16, b + R * 0.03, W - b * 2 - R * 0.2, H - b * 2 - R * 0.06);
  // dark spine band on the left with vertical text
  const bandW = R * 0.24;
  c.fillStyle = linear(c, 0, 0, bandW, 0, [
    [0, '#1d1a18'],
    [0.85, '#26221f'],
    [1, '#151312'],
  ]);
  c.fillRect(b, b, bandW, H - b * 2);
  c.strokeStyle = 'rgba(214,196,164,0.65)';
  c.lineWidth = Math.max(0.8, R * 0.007);
  c.beginPath();
  c.moveTo(b + bandW + R * 0.03, b);
  c.lineTo(b + bandW + R * 0.03, H - b);
  c.stroke();
  c.save();
  c.translate(b + bandW / 2, H / 2);
  c.rotate(-PI / 2);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(236,224,198,0.92)';
  c.font = `700 ${Math.max(6, R * 0.105)}px "Helvetica Neue", Arial, sans-serif`;
  try {
    (c as unknown as { letterSpacing?: string }).letterSpacing = `${Math.round(R * 0.012)}px`;
  } catch {
    /* unsupported */
  }
  c.fillText('SIR EROK  ·  SIDE A  ·  33⅓ RPM  ·  STEREO', 0, R * 0.008);
  c.restore();
  // bottom strip text on the visible paper edge
  c.save();
  c.fillStyle = 'rgba(42,34,28,0.8)';
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  c.font = `700 ${Math.max(6, R * 0.062)}px "Helvetica Neue", Arial, sans-serif`;
  try {
    (c as unknown as { letterSpacing?: string }).letterSpacing = `${Math.round(R * 0.01)}px`;
  } catch {
    /* unsupported */
  }
  c.fillText('HI-FI VINYL  ·  LONG PLAY  ·  MASTERED FOR THE NIGHT', W - b - R * 0.03, H - b - R * 0.055);
  c.restore();
  // soft corner shading
  c.fillStyle = linear(c, 0, 0, W, H, [
    [0, 'rgba(255,255,255,0.14)'],
    [0.3, 'rgba(255,255,255,0)'],
    [0.75, 'rgba(60,44,30,0)'],
    [1, 'rgba(60,44,30,0.22)'],
  ]);
  c.fillRect(0, 0, W, H);
  c.restore();
  // edge line
  c.strokeStyle = 'rgba(40,32,26,0.5)';
  c.lineWidth = Math.max(0.8, R * 0.008);
  c.strokeRect(0.5, 0.5, W - 1, H - 1);
  sleeveCache = { key, val: { cv, x0: SLEEVE.x0, y0: SLEEVE.y0, w: SLEEVE.w, h: SLEEVE.h } };
  return sleeveCache.val;
}

// ---- live overlays (drawn in the disc plane over the spinning disc) --------------------------------

export interface CdOverlay {
  cv: ScratchCanvas;
  mode: GlobalCompositeOperation;
  alpha: number;
  /** How much of the disc's spin the overlay turns with (0 = fixed to the plane, 1 = spins with the disc). */
  spinK: number;
  /** Extra fixed rotation, radians. */
  phase: number;
  /** Brightness over time (flicker / twinkle). */
  pulse: (t: number) => number;
}
const overlayCaches = new Map<string, CdOverlay | null>();
const ONE = () => 1;
export function cdOverlayBitmap(style: Erok2CdStyle, px: number, ink: string, light: boolean): CdOverlay | null {
  if (style === 'classic' || style === 'xray' || style === 'vinyl' || style === 'blueprint') return null;
  const size = Math.max(64, Math.min(900, Math.round(px)));
  const key = `${style}|${size}|${ink}|${light ? 1 : 0}`;
  if (overlayCaches.has(key)) return overlayCaches.get(key) ?? null;
  const cv = newCanvas(size, size);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(overlayCaches, key, null, 10);
  const r = size / 2;
  const S = size;
  c.clearRect(0, 0, S, S);
  c.save();
  c.beginPath();
  c.arc(r, r, r * 0.995, 0, TAU);
  c.clip();
  let mode: GlobalCompositeOperation = 'lighter';
  let alpha = 0.16;
  let spinK = 0.25;
  let phase = 0;
  let pulse: (t: number) => number = ONE;
  const sweep = (col: string, strength: number, pos = 0.46, width = 0.09) => {
    c.fillStyle = linear(c, 0, 0, S, S, [
      [0, col.replace('A', '0')],
      [Math.max(0, pos - width * 1.6), col.replace('A', '0')],
      [pos - width * 0.4, col.replace('A', String(strength * 0.55))],
      [pos, col.replace('A', String(strength))],
      [pos + width * 0.35, col.replace('A', String(strength * 0.5))],
      [pos + width * 1.4, col.replace('A', '0')],
      [1, col.replace('A', '0')],
    ]);
    c.fillRect(0, 0, S, S);
  };
  switch (style) {
    case 'holo': {
      mode = 'lighter';
      alpha = 0.17;
      spinK = 0.32;
      c.fillStyle = conic(c, 0, r, r, hueStops(12, 100, 62, 1));
      c.fillRect(0, 0, S, S);
      // fade the middle so the picture stays readable and the foil blooms at the rim
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = radial(c, r, r, r * 0.25, r, [
        [0, 'rgba(0,0,0,0.25)'],
        [0.6, 'rgba(0,0,0,0.5)'],
        [0.88, 'rgba(0,0,0,0.95)'],
        [1, 'rgba(0,0,0,0.8)'],
      ]);
      c.fillRect(0, 0, S, S);
      break;
    }
    case 'chrome': {
      mode = 'lighter';
      alpha = 0.24;
      spinK = 0.28;
      sweep('rgba(255,255,255,A)', 0.85, 0.45, 0.075);
      sweep('rgba(200,220,245,A)', 0.4, 0.72, 0.05);
      break;
    }
    case 'gold': {
      mode = 'lighter';
      alpha = 0.2;
      spinK = 0.22;
      sweep('rgba(255,236,180,A)', 0.75, 0.44, 0.07);
      sweep('rgba(255,214,130,A)', 0.35, 0.74, 0.045);
      break;
    }
    case 'frosted': {
      mode = 'lighter';
      alpha = 0.2;
      spinK = 0.2;
      sweep('rgba(255,255,255,A)', 0.6, 0.42, 0.11);
      break;
    }
    case 'cdr': {
      mode = 'lighter';
      alpha = 0.16;
      spinK = 0.3;
      c.fillStyle = conic(c, 0, r, r, hueStops(12, 100, 62, 1));
      c.fillRect(0, 0, S, S);
      break;
    }
    case 'obsidian': {
      mode = 'lighter';
      alpha = 0.2;
      spinK = 0.24;
      sweep('rgba(220,232,250,A)', 0.55, 0.44, 0.06);
      sweep('rgba(255,220,150,A)', 0.3, 0.7, 0.04);
      break;
    }
    case 'carbon': {
      mode = 'lighter';
      alpha = 0.2;
      spinK = 0.22;
      sweep('rgba(255,255,255,A)', 0.6, 0.44, 0.07);
      break;
    }
    case 'pastel': {
      mode = 'lighter';
      alpha = 0.16;
      spinK = 0.2;
      sweep('rgba(255,255,255,A)', 0.65, 0.42, 0.12);
      break;
    }
    case 'pearl': {
      mode = 'soft-light';
      alpha = 0.6;
      spinK = -0.22;
      c.fillStyle = conic(c, 10, r, r, [
        [0, 'rgba(255,196,222,1)'],
        [0.14, 'rgba(196,236,255,1)'],
        [0.28, 'rgba(206,255,222,1)'],
        [0.42, 'rgba(255,236,190,1)'],
        [0.56, 'rgba(226,196,255,1)'],
        [0.7, 'rgba(255,196,222,1)'],
        [0.84, 'rgba(196,236,255,1)'],
        [1, 'rgba(255,196,222,1)'],
      ]);
      c.fillRect(0, 0, S, S);
      break;
    }
    case 'aurora': {
      mode = 'lighter';
      alpha = 0.3;
      spinK = -0.35;
      auroraBlobs(c, S, r);
      pulse = (t) => 0.82 + 0.18 * Math.sin(t * 1.1 + 0.5);
      break;
    }
    case 'crystal': {
      mode = 'lighter';
      alpha = 1;
      spinK = 0.3;
      const glints: ReadonlyArray<readonly [number, number, number]> = [
        [0.32, 0.3, 0.085],
        [0.68, 0.24, 0.06],
        [0.76, 0.68, 0.09],
        [0.3, 0.74, 0.07],
        [0.56, 0.52, 0.05],
        [0.16, 0.54, 0.05],
      ];
      for (const [gx, gy, len] of glints) {
        const x = gx * S;
        const y = gy * S;
        const g = c.createRadialGradient(x, y, 0, x, y, r * len * 3);
        g.addColorStop(0, 'rgba(255,255,255,0.9)');
        g.addColorStop(0.35, 'rgba(210,236,255,0.35)');
        g.addColorStop(1, 'rgba(190,226,255,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r * len * 3, 0, TAU);
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.95)';
        c.lineCap = 'round';
        c.lineWidth = Math.max(0.8, r * 0.006);
        c.beginPath();
        c.moveTo(x - r * len, y);
        c.lineTo(x + r * len, y);
        c.moveTo(x, y - r * len);
        c.lineTo(x, y + r * len);
        c.stroke();
        c.lineWidth = Math.max(0.6, r * 0.003);
        c.strokeStyle = 'rgba(230,246,255,0.7)';
        c.beginPath();
        c.moveTo(x - r * len * 0.45, y - r * len * 0.45);
        c.lineTo(x + r * len * 0.45, y + r * len * 0.45);
        c.moveTo(x + r * len * 0.45, y - r * len * 0.45);
        c.lineTo(x - r * len * 0.45, y + r * len * 0.45);
        c.stroke();
      }
      pulse = (t) => 0.35 + 0.65 * Math.pow(Math.abs(Math.sin(t * 1.7 + 0.4)), 2.5);
      break;
    }
    case 'neon': {
      mode = 'lighter';
      alpha = 0.85;
      spinK = 1;
      neonArt(c, r, r * 0.09, Math.max(1.4, r * 0.014));
      pulse = (t) => Math.max(0.5, Math.min(1.05, 0.82 + 0.12 * Math.sin(t * 6.1) + 0.09 * Math.sin(t * 13.7 + 1.3)));
      break;
    }
    default:
      break;
  }
  c.restore();
  return cachePut(overlayCaches, key, { cv, mode, alpha, spinK, phase, pulse }, 10);
}

// ---- disc bitmap (all styles) ----------------------------------------------------------------------

const discCaches = new Map<string, ScratchCanvas | null>();
/**
 * The disc for a CD style, drawn flat and square (the disc inscribed, transparent outside) and mapped
 * into the tilted disc plane by the renderer. Cached per style / size / picture / mono / ink.
 */
export function cdDiscBitmap(style: Erok2CdStyle, px: number, src: CdPicture | null, print: boolean, mono: boolean, ink: string, light: boolean): ScratchCanvas | null {
  const size = Math.max(64, Math.min(900, Math.round(px)));
  const key = `${style}|${size}|${src ? src.id : 'none'}|${print ? 1 : 0}|${mono ? 1 : 0}|${ink}|${light ? 1 : 0}`;
  if (discCaches.has(key)) return discCaches.get(key) ?? null;
  const cv = newCanvas(size, size);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(discCaches, key, null, 10);
  c.clearRect(0, 0, size, size);
  const r = size / 2;
  const fn = DISC_DRAW[style] ?? discClassic;
  fn(c, size, r, { src, print, mono, ink, light });
  return cachePut(discCaches, key, cv, 10);
}

// ---- picker thumbnails -----------------------------------------------------------------------------

const thumbCaches = new Map<string, ScratchCanvas | null>();
/**
 * A small square preview of a CD style for the picker: the case, back, disc and a still of the live
 * overlay on a dark tile, at `size` px (disc radius = size * 0.29).
 */
export function cdStyleThumb(style: Erok2CdStyle, size: number, ink = '#FFFFFF'): ScratchCanvas | null {
  const S = Math.max(24, Math.round(size));
  const key = `${style}|${S}|${ink}`;
  if (thumbCaches.has(key)) return thumbCaches.get(key) ?? null;
  const cv = newCanvas(S, S);
  const c = cv ? ctxOf(cv) : null;
  if (!cv || !c) return cachePut(thumbCaches, key, null, 32);
  c.clearRect(0, 0, S, S);
  // tile
  const rad = S * 0.16;
  c.save();
  c.beginPath();
  c.moveTo(rad, 0);
  c.arcTo(S, 0, S, S, rad);
  c.arcTo(S, S, 0, S, rad);
  c.arcTo(0, S, 0, 0, rad);
  c.arcTo(0, 0, S, 0, rad);
  c.closePath();
  c.clip();
  c.fillStyle = style === 'blueprint' ? '#0d2148' : style === 'neon' ? '#050816' : style === 'pastel' ? '#efe9f4' : '#0a0a0d';
  c.fillRect(0, 0, S, S);
  const R = S * 0.29;
  const yaw = 15;
  const pitch = 0;
  const discX = S * 0.56;
  const discY = S * 0.5;
  // disc plane affine (same as the renderer)
  const pR = erok2Project(1, 0, yaw, pitch);
  const pL = erok2Project(-1, 0, yaw, pitch);
  const pD = erok2Project(0, 1, yaw, pitch);
  const pU = erok2Project(0, -1, yaw, pitch);
  const exx = (pR.x - pL.x) / 2;
  const exy = (pR.y - pL.y) / 2;
  const eyx = (pD.x - pU.x) / 2;
  const eyy = (pD.y - pU.y) / 2;
  const cx0 = (pR.x + pL.x + pD.x + pU.x) / 4;
  const cy0 = (pR.y + pL.y + pD.y + pU.y) / 4;
  const plane = () => {
    c.save();
    c.translate(discX + cx0 * R, discY + cy0 * R);
    c.transform(exx * R, exy * R, eyx * R, eyy * R, 0, 0);
  };
  // plane back (vinyl sleeve)
  const pb = style === 'vinyl' ? cdPlaneBackBitmap(style, R * 2) : null;
  if (pb) {
    plane();
    c.drawImage(pb.cv as unknown as CanvasImageSource, pb.x0, pb.y0, pb.w, pb.h);
    c.restore();
  }
  // case back
  const back = cdCaseBackBitmap(style, R, yaw, pitch, ink, false);
  if (back) {
    const sc = R / back.px;
    c.drawImage(back.cv as unknown as CanvasImageSource, discX - back.ox * sc, discY - back.oy * sc, back.cv.width * sc, back.cv.height * sc);
  }
  // disc
  const printSrc = style === 'classic' || style === 'holo' || style === 'vinyl' ? printPicture() : null;
  const disc = cdDiscBitmap(style, R * 2, printSrc, true, false, ink, false);
  if (disc) {
    plane();
    c.rotate(0.5);
    c.drawImage(disc as unknown as CanvasImageSource, -1, -1, 2, 2);
    const ov = cdOverlayBitmap(style, R * 2, ink, false);
    if (ov) {
      c.rotate(0.5 * ov.spinK + ov.phase);
      c.globalCompositeOperation = ov.mode;
      c.globalAlpha = ov.alpha * ov.pulse(0.4);
      c.drawImage(ov.cv as unknown as CanvasImageSource, -1, -1, 2, 2);
    }
    c.restore();
  }
  // case lines
  if (style !== 'classic') {
    const cl = cdCaseBitmap(style, R, yaw, pitch, ink, false);
    if (cl) {
      const sc = R / cl.px;
      c.drawImage(cl.cv as unknown as CanvasImageSource, discX - cl.ox * sc, discY - cl.oy * sc, cl.cv.width * sc, cl.cv.height * sc);
    }
  } else {
    const cb = classicCaseThumb(R, yaw, pitch, ink);
    if (cb) {
      const sc = R / cb.px;
      c.drawImage(cb.cv as unknown as CanvasImageSource, discX - cb.ox * sc, discY - cb.oy * sc, cb.cv.width * sc, cb.cv.height * sc);
    }
  }
  c.restore();
  return cachePut(thumbCaches, key, cv, 48);
}

/** The built-in print (if loaded) as a disc picture for the picker previews. */
let printPic: CdPicture | null = null;
export function setErok2PrintPicture(img: Drawable | null): void {
  printPic = img ? { id: 'erok2-print', img } : null;
  for (const k of Array.from(thumbCaches.keys())) if (k.startsWith('classic|') || k.startsWith('holo|') || k.startsWith('vinyl|')) thumbCaches.delete(k);
}
function printPicture(): CdPicture | null {
  return printPic;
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
  const items = buildCaseShapes(false);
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
