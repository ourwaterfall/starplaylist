/**
 * "typography edit v4" renderer: Bebas cards that spin / flip / converge / push in, hold tilted in 3D
 * (swinging and dimming on long holds), then fly at the camera, shrink away, or let the camera dive
 * through a letter's counter into the next card; the ending rewinds. Rules live in
 * typographyEditV4Style.ts. Pure function of the lyric clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { capOf, fontString, measureAdvance, textSprite } from './textSpriteCache';
import { canvasFontReady } from './fonts';
import { clipFadeAlpha, coarsePx, drawHandle, drawGlyphPlane, drawSpritePlane, VECTOR_GLYPH_PX, glyphLayout, poseApply, smooth, typoDisplay, type Cam, type Pose } from './typoEditCommon';
import { withResolvedWatermark } from './watermarkCreator';
import {
  planTypoV4,
  typoV4CardsAt,
  typoV4Colors,
  typoV4DiveScale,
  typoV4ExitLen,
  typoV4Face,
  typoV4MotionAt,
  typoV4RewindEnd,
  typoV4RewindTime,
  typographyEditV4Settings,
  type TypoV4Card,
  type TypographyEditV4Settings,
} from './typographyEditV4Style';

export interface TypographyEditV4FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

let sCache: { src: unknown; style: unknown; s: TypographyEditV4Settings } | null = null;
function settingsFor(style: LyricStyleConfig): TypographyEditV4Settings {
  if (sCache && sCache.src === style.typographyEditV4 && sCache.style === style) return sCache.s;
  const s = withResolvedWatermark(typographyEditV4Settings(style), style);
  sCache = { src: style.typographyEditV4, style, s };
  return s;
}
let pCache: { lyrics: LyricLine[]; key: string; cards: TypoV4Card[] } | null = null;
function planFor(lyrics: LyricLine[], s: TypographyEditV4Settings): TypoV4Card[] {
  const key = JSON.stringify(s);
  if (pCache && pCache.lyrics === lyrics && pCache.key === key) return pCache.cards;
  const cards = planTypoV4(lyrics, s);
  pCache = { lyrics, key, cards };
  return cards;
}

interface Placed {
  ch: string;
  /** Letter centre x and baseline y (px, card-local), font px. */
  x: number;
  y: number;
  px: number;
  li: number;
}

