/**
 * Waveform maths for the studio timeline (interface only; never read by a video renderer).
 *
 * The song keeps ~180 peaks. A phone timeline shows ~70 bars and a wide desktop one ~400, so the
 * peaks are both down- and up-sampled: down-sampling blends the bucket's loudest value with its
 * average (pure max looks spiky, pure average looks flat), up-sampling interpolates smoothly
 * (the old max-per-bucket turned 180 peaks into blocky steps of 2–3 identical bars).
 */

export interface BarLayout {
  /** number of bars */
  count: number;
  /** bar width in device pixels (whole pixels, so every bar is equally crisp) */
  barPx: number;
  /** distance from one bar's left edge to the next, in device pixels */
  pitchPx: number;
  /** left offset in device pixels so the bars are centred in the width */
  offsetPx: number;
}

/** Whole-device-pixel bar geometry for a canvas `widthPx` device pixels wide. */
export function layoutBars(widthPx: number, dpr: number, barCss = 2.25, gapCss = 1.5): BarLayout {
  const barPx = Math.max(1, Math.round(barCss * dpr));
  const gapPx = Math.max(1, Math.round(gapCss * dpr));
  const pitchPx = barPx + gapPx;
  const count = Math.max(0, Math.floor((widthPx + gapPx) / pitchPx));
  const used = count > 0 ? count * pitchPx - gapPx : 0;
  return { count, barPx, pitchPx, offsetPx: Math.floor((widthPx - used) / 2) };
}

/** Peak heights 0..1 for `bars` bars (normalised to the loud end of the song, not one spike). */
export function waveHeights(peaks: number[] | undefined, bars: number): number[] {
  if (!peaks || peaks.length === 0 || bars <= 0) return [];
  const src = peaks.map((v) => (Number.isFinite(v) ? Math.abs(v) : 0));
  const n = src.length;
  const out = new Array<number>(bars).fill(0);
  if (bars >= n) {
    // up-sample: smooth (cosine) interpolation between neighbouring peaks
    for (let i = 0; i < bars; i++) {
      const x = bars === 1 ? 0 : (i / (bars - 1)) * (n - 1);
      const a = Math.floor(x);
      const b = Math.min(n - 1, a + 1);
      const f = (1 - Math.cos((x - a) * Math.PI)) / 2;
      out[i] = src[a] * (1 - f) + src[b] * f;
    }
  } else {
    const per = n / bars;
    for (let i = 0; i < bars; i++) {
      const from = Math.floor(i * per);
      const to = Math.max(from + 1, Math.floor((i + 1) * per));
      let m = 0;
      let sum = 0;
      let c = 0;
      for (let j = from; j < to && j < n; j++) {
        m = Math.max(m, src[j]);
        sum += src[j];
        c++;
      }
      out[i] = m * 0.7 + (c ? sum / c : 0) * 0.3;
    }
  }
  // normalise to the 96th percentile so one loud hit doesn't flatten the rest of the song
  const sorted = [...out].sort((p, q) => p - q);
  const ref = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.96))] || sorted[sorted.length - 1];
  if (!(ref > 0)) return out.map(() => 0);
  return out.map((v) => Math.min(1, v / ref));
}

/** Display curve: lifts quiet passages a little so the shape of the whole song is readable. */
export function shapeHeight(v: number): number {
  return Math.max(0.1, Math.pow(Math.max(0, Math.min(1, v)), 0.78));
}

/** Loudness 0..1 under the playhead (fraction 0..1 of the song), for the playhead glow. */
export function levelAt(heights: number[], fraction: number): number {
  if (!heights.length) return 0;
  const x = Math.max(0, Math.min(1, fraction)) * (heights.length - 1);
  const a = Math.floor(x);
  const b = Math.min(heights.length - 1, a + 1);
  return heights[a] + (heights[b] - heights[a]) * (x - a);
}
