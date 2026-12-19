/**
 * Background photos prepared once for fast, memory-safe per-frame drawing on low-end phones.
 *
 * Why this exists (the "screen goes black when I add photos" bug): phone photos are 12–50 MP. The
 * old path decoded each one at FULL size (a 12 MP JPEG is ~48 MB of pixels, a 50 MP one ~200 MB)
 * and then ran a GPU canvas filter over the full-size bitmap. On a budget Android phone that blows
 * Chrome's GPU / canvas memory budget: the GPU process drops every canvas context and the preview
 * (often the whole page compositor) turns black. Now:
 *  - the image header is read first (size + EXIF orientation), and the browser decodes straight to
 *    the target size (`createImageBitmap` resize options), so a full-size copy never sits in memory;
 *  - the long edge is capped (default 1920 px, ~2x a 4:3 export at 720p, 1.33x at 1080p);
 *  - the colour grade runs once at that reduced size, never per frame, and never on the full photo;
 *  - the result is kept as an ImageBitmap (no live 2D context per photo), plus a tiny blurred copy
 *    for transitions;
 *  - every step falls back gracefully (HEIC/odd files are rejected with an error the UI can show,
 *    instead of throwing inside the render loop).
 */
export interface PreparedPhoto {
  id: string;
  /** Pre-scaled, graded photo. ImageBitmap where supported, else a canvas. */
  sharp: CanvasImageSource & { width: number; height: number };
  /** Tiny heavily blurred copy (≤160 px): drawn scaled up it is a cheap full-frame blur. */
  soft: HTMLCanvasElement;
  width: number;
  height: number;
}

/** Long-edge cap for prepared photos. */
export const PHOTO_MAX_EDGE = 1920;

let filterSupport: boolean | null = null;

/** True when CanvasRenderingContext2D.filter works (it is a no-op on older Safari). */
export function canvasFilterSupported(): boolean {
  if (filterSupport !== null) return filterSupport;
  try {
    const c = document.createElement('canvas').getContext('2d');
    if (!c || !('filter' in c)) return (filterSupport = false);
    c.filter = 'blur(2px)';
    filterSupport = c.filter === 'blur(2px)';
  } catch {
    filterSupport = false;
  }
  return filterSupport;
}

export interface ImageHeaderInfo {
  width: number;
  height: number;
  /** EXIF orientation 1–8 (1 = as stored). */
  orientation: number;
  format: 'jpeg' | 'png' | 'webp' | 'gif' | 'other';
}

/** Width/height as displayed, after EXIF orientation (5–8 swap the axes). */
export function orientedSize(info: Pick<ImageHeaderInfo, 'width' | 'height' | 'orientation'>): { w: number; h: number } {
  return info.orientation >= 5 && info.orientation <= 8 ? { w: info.height, h: info.width } : { w: info.width, h: info.height };
}

/** Target size that fits `maxEdge` on the long side (never upscales). */
export function fitLongEdge(w: number, h: number, maxEdge: number): { w: number; h: number } {
  const k = Math.min(1, maxEdge / Math.max(1, w, h));
  return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
}

