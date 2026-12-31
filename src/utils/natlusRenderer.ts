/**
 * natlusmd v1 renderer: scattered word clusters in Arial Narrow on a two-colour background that
 * flips every phrase, words fading in one by one, the cluster drifting / leaning on a slow plane,
 * blurred echo copies of the cluster at the frame edges (depth of field), "..." in gaps, and a
 * small "@natlusmd" handle next to the words. Timing and layout come from natlusStyle.ts (pure).
 */
import { syllableTimingKey } from './syllableTiming';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { drawGrain, newCanvas, scratchCanvas, type ScratchCtx } from './scratchCanvas';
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
  entryAlpha,
  entryOffset,
  smoothEntryOffset,
  glideDistance,
  natWordMotions,
  natConverge,
  natConvergeLeft,
  natSyllableDelay,
  syllableSplit,
  type NatLayout,
  type NatPhrase,
  type NatWordMotion,
  type NatPlan,
  type NatlusSettings,
} from './natlusStyle';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import { beatInvertSettings, drawGapSymbol, gapStateFromFlips, instrGapPlan, styleLyricFlipAt, type BeatInvertSettings } from './beatInvert';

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
  /** Song beats (seconds) for the instrumental beat invert. */
  beats?: readonly number[] | null;
}

// ---- caches ----------------------------------------------------------------------------------------

const planCache = new WeakMap<LyricLine[], { key: string; plan: NatPlan }>();
const layoutCache = new WeakMap<NatPlan, Map<string, NatLayout>>();

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) {
    sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
    // word times: the plan's syllable flips follow them
    for (const w of l?.words ?? []) sig += `,${w?.start}:${w?.sungEnd ?? w?.end}`;
  }
  return sig;
}

let lastPlan: { key: string; plan: NatPlan } | null = null;

export function natlusPlan(lines: LyricLine[], s: NatlusSettings, durationSec: number, bi: BeatInvertSettings | null = null, beats: readonly number[] | null = null): NatPlan {
  const bk = bi && bi.enabled ? [bi.symOn, bi.beatOn ? 1 : 0, bi.every, bi.offsetMs, bi.minGap, beats && beats.length ? `${beats.length}:${beats[0]}:${beats[beats.length - 1]}` : 'grid'].join(',') : '-';
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, s.flipLeadMs, s.autoInvert, s.invertBy, s.syllables, s.syllables ? syllableTimingKey() : '', Math.round(durationSec * 10), bk].join('/');
  const hit = planCache.get(lines);
  if (hit && hit.key === key) return hit.plan;
  // the renderer gets a new display-lines array every frame: reuse the last plan when its content
  // matches, so the plan (and the cluster layouts cached on it) are built once, not every frame
  const plan = lastPlan && lastPlan.key === key ? lastPlan.plan : buildNatPlan(lines, bi && bi.enabled ? { ...s, beatInvert: bi, beats } : s, durationSec);
  lastPlan = { key, plan };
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

const motionCache = new WeakMap<NatLayout, { key: string; m: NatWordMotion[] }>();

function motionsFor(lay: NatLayout, s: NatlusSettings, line: number): NatWordMotion[] {
  const key = `${s.seed}|${s.drift}|${line}`;
  const hit = motionCache.get(lay);
  if (hit && hit.key === key) return hit.m;
  const m = natWordMotions(s.seed, line, lay.rows, s.drift);
  motionCache.set(lay, { key, m });
  return m;
}

// ---- word sprites -------------------------------------------------------------------------------
// Each word is drawn once into a small bitmap and then blitted with drawImage at sub-pixel positions.
// fillText snaps glyphs to whole device pixels on many phones, so a word gliding at ~12 px/s stepped
// one pixel at a time (the "laggy, low quality" slide); a bitmap blit is filtered, so it moves smoothly.

interface Sprite {
  canvas: CanvasImageSource;
  /** Offset of the text origin (left, baseline) inside the sprite, in sprite px. */
  ox: number;
  oy: number;
  w: number;
  h: number;
  /** Sprite px per layout px. */
  k: number;
}

const spriteCache = new Map<string, Sprite>();

const makeCanvas = newCanvas;

