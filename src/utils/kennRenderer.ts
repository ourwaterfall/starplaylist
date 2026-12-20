/**
 * kenn v1 renderer: two-colour navy / ice-blue frames flipping on every word, heavy grotesk lines
 * typing on, giant ultra-condensed words (build, echo, outline, split), smear and circle exits, a
 * rain / drip / scratch overlay that swaps the two colours under it, and the "@Ken lyrics" mark.
 * All timing comes from kennStyle.ts (pure, tested), so the preview and the export draw the same frames.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { KENN_GIANT_STACK, KENN_TEXT_STACK } from './fonts';
import { scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
import {
  KENN_CIRCLE_R0,
  KENN_GIANT_CAP,
  KENN_GIANT_CY,
  KENN_GIANT_MAX_W,
  KENN_GIANT_SQUEEZE,
  KENN_KARA_CAP,
  KENN_KARA_PITCH,
  KENN_OUTLINE_SOLID,
  KENN_SCATTER_L,
  KENN_SCATTER_R,
  KENN_SPLIT_GAP,
  KENN_SPLIT_FILL,
  KENN_SPLIT_XH,
  KENN_SPLIT_XH_MAX,
  KENN_STACK_PITCH,
  KENN_STACK_XH,
  KENN_TEXT_CY,
  KENN_THIN_XH,
  KENN_TRACK_EM,
  KENN_WM_BASELINE,
  KENN_WM_CAP,
  KENN_XH,
  buildKennPlan,
  buildLetters,
  circleProgress,
  currentWord,
  echoGhosts,
  giantText,
  kennBgLight,
  kennDrips,
  kennDrops,
  kennSceneIndexAt,
  kennSettings,
  kennUnit,
  kennWatermarkOn,
  smearProgress,
  splitOpen,
  swapOps,
  visibleWords,
  type KennPlan,
  type KennScene,
  type KennSettings,
} from './kennStyle';

export interface KennFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric time (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  exporting?: boolean;
}

/** Onest metrics (x-height / cap height per em) and League Gothic's cap height per em. */
const ONEST_XH = 0.527;
const ONEST_CAP = 0.708;
const LG_CAP = 0.735;

// ---- plan cache ------------------------------------------------------------------------------------

const planCache = new WeakMap<LyricLine[], { key: string; plan: KennPlan }>();

function planKey(lines: LyricLine[], s: KennSettings): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return [
    sig,
    s.seed,
    s.flip,
    s.startLight,
    s.giantMode,
    s.giantChance,
    s.giantWords,
    s.echo,
    s.build,
    s.outline,
    s.split,
    s.splitChance,
    s.scatterChance,
    s.stackChance,
    s.karaokeChance,
    s.thinChance,
    s.smear,
    s.circle,
    s.circleChance,
  ].join('/');
}

export function kennPlan(lines: LyricLine[], s: KennSettings): KennPlan {
  const key = planKey(lines, s);
  const hit = planCache.get(lines);
  if (hit && hit.key === key) return hit.plan;
  const plan = buildKennPlan(lines, s);
  planCache.set(lines, { key, plan });
  return plan;
}

// ---- colour helpers --------------------------------------------------------------------------------

function rgb(hexStr: string): [number, number, number] {
  return [1, 3, 5].map((k) => parseInt(hexStr.slice(k, k + 2), 16)) as [number, number, number];
}
function mix(a: string, b: string, k: number): string {
  const x = rgb(a);
  const y = rgb(b);
  const m = x.map((v, i) => Math.round(v + (y[i] - v) * k));
  return `rgb(${m[0]},${m[1]},${m[2]})`;
}

// ---- tracked text ------------------------------------------------------------------------------------

interface Ink {
  c: ScratchCtx;
  font: string;
  track: number;
}

function setFont(c: ScratchCtx, family: string, weight: number, px: number, track: number): Ink {
  const font = `${weight} ${Math.max(1, px).toFixed(2)}px ${family}`;
  c.font = font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  const ok = setLetterSpacing(c, track);
  return { c, font, track: ok ? track : Number.NaN };
}

