/**
 * rain lyrics v1 renderer: a drifting grey cloud and black swapping on every word; random-word
 * clusters (Arial Narrow, big and small, gliding, zooming or smearing away), giant Bebas words with torn
 * slices that pop in or scale down, a growing circle that inverts on every word, invert bars, a paw
 * print and the handle in the gaps. Rules, timings and measurements live in rainLyricsV1Style.ts (pure,
 * tested).
 *
 * Everything is a function of the lyric clock, so the preview and the export draw the same frame for
 * the same time. Words are cached sprites (textSpriteCache.ts) and the cloud is one small cached canvas
 * scaled up: per frame only drawImage / fillRect / one arc, no text layout, no blur filters.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { withResolvedWatermark } from './watermarkCreator';
import { capOf, hash3, measureAdvance, textSprite, type TextSprite } from './textSpriteCache';
import {
  planRain,
  rainBar,
  rainBigFace,
  rainBigFit,
  rainCircleRadius,
  rainClusterFit,
  rainClusterOrigin,
  rainColors,
  rainEntryScale,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1Settings,
  rainRandomFace,
  rainSegAt,
  rainShownAt,
  rainSmallFace,
  type RainCluster,
  type RainLyricsV1Settings,
  type RainPlan,
  type RainSeg,
} from './rainLyricsV1Style';

export interface RainLyricsV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

type Ctx = CanvasRenderingContext2D | ScratchCtx;

let settingsCache: { src: unknown; s: RainLyricsV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): RainLyricsV1Settings {
  if (settingsCache && settingsCache.src === style.rainLyricsV1 && style.rainLyricsV1) return settingsCache.s;
  const s = rainLyricsV1Settings(style);
  settingsCache = { src: style.rainLyricsV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: RainPlan } | null = null;
function planFor(lyrics: LyricLine[], s: RainLyricsV1Settings): RainPlan {
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.maxWords, s.flipWords, s.startLight, s.scaleDownOn, s.randomExit, s.seed].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planRain(lyrics, s);
  planCache = { lyrics, key, plan };
  return plan;
}

const clusterCache = new Map<string, { c: RainCluster; fit: number }>();

function clean(text: string, style: LyricStyleConfig): string {
  return style.blurProfanity !== false && shouldBlurLyricWord(text, true) ? maskCurseWord(text) : text;
}

function rgb(hex: string): [number, number, number] {
  const p = parseInt(hex.slice(1), 16);
  return [(p >> 16) & 255, (p >> 8) & 255, p & 255];
}

// ---- cloud texture ----------------------------------------------------------------------------------------

/**
 * The cloud: soft fractal value noise drawn ONCE into a small canvas (192 x 108 cells, blurred) and
 * drawn scaled up every frame with a slow drift. Keyed by colours, contrast, size and seed.
 */
let cloudCache: { key: string; cv: ScratchCanvas | null } | null = null;
function cloud(lo: string, hi: string, contrast: number, seed: number): ScratchCanvas | null {
  const key = `${lo}|${hi}|${contrast}|${seed}`;
  if (cloudCache && cloudCache.key === key) return cloudCache.cv;
  const w = 96;
  const h = 54;
  const cv = newCanvas(w, h);
  if (cv) {
    const c = cv.getContext('2d') as ScratchCtx | null;
    if (c) {
      const val = new Float32Array(w * h);
      const lattice = (gx: number, gy: number, o: number) => hash3(seed + o * 977, gx, gy);
      const noise = (x: number, y: number, o: number, period: number) => {
        const gx = Math.floor(x);
        const gy = Math.floor(y);
        const fx = x - gx;
        const fy = y - gy;
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const m = (v: number) => ((v % period) + period) % period;
        const a = lattice(m(gx), m(gy), o);
        const b = lattice(m(gx + 1), m(gy), o);
        const cc = lattice(m(gx), m(gy + 1), o);
        const d = lattice(m(gx + 1), m(gy + 1), o);
        return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + d) * sx * sy;
      };
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          // tileable fbm (periods divide the canvas), billowy like soft cotton clouds
          // big soft blobs (reference: a few cloud lumps across the frame), a little detail on top
          let v = 0;
          let amp = 0.62;
          let f = 3;
          for (let o = 0; o < 3; o++) {
            v += amp * noise((x / w) * f, (y / h) * f, o, f);
            amp *= 0.45;
            f *= 2;
          }
          val[y * w + x] = v;
        }
      let mn = Infinity;
      let mx = -Infinity;
      for (let i = 0; i < val.length; i++) {
        mn = Math.min(mn, val[i]);
        mx = Math.max(mx, val[i]);
      }
      const img = c.createImageData(w, h);
      const a = rgb(lo);
      const b = rgb(hi);
      const k = contrast / 100;
      for (let i = 0; i < val.length; i++) {
        let u = (val[i] - mn) / Math.max(1e-6, mx - mn);
        u = 0.5 + (u - 0.5) * k;
        u = Math.max(0, Math.min(1, u));
        img.data[i * 4] = a[0] + (b[0] - a[0]) * u;
        img.data[i * 4 + 1] = a[1] + (b[1] - a[1]) * u;
        img.data[i * 4 + 2] = a[2] + (b[2] - a[2]) * u;
        img.data[i * 4 + 3] = 255;
      }
      c.putImageData(img, 0, 0);
    }
  }
  cloudCache = { key, cv };
  return cv;
}

