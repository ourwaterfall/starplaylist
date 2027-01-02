/**
 * sir.erok v2 renderer: a clear jewel case seen in 3D (yaw 15 deg, drawn as perspective line art) with
 * the project's CD image spinning clockwise inside (170 deg/s), the "@sir.erok" slab-serif handle above
 * it, a dashed waveform with audio bars under it, and white text on the left that types on word by word
 * as it is sung (one animation; re-split into 1-3 short balanced rows per word, rows left-aligned) on a
 * text plane turned in 3D (left side toward you) that rotate-swings and sways as in the user's clip. The
 * CD movement measured on the user's motion clip (a 1.25 s translation loop; optional slack, shakes,
 * lean, zoom pulse, beat kick, sway) moves the CD, case, handle and waveform; riri v1's measured camera
 * moves the whole frame; ring -> iris -> light-line intro, black until the first lyric, and the outro
 * backwards. Optional background flip (off by default).
 *
 * Everything is a pure function of the lyric clock, so preview and export draw the same frame. Text is
 * drawn from cached per-letter sprites (textSpriteCache.ts); the disc print, the case line art (static
 * pose) and the intro barcode are cached bitmaps. Rules and measurements live in sirErokV2Style.ts.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { clamp01, hash3, measureAdvance, textSprite } from './textSpriteCache';
import { sampleWaveformEnergy } from './playbackClock';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { creatorHandle } from './watermarkCreator';
import type { PreparedPhoto } from './photoBackdrop';
import {
  EROK2_BARS,
  EROK2_CASE,
  erok2Geo,

  erok2Project,
  erok2Tilt,
  erok2Curly,
  type Erok2Geo,
  EROK2_HANDLE_DEFAULT,
  EROK2_HANDLE_FAMILY,
  erok2BarHeights,
  erok2BlockCenter,
  erok2Move,
  EROK2_MOVE_REST,
  erok2FontFamily,
  erok2IsLight,
  erok2Landed,
  erok2Kick,
  erok2KickStartScale,
  erok2Stretch,
  erok2StretchSpan,
  erok2Layout,
  erok2Pages,
  erok2PageAt,
  erok2FrameCamFor,
  erok2MoveGlowAmount,
  EROK2_FRAMECAM_REST,
  erok2TextMove,
  erok2GapSymbolPlace,
  erok2Overlay,
  erok2SegAt,
  erok2Spin,
  erok2View,
  erok2WordIndexAt,
  planErok2,
  sirErokV2Settings,
  type Erok2Layout,
  type Erok2View,
  type Erok2Seg,
  type Erok2CdStyle,
  type SirErokV2Settings,
} from './sirErokV2Style';
import { beatInvertSettings, drawGapSymbol, instrGapAt, instrGapPlan, lyricFlipAt, lyricFlipTimes } from './beatInvert';
import { cdMonoInk, drawErok2CdArt, preloadErok2CaseArt, setErok2PrintPicture } from './sirErokV2CdArt';

export interface SirErokV2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  /** Normalised audio peaks (0..1) for the bars under the case. */
  waveformPeaks?: number[];
  /** Beat times in seconds (for the beat background flip and the bar pulse). */
  beats?: number[] | null;
  fps?: number;
  /** The disc picture (cdImage.ts: the style's CD image, else the first background photo). */
  backdropPhotos?: PreparedPhoto[] | null;
}
type Ctx = CanvasRenderingContext2D | ScratchCtx;
const TAU = Math.PI * 2;
const smooth = (a: number, b: number, x: number) => {
  const u = clamp01((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};

// ---- bitmap art (disc + case) ------------------------------------------------------------------------------

const DISC_URL = new URL('../assets/erok2/disc.webp', import.meta.url).href;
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
/**
 * Starts loading the disc bitmap and the painted case artwork of `cdStyle` (all case artworks when no
 * style is given); resolves once they are usable or failed.
 */
export function preloadSirErokV2Art(cdStyle?: Erok2CdStyle): Promise<void> {
  return Promise.all([loadArtImage(DISC_URL).promise, preloadErok2CaseArt(cdStyle)]).then(() => undefined);
}
function artImage(url: string): HTMLImageElement | null {
  const st = artImages.get(url) ?? loadArtImage(url);
  if (st.ready && st.img) {
    // the picker previews use the built-in print as their disc picture
    if (url === DISC_URL) setErok2PrintPicture(st.img as unknown as Drawable);
    return st.img;
  }
  return null;
}
/** Barcode strip for the intro band (vertical lines on transparent, cached; light = white lines). */
const barcodeCache = new Map<string, ScratchCanvas | null>();
function barcodeStrip(seed: number, light = false): ScratchCanvas | null {
  const key = `bc|${seed}|${light ? 1 : 0}`;
  if (barcodeCache.has(key)) return barcodeCache.get(key) ?? null;
  const w = 900;
  const h = 64;
  const cv = newCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (cv && c) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = light ? '#fff' : '#000';
    let x = 2;
    let i = 0;
    while (x < w - 4) {
      // dense fine lines (about 1 line every 3-4 px at band scale), like the reference barcode
      const bw = light ? 1.2 + hash3(seed, i, 1) * 1.6 : 1.2 + hash3(seed, i, 1) * 3.2;
      const gap = light ? 1.4 + hash3(seed, i, 2) * 2.2 : 1.6 + hash3(seed, i, 2) * 3.4;
      const bh = h * (0.62 + 0.38 * hash3(seed, i, 3));
      c.globalAlpha = 0.5 + 0.45 * hash3(seed, i, 4);
      c.fillRect(x, (h - bh) / 2, bw, bh);
      x += bw + gap;
      i++;
    }
    c.globalAlpha = 1;
  }
  barcodeCache.set(key, cv);
  return cv;
}

// ---- settings / plan / layout caches -----------------------------------------------------------------------

let settingsCache: { src: unknown; s: SirErokV2Settings } | null = null;
function settingsFor(style: LyricStyleConfig): SirErokV2Settings {
  if (settingsCache && settingsCache.src === style.sirErokV2 && style.sirErokV2) return settingsCache.s;
  const s = sirErokV2Settings(style);
  settingsCache = { src: style.sirErokV2, s };
  return s;
}
let planCache: { lyrics: LyricLine[]; duration: number; plan: Erok2Seg[] } | null = null;
function planFor(lyrics: LyricLine[], durationSec: number): Erok2Seg[] {
  if (planCache && planCache.lyrics === lyrics && planCache.duration === durationSec) return planCache.plan;
  const plan = planErok2(lyrics, durationSec, 0.4, 'off');
  planCache = { lyrics, duration: durationSec, plan };
  return plan;
}

// ---- disc print + case line art (cached bitmaps) -----------------------------------------------------------

type Drawable = CanvasImageSource & { width: number; height: number };
let discCache: { key: string; cv: ScratchCanvas | null } | null = null;
/**
 * The disc as printed (unrotated, square, transparent outside the disc): the picture fills the disc (a
 * square picture inscribed: its corners are cut off, like the reference cover), the clear centre hub is
 * dark with fine rings, a bright rim. Cached per picture / size / mono.
 */
function discBitmap(src: { id: string; img: Drawable } | null, px: number, mono: boolean, print: boolean): ScratchCanvas | null {
  const size = Math.max(64, Math.min(900, Math.round(px)));
  const key = `${src ? src.id : 'none'}|${size}|${mono ? 1 : 0}|${print ? 1 : 0}`;
  if (discCache && discCache.key === key) return discCache.cv;
  const cv = newCanvas(size, size);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) {
    discCache = { key, cv: null };
    return null;
  }
  const r = size / 2;
  c.clearRect(0, 0, size, size);
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TAU);
  c.clip();
  c.fillStyle = '#151515';
  c.fillRect(0, 0, size, size);
  if (src) {
    const iw = src.img.width || 1;
    const ih = src.img.height || 1;
    if (print) c.drawImage(src.img, 0, 0, size, size);
    else {
      // cover-fit the picture into the disc's square
      const sc = Math.max(size / iw, size / ih);
      const dw = iw * sc;
      const dh = ih * sc;
      c.drawImage(src.img, (size - dw) / 2, (size - dh) / 2, dw, dh);
    }
  }
  c.restore();
  if (mono) {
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
  if (!print) {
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
  }
  discCache = { key, cv };
  return cv;
}

