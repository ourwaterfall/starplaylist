/**
 * "typography edit v2" renderer: the night scene (teal-grey glow that dies in the gaps, bokeh dots
 * drifting at the camera, small outline stars, a big glowing star spinning in 3D behind a line), the
 * glowing serif lines from typoEditSerif.ts (letters flying in, 3D orbit, fly-past exits) with the
 * red word, and the accent: a yellow extruded word tumbling in, then lying down as a floor under a
 * red word. Rules live in typographyEditV2Style.ts. Pure function of the lyric clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { textSprite } from './textSpriteCache';
import {
  clipFadeAlpha,
  compositeSoft,
  softLayer,
  coarsePx,
  drawExtruded,
  drawField,
  drawHandle,
  drawPlane,
  drawSpritePlane,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  mix,
  outlineShape,
  poseApply,
  radialBackground,
  smooth,
  tintedSprite,
  typoDisplay,
  vignette,
  type Cam,
  type Pose,
} from './typoEditCommon';
import { drawSerifLine, planSerifLines, serifFitScale, serifGroupPose, serifLayout, serifLineState, type SerifLine, type SerifLook } from './typoEditSerif';
import { withResolvedWatermark } from './watermarkCreator';
import { typoV2Colors, typoV2Face, typoV2HasBigStar, typoV2IsAccent, typoV2RedWord, typographyEditV2Settings, type TypographyEditV2Settings } from './typographyEditV2Style';

export interface TypographyEditV2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

let sCache: { src: unknown; style: unknown; s: TypographyEditV2Settings } | null = null;
function settingsFor(style: LyricStyleConfig): TypographyEditV2Settings {
  if (sCache && sCache.src === style.typographyEditV2 && sCache.style === style) return sCache.s;
  const s = withResolvedWatermark(typographyEditV2Settings(style), style);
  sCache = { src: style.typographyEditV2, style, s };
  return s;
}
let pCache: { lyrics: LyricLine[]; key: string; lines: SerifLine[] } | null = null;
function linesFor(lyrics: LyricLine[], s: TypographyEditV2Settings, style: LyricStyleConfig): SerifLine[] {
  const key = [s.seed, s.rowChars, s.tiltX, s.tiltY, s.roll, s.wander, s.textCase, style.blurProfanity !== false].join('|');
  if (pCache && pCache.lyrics === lyrics && pCache.key === key) return pCache.lines;
  const lines = planSerifLines(lyrics, { seed: s.seed, maxChars: s.rowChars, tiltX: s.tiltX, tiltY: s.tiltY, roll: s.roll, wander: s.wander }, (w) => typoDisplay(w.text, style, s.textCase));
  pCache = { lyrics, key, lines };
  return lines;
}

export function typoV2Look(s: TypographyEditV2Settings, text: string): SerifLook {
  const f = typoV2Face(s.font);
  return {
    family: f.family,
    weight: f.weight,
    capH: 0.095 * (s.textSize / 100),
    fitW: s.fitWidth / 100,
    capsTrack: s.capsSpacing / 100,
    track: 0.02,
    stagger: s.rowStagger / 100,
    rowGap: 0.38,
    textCase: s.textCase,
    color: text,
    glow: s.glow / 50,
    glowColor: text,
    letterOn: s.letterOn,
    letterStagger: s.letterStagger,
    letterSec: s.letterSec,
    letterDepth: s.letterDepth / 100,
    arriveSec: s.arriveSec,
    exitOn: s.exitOn,
    exitSec: s.exitSec,
    gapFade: s.gapFade,
    holdMax: s.holdMax,
    fitSec: s.fitSec,
    orbitOn: s.orbitOn,
    smear: s.smear / 100,
  };
}

/** How lit the scene is (1 while a line shows, 0 deep in a long gap). */
function sceneLevel(lines: SerifLine[], look: SerifLook, t: number): number {
  let lv = 0;
  for (const l of lines) {
    if (t < l.start - 0.6) break;
    const st = serifLineState(l, look, t);
    const end = st.leave + (l.next - l.end > look.gapFade ? 0.6 : look.exitSec);
    const v = smooth((t - (l.start - 0.45)) / 0.45) * (1 - smooth((t - end + 0.1) / 0.6));
    lv = Math.max(lv, v);
  }
  return lv;
}