function drawLightBg(c: Ctx, W: number, H: number, t: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>) {
  const flat = mix(col.cloudLo, col.cloudHi, 0.55);
  c.fillStyle = flat;
  c.fillRect(0, 0, W, H);
  if (!s.cloudOn) return;
  const cv = cloud(col.cloudLo, col.cloudHi, s.cloudContrast, s.seed);
  if (!cv) return;
  // the tile covers the frame at cloudScale, drifting slowly (wraps: the texture tiles)
  const tw = W * 1.0 * (s.cloudScale / 100);
  const th = tw * (54 / 96);
  const sp = (s.cloudDrift / 100) * 0.018;
  const ox = (((t * sp * W) % tw) + tw) % tw;
  const oy = (((t * sp * 0.6 * H + Math.sin(t * 0.21) * 0.04 * H) % th) + th) % th;
  const img = cv as unknown as CanvasImageSource;
  c.save();
  if ('imageSmoothingQuality' in c) (c as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
  for (let x = -ox; x < W; x += tw) for (let y = -oy; y < H; y += th) c.drawImage(img, x, y, tw + 1, th + 1);
  c.restore();
}

function mix(a: string, b: string, t: number): string {
  const pa = rgb(a);
  const pb = rgb(b);
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// ---- drawing helpers ----------------------------------------------------------------------------------------

/** Draws a sprite centred on (cx, cy) (advance middle, cap middle) at px, squeeze sx, scale k. */
function drawCentered(c: Ctx, sp: TextSprite, cx: number, cy: number, px: number, sx = 1, sy = 1) {
  const k = px / sp.px;
  const kx = k * sx;
  const ky = k * sy;
  c.drawImage(sp.canvas as unknown as CanvasImageSource, cx - (sp.adv * kx) / 2 - sp.ox * kx, cy + (sp.cap * ky) / 2 - sp.oy * ky, sp.w * kx, sp.h * ky);
}

/** A giant word with torn edges: drawn in horizontal strips, a few of them shifted sideways (10 fps). */
function drawTorn(c: Ctx, sp: TextSprite, cx: number, cy: number, px: number, sx: number, amount: number, seed: number, key: number, t: number) {
  const k = px / sp.px;
  const kx = k * sx;
  const x0 = cx - (sp.adv * kx) / 2 - sp.ox * kx;
  const y0 = cy + (sp.cap * k) / 2 - sp.oy * k;
  const img = sp.canvas as unknown as CanvasImageSource;
  if (amount <= 0) {
    c.drawImage(img, x0, y0, sp.w * kx, sp.h * k);
    return;
  }
  const n = 14;
  const tick = Math.floor(t * 10);
  for (let i = 0; i < n; i++) {
    const sy0 = (sp.h * i) / n;
    const sh = sp.h / n + 0.5;
    const r = hash3(seed, key * 131 + tick * 7, i);
    const dx = r < 0.6 ? 0 : (hash3(seed, key * 131 + tick * 7, i + 50) - 0.5) * sp.cap * kx * 0.09 * (amount / 100);
    c.drawImage(img, 0, sy0, sp.w, sh, x0 + dx, y0 + sy0 * k, sp.w * kx, sh * k);
  }
}

/** The paw print (one pad, four toes), centred at (x, y), size = its height. */
function drawPaw(c: Ctx, x: number, y: number, size: number, color: string, outline: string | null) {
  c.save();
  if (outline) {
    // a thin dark rim so the light paw reads on the light cloud (reference)
    c.save();
    c.globalAlpha = 0.55;
    c.translate(x, y);
    c.scale(1.12, 1.12);
    c.translate(-x, -y);
    drawPawShape(c, x, y, size, outline);
    c.restore();
  }
  drawPawShape(c, x, y, size, color);
  c.restore();
}

function drawPawShape(c: Ctx, x: number, y: number, size: number, color: string) {
  c.save();
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y + size * 0.18, size * 0.27, size * 0.22, 0, 0, Math.PI * 2);
  c.fill();
  const toes: Array<[number, number, number]> = [
    [-0.3, -0.12, 0.1],
    [-0.11, -0.3, 0.11],
    [0.11, -0.3, 0.11],
    [0.3, -0.12, 0.1],
  ];
  for (const [dx, dy, r] of toes) {
    c.beginPath();
    c.ellipse(x + dx * size, y + dy * size, r * size, r * size * 1.2, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

// ---- frame -------------------------------------------------------------------------------------------------

export function renderRainLyricsV1Frame(o: RainLyricsV1FrameInput) {
  const c = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const s = settingsFor(style);
  const col = rainColors(s);
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s);
  const si = rainSegAt(plan, t);
  const seg = si >= 0 ? plan.segs[si] : null;
  const light = seg ? rainLightAt(seg, s, t) : true;
  const ink = light ? col.inkLight : col.inkDark;

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  const paintBg = (isLight: boolean) => {
    if (isLight) drawLightBg(c, W, H, t, s, col);
    else {
      c.fillStyle = col.dark;
      c.fillRect(0, 0, W, H);
    }
  };
  paintBg(light);

  if (seg) {
    // the last big word of the line before fades out over the start of this one (reference: "ME"
    // fading as the circle starts)
    const prev = si > 0 ? plan.segs[si - 1] : null;
    if (prev && prev.effect === 'big' && s.fadeSec > 0 && t < seg.start + s.fadeSec * 0.5 && prev.until >= seg.start - 1e-6) {
      c.save();
      c.globalAlpha = 0.6 * (1 - (t - seg.start) / (s.fadeSec * 0.5));
      drawBig(c, prev, prev.until - 1e-3, W, H, s, style, ink, light, paintBg, true);
      c.restore();
    }
    if (seg.effect === 'random') drawRandom(c, seg, t, W, H, s, style, ink, light, paintBg);
    else if (seg.effect === 'big') drawBig(c, seg, t, W, H, s, style, ink, light, paintBg);
    else if (seg.effect === 'circle') drawCircle(c, seg, t, W, H, s, style, light, col, paintBg);
    else drawBars(c, seg, t, W, H, s, style, light, col, paintBg);
  } else if (s.wmShow) {
    const txt = withResolvedWatermark(s, style).wmText.trim();
    if (txt) {
      const face = rainSmallFace('arial');
      const px = 0.042 * H * (s.wmSize / 100);
      const sp = textSprite({ text: txt, family: face.family, weight: 400, px, color: ink, tracking: -0.01 });
      if (sp) {
        c.globalAlpha = 0.85;
        drawCentered(c, sp, W / 2, H / 2, px);
        c.globalAlpha = 1;
      }
    }
  }
  if (s.pawShow) drawPaw(c, W / 2, H * 0.942, 0.062 * H * (s.pawSize / 100), col.inkDark, light ? col.inkLight : null);
  c.restore();
}

type PaintBg = (light: boolean) => void;

function drawRandom(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string, light: boolean, paintBg: PaintBg) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const face = rainRandomFace(s.randomFont);
  const texts = seg.words.map((w) => clean(w.text, style));
  const key = `${seg.index}|${W}x${H}|${texts.join(' ')}|${s.randomFont}|${s.randomSize}|${s.randomSmall}|${s.randomSmallShare}|${s.randomJitter}|${s.randomRowWidth}|${s.seed}`;
  let cl = clusterCache.get(key);
  if (!cl) {
    const c0 = rainLayoutCluster(texts, W, H, s, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01));
    const fit = rainClusterFit(c0, W, H);
    // a cluster too big for the frame is laid out again smaller (never leaves the frame)
    const c1 = fit < 1 ? rainLayoutCluster(texts, W, H, { ...s, randomSize: s.randomSize * fit, randomRowWidth: s.randomRowWidth }, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01)) : c0;
    cl = { c: c1, fit };
    if (clusterCache.size > 64) clusterCache.clear();
    clusterCache.set(key, cl);
  }
  const org = rainClusterOrigin(seg, cl.c, t, W, H, s);
  // exit: the last exitSec of the hold (after the last word): zoom up past the frame and fade, or smear
  const lastStart = seg.words[seg.words.length - 1].start;
  const win = Math.min(s.exitSec, Math.max(0, (seg.until - lastStart) * 0.5));
  const u = win > 0 ? Math.max(0, (t - (seg.until - win)) / win) : 0;
  let zoom = 1;
  let alpha = 1;
  let smear = 0;
  if (u > 0 && seg.exit === 'zoom') {
    zoom = 1 + (s.exitZoom / 100 - 1) * u * u;
    alpha = 1 - Math.max(0, (u - 0.75) / 0.25) * 0.35;
  } else if (u > 0 && seg.exit === 'smear') smear = u;
  // the zoom grows from the middle of the words (a little below: "trust" rushes at the camera)
  const bx = cl.c.words.slice(0, n);
  const fcx = org.x + bx.reduce((a, p) => a + p.x, 0) / Math.max(1, bx.length);
  const fcy = org.y + bx.reduce((a, p) => a + p.y, 0) / Math.max(1, bx.length);
  c.save();
  if (zoom !== 1) {
    c.translate(fcx, fcy);
    c.scale(zoom, zoom);
    c.translate(-fcx, -fcy);
  }
  c.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    const p = cl.c.words[i];
    // one sprite per word; the exit zoom scales it up (fast motion, no new sprites per frame)
    const sp = textSprite({ text: texts[i], family: face.family, weight: face.weight, px: p.px * 1.6, color: ink, tracking: -0.01 });
    if (!sp) continue;
    const cx = org.x + p.x;
    const cy = org.y + p.y - sp.cap * (p.px / sp.px) * 0.5;
    if (smear > 0) {
      // the words torn sideways into streaks
      const k = p.px / sp.px;
      const n2 = 8;
      for (let j = 0; j < n2; j++) {
        const sy0 = (sp.h * j) / n2;
        const sh = sp.h / n2;
        const dx = (hash3(s.seed, seg.index * 97 + i * 11 + j, Math.floor(t * 30)) - 0.5) * W * 0.25 * smear;
        const stretch = 1 + 3 * smear * hash3(s.seed, i * 7 + j, 5);
        const x0 = cx - (sp.adv * k * stretch) / 2 - sp.ox * k * stretch + dx;
        c.drawImage(sp.canvas as unknown as CanvasImageSource, 0, sy0, sp.w, sh, x0, cy + (sp.cap * k) / 2 - sp.oy * k + sy0 * k, sp.w * k * stretch, sh * k);
      }
    } else drawCentered(c, sp, cx, cy, p.px);
  }
  c.restore();
  void light;
  void paintBg;
}