/** Width of text with the ink's tracking (tracking emulated by a horizontal scale where unsupported). */
function textWidth(ink: Ink, text: string, trackPx: number): number {
  const w = ink.c.measureText(text).width;
  if (Number.isNaN(ink.track)) {
    const n = Array.from(text).length;
    return Math.max(1, w + trackPx * Math.max(0, n - 1));
  }
  return Math.max(1, w - trackPx);
}

function drawText(ink: Ink, text: string, x: number, y: number, trackPx: number, mode: 'fill' | 'stroke' = 'fill'): void {
  const c = ink.c;
  if (Number.isNaN(ink.track)) {
    const w0 = Math.max(1, c.measureText(text).width);
    const k = textWidth(ink, text, trackPx) / w0;
    c.save();
    c.translate(x, y);
    c.scale(k, 1);
    if (mode === 'fill') c.fillText(text, 0, 0);
    else c.strokeText(text, 0, 0);
    c.restore();
    return;
  }
  if (mode === 'fill') c.fillText(text, x, y);
  else c.strokeText(text, x, y);
}

// ---- text prep ---------------------------------------------------------------------------------------

function smallWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

// ---- scene drawing -------------------------------------------------------------------------------------

interface Scene {
  c: ScratchCtx;
  W: number;
  H: number;
  u: number;
  s: KennSettings;
  style: LyricStyleConfig;
  fg: string;
  bg: string;
  t: number;
}

/** One centred line of words at a given x-height (shrunk to fit `maxW`). Returns font px used. */
function lineFont(sc: Scene, words: string[], xh: number, weight: number, maxW: number): { ink: Ink; px: number; track: number } {
  let px = xh / ONEST_XH;
  let track = KENN_TRACK_EM * px;
  let ink = setFont(sc.c, KENN_TEXT_STACK, weight, px, track);
  const full = textWidth(ink, words.join(' '), track);
  if (full > maxW) {
    px *= maxW / full;
    track = KENN_TRACK_EM * px;
    ink = setFont(sc.c, KENN_TEXT_STACK, weight, px, track);
  }
  return { ink, px, track };
}

function drawBuild(sc: Scene, scene: KennScene, weight: number, xhFrac: number): void {
  const all = scene.words.map((w) => smallWord(w.text, sc.style));
  const n = Math.max(1, visibleWords(scene, sc.t));
  const xh = xhFrac * sc.u * (sc.s.textSize / 100);
  const { ink, px, track } = lineFont(sc, all, xh, weight, sc.W * 0.97);
  const text = all.slice(0, n).join(' ');
  const w = textWidth(ink, text, track);
  const base = sc.H * KENN_TEXT_CY + (px * ONEST_XH) / 2;
  sc.c.fillStyle = sc.fg;
  drawText(ink, text, sc.W / 2 - w / 2, base, track);
}

function drawScatter(sc: Scene, scene: KennScene): void {
  const all = scene.words.map((w) => smallWord(w.text, sc.style));
  const i = Math.max(0, currentWord(scene, sc.t));
  const xh = KENN_XH * sc.u * (sc.s.textSize / 100);
  const L = sc.W * KENN_SCATTER_L;
  const R = sc.W * KENN_SCATTER_R;
  const { ink, px, track } = lineFont(sc, all, xh, 800, R - L);
  const widths = all.map((t) => textWidth(ink, t, track));
  const space = textWidth(ink, 'a a', track) - 2 * textWidth(ink, 'a', track);
  const natural = widths.reduce((a, b) => a + b, 0) + space * (all.length - 1);
  const gap = all.length > 1 ? Math.max(space, (R - L - widths.reduce((a, b) => a + b, 0)) / (all.length - 1)) : 0;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (all.length - 1);
  let x = all.length > 1 ? (sc.W - Math.max(natural, total)) / 2 + (L + R - sc.W) / 2 : sc.W / 2 - widths[0] / 2;
  for (let k = 0; k < i; k++) x += widths[k] + gap;
  const base = sc.H * KENN_TEXT_CY + (px * ONEST_XH) / 2;
  sc.c.fillStyle = sc.fg;
  drawText(ink, all[i], x, base, track);
}