export function renderTypographyEditV2Frame(input: TypographyEditV2FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = input;
  const s = settingsFor(style);
  const col = typoV2Colors(s);
  const look = typoV2Look(s, col.text);
  const lines = linesFor(lyrics, s, style);
  const cam: Cam = { cx: W / 2, cy: H / 2, f: Math.max(W, H) * 1.1 };
  ctx.save();
  // background: corners colour, then the centre glow at the scene's level
  const level = s.gapDark ? (lines.length ? sceneLevel(lines, look, t) : 1) : 1;
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  const g = (s.bgGlow / 100) * level;
  if (g > 0.003) {
    ctx.globalAlpha = Math.min(1, g);
    radialBackground(ctx, W, H, col.bg2, col.bg, 0.5, 0.5, 0.9, 'v2');
    if (g > 1) {
      ctx.globalAlpha = Math.min(1, g - 1);
      radialBackground(ctx, W, H, mix(col.bg2, '#FFFFFF', 0.25), col.bg, 0.5, 0.5, 0.7, 'v2b');
    }
    ctx.globalAlpha = 1;
  }
  // the soft layer (quarter size): out-of-focus bokeh, glow halos and fly-past smear copies, laid
  // under the sharp glyphs in one composite
  const soft = softLayer(ctx, 'v2', W, H);
  // bokeh + small stars
  const pLevel = 0.2 + 0.8 * level;
  if (s.bokehOn) drawField(ctx, W, H, t, { count: s.bokehCount, speed: (s.bokehSpeed / 100) * 0.12, size: s.bokehSize, dof: s.bokehDof / 100, color: '#F4FAFF', shape: 'dot', alpha: 0.85 * pLevel, seed: s.seed + 101, twinkle: 0.25 }, soft);
  if (s.starsOn && s.smallStars > 0) drawField(ctx, W, H, t, { count: s.smallStars, speed: 0.05, size: 140, dof: 0.4, color: '#DDE8EE', shape: 'star', alpha: 0.7 * pLevel, seed: s.seed + 202 });

  const sharpLook: SerifLook = { ...look, glow: 0 };
  const sharp: (() => void)[] = [];
  for (const l of lines) {
    if (t < l.start - 0.001) break;
    const st = serifLineState(l, look, t);
    if (!st.on) continue;
    const n = l.words.length;
    const accent = typoV2IsAccent(s, l.li, n);
    const red = typoV2RedWord(s, l.li, n);
    const wordLook = (wi: number) => {
      if (accent && wi >= n - 2) return { skip: true };
      if (wi === red) return { color: col.accent2, glowColor: col.accent2 };
      return {};
    };
    const lay = serifLayout(l, look, style, H);
    const fit = serifFitScale(l, lay, look, W, t);
    const gp = serifGroupPose(l, look, cam, W, H, t, fit);
    // big outline star spinning behind the line
    if (typoV2HasBigStar(s, l.li) && gp.alpha > 0.01) {
      const star = outlineShape('star', col.text, 1.6);
      if (star) {
        const size = lay.px * 3.4 * (s.bigStarSize / 100) * Math.max(1, l.rows.length * 0.8);
        const sp: Pose = { ...gp.pose, z: gp.pose.z * 1.04, ry: gp.pose.ry + Math.sin(t * 0.9 + l.li) * 0.7, rz: gp.pose.rz + t * 0.15, s: gp.pose.s };
        drawPlane(ctx, star, 0, 0, 256, 256, size, size, sp, cam, { alpha: gp.alpha * 0.9 });
      }
    }
    // motion smear while flying past
    const tgt = soft ? soft.ctx : ctx;
    if (st.exit > 0 && s.smear > 0) {
      for (const k of [3, 2, 1]) if (drawSerifLine(tgt, cam, W, H, l, look, style, t - k * 0.022, wordLook, (0.18 * s.smear) / 100) && soft) soft.used = true;
    }
    if (soft && look.glow > 0) {
      if (drawSerifLine(soft.ctx, cam, W, H, l, look, style, t, wordLook)) soft.used = true;
      sharp.push(() => drawSerifLine(ctx, cam, W, H, l, sharpLook, style, t, wordLook));
    } else sharp.push(() => drawSerifLine(ctx, cam, W, H, l, look, style, t, wordLook));
    if (accent) sharp.push(() => drawAccent(ctx, cam, W, H, l, lay, gp.pose, gp.alpha, s, col, look, style, t));
  }
  if (soft) compositeSoft(ctx, soft, W, H, 'v2');
  for (const f of sharp) f();
  vignette(ctx, W, H, s.vignette / 100);
  if (s.wmShow && s.wmText) drawHandle(ctx, W, H, s.wmText, { pos: 'bottomLeft', size: s.wmSize, opacity: s.wmOpacity, color: col.text, family: look.family, tracking: 0.12 });
  const fa = clipFadeAlpha(t, input.durationSec, s.fadeIn, s.fadeOut);
  if (fa > 0.002) {
    ctx.globalAlpha = fa;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** The accent pair: a yellow extruded word tumbling in, lying down as a floor under a red word. */
function drawAccent(
  ctx: CanvasRenderingContext2D,
  cam: Cam,
  W: number,
  H: number,
  l: SerifLine,
  lay: ReturnType<typeof serifLayout>,
  group: Pose,
  alpha: number,
  s: TypographyEditV2Settings,
  col: ReturnType<typeof typoV2Colors>,
  look: SerifLook,
  style: LyricStyleConfig,
  t: number
): void {
  if (alpha <= 0.003) return;
  const n = l.words.length;
  const A = l.words[n - 2];
  const B = l.words[n - 1];
  const centre = (wi: number) => {
    const gs = lay.glyphs.filter((g) => g.wi === wi);
    if (!gs.length) return [0, 0];
    return [(gs[0].x + gs[gs.length - 1].x) / 2, gs[0].y];
  };
  const textA = typoDisplay(A.text, style, s.textCase);
  const textB = typoDisplay(B.text, style, s.textCase);
  const px = lay.px;
  // A: tumbles in, then (once B starts) lies down as the floor
  if (t >= A.start) {
    const u = (t - A.start) / 0.5;
    const tumble = 1 - easeOutBack(u, 1.1);
    const f = s.floorOn && t >= B.start ? easeInOutCubic((t - B.start) / 0.7) : 0;
    const [cx, cy] = centre(n - 2);
    const p = poseApply(group, cx, cy);
    // the floor: the word swings back to lie flat just under the red word (its top edge away from
    // the camera, read like writing on a road) and grows so it runs out of the frame at the bottom
    const pose: Pose = {
      x: p[0] * (1 - f),
      y: p[1] * (1 - f) + f * px * 1.9 * group.s,
      z: p[2] * (1 - 0.1 * f),
      rx: group.rx * (1 - f) + tumble * 1.5 - f * 1.12,
      ry: group.ry * (1 - f),
      rz: group.rz * (1 - f),
      s: group.s * (1 + f * 2.6) * (0.6 + 0.4 * smooth(u * 2)),
    };
    const screen = (px * pose.s * cam.f) / Math.max(8, pose.z);
    const sp = textSprite({ text: textA, family: look.family, weight: Math.max(look.weight, 400), px: coarsePx(Math.min(900, screen)), color: col.accent, tight: true, tracking: textA === textA.toUpperCase() ? look.capsTrack : 0, glow: { em: 0.08, color: col.accent, strength: 1 } });
    if (sp) {
      const side = tintedSprite(sp, mix(col.accent, '#000000', 0.5), 'v2side');
      const depth = px * (s.accentDepth / 100);
      drawExtruded(ctx, sp, side, px, pose, cam, depth, Math.max(4, Math.min(14, Math.round(depth / 3))), alpha * smooth(u * 3));
    }
  }
  // B: red, arriving from the distance, standing on the floor
  if (t >= B.start) {
    const u = easeOutCubic((t - B.start) / 0.45);
    const [cx, cy] = centre(n - 1);
    const p = poseApply(group, cx * 0.3, cy - px * 0.3);
    const pose: Pose = { x: p[0] * 0.5, y: p[1], z: p[2] * (1 + (1 - u) * 0.8), rx: group.rx * 0.3, ry: group.ry * 0.3, rz: group.rz * 0.3, s: group.s * 1.35 };
    const screen = (px * pose.s * cam.f) / Math.max(8, pose.z);
    const sp = textSprite({ text: textB, family: look.family, weight: look.weight, px: coarsePx(screen), color: col.accent2, tight: true, tracking: textB === textB.toUpperCase() ? look.capsTrack : 0, glow: { em: 0.16, color: col.accent2, strength: 2 } });
    if (sp) drawSpritePlane(ctx, sp, px, pose, cam, alpha * smooth(u * 2));
  }
}
