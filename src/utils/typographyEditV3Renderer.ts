/**
 * "typography edit v3" renderer: one big condensed card at a time in 3D (turned + perspective),
 * letters cascading in, the card turning while it holds, then whipping away grey with a smear (or
 * its letters vanishing, or breaking apart) while the next card types in; a handwritten signature at
 * the end. Rules live in typographyEditV3Style.ts. Pure function of the lyric clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { capOf, measureAdvance, textSprite, fontString } from './textSpriteCache';
import { canvasFontReady } from './fonts';
import { clipFadeAlpha, coarsePx, drawHandle, drawGlyphPlane, drawSpritePlane, VECTOR_GLYPH_PX, glyphLayout, hash3, poseApply, smooth, typoDisplay, type Cam, type Pose } from './typoEditCommon';
import { withResolvedWatermark } from './watermarkCreator';
import {
  exitLength,
  planTypoV3,
  typoV3CardsAt,
  typoV3Colors,
  typoV3ExitAt,
  typoV3Face,
  typoV3HoldPose,
  typoV3LetterLand,
  typoV3LetterStart,
  typoV3SigFace,
  typoV3WhipEase,
  typographyEditV3Settings,
  type TypoV3Card,
  type TypographyEditV3Settings,
} from './typographyEditV3Style';

export interface TypographyEditV3FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

let sCache: { src: unknown; style: unknown; s: TypographyEditV3Settings } | null = null;
function settingsFor(style: LyricStyleConfig): TypographyEditV3Settings {
  if (sCache && sCache.src === style.typographyEditV3 && sCache.style === style) return sCache.s;
  const s = withResolvedWatermark(typographyEditV3Settings(style), style);
  sCache = { src: style.typographyEditV3, style, s };
  return s;
}
let pCache: { lyrics: LyricLine[]; key: string; cards: TypoV3Card[] } | null = null;
function planFor(lyrics: LyricLine[], s: TypographyEditV3Settings): TypoV3Card[] {
  const key = [s.seed, s.pairWords, s.holdMax, s.rollOn, s.rollRange, s.rollDrift, s.perspOn, s.perspX, s.perspY, s.vanishChance, s.shatterOn, s.shatterChance].join('|');
  if (pCache && pCache.lyrics === lyrics && pCache.key === key) return pCache.cards;
  const cards = planTypoV3(lyrics, s);
  pCache = { lyrics, key, cards };
  return cards;
}

export function renderTypographyEditV3Frame(input: TypographyEditV3FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = input;
  const s = settingsFor(style);
  const col = typoV3Colors(s);
  const face = typoV3Face(s.font);
  const cards = planFor(lyrics, s);
  ctx.save();
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  const cam: Cam = { cx: W / 2, cy: H / 2, f: Math.max(W, H) * 1.25 };
  const ready = canvasFontReady(fontString(face.weight, 64, face.family));
  const measure = (x: string) => measureAdvance(x, face.family, face.weight, 100) / 100;
  const cap = capOf(face.family, face.weight, 0.72);
  const track = s.letterSpacing / 100;

  const drawCard = (c: TypoV3Card, tt: number, alphaMul: number) => {
    const texts = c.words.map((w) => typoDisplay(w.text, style, s.textCase));
    const full = texts.join(' ');
    const lay = glyphLayout(full, face.family + face.weight, measure, track, ready);
    const px = Math.min((s.fill / 100) * W / Math.max(0.2, lay.adv), ((s.maxCap / 100) * H) / cap);
    const hold = typoV3HoldPose(c, tt);
    const ex = typoV3ExitAt(c, s, tt);
    const whip = c.exit === 'whip' && s.whipOn ? typoV3WhipEase(ex) : 0;
    const entry = 0.88 + 0.12 * smooth((tt - c.start) / 0.3);
    const pose: Pose = {
      x: 0,
      y: 0,
      z: cam.f,
      rx: hold.rx,
      ry: hold.ry,
      rz: hold.roll + c.dir * (s.whipTurn * Math.PI / 180) * whip,
      s: entry * (1 + (s.whipScale / 100 - 1) * whip),
    };
    let alpha = alphaMul;
    if (c.exit === 'whip') alpha *= s.whipOn ? 1 - smooth(ex * 1.05) : ex > 0 ? 0 : 1;
    if (alpha <= 0.003) return;
    // which word each glyph belongs to
    let wi = 0;
    let wordStartChar = 0;
    const bounds: number[] = [];
    let acc = 0;
    for (const tx of texts) {
      bounds.push(acc);
      acc += Array.from(tx).length + 1;
    }
    for (const g of lay.glyphs) {
      // char index of this glyph in `full`
      const ci = charIndex(full, g.li);
      while (wi + 1 < bounds.length && ci >= bounds[wi + 1]) wi++;
      wordStartChar = bounds[wi];
      const inWord = ci - wordStartChar;
      const nLetters = Array.from(texts[wi]).length;
      const ls = typoV3LetterStart(c, wi, inWord, nLetters, s);
      const land = typoV3LetterLand(s, tt - ls);
      if (land <= 0) continue;
      let la = Math.min(1, land * 1.7);
      const sc = (s.cascadeOn ? s.cascadeFrom / 100 + (1 - s.cascadeFrom / 100) * land : 1);
      let ox = (g.cx - lay.adv / 2) * px;
      let oy = s.cascadeOn ? -(1 - land) * (s.cascadeArc / 100) * px * 0.35 : 0;
      ox += s.cascadeOn ? (1 - land) * px * 0.25 : 0;
      let rz = 0;
      if (c.exit === 'vanish' && ex > 0) {
        const r = hash3(s.seed, c.i * 97 + g.li, 3);
        la *= 1 - smooth((ex - r * 0.6) / 0.4);
      } else if (c.exit === 'shatter' && ex > 0) {
        const e = typoV3WhipEase(ex);
        const ang = hash3(s.seed, c.i * 97 + g.li, 4) * Math.PI * 2;
        const dist = (0.6 + hash3(s.seed, c.i * 97 + g.li, 5)) * px * 1.6 * (s.shatterSpread / 100);
        ox += Math.cos(ang) * dist * e;
        oy += Math.sin(ang) * dist * e;
        rz = (hash3(s.seed, c.i * 97 + g.li, 6) - 0.5) * 6 * e;
        la *= 1 - smooth((ex - 0.35) / 0.65);
      }
      if (la <= 0.003) continue;
      const p = poseApply(pose, ox, oy);
      const lp: Pose = { x: p[0], y: p[1], z: p[2], rx: pose.rx, ry: pose.ry, rz: pose.rz + rz, s: pose.s * sc };
      const screen = (px * lp.s * cam.f) / Math.max(8, lp.z);
      // a letter seen huge (the whip zoom) is filled as a path at the metrics of a capped sprite
      const big = screen > VECTOR_GLYPH_PX;
      const sp = textSprite({ text: g.ch, family: face.family, weight: face.weight, px: coarsePx(Math.min(screen, VECTOR_GLYPH_PX)), color: col.text, tight: true });
      if (!sp) continue;
      // drawSpritePlane centres the letter's cap box on the pose
      if (big) drawGlyphPlane(ctx, sp, g.ch, fontString(face.weight, sp.px, face.family), col.text, px, lp, cam, alpha * la);
      else drawSpritePlane(ctx, sp, px, lp, cam, alpha * la, 1);
    }
  };

  for (const c of typoV3CardsAt(cards, s, t)) {
    const ex = typoV3ExitAt(c, s, t);
    // motion smear: earlier copies while the card whips (and while it lands)
    if (s.smear > 0 && c.exit === 'whip' && s.whipOn && ex > 0 && ex < 1) {
      const n = 3;
      for (let k = n; k >= 1; k--) drawCard(c, t - k * exitLength(c, s) * 0.06, (0.22 * s.smear) / 100);
    }
    drawCard(c, t, 1);
  }

  // signature after the last card
  const last = cards[cards.length - 1];
  if (s.sigOn && s.sigText && last) {
    const t0 = last.leave + exitLength(last, s) * 0.6;
    const u = (t - t0) / s.sigSec;
    if (u > 0 && u < 1) {
      const a = smooth(u / 0.25) * (1 - smooth((u - 0.7) / 0.3));
      const sf = typoV3SigFace(s.sigFont);
      const spx = H * 0.07 * (s.sigSize / 100);
      const sp = textSprite({ text: s.sigText, family: sf.family, weight: sf.weight, px: coarsePx(spx), color: col.text, tight: true });
      if (sp) {
        const k = spx / sp.px;
        ctx.globalAlpha = a;
        ctx.drawImage(sp.canvas, W / 2 - (sp.ox + sp.adv / 2) * k, H * 0.58 - sp.oy * k + sp.cap * k * 0.5, sp.w * k, sp.h * k);
        ctx.globalAlpha = 1;
      }
    }
  }
  if (s.wmShow && s.wmText) drawHandle(ctx, W, H, s.wmText, { pos: 'bottom', size: s.wmSize, opacity: s.wmOpacity, color: col.text, family: face.family, weight: face.weight, tracking: 0.08 });
  const fa = clipFadeAlpha(t, input.durationSec, s.fadeIn, s.fadeOut);
  if (fa > 0.002) {
    ctx.globalAlpha = fa;
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** Char index (in Array.from units) of the li-th non-space character. */
function charIndex(text: string, li: number): number {
  const chars = Array.from(text);
  let n = -1;
  for (let i = 0; i < chars.length; i++) {
    if (chars[i].trim()) n++;
    if (n === li) return i;
  }
  return chars.length - 1;
}
