/**
 * rain lyrics v1: the basic typography effects (pure, DOM-free, unit-tested), matched to the user's seven
 * reference clips (spec and frames: work/rain-refs/). Each one is a line effect like random words / big
 * words / circle / bars, picked per line by the planner (or forced with "Effect for every line") and drawn
 * by rainLyricsV1Renderer.ts with cached text sprites.
 *
 *  - build      Word build: a small bold sans line builds word by word (syllable steps), hard cuts, re-centred,
 *               the background swapping on every step.
 *  - highlight  Word highlight: the whole line shown dim; the sung word turns full colour and bold, the
 *               previous one goes back to dim (short cross-fade). One background.
 *  - fade       Stacked fade-in: bold serif rows of 1-3 words in their final place, each word fading in as it
 *               is sung (optional accent colour on the longest word). One background.
 *  - script     Script over caps: one giant condensed capital word at a time in a muted tone, the same word in
 *               script across it, tilted; swapping per word.
 *  - outline    Outline words: one tall condensed word at a time, alternating outline / solid; a long word in
 *               outline fills its sung syllable solid; swapping per word.
 *  - backdrop   Backdrop word: the line builds small; its last word appears giant behind it in the muted tone,
 *               syllable by syllable.
 *  - oneword    One word: one bold italic capital word at a time, centred, swapping per word.
 *  - walk       Word walk: the line laid out left to right across the frame; only the word being sung is solid,
 *               the words already sung stay faintly behind it (a clear left-to-right progression).
 *  - band       Band: a solid band eases open across the middle; the line builds small italic just above it,
 *               the whole line sits under it. One background.
 *
 * Every value is a function of time (preview = export). Hard cuts land on the word (and the background swap),
 * the few motions (fade-in, highlight cross-fade, band opening) are smoothsteps that end exactly at rest.
 * No blur, no shadows, no trails.
 */

export type RainBasicEffect = 'build' | 'highlight' | 'fade' | 'script' | 'outline' | 'backdrop' | 'oneword' | 'walk' | 'band';
export const RAIN_BASIC_EFFECTS: readonly RainBasicEffect[] = ['build', 'highlight', 'fade', 'script', 'outline', 'backdrop', 'oneword', 'walk', 'band'];
export const RAIN_BASIC_LABELS: Record<RainBasicEffect, string> = {
  build: 'Word build',
  highlight: 'Word highlight',
  fade: 'Stacked fade-in',
  script: 'Script over caps',
  outline: 'Outline words',
  backdrop: 'Backdrop word',
  oneword: 'One word',
  walk: 'Word walk',
  band: 'Band',
};
export const RAIN_BASIC_HINTS: Record<RainBasicEffect, string> = {
  build: 'The line types out word by word in small bold letters, the colours swapping on every word.',
  highlight: 'The whole line shows dim; the word being sung lights up in bold, then dims again.',
  fade: 'Serif words stacked in short rows, each fading in softly as it is sung.',
  script: 'One giant capital word at a time in a soft tone, the same word in handwriting across it.',
  outline: 'One tall word at a time, outline then solid; long outline words fill syllable by syllable.',
  backdrop: 'The line builds small; its last word appears giant behind it, syllable by syllable.',
  oneword: 'One bold italic capital word at a time in the middle, the colours swapping on every word.',
  walk: 'Each word lights up in its own place along the line, left to right; the sung ones stay faint behind it.',
  band: 'A solid band opens across the middle; the line builds above it and sits whole under it.',
};
export const isRainBasic = (e: string): e is RainBasicEffect => (RAIN_BASIC_EFFECTS as readonly string[]).includes(e);

/**
 * How the effect treats words (with the background swap set to "Every word"): 'steps' = the words build
 * syllable by syllable (the planner keeps their syllable parts) and the background swaps on every whole
 * word; 'words' = whole words, swapping on every word; 'none' = one background for the whole line.
 * (Before 2026-12-26 'steps' also swapped on every syllable, which flashed too often.)
 */
export type RainBasicSwap = 'steps' | 'words' | 'none';
export const RAIN_BASIC_SWAP: Record<RainBasicEffect, RainBasicSwap> = {
  build: 'steps',
  highlight: 'none',
  fade: 'none',
  script: 'words',
  outline: 'words',
  backdrop: 'steps',
  oneword: 'words',
  walk: 'steps',
  band: 'none',
};

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Smoothstep 0..1. */
export const basicSmooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

