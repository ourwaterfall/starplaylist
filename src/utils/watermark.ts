/**
 * Watermark shared by every video style: placement (around the lyric block or fixed in the frame),
 * an optional typewriter loop with a crisp blinking cursor, and cached text measurement so the
 * per-frame cost is one fillText + one fillRect.
 *
 * The text box defaults to blank everywhere; blank draws the style's creator handle
 * (watermarkCreator.ts). Watermark mode 'off' hides it.
 */
import { ShadowSpriteCache, buildShadowSprite, drawShadowSprite, type ResolvedTextShadow } from './textShadow';
import type { LyricStyleConfig, WatermarkPosition } from '../types/studio';
import { computeWatermarkSpawnLayout, type WatermarkInkBounds } from './lyrics';
import { sharedWatermarkText } from './watermarkCreator';

// ---- Typewriter timing ----------------------------------------------------------------------

/** Natural typing: 60–90 ms per character (deterministic per-character variation). */
export const WM_TYPE_MIN_SEC = 0.06;
export const WM_TYPE_MAX_SEC = 0.09;
/** Backspacing is a touch quicker than typing. */
export const WM_ERASE_PER_CHAR_SEC = 0.045;
/** Cursor blink: 530 ms on, 530 ms off (the classic caret rate). */
export const WM_BLINK_HALF_SEC = 0.53;
/** Blinking cursor alone before typing starts. */
export const WM_IDLE_SEC = WM_BLINK_HALF_SEC * 2;
/** Full text held (cursor blinking) before erasing. */
export const WM_HOLD_SEC = WM_BLINK_HALF_SEC * 6;

export type TypingPhase = 'idle' | 'typing' | 'hold' | 'erasing';

export interface TypingState {
  visibleChars: number;
  cursorOn: boolean;
  phase: TypingPhase;
}

