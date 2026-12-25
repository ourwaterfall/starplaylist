/**
 * liquid text v1 renderer (rules and measurements in liquidTextV1Style.ts).
 *
 * Per frame: one bg fill; the HUD as two cached quarter-size layers (this slot and the next, cross-faded,
 * drifting), each one scaled drawImage, so it is soft like the reference; the words as cached sprites
 * (front with its glow baked in, the giant echo from a half-size sprite drawn 2x, which also softens
 * it); the melt as the word sprite stretched down from its cap top plus four copies of its bottom
 * rows stretched into long streaks (the glyph stems become the liquid runs, so it costs four drawImage
 * per word, no per-pixel work); the exit as a few offset copies. A pure function of the lyric clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { measureAdvance, capOf, textSprite, type TextSprite } from './textSpriteCache';
import { withResolvedWatermark } from './watermarkCreator';
import {
  LIQUID_HUD_STACK,
  liquidTextV1Settings,
  liquidV1Colors,
  liquidV1IsAccent,
  liquidV1LineAt,
  liquidV1Melt,
  liquidV1Rows,
  liquidV1Stack,
  type LiquidTextV1Settings,
} from './liquidTextV1Style';

export interface LiquidTextV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

const REF_CAP = 0.045;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
function rand(seed: number, i: number): number {
  let x = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function clean(text: string, style: LyricStyleConfig): string {
  const t = style.blurProfanity === false ? text : text.split(/(\s+)/).map((w) => (shouldBlurLyricWord(w, true) ? maskCurseWord(w) : w)).join('');
  return t.toUpperCase();
}

// ---- HUD -------------------------------------------------------------------------------------------

const hudCache = new Map<string, ScratchCanvas | null>();

/** One HUD layout (third size): digits, number strings, brackets, chevrons, rules, edge glows. */
function hudLayer(W: number, H: number, slot: number, seed: number, color: string, glow: number): ScratchCanvas | null {
  const w = Math.max(16, Math.round(W / 4));
  const h = Math.max(16, Math.round(H / 4));
  const key = `${w}x${h}|${slot}|${seed}|${color}|${glow}`;
  const hit = hudCache.get(key);
  if (hit !== undefined) return hit;
  const cv = newCanvas(w, h);
  const c = cv?.getContext('2d') as ScratchCtx | null;
  if (!cv || !c) return null;
  const sd = (seed * 7919 + slot * 104729) >>> 0;
  const r = (i: number) => rand(sd, i);
  c.clearRect(0, 0, w, h);
  c.fillStyle = color;
  c.strokeStyle = color;
  // soft glows hugging the edges (the reference's out-of-focus screens)
  if (glow > 0) {
    for (let i = 0; i < 3; i++) {
      const side = Math.floor(r(i) * 4);
      const gx = side === 0 ? 0 : side === 1 ? w : r(i + 10) * w;
      const gy = side === 2 ? 0 : side === 3 ? h : r(i + 20) * h;
      const gr = Math.min(w, h) * (0.25 + 0.3 * r(i + 30));
      const g = c.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = 0.22 * (glow / 100) * (0.5 + 0.5 * r(i + 40));
      c.fillStyle = g;
      c.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
    }
    c.fillStyle = color;
  }
  // big blurred digits and brackets at the sides
  c.textBaseline = 'alphabetic';
  const bigN = 2 + Math.floor(r(50) * 3);
  for (let i = 0; i < bigN; i++) {
    const right = r(60 + i) < 0.5;
    const px = h * (0.16 + 0.22 * r(70 + i));
    c.globalAlpha = 0.1 + 0.2 * r(80 + i);
    c.font = `400 ${px.toFixed(1)}px ${LIQUID_HUD_STACK}`;
    const ch = r(90 + i) < 0.75 ? String(Math.floor(r(100 + i) * 10)) : r(110 + i) < 0.5 ? '[' : ']';
    const x = right ? w - px * (0.25 + 0.4 * r(120 + i)) : -px * 0.1 + px * 0.3 * r(120 + i);
    c.fillText(ch, x, h * (0.15 + 0.85 * r(130 + i)));
  }
  // small number strings, chevrons and thin rules
  const smallN = 5 + Math.floor(r(140) * 5);
  for (let i = 0; i < smallN; i++) {
    const px = h * (0.016 + 0.012 * r(150 + i));
    c.globalAlpha = 0.3 + 0.4 * r(160 + i);
    c.font = `400 ${px.toFixed(1)}px ${LIQUID_HUD_STACK}`;
    let txt = '';
    const n = 6 + Math.floor(r(170 + i) * 10);
    for (let k = 0; k < n; k++) txt += String(Math.floor(r(1000 + i * 31 + k) * 10));
    const x = r(180 + i) * w * 0.8;
    const y = h * (0.05 + 0.9 * r(190 + i));
    if (r(200 + i) < 0.3) c.fillText('>', x - px, y);
    c.fillText(txt, x, y);
    if (r(210 + i) < 0.45) c.fillRect(x, y + px * 0.4, w * (0.08 + 0.25 * r(220 + i)), Math.max(0.6, px * 0.08));
  }
  // a few long thin vertical rules
  for (let i = 0; i < 2; i++) {
    if (r(230 + i) < 0.4) continue;
    c.globalAlpha = 0.12 + 0.2 * r(240 + i);
    c.fillRect(r(250 + i) * w, 0, Math.max(0.6, w * 0.0025), h);
  }
  c.globalAlpha = 1;
  hudCache.set(key, cv);
  if (hudCache.size > 8) hudCache.delete(hudCache.keys().next().value as string);
  return cv;
}