function drawBig(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string, light: boolean, paintBg: PaintBg, ghost = false) {
  const { n, landed } = rainShownAt(seg, t);
  if (n <= 0) return;
  const i = n - 1;
  const face = rainBigFace(s.bigFont);
  const word = clean(seg.words[i].text, style).toUpperCase();
  const capEm = capOf(face.family, face.weight, 0.7);
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0);
  const fit = rainBigFit(adv1, capEm, W, H, s, face.squeeze);
  const dt = t - landed;
  let k = 1;
  if (i === 0 && seg.scaleDown) k = rainEntryScale(dt, s.scaleDownFrom / 100, s.scaleDownSec);
  else if (s.popOn) k = rainEntryScale(dt, i === 0 ? s.popFrom / 100 : 1 - (1 - s.popFrom / 100) * 0.6, s.popSec);
  // the last word fades away at the end of the hold
  let alpha = 1;
  if (!ghost && i === seg.words.length - 1 && s.fadeSec > 0) {
    // fades over the last half of fadeSec here, the rest over the start of the next line
    const f0 = seg.until - Math.min(s.fadeSec * 0.5, Math.max(0, (seg.until - landed) * 0.6));
    if (t > f0) alpha = Math.max(0.6, 1 - 0.4 * ((t - f0) / Math.max(0.01, seg.until - f0)));
  }
  // one sprite per word at its largest size (the scale-down start), scaled every frame
  const top = i === 0 && seg.scaleDown ? Math.max(1, s.scaleDownFrom / 100) : 1;
  const sp = textSprite({ text: word, family: face.family, weight: face.weight, px: fit.px * top, color: ink });
  if (!sp) return;
  c.save();
  c.globalAlpha *= alpha;
  drawTorn(c, sp, W / 2, (s.textY / 100) * H, fit.px * k, fit.sx, s.slices, s.seed, seg.index * 64 + i, t);
  c.restore();
  void light;
  void paintBg;
}

