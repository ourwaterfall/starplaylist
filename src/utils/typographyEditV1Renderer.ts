/**
 * "typography edit v1" renderer: heavy caps laid out in one world (rows, justified stacks, turned
 * blocks) under a camera that glides from word to word (pan / zoom / roll), a new word landing light
 * and darkening, the intro strokes and the underline bar. Rules live in typographyEditV1Style.ts.
 *
 * A pure function of the lyric clock: the plan (layout + camera keys) is cached per lyrics/settings,
 * and each frame copies cached word sprites through one transform each (no per-frame text layout).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { fontString, textSprite, measureAdvance } from './textSpriteCache';
import { scratchCanvas } from './scratchCanvas';
import { VECTOR_GLYPH_PX, clipFadeAlpha, coarsePx, drawHandle, luma, typoDisplay, type TypoWord } from './typoEditCommon';
import { withResolvedWatermark } from './watermarkCreator';
import {
  TYPO_V1_CAP,
  planTypoV1,
  typoV1CameraAt,
  typoV1Colors,
  typoV1Face,
  typoV1IntroAt,
  typoV1LandAt,
  typographyEditV1Settings,
  wordIndexAt,
  type TypoV1Camera,
  type TypoV1Plan,
  type TypographyEditV1Settings,
} from './typographyEditV1Style';
import { typoWords } from './typoEditCommon';

export interface TypographyEditV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

let sCache: { src: unknown; style: unknown; s: TypographyEditV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): TypographyEditV1Settings {
  if (sCache && sCache.src === style.typographyEditV1 && sCache.style === style) return sCache.s;
  const s = withResolvedWatermark(typographyEditV1Settings(style), style);
  sCache = { src: style.typographyEditV1, style, s };
  return s;
}

let pCache: { lyrics: LyricLine[]; key: string; plan: TypoV1Plan; words: TypoWord[] } | null = null;
function planFor(lyrics: LyricLine[], s: TypographyEditV1Settings, style: LyricStyleConfig, family: string, weight: number): { plan: TypoV1Plan; words: TypoWord[] } {
  const key = JSON.stringify([s, family, weight, style.blurProfanity !== false]);
  if (pCache && pCache.lyrics === lyrics && pCache.key === key) return pCache;
  const measure = (text: string) => measureAdvance(text, family, weight, 100) / 100;
  const plan = planTypoV1(lyrics, s, measure, (w) => typoDisplay(w.text, style, s.textCase));
  pCache = { lyrics, key, plan, words: typoWords(lyrics) };
  return pCache;
}

let lsCache: { words: TypoWord[]; starts: number[] } | null = null;
function lineStartsFor(words: TypoWord[]): number[] {
  if (lsCache && lsCache.words === words) return lsCache.starts;
  const starts: number[] = [];
  for (const w of words) if (starts[w.line] === undefined) starts[w.line] = w.start;
  lsCache = { words, starts };
  return starts;
}

/** The camera's world -> screen affine [a, b, c, d, e, f] (screen = centre + R(rot) * S * (world - cam)). */
function camMatrix(W: number, H: number, c: TypoV1Camera): [number, number, number, number, number, number] {
  const S = Math.min(W, H) * c.zoom;
  const cs = Math.cos(c.rot) * S;
  const sn = Math.sin(c.rot) * S;
  return [cs, sn, -sn, cs, W / 2 - (cs * c.x - sn * c.y), H / 2 - (sn * c.x + cs * c.y)];
}

