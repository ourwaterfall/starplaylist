/**
 * evxlyrics v1 renderer: tight packed clusters of bold condensed words that build word by word on a
 * two-colour background flipping on phrases (and on a word inside long ones), a camera that glides (or cuts) as words land, a plane
 * turned in real perspective, big blurred echoes at the edges and a vignette (no grain). Timing and layout come from evxStyle.ts (pure).
 *
 * Words are drawn as cached bitmaps blitted at sub-pixel positions (smooth motion even where canvas
 * text snaps to whole pixels).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { newCanvas, scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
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
  evxProject,
  EVX_FOCAL,
  evxUnit,
  evxWordVis,
  evxFlickers,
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
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, s.flipLeadMs, s.midFlipSec, Math.round(durationSec * 10)].join('/');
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
  const cam = evxCamera(lay, starts, t, s.camera, s.cameraMode, s.seed, p.line);
  const age = t - p.start;
  const scale = cam.fit * evxPush(age, s.pushIn);
  const base = evxTilt(s.seed, p.line, age, s.tilt);
  const tilt = { yaw: base.yaw + cam.yaw, pitch: base.pitch + cam.pitch, roll: base.roll };
  const flat = tilt.yaw === 0 && tilt.pitch === 0 && tilt.roll === 0;
  const focal = EVX_FOCAL * Math.max(W, H);
  // layout px -> screen px (perspective about the frame centre)
  const proj = (x: number, y: number): [number, number] => {
    const px = (x - cam.cx) * scale;
    const py = (y - cam.cy) * scale;
    if (flat) return [W / 2 + px, H / 2 + py];
    const [qx, qy] = evxProject(tilt, focal, px, py);
    return [W / 2 + qx, H / 2 + qy];
  };
  c.imageSmoothingEnabled = true;
  const draw = (box: { text: string; px: number; x: number; y: number; w: number; asc: number }, start: number, weight = WEIGHT, flick = false) => {
    const k = evxWordVis(start, t, s.fadeMs, flick);
    if (k <= 0.003) return;
    const sp = sprite(box.text, box.px, stack, color, scale, weight);
    if (!sp) return;
    // words land in place at full size (no slide / settle); only the camera moves
    const z = 1;
    const mx = box.x + box.w / 2;
    const my = box.y - box.asc / 2;
    // sprite rect in layout px
    const lw = sp.w / sp.k;
    const lh = sp.h / sp.k;
    const lx0 = mx + (box.x - sp.ox / sp.k - mx) * z;
    const ly0 = my + (box.y - sp.oy / sp.k - my) * z;
    const zw = lw * z;
    const zh = lh * z;
    // vertical strips, each with its own affine, so the word follows the perspective (near side bigger)
    const n = flat ? 1 : Math.min(16, Math.max(2, Math.ceil((zw * scale) / 36)));
    const strips = (shift: number) => {
      for (let i = 0; i < n; i++) {
        const sx0 = (sp.w * i) / n;
        const sx1 = (sp.w * (i + 1)) / n;
        const ux0 = lx0 + shift + (zw * i) / n;
        const ux1 = lx0 + shift + (zw * (i + 1)) / n;
        const o = proj(ux0, ly0);
        const ex = proj(ux1, ly0);
        const ey = proj(ux0, ly0 + zh);
        const sw = sx1 - sx0;
        // overlap strips by a hair so no seam shows between them
        const pad = i < n - 1 ? 0.6 : 0;
        c.setTransform((ex[0] - o[0]) / sw, (ex[1] - o[1]) / sw, (ey[0] - o[0]) / sp.h, (ey[1] - o[1]) / sp.h, o[0], o[1]);
        c.drawImage(sp.canvas, sx0, 0, Math.min(sp.w - sx0, sw + pad), sp.h, 0, 0, Math.min(sp.w - sx0, sw + pad), sp.h);
      }
    };
    // the flicker's dim frames are a soft, slightly doubled image (as in the reference), not a hard blink
    const dim = flick && k > 0.05 && k < 0.9;
    if (dim) {
      const dx = (W * 0.005) / Math.max(1e-6, scale);
      c.globalAlpha = k * alpha * 0.3;
      strips(-dx);
      strips(dx);
      c.globalAlpha = k * alpha * 0.75;
      strips(0);
    } else {
      c.globalAlpha = k * alpha;
      strips(0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  };
  for (const box of lay.boxes) {
    const w = p.words[box.word];
    if (w) draw(box, w.start, WEIGHT, evxFlickers(s, p.line, box.word));
  }
  if (lay.wm && lay.wmWith >= 0 && p.words[lay.wmWith]) draw(lay.wm, p.words[lay.wmWith].start, 400);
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
  ctx.restore();
}
