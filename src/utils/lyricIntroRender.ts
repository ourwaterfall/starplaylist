/**
 * Paints a lyric intro frame (lyricIntro.ts) on a 2D canvas. Shared by every style that has the intro
 * (Primo v1 / editorial and Primo v2 / kinetic-flip for now); the same call in the preview and the export.
 */
import { introSymbolDef, introSymbolGeo, type IntroItem, type IntroRole, type IntroShape, type LyricIntroDef, type LyricIntroFrame, type LyricIntroSettings } from './lyricIntro';
import { vibeyHash } from './vibeyV1Style';

type Ctx = CanvasRenderingContext2D;

export interface IntroPalette {
  base: string;
  bg: string;
  fg: string;
  white: string;
  dark: string;
  accentA: string;
  accentB: string;
}

function hexRgb(h: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a: string, b: string, u: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  const c = (i: number) => Math.round(x[i] + (y[i] - x[i]) * u).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
}

/** The intro's colours: the style background / text colour, and the start colour from the setting. */
export function introPalette(def: LyricIntroDef, s: LyricIntroSettings, bg: string, fg: string): IntroPalette {
  const own = def.start === 'bg' ? bg : def.start === 'fg' ? fg : '#000000';
  const base = s.colour === 'black' ? '#000000' : s.colour === 'inverted' ? fg : s.colour === 'custom' ? s.customColor : own;
  return { base, bg, fg, white: '#FFFFFF', dark: '#000000', accentA: mix(fg, '#FF2D55', 0.8), accentB: mix(fg, '#00E5FF', 0.8) };
}

/** The riri v4 outro's colours: it plays on the style background (the frame the last lyric faded into). */
export function outroPalette(bg: string, fg: string): IntroPalette {
  return { base: bg, bg, fg, white: '#FFFFFF', dark: '#000000', accentA: mix(fg, '#FF2D55', 0.8), accentB: mix(fg, '#00E5FF', 0.8) };
}

const colourOf = (p: IntroPalette, r: IntroRole) => p[r];

function traceSymbol(ctx: Ctx, id: string) {
  const sym = introSymbolDef(id);
  ctx.beginPath();
  for (const c of sym.cmds) {
    if (c[0] === 'M') ctx.moveTo(c[1], c[2]);
    else if (c[0] === 'L') ctx.lineTo(c[1], c[2]);
    else if (c[0] === 'C') ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else ctx.closePath();
  }
  return sym.rule;
}

