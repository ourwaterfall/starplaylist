/**
 * ourplaylist v2, Liquid text v1 (v19): the reference layout (v20: always in the style's own line face,
 * passed in as `face`; the Bodoni constants below are only the fallback when none is given). Reference
 * liquid-text-v1-ref.mp4: a high-contrast Didone (Bodoni Moda here, SIL OFL, bundled) in capitals
 * with wide tracking (~0.15 em) on the normal rows, a long line in two rows; the emphasised row (row 2
 * of an accent line, and the style's big words) in the same face squeezed to ~64 % and ~1.6x as tall.
 */
import { OP2_LINE_CAP, OP2_MAX_W, type Op2Line, type Ourplaylist2Settings } from './ourplaylist2Style';
import type { FxRun } from './op2LiquidFxRender';
import type { TextCaseMode } from '../types/studio';

export const LIQ1_FAMILY = '"Bodoni Moda", "Playfair Display", Didot, "Bodoni 72", serif';
export const LIQ1_WEIGHT = 600;
/** Cap height / em of Bodoni Moda as drawn ("H" at 100 px is 75 px tall). */
export const LIQ1_CAP_EM = 0.75;
/** Tracking of the normal rows and of the condensed cut, em (reference: 595 px for "WAIT FOR ME" at a 52 px cap). */
export const LIQ1_TRACK = 0.145;
/** Horizontal scale of the normal rows (fitted with the tracking to both reference rows: 0.99). */
export const LIQ1_SQUEEZE = 1;
export const LIQ1_BIG_TRACK = 0.03;
/** Word gap on top of the tracking, em. */
export const LIQ1_GAP = 0.42;
export const LIQ1_BIG_GAP = 0.3;
/** The condensed cut (accent row 2 / big words): squeeze and size against the normal row. */
export const LIQ1_BIG_SQUEEZE = 0.64;
export const LIQ1_BIG_RATIO = 1.6;
/** Gap between the two rows, caps of row 1 (reference: 72 px pitch at a 53 px cap). */
export const LIQ1_ROW_GAP = 0.35;
/** The text block sits this many caps (of row 1) above the frame's centre (reference). */
export const LIQ1_LIFT = 0.34;
/** Font load string (preview + export preload). */
export const LIQ1_FONT_LOAD = `${LIQ1_WEIGHT} 64px "Bodoni Moda"`;

type Ctx2 = { font: string; measureText(t: string): { width: number } };

function charsWidth(c: Ctx2, text: string, sq: number, ls: number): number {
  let w = 0;
  const cs = Array.from(text);
  for (const ch of cs) w += c.measureText(ch).width * sq + ls;
  return cs.length ? w - ls : 0;
}

/**
 * Where a line breaks into two rows (reference: "WAIT FOR ME / TO COME HOME", "THAT'S / OKAY BABY,"):
 * lines of 11+ letters split where the two rows' letter counts are closest; shorter ones ("LET YOU GO")
 * stay one row. Returns the index of the first word of row 2, or 0 for one row.
 */
export function liq1RowBreak(words: string[]): number {
  const len = (ws: string[]) => ws.reduce((a, w) => a + Array.from(w).length, 0);
  if (words.length < 2 || len(words) < 11) return 0;
  let best = 0;
  let bd = Infinity;
  for (let b = 1; b < words.length; b++) {
    const d = Math.abs(len(words.slice(0, b)) - len(words.slice(b)));
    if (d < bd - 1e-9) {
      bd = d;
      best = b;
    }
  }
  return best;
}

/**
 * The visible text of a line as Liquid text v1 runs (one per word), laid out like the reference: one
 * or two centred rows (each re-centred as its words come in), the second row of an accent line in the
 * condensed, taller cut; the style's big words one condensed word at a time.
 */
