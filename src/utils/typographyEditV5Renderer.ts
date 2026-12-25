/**
 * "typography edit v5" renderer: three scenes (grey light with bokeh, stars and a big star; cyan
 * with outline triangles, snow and a light tunnel; grey with hearts), white flashes between them,
 * and the glowing serif lines from typoEditSerif.ts with echo trails while they turn and a zoom blur
 * as they arrive and fly past. Rules live in typographyEditV5Style.ts. Pure function of the clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { clipFadeAlpha, compositeSoft, softLayer, drawField, drawHandle, drawPlane, mix, outlineShape, radialBackground, rgba, smooth, typoDisplay, vignette, type Cam, type ParticleShape, type Pose } from './typoEditCommon';
import { drawSerifLine, groupLyricLines, planSerifLines, serifFitScale, serifGroupPose, serifLayout, serifLineState, type SerifLine, type SerifLook } from './typoEditSerif';
import { withResolvedWatermark } from './watermarkCreator';
import { typoV5Colors, typoV5Face, typoV5SceneOf, typoV5SceneStarts, typographyEditV5Settings, type TypoV5Scene, type TypographyEditV5Settings } from './typographyEditV5Style';

export interface TypographyEditV5FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

let sCache: { src: unknown; style: unknown; s: TypographyEditV5Settings } | null = null;
function settingsFor(style: LyricStyleConfig): TypographyEditV5Settings {
  if (sCache && sCache.src === style.typographyEditV5 && sCache.style === style) return sCache.s;
  const s = withResolvedWatermark(typographyEditV5Settings(style), style);
  sCache = { src: style.typographyEditV5, style, s };
  return s;
}
let pCache: { lyrics: LyricLine[]; key: string; lines: SerifLine[] } | null = null;
function linesFor(lyrics: LyricLine[], s: TypographyEditV5Settings, style: LyricStyleConfig): SerifLine[] {
  const key = [s.seed, s.groupWords, s.rowChars, s.tiltX, s.tiltY, s.roll, s.wander, s.textCase, style.blurProfanity !== false].join('|');
  if (pCache && pCache.lyrics === lyrics && pCache.key === key) return pCache.lines;
  const lines = planSerifLines(groupLyricLines(lyrics, s.groupWords), { seed: s.seed, maxChars: s.rowChars, tiltX: s.tiltX, tiltY: s.tiltY, roll: s.roll, wander: s.wander }, (w) => typoDisplay(w.text, style, s.textCase));
  pCache = { lyrics, key, lines };
  return lines;
}

function look(s: TypographyEditV5Settings, text: string, glowColor: string): SerifLook {
  const f = typoV5Face(s.font);
  return {
    family: f.family,
    weight: f.weight,
    capH: 0.115 * (s.textSize / 100),
    fitW: s.fitWidth / 100,
    capsTrack: s.capsSpacing / 100,
    track: 0.02,
    stagger: s.rowStagger / 100,
    rowGap: 0.3,
    textCase: s.textCase,
    color: text,
    glow: s.glow / 50,
    glowColor,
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
    smear: 0,
  };
}

let tunnelCv: { key: string; cv: ScratchCanvas } | null = null;
/** Radial light streaks (drawn once, zoomed / turned per frame). */
function tunnelSprite(color: string): ScratchCanvas | null {
  const key = color;
  if (tunnelCv && tunnelCv.key === key) return tunnelCv.cv;
  const S = 512;
  const cv = newCanvas(S, S);
  if (!cv) return null;
  const c = cv.getContext('2d') as ScratchCtx;
  c.translate(S / 2, S / 2);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2 + Math.sin(i * 7.3) * 0.05;
    const r0 = S * (0.06 + 0.1 * Math.abs(Math.sin(i * 3.1)));
    const r1 = S * 0.5;
    const g = c.createLinearGradient(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a) * r1, Math.sin(a) * r1);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.5, rgba(color, 0.35 + 0.35 * Math.abs(Math.sin(i * 1.7))));
    g.addColorStop(1, rgba(color, 0));
    c.strokeStyle = g;
    c.lineWidth = 1.5 + 3 * Math.abs(Math.sin(i * 2.3));
    c.beginPath();
    c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    c.stroke();
  }
  tunnelCv = { key, cv };
  return cv;
}