function exifOrientation(view: DataView, tiffStart: number, end: number): number {
  if (tiffStart + 8 > end) return 1;
  const little = view.getUint16(tiffStart) === 0x4949;
  const u16 = (o: number) => view.getUint16(o, little);
  const u32 = (o: number) => view.getUint32(o, little);
  const ifd = tiffStart + u32(tiffStart + 4);
  if (ifd + 2 > end) return 1;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/**
 * Reads image dimensions (and the JPEG EXIF orientation) from the file header without decoding
 * pixels. Pure over bytes, so it is unit-tested in Node. Returns null when the format is unknown.
 */
export function parseImageHeader(buf: ArrayBuffer): ImageHeaderInfo | null {
  const v = new DataView(buf);
  const len = buf.byteLength;
  if (len < 24) return null;
  // PNG
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) {
    return { width: v.getUint32(16), height: v.getUint32(20), orientation: 1, format: 'png' };
  }
  // GIF
  if (v.getUint32(0) === 0x47494638) {
    return { width: v.getUint16(6, true), height: v.getUint16(8, true), orientation: 1, format: 'gif' };
  }
  // WebP
  if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250 && len >= 30) {
    const chunk = v.getUint32(12);
    if (chunk === 0x56503820 /* 'VP8 ' */) {
      return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff, orientation: 1, format: 'webp' };
    }
    if (chunk === 0x5650384c /* 'VP8L' */) {
      const b = v.getUint32(21, true);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, orientation: 1, format: 'webp' };
    }
    if (chunk === 0x56503858 /* 'VP8X' */) {
      const w = 1 + (v.getUint8(24) | (v.getUint8(25) << 8) | (v.getUint8(26) << 16));
      const h = 1 + (v.getUint8(27) | (v.getUint8(28) << 8) | (v.getUint8(29) << 16));
      return { width: w, height: h, orientation: 1, format: 'webp' };
    }
    return null;
  }
  // JPEG
  if (v.getUint16(0) === 0xffd8) {
    let off = 2;
    let orientation = 1;
    while (off + 4 <= len) {
      if (v.getUint8(off) !== 0xff) {
        off++;
        continue;
      }
      const marker = v.getUint8(off + 1);
      if (marker === 0xff) {
        off++;
        continue;
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        off += 2;
        continue;
      }
      const segLen = v.getUint16(off + 2);
      const segEnd = Math.min(len, off + 2 + segLen);
      if (marker === 0xe1 && off + 10 <= len && v.getUint32(off + 4) === 0x45786966 /* 'Exif' */) {
        orientation = exifOrientation(v, off + 10, segEnd);
      }
      // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (off + 9 > len) return null;
        return { height: v.getUint16(off + 5), width: v.getUint16(off + 7), orientation, format: 'jpeg' };
      }
      if (marker === 0xda) break; // start of scan without a frame header: give up
      off += 2 + segLen;
    }
    return null;
  }
  return null;
}

async function readHeader(blob: Blob): Promise<ImageHeaderInfo | null> {
  try {
    // Headers sit at the start; EXIF can be up to 64 KB, a big APP1 thumbnail pushes SOF further.
    for (const size of [256 * 1024, 2 * 1024 * 1024]) {
      const info = parseImageHeader(await blob.slice(0, Math.min(size, blob.size)).arrayBuffer());
      if (info || size >= blob.size) return info;
    }
  } catch {
    // ignore
  }
  return null;
}

interface Decoded {
  src: CanvasImageSource;
  w: number;
  h: number;
  close?: () => void;
}

