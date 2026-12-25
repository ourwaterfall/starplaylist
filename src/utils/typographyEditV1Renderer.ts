/**
 * "typography edit v1" renderer: heavy caps laid out in one world (rows, justified stacks, turned
 * blocks) under a camera that glides from word to word (pan / zoom / roll), a new word landing light
 * and darkening, the intro strokes and the underline bar. Rules live in typographyEditV1Style.ts.
 *
 * A pure function of the lyric clock: the plan (layout + camera keys) is cached per lyrics/settings,
 * and each frame copies cached word sprites through one transform each (no per-frame text layout).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { textSprite, measureAdvance } from './textSpriteCache';
import { clipFadeAlpha, coarsePx, drawHandle, luma, typoDisplay, type TypoWord } from './typoEditCommon';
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

/** Sets ctx to map world units to the screen for camera `c`. */
function camTransform(ctx: CanvasRenderingContext2D, base: DOMMatrix | null, W: number, H: number, c: TypoV1Camera): void {
  const S = Math.min(W, H) * c.zoom;
  const cs = Math.cos(c.rot) * S;
  const sn = Math.sin(c.rot) * S;
  // screen = centre + R(rot) * S * (world - cam)
  const e = W / 2 - (cs * c.x - sn * c.y);
  const f = H / 2 - (sn * c.x + cs * c.y);
  if (base) ctx.setTransform(base);
  else ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.transform(cs, sn, -sn, cs, e, f);
}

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

  const drawWorld = (c: TypoV1Camera, alphaMul: number) => {
    camTransform(ctx, base, W, H, c);
    const px2screen = S * c.zoom;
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
      const sp = textSprite({ text: p.text, family: face.family, weight: face.weight, px: coarsePx(screenPx), color: col.text, tight: true });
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
      ctx.drawImage(sp.canvas, -sp.ox, -sp.oy);
      ctx.restore();
    }
  };

  // camera motion blur: faint copies where the camera was a moment ago while it moves fast
  if (s.camBlurOn && s.camBlur > 0) {
    const back = typoV1CameraAt(plan, s, t - 1 / 40);
    const dx = (back.x - cam.x) * S * cam.zoom;
    const dy = (back.y - cam.y) * S * cam.zoom;
    const dz = Math.abs(Math.log(back.zoom / cam.zoom)) * S;
    const dr = Math.abs(back.rot - cam.rot) * S * 0.5;
    const speed = Math.hypot(dx, dy) + dz + dr;
    if (speed > S * 0.03) {
      const amt = Math.min(1, (speed / (S * 0.08)) * (s.camBlur / 100));
      for (const f of [0.8, 0.6, 0.4, 0.2]) {
        const c = {
          x: cam.x + (back.x - cam.x) * f * 1.6,
          y: cam.y + (back.y - cam.y) * f * 1.6,
          zoom: cam.zoom * Math.pow(back.zoom / cam.zoom, f * 1.6),
          rot: cam.rot + (back.rot - cam.rot) * f * 1.6,
        };
        drawWorld(c, 0.16 * amt);
      }
    }
  }
  drawWorld(cam, 1);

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