// ---- timing ------------------------------------------------------------------------------------------------

/** The word being sung at t (the last that started) and how long ago it started; -1 before the first. */
export function basicActive(starts: readonly number[], t: number): { i: number; dt: number } {
  let i = -1;
  for (let k = 0; k < starts.length; k++) if (starts[k] <= t + 1e-9) i = k;
  return { i, dt: i >= 0 ? t - starts[i] : 0 };
}

/** Opacity of the line at t: solid into the next line (a cut), a short fade when a gap follows. */
export function basicExit(t: number, until: number, joined: boolean, fadeSec = 0.22): number {
  if (joined) return t < until ? 1 : 0;
  if (t >= until) return 0;
  return 1 - basicSmooth((t - (until - fadeSec)) / fadeSec);
}

/** A word fading in: 0 before it starts, a smoothstep over `sec`, exactly 1 from then on. */
export function basicFadeIn(dt: number, sec: number): number {
  if (!(dt > 0)) return 0;
  if (sec <= 0 || dt >= sec) return 1;
  return basicSmooth(dt / sec);
}

/** Highlight strength of word k (0 = dim, 1 = lit) at t: the sung word fades up, the one before fades down. */
export function basicHighlight(k: number, starts: readonly number[], t: number, sec: number): number {
  const a = basicActive(starts, t);
  if (a.i < 0) return 0;
  const u = sec <= 0 ? 1 : basicSmooth(a.dt / sec);
  if (k === a.i) return a.i === 0 ? 1 : u;
  if (k === a.i - 1) return 1 - u;
  return 0;
}

/** Band height (px) at dt after the line's first word: eases open from 0 over `sec`, then holds. */
export function basicBandHeight(dt: number, sec: number, H: number, frac: number): number {
  const full = Math.max(0, frac) * H;
  if (!(dt > 0)) return 0;
  if (sec <= 0 || dt >= sec) return full;
  return full * basicSmooth(dt / sec);
}

/** The syllable step of a word shown at t (index into partStarts, -1 before the word). */
export function basicPartAt(partStarts: readonly number[], t: number): number {
  let k = -1;
  for (let j = 0; j < partStarts.length; j++) if (partStarts[j] <= t + 1e-9) k = j;
  return k;
}

// ---- layout ------------------------------------------------------------------------------------------------

/**
 * The frame scale the typography sizes are a share of: the geometric mean of the sides, so a 16:9 frame
 * and a 9:16 frame of the same pixel count get the same type size (the short side made 16:9 text tiny:
 * a single word sat small in the middle of a wide frame).
 */
export const basicFrameScale = (W: number, H: number) => Math.sqrt(Math.max(1, W) * Math.max(1, H));

/** Smallest cap height (share of the short side) the small typography lines are ever drawn at by default. */
export const BASIC_MIN_CAP = 0.045;

/**
 * Space between the text and a watermark of cap height h under it: never glued to the letters (at least
 * 1.6 h), and wider for bigger text (half its cap), but not drifting far from it (at most 4 h).
 */
export const basicWmGap = (h: number, textCap: number) => Math.max(1.6 * h, Math.min(0.5 * textCap, 4 * h));

/** Words wrapped into centred rows: font px, cap px, row pitch, each word's centre and width. */
export interface BasicWrap {
  px: number;
  cap: number;
  pitch: number;
  rows: number;
  words: Array<{ x: number; y: number; w: number; row: number }>;
}

/**
 * Wraps the words (adv1 = advance at 1 px, space in em) into centred rows at most maxW wide, with a cap of
 * `cap0` px (shrunk so the longest word fits maxW and the block fits 72 % of the height), the block centred
 * on cy. Rows break greedily, so the layout of the first words does not depend on the
 * words after them except through the row count.
 */