function drawCircle(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>, paintBg: PaintBg) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const disc = light ? col.inkLight : col.inkDark;
  const txtColor = light ? mix(col.cloudLo, col.cloudHi, 0.75) : col.dark;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  const r = rainCircleRadius(seg, t, s) * H;
  c.save();
  c.fillStyle = disc;
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fill();
  // torn edge: a few horizontal slices of the disc pushed sideways (10 fps)
  if (s.circleTear > 0) {
    const tick = Math.floor(t * 10);
    const m = 6;
    for (let j = 0; j < m; j++) {
      if (hash3(s.seed, seg.index * 31 + tick, j) > 0.5) continue;
      const yy = (hash3(s.seed, seg.index * 31 + tick, j + 10) * 2 - 1) * r * 0.95;
      const bh = r * (0.015 + 0.03 * hash3(s.seed, tick, j + 20));
      const hw = Math.sqrt(Math.max(0, r * r - yy * yy));
      const dx = (hash3(s.seed, tick, j + 30) - 0.5) * r * 0.08 * (s.circleTear / 100);
      c.fillStyle = disc;
      c.fillRect(cx - hw + dx, cy + yy, hw * 2, bh);
    }
  }
  c.restore();
  drawSmallLine(c, seg, n, cx, cy, H, s, style, txtColor, Math.min(W * 0.9, r * 1.7));
  void paintBg;
}