function drawStack(sc: Scene, scene: KennScene): void {
  const all = scene.words.map((w) => smallWord(w.text, sc.style));
  const n = Math.max(1, visibleWords(scene, sc.t));
  const xh = KENN_STACK_XH * sc.u * (sc.s.textSize / 100);
  const pitch = KENN_STACK_PITCH * sc.u * (sc.s.textSize / 100);
  // rows of the full scene (for a steady font size), then only the visible words
  const rows: string[][] = [];
  let k = 0;
  for (const r of scene.rows) {
    rows.push(all.slice(k, k + r));
    k += r;
  }
  const widest = rows.reduce((a, r) => (r.join(' ').length > a.join(' ').length ? r : a), rows[0] ?? []);
  const { ink, px, track } = lineFont(sc, widest, xh, 800, sc.W * 0.94);
  const shown: string[][] = [];
  let left = n;
  for (const r of rows) {
    if (left <= 0) break;
    shown.push(r.slice(0, left));
    left -= r.length;
  }
  const cy = sc.H * KENN_TEXT_CY;
  sc.c.fillStyle = sc.fg;
  shown.forEach((r, i) => {
    const text = r.join(' ');
    const w = textWidth(ink, text, track);
    const midY = cy + (i - (shown.length - 1) / 2) * (pitch * (px / (xh / ONEST_XH)));
    drawText(ink, text, sc.W / 2 - w / 2, midY + (px * ONEST_XH) / 2, track);
  });
}

function drawKaraoke(sc: Scene, scene: KennScene): void {
  const all = scene.words.map((w) => smallWord(w.text, sc.style).toUpperCase());
  const cur = currentWord(scene, sc.t);
  const cap = KENN_KARA_CAP * sc.u * (sc.s.textSize / 100);
  let px = cap / ONEST_CAP;
  const pitch0 = KENN_KARA_PITCH * sc.u * (sc.s.textSize / 100);
  let track = -0.02 * px;
  let ink = setFont(sc.c, KENN_TEXT_STACK, 700, px, track);
  const rows: number[][] = [];
  let k = 0;
  for (const r of scene.rows) {
    rows.push(Array.from({ length: r }, (_, j) => k + j));
    k += r;
  }
  const rowW = (r: number[]) => textWidth(ink, r.map((i) => all[i]).join(' '), track);
  const widest = Math.max(...rows.map(rowW));
  if (widest > sc.W * 0.94) {
    px *= (sc.W * 0.94) / widest;
    track = -0.02 * px;
    ink = setFont(sc.c, KENN_TEXT_STACK, 700, px, track);
  }
  const pitch = pitch0 * (px / (cap / ONEST_CAP));
  const space = textWidth(ink, 'A A', track) - 2 * textWidth(ink, 'A', track);
  const cy = sc.H * 0.505;
  const c = sc.c;
  c.lineJoin = 'round';
  c.lineWidth = Math.max(1, 2.4 * (sc.u / 720) * (px / (cap / ONEST_CAP)));
  c.strokeStyle = sc.fg;
  c.fillStyle = sc.fg;
  rows.forEach((r, ri) => {
    const w = rowW(r);
    let x = sc.W / 2 - w / 2;
    const base = cy + (ri - (rows.length - 1) / 2) * pitch + (px * ONEST_CAP) / 2;
    for (const i of r) {
      const ww = textWidth(ink, all[i], track);
      if (i === cur) {
        drawText(ink, all[i], x, base, track, 'fill');
        drawText(ink, all[i], x, base, track, 'stroke');
      } else drawText(ink, all[i], x, base, track, 'stroke');
      x += ww + space;
    }
  });
}

interface GiantGeom {
  ink: Ink;
  text: string;
  sx: number;
  cx: number;
  cy: number;
  base: number;
  left: number;
  width: number;
  px: number;
}

