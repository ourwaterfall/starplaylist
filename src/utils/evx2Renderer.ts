/**
 * evxlyrics v2 renderer: loose rows of words in three random faces (Coolvetica Rg / Arial Narrow /
 * serif italic) on a cocoa-cream background that hard-cuts on every word; each word lands with the
 * v1 entry flicker, slides in from the right and then glides sideways; one big blurred echo of the
 * words already sung sits behind (scaled about the cluster and shifted per phrase); three rounded
 * squares with a blurred echo in the instrumental gaps; optional vignette and a tiny handle.
 * Timing, layout and motion come from evx2Style.ts (pure).
 *
 * Words are drawn as cached bitmaps blitted at sub-pixel positions (smooth motion even where canvas
 * text snaps to whole pixels).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { newCanvas, scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
import { phraseAlpha, wordIn, type NatPhrase, type NatPlan } from './natlusStyle';
import {
  EVX2_DOT_ECHO,
  EVX2_DOT_GAP,
  EVX2_DOT_RADIUS,
  EVX2_DOT_SIZE,
  EVX2_ECHO_ALPHA,
  EVX2_ECHO_BLUR,
  buildEvx2Plan,
  evx2BgLight,
  evx2Colors,
  evx2CoolNative,
  evx2EchoIn,
  evx2EchoShift,
  evx2FlickerBlink,
  evx2FontStack,
  evx2Glide,
  evx2PhraseAt,
  evx2Push,
  evx2Settings,
  evx2Slide,
  evx2Unit,
  evx2WmBlink,
  evx2WordVis,
  layoutEvx2,
  type Evx2Box,
  type Evx2FontId,
  type Evx2Layout,
  type Evx2Settings,
} from './evx2Style';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import { beatInvertSettings, drawGapSymbol, gapStateFromFlips, instrGapPlan } from './beatInvert';

export interface Evx2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
  /** Song beats (seconds) for the instrumental beat invert. */
  beats?: readonly number[] | null;
}

// ---- caches ----------------------------------------------------------------------------------------

let lastPlan: { key: string; plan: NatPlan } | null = null;

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return sig;
}

export function evx2Plan(lines: LyricLine[], s: Evx2Settings, durationSec: number, style?: Pick<LyricStyleConfig, 'beatInvert'> | null, beats: readonly number[] | null = null): NatPlan {
  const bi = beatInvertSettings(style);
  const bk = bi.enabled ? [bi.symOn, bi.every, bi.offsetMs, bi.minGap, beats && beats.length ? `${beats.length}:${beats[0]}:${beats[beats.length - 1]}` : 'grid'].join(',') : '-';
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, s.flipLeadMs, s.autoInvert, s.invertBy, Math.round(durationSec * 10), bk].join('/');
  if (lastPlan && lastPlan.key === key) return lastPlan.plan;
  const plan = buildEvx2Plan(lines, bi.enabled ? ({ ...s, beatInvert: bi, beats } as Evx2Settings) : s, durationSec);
  lastPlan = { key, plan };
  return plan;
}

const layoutCache = new Map<string, Evx2Layout>();

function shownWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function getLayout(pi: number, p: NatPhrase, c: ScratchCtx, W: number, H: number, u: number, s: Evx2Settings, style: LyricStyleConfig): Evx2Layout {
  const words = p.words.map((w) => shownWord(w.text, style));
  const key = [
    pi,
    p.line,
    W,
    H,
    s.fontCoolvetica,
    s.fontNarrow,
    s.fontSerif,
    evx2CoolNative(),
    s.textSize,
    s.sizeMix,
    s.spacing,
    s.rowGap,
    s.rowWidth,
    s.posRandom,
    s.seed,
    s.wmText,
    s.wmChance,
    s.wmSize,
    words.join(' '),
  ].join('|');
  const hit = layoutCache.get(key);
  if (hit) return hit;
  if (layoutCache.size > 400) layoutCache.clear();
  const measure = (text: string, px: number, font: Evx2FontId, weight: number) => {
    const stack = evx2FontStack(font);
    c.font = `${weight} ${px.toFixed(2)}px ${stack}`;
    const ok = setLetterSpacing(c, 0);
    const w = c.measureText(text).width;
    if (ok) setLetterSpacing(c, 0);
    return Math.max(1, w);
  };
  const lay = layoutEvx2(words, { W, H, u, s, line: p.line, measure });
  // measured with a fallback face while a font is still loading: use it for this frame only, so
  // the real face lays the phrase out once it has arrived
  const ready =
    (!s.fontCoolvetica || canvasFontReady(`400 40px ${evx2FontStack('cool')}`)) &&
    (!s.fontNarrow || canvasFontReady(`700 40px ${evx2FontStack('narrow')}`)) &&
    (!s.fontSerif || canvasFontReady(`500 40px ${evx2FontStack('serif')}`));
  if (ready) layoutCache.set(key, lay);
  return lay;
}