export function basicWrap(adv1: readonly number[], space: number, capEm: number, W: number, H: number, cap0: number, cy: number, maxW: number, pitchEm = 1.45, breaks?: readonly number[]): BasicWrap {
  const build = (cap: number): BasicWrap => {
    const px = cap / Math.max(0.1, capEm);
    const rowsIdx: number[][] = [];
    let cur = 0;
    adv1.forEach((a, i) => {
      const w = a * px;
      const last = rowsIdx[rowsIdx.length - 1];
      // given row starts (balanced by basicLineFit) win over the greedy fill
      const fits = breaks ? !breaks.includes(i) : cur + space * px + w <= maxW;
      if (last && fits) {
        last.push(i);
        cur += space * px + w;
      } else {
        rowsIdx.push([i]);
        cur = w;
      }
    });
    const pitch = cap * pitchEm;
    const nr = Math.max(1, rowsIdx.length);
    const words: BasicWrap['words'] = adv1.map(() => ({ x: 0, y: 0, w: 0, row: 0 }));
    rowsIdx.forEach((ids, r) => {
      const tw = ids.reduce((p, i) => p + adv1[i] * px, 0) + (ids.length - 1) * space * px;
      let x = W / 2 - tw / 2;
      const y = cy + (r - (nr - 1) / 2) * pitch;
      for (const i of ids) {
        const w = adv1[i] * px;
        words[i] = { x: x + w / 2, y, w, row: r };
        x += w + space * px;
      }
    });
    return { px, cap, pitch, rows: nr, words };
  };
  const maxAdv = Math.max(0.01, ...adv1);
  let cap = Math.max(1, Math.min(cap0, (maxW * Math.max(0.1, capEm)) / maxAdv));
  let L = build(cap);
  for (let pass = 0; pass < 4; pass++) {
    const h = (L.rows - 1) * L.pitch + L.cap;
    // (72 % of the height: at 80 % a tall block centred on the middle ran down into the paw print and
    // the handle under it)
    if (h <= 0.72 * H) break;
    cap *= ((0.72 * H) / h) * 0.98;
    L = build(cap);
  }
  return L;
}

/**
 * Size and row width of a small line, decided on the WHOLE line so the type never changes size while the
 * line builds: a line a little too wide (up to 1.5x) is shrunk onto one row (reference: one row); a longer
 * one keeps its size and wraps into balanced rows: the narrowest row width that still gives the fewest
 * rows, so the rows come out even and no word is left alone on the last one when it can be helped.
 */
export function basicLineFit(fullAdv1: readonly number[], space: number, capEm: number, cap0: number, maxW: number): { cap: number; rowW: number; breaks?: number[] } {
  const px = cap0 / Math.max(0.1, capEm);
  const ws = fullAdv1.map((a) => a * px);
  const sp = space * px;
  const total = ws.reduce((a, b) => a + b, 0) + Math.max(0, ws.length - 1) * sp;
  if (total <= maxW) return { cap: cap0, rowW: maxW };
  if (total <= 1.5 * maxW) return { cap: (cap0 * maxW) / total, rowW: maxW };
  const rowsAt = (rw: number) => {
    let rows = 0;
    let cur = 0;
    for (const w of ws) {
      if (rows > 0 && cur + sp + w <= rw) cur += sp + w;
      else {
        rows++;
        cur = w;
      }
    }
    return rows;
  };
  const target = rowsAt(maxW);
  let lo = Math.max(...ws, total / target);
  let hi = maxW;
  if (rowsAt(lo) <= target) hi = lo;
  for (let k = 0; k < 24 && hi - lo > 0.5; k++) {
    const mid = (lo + hi) / 2;
    if (rowsAt(mid) <= target) hi = mid;
    else lo = mid;
  }
  const rowW = Math.min(maxW, hi + 0.01);
  // the greedy fill front-loads the rows and can leave the last word alone ("... each / level"): filled
  // from the end instead the rows come out as even, so that is used when it fixes the lone word
  const fwd: number[] = [];
  let cur = 0;
  ws.forEach((w, i) => {
    if (i > 0 && cur + sp + w <= rowW) cur += sp + w;
    else {
      fwd.push(i);
      cur = w;
    }
  });
  const lastAlone = fwd.length > 1 && fwd[fwd.length - 1] === ws.length - 1;
  if (!lastAlone) return { cap: cap0, rowW };
  const rev: number[] = [];
  cur = 0;
  let start = ws.length;
  for (let i = ws.length - 1; i >= 0; i--) {
    if (start < ws.length && cur + sp + ws[i] <= rowW) cur += sp + ws[i];
    else {
      if (start < ws.length) rev.unshift(start);
      cur = ws[i];
    }
    start = i;
  }
  rev.unshift(0);
  const firstAlone = rev.length > 1 && rev[1] === 1;
  if (rev.length === fwd.length && !firstAlone) return { cap: cap0, rowW, breaks: rev };
  return { cap: cap0, rowW };
}