function wordSprite(text: string, px: number, stack: string, color: string, k: number): Sprite | null {
  const key = `${stack}|${px.toFixed(2)}|${k.toFixed(3)}|${color}|${text}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;
  if (spriteCache.size > 360) spriteCache.clear();
  const fpx = px * k;
  const probe = makeCanvas(4, 4);
  const pc = probe ? (probe.getContext('2d') as ScratchCtx | null) : null;
  if (!pc) return null;
  pc.font = `400 ${fpx.toFixed(2)}px ${stack}`;
  const tw = pc.measureText(text).width;
  const pad = Math.ceil(fpx * 0.12) + 2;
  const w = Math.ceil(tw + pad * 2);
  const h = Math.ceil(fpx * 1.25 + pad * 2);
  const cv = makeCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  const oy = pad + fpx * 0.95;
  c.font = `400 ${fpx.toFixed(2)}px ${stack}`;
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(text, pad, oy);
  const sp: Sprite = { canvas: cv as CanvasImageSource, ox: pad, oy, w, h, k };
  spriteCache.set(key, sp);
  return sp;
}

function blit(c: ScratchCtx, sp: Sprite | null, x: number, y: number, fallback: () => void): void {
  if (!sp) {
    fallback();
    return;
  }
  c.drawImage(sp.canvas, x - sp.ox / sp.k, y - sp.oy / sp.k, sp.w / sp.k, sp.h / sp.k);
}

function drawCluster(c: ScratchCtx, lay: NatLayout, p: NatPhrase, t: number, u: number, s: NatlusSettings, style: LyricStyleConfig, color: string, alpha: number): void {
  const mo = planeMotion(s, p.line, t - p.start);
  const k = u / 720;
  const stack = fontStack(style);
  const motions = motionsFor(lay, s, p.line);
  const slideAmt = s.entry === 'fade' ? 0 : Math.min(2, Math.max(0.35, s.drift / 100));
  const smooth = s.entry !== 'strobe';
  const converge = s.motion === 'converge';
  c.save();
  c.translate(lay.cx + mo.dx * k, lay.cy + mo.dy * k);
  c.transform(1, 0, mo.shear, 1, 0, 0);
  c.scale(lay.fit * mo.scale, lay.fit * mo.scale);
  c.translate(-lay.bx, -lay.by);
  {
    // TikTok watermark: under the cluster's first row, on the cluster's left edge (plane motion applied)
    let left = Infinity;
    let base = -Infinity;
    let px0 = 0;
    const tb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const b of lay.boxes) {
      if (b.word < 0) continue;
      left = Math.min(left, b.x);
      tb.x0 = Math.min(tb.x0, b.x);
      tb.x1 = Math.max(tb.x1, b.x + b.w);
      tb.y0 = Math.min(tb.y0, b.y - b.asc);
      tb.y1 = Math.max(tb.y1, b.y + b.desc);
      if (b.row === 0) {
        base = Math.max(base, b.y);
        px0 = Math.max(px0, b.px);
      }
    }
    if (Number.isFinite(left) && Number.isFinite(base) && px0 > 0) noteTikTokAnchor(c, { x: left, y: base, cap: px0 * 0.716, screen: p.line, start: p.start, end: p.end, box: tb });
  }
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.imageSmoothingEnabled = true;
  // layout px -> 720 p px (motion is specified at 720 p, the cluster is drawn scaled by fit)
  const toLay = k / Math.max(1e-6, lay.fit);
  // sprites are rasterised at the device size of the word (fit applied), so they stay crisp
  const sk = Math.max(0.05, lay.fit * mo.scale);
  for (const b of lay.boxes) {
    const wi = b.word >= 0 ? b.word : lay.wmWith;
    const w = wi >= 0 ? p.words[wi] : null;
    if (!w) continue;
    const mi = b.word >= 0 ? b.word : lay.wmAnchor >= 0 ? lay.wmAnchor : wi;
    const m = motions[Math.min(motions.length - 1, Math.max(0, mi))];
    const age = t - w.start;
    if (age < 0) continue;
    const a = entryAlpha(s.entry, m ? m.strobe : 0, age, s.fadeMs) * alpha;
    if (a <= 0.003) continue;
    // glide since the word came in + the slide out from behind its edge
    const extent = ((m && m.ux !== 0 ? b.w : b.asc + b.desc) * lay.fit) / k;
    const entry = smooth ? smoothEntryOffset(age, slideAmt) : entryOffset(extent, age, slideAmt);
    let ox: number;
    let oy: number;
    let glide = 0;
    if (converge) {
      // v4: its own direction, settling into its spot for as long as the phrase is up
      const cv = natConverge(s.seed, p.line, mi, b.x + b.w / 2 - lay.bx, b.y - b.asc / 2 - lay.by, s.drift);
      const left = natConvergeLeft(age, p.end - w.start);
      // the smooth entry adds a short extra slide along the same path
      const back = cv.dist * left - (smooth ? entry : 0);
      ox = -cv.ux * back * toLay;
      oy = -cv.uy * back * toLay;
    } else {
      glide = m ? glideDistance(m.speed, age) : 0;
      const along = m ? glide + entry : 0;
      ox = m ? m.ux * along * toLay : 0;
      oy = m ? m.uy * along * toLay : 0;
    }
    c.font = `400 ${b.px.toFixed(2)}px ${stack}`;
    // strobe entry: the word slides out from behind an invisible edge (clipped); the smooth entry
    // just eases in with its fade, nothing is cut off
    const behind = m && !smooth && !converge ? -entry * toLay : 0;
    const clip = behind > 0.25 && m;
    if (clip) {
      const gx = m.ux * glide * toLay;
      const gy = m.uy * glide * toLay;
      const pad = b.px * 2;
      let x0 = b.x + gx - pad;
      let x1 = b.x + b.w + gx + pad;
      let y0 = b.y - b.asc + gy - pad;
      let y1 = b.y + b.desc + gy + pad;
      if (m.ux > 0) x0 = b.x + gx;
      else if (m.ux < 0) x1 = b.x + b.w + gx;
      else if (m.uy > 0) y0 = b.y - b.asc + gy;
      else y1 = b.y + b.desc + gy;
      c.save();
      c.beginPath();
      c.rect(x0, y0, x1 - x0, y1 - y0);
      c.clip();
    }
    const delay = b.word >= 0 && s.syllables ? natSyllableDelay(b.text, w.start, w.end) : -1;
    const split = delay > 0 ? syllableSplit(b.text, w.end - w.start) : 0;
    const age2 = age - delay;
    if (split > 0 && age2 < 0.35) {
      const chars = Array.from(b.text);
      const head = chars.slice(0, split).join('');
      c.globalAlpha = a;
      blit(c, wordSprite(head, b.px, stack, color, sk), b.x + ox, b.y + oy, () => c.fillText(head, b.x + ox, b.y + oy));
      if (age2 >= 0) {
        const a2 = entryAlpha(s.entry === 'strobe' ? 'strobe' : s.entry, 0, age2, s.fadeMs) * alpha;
        if (a2 > 0.003) {
          const tail = chars.slice(split).join('');
          const hx = b.x + ox + c.measureText(head).width;
          c.globalAlpha = a2;
          blit(c, wordSprite(tail, b.px, stack, color, sk), hx, b.y + oy, () => c.fillText(tail, hx, b.y + oy));
        }
      }
    } else {
      c.globalAlpha = a;
      blit(c, wordSprite(b.text, b.px, stack, color, sk), b.x + ox, b.y + oy, () => c.fillText(b.text, b.x + ox, b.y + oy));
    }
    if (clip) c.restore();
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
  const s = withResolvedWatermark(natlusSettings(style), style);
  const col = natlusColors(s);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const bi = beatInvertSettings(style);
  const plan = natlusPlan(lines, s, i.durationSec ?? 0, bi, i.beats ?? null);
  const u = natUnit(W, H);
  const pi = natPhraseAt(plan, t);
  const p = pi >= 0 ? plan.phrases[pi] : null;
  let light = natBgLight(plan, t);
  // Flip on lyrics (beatInvert lyricMode): every line or every word
  if (p && p.kind !== 'dots' && bi.lyricMode !== 'off') {
    const lf = styleLyricFlipAt(style, lines, t);
    if (lf) light = lf.parity ? !plan.startLight : plan.startLight;
  }
  const bg = light ? col.bgLight : col.bgDark;
  const fg = light ? col.textOnLight : col.textOnDark;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  if (p) {
    const layer = scratchCanvas('natlus-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.clearRect(0, 0, W, H);
    }
    if (p.kind === 'dots') {
      // instrumental beat invert: the picked symbol (music notes, "..." or one of 18) with its
      // entrance animation and beat pulse instead of the three dots; no beats = the dots as before
      const gap = bi.enabled ? instrGapPlan(lines, i.durationSec ?? 0, bi, i.beats ?? null, { every: bi.every, offsetMs: bi.offsetMs, minGap: bi.minGap, beatOn: bi.beatOn }).find((g) => p.start >= g.start - 1e-6 && p.end <= g.end + 1e-6) : null;
      if (bi.symOn && gap) {
        // the dots screen's own centre (W/2, H/2) at the style's text size (textSize % of its unit)
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
        c.filter = 'none';
        drawGapSymbol(c, W / 2, H / 2, u * (s.textSize / 100), gapStateFromFlips(gap, plan.flips, t), t, bi, fg);
        c.restore();
      } else drawDots(c, W, H, u, p, t, s, fg);
    } else {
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
      // a full-frame blur filter is costly on phones: the softness is an export finish only
      const soft = i.exporting ? (s.softness / 100) * 0.9 * (u / 720) : 0;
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
  drawGrain(ctx, W, H, u, t, s.grain, s.seed);
  ctx.restore();
}
