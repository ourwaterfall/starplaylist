/**
 * primo v1: the CD case, the disc and the sticker, drawn in code (no copied artwork) into cached
 * bitmaps. Per frame the renderer only composites three bitmaps (case body, rotated disc, sticker).
 *
 * Every bitmap is drawn in "case local" coordinates: (0, 0) = the case's top-left corner in the
 * design (PRIMO_CASE), at `res` bitmap px per design px.
 */
import { PRIMO_CASE, PRIMO_DISC, PRIMO_SCREWS, PRIMO_STICKER, type PrimoSettings } from './primoStyle';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { ARIAL_NARROW_STACK } from './fonts';
import { drawCaseBevel, drawCaseWear, drawClearLid, drawDiscSurface } from './cdMaterial';

type Ctx = CanvasRenderingContext2D;

export interface PrimoDiscSource {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

/** Bitmap resolution step (bitmap px per design px), rounded so the cache is not rebuilt every frame. */
export function primoArtRes(framePxPerDesign: number): number {
  const r = Math.min(1.25, Math.max(0.25, framePxPerDesign * 1.08));
  return Math.ceil(r * 8) / 8;
}

const cache = new Map<string, ScratchCanvas>();
function cached(key: string, w: number, h: number, draw: (ctx: Ctx) => void): ScratchCanvas | null {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = newCanvas(w, h);
  if (!c) return null;
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) return null;
  draw(ctx);
  if (cache.size > 12) cache.delete(cache.keys().next().value as string);
  cache.set(key, c);
  return c;
}

