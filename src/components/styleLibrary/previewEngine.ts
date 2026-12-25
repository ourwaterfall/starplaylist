/**
 * Style library previews: draws example lyrics with the app's REAL renderer (renderLyricFrame)
 * into small canvases, from ONE shared animation loop.
 *
 * Phone-friendly by design:
 * - only players that are on screen draw (cards register visibility from an IntersectionObserver);
 * - cards draw at a low frame rate (adaptive: a heavy style drops further), and the loop spends a
 *   fixed time budget per browser frame, oldest-drawn player first, so several cards share it;
 * - while a full example plays, or while the list scrolls, the cards hold still;
 * - with live previews off (or reduced motion) a card shows one still poster frame.
 *
 * Nothing here changes how a style renders: it builds each style's own default settings
 * (presetDefaults) and passes them to renderLyricFrame like the editor preview does.
 */
import type { LyricAnimationStyle, LyricLine, LyricStyleConfig } from '../../types/studio';
import { renderLyricFrame } from '../../utils/canvasRenderer';
import { presetDefaults } from '../../utils/styleSettings';
import { BACKDROP_PRESETS } from '../../data/presets';
import { preparePhoto, type PreparedPhoto } from '../../utils/photoBackdrop';
import { onMovingBackdropUpdate } from '../../utils/movingBackdrop';
import { VIBEY_V1_FONT_LOADS } from '../../utils/vibeyV1Style';
import { RINCVZ_V1_FONT_LOADS } from '../../utils/rincvzV1Style';
import { SIR_EROK_V1_FONT_LOADS } from '../../utils/sirErokV1Style';
import { RAIN_LYRICS_V1_FONT_LOADS } from '../../utils/rainLyricsV1Style';
import { ILHAM_V5_FONT_LOADS } from '../../utils/ilhamV5Style';
import { TYPO_V1_FONT_LOADS } from '../../utils/typographyEditV1Style';
import { TYPO_V2_FONT_LOADS } from '../../utils/typographyEditV2Style';
import { TYPO_V3_FONT_LOADS } from '../../utils/typographyEditV3Style';
import { TYPO_V4_FONT_LOADS } from '../../utils/typographyEditV4Style';
import { TYPO_V5_FONT_LOADS } from '../../utils/typographyEditV5Style';

// ---------------------------------------------------------------------------------------------
// Shared example media (lazy, loaded once): fonts + bundled backdrop photos

interface LibraryMedia {
  image: HTMLImageElement | null;
  photos: PreparedPhoto[];
}

let mediaPromise: Promise<LibraryMedia> | null = null;
let media: LibraryMedia = { image: null, photos: [] };

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function photoFrom(url: string, id: string): Promise<PreparedPhoto | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await preparePhoto(id, await res.blob(), 960);
  } catch {
    return null;
  }
}

/** Fonts the styles draw with (the same set the editor preview waits for, plus the serif / narrow faces). */
const FONT_LOADS = [
  '400 48px "Coolvetica"',
  '400 48px "Liberation Sans Narrow"',
  '700 48px "Liberation Sans Narrow"',
  '700 48px "Playfair Display"',
  '400 48px "Berkshire Swash"',
  '700 48px "Fraunces"',
  '800 48px "Onest"',
  '700 48px "Onest"',
  '400 48px "Onest"',
  '400 96px "League Gothic"',
  // thunderclouds v2 (Italianno line + serif handle) and v1 (handwritten handle)
  '400 96px "Thunder Script"',
  '700 32px "Thunder Serif"',
  '400 64px "Thunder1 Hand"',
  // vibey v1 (Bebas big words, Fraunces Soft fade rows, slanted Liberation Sans Bold lines)
  ...VIBEY_V1_FONT_LOADS,
  // rincvz v1 (Onest lines, League Gothic giant words)
  ...RINCVZ_V1_FONT_LOADS,
  // sir.erok v1 (Vogue / Bodoni Moda, Bebas end handle) and rain lyrics v1 (Arial Narrow, Bebas, Onest)
  ...SIR_EROK_V1_FONT_LOADS,
  ...RAIN_LYRICS_V1_FONT_LOADS,
  // typography edit v1-v5 (Roboto, Old Standard, Oswald, Bebas, Allison signature)
  ...TYPO_V1_FONT_LOADS,
  ...TYPO_V2_FONT_LOADS,
  ...TYPO_V3_FONT_LOADS,
  ...TYPO_V4_FONT_LOADS,
  ...TYPO_V5_FONT_LOADS,
  // ilham v5 (Arial Narrow / Liberation Sans Narrow lyrics, Arial handle)
  ...ILHAM_V5_FONT_LOADS,
];

