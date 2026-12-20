/**
 * Perceptual colour distance (CIEDE2000 in CIELAB) used to keep the colour-combo list free of
 * near-duplicates: two combos whose background AND text colours are both visibly the same are
 * one combo.
 */

export interface Lab {
  L: number;
  a: number;
  b: number;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function hexToLab(hex: string): Lab | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map(srgbToLinear);
  // sRGB D65 -> XYZ
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** CIEDE2000 colour difference. ~1 is just noticeable; under ~10 reads as "the same colour" in a swatch grid. */
export function deltaE2000(l1: Lab, l2: Lab): number {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(l1.a, l1.b);
  const C2 = Math.hypot(l2.a, l2.b);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * l1.a;
  const a2p = (1 + G) * l2.a;
  const C1p = Math.hypot(a1p, l1.b);
  const C2p = Math.hypot(a2p, l2.b);
  const h = (b: number, ap: number) => {
    if (b === 0 && ap === 0) return 0;
    const v = Math.atan2(b, ap) / rad;
    return v >= 0 ? v : v + 360;
  };
  const h1p = h(l1.b, a1p);
  const h2p = h(l2.b, a2p);
  const dLp = l2.L - l1.L;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
  const Lbp = (l1.L + l2.L) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hbp = (h1p + h2p) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hbp - 30) * rad) +
    0.24 * Math.cos(2 * hbp * rad) +
    0.32 * Math.cos((3 * hbp + 6) * rad) -
    0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    (dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh)
  );
}

export function hexDeltaE(a: string, b: string): number {
  const la = hexToLab(a);
  const lb = hexToLab(b);
  if (!la || !lb) return Infinity;
  return deltaE2000(la, lb);
}

export interface ColorComboLike {
  id: string;
  bg: string;
  fg: string;
}

/**
 * How different two combos look: the background fills the frame, so it weighs more than the text
 * colour. A combo is a near-duplicate when this is under the threshold.
 */
export function comboDistance(x: ColorComboLike, y: ColorComboLike): number {
  const dBg = hexDeltaE(x.bg, y.bg);
  const dFg = hexDeltaE(x.fg, y.fg);
  return Math.sqrt((0.6 * dBg * dBg + 0.4 * dFg * dFg));
}

/** Default "looks the same" threshold for combos (CIEDE2000, weighted bg/fg). */
export const COMBO_DUPLICATE_THRESHOLD = 7;

/** Keep the first of every group of look-alike combos (list order = priority). */
export function dedupeColorCombos<T extends ColorComboLike>(
  combos: readonly T[],
  threshold = COMBO_DUPLICATE_THRESHOLD
): { kept: T[]; removed: Array<{ combo: T; duplicateOf: T; distance: number }> } {
  const kept: T[] = [];
  const removed: Array<{ combo: T; duplicateOf: T; distance: number }> = [];
  for (const c of combos) {
    let nearest: T | null = null;
    let nearestD = Infinity;
    for (const k of kept) {
      const d = comboDistance(c, k);
      if (d < nearestD) {
        nearestD = d;
        nearest = k;
      }
    }
    if (nearest && nearestD < threshold) removed.push({ combo: c, duplicateOf: nearest, distance: nearestD });
    else kept.push(c);
  }
  return { kept, removed };
}

/** The remaining combo that looks most like the given colours (for a removed combo id). */
export function nearestColorCombo<T extends ColorComboLike>(combos: readonly T[], bg: string, fg: string): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const c of combos) {
    const d = comboDistance(c, { id: '', bg, fg });
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}