function giantGeom(sc: Scene, scene: KennScene): GiantGeom {
  const text = giantText(scene.words.map((w) => smallWord(w.text, sc.style)).join(' ')) || giantText(scene.words.map((w) => w.text).join(' '));
  const cap = Math.min(KENN_GIANT_CAP * sc.H, 0.62 * sc.W) * (sc.s.giantSize / 100);
  const px = cap / LG_CAP;
  const ink = setFont(sc.c, KENN_GIANT_STACK, 400, px, 0);
  const natural = textWidth(ink, text, 0);
  let sx = KENN_GIANT_SQUEEZE;
  if (natural * sx > sc.W * KENN_GIANT_MAX_W) sx = (sc.W * KENN_GIANT_MAX_W) / natural;
  const cx = sc.W / 2;
  const cy = sc.H * KENN_GIANT_CY;
  const width = natural * sx;
  return { ink, text, sx, cx, cy, base: cy + cap / 2, left: cx - width / 2, width, px };
}

/** Draws giant text (or a part of it) at its slot in the full word. */
function giantPart(sc: Scene, g: GiantGeom, from: number, to: number, mode: 'fill' | 'stroke', scale = 1, dx = 0): void {
  const chars = Array.from(g.text);
  const head = chars.slice(0, from).join('');
  const part = chars.slice(from, to).join('');
  if (!part) return;
  const c = sc.c;
  c.save();
  c.translate(g.cx + dx, g.cy);
  c.scale(scale, scale);
  c.translate(-g.cx, -g.cy);
  c.translate(g.left, g.base);
  c.scale(g.sx, 1);
  const x0 = head ? g.ink.c.measureText(head).width : 0;
  if (mode === 'fill') c.fillText(part, x0, 0);
  else c.strokeText(part, x0, 0);
  c.restore();
}

function drawGiant(sc: Scene, scene: KennScene): void {
  const g = giantGeom(sc, scene);
  const c = sc.c;
  const n = Array.from(g.text).length;
  const w0 = scene.words[0];
  const dt = sc.t - scene.start;
  const open = splitOpen(scene, sc.t);
  const gap = KENN_SPLIT_GAP * sc.H * open * (sc.s.giantSize / 100);
  c.save();
  if (gap > 0.5) {
    // the giant word is cut through the middle; the companion line sits in the gap
    c.beginPath();
    c.rect(0, 0, sc.W, g.cy - gap / 2);
    c.rect(0, g.cy + gap / 2, sc.W, sc.H);
    c.clip();
  }
  if (scene.fx === 'echo') {
    for (const gh of echoGhosts(dt)) {
      c.fillStyle = mix(sc.fg, sc.bg, gh.mix);
      giantPart(sc, g, 0, n, 'fill', gh.scale, gh.dx * sc.W);
    }
  }
  c.fillStyle = sc.fg;
  c.strokeStyle = sc.fg;
  if (scene.fx === 'build' && scene.words.length === 1) {
    giantPart(sc, g, 0, buildLetters(w0, sc.t, g.text), 'fill');
  } else if (scene.fx === 'outline') {
    const solid = Math.max(1, Math.round(n * KENN_OUTLINE_SOLID));
    giantPart(sc, g, 0, solid, 'fill');
    c.lineWidth = Math.max(1, (2.6 * sc.u) / 720 / g.sx);
    c.lineJoin = 'miter';
    giantPart(sc, g, solid, n, 'stroke');
  } else {
    giantPart(sc, g, 0, n, 'fill');
  }
  c.restore();
  if (scene.companion && open > 0) {
    const words = scene.companion.map((w) => smallWord(w.text, sc.style));
    const k = sc.u * (sc.s.textSize / 100);
    const probe = lineFont(sc, words, KENN_SPLIT_XH * k, 800, sc.W * 0.78);
    const grow = Math.min(KENN_SPLIT_XH_MAX / KENN_SPLIT_XH, (KENN_SPLIT_FILL * sc.W) / Math.max(1, textWidth(probe.ink, words.join(' '), probe.track)));
    const { ink, px, track } = grow > 1 ? lineFont(sc, words, KENN_SPLIT_XH * k * grow, 800, sc.W * 0.78) : probe;
    const text = words.join(' ');
    const w = textWidth(ink, text, track);
    c.fillStyle = sc.fg;
    drawText(ink, text, sc.W / 2 - w / 2, g.cy + (px * ONEST_XH) / 2, track);
  }
}

