/**
 * sir.erok v2 renderer: a clear jewel case holding a red-swirl CD that spins (83 deg/s clockwise), the
 * "@sir.erok" slab-serif handle above it, a dotted baseline with audio bars under it, and Arial Narrow
 * text on the left that builds word by word (re-wrap + re-fit per word, letters shrinking left to
 * right, tilted rows fanning out and wobbling), with a 2.9 s camera loop (zoom / rotate / drift) and a
 * ring -> iris -> light-line intro and outro. The optional extra effects (background flip, accent
 * words, outline words, echo line, glitch, dust, star burst, stretched syllable) are off by default.
 *
 * Everything is a pure function of the lyric clock, so preview and export draw the same frame. Text is
 * drawn from cached per-letter sprites (textSpriteCache.ts); the case art, disc art, dark case tint and
 * the intro barcode are cached bitmaps. Rules and measurements live in sirErokV2Style.ts (pure, tested).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { clamp01, easeOutCubic, hash3, measureAdvance, textSprite } from './textSpriteCache';
import { sampleWaveformEnergy } from './playbackClock';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { creatorHandle } from './watermarkCreator';
import {
  EROK2_BARS,
  EROK2_HANDLE_DEFAULT,
  EROK2_HANDLE_FAMILY,
  erok2BarHeights,
  erok2BlockCenter,
  erok2Cam,
  erok2FontFamily,
  erok2IsLight,
  erok2Landed,
  erok2Layout,
  erok2LineFx,
  erok2Overlay,
  erok2SegAt,
  erok2Spin,
  erok2StretchWord,
  erok2View,
  planErok2,
  sirErokV2Settings,
  type Erok2Layout,
  type Erok2Seg,
  type Erok2Stage,
  type Erok2Word,
  type SirErokV2Settings,
} from './sirErokV2Style';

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
}
type Ctx = CanvasRenderingContext2D | ScratchCtx;
const TAU = Math.PI * 2;
const smooth = (a: number, b: number, x: number) => {
  const u = clamp01((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};

// ---- bitmap art (disc + case) ------------------------------------------------------------------------------

const DISC_URL = new URL('../assets/erok2/disc.webp', import.meta.url).href;
const CASE_URL = new URL('../assets/erok2/case.webp', import.meta.url).href;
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
/** Starts loading the disc and case bitmaps (resolves once they are usable or failed). */
export function preloadSirErokV2Art(): Promise<void> {
  return Promise.all([loadArtImage(DISC_URL).promise, loadArtImage(CASE_URL).promise]).then(() => undefined);
}
function artImage(url: string): HTMLImageElement | null {
  const st = artImages.get(url) ?? loadArtImage(url);
  return st.ready && st.img ? st.img : null;
}
/** The white case line art recoloured to `color` (cached), for the light background. */
let tintCache: { key: string; cv: ScratchCanvas | null } | null = null;
function tintedCase(color: string): ScratchCanvas | null {
  const key = `${CASE_URL}|${color}`;
  if (tintCache && tintCache.key === key) return tintCache.cv;
  const img = artImage(CASE_URL);
  if (!img) return null;
  const w = 1280;
  const h = Math.max(1, Math.round((w * (img.naturalHeight || 1264)) / (img.naturalWidth || 1280)));
  const cv = newCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (cv && c) {
    c.clearRect(0, 0, w, h);
    c.drawImage(img, 0, 0, w, h);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
  }
  tintCache = { key, cv };
  return cv;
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
  const plan = planErok2(lyrics, durationSec);
  planCache = { lyrics, duration: durationSec, plan };
  return plan;
}
const layoutCache = new Map<string, Erok2Layout>();
function cachedLayout(words: string[], s: SirErokV2Settings, stage: Erok2Stage, fam: string, wt: number, t: number, rowSeed: number, sig: string): Erok2Layout {
  const tick = Math.floor(t / 0.22);
  const key = `${sig}|${rowSeed}|${tick}|${words.join(' ')}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const measure = (text: string, px: number) => measureAdvance(text, fam, wt, px, s.tracking / 100);
  const lay = erok2Layout(words, s, stage, measure, t, rowSeed);
  if (layoutCache.size > 120) layoutCache.clear();
  layoutCache.set(key, lay);
  return lay;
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

function drawWaveform(c: Ctx, s: SirErokV2Settings, stage: Erok2Stage, ink: string, t: number, energy: number, beat: number) {
  const x0 = stage.waveX0;
  const x1 = stage.waveX1;
  const span = x1 - x0;
  const amp = s.waveAmp / 100;
  if (amp <= 0.002) return;
  const cx = (x0 + x1) / 2;
  // the reference strip is a thin, slightly tilted audio waveform: it bobs up and down, and five
  // clusters along it swell with the music (the middle one throws the tallest spikes)
  const slope = Math.tan((4.0 * Math.PI) / 180) + 0.004 * Math.sin(t * 2.1 + 0.7);
  const bob = 25 * Math.sin(t * 7.57 + 1.3) + 12 * Math.sin(t * 16.9 + 0.4) + 5 * Math.sin(t * 27.3 + 2.1);
  const yAt = (x: number) => stage.waveY + bob + (x - cx) * slope;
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
    p = p * (1 - 0.45 * e0) + e0 * (0.35 + 0.65 * w2) + beat * 0.08;
    return (14 + 78 * p) * amp;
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

interface DrawLayoutOpts {
  alpha: number;
  fam: string;
  wt: number;
  color: string;
  accentColor: string;
  accentGlow: number;
  outlineWords: Set<number>;
  accentWords: Set<number>;
  /** Stage px horizontal ghost copies (word landing smear). 0 = none. */
  smear: number;
  /** Stage px max shift of horizontal strips (glitch). 0 = none. */
  glitch: number;
  glitchSeed: number;
  /** Clip rectangle in stage px for the glitch strips. */
  glitchBox: { x: number; y: number; w: number; h: number };
}

function drawLayout(c: Ctx, lay: Erok2Layout, cx: number, cy: number, o: DrawLayoutOpts) {
  const rows = (alpha: number) => {
    c.globalAlpha = alpha;
    for (const row of lay.rows) {
      c.save();
      c.translate(cx + row.dx, cy + row.y);
      c.rotate((row.tilt * Math.PI) / 180);
      for (const L of row.letters) {
        const outline = o.outlineWords.has(L.word);
        const accent = !outline && o.accentWords.has(L.word);
        const color = accent ? o.accentColor : o.color;
        const glow = accent && o.accentGlow > 0 ? { em: 0.15 * (o.accentGlow / 100), color: o.accentColor, strength: 2 } : undefined;
        const sp = textSprite({ text: L.ch, family: o.fam, weight: o.wt, px: L.em, color, tight: true, stroke: outline ? 0.026 : undefined, glow });
        if (!sp) continue;
        const kk = L.em / sp.px;
        c.save();
        c.translate(L.x - row.w / 2, L.dy);
        c.rotate((L.rot * Math.PI) / 180);
        c.drawImage(sp.canvas as unknown as CanvasImageSource, (-sp.adv * kk) / 2 - sp.ox * kk, (sp.cap * kk) / 2 - sp.oy * kk, sp.w * kk, sp.h * kk);
        c.restore();
      }
      c.restore();
    }
  };
  if (o.glitch > 0.5) {
    const n = 8;
    const bh = o.glitchBox.h / n;
    for (let i = 0; i < n; i++) {
      const r = hash3(o.glitchSeed, i, 7);
      const shift = r < 0.35 ? 0 : (hash3(o.glitchSeed, i, 9) - 0.5) * 2 * o.glitch;
      c.save();
      c.beginPath();
      c.rect(o.glitchBox.x, o.glitchBox.y + i * bh, o.glitchBox.w, bh + 0.5);
      c.clip();
      c.translate(shift, 0);
      rows(o.alpha);
      c.restore();
    }
    return;
  }
  if (o.smear > 0.5) {
    for (const [d, a] of [
      [-o.smear, 0.3],
      [o.smear, 0.3],
      [-o.smear * 0.45, 0.22],
      [o.smear * 0.45, 0.22],
    ] as const) {
      c.save();
      c.translate(d, 0);
      rows(o.alpha * a);
      c.restore();
    }
  }
  rows(o.alpha);
  c.globalAlpha = 1;
}

function starPath(c: Ctx, cx: number, cy: number, rOut: number, rIn: number, rot: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.closePath();
}

function drawStarBurst(c: Ctx, cx: number, cy: number, u: number, size: number, H: number) {
  const rOut = H * (0.08 + 0.5 * easeOutCubic(u)) * size;
  const a = Math.pow(1 - u, 1.8) * 0.95;
  if (a <= 0.01) return;
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(cx, cy);
  c.rotate(u * 0.5);
  c.fillStyle = '#FFFFFF';
  c.globalAlpha = a;
  starPath(c, 0, 0, rOut, rOut * 0.16, 0);
  c.fill();
  c.globalAlpha = a * 0.8;
  starPath(c, 0, 0, rOut * 0.62, rOut * 0.09, Math.PI / 5);
  c.fill();
  // thin flares
  c.globalAlpha = a * 0.55;
  c.fillRect(-rOut * 2.4, -rOut * 0.028, rOut * 4.8, rOut * 0.056);
  c.fillRect(-rOut * 0.028, -rOut * 2.0, rOut * 0.056, rOut * 4.0);
  c.restore();
}

function drawDust(c: Ctx, s: SirErokV2Settings, stage: Erok2Stage, t: number) {
  const n = Math.round((s.dust / 100) * 70);
  if (n <= 0) return;
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = s.accent;
  for (let i = 0; i < n; i++) {
    const h1 = hash3(s.seed + 17, i, 1);
    const h2 = hash3(s.seed + 17, i, 2);
    const h3 = hash3(s.seed + 17, i, 3);
    const h4 = hash3(s.seed + 17, i, 4);
    const sp = 0.03 + h4 * 0.09;
    const y = ((((h2 * 1.2 - t * sp) % 1.2) + 1.2) % 1.2) - 0.1;
    const x = h1 + Math.sin(t * (0.5 + h3) + i * 1.3) * 0.018;
    const r = 1.1 + h3 * 3.4;
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (2 + h4 * 4) + i * 1.7));
    c.globalAlpha = 0.55 * tw;
    c.beginPath();
    c.arc(x * stage.sw, y * stage.sh, r, 0, TAU);
    c.fill();
  }
  c.restore();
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

  const beat = beatInfo(o.beats, t);
  const seg = erok2SegAt(plan, t);
  const light = s.bgFlip !== 'off' && erok2IsLight(seg ? seg.index : 0, beat.index, s.bgFlip, false);
  const bg = light ? s.bgAlt : s.bg;
  const ink = light ? s.inkAlt : s.ink;
  const energy = sampleWaveformEnergy(o.waveformPeaks, t, duration);
  const fam = erok2FontFamily(s.font);
  const wt = s.fontWeight;

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // stage space + camera
  const cam = s.camOn ? erok2Cam(t, s.camAmount, s.camSpeed) : { s: 1, rot: 0, dx: 0, dy: 0 };
  const drift = stage.R / 244.5;
  c.translate(ox, oy);
  c.scale(k, k);
  c.translate(stage.camX + cam.dx * drift, stage.camY + cam.dy * drift);
  c.rotate((cam.rot * Math.PI) / 180);
  c.scale(cam.s, cam.s);
  c.translate(-stage.camX, -stage.camY);

  // ---- text plan for this frame ----
  let words: string[] = [];
  let wordsKey = '';
  let fx: ReturnType<typeof erok2LineFx> | null = null;
  let prevSeg: Erok2Seg | null = null;
  let laid = 0;
  let lastStart = 0;
  let morphU = 1;
  if (seg) {
    laid = Math.max(1, erok2Landed(seg, t));
    const visible = seg.words.slice(0, laid);
    const blurP = style.blurProfanity !== false;
    words = visible.map((w) => {
      let text = s.textCase === 'upper' ? w.text.toUpperCase() : w.text;
      if (blurP && shouldBlurLyricWord(text, true)) text = maskCurseWord(text);
      return text;
    });
    prevSeg = seg.index > 0 ? plan[seg.index - 1] : null;
    fx = erok2LineFx(seg, s, light, !!prevSeg);
    if (laid > 1) {
      lastStart = seg.words[laid - 1].start;
      morphU = s.morphSec > 0.001 ? clamp01((t - lastStart) / s.morphSec) : 1;
    }
    // stretched last syllable ("Sta-a-a-ar") while the line holds
    if (fx.stretch && laid === seg.words.length && seg.words[laid - 1].last) {
      const u = clamp01((t - seg.words[laid - 1].start) / Math.max(0.2, seg.until - seg.words[laid - 1].start));
      const sw = erok2StretchWord(words[laid - 1], u);
      if (sw) words = words.slice(0, laid - 1).concat(sw);
    }
    wordsKey = words.join(' ');
  }
  const sig = `${stage.sw}x${stage.sh}|${fam}|${wt}|${s.tracking}|${s.gradient}|${s.pitch}|${s.tilt}|${s.wobble}|${s.jitter}|${s.boxWidth}|${s.boxCenterX}|${s.boxHeight}|${s.maxEm1}|${s.maxEm}|${s.seed}`;
  const bc = erok2BlockCenter(s, stage);
  const blockCx = bc.x;
  const blockCy = bc.y;
  const rowSeedOf = (sg: Erok2Seg) => sg.key % 9973;

  // echo: the previous line stays faint behind
  if (seg && fx && fx.echo && prevSeg) {
    const pw = prevSeg.words.map((w: Erok2Word) => (s.textCase === 'upper' ? w.text.toUpperCase() : w.text));
    const pl = cachedLayout(pw, s, stage, fam, wt, t, rowSeedOf(prevSeg), sig);
    drawLayout(c, pl, blockCx, blockCy, {
      alpha: 0.085,
      fam,
      wt,
      color: ink,
      accentColor: s.accent,
      accentGlow: 0,
      outlineWords: new Set(),
      accentWords: new Set(),
      smear: 0,
      glitch: 0,
      glitchSeed: 0,
      glitchBox: { x: blockCx - stage.sw * 0.3, y: blockCy - stage.sh * 0.4, w: stage.sw * 0.6, h: stage.sh * 0.8 },
    });
  }

  // ---- scene ----
  // disc
  const disc = artImage(DISC_URL);
  if (disc) {
    c.save();
    c.translate(stage.discX, stage.discY);
    c.rotate(erok2Spin(t, s.spin));
    c.drawImage(disc, -stage.R, -stage.R, stage.R * 2, stage.R * 2);
    c.restore();
  }
  // case line art
  if (light) {
    const tc = tintedCase(s.inkAlt);
    if (tc) c.drawImage(tc as unknown as CanvasImageSource, stage.caseX, stage.caseY, stage.caseW, stage.caseH);
  } else {
    const ci = artImage(CASE_URL);
    if (ci) c.drawImage(ci, stage.caseX, stage.caseY, stage.caseW, stage.caseH);
  }
  // handle
  if (s.handleShow) {
    let htext = (s.handleText || creatorHandle(style) || EROK2_HANDLE_DEFAULT).trim();
    if (s.handleHideAt) htext = htext.replace(/^@+/, '');
    if (htext) {
      const hpx = stage.handleEm * (s.handleSize / 100);
      const sp = textSprite({ text: htext, family: EROK2_HANDLE_FAMILY, weight: 600, px: hpx, color: ink });
      if (sp) {
        const kk = hpx / sp.px;
        c.save();
        c.translate(stage.handleX, stage.handleY);
        c.rotate((stage.handleRot * Math.PI) / 180);
        c.drawImage(sp.canvas as unknown as CanvasImageSource, -sp.ox * kk, -sp.oy * kk, sp.w * kk, sp.h * kk);
        c.restore();
      }
    }
  }
  // waveform
  if (s.waveShow) drawWaveform(c, s, stage, ink, t, energy, beat.pulse);

  // star burst on the line start
  if (seg && fx && fx.star) {
    const u = (t - seg.start) / 0.32;
    if (u >= 0 && u < 1) drawStarBurst(c, blockCx, blockCy, u, 0.6 + 0.4 * (s.star / 100), stage.sh);
  }
  if (s.dust > 0) drawDust(c, s, stage, t);

  // ---- text ----
  if (seg && fx && words.length) {
    const rowSeed = rowSeedOf(seg);
    const accentColor = s.accent;
    const box = { x: blockCx - stage.sw * 0.32, y: blockCy - stage.sh * 0.42, w: stage.sw * 0.64, h: stage.sh * 0.84 };
    const landingAge = laid > 1 ? t - lastStart : 99;
    const glitchAmt = s.glitch > 0 && landingAge < 0.09 ? (1 - landingAge / 0.09) * (s.glitch / 100) * 150 : 0;
    const glitchSeed = hash3(s.seed, seg.key % 9973, Math.round(t * 60));

    if (morphU < 1 && laid > 1) {
      // old layout (words minus the last one) smearing out
      const pw = words.slice(0, laid - 1);
      const pl = cachedLayout(pw, s, stage, fam, wt, t, rowSeed, sig);
      const out = 1 - morphU;
      drawLayout(c, pl, blockCx, blockCy, {
        alpha: Math.pow(out, 1.1),
        fam,
        wt,
        color: ink,
        accentColor,
        accentGlow: s.accentGlow,
        outlineWords: fx.outlineWords,
        accentWords: fx.accentWords,
        smear: out * 46 * (s.blur / 100),
        glitch: 0,
        glitchSeed: 0,
        glitchBox: box,
      });
    }
    const lay = cachedLayout(words, s, stage, fam, wt, t, rowSeed, sig);
    const inA = morphU < 1 ? Math.pow(morphU, 0.6) : 1;
    drawLayout(c, lay, blockCx, blockCy, {
      alpha: inA,
      fam,
      wt,
      color: ink,
      accentColor,
      accentGlow: s.accentGlow,
      outlineWords: fx.outlineWords,
      accentWords: fx.accentWords,
      smear: morphU < 1 ? (1 - morphU) * 30 * (s.blur / 100) : 0,
      glitch: glitchAmt,
      glitchSeed,
      glitchBox: box,
    });
    void wordsKey;
  }

  // ---- back to frame space: intro / outro overlay ----
  c.restore();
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