export function loadLibraryMedia(): Promise<LibraryMedia> {
  if (mediaPromise) return mediaPromise;
  mediaPromise = (async () => {
    const fontsReady =
      typeof document !== 'undefined' && document.fonts?.load
        ? Promise.allSettled(FONT_LOADS.map((f) => document.fonts.load(f)))
        : Promise.resolve([]);
    // One night-city photo (the bundled "Midnight Rain" backdrop) for every media style.
    const [image, photo] = await Promise.all([
      loadImage(BACKDROP_PRESETS[0].url),
      photoFrom(BACKDROP_PRESETS[0].url, 'library_photo_1'),
      fontsReady,
    ]);
    media = { image, photos: photo ? [photo] : [] };
    scheduler.markAllDirty();
    return media;
  })();
  return mediaPromise;
}

// ---------------------------------------------------------------------------------------------
// Players + one shared loop

export interface PreviewPlayer {
  canvas: HTMLCanvasElement;
  style: LyricStyleConfig;
  lyrics: LyricLine[];
  durationSec: number;
  /** 'card' players share the budget at a low rate; a 'full' player gets priority. */
  kind: 'card' | 'full';
  /** On screen (cards) or open (full example). */
  visible: boolean;
  /** Animate; when false the player shows a single poster frame. */
  live: boolean;
  /** Paused at `pausedAt` (full example play / pause). */
  paused: boolean;
  /** Timeline position in seconds (advanced by the loop while playing). */
  time: number;
  /** Time shown when not live (a frame with lyrics on screen). */
  posterTime: number;
  fps: number;
  lastDraw: number;
  lastTick: number;
  avgCost: number;
  dirty: boolean;
  /** Called after each draw with the timeline position (full example progress). */
  onTime?: (t: number) => void;
}

const CARD_FPS = 15;
const CARD_FPS_HEAVY = 8;
const FULL_FPS = 30;
const FRAME_BUDGET_MS = 11;

class PreviewScheduler {
  private players = new Set<PreviewPlayer>();
  private raf = 0;
  private unsubs: Array<() => void> = [];
  /** Cards hold still until this time (set while the user scrolls, so scrolling stays smooth). */
  private holdUntil = 0;

  /** Pause card drawing for a moment (call on every scroll event). */
  hold(ms = 160) {
    this.holdUntil = Math.max(this.holdUntil, performance.now() + ms);
  }

  add(p: PreviewPlayer) {
    this.players.add(p);
    this.ensureLoop();
  }

  remove(p: PreviewPlayer) {
    this.players.delete(p);
    if (this.players.size === 0) this.stopLoop();
  }

  markAllDirty() {
    for (const p of this.players) p.dirty = true;
  }