// ---- word sprites ----------------------------------------------------------------------------------

interface Sprite {
  canvas: CanvasImageSource;
  ox: number;
  oy: number;
  w: number;
  h: number;
  k: number;
}

const sprites = new Map<string, Sprite>();

function sprite(text: string, px: number, stack: string, color: string, k: number, weight: number): Sprite | null {
  const kq = Math.max(0.1, Math.round(k * 20) / 20);
  const key = `${stack}|${weight}|${px.toFixed(2)}|${kq}|${color}|${text}`;
  const hit = sprites.get(key);
  if (hit) return hit;
  if (sprites.size > 400) sprites.clear();
  const fpx = px * kq;
  const probe = newCanvas(4, 4);
  const pc = probe ? (probe.getContext('2d') as ScratchCtx | null) : null;
  if (!pc) return null;
  pc.font = `${weight} ${fpx.toFixed(2)}px ${stack}`;
  setLetterSpacing(pc, 0);
  const tw = pc.measureText(text).width;
  const pad = Math.ceil(fpx * 0.14) + 2;
  const w = Math.ceil(tw + pad * 2);
  const h = Math.ceil(fpx * 1.3 + pad * 2);
  const cv = newCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  const oy = pad + fpx * 0.95;
  c.font = `${weight} ${fpx.toFixed(2)}px ${stack}`;
  setLetterSpacing(c, 0);
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(text, pad, oy);
  const sp: Sprite = { canvas: cv as CanvasImageSource, ox: pad, oy, w, h, k: kq };
  if (canvasFontReady(`${weight} 40px ${stack}`)) sprites.set(key, sp);
  return sp;
}

// ---- drawing ----------------------------------------------------------------------------------------

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Draws the phrase's words that have landed. `echo` draws the same words as the echo layer: every
 * landed word at its echo strength (ramping in over EVX2_ECHO_RAMP), no flicker, no watermark.
 * Returns the screen bounds of the words drawn.
 */