function charHash(i: number, code: number): number {
  let h = Math.imul((i + 1) ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul(code | 0, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

interface TypingPlan {
  /** Cumulative end time of each typed character, relative to typing start. */
  typedAt: number[];
  typeDur: number;
  eraseDur: number;
  cycle: number;
}

/**
 * Typing rhythm. 'default' is the snappy loop every style used so far. 'ilham' is measured on the
 * ilham v1 reference ("@ilhmzhm", 30 fps): the cursor waits ~0.8 s, the handle types at ~0.15 s
 * per character (1.2 s for 8), holds ~2.6 s, then erases at ~0.19 s per character (1.5 s).
 */
export type TypingProfile = 'default' | 'ilham';

interface ProfileTiming {
  typeMin: number;
  typeMax: number;
  erasePerChar: number;
  idle: number;
  hold: number;
  /** Cursor blinks while idle (the ilham reference keeps it solid). */
  idleBlink: boolean;
}

const PROFILES: Record<TypingProfile, ProfileTiming> = {
  default: {
    typeMin: WM_TYPE_MIN_SEC,
    typeMax: WM_TYPE_MAX_SEC,
    erasePerChar: WM_ERASE_PER_CHAR_SEC,
    idle: WM_IDLE_SEC,
    hold: WM_HOLD_SEC,
    idleBlink: true,
  },
  ilham: { typeMin: 0.12, typeMax: 0.18, erasePerChar: 0.19, idle: 0.8, hold: 2.6, idleBlink: false },
};

const PLAN_CACHE = new Map<string, TypingPlan>();

function typingPlan(text: string, profile: TypingProfile): TypingPlan {
  const key = `${profile}\u0000${text}`;
  const hit = PLAN_CACHE.get(key);
  if (hit) return hit;
  const P = PROFILES[profile];
  const chars = Array.from(text);
  const typedAt: number[] = [];
  let acc = 0;
  chars.forEach((ch, i) => {
    const r = charHash(i, ch.codePointAt(0) ?? 0);
    acc += P.typeMin + (P.typeMax - P.typeMin) * r;
    typedAt.push(acc);
  });
  const typeDur = acc;
  const eraseDur = chars.length * P.erasePerChar;
  const plan = { typedAt, typeDur, eraseDur, cycle: P.idle + typeDur + P.hold + eraseDur };
  if (PLAN_CACHE.size > 64) PLAN_CACHE.clear();
  PLAN_CACHE.set(key, plan);
  return plan;
}

const blinkOn = (sincePhaseStart: number) =>
  Math.floor(Math.max(0, sincePhaseStart) / WM_BLINK_HALF_SEC) % 2 === 0;

/**
 * Typewriter loop: cursor waits alone, the text types in (cursor solid), holds (cursor blinks),
 * erases (cursor solid), and repeats. Pure function of time: preview and export match.
 * The blink phase restarts at each phase change so the cursor never stutters at a boundary.
 */
export function computeTypingState(t: number, text: string, profile: TypingProfile = 'default'): TypingState {
  const n = Array.from(text).length;
  if (n === 0) return { visibleChars: 0, cursorOn: false, phase: 'idle' };
  const P = PROFILES[profile];
  const plan = typingPlan(text, profile);
  const local = ((t % plan.cycle) + plan.cycle) % plan.cycle;
  if (local < P.idle) return { visibleChars: 0, cursorOn: P.idleBlink ? blinkOn(local) : true, phase: 'idle' };
  let x = local - P.idle;
  if (x < plan.typeDur) {
    let k = 0;
    while (k < n && plan.typedAt[k] <= x) k++;
    // A character appears at the *start* of its keystroke slot.
    return { visibleChars: Math.min(n, k + 1), cursorOn: true, phase: 'typing' };
  }
  x -= plan.typeDur;
  if (x < P.hold) return { visibleChars: n, cursorOn: blinkOn(x), phase: 'hold' };
  x -= P.hold;
  return {
    visibleChars: Math.max(0, n - 1 - Math.floor(x / P.erasePerChar)),
    cursorOn: true,
    phase: 'erasing',
  };
}

// ---- Placement -------------------------------------------------------------------------------

export interface WatermarkPlacementInput {
  width: number;
  height: number;
  wmPx: number;
  /** Width of the FULL text (so typing never shifts the anchor). */
  textWidth: number;
  position: WatermarkPosition;
  /** Bounds of the visible lyric block; null when no lyric is on screen. */
  block: WatermarkInkBounds | null;
  /** Centre of the newest visible word (for 'follow'); falls back to the block. */
  followPoint?: { x: number; y: number } | null;
  hasBottomSymbol?: boolean;
}

export interface WatermarkPlacement {
  /** Left edge of the text and its vertical middle. */
  left: number;
  y: number;
}

export const FRAME_POSITIONS: WatermarkPosition[] = [
  'frame-bottom-center',
  'frame-top-center',
  'frame-top-left',
  'frame-top-right',
  'frame-bottom-left',
  'frame-bottom-right',
  'player-right',
];

export const BLOCK_POSITIONS: WatermarkPosition[] = ['block-below', 'block-above', 'follow'];

export function isLegacySpawnPosition(p: WatermarkPosition): boolean {
  return !FRAME_POSITIONS.includes(p) && !BLOCK_POSITIONS.includes(p);
}

/**
 * Where the watermark sits for the new positions (frame spots and around the lyric block).
 * Returns null for a block position while no lyric is visible: it then waits at the bottom centre.
 */
export function computeWatermarkPlacement(i: WatermarkPlacementInput): WatermarkPlacement {
  const { width, height, wmPx, textWidth } = i;
  const padX = width * 0.045;
  const padY = height * 0.045;
  const half = wmPx * 0.5;
  const gap = wmPx * 0.55;
  const bottomY = i.hasBottomSymbol ? height * 0.84 : height - padY - half - height * 0.015;
  const topY = padY + half;
  let cx = width / 2;
  let y = bottomY;
  let align: 'left' | 'center' | 'right' = 'center';

  const block = i.block;
  switch (i.position) {
    case 'frame-top-center':
      y = topY;
      break;
    case 'frame-top-left':
      y = topY;
      cx = padX;
      align = 'left';
      break;
    case 'frame-top-right':
      y = topY;
      cx = width - padX;
      align = 'right';
      break;
    case 'frame-bottom-left':
      cx = padX;
      align = 'left';
      break;
    case 'frame-bottom-right':
      cx = width - padX;
      align = 'right';
      break;
    case 'block-above':
      if (block) {
        cx = block.centerX;
        y = block.top - gap - half;
      }
      break;
    case 'follow':
      if (i.followPoint) {
        cx = i.followPoint.x;
        y = (block ? block.bottom : i.followPoint.y + wmPx) + gap + half;
      } else if (block) {
        cx = block.centerX;
        y = block.bottom + gap + half;
      }
      break;
    case 'block-below':
      if (block) {
        cx = block.centerX;
        y = block.bottom + gap + half;
      }
      break;
    case 'frame-bottom-center':
    default:
      break;
  }

  let left = align === 'left' ? cx : align === 'right' ? cx - textWidth : cx - textWidth / 2;
  left = Math.max(padX, Math.min(width - padX - textWidth, left));
  if (textWidth > width - 2 * padX) left = (width - textWidth) / 2;
  y = Math.max(topY, Math.min(height - padY - half, y));
  return { left, y };
}

// ---- Drawing ---------------------------------------------------------------------------------

const WIDTH_CACHE = new Map<string, number>();

/** measureText with a cache: watermark text and its prefixes are measured once per font. */
export function measureCached(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = `${font}\u0000${text}`;
  const hit = WIDTH_CACHE.get(key);
  if (hit !== undefined) return hit;
  const w = ctx.measureText(text).width;
  if (WIDTH_CACHE.size > 600) WIDTH_CACHE.clear();
  WIDTH_CACHE.set(key, w);
  return w;
}

export interface DrawWatermarkInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  style: LyricStyleConfig;
  color: string;
  fontStack: string;
  fontWeight: number;
  /** Lyric block bounds, or null when nothing is on screen. */
  block: WatermarkInkBounds | null;
  followPoint?: { x: number; y: number } | null;
  hasBottomSymbol?: boolean;
  /** For legacy spawn positions (classic styles): per-line spawn info. */
  legacy?: {
    lineIndex: number;
    wordIndex: number;
    isBigWordLine: boolean;
    spawnElapsedSec: number;
    spawnDurationSec: number;
  };
  /** Size scale reference; defaults to min(width, height) / 720. */
  scale?: number;
  /** Soft dark shadow for legibility over photos / video. */
  shadow?: boolean;
  /** The style's Text shadow for the watermark (replaces `shadow` when set; see textShadow.ts). */
  textShadow?: ResolvedTextShadow | null;
  /** Typing rhythm + cursor shape ('ilham' = measured on the ilham v1 reference). */
  typingProfile?: TypingProfile;
}

/** Draws the watermark (typed text, or the creator handle when blank) unless it is off. Returns true when drawn. */
export function drawStyleWatermark(i: DrawWatermarkInput): boolean {
  const { ctx, width, height, style } = i;
  const text = sharedWatermarkText(style);
  if (!text) return false;
  const scale = i.scale ?? Math.min(width, height) / 720;
  const wmPx = Math.max(9, Math.round((style.watermarkSize ?? 18) * scale * 10) / 10);
  const opacity = Math.max(0.15, Math.min(1, (style.watermarkOpacity ?? 55) / 100));
  const font = `${i.fontWeight} ${wmPx}px ${i.fontStack}`;
  const typing = Boolean(style.watermarkTyping);

  ctx.save();
  ctx.font = font;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  const fullW = Math.max(1, measureCached(ctx, font, text));
  const position = style.watermarkPosition ?? 'frame-bottom-center';

  let left: number;
  let y: number;
  let alpha = 1;
  let scaleK = 1;
  if (isLegacySpawnPosition(position) && i.block && i.legacy) {
    const layout = computeWatermarkSpawnLayout({
      width,
      height,
      wmPx,
      wmWidth: fullW,
      requestedPosition: position,
      lineIndex: i.legacy.lineIndex,
      wordIndex: i.legacy.wordIndex,
      isBigWordLine: i.legacy.isBigWordLine,
      inkBox: i.block,
      hasSymbol: Boolean(i.hasBottomSymbol),
      spawnElapsedSec: i.legacy.spawnElapsedSec,
      spawnDurationSec: i.legacy.spawnDurationSec,
      motionEnabled: style.watermarkMotion !== false,
      motionIntensity: style.watermarkMotionIntensity ?? 100,
    });
    alpha = layout.alphaFactor;
    scaleK = layout.scale;
    left = layout.textAlign === 'left' ? layout.x : layout.textAlign === 'right' ? layout.x - fullW : layout.x - fullW / 2;
    y = layout.y;
  } else {
    const effective: WatermarkPosition = isLegacySpawnPosition(position)
      ? position === 'above' || position.startsWith('top')
        ? 'block-above'
        : 'block-below'
      : position;
    const p = computeWatermarkPlacement({
      width,
      height,
      wmPx,
      textWidth: fullW,
      position: effective,
      block: i.block,
      followPoint: i.followPoint,
      hasBottomSymbol: i.hasBottomSymbol,
    });
    left = p.left;
    y = p.y;
  }
  if (alpha <= 0.01) {
    ctx.restore();
    return false;
  }

  // Snap to whole pixels: crisper glyphs and no sub-pixel shimmer as the text grows.
  const lx = Math.round(left);
  const ly = Math.round(y);
  const profile = i.typingProfile ?? 'default';
  const typingState = typing ? computeTypingState(i.timeSec, text, profile) : null;
  const shown = !typingState ? text : typingState.visibleChars > 0 ? Array.from(text).slice(0, typingState.visibleChars).join('') : '';
  const ilham = profile === 'ilham';
  const caret = typingState?.cursorOn
    ? (() => {
        const shownW = shown ? measureCached(ctx, font, shown) : 0;
        // ilham reference: a tall thin caret (~1.4x the text size) set ~0.3 em after the text.
        const cw = Math.max(1, Math.round(wmPx * (ilham ? 0.08 : 0.09)));
        const ch = Math.round(wmPx * (ilham ? 1.4 : 1.25));
        return { x: Math.round(lx + shownW + wmPx * (ilham ? 0.3 : 0.12)), y: Math.round(ly - ch / 2), w: cw, h: ch };
      })()
    : null;
  if (i.textShadow && (shown || caret)) drawWatermarkShadow(ctx, i.textShadow, { font, shown, lx, ly, wmPx, caret, cx: left + fullW / 2, cy: y, scaleK }, opacity * alpha);

  ctx.globalAlpha = opacity * alpha;
  ctx.fillStyle = i.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (i.shadow && !i.textShadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = wmPx * 0.3;
  }
  if (scaleK !== 1) {
    ctx.translate(left + fullW / 2, y);
    ctx.scale(scaleK, scaleK);
    ctx.translate(-(left + fullW / 2), -y);
  }
  if (shown) ctx.fillText(shown, lx, ly);
  if (caret) ctx.fillRect(caret.x, caret.y, caret.w, caret.h);
  ctx.restore();
  return true;
}

const wmShadowCache = new ShadowSpriteCache(4);

/** The watermark's Text shadow: a tiny cached sprite (rebuilt only while the watermark moves or types). */
function drawWatermarkShadow(
  ctx: CanvasRenderingContext2D,
  r: ResolvedTextShadow,
  g: { font: string; shown: string; lx: number; ly: number; wmPx: number; caret: { x: number; y: number; w: number; h: number } | null; cx: number; cy: number; scaleK: number },
  alpha: number
): void {
  const tw = g.shown ? measureCached(ctx, g.font, g.shown) : 0;
  const right = Math.max(g.lx + tw, g.caret ? g.caret.x + g.caret.w : 0);
  const half = Math.max(g.wmPx * 0.8, g.caret ? g.caret.h / 2 : 0);
  const map = (px: number, py: number) => ({ x: g.cx + (px - g.cx) * g.scaleK, y: g.cy + (py - g.cy) * g.scaleK });
  const a = map(g.lx, g.ly - half);
  const b = map(right, g.ly + half);
  const key = [g.shown, g.font, g.lx, g.ly, g.scaleK.toFixed(3), g.caret ? `${g.caret.x},${g.caret.h}` : '', r.key].join('|');
  const sp = wmShadowCache.get(key, () =>
    buildShadowSprite({ left: a.x, top: a.y, right: b.x, bottom: b.y }, r, (c) => {
      c.save();
      c.font = g.font;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      if (g.scaleK !== 1) {
        c.translate(g.cx, g.cy);
        c.scale(g.scaleK, g.scaleK);
        c.translate(-g.cx, -g.cy);
      }
      if (g.shown) c.fillText(g.shown, g.lx, g.ly);
      if (g.caret) c.fillRect(g.caret.x, g.caret.y, g.caret.w, g.caret.h);
      c.restore();
    })
  );
  if (sp) drawShadowSprite(ctx, sp, r.alpha * alpha);
}