function drawHud(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, s: LiquidTextV1Settings, color: string): void {
  const every = Math.max(0.2, s.hudEvery);
  const slot = Math.floor(t / every);
  const f = t / every - slot;
  // cross-fade into the next layout over the last 35 % of the slot (never a hard cut)
  const c = smooth((f - 0.65) / 0.35);
  const base = (s.hudOpacity / 100) * 0.9;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  for (const [k, a] of [[slot, 1 - c], [slot + 1, c]] as const) {
    if (a <= 0.01) continue;
    const layer = hudLayer(W, H, k, s.seed, color, s.hudGlow);
    if (!layer) continue;
    // each layout drifts and zooms a touch while it shows
    const age = t - k * every + every;
    const z = 1.02 + 0.015 * age;
    const dx = (rand(s.seed + 3, k) - 0.5) * W * 0.04 + age * W * 0.006 * (rand(s.seed + 4, k) < 0.5 ? -1 : 1);
    ctx.globalAlpha = base * a;
    ctx.drawImage(layer as CanvasImageSource, (W - W * z) / 2 + dx, (H - H * z) / 2, W * z, H * z);
  }
  ctx.restore();
}

// ---- words -----------------------------------------------------------------------------------------

interface WordPos {
  text: string;
  x: number;
  w: number;
  start: number;
}
interface Row {
  words: WordPos[];
  baseline: number;
}

function drawWordSprite(ctx: CanvasRenderingContext2D, sp: TextSprite, x: number, baseline: number, px: number, sy: number, alpha: number): void {
  if (alpha <= 0.004) return;
  const k = px / sp.px;
  const capTop = baseline - sp.cap * k;
  const dTop = capTop - (sp.oy - sp.cap) * k * sy;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sp.canvas as CanvasImageSource, x - sp.ox * k, dTop, sp.w * k, sp.h * k * sy);
}

/** The liquid streaks: the word's bottom rows stretched down three times (long faint, mid, short strong). */
function drawStreaks(ctx: CanvasRenderingContext2D, sp: TextSprite, x: number, baseline: number, px: number, sy: number, len: number, alpha: number): void {
  if (len < 1 || alpha <= 0.004) return;
  const k = px / sp.px;
  const capPx = sp.cap;
  const sliceH = Math.max(1, Math.round(capPx * 0.1));
  const srcY = Math.max(0, Math.round(sp.oy - sliceH - capPx * 0.02));
  const capTop = baseline - sp.cap * k;
  const yStart = capTop + (sp.cap - sliceH - capPx * 0.02) * k * sy;
  const parts: Array<[number, number]> = [
    [1, 0.2],
    [0.72, 0.24],
    [0.46, 0.3],
    [0.24, 0.42],
  ];
  for (const [f, a] of parts) {
    ctx.globalAlpha = alpha * a;
    ctx.drawImage(sp.canvas as CanvasImageSource, 0, srcY, sp.w, sliceH, x - sp.ox * k, yStart, sp.w * k, sliceH * k * sy + len * f);
  }
}

