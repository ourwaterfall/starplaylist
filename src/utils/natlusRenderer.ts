/**
 * natlusmd v1 renderer: scattered word clusters in Arial Narrow on a two-colour background that
 * flips every phrase, words fading in one by one, the cluster drifting / leaning on a slow plane,
 * blurred echo copies of the cluster at the frame edges (depth of field), "..." in gaps, and a
 * small "@natlusmd" handle next to the words. Timing and layout come from natlusStyle.ts (pure).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { scratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  NAT_DOT_GAP,
  NAT_DOT_R,
  NAT_ECHO_A,
  NAT_ECHO_B,
  NAT_ECHO_BLUR,
  buildNatPlan,
  layoutCluster,
  natBgLight,
  natlusColors,
  natFlicker,
  natPhraseAt,
  natUnit,
  natlusSettings,
  phraseAlpha,
  planeMotion,
  wordIn,
  type NatLayout,
  type NatPhrase,
  type NatPlan,
  type NatlusSettings,
} from './natlusStyle';

export interface NatlusFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric time (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

// ---- caches ----------------------------------------------------------------------------------------

const planCache = new WeakMap<LyricLine[], { key: string; plan: NatPlan }>();
const layoutCache = new WeakMap<NatPlan, Map<string, NatLayout>>();

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return sig;
}

export function natlusPlan(lines: LyricLine[], s: NatlusSettings, durationSec: number): NatPlan {
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, Math.round(durationSec * 10)].join('/');
  const hit = planCache.get(lines);
  if (hit && hit.key === key) return hit.plan;
  const plan = buildNatPlan(lines, s, durationSec);
  planCache.set(lines, { key, plan });
  return plan;
}

function fontStack(style: LyricStyleConfig): string {
  return formatCanvasFontStack('Arial Narrow', style.customFontFamily);
}

function shownWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function getLayout(plan: NatPlan, pi: number, p: NatPhrase, c: ScratchCtx, W: number, H: number, u: number, s: NatlusSettings, style: LyricStyleConfig): NatLayout {
  let m = layoutCache.get(plan);
  if (!m) layoutCache.set(plan, (m = new Map()));
  const stack = fontStack(style);
  const words = p.words.map((w) => shownWord(w.text, style));
  const key = [pi, W, H, s.textSize, s.spread, s.seed, s.wmText, s.wmChance, s.wmSize, stack, style.textCase, words.join(' ')].join('|');
  const hit = m.get(key);
  if (hit) return hit;
  if (m.size > 400) m.clear();
  const measure = (text: string, px: number) => {
    c.font = `400 ${px.toFixed(2)}px ${stack}`;
    return c.measureText(text).width;
  };
  const lay = layoutCluster(words, { W, H, u, s, line: p.line, measure });
  m.set(key, lay);
  return lay;
}

// ---- drawing ------------------------------------------------------------------------------------------

function drawCluster(c: ScratchCtx, lay: NatLayout, p: NatPhrase, t: number, u: number, s: NatlusSettings, style: LyricStyleConfig, color: string, alpha: number): void {
  const mo = planeMotion(s, p.line, t - p.start);
  const k = u / 720;
  const stack = fontStack(style);
  c.save();
  c.translate(lay.cx + mo.dx * k, lay.cy + mo.dy * k);
  c.transform(1, 0, mo.shear, 1, 0, 0);
  c.scale(lay.fit * mo.scale, lay.fit * mo.scale);
  c.translate(-lay.bx, -lay.by);
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  for (const b of lay.boxes) {
    const w = b.word >= 0 ? p.words[b.word] : lay.wmWith >= 0 ? p.words[lay.wmWith] : null;
    if (!w) continue;
    const a = wordIn(w, t, s.fadeMs) * alpha;
    if (a <= 0.003) continue;
    c.globalAlpha = a;
    c.font = `400 ${b.px.toFixed(2)}px ${stack}`;
    const blur = (1 - a / Math.max(0.001, alpha)) * 6 * k;
    const settle = 1 + 0.06 * (1 - a / Math.max(0.001, alpha));
    if (blur > 0.25) c.filter = `blur(${blur.toFixed(2)}px)`;
    if (settle !== 1) {
      const cx = b.x + b.w / 2;
      const cy = b.y - b.asc / 2;
      c.save();
      c.translate(cx, cy);
      c.scale(settle, settle);
      c.fillText(b.text, -b.w / 2, b.asc / 2);
      c.restore();
    } else c.fillText(b.text, b.x, b.y);
    if (blur > 0.25) c.filter = 'none';
  }
  c.restore();
  c.globalAlpha = 1;
}

function drawDots(c: ScratchCtx, W: number, H: number, u: number, p: NatPhrase, t: number, s: NatlusSettings, color: string): void {
  const a = Math.min(wordIn({ start: p.start }, t, 300), phraseAlpha(p, t, s.outMs));
  if (a <= 0.003) return;
  const k = (u / 720) * (s.textSize / 100);
  c.save();
  c.globalAlpha = a;
  c.fillStyle = color;
  for (let d = -1; d <= 1; d++) {
    c.beginPath();
    c.arc(W / 2 + d * NAT_DOT_GAP * k, H * 0.5, NAT_DOT_R * k, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export function renderNatlusFrame(i: NatlusFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = natlusSettings(style);
  const col = natlusColors(s);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const plan = natlusPlan(lines, s, i.durationSec ?? 0);
  const u = natUnit(W, H);
  const light = natBgLight(plan, t);
  const bg = light ? col.bgLight : col.bgDark;
  const fg = light ? col.textOnLight : col.textOnDark;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pi = natPhraseAt(plan, t);
  const p = pi >= 0 ? plan.phrases[pi] : null;
  if (p) {
    const layer = scratchCanvas('natlus-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.clearRect(0, 0, W, H);
    }
    if (p.kind === 'dots') drawDots(c, W, H, u, p, t, s, fg);
    else {
      const lay = getLayout(plan, pi, p, c, W, H, u, s, style);
      drawCluster(c, lay, p, t, u, s, style, fg, phraseAlpha(p, t, s.outMs));
    }
    if (layer) {
      // echo copies (blurred, behind), then the sharp cluster
      if (s.echo && s.echoStrength > 0) {
        const q = 4;
        const small = scratchCanvas('natlus-echo', Math.ceil(W / q), Math.ceil(H / q));
        if (small) {
          const e = small.ctx;
          e.setTransform(1, 0, 0, 1, 0, 0);
          e.clearRect(0, 0, small.canvas.width, small.canvas.height);
          const blur = (NAT_ECHO_BLUR * (s.echoBlur / 100) * (u / 720)) / q;
          e.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
          e.drawImage(layer.canvas, 0, 0, W, H, 0, 0, small.canvas.width, small.canvas.height);
          e.filter = 'none';
          ctx.globalAlpha = s.echoStrength / 100;
          for (const o of [NAT_ECHO_A, NAT_ECHO_B]) ctx.drawImage(small.canvas, o.x * W, o.y * H, W, H);
          ctx.globalAlpha = 1;
        }
      }
      const soft = (s.softness / 100) * 0.9 * (u / 720);
      if (soft > 0.2) ctx.filter = `blur(${soft.toFixed(2)}px)`;
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.filter = 'none';
    }
  }

  const f = natFlicker(s.seed, t, s.flicker);
  if (Math.abs(f) > 0.002) {
    ctx.globalAlpha = Math.abs(f);
    ctx.fillStyle = f > 0 ? '#FFFFFF' : '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