export function renderTypographyEditV4Frame(input: TypographyEditV4FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t0, lyrics, style } = input;
  const s = settingsFor(style);
  const col = typoV4Colors(s);
  const face = typoV4Face(s.font);
  const cards = planFor(lyrics, s);
  ctx.save();
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  const lastEnd = cards.length ? cards[cards.length - 1].leave : 0;
  const t = typoV4RewindTime(s, lastEnd, t0);
  const rewinding = s.rewindOn && t0 > lastEnd;
  const rewEnd = typoV4RewindEnd(s, lastEnd);
  const afterRewind = rewinding ? 1 - smooth((t0 - rewEnd) / 0.25) : 1;

  const cam: Cam = { cx: W / 2, cy: H / 2, f: Math.max(W, H) * 1.15 };
  const ready = canvasFontReady(fontString(face.weight, 64, face.family));
  const measure = (x: string) => measureAdvance(x, face.family, face.weight, 100) / 100;
  const cap = capOf(face.family, face.weight, 0.7);

  const layout = (c: TypoV4Card): { letters: Placed[]; px: number } => {
    const texts = c.words.map((w) => typoDisplay(w.text, style, s.textCase));
    const lays = texts.map((tx) => glyphLayout(tx, face.family + face.weight, measure, 0, ready));
    const sizes = texts.map((_, i) => (i === 0 ? 1 : s.pairSize / 100));
    const gap = 0.22;
    let wEm: number;
    let hEm: number;
    if (c.stacked) {
      wEm = Math.max(...lays.map((l, i) => l.adv * sizes[i]));
      hEm = sizes.reduce((a, b) => a + b * cap, 0) + gap * (sizes.length - 1);
    } else {
      wEm = lays.reduce((a, l, i) => a + l.adv * sizes[i], 0) + gap * (lays.length - 1);
      hEm = cap;
    }
    const px = Math.min(((s.fill / 100) * W) / Math.max(0.2, wEm), ((s.maxCap / 100) * H) / Math.max(0.2, hEm));
    const letters: Placed[] = [];
    let li = 0;
    if (c.stacked) {
      let y = -(hEm * px) / 2;
      lays.forEach((l, i) => {
        const fp = px * sizes[i];
        y += cap * fp;
        for (const g of l.glyphs) letters.push({ ch: g.ch, x: (g.cx - l.adv / 2) * fp, y, px: fp, li: li++ });
        y += gap * px;
      });
    } else {
      let x = -(wEm * px) / 2;
      const y = (cap * px) / 2;
      lays.forEach((l, i) => {
        const fp = px * sizes[i];
        for (const g of l.glyphs) letters.push({ ch: g.ch, x: x + g.cx * fp, y, px: fp, li: li++ });
        x += l.adv * fp + gap * px;
      });
    }
    return { letters, px };
  };

  const drawCard = (ctx: CanvasRenderingContext2D, c: TypoV4Card, tt: number, alphaMul: number): boolean => {
    const m = typoV4MotionAt(c, s, tt);
    let alpha = m.alpha * alphaMul * (1 - m.dim * 0.75) * afterRewind;
    if (alpha <= 0.003) return false;
    const { letters } = layout(c);
    const pose: Pose = { x: m.x * W, y: m.y * H, z: cam.f, rx: m.rx, ry: m.ry, rz: m.rz, s: m.s };
    if (m.dive > 0 && c.portal >= 0) {
      const L = letters[Math.min(letters.length - 1, c.portal)];
      pose.s *= typoV4DiveScale(m.dive);
      // centre the counter (the middle of the letter's cap height) while scaling
      const p = poseApply({ ...pose, x: 0, y: 0 }, L.x, L.y - cap * L.px * 0.5);
      const k = smooth(Math.min(1, m.dive * 2.5));
      pose.x = -p[0] * k + pose.x * (1 - k);
      pose.y = -p[1] * k + pose.y * (1 - k);
    }
    const n = letters.length;
    for (const L of letters) {
      const sx = L.x + (L.li - (n - 1) / 2) * m.spread * L.px;
      const p = poseApply(pose, sx, L.y - (cap * L.px) / 2);
      const lp: Pose = { x: p[0], y: p[1], z: p[2], rx: pose.rx, ry: pose.ry, rz: pose.rz, s: pose.s };
      const screen = (L.px * lp.s * cam.f) / Math.max(8, lp.z);
      if (screen < 1) continue;
      // cull letters far outside the frame (the dive throws most of them off)
      const sx2 = cam.cx + (p[0] * cam.f) / p[2];
      const sy2 = cam.cy + (p[1] * cam.f) / p[2];
      if (sx2 < -screen * 1.2 || sx2 > W + screen * 1.2 || sy2 < -screen * 1.2 || sy2 > H + screen * 1.2) continue;
      // a letter seen huge (the dive) is filled as a path at the size of a capped sprite's metrics
      const big = screen > VECTOR_GLYPH_PX;
      const sp = textSprite({ text: L.ch, family: face.family, weight: face.weight, px: coarsePx(Math.min(screen, VECTOR_GLYPH_PX)), color: col.text, tight: true });
      if (!sp) continue;
      if (big) drawGlyphPlane(ctx, sp, L.ch, fontString(face.weight, sp.px, face.family), col.text, L.px, lp, cam, alpha);
      else drawSpritePlane(ctx, sp, L.px, lp, cam, alpha, 1);
    }
    return true;
  };

  for (const c of typoV4CardsAt(cards, s, t)) {
    const moving = t > c.leave || t - c.start < s.entrySec * 0.7 || rewinding;
    if (s.smear > 0 && moving) {
      const step = (rewinding ? -1 : 1) * Math.max(typoV4ExitLen(c, s), s.entrySec) * 0.05;
      for (let k = 3; k >= 1; k--) drawCard(ctx, c, t - k * step, (0.2 * s.smear) / 100);
    }
    drawCard(ctx, c, t, 1);
  }
  if (s.wmShow && s.wmText) drawHandle(ctx, W, H, s.wmText, { pos: 'bottom', size: s.wmSize, opacity: s.wmOpacity, color: col.text, family: face.family, weight: face.weight, tracking: 0.08 });
  const fa = clipFadeAlpha(t0, input.durationSec, s.fadeIn, s.fadeOut);
  if (fa > 0.002) {
    ctx.globalAlpha = fa;
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