  private ensureLoop() {
    if (this.raf || typeof window === 'undefined') return;
    const dirty = () => this.markAllDirty();
    window.addEventListener('cadence-art-ready', dirty);
    this.unsubs = [() => window.removeEventListener('cadence-art-ready', dirty), onMovingBackdropUpdate(dirty)];
    this.raf = requestAnimationFrame(this.tick);
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  private tick = (now: number) => {
    this.raf = 0;
    const fullActive = [...this.players].some((p) => p.kind === 'full' && p.visible);
    // Advance every playing timeline (cheap), then draw the due ones within the budget.
    const due: PreviewPlayer[] = [];
    for (const p of this.players) {
      const dt = p.lastTick ? Math.min(0.25, (now - p.lastTick) / 1000) : 0;
      p.lastTick = now;
      const suspended = p.kind === 'card' && (fullActive || now < this.holdUntil);
      const animating = p.live && !p.paused && p.visible && !suspended;
      if (animating) p.time = (p.time + dt) % Math.max(0.5, p.durationSec);
      if (!p.visible || suspended) continue;
      const interval = 1000 / p.fps;
      if (p.dirty || (animating && now - p.lastDraw >= interval)) due.push(p);
    }
    due.sort((a, b) => (a.kind === b.kind ? a.lastDraw - b.lastDraw : a.kind === 'full' ? -1 : 1));
    const start = performance.now();
    for (const p of due) {
      if (performance.now() - start > FRAME_BUDGET_MS && p.kind === 'card') break;
      this.draw(p, now);
    }
    if (this.players.size) this.raf = requestAnimationFrame(this.tick);
  };

  draw(p: PreviewPlayer, now = performance.now()) {
    const ctx = p.canvas.getContext('2d', { alpha: false });
    if (!ctx || p.canvas.width < 2 || p.canvas.height < 2) return;
    const t = p.live ? p.time : p.posterTime;
    // Example photos only where the style itself draws the user's media (photo / video backdrop,
    // the riri v1 disc, ourplaylist clips); gradient and solid styles keep their own background.
    const withMedia = styleUsesExampleMedia(p.style);
    const t0 = performance.now();
    try {
      renderLyricFrame({
        ctx,
        width: p.canvas.width,
        height: p.canvas.height,
        currentTimeSec: t,
        durationSec: p.durationSec,
        title: 'Example',
        artist: '',
        bpm: 0,
        lyrics: p.lyrics,
        style: p.style,
        timingOffsetMs: 0,
        backdropImage: withMedia ? media.image : null,
        backdropPhotos: withMedia ? media.photos : null,
        backdropVideo: null,
        isPlaying: p.live && !p.paused,
        renderQuality: 'preview',
      });
    } catch (err) {
      // A preview must never break the library: leave the last frame and try again later.
      if (Math.random() < 0.05) console.warn('Style library preview failed', err);
    }
    const cost = performance.now() - t0;
    p.avgCost = p.avgCost ? p.avgCost * 0.85 + cost * 0.15 : cost;
    if (p.kind === 'card') p.fps = p.avgCost > 28 ? CARD_FPS_HEAVY : CARD_FPS;
    p.lastDraw = now;
    p.dirty = false;
    p.onTime?.(t);
  }
}

export const scheduler = new PreviewScheduler();

export function createPlayer(
  canvas: HTMLCanvasElement,
  styleId: LyricAnimationStyle,
  lyrics: LyricLine[],
  durationSec: number,
  kind: 'card' | 'full'
): PreviewPlayer {
  const firstLine = lyrics[0];
  // Poster: most of the first line sung, so the still frame shows the look with words on screen.
  const posterTime = firstLine ? firstLine.start + (firstLine.end - firstLine.start) * 0.8 : 1;
  return {
    canvas,
    style: previewStyleFor(styleId),
    lyrics,
    durationSec,
    kind,
    visible: false,
    live: true,
    paused: false,
    time: kind === 'card' ? posterTime * 0.5 : 0,
    posterTime,
    fps: kind === 'full' ? FULL_FPS : CARD_FPS,
    lastDraw: 0,
    lastTick: 0,
    avgCost: 0,
    dirty: true,
  };
}

export function styleUsesExampleMedia(style: LyricStyleConfig): boolean {
  return (
    style.backdropMode === 'video' ||
    style.backdropMode === 'image' ||
    style.animationStyle === 'riri-v1' ||
    style.animationStyle === 'primo-v1' ||
    style.animationStyle === 'thunderclouds-v1' ||
    style.animationStyle === 'ourplaylist-v1' ||
    style.animationStyle === 'riri-v3'
  );
}

/** The style as a brand-new project would get it (its own defaults), never the user's project. */
export function previewStyleFor(styleId: LyricAnimationStyle): LyricStyleConfig {
  return presetDefaults(styleId);
}

/** Canvas pixel size for a box of CSS size, capped for speed (cards smaller than the full example). */
export function previewPixelSize(
  aspect: string,
  cssW: number,
  cssH: number,
  kind: 'card' | 'full'
): { w: number; h: number } {
  const [aw, ah] = aspect.split(':').map(Number);
  const ratio = aw && ah ? aw / ah : 16 / 9;
  const dpr = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, kind === 'full' ? 1.35 : 1.25);
  const maxLong = kind === 'full' ? 1280 : 480;
  // fit the aspect inside the box
  let w = cssW;
  let h = w / ratio;
  if (h > cssH) {
    h = cssH;
    w = h * ratio;
  }
  w *= dpr;
  h *= dpr;
  const long = Math.max(w, h);
  if (long > maxLong) {
    w *= maxLong / long;
    h *= maxLong / long;
  }
  return { w: Math.max(2, Math.round(w / 2) * 2), h: Math.max(2, Math.round(h / 2) * 2) };
}