function drawBars(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>, paintBg: PaintBg) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const band = light ? col.inkLight : col.inkDark;
  const txtColor = light ? col.inkDark : col.dark;
  const { h, deg } = rainBar(seg, n - 1, s);
  const lastStart = seg.words[seg.words.length - 1].start;
  let alpha = 1;
  if (s.barFadeSec > 0) {
    const f0 = seg.until - Math.min(s.barFadeSec, Math.max(0, (seg.until - lastStart) * 0.5));
    if (t > f0) alpha = Math.max(0, 1 - (t - f0) / Math.max(0.01, seg.until - f0));
  }
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  c.save();
  c.globalAlpha = alpha;
  c.translate(cx, cy);
  c.rotate((deg * Math.PI) / 180);
  c.fillStyle = band;
  const bw = Math.hypot(W, H) * 1.1;
  c.fillRect(-bw / 2, (-h * H) / 2, bw, h * H);
  c.restore();
  c.save();
  c.globalAlpha = alpha;
  drawSmallLine(c, seg, n, cx, cy, H, s, style, txtColor, W * 0.86);
  c.restore();
  void paintBg;
}

/** The small Coolvetica line (circle / bars), centred, shrunk to fit maxW. */
function drawSmallLine(c: Ctx, seg: RainSeg, n: number, cx: number, cy: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, color: string, maxW: number) {
  const face = rainSmallFace(s.smallFont);
  const text = seg.words
    .slice(0, n)
    .map((w) => clean(w.text, style))
    .join(' ');
  const capEm = capOf(face.family, face.weight, 0.7);
  let px = ((s.smallSize / 1000) * H) / capEm;
  const adv = measureAdvance(text, face.family, face.weight, px, -0.02);
  if (adv > maxW) px *= maxW / adv;
  const sp = textSprite({ text, family: face.family, weight: face.weight, px, color, tracking: -0.02 });
  if (sp) drawCentered(c, sp, cx, cy, px);
}