export function renderLiquidTextV1Frame(input: LiquidTextV1FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, style } = input;
  const s = withResolvedWatermark(liquidTextV1Settings(style), style) as LiquidTextV1Settings;
  const col = liquidV1Colors(s);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  if (s.hudOn && s.hudOpacity > 0) drawHud(ctx, W, H, t, s, col.hud);
  const at = liquidV1LineAt(input.lyrics, t, s.smearOn ? s.smearSec : 0);
  if (at) {
    const line = input.lyrics[at.index];
    const exit = at.exit;
    if (exit <= 0 || !s.smearOn) drawLine(ctx, W, H, t, line, at.index, s, col, style, 0, 1);
    else {
      // sideways smear: offset copies spreading out while the line fades
      const spread = W * 0.06 * smooth(exit);
      const fade = 1 - smooth(exit);
      for (const k of [-1, -0.5, 0, 0.5, 1]) drawLine(ctx, W, H, t, line, at.index, s, col, style, spread * k, fade * (k === 0 ? 0.45 : 0.28));
    }
  }
  if (s.wmShow && s.wmText) {
    const px = Math.min(W, H) * 0.022 * (s.wmSize / 100);
    const sp = textSprite({ text: s.wmText, family: liquidV1Stack(s.font), weight: 400, px, color: col.ink, tracking: 0.2, tight: true });
    if (sp) {
      ctx.globalAlpha = 0.55;
      ctx.drawImage(sp.canvas as CanvasImageSource, W / 2 - (measureAdvance(s.wmText, liquidV1Stack(s.font), 400, sp.px, 0.2) / 2) * (px / sp.px) - sp.ox * (px / sp.px), H * 0.93 - sp.oy * (px / sp.px), sp.w * (px / sp.px), sp.h * (px / sp.px));
    }
  }
  ctx.restore();
}

