/**
 * OKLab / OKLCH helpers for ourplaylist v2's colours (pure, DOM-free). OKLCH keeps a colour's look
 * when one axis moves: lightness (L, 0-1), chroma (C, 0 = grey, ~0.37 max in sRGB) and hue
 * (h, degrees). The intensity controls scale C and move L; the hue shift turns h. A colour outside
 * sRGB keeps its L and h and loses just enough chroma to fit (no hue jumps, no clipping casts).
 */

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** #RRGGBB -> OKLab [L, a, b]. */
export function hexToOklab(hex: string): [number, number, number] {
  const [r, g, b] = hexRgb(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab -> linear sRGB (may be out of 0-1). */
function oklabToLinRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function hexToOklch(hex: string): Oklch {
  const [l, a, b] = hexToOklab(hex);
  const c = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l, c, h };
}

function inGamut(rgb: [number, number, number]): boolean {
  return rgb.every((x) => x >= -1e-4 && x <= 1 + 1e-4);
}

function linToHex(rgb: [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((x) => Math.round(Math.min(1, Math.max(0, fromLin(Math.min(1, Math.max(0, x))))) * 255).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/** OKLCH -> #RRGGBB. Out of sRGB: same L and h, chroma reduced until it fits. */
export function oklchToHex({ l, c, h }: Oklch): string {
  const L = Math.min(1, Math.max(0, l));
  const hr = (h * Math.PI) / 180;
  const at = (cc: number) => oklabToLinRgb(L, cc * Math.cos(hr), cc * Math.sin(hr));
  let rgb = at(Math.max(0, c));
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = Math.max(0, c);
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(at(mid))) lo = mid;
      else hi = mid;
    }
    rgb = at(lo);
  }
  return linToHex(rgb);
}

/** Euclidean OKLab distance ×100 (about 1 = just noticeable, ~2 = a clear step). */
export function oklabDistance(a: string, b: string): number {
  const x = hexToOklab(a);
  const y = hexToOklab(b);
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The most chroma a colour of this lightness and hue can have inside sRGB. */
export function oklchMaxChroma(l: number, h: number): number {
  const L = Math.min(1, Math.max(0, l));
  const hr = (h * Math.PI) / 180;
  let lo = 0;
  let hi = 0.5;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklabToLinRgb(L, mid * Math.cos(hr), mid * Math.sin(hr)))) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Lightness to draw a colour at so that it can carry `c` chroma: `l` itself when it fits, otherwise
 * the nearest lightness within `maxShift` that fits (or, when none does, the one with the most
 * chroma). A bright pastel at the sRGB edge can only get more vivid by getting a little deeper.
 */
export function oklchRoomFor(l: number, c: number, h: number, maxShift: number): number {
  if (oklchMaxChroma(l, h) >= c || maxShift <= 0) return l;
  let best = l;
  let bestC = oklchMaxChroma(l, h);
  for (let d = 0.005; d <= maxShift + 1e-9; d += 0.005) {
    for (const L of [l - d, l + d]) {
      if (L < 0 || L > 1) continue;
      const m = oklchMaxChroma(L, h);
      if (m >= c) return L;
      if (m > bestC) {
        bestC = m;
        best = L;
      }
    }
  }
  return best;
}