type Aff = [number, number, number, number, number, number];
function affMul(m: Aff, n: Aff): Aff {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}
function affInv(m: Aff): Aff {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** Sets ctx to map world units to the screen for camera `c` (after `base`, or a uniform `pre` scale). */
function camTransform(ctx: CanvasRenderingContext2D, base: DOMMatrix | null, W: number, H: number, c: TypoV1Camera, pre = 1): void {
  if (base) ctx.setTransform(base);
  else ctx.setTransform(pre, 0, 0, pre, 0, 0);
  const m = camMatrix(W, H, c);
  ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
}

/** Linear size of the motion-blur buffer vs the frame: the trail copies are soft anyway. */
export const TYPO_V1_BLUR_SCALE = 0.25;

export function renderTypographyEditV1Frame(input: TypographyEditV1FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = input;
  const s = settingsFor(style);
  const col = typoV1Colors(s);
  const face = typoV1Face(s.font);
  const { plan, words } = planFor(lyrics, s, style, face.family, face.weight);
  const base = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;

  ctx.save();
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);

  const cam = typoV1CameraAt(plan, s, t);
  const S = Math.min(W, H);
  // a new word lands at the accent's lightness: the alpha of the text colour that gives it over the bg
  const lb = luma(col.bg);
  const lt = luma(col.text);
  const la = luma(col.accent);
  const a0 = Math.abs(lb - lt) > 0.05 ? Math.max(0.05, Math.min(1, (la - lb) / (lt - lb))) : 0.35;
  const lineStarts = lineStartsFor(words);
  const cur = wordIndexAt(words, t);
  const curLine = cur >= 0 ? words[cur].line : -1;

  const drawWorld = (ctx: CanvasRenderingContext2D, base: DOMMatrix | null, c: TypoV1Camera, alphaMul: number, pre = 1) => {
    camTransform(ctx, base, W, H, c, pre);
    const px2screen = S * c.zoom * pre;
    // underline bars
    ctx.fillStyle = col.text;
    const intro = plan.placed.length ? typoV1IntroAt(s, plan.placed[0].w.start, t) : -1;
    for (const b of plan.bars) {
      let grow = 1;
      if (b.block === 0 && s.introOn) grow = intro >= 0 ? Math.min(1, intro * 1.15) : t < b.t ? 0 : 1;
      else grow = Math.min(1, Math.max(0, (t - b.t + 0.05) / 0.3));
      if (grow <= 0) continue;
      const age = curLine - b.block;
      const fade = age > s.keepLines ? 0 : 1;
      if (fade <= 0) continue;
      ctx.save();
      ctx.translate(b.ox, b.oy);
      ctx.rotate(b.rot);
      ctx.globalAlpha = alphaMul;
      const x1 = b.x0 + (b.x1 - b.x0) * (1 - Math.pow(1 - grow, 2));
      ctx.fillRect(b.x0, b.y, x1 - b.x0, b.thick);
      ctx.restore();
    }
    for (const p of plan.placed) {
      const dt = t - p.w.start;
      if (dt < 0) continue;
      const age = curLine - p.w.line;
      let alpha = 1;
      if (age > s.keepLines) continue;
      if (age === s.keepLines) {
        // fades out over the next line's first 0.3 s
        const nextStart = lineStarts[p.w.line + s.keepLines] ?? t;
        alpha = Math.max(0, 1 - (t - nextStart) / 0.3);
        if (alpha <= 0) continue;
      }
      const land = typoV1LandAt(s, dt);
      alpha *= a0 + (1 - a0) * land;
      const pop = 1 + (s.landOn ? (s.landScale / 100 - 1) * (1 - land) : 0);
      const screenPx = p.em * px2screen * pop;
      if (screenPx < 1.5) continue;
      // cull: the word's centre far outside the frame
      // a word at a readable size is filled as text (a filtered sprite copy under the camera's
      // turn costs several times more on a software canvas); the capped sprite gives the metrics
      const vec = screenPx >= VECTOR_GLYPH_PX;
      const sp = textSprite({ text: p.text, family: face.family, weight: face.weight, px: coarsePx(vec ? VECTOR_GLYPH_PX : screenPx), color: col.text, tight: true });
      if (!sp) continue;
      const k = (p.em * pop) / sp.px;
      ctx.save();
      // scale about the word centre for the pop
      const cxw = p.adv / 2;
      const cyw = (-p.em * TYPO_V1_CAP) / 2;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.translate(cxw, cyw);
      ctx.scale(k, k);
      ctx.translate(-(sp.adv / 2), sp.cap / 2);
      ctx.globalAlpha = alpha * alphaMul;
      if (vec) {
        ctx.font = fontString(face.weight, sp.px, face.family);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        if (typeof (ctx as { letterSpacing?: unknown }).letterSpacing === 'string') (ctx as { letterSpacing: string }).letterSpacing = '0px';
        ctx.fillStyle = col.text;
        ctx.fillText(p.text, 0, 0);
      } else ctx.drawImage(sp.canvas, -sp.ox, -sp.oy);
      ctx.restore();
    }
  };

  // camera motion blur: faint copies where the camera was a moment ago while it moves fast. The world
  // is drawn once into a quarter-size buffer; the copies are that buffer re-projected through each trail
  // camera (exact for a flat world), accumulated at low res and laid under the sharp frame in one blit.
  if (s.camBlurOn && s.camBlur > 0) {
    const back = typoV1CameraAt(plan, s, t - 1 / 40);
    const dx = (back.x - cam.x) * S * cam.zoom;
    const dy = (back.y - cam.y) * S * cam.zoom;
    const dz = Math.abs(Math.log(back.zoom / cam.zoom)) * S;
    const dr = Math.abs(back.rot - cam.rot) * S * 0.5;
    const speed = Math.hypot(dx, dy) + dz + dr;
    if (speed > S * 0.03) {
      const amt = Math.min(1, (speed / (S * 0.08)) * (s.camBlur / 100));
      const k = TYPO_V1_BLUR_SCALE;
      const bw = Math.max(1, Math.ceil(W * k));
      const bh = Math.max(1, Math.ceil(H * k));
      const src = scratchCanvas('typoV1-blur-src', bw, bh);
      const acc = scratchCanvas('typoV1-blur-acc', bw, bh);
      if (src && acc) {
        const sc = src.ctx as CanvasRenderingContext2D;
        const ac = acc.ctx as CanvasRenderingContext2D;
        sc.setTransform(1, 0, 0, 1, 0, 0);
        sc.clearRect(0, 0, bw, bh);
        sc.save();
        drawWorld(sc, null, cam, 1, k);
        sc.restore();
        ac.setTransform(1, 0, 0, 1, 0, 0);
        ac.clearRect(0, 0, bw, bh);
        ac.imageSmoothingEnabled = true;
        // buffer px -> world (via the live camera) -> buffer px of trail camera f
        const toWorld = affInv(camMatrix(W, H, cam));
        for (const f of [0.8, 0.6, 0.4, 0.2]) {
          const c = {
            x: cam.x + (back.x - cam.x) * f * 1.6,
            y: cam.y + (back.y - cam.y) * f * 1.6,
            zoom: cam.zoom * Math.pow(back.zoom / cam.zoom, f * 1.6),
            rot: cam.rot + (back.rot - cam.rot) * f * 1.6,
          };
          const m = affMul(camMatrix(W, H, c), toWorld); // main px -> main px
          ac.setTransform(m[0], m[1], m[2], m[3], m[4] * k, m[5] * k);
          ac.globalAlpha = 0.16 * amt;
          ac.drawImage(src.canvas, 0, 0);
        }
        ac.globalAlpha = 1;
        if (base) ctx.setTransform(base);
        else ctx.setTransform(1, 0, 0, 1, 0, 0);
        // upscale in two steps: a smoothed 2x (cheap at this size), then a nearest-neighbour 2x to the
        // frame. A smoothed full-frame upscale costs ~5x a plain copy on a software canvas; the ghosts
        // are soft enough that the final 2x2 pixel steps do not show.
        const mid = scratchCanvas('typoV1-blur-mid', bw * 2, bh * 2);
        if (mid) {
          const mc = mid.ctx as CanvasRenderingContext2D;
          mc.setTransform(1, 0, 0, 1, 0, 0);
          mc.clearRect(0, 0, bw * 2, bh * 2);
          mc.imageSmoothingEnabled = true;
          mc.drawImage(acc.canvas, 0, 0, bw * 2, bh * 2);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(mid.canvas, 0, 0, bw * 2, bh * 2, 0, 0, bw / k, bh / k);
          ctx.imageSmoothingEnabled = true;
        }
      }
    }
  }
  drawWorld(ctx, base, cam, 1);

  // intro stroke (screen space)
  if (base) ctx.setTransform(base);
  else ctx.setTransform(1, 0, 0, 1, 0, 0);
  const intro = plan.placed.length ? typoV1IntroAt(s, plan.placed[0].w.start, t) : -1;
  if (intro >= 0 && intro < 1) {
    const u = intro;
    const x = W * (0.82 - 0.7 * u);
    const y = H * (-0.4 + 1.85 * u);
    const ang = -1.02; // ~58 deg up to the right
    const len = S * 0.62;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = col.text;
    ctx.globalAlpha = Math.min(1, (1 - u) * 6);
    ctx.fillRect(-len / 2, -S * 0.014, len, S * 0.028);
    ctx.restore();
  }

  // watermark
  if (s.wmShow && s.wmText) drawHandle(ctx, W, H, s.wmText, { pos: 'bottom', size: s.wmSize, opacity: s.wmOpacity, color: col.text, family: face.family, weight: 700 });

  // fade from / to the palette's dark at the clip ends
  const fa = clipFadeAlpha(t, input.durationSec, s.fadeIn, s.fadeOut);
  if (fa > 0.002) {
    ctx.globalAlpha = fa;
    ctx.fillStyle = col.dark;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