export function liq1SerifRuns(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  line: Op2Line,
  vis: { word: number; part: string },
  s: Ourplaylist2Settings,
  shown: (w: string, mode: TextCaseMode) => string,
  accent = false,
  /** The style's own line face (v20: always passed, so the layout never changes the font). */
  face?: { stack: string; weight: number; cap: number }
): FxRun[] {
  const CAP_EM = face ? face.cap : LIQ1_CAP_EM;
  const mode: TextCaseMode = s.lineCase === 'lower' ? 'lower' : s.lineCase === 'asis' ? 'none' : 'upper';
  const lineCap = OP2_LINE_CAP * u * (s.lineSize / 100);
  const fontAt = (p: number) => (face ? `${face.weight} ${p.toFixed(2)}px ${face.stack}` : `${LIQ1_WEIGHT} ${p.toFixed(2)}px ${LIQ1_FAMILY}`);
  if (line.big) {
    let cap = lineCap * LIQ1_BIG_RATIO * Math.max(0.3, s.bigSize / 100);
    let px = cap / CAP_EM;
    const sq = LIQ1_BIG_SQUEEZE * (s.bigSqueeze / 100);
    const word = shown(vis.part, s.bigCaps ? 'upper' : mode);
    c.font = fontAt(px);
    let w = charsWidth(c, word, sq, px * LIQ1_BIG_TRACK);
    if (w > W * OP2_MAX_W) {
      const f = (W * OP2_MAX_W) / w;
      px *= f;
      cap *= f;
      c.font = fontAt(px);
      w = charsWidth(c, word, sq, px * LIQ1_BIG_TRACK);
    }
    return [{ text: word, x: W / 2 - w / 2, w, baseline: H / 2 + cap / 2, cap, font: c.font, sq, ls: px * LIQ1_BIG_TRACK, word: vis.word }];
  }
  const all = line.words.map((w) => shown(w, mode));
  const brk = liq1RowBreak(all);
  const rows = brk > 0 ? [all.slice(0, brk), all.slice(brk)] : [all];
  // row looks: plain (wide tracking) or, for row 2 of an accent line, the condensed taller cut
  const look = rows.map((_, r) => {
    const bigRow = r === 1 && accent;
    return {
      cap: lineCap * (bigRow ? LIQ1_BIG_RATIO : 1),
      sq: (bigRow ? LIQ1_BIG_SQUEEZE : LIQ1_SQUEEZE) * (s.lineSqueeze / 100),
      track: bigRow ? LIQ1_BIG_TRACK : LIQ1_TRACK,
      gap: bigRow ? LIQ1_BIG_GAP : LIQ1_GAP,
    };
  });
  const rowWidth = (ws: string[], r: number, k: number) => {
    const L = look[r];
    const px = (L.cap * k) / CAP_EM;
    c.font = fontAt(px);
    return ws.reduce((a, x, i) => a + charsWidth(c, x, L.sq, px * L.track) + (i ? px * (L.gap + L.track) : 0), 0);
  };
  // sized by the whole line, so nothing jumps as words come in
  let k = 1;
  rows.forEach((ws, r) => {
    const w = rowWidth(ws, r, 1);
    if (w * k > W * 0.86) k = (W * 0.86) / w;
  });
  const caps = look.map((L) => L.cap * k);
  const gapY = caps[0] * LIQ1_ROW_GAP;
  const block = caps.reduce((a, x) => a + x, 0) + (rows.length - 1) * gapY;
  const top = H / 2 - block / 2 - caps[0] * LIQ1_LIFT;
  const baselines = rows.length === 2 ? [top + caps[0], top + caps[0] + gapY + caps[1]] : [top + caps[0]];
  const runs: FxRun[] = [];
  rows.forEach((ws, r) => {
    const first = r === 0 ? 0 : brk;
    const shownWords: string[] = [];
    for (let i = 0; i < ws.length; i++) {
      const wi = first + i;
      if (wi < vis.word) shownWords.push(ws[i]);
      else if (wi === vis.word) shownWords.push(shown(vis.part, mode));
    }
    if (!shownWords.length) return;
    const L = look[r];
    const px = caps[r] / CAP_EM;
    const vw = rowWidth(shownWords, r, k);
    c.font = fontAt(px);
    let x = W / 2 - vw / 2;
    shownWords.forEach((w, i) => {
      if (i) x += px * (L.gap + L.track);
      const ww = charsWidth(c, w, L.sq, px * L.track);
      runs.push({ text: w, x, w: ww, baseline: baselines[r], cap: caps[r], font: c.font, sq: L.sq, ls: px * L.track, word: first + i });
      x += ww;
    });
  });
  return runs;
}

/** Paint runs (letter by letter when tracked) in one colour. */
export function paintFxRuns(c: CanvasRenderingContext2D, runs: FxRun[], color: string): void {
  c.save();
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  for (const r of runs) {
    c.font = r.font;
    if (r.ls <= 0) {
      c.setTransform(r.sq, 0, 0, 1, r.x, r.baseline);
      c.fillText(r.text, 0, 0);
      continue;
    }
    let x = r.x;
    for (const ch of Array.from(r.text)) {
      c.setTransform(r.sq, 0, 0, 1, x, r.baseline);
      c.fillText(ch, 0, 0);
      x += c.measureText(ch).width * r.sq + r.ls;
    }
  }
  c.restore();
}