function drawScene(sc: Scene, scene: KennScene): void {
  switch (scene.kind) {
    case 'giant':
      drawGiant(sc, scene);
      break;
    case 'scatter':
      drawScatter(sc, scene);
      break;
    case 'stack':
      drawStack(sc, scene);
      break;
    case 'karaoke':
      drawKaraoke(sc, scene);
      break;
    case 'thin':
      drawBuild(sc, scene, 400, KENN_THIN_XH);
      break;
    default:
      drawBuild(sc, scene, 800, KENN_XH);
  }
  setLetterSpacing(sc.c, 0);
}

// ---- compositing ---------------------------------------------------------------------------------------

function compositeWobble(ctx: CanvasRenderingContext2D, layer: CanvasImageSource, W: number, H: number, u: number, t: number, amount: number): void {
  const amp = (amount / 100) * 2.2 * (u / 720);
  if (amp < 0.15) {
    ctx.drawImage(layer, 0, 0);
    return;
  }
  const strip = Math.max(2, Math.round((4 * u) / 720));
  for (let y = 0; y < H; y += strip) {
    const h = Math.min(strip, H - y);
    const k = y / Math.max(1, u);
    const dx = amp * (0.6 * Math.sin(k * 36 + t * 9.1) + 0.4 * Math.sin(k * 9.4 - t * 4.3));
    ctx.drawImage(layer, 0, y, W, h, dx, y, W, h);
  }
}

function compositeSmear(ctx: CanvasRenderingContext2D, layer: CanvasImageSource, W: number, H: number, p: number): void {
  const acc = scratchCanvas('kenn-smear', W, H);
  if (!acc) {
    ctx.globalAlpha = 1 - p * 0.5;
    ctx.drawImage(layer, 0, 0);
    ctx.globalAlpha = 1;
    return;
  }
  const a = acc.ctx;
  a.setTransform(1, 0, 0, 1, 0, 0);
  a.globalCompositeOperation = 'source-over';
  a.clearRect(0, 0, W, H);
  a.globalCompositeOperation = 'lighter';
  const N = 14;
  const spread = W * (0.012 + 0.2 * p * p);
  const shift = W * 0.02 * p;
  a.globalAlpha = 1 / N;
  for (let i = 0; i < N; i++) a.drawImage(layer, shift + spread * (i / (N - 1) - 0.5), 0);
  a.globalAlpha = 1;
  a.globalCompositeOperation = 'source-over';
  ctx.drawImage(acc.canvas, 0, 0);
}

function dripPath(c: ScratchCtx, d: { x: number; y0: number; len: number; phase: number }, W: number, H: number, k: number): void {
  c.beginPath();
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const y = (d.y0 + (d.len * i) / steps) * H;
    const x = d.x * W + 3 * k * Math.sin(d.phase + i * 0.9) + 1.2 * k * Math.sin(d.phase * 2 + i * 2.3);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
}