/**
 * A small line as it builds: sized on the whole line (basicLineFit, then basicWrap's own shrinking for a
 * very long word or a very tall block), then the words shown so far laid out at exactly that size, so the
 * type never changes size while the line builds (only the centring follows the words shown).
 */
export function basicLineLayout(fullAdv1: readonly number[], shownAdv1: readonly number[], space: number, capEm: number, W: number, H: number, cap0: number, cy: number, maxW: number, pitchEm = 1.45): BasicWrap {
  const fit = basicLineFit(fullAdv1, space, capEm, cap0, maxW);
  const whole = basicWrap(fullAdv1, space, capEm, W, H, fit.cap, cy, fit.rowW, pitchEm, fit.breaks);
  return basicWrap(shownAdv1, space, capEm, W, H, whole.cap, cy, fit.rowW, pitchEm, fit.breaks?.filter((b) => b < shownAdv1.length));
}

/**
 * A tall word's size: cap `capMax` px unless the word would be wider than maxW, then smaller. A word that
 * is width-bound may be squeezed (sx down to minSx) to keep more of its height (condensed caps).
 */
export function basicTallFit(adv1: number, capEm: number, capMax: number, maxW: number, minSx = 0.82): { px: number; sx: number; cap: number } {
  const ce = Math.max(0.1, capEm);
  let px = capMax / ce;
  let sx = 1;
  const w = adv1 * px;
  if (w > maxW) {
    // squeeze first (down to minSx), then shrink
    sx = Math.max(minSx, maxW / w);
    if (w * sx > maxW) px *= maxW / (w * sx);
  }
  return { px, sx, cap: px * ce };
}

/**
 * Word walk: how strong word k is at word i being sung: the sung word solid, the ones already sung faint
 * (`trail`), the ones still to come hidden.
 */
export function basicWalkAlpha(k: number, i: number, trail: number): number {
  if (k === i) return 1;
  return k < i ? Math.max(0, Math.min(1, trail)) : 0;
}

/**
 * Outline words: word i is drawn solid (true) or in outline (false): alternating, the first in outline
 * (reference FEAR / MIGHT / BE / THE); a word of several syllables is always outline, its sung syllable
 * filled (reference IMMATURITY).
 */
export const basicOutlineSolid = (i: number, syllables = 1) => syllables <= 1 && i % 2 === 1;

/** Stacked fade-in's accent word: the longest word (letters), the first on a tie; -1 for one-letter lines. */
export function basicAccentIndex(texts: readonly string[]): number {
  let best = -1;
  let len = 1;
  texts.forEach((t, i) => {
    const n = t.replace(/[^\p{L}\p{N}]/gu, '').length;
    if (n > len) {
      len = n;
      best = i;
    }
  });
  return best;
}

/**
 * The x span (fraction 0..1 of the word's advance) of syllable step k of a word, from the advances of its
 * cumulative parts (prefix advances, the last = the whole word). The first step starts at 0, the last ends at 1.
 */
export function basicSyllableSpan(prefixAdv: readonly number[], k: number): { a: number; b: number } {
  const n = prefixAdv.length;
  if (n === 0 || k < 0) return { a: 0, b: 0 };
  const whole = Math.max(1e-6, prefixAdv[n - 1]);
  const kk = Math.min(k, n - 1);
  const a = kk === 0 ? 0 : clamp01(prefixAdv[kk - 1] / whole);
  const b = kk === n - 1 ? 1 : clamp01(prefixAdv[kk] / whole);
  return { a, b: Math.max(a, b) };
}

/** Mix two #rrggbb colours (t = share of b). */
export function basicMix(a: string, b: string, t: number): string {
  const p = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const x = p(a);
  const y = p(b);
  const k = clamp01(t);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * k));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}