let caseCache: { key: string; cv: ScratchCanvas | null; ox: number; oy: number; px: number } | null = null;
/**
 * The jewel case as white perspective line art in its own bitmap (frame px; `px` = disc radius in frame
 * px). Origin (ox, oy) = the disc centre inside the bitmap. Redrawn only when the size, pose or colour
 * changes (the reference pose is still, so once).
 */
function caseBitmap(px: number, yaw: number, pitch: number, color: string): { cv: ScratchCanvas; ox: number; oy: number; px: number } | null {
  const R = Math.max(8, Math.round(px * 2) / 2);
  const key = `${R}|${yaw.toFixed(2)}|${pitch.toFixed(2)}|${color}`;
  if (caseCache && caseCache.key === key) return caseCache.cv ? { cv: caseCache.cv, ox: caseCache.ox, oy: caseCache.oy, px: caseCache.px } : null;
  const W = Math.ceil(R * 3.2);
  const H = Math.ceil(R * 3.0);
  const ox = W * 0.54;
  const oy = H / 2;
  const cv = newCanvas(W, H);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) {
    caseCache = { key, cv: null, ox, oy, px: R };
    return null;
  }
  c.clearRect(0, 0, W, H);
  const P = (x: number, y: number) => {
    const q = erok2Project(x, y, yaw, pitch);
    return [ox + q.x * R, oy + q.y * R] as const;
  };
  const poly = (pts: ReadonlyArray<readonly [number, number]>, close = false) => {
    c.beginPath();
    pts.forEach(([x, y], i) => {
      const [X, Y] = P(x, y);
      if (i === 0) c.moveTo(X, Y);
      else c.lineTo(X, Y);
    });
    if (close) c.closePath();
  };
  const seg = (x0: number, y0: number, x1: number, y1: number, n = 6) => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
    return pts;
  };
  const rrect = (x0: number, y0: number, x1: number, y1: number, rad: number) => {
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
  const C = EROK2_CASE;
  const items: { pts: ReadonlyArray<readonly [number, number]>; close: boolean; w: number; a: number }[] = [];
  // front face outline and the lid line just inside it
  items.push({ pts: rrect(C.left, C.top, C.spineX0, C.bottom, 0.05), close: true, w: 0.011, a: 0.62 });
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
  items.push({ pts: rrect(C.spineX0, -C.spineH, C.right, C.spineH, 0.04), close: true, w: 0.016, a: 0.95 });
  items.push({ pts: seg((C.spineX0 + C.right) / 2 + 0.01, -C.spineH + 0.05, (C.spineX0 + C.right) / 2 + 0.01, C.spineH - 0.05, 10), close: false, w: 0.01, a: 0.6 });
  items.push({ pts: seg(C.spineX1, -C.spineH + 0.08, C.spineX1, C.spineH - 0.08, 10), close: false, w: 0.007, a: 0.4 });
  // the tray ring around the disc
  const ring: [number, number][] = [];
  for (let i = 0; i <= 72; i++) ring.push([Math.cos((i / 72) * TAU) * 1.035, Math.sin((i / 72) * TAU) * 1.035]);
  items.push({ pts: ring, close: true, w: 0.009, a: 0.42 });
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = color;
  // soft glow pass, then the crisp lines
  for (const glow of [true, false]) {
    for (const it of items) {
      c.globalAlpha = glow ? it.a * 0.12 : it.a;
      c.lineWidth = Math.max(0.6, it.w * R * (glow ? 3.4 : 1));
      poly(it.pts, it.close);
      c.stroke();
    }
  }
  c.globalAlpha = 1;
  caseCache = { key, cv, ox, oy, px: R };
  return { cv, ox, oy, px: R };
}
const layoutCache = new Map<string, Erok2Layout>();
/** The lyric face: family, weight and letter width. */
interface Face {
  fam: string;
  wt: number;
  sq: number;
}
function cachedLayout(words: string[], s: SirErokV2Settings, stage: Erok2View['stage'], face: Face, visible: number): Erok2Layout {
  const key = `${stage.sw}x${stage.sh}|${face.fam}|${face.wt}|${face.sq}|${s.tracking}|${s.pitch}|${s.maxRows}|${s.rowLen}|${s.persp}|${s.boxWidth}|${s.boxHeight}|${s.maxEm1}|${s.maxEm}|${s.align}|${visible}|${words.join(' ')}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const measure = (text: string, px: number) => measureAdvance(text, face.fam, face.wt, px, s.tracking / 100) * face.sq;
  const lay = erok2Layout(words, s, stage, measure, 1, visible);
  if (layoutCache.size > 240) layoutCache.clear();
  layoutCache.set(key, lay);
  return lay;
}
const pagesCache = new Map<string, number[][]>();
/** The line's short phrase pages (erok2Pages), measured in the lyric face. */
function cachedPages(words: string[], starts: number[], s: SirErokV2Settings, face: Face): number[][] {
  const key = `${face.fam}|${face.wt}|${face.sq}|${s.tracking}|${s.maxRows}|${s.maxWords}|${s.rowLen}|${starts.join(',')}|${words.join(' ')}`;
  const hit = pagesCache.get(key);
  if (hit) return hit;
  const measure = (text: string, px: number) => measureAdvance(text, face.fam, face.wt, px, s.tracking / 100) * face.sq;
  const pages = erok2Pages(words, s, measure, starts);
  if (pagesCache.size > 240) pagesCache.clear();
  pagesCache.set(key, pages);
  return pages;
}

// ---- beats / bars ------------------------------------------------------------------------------------------

function beatInfo(beats: number[] | null | undefined, t: number): { index: number; pulse: number } {
  if (Array.isArray(beats) && beats.length) {
    let idx = -1;
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] <= t + 1e-6) idx = i;
      else break;
    }
    const dt = idx >= 0 ? t - beats[idx] : 99;
    return { index: Math.max(0, idx), pulse: Math.exp(-dt * 5.5) };
  }
  // no beat data: a steady 120 bpm pulse so the beat mode still moves
  const ph = (t * 2) % 1;
  return { index: Math.floor(t * 2), pulse: Math.exp(-ph * 3.2) };
}

// ---- drawing helpers ---------------------------------------------------------------------------------------

function roundRectPath(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function drawWaveform(c: Ctx, s: SirErokV2Settings, geo: Erok2Geo, ink: string, t: number, energy: number, beat: number, energyAt?: (tt: number) => number) {
  const x0 = geo.waveX0;
  const x1 = geo.waveX1;
  const scl = geo.R / 244.5;
  const span = x1 - x0;
  const amp = s.waveAmp / 100;
  if (amp <= 0.002) return;
  const cx = (x0 + x1) / 2;
  // the reference strip is a thin, slightly tilted audio waveform: it bobs up and down, and five
  // clusters along it swell with the music (the middle one throws the tallest spikes)
  const slope = Math.tan((geo.waveSlope * Math.PI) / 180) + 0.004 * Math.sin(t * 2.1 + 0.7);
  // measured bob on the reference: +-15 px about the baseline
  const bob = (9 * Math.sin(t * 7.57 + 1.3) + 5 * Math.sin(t * 16.9 + 0.4) + 2 * Math.sin(t * 27.3 + 2.1)) * scl;
  const yAt = (x: number) => geo.waveY + bob + (x - cx) * slope;
  const envAt = (x: number) => {
    let e = 0;
    for (let i = 0; i < EROK2_BARS.length; i++) {
      const d = (x - (x0 + EROK2_BARS[i] * span)) / (15 + i * 1.5);
      e = Math.max(e, Math.exp(-d * d));
    }
    return e;
  };
  const e0 = Math.min(1, Math.max(0, energy));
  const heights = EROK2_BARS.map((_, i) => {
    const w1 = 0.5 + 0.5 * Math.sin(t * (2.1 + i * 0.37) + i * 1.9);
    const w2 = 0.5 + 0.5 * Math.sin(t * (5.3 + i * 0.61) + i * 3.1 + 1.1);
    const w3 = 0.5 + 0.5 * Math.sin(t * (11.7 + i * 0.53) + i * 0.7 + 2.3);
    let p = Math.pow(w1 * 0.5 + w2 * 0.32 + w3 * 0.18, 2);
    if (i === 2) p = Math.max(p, Math.pow(0.5 + 0.5 * Math.sin(t * 2.9 + 0.6), 5) * 1.15);
    // with audio the clusters follow it hard (reference: the middle cluster spikes to ~130 px on hits,
    // the others ~40-70 px); without audio a soft synthetic pulse
    const wgt = [0.55, 0.45, 1, 0.7, 0.35][i] ?? 0.5;
    const ei = energyAt ? energyAt(t - i * 0.035) : e0;
    const lift = Math.pow(Math.min(1, Math.max(0, (ei - 0.12) / 0.6)), 1.2);
    p = ei > 0 ? p * 0.15 + lift * wgt * (0.75 + 0.25 * w2) * 3.0 + beat * 0.05 : p + beat * 0.08;
    // 2026-12-27: taller spikes (the reference's loud hits reach ~0.55 R above the baseline)
    return (10 + 104 * p) * amp * scl;
  });
  c.save();
  c.fillStyle = ink;
  // dashed baseline: short bars that grow a little inside the clusters
  c.globalAlpha = 0.95;
  const dashW = 6.2;
  const dashGap = 5.2;
  for (let x = x0; x < x1 - dashW; x += dashW + dashGap) {
    const e = envAt(x + dashW / 2);
    const h = (4.2 + 5.5 * e + 3.5 * e * e) * Math.min(1.4, amp);
    const y = yAt(x + dashW / 2);
    c.fillRect(x, y - h / 2, dashW, h);
  }
  // clusters: bundles of thin vertical bars around each cluster centre, soft glow then crisp
  const nb = 7;
  const bw = 3.6;
  for (const glow of [true, false]) {
    c.save();
    if (glow) {
      c.shadowColor = ink;
      c.shadowBlur = 14;
      c.globalAlpha = 0.5;
    } else c.globalAlpha = 1;
    for (let i = 0; i < EROK2_BARS.length; i++) {
      const A = heights[i];
      const bx = x0 + EROK2_BARS[i] * span;
      for (let k = 0; k < nb; k++) {
        const u = (k - (nb - 1) / 2) / ((nb - 1) / 2);
        const hh = A * Math.exp(-u * u * 1.6) * (0.62 + 0.38 * hash3(s.seed + 3, i * 17 + k, 5));
        if (hh < 3) continue;
        const x = bx + u * 13 - bw / 2;
        const y = yAt(x + bw / 2);
        c.fillRect(x, y - hh / 2, bw, hh);
      }
    }
    c.restore();
  }
  c.restore();
}

/**
 * Draws a layout at the block centre: every letter from its cached sprite at its 3D-turned place and size
 * (plus the turn's horizontal squeeze), at opacity `a` (the layout holds only the words on screen).
 */
function drawLayout(c: Ctx, lay: Erok2Layout, face: Face, color: string, a = 1, wordStretch: { word: number; sy: number } | null = null) {
  if (a <= 0.004) return;
  // per-word stretch: only the word that just landed grows taller (widths unchanged), about its own middle
  let wy = 0;
  if (wordStretch && wordStretch.sy !== 1) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const row of lay.rows) for (const L of row.letters) if (L.word === wordStretch.word) { lo = Math.min(lo, L.y - L.em * 0.34); hi = Math.max(hi, L.y + L.em * 0.34); }
    wy = Number.isFinite(lo) ? (lo + hi) / 2 : 0;
  }
  for (const row of lay.rows) {
    for (const L of row.letters) {
      const sp = textSprite({ text: L.ch, family: face.fam, weight: face.wt, px: L.em, color, tight: true });
      if (!sp) continue;
      const kk = L.em / sp.px;
      const ws = wordStretch && wordStretch.sy !== 1 && L.word === wordStretch.word ? wordStretch.sy : 1;
      c.save();
      c.globalAlpha = a;
      c.translate(L.x, ws === 1 ? L.y : wy + (L.y - wy) * ws);
      const sx = face.sq * L.sx;
      if (sx !== 1 || ws !== 1) c.scale(sx, ws);
      c.drawImage(sp.canvas as unknown as CanvasImageSource, (-sp.adv * kk) / 2 - sp.ox * kk, (sp.cap * kk) / 2 - sp.oy * kk, sp.w * kk, sp.h * kk);
      c.restore();
    }
  }
  c.globalAlpha = 1;
}

// ---- intro / outro overlay (frame space) -------------------------------------------------------------------

function drawOverlay(c: Ctx, W: number, H: number, t: number, durationSec: number, s: SirErokV2Settings) {
  if (s.introSec <= 0.01) return;
  const T = Math.max(0.1, durationSec);
  let tt = t;
  if (t > T - s.introSec) tt = s.introSec - (t - (T - s.introSec));
  if (tt < 0) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    return;
  }
  const ov = erok2Overlay(t, durationSec, s.introSec);
  if (!ov) return;
  const cx = W / 2;
  const cy = H / 2;
  c.save();
  if (ov.black > 0.001) {
    c.fillStyle = `rgba(0,0,0,${clamp01(ov.black)})`;
    c.fillRect(0, 0, W, H);
  }
  if (ov.kind === 'ring') {
    if (ov.r <= 0.0008) {
      c.restore();
      return;
    }
    const r = ov.r * H;
    const rin = r * (1 - clamp01(ov.ring));
    const gA = clamp01(ov.glow);
    // glow: gaussian falloff outside the ring (measured sigma ~0.85 r)
    if (gA > 0.001) {
      const tau = 0.85 * r;
      const d0 = rin;
      const d1 = r + tau * 4;
      const f0 = (r - d0) / Math.max(1e-3, d1 - d0);
      const g = c.createRadialGradient(cx, cy, d0, cx, cy, d1);
      const A = 0.66 * gA;
      g.addColorStop(0, `rgba(255,255,255,${A})`);
      g.addColorStop(Math.min(0.99, f0), `rgba(255,255,255,${A})`);
      g.addColorStop(Math.min(0.999, f0 + (1 - f0) * 0.25), `rgba(255,255,255,${A * 0.37})`);
      g.addColorStop(Math.min(0.9995, f0 + (1 - f0) * 0.5), `rgba(255,255,255,${A * 0.135})`);
      g.addColorStop(Math.min(0.9999, f0 + (1 - f0) * 0.75), `rgba(255,255,255,${A * 0.05})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
    // black hole (soft outer edge)
    const soft = Math.max(0.8, r * 0.06);
    const hg = c.createRadialGradient(cx, cy, Math.max(0, rin - soft), cx, cy, rin + soft);
    hg.addColorStop(0, 'rgba(0,0,0,1)');
    hg.addColorStop(0.5, 'rgba(0,0,0,1)');
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = hg;
    c.beginPath();
    c.arc(cx, cy, rin + soft + 1, 0, TAU);
    c.fill();
    // white ring with soft edges
    const rg = c.createRadialGradient(cx, cy, Math.max(0, rin - soft), cx, cy, r + soft);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.5, 'rgba(255,255,255,1)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = rg;
    c.beginPath();
    c.arc(cx, cy, r + soft + 1, 0, TAU);
    c.fill();
  } else if (ov.kind === 'iris') {
    const rh = ov.r * H;
    // white glow around the hole: soft inner edge, then a falloff that scales with the hole radius
    // (measured on the clip: ~1.0 at r = 1.1 rh, 0.5 at 2 rh, 0.16 at 3.4 rh)
    const wA = clamp01(ov.white);
    if (wA > 0.002 && rh > 1) {
      const d0 = rh * 0.92;
      const d1 = rh * 4.2;
      const fr = (m: number) => Math.min(0.9999, Math.max(0.0001, (rh * m - d0) / Math.max(1, d1 - d0)));
      const g = c.createRadialGradient(cx, cy, d0, cx, cy, d1);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(fr(1), `rgba(255,255,255,${0.7 * wA})`);
      g.addColorStop(fr(1.05), `rgba(255,255,255,${1 * wA})`);
      g.addColorStop(fr(1.15), `rgba(255,255,255,${0.97 * wA})`);
      g.addColorStop(fr(1.4), `rgba(255,255,255,${0.86 * wA})`);
      g.addColorStop(fr(2), `rgba(255,255,255,${0.5 * wA})`);
      g.addColorStop(fr(2.6), `rgba(255,255,255,${0.3 * wA})`);
      g.addColorStop(fr(3.4), `rgba(255,255,255,${0.16 * wA})`);
      g.addColorStop(1, `rgba(255,255,255,${0.03 * wA})`);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
    // barcode band across the middle (collapses into a thin line at the end)
    if (ov.bandA > 0.002 && ov.bandTh > 0.0008) {
      const by = ov.bandC * H;
      const bh = Math.max(1.5, ov.bandTh * H);
      const a = clamp01(ov.bandA);
      const bw = W * 0.56;
      // inside the hole: barcode strip (dark with bright lines when dim, bright with grey lines when lit)
      if (ov.bandIn > 0.002) {
        const bi = clamp01(ov.bandIn);
        c.save();
        c.beginPath();
        c.arc(cx, cy, Math.max(1, rh), 0, TAU);
        c.clip();
        c.fillStyle = `rgba(255,255,255,${bi})`;
        c.fillRect(0, by - bh / 2, W, bh);
        const bc = barcodeStrip(s.seed, bi < 0.5);
        if (bc) {
          c.globalAlpha = (bi < 0.5 ? 0.5 : 0.32) * a;
          c.drawImage(bc as unknown as CanvasImageSource, 0, by - bh / 2, bw, bh);
          c.globalAlpha = 1;
        }
        c.restore();
      }
      // outside the hole: plain white band with a soft glow
      c.save();
      c.beginPath();
      c.rect(0, 0, W, H);
      c.arc(cx, cy, Math.max(1, rh), 0, TAU, true);
      c.clip('evenodd');
      const gg = c.createLinearGradient(0, by - bh * 1.5, 0, by + bh * 1.5);
      gg.addColorStop(0, 'rgba(255,255,255,0)');
      gg.addColorStop(0.3, `rgba(255,255,255,${0.4 * a})`);
      gg.addColorStop(0.5, `rgba(255,255,255,${0.95 * a})`);
      gg.addColorStop(0.7, `rgba(255,255,255,${0.4 * a})`);
      gg.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = gg;
      c.fillRect(0, by - bh * 1.5, W, bh * 3);
      c.fillStyle = `rgba(255,255,255,${0.97 * a})`;
      c.fillRect(0, by - bh / 2, W, bh);
      c.restore();
    }
  } else if (ov.kind === 'sweep') {
    const a = clamp01(ov.lineA);
    if (a > 0.01) {
      const y = ov.lineY * H;
      const core = Math.max(1.5, H * 0.0075);
      const hh = Math.max(core * 3, H * 0.055);
      c.globalCompositeOperation = 'lighter';
      const g = c.createLinearGradient(0, y - hh, 0, y + hh);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.36, `rgba(255,255,255,${0.16 * a})`);
      g.addColorStop(0.46, `rgba(255,255,255,${0.5 * a})`);
      g.addColorStop(0.5, `rgba(255,255,255,${0.85 * a})`);
      g.addColorStop(0.54, `rgba(255,255,255,${0.5 * a})`);
      g.addColorStop(0.64, `rgba(255,255,255,${0.16 * a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, y - hh, W, hh * 2);
      c.fillStyle = `rgba(255,255,255,${a})`;
      c.fillRect(0, y - core / 2, W, core);
      c.globalCompositeOperation = 'source-over';
    }
  }
  c.restore();
}

// ---- the frame ---------------------------------------------------------------------------------------------

/** The disc picture: the project's CD image / first photo, else the built-in print. */
function discSource(s: SirErokV2Settings, photos: PreparedPhoto[] | null | undefined): { src: { id: string; img: Drawable } | null; print: boolean } {
  const p = s.discSource === 'cover' && Array.isArray(photos) ? photos[0] : null;
  if (p && p.sharp && (p.width || 0) > 1) return { src: { id: p.id, img: p.sharp as Drawable }, print: false };
  const art = artImage(DISC_URL);
  return { src: art ? { id: 'erok2-print', img: art as unknown as Drawable } : null, print: true };
}

/** riri v1's camera glow calibration (ririRenderer RIRI_GLOW_LIFT / RIRI_GLOW_BLOOM): sharp lift and soft bloom per unit amount. */
const GLOW_LIFT = 0.37;
const GLOW_BLOOM = 0.23;
/**
 * riri v1's camera glow on the whole sir.erok v2 frame (amount 0..2, 1 = riri's reference): the frame is
 * added back over itself ('lighter') for the lift, then small downsampled copies (a cheap blur, no
 * per-frame filters) for the bloom.
 *
 * On a light (inverted) page an additive glow only washes the frame out: white clips and the ink, the
 * disc and the case fade to grey / pink mist. There the glow is built from the ink instead: the frame's
 * negative (the dark content: text, disc, line art, bars) is blurred into the same small levels and
 * subtracted from white into a halo page, which is then multiplied over the frame. White stays white,
 * the ink stays black and crisp, and only around the content a soft halo darkens and swells on the
 * camera move: the light-page twin of the bloom. The lift is skipped there.
 */
function frameGlow(c: Ctx, W: number, H: number, amount: number, light: boolean) {
  if (amount <= 0.003) return;
  const src = (c as unknown as { canvas?: ScratchCanvas }).canvas;
  if (!src || !(src.width > 0)) return;
  const full = scratchCanvas('erok2-glow-0', W, H);
  if (!full) return;
  full.ctx.setTransform(1, 0, 0, 1, 0, 0);
  full.ctx.globalCompositeOperation = 'copy';
  full.ctx.drawImage(src as unknown as CanvasImageSource, 0, 0, W, H, 0, 0, W, H);
  if (light) {
    // the negative: white minus the frame = the ink (dark text, disc, case lines, bars) on black
    full.ctx.globalCompositeOperation = 'difference';
    full.ctx.fillStyle = '#ffffff';
    full.ctx.fillRect(0, 0, W, H);
  }
  full.ctx.globalCompositeOperation = 'source-over';
  // halve five times (bilinear halving blurs evenly): 1/2 .. 1/32
  const levels: { canvas: ScratchCanvas; w: number; h: number }[] = [];
  let prev: ScratchCanvas = full.canvas;
  let pw = W;
  let ph = H;
  for (let i = 1; i <= 5; i++) {
    const w = Math.max(2, Math.round(pw / 2));
    const h = Math.max(2, Math.round(ph / 2));
    const lv = scratchCanvas(`erok2-glow-${i}`, w, h);
    if (!lv) return;
    lv.ctx.setTransform(1, 0, 0, 1, 0, 0);
    lv.ctx.globalCompositeOperation = 'copy';
    lv.ctx.imageSmoothingEnabled = true;
    lv.ctx.drawImage(prev as unknown as CanvasImageSource, 0, 0, pw, ph, 0, 0, w, h);
    lv.ctx.globalCompositeOperation = 'source-over';
    levels.push({ canvas: lv.canvas, w, h });
    prev = lv.canvas;
    pw = w;
    ph = h;
  }
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.imageSmoothingEnabled = true;
  if (light) {
    // halo page: white minus the blurred ink (tight -> wide; the wide levels are kept gentle so the
    // far field stays white and only the content gets a halo)
    const halo = scratchCanvas('erok2-glow-halo', W, H);
    if (!halo) {
      c.restore();
      return;
    }
    halo.ctx.setTransform(1, 0, 0, 1, 0, 0);
    halo.ctx.globalCompositeOperation = 'source-over';
    halo.ctx.globalAlpha = 1;
    halo.ctx.fillStyle = '#ffffff';
    halo.ctx.fillRect(0, 0, W, H);
    halo.ctx.imageSmoothingEnabled = true;
    halo.ctx.globalCompositeOperation = 'difference';
    const lw = [0, 1, 0.7, 0.35, 0.12];
    levels.forEach((lv, i) => {
      if (!lw[i]) return;
      halo.ctx.globalAlpha = Math.min(1, amount * GLOW_BLOOM * lw[i]);
      halo.ctx.drawImage(lv.canvas as unknown as CanvasImageSource, 0, 0, lv.w, lv.h, 0, 0, W, H);
    });
    halo.ctx.globalAlpha = 1;
    halo.ctx.globalCompositeOperation = 'source-over';
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = 1;
    c.drawImage(halo.canvas as unknown as CanvasImageSource, 0, 0, W, H, 0, 0, W, H);
    c.restore();
    return;
  }
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = Math.min(1, amount * GLOW_LIFT);
  c.drawImage(full.canvas as unknown as CanvasImageSource, 0, 0, W, H, 0, 0, W, H);
  // tight -> wide halo (riri's bloom share on each, the widest a little stronger so it reads on white text)
  const weights = [0, 1, 0.9, 0.9, 1.1];
  levels.forEach((lv, i) => {
    if (!weights[i]) return;
    c.globalAlpha = Math.min(1, amount * GLOW_BLOOM * weights[i]);
    c.drawImage(lv.canvas as unknown as CanvasImageSource, 0, 0, lv.w, lv.h, 0, 0, W, H);
  });
  c.restore();
}

/** The word kick's blur: this many copies along a seeded direction, spread over this share of the stage height at 100 %. */
const SMEAR_COPIES = 9;
const SMEAR_LEN = 0.025;

/**
 * A true motion blur of `draw` (in the current transform) along (dx, dy) local units: the text is drawn
 * once offscreen, the shifted copies are summed at 1/N each ('lighter' on transparent = their average),
 * and the result goes on with plain source-over. Never brighter, bolder or more opaque than the text
 * itself (v6 stacked 12 source-over copies at 1/8 plus a 25-100 % sharp copy: a white, fat smear).
 * False when no offscreen canvas (the caller draws the plain text). `m` is the text's frame transform.
 */
type Mat = { a: number; b: number; c: number; d: number; e: number; f: number };
function currentMatrix(c: Ctx): Mat | null {
  const getT = (c as unknown as { getTransform?: () => Mat }).getTransform;
  return typeof getT === 'function' ? getT.call(c) : null;
}
function drawSmeared(c: Ctx, W: number, H: number, m: Mat, draw: (cc: Ctx) => void, dx: number, dy: number): boolean {
  const one = scratchCanvas('erok2-kick-0', W, H);
  const sum = scratchCanvas('erok2-kick-1', W, H);
  if (!one || !sum) return false;
  const oc = one.ctx as unknown as Ctx;
  oc.setTransform(1, 0, 0, 1, 0, 0);
  oc.globalAlpha = 1;
  oc.globalCompositeOperation = 'source-over';
  oc.clearRect(0, 0, W, H);
  oc.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  draw(oc);
  oc.setTransform(1, 0, 0, 1, 0, 0);
  // the blur vector in frame pixels
  const px = m.a * dx + m.c * dy;
  const py = m.b * dx + m.d * dy;
  const sc = sum.ctx as unknown as Ctx;
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.globalAlpha = 1;
  sc.globalCompositeOperation = 'source-over';
  sc.clearRect(0, 0, W, H);
  sc.globalCompositeOperation = 'lighter';
  sc.globalAlpha = 1 / SMEAR_COPIES;
  for (let j = 0; j < SMEAR_COPIES; j++) {
    const u = j / (SMEAR_COPIES - 1) - 0.5;
    sc.drawImage(one.canvas as unknown as CanvasImageSource, px * u, py * u);
  }
  sc.globalAlpha = 1;
  sc.globalCompositeOperation = 'source-over';
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.drawImage(sum.canvas as unknown as CanvasImageSource, 0, 0);
  c.restore();
  return true;
}

export function renderSirErokV2Frame(o: SirErokV2FrameInput) {
  const c = o.ctx as Ctx;
  const W = Math.max(1, o.width);
  const H = Math.max(1, o.height);
  const t = Math.max(0, o.timeSec);
  const style = o.style;
  const s = settingsFor(style);
  const lyrics = Array.isArray(o.lyrics) ? o.lyrics : [];
  const duration = Math.max(0.2, o.durationSec || 0);
  const plan = planFor(lyrics, duration);
  const { stage, k, ox, oy } = erok2View(W, H);
  const geo = erok2Geo(stage, s.cdSize);

  const beat = beatInfo(o.beats, t);
  const seg = erok2SegAt(plan, t);
  // 2026-12-30 Instrumental beat invert (beatInvert.ts): in an instrumental gap the page flips on
  // the song's beats and shows the picked symbol (music notes, "..." or one of 18)
  const bi = beatInvertSettings(style);
  const gapState = (bi.beatOn || bi.symOn) && !seg ? instrGapAt(instrGapPlan(lyrics, duration, bi, o.beats ?? null, { every: bi.every, offsetMs: bi.offsetMs, minGap: bi.minGap, beatOn: bi.beatOn }), t) : null;
  // light page: gap beat flips, then Flip on lyrics (every line / every word), then the style's own
  // Background flips (every other line / every word / on the beat)
  const light = gapState
    ? gapState.parity
    : seg && bi.lyricMode !== 'off'
      ? lyricFlipAt(lyricFlipTimes(lyrics, bi.lyricMode), t).parity
      : s.bgFlip !== 'off' && erok2IsLight(seg ? seg.index : 0, beat.index, s.bgFlip, false, erok2WordIndexAt(plan, t));
  const bg = light ? s.bgAlt : s.bg;
  const ink = light ? s.inkAlt : s.ink;
  const energy = sampleWaveformEnergy(o.waveformPeaks, t, duration);
  const face: Face = { fam: erok2FontFamily(s.font), wt: s.fontWeight, sq: s.squeeze / 100 };

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // optional: stay black after the intro until the first lyric (off by default: it left the preview black)
  const waiting = s.waitFirst && plan.length > 0 && t < plan[0].start - 1e-6;

  // stage space -> the whole-frame camera (v2 wobble movement: about the frame centre; v1: riri v1's curve about the disc centre) -> CD movement
  const fcam = erok2FrameCamFor(t, s, stage);
  const cam = s.camOn ? erok2Move(t, s, beat.pulse) : EROK2_MOVE_REST;
  // CD offsets are in case heights; size and roll pivot on the case centre
  const caseH = (EROK2_CASE.bottom - EROK2_CASE.top) * geo.R;
  const pivX = geo.discX + ((EROK2_CASE.left + EROK2_CASE.right) / 2) * geo.R;
  const pivY = geo.discY;
  const toFrame = () => {
    c.setTransform(k, 0, 0, k, ox, oy);
    if (fcam !== EROK2_FRAMECAM_REST) {
      if (s.frameCamVersion === 'v1') {
        // riri v1's curve was measured about the disc centre: dx, dy are the disc centre's offset
        c.translate(geo.discX + fcam.dx, geo.discY + fcam.dy);
        c.rotate((fcam.rot * Math.PI) / 180);
        c.scale(fcam.s, fcam.s);
        c.translate(-geo.discX, -geo.discY);
      } else {
        // wobble movement v2 turns and sways the whole picture about the frame centre: dx, dy are its offset
        c.translate(stage.camX + fcam.dx, stage.camY + fcam.dy);
        c.rotate((fcam.rot * Math.PI) / 180);
        c.scale(fcam.s, fcam.s);
        c.translate(-stage.camX, -stage.camY);
      }
    }
  };
  const toCam = () => {
    toFrame();
    c.translate(pivX + cam.dx * caseH, pivY + cam.dy * caseH);
    c.rotate((cam.rot * Math.PI) / 180);
    c.scale(cam.s, cam.s);
    c.translate(-pivX, -pivY);
  };
  toCam();

  // the optional word-kick blur, drawn after the camera glow (see below)
  let lateText: (() => unknown) | null = null;
  if (!waiting) {
    // ---- scene ----
    const tilt = erok2Tilt(t, s);
    const R = geo.R;
    // disc: the picture in the tilted disc plane (affine fit of the 3D view), spinning clockwise
    const ds = discSource(s, o.backdropPhotos);
    const pxR = R * k * cam.s * fcam.s;
    const cdStyle = s.cdStyle;
    const discPx = pxR * 2 * (o.exporting ? 1 : 0.85);
    const spin = erok2Spin(t, s.spin);
    if (cdStyle === 'classic') {
      // the original look: the disc picture on a disc in the white line-art jewel case
      const disc = ds.src ? discBitmap(ds.src, discPx, s.discMono || s.cdMono, ds.print) : null;
      const pR = erok2Project(1, 0, tilt.yaw, tilt.pitch);
      const pL = erok2Project(-1, 0, tilt.yaw, tilt.pitch);
      const pD = erok2Project(0, 1, tilt.yaw, tilt.pitch);
      const pU = erok2Project(0, -1, tilt.yaw, tilt.pitch);
      const exx = (pR.x - pL.x) / 2;
      const exy = (pR.y - pL.y) / 2;
      const eyx = (pD.x - pU.x) / 2;
      const eyy = (pD.y - pU.y) / 2;
      const cx0 = (pR.x + pL.x + pD.x + pU.x) / 4;
      const cy0 = (pR.y + pL.y + pD.y + pU.y) / 4;
      if (disc) {
        c.save();
        c.translate(geo.discX + cx0 * R, geo.discY + cy0 * R);
        c.transform(exx * R, exy * R, eyx * R, eyy * R, 0, 0);
        c.rotate(spin);
        c.drawImage(disc as unknown as CanvasImageSource, -1, -1, 2, 2);
        c.restore();
      }
      // case line art (perspective), cached at the frame resolution; neutral grey in black-and-white CD
      const cb = caseBitmap(pxR, tilt.yaw, tilt.pitch, s.cdMono ? cdMonoInk(ink) : ink);
      if (cb) {
        const sc = R / cb.px;
        c.drawImage(cb.cv as unknown as CanvasImageSource, geo.discX - cb.ox * sc, geo.discY - cb.oy * sc, cb.cv.width * sc, cb.cv.height * sc);
      }
    } else {
      // every other style: the X-ray glass case or one of the 14 painted jewel cases (disc + case bitmap)
      drawErok2CdArt(c, {
        style: cdStyle,
        discX: geo.discX,
        discY: geo.discY,
        R,
        pxR,
        yaw: tilt.yaw,
        pitch: tilt.pitch,
        spin,
        t,
        ink,
        light,
        src: ds.src,
        print: ds.print,
        mono: s.discMono,
        cdMono: s.cdMono,
      });
    }
    // handle (flat, above the case's top-left corner); sized so the default "@sir.erok" is 1.0 R wide
    if (s.handleShow) {
      let htext = (s.handleText || creatorHandle(style) || EROK2_HANDLE_DEFAULT).trim();
      if (s.handleHideAt) htext = htext.replace(/^@+/, '');
      if (htext) {
        const ref = measureAdvance(EROK2_HANDLE_DEFAULT, EROK2_HANDLE_FAMILY, 600, 100, 0) / 100;
        const hpx = (geo.handleW / Math.max(0.5, ref)) * (s.handleSize / 100);
        // the reference handle is heavier than Zilla Slab SemiBold: a little faux bold
        const sp = textSprite({ text: htext, family: EROK2_HANDLE_FAMILY, weight: 600, px: hpx, color: ink, bold: 0.03 });
        if (sp) {
          const kk = hpx / sp.px;
          c.save();
          c.translate(geo.handleX, geo.handleY);
          c.rotate((geo.handleRot * Math.PI) / 180);
          c.drawImage(sp.canvas as unknown as CanvasImageSource, -sp.ox * kk, -sp.oy * kk, sp.w * kk, sp.h * kk);
          c.restore();
        }
      }
    }
    // waveform
    if (s.waveShow) drawWaveform(c, s, geo, ink, t, energy, beat.pulse, o.waveformPeaks && o.waveformPeaks.length ? (tt: number) => sampleWaveformEnergy(o.waveformPeaks, Math.max(0, tt), duration) : undefined);

    // ---- text: words typing on, on the tilted text plane that swings and sways ----
    if (seg) {
      const blurP = style.blurProfanity !== false;
      const shown = (txt: string) => {
        let text = s.textCase === 'upper' ? txt.toUpperCase() : txt;
        if (blurP && shouldBlurLyricWord(text, true)) text = maskCurseWord(text);
        return s.curly ? erok2Curly(text) : text;
      };
      // a long line shows a short phrase page at a time (at most maxWords words in maxRows rows of 1-2
      // words); each page clears the screen and starts big again. Words appear one by one exactly when
      // sung (a hard cut, no fade). The rows are the whole page's, but the size fits the words on
      // screen: the first word shows big and the block re-fits smaller as each word arrives
      const lineWords = seg.words.map((w) => shown(w.text));
      const pages = cachedPages(lineWords, seg.words.map((w) => w.start), s, face);
      const pi = erok2PageAt(seg, pages, t);
      const page = pi >= 0 ? pages[pi] : [];
      const words = page.map((k) => lineWords[k]);
      const n = pi >= 0 ? Math.min(page.length, Math.max(0, erok2Landed(seg, t) - page[0])) : 0;
      if (n > 0) {
        const bc = erok2BlockCenter(s, stage);
        const tm = erok2TextMove(t, s, stage.sw);
        const lay = cachedLayout(words, s, stage, face, n);
        const wNew = seg.words[page[n - 1]];
        // default (word kick 0): one clean cut, the block already at its new size. A kick above 0 eases
        // from at most a few % larger and blurs for a frame or two, composited as an average (no glitch)
        const kick = erok2Kick(t - wNew.start, s.wordKick / 100);
        let fitK = 1;
        if (n > 1 && kick.fit < 1) {
          const prev = cachedLayout(words, s, stage, face, n - 1);
          const k0 = erok2KickStartScale(prev.em / Math.max(1e-6, lay.em), s.wordKick / 100);
          fitK = k0 + (1 - k0) * kick.fit;
        }
        // auto text stretch (reference clip 1000042461): the text is stretched vertically only and grows
        // steadily TALLER while this word stays the newest one on screen, then snaps back to its normal
        // height the instant the next word lands (erok2Stretch: 0 at the landing, the full amount at the
        // next landing). Whole block: about its centre, top and bottom moving out equally, as in the clip;
        // or only the word that just landed. A block whose grown height would leave the frame grows only
        // as far as it fits and then slides just enough to stay inside it.
        let syS = s.stretch ? erok2Stretch(t - wNew.start, erok2StretchSpan(seg, plan, page[n - 1]), s.stretchIntensity / 100, s.stretchSpeed / 100) : 1;
        let wStretch: { word: number; sy: number } | null = null;
        let slideY = 0;
        if (syS > 1.0005) {
          if (s.stretchScope === 'word') wStretch = { word: n - 1, sy: syS };
          else {
            const rot = (tm.rot * Math.PI) / 180;
            const halfW = (lay.w / 2) * Math.abs(Math.sin(rot)) * fitK;
            const halfH = Math.max(1e-6, (lay.h / 2) * Math.abs(Math.cos(rot)) * fitK);
            const edge = 0.012 * stage.sh;
            const room = Math.min(bc.y - edge, stage.sh - edge - bc.y) - halfW;
            if (room > 0) syS = Math.max(1, Math.min(syS, room / halfH));
            const hv = syS * halfH + halfW;
            if (bc.y - hv < edge) slideY = edge - (bc.y - hv);
            else if (bc.y + hv > stage.sh - edge) slideY = stage.sh - edge - (bc.y + hv);
          }
        }
        toFrame();
        c.translate(bc.x + tm.dx, bc.y + slideY);
        c.rotate((tm.rot * Math.PI) / 180);
        if (fitK !== 1) c.scale(fitK, fitK);
        if (syS > 1.0005 && !wStretch) c.scale(1, syS);
        if (kick.smear > 0.01) {
          // seeded direction per word: mostly vertical / horizontal like the reference's whip frames
          const h = hash3(seg.key, page[n - 1] + 1, 7);
          const ang = [Math.PI / 2, 0, Math.PI / 2, Math.PI / 4, -Math.PI / 4][Math.floor(h * 5) % 5];
          const len = SMEAR_LEN * stage.sh * kick.smear;
          // drawn after the camera glow: the glow's lift + bloom would push the blur's soft grey edges up
          // to near white (it clips on the solid text but not on the blur), i.e. a fat white smear
          const m = currentMatrix(c);
          if (m) lateText = () => drawSmeared(c, W, H, m, (cc) => drawLayout(cc, lay, face, ink, 1, wStretch), Math.cos(ang) * len, Math.sin(ang) * len);
          if (!m || !scratchCanvas('erok2-kick-0', W, H)) {
            lateText = null;
            drawLayout(c, lay, face, ink, 1, wStretch);
          }
        } else {
          drawLayout(c, lay, face, ink, 1, wStretch);
        }
      }
    }
  }

  // ---- camera glow ("Glow on camera moves"): v1 = riri v1's bursts on its moves, v2 = bursts on the clip's fast swings ----
  if (!waiting) {
    const amt = erok2MoveGlowAmount(t, s, stage);
    if (amt > 0.003) frameGlow(c, W, H, amt, light);
  }
  if (lateText) lateText();

  // ---- back to frame space: the gap symbol, intro / outro overlay ----
  c.restore();
  if (gapState && bi.symOn) {
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.filter = 'none';
    // the style's lyric block centre (left text area / below the case in portrait), its own text size
    const gp = erok2GapSymbolPlace(s, W, H, t);
    drawGapSymbol(c, gp.cx, gp.cy, gp.unit, gapState, t, bi, ink);
    c.restore();
  }
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  drawOverlay(c, W, H, t, duration, s);
  c.restore();
}

// Start fetching the disc + case bitmaps as soon as this module is loaded (the preview redraws on
// 'cadence-art-ready', export awaits preloadSirErokV2Art()).
if (typeof window !== 'undefined') void preloadSirErokV2Art();
