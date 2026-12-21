/**
 * evxlyrics v1 renderer: tight packed clusters of bold condensed words that build word by word on a
 * two-colour background flipping every phrase, the block gliding to stay centred, a turned 3D plane,
 * big blurred echoes at the edges, a vignette and grain. Timing and layout come from evxStyle.ts (pure).
 *
 * Words are drawn as cached bitmaps blitted at sub-pixel positions (smooth motion even where canvas
 * text snaps to whole pixels).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { drawGrain, newCanvas, scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
import { NAT_DOT_GAP, NAT_DOT_R, phraseAlpha, wordIn, type NatPhrase, type NatPlan } from './natlusStyle';
import {
  EVX_ECHO_A,
  EVX_ECHO_B,
  EVX_ECHO_BLUR,
  EVX_ECHO_SCALE,
  buildEvxPlan,
  evxBgLight,
  evxCamera,
  evxColors,
  evxPhraseAt,
  evxPush,
  evxSettings,
  evxTilt,
  evxTiltMatrix,
  evxUnit,
  evxWordIn,
  layoutEvx,
  type EvxLayout,
  type EvxSettings,
} from './evxStyle';

export interface EvxFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

const WEIGHT = 700;
const TRACK_EM = -0.025;

// ---- caches ----------------------------------------------------------------------------------------

let lastPlan: { key: string; plan: NatPlan } | null = null;

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return sig;
}

export function evxPlan(lines: LyricLine[], s: EvxSettings, durationSec: number): NatPlan {
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, s.flipLeadMs, Math.round(durationSec * 10)].join('/');
  if (lastPlan && lastPlan.key === key) return lastPlan.plan;
  const plan = buildEvxPlan(lines, s, durationSec);
  lastPlan = { key, plan };
  return plan;
}

const layoutCache = new Map<string, EvxLayout>();

function fontStack(style: LyricStyleConfig): string {
  return formatCanvasFontStack('Arial Narrow', style.customFontFamily);
}

function shownWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function getLayout(pi: number, p: NatPhrase, c: ScratchCtx, W: number, H: number, u: number, s: EvxSettings, style: LyricStyleConfig): EvxLayout {
  const stack = fontStack(style);
  const words = p.words.map((w) => shownWord(w.text, style));
  const key = [pi, p.line, W, H, s.textSize, s.spacing, s.sizeMix, s.seed, s.wmText, s.wmChance, s.wmSize, stack, words.join(' ')].join('|');
  const hit = layoutCache.get(key);
  if (hit) return hit;
  if (layoutCache.size > 400) layoutCache.clear();
  const measure = (text: string, px: number) => {
    c.font = `${WEIGHT} ${px.toFixed(2)}px ${stack}`;
    const ok = setLetterSpacing(c, TRACK_EM * px);
    const w = c.measureText(text).width;
    if (ok) setLetterSpacing(c, 0);
    return Math.max(1, ok ? w - TRACK_EM * px : w);
  };
  const lay = layoutEvx(words, { W, H, u, s, line: p.line, measure });
  layoutCache.set(key, lay);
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

function sprite(text: string, px: number, stack: string, color: string, k: number, weight = WEIGHT): Sprite | null {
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
  setLetterSpacing(pc, TRACK_EM * fpx);
  const tw = pc.measureText(text).width;
  const pad = Math.ceil(fpx * 0.12) + 2;
  const w = Math.ceil(tw + pad * 2);
  const h = Math.ceil(fpx * 1.25 + pad * 2);
  const cv = newCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  const oy = pad + fpx * 0.95;
  c.font = `${weight} ${fpx.toFixed(2)}px ${stack}`;
  setLetterSpacing(c, TRACK_EM * fpx);
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(text, pad, oy);
  const sp: Sprite = { canvas: cv as CanvasImageSource, ox: pad, oy, w, h, k: kq };
  sprites.set(key, sp);
  return sp;
}

// ---- drawing ----------------------------------------------------------------------------------------

function drawCluster(c: ScratchCtx, W: number, H: number, lay: EvxLayout, p: NatPhrase, t: number, s: EvxSettings, style: LyricStyleConfig, color: string, alpha: number): void {
  const stack = fontStack(style);
  const starts = p.words.map((w) => w.start);
  const cam = evxCamera(lay, starts, t, s.camera);
  const age = t - p.start;
  const scale = cam.fit * evxPush(age, s.pushIn);
  const [a, b, cc, d] = evxTiltMatrix(evxTilt(s.seed, p.line, age, s.tilt));
  c.save();
  c.translate(W / 2, H / 2);
  c.transform(a, b, cc, d, 0, 0);
  c.scale(scale, scale);
  c.translate(-cam.cx, -cam.cy);
  c.imageSmoothingEnabled = true;
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  const draw = (box: { text: string; px: number; x: number; y: number; w: number; asc: number }, start: number, weight = WEIGHT) => {
    const k = evxWordIn(start, t, s.fadeMs);
    if (k <= 0.003) return;
    c.globalAlpha = k * alpha;
    // a word settles from 94 % to full size about its centre while it fades in
    const z = 0.94 + 0.06 * k;
    const mx = box.x + box.w / 2;
    const my = box.y - box.asc / 2;
    const sp = sprite(box.text, box.px, stack, color, scale, weight);
    c.save();
    c.translate(mx, my);
    c.scale(z, z);
    c.translate(-mx, -my);
    if (sp) c.drawImage(sp.canvas, box.x - sp.ox / sp.k, box.y - sp.oy / sp.k, sp.w / sp.k, sp.h / sp.k);
    else {
      c.font = `${weight} ${box.px.toFixed(2)}px ${stack}`;
      c.fillText(box.text, box.x, box.y);
    }
    c.restore();
  };
  for (const box of lay.boxes) {
    const w = p.words[box.word];
    if (w) draw(box, w.start);
  }
  if (lay.wm && lay.wmWith >= 0 && p.words[lay.wmWith]) draw(lay.wm, p.words[lay.wmWith].start, 400);
  c.restore();
  c.globalAlpha = 1;
}

function drawDots(c: ScratchCtx, W: number, H: number, u: number, p: NatPhrase, t: number, s: EvxSettings, color: string): void {
  const a = Math.min(wordIn({ start: p.start }, t, 250), phraseAlpha(p, t, 0));
  if (a <= 0.003) return;
  const k = (u / 720) * (s.textSize / 100) * 1.1;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = color;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.arc(W / 2 + i * NAT_DOT_GAP * 0.62 * k, H * 0.5, NAT_DOT_R * 1.1 * k, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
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

export function renderEvxFrame(i: EvxFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = evxSettings(style);
  const col = evxColors(s);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const plan = evxPlan(lines, s, i.durationSec ?? 0);
  const u = evxUnit(W, H);
  const light = evxBgLight(plan, t);
  const bg = light ? col.bgLight : col.bgDark;
  const fg = light ? col.textOnLight : col.textOnDark;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pi = evxPhraseAt(plan, t);
  const p = pi >= 0 ? plan.phrases[pi] : null;
  if (p) {
    const layer = scratchCanvas('evx-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.clearRect(0, 0, W, H);
    }
    if (p.kind === 'dots') drawDots(c, W, H, u, p, t, s, fg);
    else {
      const lay = getLayout(pi, p, c, W, H, u, s, style);
      drawCluster(c, W, H, lay, p, t, s, style, fg, phraseAlpha(p, t, 0));
    }
    if (layer) {
      if (s.echo && s.echoStrength > 0) {
        const q = 4;
        const small = scratchCanvas('evx-echo', Math.ceil(W / q), Math.ceil(H / q));
        if (small) {
          const e = small.ctx;
          e.setTransform(1, 0, 0, 1, 0, 0);
          e.clearRect(0, 0, small.canvas.width, small.canvas.height);
          const blur = (EVX_ECHO_BLUR * (s.echoBlur / 100) * (u / 720)) / q;
          e.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
          e.drawImage(layer.canvas, 0, 0, W, H, 0, 0, small.canvas.width, small.canvas.height);
          e.filter = 'none';
          ctx.globalAlpha = (s.echoStrength / 100) * 0.55;
          const sc = EVX_ECHO_SCALE;
          for (const o of [EVX_ECHO_A, EVX_ECHO_B]) {
            const dw = W * sc;
            const dh = H * sc;
            ctx.drawImage(small.canvas, W / 2 - dw / 2 + o.x * W, H / 2 - dh / 2 + o.y * H, dw, dh);
          }
          ctx.globalAlpha = 1;
        }
      }
      ctx.drawImage(layer.canvas, 0, 0);
    }
  }
  drawVignette(ctx, W, H, s.vignette);
  drawGrain(ctx, W, H, u, t, s.grain, s.seed);
  ctx.restore();
}