function drawCluster(c: ScratchCtx, W: number, H: number, lay: Evx2Layout, p: NatPhrase, t: number, s: Evx2Settings, color: string, alpha: number, echo = false): Bounds | null {
  const u = evx2Unit(W, H);
  const sc = evx2Push(t - p.start, s.pushIn);
  const proj = (x: number, y: number): [number, number] => [W / 2 + (x - lay.cx) * sc, H / 2 + (y - lay.cy) * sc];
  const bb: Bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (x: number, y: number) => {
    const [qx, qy] = proj(x, y);
    bb.x0 = Math.min(bb.x0, qx);
    bb.x1 = Math.max(bb.x1, qx);
    bb.y0 = Math.min(bb.y0, qy);
    bb.y1 = Math.max(bb.y1, qy);
  };
  c.imageSmoothingEnabled = true;
  (c as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
  const draw = (box: Evx2Box, dx: number, k: number, flick = false, blink = 1) => {
    if (k <= 0.003) return;
    const stack = evx2FontStack(box.font);
    const sp = sprite(box.text, box.px, stack, color, sc, box.weight);
    if (!sp) return;
    const [sx, sy] = proj(box.x + dx, box.y);
    const kq = sp.k;
    const blit = (shift: number, a: number) => {
      c.setTransform(kq, 0, 0, kq, sx - sp.ox * kq + shift, sy - sp.oy * kq);
      c.globalAlpha = a;
      c.drawImage(sp.canvas, 0, 0);
    };
    // the flicker's dim frames are a soft, slightly doubled image (as in the reference), not a hard blink
    const dim = flick && k > 0.05 && k < 0.9;
    if (dim) {
      const d = W * 0.005;
      blit(-d, k * alpha * 0.3);
      blit(d, k * alpha * 0.3);
      blit(0, k * alpha * 0.75);
    } else {
      blit(0, k * alpha);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  };
  // visible words first: bounds (echo / TikTok stamp) come from the words that have landed
  let left = Infinity;
  let top: Evx2Box | null = null;
  for (const box of lay.boxes) {
    const w = p.words[box.word];
    if (!w || w.start > t) continue;
    const age = t - w.start;
    const dx = evx2Glide(s, p.line, box.word, t - p.start, u) + evx2Slide(s, p.line, box.word, age, u);
    const blink = echo ? null : evx2FlickerBlink(s, p.line, box.word);
    const k = echo ? evx2EchoIn(w.start, t) : evx2WordVis(w.start, t, s.fadeMs, blink);
    grow(box.x + dx, box.y - box.asc);
    grow(box.x + dx + box.w, box.y - box.asc);
    grow(box.x + dx, box.y + box.desc);
    grow(box.x + dx + box.w, box.y + box.desc);
    left = Math.min(left, box.x + dx);
    if (!top || box.y - box.asc < top.y - top.asc) top = { ...box, x: box.x + dx };
    draw(box, dx, k, !!blink);
  }
  if (!echo && top && Number.isFinite(left) && Number.isFinite(bb.x0)) {
    const [ax, ay] = proj(left, top.y);
    const [, ty] = proj(left, top.y - top.px * 0.72);
    noteTikTokAnchor(null, {
      x: ax,
      y: ay,
      cap: Math.max(1, ay - ty),
      screen: p.line,
      start: p.start,
      end: p.end ?? Number.POSITIVE_INFINITY,
      box: { x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1 },
    });
  }
  if (!echo && lay.wm && lay.wmWith >= 0 && p.words[lay.wmWith]) {
    // the watermark flickers in like a word, then blinks now and then while it is up
    const ws = p.words[lay.wmWith].start;
    const k = evx2WordVis(ws, t, s.fadeMs, s.wmFlicker ? [4, 4] : null) * (s.wmFlicker ? evx2WmBlink(s.seed, p.line, t - ws) : 1);
    draw(lay.wm, 0, k, s.wmFlicker);
  }
  c.globalAlpha = 1;
  return Number.isFinite(bb.x0) ? bb : null;
}

function drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number): void {
  if (amount <= 0) return;
  const r = Math.hypot(W, H) / 2;
  const g = ctx.createRadialGradient(W / 2, H / 2, r * 0.35, W / 2, H / 2, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${(0.55 * amount) / 100})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

/** Blurred copy of a layer canvas: scaled about (cx, cy), shifted (dx, dy), laid over the frame. */
function blurredCopy(ctx: CanvasRenderingContext2D, src: CanvasImageSource, W: number, H: number, u: number, s: Evx2Settings, t: { cx: number; cy: number; dx: number; dy: number; scale: number; alpha: number }, key: string): void {
  if (t.alpha <= 0.003) return;
  const q = 4;
  const sw = Math.ceil(W / q);
  const sh = Math.ceil(H / q);
  const small = scratchCanvas(key, sw, sh);
  if (!small) return;
  const e = small.ctx;
  e.setTransform(1, 0, 0, 1, 0, 0);
  e.globalAlpha = 1;
  e.clearRect(0, 0, sw, sh);
  const blur = (EVX2_ECHO_BLUR * (s.echoBlur / 100) * (u / 720)) / q;
  e.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
  e.drawImage(src, 0, 0, W, H, 0, 0, sw, sh);
  e.filter = 'none';
  const sc = t.scale;
  ctx.globalAlpha = t.alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small.canvas as CanvasImageSource, t.cx - t.cx * sc + t.dx, t.cy - t.cy * sc + t.dy, W * sc, H * sc);
  ctx.globalAlpha = 1;
}

/** The blurred echo of the words already sung (drawn behind the sharp cluster). */
function drawEchoes(ctx: CanvasRenderingContext2D, c: ScratchCtx, src: CanvasImageSource, W: number, H: number, u: number, lay: Evx2Layout, p: NatPhrase, t: number, s: Evx2Settings, color: string, pa: number): void {
  const alpha = pa * (s.echoStrength / 100) * EVX2_ECHO_ALPHA;
  if (alpha <= 0.003) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.clearRect(0, 0, W, H);
  const bb = drawCluster(c, W, H, lay, p, t, s, color, 1, true);
  if (!bb) return;
  const shift = evx2EchoShift(s, p.line, W, H);
  blurredCopy(
    ctx,
    src,
    W,
    H,
    u,
    s,
    { cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, dx: shift.dx, dy: shift.dy, scale: s.echoScale / 100, alpha },
    'evx2-echo'
  );
}

/** The dots intro: three rounded squares, centred, in the text colour. */
function drawDots(c: ScratchCtx, W: number, H: number, p: NatPhrase, t: number, s: Evx2Settings, color: string): void {
  const a = Math.min(wordIn({ start: p.start }, t, 250), phraseAlpha(p, t, 0));
  if (a <= 0.003) return;
  const k = s.textSize / 100;
  const size = EVX2_DOT_SIZE * H * k;
  const gap = EVX2_DOT_GAP * H * k;
  const r = size * EVX2_DOT_RADIUS;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = color;
  for (let i = -1; i <= 1; i++) {
    const x = W / 2 + i * gap - size / 2;
    const y = H / 2 - size / 2;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + size, y, x + size, y + size, r);
    c.arcTo(x + size, y + size, x, y + size, r);
    c.arcTo(x, y + size, x, y, r);
    c.arcTo(x, y, x + size, y, r);
    c.closePath();
    c.fill();
  }
  c.restore();
}