/** Drop cached bitmaps (tests). */
export function clearPrimoArt() {
  cache.clear();
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const grey = (v: number, a = 1) => `rgba(${Math.round(clamp(v, 0, 255))},${Math.round(clamp(v, 0, 255))},${Math.round(clamp(v, 0, 255))},${a})`;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

// ---- Case body ---------------------------------------------------------------------------------

/** Disc centre in case-local design px. */
export const DISC_LX = PRIMO_DISC.cx - PRIMO_CASE.x;
export const DISC_LY = PRIMO_DISC.cy - PRIMO_CASE.y;

export function getPrimoCaseBody(ps: PrimoSettings, res: number): ScratchCanvas | null {
  const W = PRIMO_CASE.w;
  const H = PRIMO_CASE.h;
  const key = `body|${ps.caseLook}|${ps.caseTone}|${ps.screws ? 1 : 0}|${res}`;
  return cached(key, W * res, H * res, (ctx) => {
    ctx.scale(res, res);
    const tone = ps.caseTone / 100;
    const clear = ps.caseLook === 'clear';
    // body: dark smoked plastic, a little lighter at the top; the clear look is a pale grey shell
    const base = clear ? 70 : 16;
    const g = ctx.createLinearGradient(0, 0, W * 0.3, H);
    g.addColorStop(0, grey(base * 1.9 * tone, clear ? 0.55 : 1));
    g.addColorStop(0.45, grey(base * tone, clear ? 0.45 : 1));
    g.addColorStop(1, grey(base * 1.35 * tone, clear ? 0.55 : 1));
    roundRect(ctx, 0, 0, W, H, PRIMO_CASE.r);
    ctx.fillStyle = g;
    ctx.fill();
    // edge highlight and an inner moulding line
    ctx.lineWidth = 3;
    ctx.strokeStyle = grey(150 * tone, 0.5);
    roundRect(ctx, 1.5, 1.5, W - 3, H - 3, PRIMO_CASE.r);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = grey(110 * tone, 0.35);
    roundRect(ctx, 12, 12, W - 24, H - 24, 6);
    ctx.stroke();

    // the disc well: a dark recess around the disc with a soft rim
    const cx = DISC_LX;
    const cy = DISC_LY;
    ctx.save();
    roundRect(ctx, 0, 0, W, H, PRIMO_CASE.r);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(cx, cy, PRIMO_DISC.r + 16, 0, Math.PI * 2);
    ctx.fillStyle = grey(4, 1);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = grey(120 * tone, 0.45);
    ctx.beginPath();
    ctx.arc(cx, cy, PRIMO_DISC.r + 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = grey(90 * tone, 0.4);
    ctx.beginPath();
    ctx.arc(cx, cy, PRIMO_DISC.r + 30, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // shutter window (top left) and the lower slot, with fine ribs
    const panel = (x: number, y: number, w: number, h: number, ribs: number) => {
      ctx.fillStyle = grey(55 * tone, clear ? 0.35 : 0.55);
      roundRect(ctx, x, y, w, h, 5);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = grey(170 * tone, 0.55);
      ctx.stroke();
      ctx.lineWidth = 1;
      for (let i = 1; i < ribs; i++) {
        const yy = y + (h * i) / ribs;
        ctx.strokeStyle = grey(140 * tone, 0.22);
        ctx.beginPath();
        ctx.moveTo(x + 5, yy);
        ctx.lineTo(x + w - 5, yy);
        ctx.stroke();
      }
    };
    panel(10, 38, 78, 112, 14);
    panel(10, 365, 60, 165, 18);
    // a groove down the left edge
    ctx.strokeStyle = grey(150 * tone, 0.3);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(6, 160);
    ctx.lineTo(6, 355);
    ctx.stroke();
    // small moulded notches along the top / right edges
    ctx.fillStyle = grey(70 * tone, 0.6);
    for (const [x, y, w, h] of [
      [150, 6, 40, 8],
      [300, 6, 70, 8],
      [W - 12, 120, 7, 60],
      [W - 12, 330, 7, 60],
    ] as Array<[number, number, number, number]>) {
      roundRect(ctx, x, y, w, h, 3);
      ctx.fill();
    }

    if (ps.screws) {
      for (const [sx, sy] of PRIMO_SCREWS) {
        const x = sx - PRIMO_CASE.x;
        const y = sy - PRIMO_CASE.y;
        ctx.beginPath();
        ctx.arc(x, y, 9.5, 0, Math.PI * 2);
        ctx.fillStyle = grey(10, 1);
        ctx.fill();
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = grey(235, 0.95);
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = grey(20, 1);
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

// ---- Disc --------------------------------------------------------------------------------------

/** Picture graded for the disc: B&W + contrast + brightness, done once by pixels (works everywhere). */
function gradePixels(ctx: Ctx, w: number, h: number, ps: PrimoSettings) {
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
    d[i] = clamp(((r * b - 128) * c + 128), 0, 255);
    d[i + 1] = clamp(((g * b - 128) * c + 128), 0, 255);
    d[i + 2] = clamp(((bl * b - 128) * c + 128), 0, 255);
  }
  ctx.putImageData(img, 0, 0);
}

/** The disc (picture, rims, hub) as a square bitmap of diameter 2*r*res, centre in the middle. */
export function getPrimoDisc(src: PrimoDiscSource | null, ps: PrimoSettings, res: number): ScratchCanvas | null {
  const R = PRIMO_DISC.r;
  const D = Math.ceil(2 * R * res);
  const key = `disc|${src?.id ?? 'plain'}|${ps.mono ? 1 : 0}|${ps.contrast}|${ps.brightness}|${ps.picZoom}|${res}`;
  return cached(key, D, D, (ctx) => {
    const c = D / 2;
    const r = R * res;
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    if (src && src.image.width > 0) {
      // cover the disc with the picture (centre crop), zoomed
      const iw = src.image.width;
      const ih = src.image.height;
      const k = (Math.max(D / iw, D / ih) * ps.picZoom) / 100;
      ctx.drawImage(src.image, c - (iw * k) / 2, c - (ih * k) / 2, iw * k, ih * k);
      gradePixels(ctx, D, D, ps);
    } else {
      // plain silver disc
      const g = ctx.createRadialGradient(c, c, r * 0.4, c, c, r);
      g.addColorStop(0, '#d8d8d8');
      g.addColorStop(0.5, '#9a9a9a');
      g.addColorStop(0.75, '#e6e6e6');
      g.addColorStop(1, '#8c8c8c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, D, D);
      for (let i = 0; i < 6; i++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.08 + 0.04 * (i % 2)})`;
        ctx.lineWidth = r * 0.02;
        ctx.beginPath();
        ctx.arc(c, c, r * (0.55 + i * 0.07), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
    // bright outer rim (the disc edge catching light)
    const rim = ctx.createRadialGradient(c, c, r * 0.9, c, c, r);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(0.75, 'rgba(255,255,255,0.35)');
    rim.addColorStop(1, 'rgba(255,255,255,0.85)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fill();
    // clear hub ring (bright) and the dark hub with its rings
    const rIn = (PRIMO_DISC.picIn / R) * r;
    const rRing = (PRIMO_DISC.ringIn / R) * r;
    ctx.beginPath();
    ctx.arc(c, c, rIn, 0, Math.PI * 2);
    const hr = ctx.createRadialGradient(c, c, rRing, c, c, rIn);
    hr.addColorStop(0, 'rgb(205,205,205)');
    hr.addColorStop(0.6, 'rgb(170,170,170)');
    hr.addColorStop(1, 'rgb(110,110,110)');
    ctx.fillStyle = hr;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c, rRing, 0, Math.PI * 2);
    ctx.fillStyle = '#030303';
    ctx.fill();
    const ring = (rr: number, w: number, v: number, a: number) => {
      ctx.lineWidth = w * res;
      ctx.strokeStyle = grey(v, a);
      ctx.beginPath();
      ctx.arc(c, c, rr * res, 0, Math.PI * 2);
      ctx.stroke();
    };
    ring(90, 6, 40, 1);
    ring(97, 2, 90, 0.6);
    ring(46, 6, 30, 1);
    ring(52, 1.5, 70, 0.7);
    ring(20, 8, 22, 1);
    ctx.beginPath();
    ctx.arc(c, c, PRIMO_DISC.hole * res, 0, Math.PI * 2);
    ctx.fillStyle = '#000';
    ctx.fill();
    // pressed-disc detail: data tracks, rainbow sheen (turns with the spin), edge, ring text
    drawDiscSurface(ctx, { c, r, printIn: rIn, hubOut: rRing, hasPicture: Boolean(src && src.image.width > 0), seed: 0x9e1 });
  });
}

/**
 * The clear lid over the disc (drawn after it): reflections, refracted edge, wear (micro
 * scratches, scuffs, fingerprints, dust, seams, sprue / ejector marks, hinge) and the bevel.
 * Case-local design px at `res`, the case's own size (no margin).
 */
export function getPrimoCaseLid(ps: PrimoSettings, res: number): ScratchCanvas | null {
  const W = PRIMO_CASE.w;
  const H = PRIMO_CASE.h;
  const key = `lid|${ps.caseLook}|${res}`;
  return cached(key, Math.round(W * res), Math.round(H * res), (ctx) => {
    ctx.scale(res, res);
    const o = { w: W, h: H, r: PRIMO_CASE.r, seed: 0x5a1, light: false, amount: ps.caseLook === 'clear' ? 0.85 : 1, disc: { x: DISC_LX, y: DISC_LY, r: PRIMO_DISC.r }, hinge: true };
    drawClearLid(ctx, o);
    drawCaseWear(ctx, o);
    drawCaseBevel(ctx, o);
  });
}

// ---- Sticker -----------------------------------------------------------------------------------

/** The sticker tab: a dark tab with a generic black-and-white warning label (own drawing). */
export function getPrimoSticker(ps: PrimoSettings, res: number): ScratchCanvas | null {
  const S = PRIMO_STICKER;
  const pad = 8;
  const W = S.w + pad * 2;
  const H = S.h + pad * 2;
  const key = `sticker|${ps.stickerTop}|${ps.stickerMid}|${ps.stickerBottom}|${ps.caseTone}|${res}`;
  return cached(key, W * res, H * res, (ctx) => {
    ctx.scale(res, res);
    ctx.translate(pad, pad);
    // tab
    ctx.fillStyle = grey(16 * (ps.caseTone / 100), 1);
    roundRect(ctx, 0, 0, S.w, S.h, 5);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(200,200,200,0.35)';
    ctx.stroke();
    // label, slightly turned
    const lx = S.labelX - S.x;
    const ly = S.labelY - S.y;
    ctx.save();
    ctx.translate(lx + S.labelW / 2, ly + S.labelH / 2);
    ctx.rotate((S.rotDeg * Math.PI) / 180);
    const w = S.labelW;
    const h = S.labelH;
    ctx.translate(-w / 2, -h / 2);
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#060606';
    ctx.fillRect(5, 5, w - 10, h - 10);
    const fit = (text: string, maxW: number, px: number, weight = 700) => {
      let size = px;
      ctx.font = `${weight} ${size}px ${ARIAL_NARROW_STACK}`;
      const m = ctx.measureText(text).width;
      if (m > maxW && m > 0) size = (size * maxW) / m;
      ctx.font = `${weight} ${size}px ${ARIAL_NARROW_STACK}`;
      return size;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f4f4f4';
    // top word, letter spaced
    const top = ps.stickerTop.trim();
    if (top) {
      const spaced = Array.from(top).join(' ');
      fit(spaced, w - 26, 26);
      ctx.fillText(spaced, w / 2, 37);
    }
    // middle: big word inside a white box
    const mid = ps.stickerMid.trim();
    ctx.fillStyle = '#f4f4f4';
    ctx.fillRect(10, 45, w - 20, 54);
    ctx.fillStyle = '#060606';
    ctx.fillRect(13, 48, w - 26, 48);
    if (mid) {
      ctx.fillStyle = '#f4f4f4';
      ctx.save();
      const size = fit(mid, w - 34, 54, 700);
      ctx.translate(w / 2, 48 + 24 + size * 0.36);
      ctx.scale(1, 1.05);
      ctx.fillText(mid, 0, 0);
      ctx.restore();
    }
    const bottom = ps.stickerBottom.trim();
    if (bottom) {
      ctx.fillStyle = '#f4f4f4';
      fit(bottom, w - 24, 24);
      ctx.fillText(bottom, w / 2, h - 15);
    }
    ctx.restore();
  });
}
export const PRIMO_STICKER_PAD = 8;
