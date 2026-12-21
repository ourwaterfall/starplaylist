/**
 * kenn v1 (draft) renderer (style id kenn-v1-hark). All timing / layout decisions are pure and
 * tested in kennHarkStyle.ts; this file only draws them.
 *
 * Per frame:
 *  1. flat background (the shot's colour), or the circle wipe growing in the next shot's colour;
 *  2. big-word ghost (zoom echo) in a mid tone, straight on the frame;
 *  3. the text of the shot on an offscreen TEXT LAYER (fg colour on transparent): small lines /
 *     karaoke outlines / condensed giant words squeezed to bigWidth %, the split band cut out with
 *     the next line in it, the watermark under giant words;
 *  4. dust specks + hair scratches XOR-ed into that layer (light inside the letters, dark next to
 *     them, like the reference's inverted grunge), a new pattern every reference frame;
 *  5. the layer composited with stretch-in (first 2 frames) or the exit smear (copies along the
 *     motion), then the red script word on top.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  KENN_BIG_CAP,
  KENN_BIG_CAP_H,
  KENN_BIG_MAX_W,
  KENN_BLOCK2_SIZE,
  KENN_FRAME,
  KENN_KARAOKE_SIZE,
  KENN_LINE_PITCH,
  KENN_ROW_W,
  KENN_SANS_XH,
  KENN_SMEAR_LONG_PX,
  KENN_SMEAR_PX,
  KENN_SPLIT_SUB_W,
  KENN_TEXT_PX,
  KENN_THIN_SIZE,
  KENN_VSMEAR_PX,
  KENN_WM_PX,
  KENN_WM_Y,
  chunkText,
  echoState,
  exitSmear,
  karaokeActive,
  kennDust,
  kennHarkSettings,
  planKenn,
  shotAt,
  splitState,
  stretchScale,
  wipeRadius,
  wrapRows,
  type KennSettings,
  type KennShot,
} from './kennHarkStyle';
import { KH_COND, KH_SANS, KH_SCRIPT, ensureKennHarkFonts } from './kennHarkFonts';

export interface KennHarkFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
}

let planCache: { lyrics: LyricLine[] | null; key: string; shots: KennShot[] } = { lyrics: null, key: '', shots: [] };
function shotsFor(lyrics: LyricLine[], s: KennSettings): KennShot[] {
  const key = JSON.stringify(s) + '|' + lyrics.length + '|' + lyrics.map((l) => `${l.start}:${l.end}:${l.text}`).join('\n').length;
  if (planCache.lyrics !== lyrics || planCache.key !== key) planCache = { lyrics, key, shots: planKenn(lyrics, s) };
  return planCache.shots;
}

let layerCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
function getLayer(w: number, h: number): { c: HTMLCanvasElement | OffscreenCanvas; x: CanvasRenderingContext2D } | null {
  if (!layerCanvas) {
    if (typeof OffscreenCanvas !== 'undefined') layerCanvas = new OffscreenCanvas(w, h);
    else if (typeof document !== 'undefined') layerCanvas = document.createElement('canvas');
    else return null;
  }
  if (layerCanvas.width !== w) layerCanvas.width = w;
  if (layerCanvas.height !== h) layerCanvas.height = h;
  const x = layerCanvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!x) return null;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  x.clearRect(0, 0, w, h);
  return { c: layerCanvas, x };
}

function mix(a: string, b: string, k: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (sh: number) => Math.round(((pa >> sh) & 255) * (1 - k) + ((pb >> sh) & 255) * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function setTracking(x: CanvasRenderingContext2D, px: number) {
  const c = x as unknown as { letterSpacing?: string };
  if ('letterSpacing' in x) c.letterSpacing = `${px.toFixed(2)}px`;
}

type Box = { x0: number; y0: number; x1: number; y1: number };
const grow = (b: Box | null, x0: number, y0: number, x1: number, y1: number): Box =>
  b ? { x0: Math.min(b.x0, x0), y0: Math.min(b.y0, y0), x1: Math.max(b.x1, x1), y1: Math.max(b.y1, y1) } : { x0, y0, x1, y1 };

/** Small lyric kinds. Returns the ink box. */
function drawSmall(x: CanvasRenderingContext2D, shot: KennShot, t: number, W: number, H: number, S: number, s: KennSettings, fg: string): Box | null {
  const kind = shot.kind;
  let px = S * KENN_TEXT_PX * (s.textSize / 100);
  let weight = 800;
  let family = KH_SANS;
  let upper = false;
  if (kind === 'karaoke') {
    px *= KENN_KARAOKE_SIZE;
    upper = true;
  } else if (kind === 'block') px *= KENN_BLOCK2_SIZE;
  else if (kind === 'thin') {
    px *= KENN_THIN_SIZE;
    weight = 400;
    family = '"Inter", "Onest", Arial, sans-serif';
  }
  const texts = shot.words.map((w) => (upper ? w.text.toUpperCase() : w.text));
  const font = (p: number) => `${weight} ${p.toFixed(1)}px ${family}`;
  const maxW = W * (KENN_ROW_W[kind as keyof typeof KENN_ROW_W] ?? 0.94);
  // rows from the FULL line (so words keep their slot as the line builds), shrink to fit 3 rows
  let rows: number[][] = [];
  let widths: number[] = [];
  let space = 0;
  for (let tries = 0; tries < 6; tries++) {
    x.font = font(px);
    setTracking(x, (s.tracking / 100) * px);
    widths = texts.map((tx) => x.measureText(tx).width);
    space = x.measureText(' ').width;
    rows = wrapRows(widths, space, maxW);
    if (rows.length <= 3 && Math.max(...widths) <= maxW) break;
    px *= 0.88;
  }
  x.font = font(px);
  const visible = (i: number): boolean => {
    if (kind === 'word' || kind === 'wordc') return i === shot.count;
    if (kind === 'karaoke' || kind === 'block') return true;
    return i < shot.count;
  };
  const pitch = px * KENN_LINE_PITCH;
  const xh = px * KENN_SANS_XH;
  const cy = H * (s.position / 100);
  let box: Box | null = null;
  const active = kind === 'karaoke' ? karaokeActive(shot.words, t) : -1;
  x.fillStyle = fg;
  x.strokeStyle = fg;
  x.lineJoin = 'round';
  x.textBaseline = 'alphabetic';
  x.textAlign = 'left';
  // build / stack / thin re-centre on the words shown so far (reference); word / karaoke / block
  // keep the full line's layout
  const recenter = kind === 'build' || kind === 'stack' || kind === 'thin';
  const shownRows = recenter ? rows.map((r) => r.filter(visible)).filter((r) => r.length) : rows;
  if (kind === 'wordc') {
    const i = shot.count;
    const w = widths[i] ?? 0;
    const bx = (W - w) / 2;
    const by = cy + xh / 2;
    x.fillText(texts[i] ?? '', bx, by);
    return grow(null, bx, by - px * 0.8, bx + w, by + px * 0.25);
  }
  const n = shownRows.length;
  shownRows.forEach((r, ri) => {
    const rowW = r.reduce((a, i, k) => a + widths[i] + (k ? space : 0), 0);
    let bx = (W - rowW) / 2;
    const by = cy + xh / 2 + (ri - (n - 1) / 2) * pitch;
    r.forEach((i) => {
      if (visible(i)) {
        if (kind === 'karaoke' && i !== active) {
          x.lineWidth = Math.max(1, px * 0.035);
          x.strokeText(texts[i], bx, by);
        } else x.fillText(texts[i], bx, by);
        box = grow(box, bx, by - px * 0.8, bx + widths[i], by + px * 0.25);
      }
      bx += widths[i] + space;
    });
  });
  return box;
}