/** Decodes straight to (at most) maxEdge on the long side, EXIF-rotated. */
async function decodeScaled(blob: Blob, maxEdge: number): Promise<Decoded> {
  const info = await readHeader(blob);
  if (typeof createImageBitmap === 'function') {
    if (info) {
      const o = orientedSize(info);
      const t = fitLongEdge(o.w, o.h, maxEdge);
      try {
        let bmp = await createImageBitmap(blob, {
          imageOrientation: 'from-image',
          resizeWidth: t.w,
          resizeHeight: t.h,
          resizeQuality: 'high',
        } as ImageBitmapOptions);
        // Some engines apply the resize before the EXIF rotation: detect a swapped aspect and redo.
        const wantPortrait = t.h > t.w;
        if (t.w !== t.h && bmp.height > bmp.width !== wantPortrait) {
          bmp.close();
          bmp = await createImageBitmap(blob, {
            imageOrientation: 'from-image',
            resizeWidth: t.h,
            resizeHeight: t.w,
            resizeQuality: 'high',
          } as ImageBitmapOptions);
        }
        return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
      } catch {
        // fall through
      }
    }
    // Unknown header: decode, then immediately scale down and drop the big copy.
    try {
      const full = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      const t = fitLongEdge(full.width, full.height, maxEdge);
      if (t.w === full.width && t.h === full.height) return { src: full, w: full.width, h: full.height, close: () => full.close() };
      const small = await createImageBitmap(full, { resizeWidth: t.w, resizeHeight: t.h, resizeQuality: 'high' } as ImageBitmapOptions);
      full.close();
      return { src: small, w: small.width, h: small.height, close: () => small.close() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('Unsupported image');
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Mean luma (0–255, Rec.601) the night grade aims for; the reference clips sit at ~20–30. */
export const NIGHT_TARGET_LUMA = 52;

/**
 * Brightness gain for the night grade from RGBA pixels: only darkens (bright daylight photos are
 * pulled toward NIGHT_TARGET_LUMA, never below half), dark photos stay as they are.
 */
export function nightGain(rgba: ArrayLike<number>): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 2 < rgba.length; i += 4) {
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    n++;
  }
  const mean = n ? sum / n : 0;
  if (mean <= NIGHT_TARGET_LUMA) return 1;
  return Math.max(0.5, NIGHT_TARGET_LUMA / mean);
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function releaseCanvas(c: HTMLCanvasElement) {
  // Frees the backing store right away (Android Chrome keeps it until GC otherwise).
  c.width = 1;
  c.height = 1;
}

/**
 * `nightGrade` false keeps the photo's own brightness (riri v1 puts it on a CD, graded by its own tint).
 */
export async function preparePhoto(id: string, blob: Blob, maxDim = PHOTO_MAX_EDGE, nightGrade = true): Promise<PreparedPhoto> {
  const d = await decodeScaled(blob, maxDim);
  try {
    const t = fitLongEdge(d.w, d.h, maxDim);
    const w = t.w;
    const h = t.h;
    // Night grade once, at the reduced size (never per frame): bright photos are pulled down toward
    // the reference's dark night look, already-dark photos are left alone, colour eased a little.
    const probe = makeCanvas(32, 32);
    const pctx = probe.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings);
    let gain = 1;
    if (pctx && nightGrade) {
      pctx.drawImage(d.src, 0, 0, 32, 32);
      gain = nightGain(pctx.getImageData(0, 0, 32, 32).data);
    }
    releaseCanvas(probe);
    const work = makeCanvas(w, h);
    const wctx = work.getContext('2d', { alpha: false });
    if (!wctx) throw new Error('No 2D context');
    wctx.imageSmoothingQuality = 'high';
    if (canvasFilterSupported() && nightGrade) wctx.filter = `saturate(0.95) brightness(${gain.toFixed(3)})`;
    wctx.drawImage(d.src, 0, 0, w, h);
    wctx.filter = 'none';
    if (!canvasFilterSupported() && gain < 0.99) {
      wctx.fillStyle = `rgba(0,0,0,${(1 - gain).toFixed(3)})`;
      wctx.fillRect(0, 0, w, h);
    }

    const ks = Math.min(1, 160 / Math.max(w, h));
    const soft = makeCanvas(w * ks, h * ks);
    const tctx = soft.getContext('2d', { alpha: false })!;
    tctx.imageSmoothingQuality = 'high';
    const small = makeCanvas(soft.width, soft.height);
    small.getContext('2d')!.drawImage(work, 0, 0, small.width, small.height);
    tctx.drawImage(small, 0, 0);
    if (canvasFilterSupported()) {
      // Blur at tiny size from a separate canvas, oversized so the edges stay filled.
      tctx.filter = 'blur(3px)';
      tctx.drawImage(small, -6, -6, soft.width + 12, soft.height + 12);
      tctx.filter = 'none';
    } else {
      const tiny = makeCanvas(soft.width / 4, soft.height / 4);
      tiny.getContext('2d')!.drawImage(small, 0, 0, tiny.width, tiny.height);
      tctx.drawImage(tiny, 0, 0, soft.width, soft.height);
      releaseCanvas(tiny);
    }
    releaseCanvas(small);

    // Keep the graded pixels as an ImageBitmap (no live canvas context per photo).
    let sharp: PreparedPhoto['sharp'] = work;
    if (typeof createImageBitmap === 'function') {
      try {
        sharp = await createImageBitmap(work);
        releaseCanvas(work);
      } catch {
        sharp = work;
      }
    }
    return { id, sharp, soft, width: w, height: h };
  } finally {
    d.close?.();
  }
}

/** Frees a prepared photo's pixel memory (call when it is removed). */
export function disposePhoto(p: PreparedPhoto) {
  try {
    if (typeof ImageBitmap !== 'undefined' && p.sharp instanceof ImageBitmap) p.sharp.close();
    else if (p.sharp instanceof HTMLCanvasElement) releaseCanvas(p.sharp);
    releaseCanvas(p.soft);
  } catch {
    // ignore
  }
}