function shapePath(ctx: Ctx, sh: IntroShape, W: number, H: number) {
  ctx.beginPath();
  if (sh.t === 'full') ctx.rect(-2, -2, W + 4, H + 4);
  else if (sh.t === 'rect') ctx.rect(sh.x, sh.y, sh.w, sh.h);
  else if (sh.t === 'circle') ctx.arc(sh.cx, sh.cy, Math.max(0, sh.r), 0, Math.PI * 2);
  else if (sh.t === 'poly') {
    for (let i = 0; i + 1 < sh.pts.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, sh.pts[i], sh.pts[i + 1]);
    ctx.closePath();
  } else {
    // wobbly blot: a circle with a few seeded harmonics on its radius
    const n = 72;
    const p1 = vibeyHash(sh.seed, 1) * 6.283;
    const p2 = vibeyHash(sh.seed, 2) * 6.283;
    const p3 = vibeyHash(sh.seed, 3) * 6.283;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = sh.r * (1 + sh.wobble * (0.5 * Math.sin(3 * a + p1) + 0.3 * Math.sin(5 * a + p2) + 0.2 * Math.sin(9 * a + p3)));
      const x = sh.cx + Math.cos(a) * rr;
      const y = sh.cy + Math.sin(a) * rr;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
}

const canFilter = (ctx: Ctx) => 'filter' in ctx;

function drawItem(ctx: Ctx, it: IntroItem, p: IntroPalette, W: number, H: number, font: { stack: string; weight: number }) {
  const S = Math.min(W, H);
  if (it.k === 'fill') {
    if (it.alpha <= 0.002) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, it.alpha);
    const col = colourOf(p, it.role);
    if (it.glow && it.glow > 0.5) {
      ctx.shadowColor = col;
      ctx.shadowBlur = it.glow;
    }
    if (it.blur && it.blur > 0.4 && canFilter(ctx)) ctx.filter = `blur(${it.blur.toFixed(1)}px)`;
    shapePath(ctx, it.shape, W, H);
    if (it.stroke) {
      ctx.strokeStyle = col;
      ctx.lineWidth = it.stroke;
      ctx.stroke();
    } else {
      ctx.fillStyle = col;
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (it.k === 'blot') {
    if (it.alpha <= 0.002) return;
    ctx.save();
    ctx.translate(it.cx, it.cy);
    ctx.scale(1, it.ry / Math.max(1, it.rx));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, it.rx);
    g.addColorStop(0, `rgba(0,0,0,${Math.min(1, it.alpha).toFixed(3)})`);
    g.addColorStop(0.65, `rgba(0,0,0,${(Math.min(1, it.alpha) * 0.7).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, it.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (it.k === 'streaks') {
    if (it.alpha <= 0.002) return;
    ctx.save();
    const n = 46;
    for (let i = 0; i < n; i++) {
      const x = vibeyHash(it.seed, 801, i) * W;
      const w = Math.max(1, (0.5 + 2.5 * vibeyHash(it.seed, 803, i)) * (S / 720));
      ctx.globalAlpha = it.alpha * (0.3 + 0.7 * vibeyHash(it.seed, 807, i));
      ctx.fillStyle = vibeyHash(it.seed, 809, i) < 0.5 ? '#000000' : '#FFFFFF';
      ctx.fillRect(x, 0, w, H);
    }
    ctx.restore();
    return;
  }
  if (it.k === 'sym') {
    if (it.alpha <= 0.002 || it.scale <= 0.05) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, it.alpha);
    const col = it.role2 && (it.mix ?? 0) > 0 ? mix(colourOf(p, it.role), colourOf(p, it.role2), Math.min(1, it.mix ?? 0)) : colourOf(p, it.role);
    if (it.blur > 0.4 && canFilter(ctx)) ctx.filter = `blur(${it.blur.toFixed(1)}px)`;
    if (it.glow && it.glow > 0.5) {
      ctx.shadowColor = colourOf(p, it.glowRole ?? it.role);
      ctx.shadowBlur = it.glow;
    }
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    ctx.scale(it.scale * it.sx, it.scale * it.sy);
    const rule = traceSymbol(ctx, it.sym);
    if (it.stroke) {
      ctx.strokeStyle = col;
      ctx.lineWidth = it.stroke / Math.max(1e-3, it.scale);
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else if (it.trace !== undefined && (it.fill ?? 1) < 1) {
      const len = introSymbolGeo(it.sym).perimeter;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(0.035, (0.006 * S) / Math.max(1e-3, it.scale));
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if ('setLineDash' in ctx) ctx.setLineDash([len * it.trace, len * 2]);
      if (it.trace > 0) ctx.stroke();
      if ('setLineDash' in ctx) ctx.setLineDash([]);
      if ((it.fill ?? 0) > 0) {
        ctx.globalAlpha = Math.min(1, it.alpha) * (it.fill ?? 0);
        ctx.fillStyle = col;
        ctx.fill(rule);
      }
    } else {
      ctx.fillStyle = col;
      ctx.fill(rule);
      // a second pass draws the glow brighter, the way a lit sign does
      if (it.glow && it.glow > 0.5) ctx.fill(rule);
    }
    ctx.restore();
    return;
  }
  // text
  if (it.alpha <= 0.002 || !it.text) return;
  const text = it.caps ? it.text.toUpperCase() : it.text;
  ctx.save();
  ctx.globalAlpha = Math.min(1, it.alpha);
  const weight = it.weightBoost ? Math.max(font.weight, 700) : font.weight;
  ctx.font = `${weight} ${Math.round(it.size)}px ${font.stack}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const col = colourOf(p, it.role);
  const track = (it.tracking ?? 0) * it.size;
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + track * Math.max(0, chars.length - 1);
  const x0 = it.x - total / 2;
  if (it.band) {
    ctx.beginPath();
    ctx.rect(-10, it.band[0], W + 20, it.band[1] - it.band[0]);
    ctx.clip();
  }
  if (it.reveal !== undefined && it.reveal < 1) {
    ctx.beginPath();
    ctx.rect(x0 - it.size, -10, (total + it.size) * Math.max(0, it.reveal) + it.size * 0.5, H + 20);
    ctx.clip();
  }
  ctx.translate(it.x + (it.dxBand ?? 0), it.y);
  if (it.rot) ctx.rotate(it.rot);
  if (it.sx || it.sy) ctx.scale(it.sx ?? 1, it.sy ?? 1);
  ctx.translate(-it.x, -it.y);
  if (it.blur && it.blur > 0.4 && canFilter(ctx)) ctx.filter = `blur(${it.blur.toFixed(1)}px)`;
  let fill: string | CanvasGradient = col;
  if (it.sheen !== undefined && (it.sheenAlpha ?? 0) > 0.01) {
    const g = ctx.createLinearGradient(x0, 0, x0 + total, 0);
    const c = Math.max(0, Math.min(1, it.sheen));
    const w = 0.12;
    g.addColorStop(0, col);
    g.addColorStop(Math.max(0, c - w), col);
    g.addColorStop(c, mix(col, '#FFFFFF', it.sheenAlpha ?? 0.8));
    g.addColorStop(Math.min(1, c + w), col);
    g.addColorStop(1, col);
    fill = g;
  }
  ctx.fillStyle = fill;
  let x = x0;
  for (let i = 0; i < chars.length; i++) {
    const pose = it.letters?.[i];
    if (pose) {
      if (pose.alpha > 0.002 && pose.scale > 0.01) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, it.alpha) * Math.min(1, pose.alpha);
        const lx = x + widths[i] / 2 + pose.dx;
        const ly = it.y + pose.dy;
        ctx.translate(lx, ly);
        if (pose.rot) ctx.rotate(pose.rot);
        if (pose.scale !== 1) ctx.scale(pose.scale, pose.scale);
        if (pose.blur && pose.blur > 0.4 && canFilter(ctx)) ctx.filter = `blur(${pose.blur.toFixed(1)}px)`;
        ctx.fillText(chars[i], -widths[i] / 2, 0);
        ctx.restore();
      }
    } else ctx.fillText(chars[i], x, it.y);
    x += widths[i] + track;
  }
  ctx.restore();
}

/** Paints the frame: start colour, the items back to front, then the exposure. */
export function drawLyricIntro(ctx: Ctx, f: LyricIntroFrame, p: IntroPalette, W: number, H: number, font: { stack: string; weight: number }) {
  ctx.save();
  ctx.fillStyle = colourOf(p, f.base);
  ctx.fillRect(0, 0, W, H);
  for (const it of f.items) drawItem(ctx, it, p, W, H, font);
  if (f.exposure < 0.999) {
    ctx.globalAlpha = Math.min(1, 1 - f.exposure);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
  } else if (f.exposure > 1.001) {
    ctx.globalAlpha = Math.min(1, f.exposure - 1);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}
