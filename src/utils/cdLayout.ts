/**
 * Shared frame layout for the CD-case styles (primo v1 CD, thunderclouds v1): the case is sized from
 * the FRAME (its height is `cd` of the frame height, as measured on the references), never from a
 * design scale that shrinks with the aspect ratio, so it never comes out tiny.
 *
 * - landscape and square (aspect >= 0.95): lyrics on the left, case on the right. At 16:9 this is the
 *   reference exactly (case where it was measured, lyrics at their measured size). In narrower
 *   frames the margins tighten and the lyrics shrink to fit beside the case; the case keeps its share
 *   of the frame height (it is only capped so it never takes more than 62 % of the width).
 * - portrait (4:5, 9:16): the case on top (capped at 86 % of the width), its watermark under it, and
 *   the lyrics in the space left below, sized so three rows always fit.
 *
 * Pure (no DOM), unit tested.
 */

export interface CdDesign {
  /** Case body size (design px at 1920 x 1080, the 16:9 reference). */
  caseW: number;
  caseH: number;
  /** Case centre y and right edge in the 16:9 reference (design px). */
  caseCy: number;
  caseRight: number;
  /** Lyric left edge and vertical centre in the 16:9 reference (design px). */
  textLeft: number;
  textCy: number;
  /** Space between the lyric column and the case in the reference (design px). */
  gap: number;
  /** Room the watermark needs under the case, in case px (the case at its design size). */
  wmBelow: number;
  /** Height of a three-row lyric block at text scale 1 (design px), for portrait frames. */
  textBlockH: number;
  /** Smallest lyric scale beside the case at 16:9 and wider, as a share of the reference size (default
   * 0.35; narrower frames ease back to 0.35 so everything still fits). A style
   * that sets it keeps its lyrics big and lets them wrap into more rows instead of shrinking. */
  minTextScale?: number;
}

export interface CdFrameLayout {
  /** Frame px per design px for the lyrics. */
  s: number;
  /** Case centre and size, frame px. */
  caseCx: number;
  caseCy: number;
  caseW: number;
  caseH: number;
  /** Lyric column: left edge, right limit and vertical centre (frame px). */
  textLeft: number;
  textRight: number;
  textCy: number;
  portrait: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Slider range of "CD size" (case height, percent of the frame height). */
export const CD_SIZE_MIN = 20;
export const CD_SIZE_MAX = 90;

/**
 * Lays out a CD style in a W x H frame. `cd` = case height as a fraction of the frame height
 * (0.2 .. 0.9). Without a watermark, portrait frames leave only a small gap under the case.
 */
export function cdFrameLayout(W: number, H: number, d: CdDesign, cd: number, hasWatermark = true): CdFrameLayout {
  W = Math.max(1, W);
  H = Math.max(1, H);
  const k = clamp(cd, CD_SIZE_MIN / 100, CD_SIZE_MAX / 100);
  const aspect = W / H;
  const ratio = d.caseW / d.caseH;
  if (aspect >= 0.95) {
    // 0 at 1:1 .. 1 at 16:9 (and wider)
    const a = clamp((aspect - 1) / (16 / 9 - 1), 0, 1);
    let caseH = k * H;
    let caseW = caseH * ratio;
    if (caseW > 0.62 * W) {
      caseW = 0.62 * W;
      caseH = caseW / ratio;
    }
    const rightM = W * lerp(0.05, (1920 - d.caseRight) / 1920, a);
    const leftM = W * lerp(0.05, d.textLeft / 1920, a);
    const caseLeftRef = d.caseRight - d.caseW;
    // design width the lyric column needs (text + gap): the reference's at 16:9, less in square frames
    const need = lerp(Math.min(640, caseLeftRef - d.textLeft), caseLeftRef - d.textLeft, a);
    const sMax = H / 1080;
    // (a case within 0.5 % of the room the reference leaves keeps the reference text size: the
    // default CD size is the measured share rounded to 0.1 %)
    const s = clamp(((W - caseW - rightM - leftM) / need) * 1.005, sMax * lerp(0.35, d.minTextScale ?? 0.35, a), sMax);
    const caseCx = W - rightM - caseW / 2;
    return {
      s,
      caseCx,
      caseCy: (H * d.caseCy) / 1080,
      caseW,
      caseH,
      textLeft: leftM,
      textRight: caseCx - caseW / 2 - d.gap * s,
      textCy: (H * d.textCy) / 1080,
      portrait: false,
    };
  }
  // portrait: case on top, lyrics below
  const wmK = (hasWatermark ? d.wmBelow : d.wmBelow * 0.2) / d.caseH;
  const top = H * 0.055;
  const bottom = H * 0.955;
  let caseH = k * H;
  // the lyrics keep at least 30 % of the frame height (4:5 would otherwise leave them a sliver)
  caseH = Math.min(caseH, (bottom - top - H * 0.02 - H * 0.3) / (1 + wmK));
  let caseW = caseH * ratio;
  if (caseW > 0.86 * W) {
    caseW = 0.86 * W;
    caseH = caseW / ratio;
  }
  const caseCy = top + caseH / 2;
  const below = caseCy + caseH / 2 + wmK * caseH + H * 0.02;
  const room = Math.max(H * 0.12, bottom - below);
  const s = clamp(room / d.textBlockH, (W / 1080) * 0.3, W / 1080);
  const margin = W * 0.093;
  return {
    s,
    caseCx: W / 2,
    caseCy,
    caseW,
    caseH,
    textLeft: margin,
    textRight: W - margin,
    textCy: Math.min(bottom - room / 2, (below + bottom) / 2),
    portrait: true,
  };
}