/** Water on the glass over the letters: drops and drips cut background-coloured holes into the text layer. */
function punchRain(c: ScratchCtx, W: number, H: number, u: number, t: number, s: KennSettings): void {
  if (s.rain <= 0) return;
  const k = u / 720;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  for (const d of kennDrops(s.seed, t, s.rain)) {
    c.globalAlpha = d.a;
    c.beginPath();
    c.ellipse(d.x * W, d.y * H, d.r * k, d.r * k * 1.2, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.lineCap = 'round';
  for (const d of kennDrips(s.seed + 7, t, s.rain * 3)) {
    c.globalAlpha = d.a;
    c.lineWidth = Math.max(0.7, d.w * k * 1.3);
    dripPath(c, d, W, H, k);
    c.stroke();
  }
  c.restore();
}

/** A few faint drips and scratch lines on the background (two-colour swap). */
function drawRain(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, t: number, s: KennSettings): void {
  if (s.rain <= 0) return;
  const ops = swapOps(s.dark, s.light);
  const k = u / 720;
  const drips = kennDrips(s.seed + 13, t, s.rain * 0.5);
  const passes: Array<[GlobalCompositeOperation, [number, number, number]]> = [['difference', ops.diff]];
  if (ops.add.some((v) => v > 0)) passes.push(['lighter', ops.add]);
  ctx.save();
  for (const [op, col] of passes) {
    ctx.globalCompositeOperation = op;
    const css = `rgb(${col[0]},${col[1]},${col[2]})`;
    ctx.fillStyle = css;
    ctx.strokeStyle = css;
    ctx.lineCap = 'round';
    for (const d of drips) {
      ctx.globalAlpha = d.a * 0.45;
      ctx.lineWidth = Math.max(0.6, d.w * k * 0.8);
      dripPath(ctx, d, W, H, k);
      ctx.stroke();
    }
    // a few small specks on the background
    for (const d of kennDrops(s.seed + 29, t, s.rain * 0.05)) {
      ctx.globalAlpha = d.a * 0.45;
      ctx.beginPath();
      ctx.arc(d.x * W, d.y * H, d.r * k * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // faint full-height scratch lines (film damage), refreshed every 0.15 s
    const slot = Math.floor(t / 0.15);
    ctx.lineWidth = Math.max(0.5, 0.8 * k);
    for (let j = 0; j < 3; j++) {
      const r = Math.sin((slot + 1) * 12.9898 + j * 78.233 + s.seed) * 43758.5453;
      const f = r - Math.floor(r);
      ctx.globalAlpha = 0.05 + 0.06 * f * (s.rain / 100);
      const x = f * W;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 2 * k, H);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawWatermark(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, s: KennSettings, color: string): void {
  const text = s.wmText.trim();
  if (!text) return;
  const cap = KENN_WM_CAP * u * (s.wmSize / 100);
  const px = cap / ONEST_CAP;
  ctx.save();
  const ink = setFont(ctx, KENN_TEXT_STACK, 700, px, -0.03 * px);
  const w = textWidth(ink, text, -0.03 * px);
  ctx.fillStyle = color;
  drawText(ink, text, W / 2 - w / 2, H * KENN_WM_BASELINE, -0.03 * px);
  setLetterSpacing(ctx, 0);
  ctx.restore();
}

// ---- frame ----------------------------------------------------------------------------------------------

export function renderKennFrame(i: KennFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = kennSettings(style);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const plan = kennPlan(lines, s);
  const u = kennUnit(W, H);
  const flipOff = s.flip === 'off';
  const light = kennBgLight(plan, t, flipOff);
  const bg = light ? s.light : s.dark;
  const fg = light ? s.dark : s.light;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const idx = kennSceneIndexAt(plan, t);
  const scene = idx >= 0 ? plan.scenes[idx] : null;
  if (scene) {
    const layer = scratchCanvas('kenn-layer', W, H);
    if (layer) {
      const c = layer.ctx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, W, H);
      c.save();
      drawScene({ c, W, H, u, s, style, fg, bg, t }, scene);
      c.restore();
      punchRain(c, W, H, u, t, s);
      const p = s.smear ? smearProgress(scene, t, s.smearMs) : 0;
      if (p > 0.001) compositeSmear(ctx, layer.canvas, W, H, p);
      else compositeWobble(ctx, layer.canvas, W, H, u, t, s.wobble);
    } else {
      drawScene({ c: ctx, W, H, u, s, style, fg, bg, t }, scene);
    }
  }

  if (kennWatermarkOn(s, scene)) drawWatermark(ctx, W, H, u, s, fg);

  if (scene) {
    const cp = circleProgress(scene, t);
    if (cp > 0) {
      const nextLight = kennBgLight(plan, scene.end + 1e-4, flipOff);
      const r0 = KENN_CIRCLE_R0 * H;
      const rMax = Math.hypot(W, H) / 2 + 2;
      ctx.fillStyle = nextLight ? s.light : s.dark;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, r0 + (rMax - r0) * cp, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawRain(ctx, W, H, u, t, s);
  ctx.restore();
}