export function renderTypographyEditV5Frame(input: TypographyEditV5FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = input;
  const s = settingsFor(style);
  const col = typoV5Colors(s);
  const lines = linesFor(lyrics, s, style);
  const cam: Cam = { cx: W / 2, cy: H / 2, f: Math.max(W, H) * 1.05 };
  // current line and scene (a new scene fades in over 0.4 s from its first line's start)
  let ci = -1;
  for (let i = 0; i < lines.length; i++) if (lines[i].start <= t + 0.05) ci = i;
  const scene: TypoV5Scene = typoV5SceneOf(s, Math.max(0, ci));
  const prevScene: TypoV5Scene = typoV5SceneOf(s, Math.max(0, ci - 1));
  const sceneStart = ci >= 0 && typoV5SceneStarts(s, ci) ? lines[ci].start : -Infinity;
  const blend = scene === prevScene ? 1 : smooth((t - sceneStart + 0.05) / 0.4);
  const w = (sc: TypoV5Scene) => (scene === sc ? blend : 0) + (prevScene === sc && scene !== sc ? 1 - blend : 0);
  const wCyan = w('cyan');
  ctx.save();
  // scene light
  let level = 1;
  if (lines.length) {
    level = 0;
    for (const l of lines) {
      if (t < l.start - 0.6) break;
      const st = serifLineState(l, look(s, col.text, col.text), t);
      const end = st.leave + (l.next - l.end > s.gapFade ? 0.6 : s.exitSec);
      level = Math.max(level, smooth((t - (l.start - 0.4)) / 0.4) * (1 - smooth((t - end) / 0.6)));
    }
  }
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  const g = (s.bgGlow / 100) * level;
  if (g > 0.003) {
    if (1 - wCyan > 0.003) {
      ctx.globalAlpha = Math.min(1, g) * (1 - wCyan);
      radialBackground(ctx, W, H, col.bg2, col.bg, 0.5, 0.48, 0.95, 'v5g');
    }
    if (wCyan > 0.003) {
      ctx.globalAlpha = Math.min(1, g) * wCyan;
      radialBackground(ctx, W, H, mix(col.accent2, col.accent, 0.35), mix(col.bg, col.accent2, 0.25), 0.5, 0.45, 1.05, 'v5c');
    }
    ctx.globalAlpha = 1;
  }
  // light tunnel as the cyan scene starts
  if (s.tunnelOn && wCyan > 0 && scene === 'cyan' && sceneStart > -Infinity) {
    const u = (t - sceneStart + 0.15) / 1.1;
    if (u > 0 && u < 1) {
      const tun = tunnelSprite(col.accent);
      if (tun) {
        const sc = Math.max(W, H) * (0.9 + u * 1.6);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.sin(u * Math.PI) * 0.9;
        ctx.translate(W / 2, H / 2);
        ctx.rotate(u * 0.6);
        ctx.drawImage(tun, -sc / 2, -sc / 2, sc, sc);
        ctx.restore();
      }
    }
  }
  // the soft layer (quarter size): out-of-focus particles, glow halos, echo and zoom-blur copies
  const soft = softLayer(ctx, 'v5', W, H);
  // particles per scene
  if (s.particlesOn) {
    const pl = 0.25 + 0.75 * level;
    const field = (shape: ParticleShape, color: string, count: number, size: number, alpha: number, seed: number) =>
      alpha > 0.003 && drawField(ctx, W, H, t, { count, speed: (s.particleSpeed / 100) * 0.12, size, dof: s.dof / 100, color, shape, alpha: alpha * pl, seed, twinkle: 0.3 }, soft);
    const wg = w('grey');
    const wh = w('hearts');
    field('dot', '#FFFFFF', s.particleCount, s.particleSize, 0.85 * (wg + wh * 0.5), s.seed + 11);
    field('snow', mix(col.accent, '#FFFFFF', 0.3), Math.round(s.particleCount * 0.6), s.particleSize * 1.2, 0.9 * wCyan, s.seed + 12);
    field('dot', col.accent, Math.round(s.particleCount * 0.5), s.particleSize, 0.7 * wCyan, s.seed + 13);
    field('heart', '#FFFFFF', Math.round(s.particleCount * 0.6), s.particleSize * 1.1, 0.9 * wh, s.seed + 14);
    if (s.shapesOn && s.shapeCount > 0) {
      field('star', '#FFFFFF', s.shapeCount, 150, 0.7 * wg, s.seed + 15);
      field('triangle', col.accent, s.shapeCount, 300, 0.85 * wCyan, s.seed + 16);
    }
  }
  // lines: the sharp glyphs go straight to the frame; their glow, the echo trail and the zoom-blur
  // copies go to a quarter-size soft layer laid under them in one composite
  const sharp: { l: (typeof lines)[number]; lk: SerifLook }[] = [];
  for (const l of lines) {
    if (t < l.start - 0.001) break;
    const lk = look(s, col.text, typoV5SceneOf(s, l.li) === 'cyan' ? mix(col.text, col.accent, 0.6) : col.text);
    const st = serifLineState(l, lk, t);
    if (!st.on) continue;
    const plain = () => ({});
    // big glowing star outline behind the first line
    if (s.bigStarOn && l.li === 0) {
      const lay = serifLayout(l, lk, style, H);
      const fit = serifFitScale(l, lay, lk, W, t);
      const gp = serifGroupPose(l, lk, cam, W, H, t, fit);
      const star = outlineShape('star', col.text, 1.8);
      if (star && gp.alpha > 0.01) {
        const size = lay.px * 4.2;
        const sp: Pose = { ...gp.pose, x: gp.pose.x - lay.px * 1.6, z: gp.pose.z * 1.02, ry: gp.pose.ry + Math.sin(t * 1.1) * 0.6, rz: t * 0.2 };
        drawPlane(ctx, star, 0, 0, 256, 256, size, size, sp, cam, { alpha: gp.alpha * 0.9 });
      }
    }
    const tgt = soft ? soft.ctx : ctx;
    // echo trail while the line turns
    if (s.echoOn && s.orbitOn) {
      for (let k = s.echoCount; k >= 1; k--) if (drawSerifLine(tgt, cam, W, H, l, lk, style, t - k * s.echoGap, plain, (s.echoAlpha / 100) * (1 - k / (s.echoCount + 1))) && soft) soft.used = true;
    }
    // zoom blur on arrival and while flying past
    if (s.zoomBlurOn && s.zoomBlur > 0) {
      const a = Math.max(1 - smooth((t - l.start) / 0.35), st.exit);
      if (a > 0.02) for (const k of [3, 2, 1]) if (drawSerifLine(tgt, cam, W, H, l, lk, style, t, plain, (0.16 * a * s.zoomBlur) / 100, 1 + k * 0.07 * a) && soft) soft.used = true;
    }
    if (soft && lk.glow > 0) {
      if (drawSerifLine(soft.ctx, cam, W, H, l, lk, style, t, plain)) soft.used = true;
      sharp.push({ l, lk: { ...lk, glow: 0 } });
    } else sharp.push({ l, lk });
  }
  if (soft) compositeSoft(ctx, soft, W, H, 'v5');
  for (const { l, lk } of sharp) drawSerifLine(ctx, cam, W, H, l, lk, style, t, () => ({}));
  // white flash at a scene change
  if (s.flashOn && s.flash > 0 && sceneStart > -Infinity) {
    const d = t - sceneStart;
    const a = d < 0 ? smooth((d + 0.12) / 0.12) : 1 - smooth(d / 0.35);
    if (a > 0.003) {
      ctx.save();
      ctx.globalAlpha = a * (s.flash / 100) * 0.85;
      radialBackground(ctx, W, H, '#FFFFFF', mix('#FFFFFF', col.bg2, 0.4), 0.5, 0.5, 1.2, 'v5f');
      ctx.restore();
    }
  }
  vignette(ctx, W, H, s.vignette / 100);
  if (s.wmShow && s.wmText) drawHandle(ctx, W, H, s.wmText, { pos: 'bottomLeft', size: s.wmSize, opacity: s.wmOpacity, color: col.text, family: '"Cadence Arial", Arial, sans-serif', weight: 700, tracking: 0.1 });
  const fa = clipFadeAlpha(t, input.durationSec, s.fadeIn, s.fadeOut);
  if (fa > 0.002) {
    ctx.globalAlpha = fa;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