export function renderEvx2Frame(i: Evx2FrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = withResolvedWatermark(evx2Settings(style), style);
  const col = evx2Colors(s);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const bi = beatInvertSettings(style);
  const plan = evx2Plan(lines, s, i.durationSec ?? 0, style, i.beats ?? null);
  const u = evx2Unit(W, H);
  const light = evx2BgLight(plan, t);
  const bg = light ? col.bgLight : col.bgDark;
  const fg = light ? col.textOnLight : col.textOnDark;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pi = evx2PhraseAt(plan, t);
  const p = pi >= 0 ? plan.phrases[pi] : null;
  if (p) {
    const layer = scratchCanvas('evx2-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.clearRect(0, 0, W, H);
    }
    if (p.kind === 'dots') {
      // instrumental beat invert: the picked symbol instead of the three squares
      const gap = bi.enabled && bi.symOn ? instrGapPlan(lines, i.durationSec ?? 0, bi, i.beats ?? null, { every: bi.every, offsetMs: bi.offsetMs, minGap: bi.minGap }).find((g) => p.start >= g.start - 1e-6 && p.end <= g.end + 1e-6) : null;
      if (gap) {
        // the dots screen's own centre (W/2, H/2) at the style's text size (textSize % of its unit)
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
        c.filter = 'none';
        drawGapSymbol(c, W / 2, H / 2, u * (s.textSize / 100), gapStateFromFlips(gap, plan.flips, t), t, bi, fg);
        c.restore();
        if (layer) ctx.drawImage(layer.canvas, 0, 0);
      } else if (layer) {
        drawDots(c, W, H, p, t, s, fg);
        const pa = phraseAlpha(p, t, 0);
        if (s.echo && s.echoStrength > 0) {
          const k = s.echoShift / 100;
          blurredCopy(
            ctx,
            layer.canvas as CanvasImageSource,
            W,
            H,
            u,
            s,
            { cx: W / 2, cy: H / 2, dx: EVX2_DOT_ECHO.dx * W * k, dy: EVX2_DOT_ECHO.dy * H * k, scale: EVX2_DOT_ECHO.scale, alpha: pa * (s.echoStrength / 100) * EVX2_DOT_ECHO.alpha },
            'evx2-dots-echo'
          );
        }
        ctx.drawImage(layer.canvas, 0, 0);
      } else drawDots(c, W, H, p, t, s, fg);
    } else {
      const lay = getLayout(pi, p, c, W, H, u, s, style);
      const pa = phraseAlpha(p, t, 0);
      if (layer && s.echo && s.echoStrength > 0) drawEchoes(ctx, layer.ctx, layer.canvas as CanvasImageSource, W, H, u, lay, p, t, s, fg, pa);
      if (layer) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.clearRect(0, 0, W, H);
      }
      drawCluster(c, W, H, lay, p, t, s, fg, pa);
      if (layer) ctx.drawImage(layer.canvas, 0, 0);
    }
  }
  drawVignette(ctx, W, H, s.vignette);
  ctx.restore();
}

/** Word boxes of a phrase layout (tests). */
export type { Evx2Box };