function drawLine(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, line: LyricLine, li: number, s: LiquidTextV1Settings, col: ReturnType<typeof liquidV1Colors>, style: LyricStyleConfig, offX: number, alphaMul: number): void {
  const stack = liquidV1Stack(s.font);
  const words = (line.words && line.words.length ? line.words : [{ text: line.text, start: line.start, end: line.end }]).map((w) => ({ text: clean(w.text, style), start: w.start })).filter((w) => w.text.trim());
  if (!words.length) return;
  const rows = liquidV1Rows(words, s.rowWords);
  const accent = liquidV1IsAccent(li, s);
  const ink = accent ? col.accent : col.ink;
  const echoCol = accent ? col.accentEcho : col.echo;
  const U = Math.min(W, H);
  const capK = capOf(stack, s.fontWeight, 0.7);
  let cap = U * REF_CAP * (s.textSize / 100);
  const tr = s.tracking;
  const rowW = (c: number, ws: typeof words) => {
    const px = c / capK;
    return ws.reduce((a, w, i) => a + measureAdvance(w.text, stack, s.fontWeight, px, tr) + (i ? px * 0.32 : 0), 0);
  };
  const widest = Math.max(...rows.map((r) => rowW(cap, r)));
  if (widest > W * 0.8) cap *= (W * 0.8) / widest;
  const px = cap / capK;
  const pitch = cap * 1.6;
  // seeded small offset per line (the reference's blocks sit a little high / low)
  const cy = H * (0.49 + (rand(s.seed, li) - 0.5) * 0.06);
  const cx = W / 2 + offX;
  const top = cy - ((rows.length - 1) * pitch + cap) / 2;
  const layout: Row[] = rows.map((r, ri) => {
    const w = rowW(cap, r);
    let x = cx - w / 2;
    const out: WordPos[] = [];
    r.forEach((wd, i) => {
      if (i) x += px * 0.32;
      const ww = measureAdvance(wd.text, stack, s.fontWeight, px, tr);
      out.push({ text: wd.text, x, w: ww, start: wd.start });
      x += ww;
    });
    return { words: out, baseline: top + cap + ri * pitch };
  });
  const age = Math.max(0, t - line.start);
  const zoom = 1 + (s.zoom / 100) * age;
  const lastStart = words[words.length - 1].start;
  const melts = s.meltOn === 'all' || (s.meltOn === 'accent' && accent);
  const melt = melts ? liquidV1Melt(lastStart, s, t) : 0;
  const blockCy = top + ((rows.length - 1) * pitch + cap) / 2;

  // the giant faint line behind (half-size sprites drawn 2x: soft like the reference)
  if (s.echoOn && s.echoOpacity > 0) {
    const ek = s.echoScale * zoom;
    const drift = -W * (s.echoDrift / 100) * age;
    const ePitch = pitch * s.echoScale * 0.82 * zoom;
    const eTop = blockCy - ((rows.length - 1) * ePitch) / 2;
    layout.forEach((r, ri) => {
      const rowStart = r.words[0].x;
      const rowEnd = r.words[r.words.length - 1].x + r.words[r.words.length - 1].w;
      const rcx = (rowStart + rowEnd) / 2;
      const ecx = cx + (rcx - cx) * 1.6 + drift;
      const baseline = eTop + ri * ePitch + (cap * ek) / 2;
      for (const w of r.words) {
        const p = smooth((t - w.start) / Math.max(0.05, s.wordFade * 1.5));
        if (p <= 0) continue;
        const ePx = px * ek;
        const sp = textSprite({ text: w.text, family: stack, weight: 400, px: ePx * 0.5, color: echoCol, tracking: tr, tight: true });
        if (!sp) continue;
        const x = ecx + (w.x - rcx) * ek;
        const m = ri === layout.length - 1 ? melt : melt * 0.15;
        const sy = 1 + m * 3.0 * (s.meltStretch / 100);
        const a = alphaMul * p * (s.echoOpacity / 100);
        drawWordSprite(ctx, sp, x, baseline, ePx, sy, a);
        if (m > 0.001) drawStreaks(ctx, sp, x, baseline, ePx, sy, H * 0.9 * m * (s.meltDrip / 100), a * 0.9);
      }
    });
  }

  // front words: fade up with a small settle, glow baked into the sprite
  const glow = s.glow > 0 ? { em: 0.55, color: accent ? col.accent : col.ink, strength: Math.max(1, Math.round((accent ? 1 : 2) * (s.glow / 100))) } : undefined;
  const sheenX = (() => {
    if (!accent || !s.sheenOn) return null;
    const x0 = Math.min(...layout.map((r) => r.words[0].x));
    const x1 = Math.max(...layout.map((r) => r.words[r.words.length - 1].x + r.words[r.words.length - 1].w));
    const dur = Math.max(0.6, (line.end - line.start) * 0.9);
    const p = (t - line.start) / dur;
    return p > 0 && p < 1.15 ? { x: x0 + (x1 - x0 + cap * 4) * p - cap * 2, w: cap * 2.2 } : null;
  })();
  layout.forEach((r, ri) => {
    // the melt runs on the last row (the reference's "HURT ME", "BLEED", "HOLD ME"); the rows above barely move
    const m = ri === layout.length - 1 ? melt : melt * 0.08;
    for (const w of r.words) {
      const p = s.wordFade > 0 ? smooth((t - w.start) / s.wordFade) : t >= w.start ? 1 : 0;
      if (p <= 0) continue;
      const fx = cx + (w.x - cx) * zoom;
      const fBase = blockCy + (r.baseline - blockCy) * zoom + (1 - p) * cap * 0.12;
      const fpx = px * zoom;
      const sp = textSprite({ text: w.text, family: stack, weight: s.fontWeight, px: fpx, color: ink, tracking: tr, glow, tight: true });
      if (!sp) continue;
      const sy = 1 + m * 3.2 * (s.meltStretch / 100);
      drawWordSprite(ctx, sp, fx, fBase, fpx, sy, p * alphaMul);
      if (m > 0.001) {
        // streaks from the glyphs themselves (a sprite without the glow, so the halo does not smear)
        const bare = glow ? textSprite({ text: w.text, family: stack, weight: s.fontWeight, px: fpx, color: ink, tracking: tr, tight: true }) : sp;
        if (bare) drawStreaks(ctx, bare, fx, fBase, fpx, sy, cap * zoom * 6 * m * (s.meltDrip / 100), p * alphaMul);
      }
      if (sheenX && fx < sheenX.x + sheenX.w && fx + w.w * zoom > sheenX.x - sheenX.w) {
        const white = textSprite({ text: w.text, family: stack, weight: s.fontWeight, px: fpx, color: '#FFFFFF', tracking: tr, tight: true });
        if (white) {
          // a soft band: three nested clips
          for (const [hw, a] of [[1, 0.3], [0.6, 0.35], [0.3, 0.35]] as const) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(sheenX.x - sheenX.w * hw, 0, sheenX.w * hw * 2, H);
            ctx.clip();
            drawWordSprite(ctx, white, fx, fBase, fpx, sy, p * alphaMul * a);
            ctx.restore();
          }
        }
      }
    }
  });
  ctx.globalAlpha = 1;
}