/** Condensed giant word(s). Returns the ink box and the drawn width. */
function drawBig(x: CanvasRenderingContext2D, shot: KennShot, t: number, W: number, H: number, S: number, s: KennSettings, fg: string, scale: number): { box: Box; width: number; text: string } {
  const full = (shot.bigText ?? '').replace(/[’']/g, '');
  const shown = shot.chunkStyle === 'outline' ? full : chunkText(shot, t).replace(/[’']/g, '');
  const filledPrefix = shot.chunkStyle === 'outline' ? chunkText(shot, t).replace(/[’']/g, '') : shown;
  const capH = S * KENN_BIG_CAP_H * (s.bigSize / 100);
  let px = capH / KENN_BIG_CAP;
  const sq = s.bigWidth / 100;
  x.font = `800 ${px.toFixed(1)}px ${KH_COND}`;
  setTracking(x, 0);
  // the WHOLE word decides the size (a syllable reveal never jumps in size)
  let wFull = x.measureText(full).width * sq;
  if (wFull > W * KENN_BIG_MAX_W) {
    px *= (W * KENN_BIG_MAX_W) / wFull;
    x.font = `800 ${px.toFixed(1)}px ${KH_COND}`;
    wFull = x.measureText(full).width * sq;
  }
  const cap = px * KENN_BIG_CAP;
  const wShown = x.measureText(shown).width * sq;
  const cx = W / 2;
  const cy = H / 2;
  x.save();
  x.translate(cx, cy);
  x.scale(scale * sq, scale);
  x.fillStyle = fg;
  x.strokeStyle = fg;
  x.textBaseline = 'alphabetic';
  x.textAlign = 'left';
  const left = -wShown / sq / 2;
  const base = cap / 2;
  if (shot.chunkStyle === 'outline') {
    // first part solid, the rest outlined (karaoke-like fill)
    const pre = full.startsWith(filledPrefix) ? filledPrefix : '';
    const preW = x.measureText(pre).width;
    x.fillText(pre, left, base);
    x.lineWidth = Math.max(1.5, px * 0.012);
    x.strokeText(full.slice(pre.length), left + preW, base);
  } else x.fillText(shown, left, base);
  x.restore();
  const hw = (wShown * scale) / 2;
  return { box: { x0: cx - hw, y0: cy - (cap * scale) / 2, x1: cx + hw, y1: cy + (cap * scale) / 2 }, width: wShown, text: shown };
}

function drawDust(x: CanvasRenderingContext2D, box: Box, S: number, t: number, s: KennSettings, fg: string) {
  if (s.grunge <= 0) return;
  const pad = S * 0.04;
  const b = { x: box.x0 - pad, y: box.y0 - pad, w: box.x1 - box.x0 + 2 * pad, h: box.y1 - box.y0 + 2 * pad };
  const frame = Math.floor(t / KENN_FRAME + 1e-6);
  const d = kennDust(b, S, frame, s.grunge);
  x.save();
  x.globalCompositeOperation = 'xor';
  x.fillStyle = fg;
  x.strokeStyle = fg;
  for (const p of d.specks) {
    x.beginPath();
    x.ellipse(p.x, p.y, p.rx, p.ry, p.rot, 0, Math.PI * 2);
    x.fill();
  }
  x.lineCap = 'round';
  for (const c of d.scratches) {
    x.lineWidth = c.w;
    x.beginPath();
    c.pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
    x.stroke();
  }
  x.restore();
}

export function renderKennHarkFrame(i: KennHarkFrameInput): void {
  const { ctx, width: W, height: H } = i;
  const t = i.timeSec;
  const S = Math.min(W, H);
  const s = kennHarkSettings(i.style);
  void ensureKennHarkFonts();
  const lyrics = Array.isArray(i.lyrics) ? i.lyrics : [];
  const shots = shotsFor(lyrics, s);
  const k = shotAt(shots, t);
  let shot: KennShot | null = k >= 0 ? shots[k] : null;
  // between shots (circle wipe lead): keep the last shot's colour, no text
  let prevIdx = k;
  if (k < 0) {
    prevIdx = -1;
    for (let j = 0; j < shots.length && shots[j].t0 <= t; j++) prevIdx = j;
    shot = null;
  }
  const colourShot = prevIdx >= 0 ? shots[prevIdx] : null;
  const dark = colourShot ? colourShot.dark : !s.startLight;
  const bg = dark ? s.darkColor : s.lightColor;
  const fg = dark ? s.lightColor : s.darkColor;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // circle wipe into the next (wiped) shot
  let next: KennShot | undefined;
  for (let j = Math.max(0, prevIdx + 1); j < shots.length; j++) {
    if (shots[j].t0 > t) {
      next = shots[j];
      break;
    }
  }
  const wr = wipeRadius(next, t);
  if (wr !== null && next) {
    ctx.fillStyle = next.dark ? s.darkColor : s.lightColor;
    if (wr === Infinity) ctx.fillRect(0, 0, W, H);
    else {
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, wr * H, 0, Math.PI * 2);
      ctx.fill();
    }
    shot = null; // the outgoing text is gone once the wipe starts
  }

  if (shot && shot.kind !== 'blank') {
    const isBig = shot.kind === 'big' || shot.kind === 'bigword';
    const layer = getLayer(W, H);
    if (layer) {
      const x = layer.x;
      let box: Box | null = null;
      let bigInfo: { box: Box; width: number; text: string } | null = null;
      if (isBig) {
        const e = echoState(shot, t);
        // ghost copy of the word, zoomed, in a mid tone, behind everything (drawn on the frame)
        if (e.ghostAlpha > 0.01) {
          const g = getLayer(W, H);
          if (g) {
            drawBig(g.x, shot, t, W, H, S, s, mix(bg, fg, 0.5), e.ghostScale);
            ctx.globalAlpha = Math.min(1, e.ghostAlpha);
            ctx.drawImage(g.c as CanvasImageSource, 0, 0);
            ctx.globalAlpha = 1;
            g.x.clearRect(0, 0, W, H);
          }
        }
        bigInfo = drawBig(x, shot, t, W, H, S, s, fg, e.main);
        box = bigInfo.box;
        // split: band through the middle, the next line inside it
        const sp = splitState(shot, t);
        if (sp.half > 0) {
          const hh = sp.half * S;
          x.save();
          x.globalCompositeOperation = 'destination-out';
          x.fillRect(0, H / 2 - hh, W, 2 * hh);
          x.restore();
          if (sp.sub && shot.split) {
            const target = bigInfo.width * KENN_SPLIT_SUB_W;
            let px = hh * 1.05;
            x.font = `800 ${px.toFixed(1)}px ${KH_SANS}`;
            setTracking(x, -0.02 * px);
            const w0 = x.measureText(shot.split.text).width;
            if (w0 > target) {
              px *= target / w0;
              x.font = `800 ${px.toFixed(1)}px ${KH_SANS}`;
            }
            x.fillStyle = fg;
            x.textAlign = 'center';
            x.textBaseline = 'middle';
            x.fillText(shot.split.text, W / 2, H / 2);
            x.textAlign = 'left';
            x.textBaseline = 'alphabetic';
          }
        }
      } else box = drawSmall(x, shot, t, W, H, S, s, fg);

      // watermark: the user's handle (blank = none), under giant words (reference) or always
      const wm = (i.style.watermarkText ?? '').trim();
      if (wm && (isBig || s.wmPlace === 'always')) {
        const px = S * KENN_WM_PX;
        x.font = `800 ${px.toFixed(1)}px ${KH_SANS}`;
        setTracking(x, -0.02 * px);
        x.fillStyle = fg;
        x.textAlign = 'center';
        x.textBaseline = 'alphabetic';
        x.fillText(wm, W / 2, H * KENN_WM_Y);
        x.textAlign = 'left';
        box = grow(box, W / 2 - px * wm.length * 0.3, H * KENN_WM_Y - px, W / 2 + px * wm.length * 0.3, H * KENN_WM_Y + px * 0.3);
      }
      if (box) drawDust(x, box, S, t, s, fg);

      // composite: stretch-in, or the exit smear, or plain
      const st = stretchScale(shot, t);
      const sm = exitSmear(shot, t);
      const src = layer.c as CanvasImageSource;
      if (st.sy !== 1 || st.sx !== 1) {
        const ccy = box ? (box.y0 + box.y1) / 2 : H / 2;
        ctx.save();
        ctx.translate(W / 2, ccy);
        ctx.scale(st.sx, st.sy);
        ctx.translate(-W / 2, -ccy);
        ctx.drawImage(src, 0, 0);
        ctx.restore();
      } else if (sm.dir && s.smear > 0) {
        const amt = s.smear / 100;
        const dist = sm.dir === 'v' ? H * KENN_VSMEAR_PX * amt * sm.k : W * (shot.exit === 'hl' ? KENN_SMEAR_LONG_PX : KENN_SMEAR_PX) * amt * sm.k;
        const n = 6;
        for (let c = 0; c < n; c++) {
          const off = (c / (n - 1) - 0.5) * 2 * dist;
          ctx.globalAlpha = c === 0 ? 1 : 1 / (c + 1);
          ctx.drawImage(src, sm.dir === 'h' ? off : 0, sm.dir === 'v' ? off : 0);
        }
        ctx.globalAlpha = 1;
      } else ctx.drawImage(src, 0, 0);

      // red script copy of the word over giant words
      if (isBig && shot.script && bigInfo) {
        const word = (shot.bigText ?? '').toLowerCase().replace(/^\p{L}/u, (m) => m.toUpperCase());
        let px = S * 0.2;
        ctx.font = `400 ${px.toFixed(1)}px ${KH_SCRIPT}`;
        const w0 = ctx.measureText(word).width;
        const target = bigInfo.width * 0.53;
        if (w0 > 0) px *= target / w0;
        ctx.font = `400 ${px.toFixed(1)}px ${KH_SCRIPT}`;
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate((-6 * Math.PI) / 180);
        ctx.fillStyle = s.accentColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(word, 0, 0);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}
