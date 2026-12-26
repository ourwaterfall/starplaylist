/**
 * Lyric timing doctor (2026-12-25, the user: "random words rapidly flashing … some lyrics are cut off
 * and skipped to the next line … perfect word timing and sync"). One pass that makes ANY song's
 * lyric timing safe to render, whatever produced it (AI transcript, LRCLIB, reference fill, hand
 * edits). It never drops a sung word and never changes a word's text; it only moves times.
 *
 * Root causes it removes (seen frame by frame in the user's five recordings, vibey v1):
 *  1. Lines cut off: a line that overlaps the next one used to be cut at the next line's start, and
 *     its words that start after that point got zero length, so they were never drawn ("you don't
 *     need no papers" showed "you don't need" and jumped on). Overlaps are now resolved by moving
 *     whichever side needs the smaller shift, so every word keeps screen time.
 *  2. Flashing words: words squeezed into tiny gaps (often official-lyric words filled into a slot
 *     with too little room) were on screen for one or two frames. Every word now gets at least
 *     `minWordSec` where the line has room; a run that cannot fit is spread evenly instead of
 *     flashing its last words.
 *  3. Stray first word: a line's first word stamped seconds before the rest ("I'M" held 4 s, "SÉ"
 *     2.5 s early, while the rest of the line waited). It is moved next to the word that follows.
 *  4. Out-of-order words are put back in order (text order is the truth); two copies of a word at
 *     the same instant are spread apart (merged only with `mergeDuplicates`).
 *  5. A line ends after its last word is sung (+ a short tail) and never covers the next line.
 *
 * Locked lines are never moved (their neighbours are fitted around them). Pure and deterministic:
 * the display pipeline (displayHold.ts) runs it on every frame's lyrics (cached), and the free
 * review agent runs it on the saved lyrics as undoable fixes.
 */
import type { LyricLine, LyricWord } from '../types/studio';

export interface TimingDoctorOptions {
  /** Clip length (s); lines never run past it. 0 / missing = unknown. */
  durationSec?: number;
  /** Shortest time a word is the active word (s). Default 0.14 (≈ 8 frames at 60 fps). */
  minWordSec?: number;
  /** Tail a line keeps after its last sung word when the next line is further away (s). */
  tailSec?: number;
  /** A first word this far (start to start, s) before the second one is treated as mis-stamped (with a pause > STRAY_PAUSE_SEC after it). */
  strayGapSec?: number;
  /** Change locked lines too (default false). */
  includeLocked?: boolean;
  /**
   * Display only: a backing-vocal / interjection line that overlaps a sung line and has no room of
   * its own between the lines around it is left out (default false: it is squeezed in instead).
   */
  dropSqueezedBacking?: boolean;
  /**
   * Merge two copies of the same word stamped at (almost) the same instant (default false: they are
   * spread apart instead, because a fast "run, run" is real; the review agent removes a copy only when
   * the official lyrics and the on-device model agree it is extra).
   */
  mergeDuplicates?: boolean;
}

export type TimingChangeKind = 'order' | 'duplicate' | 'stray' | 'overlap' | 'short' | 'lineEnd' | 'backing';

export interface TimingChange {
  kind: TimingChangeKind;
  lineId: string;
  /** Where it happened (s), for the change list / preview jump. */
  at: number;
  /** The words concerned. */
  words: string[];
  /** One plain sentence. */
  label: string;
}

export interface TimingDoctorResult {
  lines: LyricLine[];
  changes: TimingChange[];
}

export const DOCTOR_MIN_WORD_SEC = 0.14;
/**
 * A first word is "stray" only when it starts this long before the second word AND the silence after
 * it is over STRAY_PAUSE_SEC: a held first note followed by a breath ("Ter-… so far away", 1.6 s / 0.9 s
 * in the accuracy fixture) is real singing and stays; the user's clips had 3.7 s and 2.2 s.
 */
export const STRAY_GAP_SEC = 2.5;
export const STRAY_PAUSE_SEC = 1.5;
const EPS = 1e-6;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Interjections that are often written as their own backing line ("hey, hey", "oh-oh", "yeah"). */
const INTERJECTION = /^(oh+|ooh+|o+h|ah+|aah+|uh+|hey+|hey-hey|yeah+|yea+h?|ya+|yo+|woah+|whoa+|wo+|na+|la+|da+|mm+|hm+|huh|ha+|eh+|ay+|ayy+|baby|ooh-ooh|oh-oh|uh-huh|yeah-yeah)$/i;

export function isInterjection(text: string): boolean {
  const t = String(text || '')
    .toLowerCase()
    .replace(/[()[\]"“”.,!?¡¿;:…]/g, '')
    .trim();
  if (!t) return false;
  return t.split(/[-\s]+/).filter(Boolean).every((p) => INTERJECTION.test(p));
}

/** A line made only of backing vocals / interjections: the one to move when it overlaps a sung line. */
export function isBackingLine(line: Pick<LyricLine, 'text' | 'words'>): boolean {
  const ws = Array.isArray(line.words) && line.words.length ? line.words : String(line.text || '').split(/\s+/).filter(Boolean).map((t) => ({ text: t }) as LyricWord);
  if (!ws.length) return false;
  if (ws.every((w) => (w as LyricWord).backing)) return true;
  return ws.every((w) => isInterjection(w.text));
}

const norm = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

const finiteWord = (w: LyricWord | null | undefined): w is LyricWord => Boolean(w && typeof w === 'object' && Number.isFinite(w.start) && Number.isFinite(w.end) && String(w.text ?? '').trim());

/**
 * Spread the starts of words[from..to] (inclusive) so each is at least `min` after the previous,
 * between `lo` (the first start can not move before it) and `hi` (the last start must stay at or
 * before it). When the run can not fit at `min`, it is spread evenly over [lo, hi]. Starts only move
 * forward unless the run has to be pulled back under `hi`. Returns true when anything moved.
 */
function spreadStarts(starts: number[], min: number, hi: number, origin: number[]): boolean {
  const n = starts.length;
  if (n < 2) return false;
  let moved = false;
  for (let i = 1; i < n; i++) {
    const lo = starts[i - 1] + min;
    if (starts[i] < lo - EPS) {
      starts[i] = lo;
      moved = true;
    }
  }
  if (starts[n - 1] > hi + EPS) {
    // pull back under hi, never earlier than the word's own stamp; spacing shrinks when it must
    for (let i = n - 1; i >= 1; i--) {
      const cap = i === n - 1 ? hi : starts[i + 1] - min;
      starts[i] = Math.max(origin[i], Math.min(starts[i], cap));
    }
    // still squeezed (the words can not move before they are sung): spread the squeezed run evenly
    // from the word before its first short gap up to hi
    let j = 1;
    while (j < n && starts[j] - starts[j - 1] >= min - EPS) j++;
    if (j < n) {
      const a = j - 1;
      const top = Math.max(hi, starts[a]);
      const step = (top - starts[a]) / (n - 1 - a);
      for (let i = a + 1; i < n; i++) starts[i] = Math.max(starts[i - 1], starts[a] + step * (i - a));
    }
    moved = true;
  }
  return moved;
}

/** Fix one line's words in place-safe copies. `hi` = latest a word may start (next line's start - min). */
function fixLineWords(line: LyricLine, o: Required<TimingDoctorOptions>, hi: number, changes: TimingChange[]): LyricLine {
  const raw = Array.isArray(line.words) ? line.words : [];
  if (!raw.length || !raw.every(finiteWord)) return line;
  let words: LyricWord[] = raw.map((w) => ({ ...w, end: Math.max(w.start, w.end) }));
  let changed = false;

  // duplicates: the same word twice at (almost) the same instant (two merged sources)
  const dedup: LyricWord[] = [];
  for (const w of words) {
    const p = dedup[dedup.length - 1];
    if (o.mergeDuplicates && p && norm(p.text) && norm(p.text) === norm(w.text) && Math.abs(p.start - w.start) < 0.06) {
      p.end = Math.max(p.end, w.end);
      changes.push({ kind: 'duplicate', lineId: line.id, at: w.start, words: [w.text], label: `Merged a duplicated "${w.text}"` });
      changed = true;
      continue;
    }
    dedup.push(w);
  }
  words = dedup;

  // order: a word stamped before the word it follows waits for it (text order is the truth)
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].start - EPS) {
      const st = words[i - 1].start;
      changes.push({ kind: 'order', lineId: line.id, at: st, words: [words[i].text], label: `Put "${words[i].text}" back in order` });
      words[i] = { ...words[i], start: st, end: Math.max(st, words[i].end) };
      changed = true;
    }
  }

  // stray first word: stamped long before the rest of its line
  if (words.length >= 2) {
    const a = words[0];
    const b = words[1];
    const pause = b.start - a.end;
    if (b.start - a.start > o.strayGapSec && pause > STRAY_PAUSE_SEC) {
      const d = Math.min(0.45, Math.max(o.minWordSec, Math.min(a.end - a.start, 0.45)));
      const ns = Math.max(a.start, b.start - d);
      changes.push({ kind: 'stray', lineId: line.id, at: ns, words: [a.text], label: `"${a.text}" was ${(ns - a.start).toFixed(1)} s early: moved next to "${b.text}"` });
      words[0] = { ...a, start: ns, end: b.start };
      changed = true;
    }
  }

  // minimum screen time per word (starts spaced at least minWordSec, inside the room the line has)
  const starts = words.map((w) => w.start);
  const origin = starts.slice();
  if (spreadStarts(starts, o.minWordSec, Math.max(hi, starts[0]), origin)) {
    const moved = words.filter((w, i) => Math.abs(starts[i] - w.start) > 0.005).map((w) => w.text);
    if (moved.length) {
      changes.push({ kind: 'short', lineId: line.id, at: starts[0], words: moved, label: `Gave ${moved.length === 1 ? `"${moved[0]}"` : `${moved.length} words`} enough time on screen (no flashing)` });
      changed = true;
    }
  }
  words = words.map((w, i) => {
    const s = starts[i];
    const next = i + 1 < words.length ? starts[i + 1] : Number.POSITIVE_INFINITY;
    // a word lasts at least minWordSec (or up to the next word), never past the next word's start
    let e = Math.max(w.end, s + Math.min(o.minWordSec, Number.isFinite(next) ? Math.max(0, next - s) : o.minWordSec));
    if (Number.isFinite(next)) e = Math.min(e, next);
    e = Math.max(e, s);
    return Math.abs(s - w.start) > EPS || Math.abs(e - w.end) > EPS ? { ...w, start: r3(s), end: r3(e) } : w;
  });
  if (words.some((w, i) => w !== raw[i])) changed = true;
  if (!changed) return line;
  const start = words[0].start;
  const end = Math.max(line.end, start, words[words.length - 1].end);
  return { ...line, start: r3(start), end: r3(end), words, text: words.length === raw.length ? line.text : words.map((w) => w.text).join(' ') };
}

/** Shift a set of word starts so none is before `need`, keeping order and minWordSec spacing. */
function delayWords(words: LyricWord[], need: number, min: number): { words: LyricWord[]; cost: number } {
  let cost = 0;
  let floor = need;
  const out = words.map((w) => {
    if (w.start >= floor - EPS) {
      floor = w.start + min;
      return w;
    }
    cost += floor - w.start;
    const s = floor;
    floor = s + min;
    return { ...w, start: r3(s), end: r3(Math.max(s + Math.min(min, Math.max(0, w.end - w.start)), w.end)) };
  });
  return { words: out, cost };
}

/** Pull words that start at or after `cut - min` back so all of them start before `cut`. */
function pullWords(words: LyricWord[], cut: number, min: number, floor: number): { words: LyricWord[]; cost: number; ok: boolean } {
  const out = words.map((w) => ({ ...w }));
  let cost = 0;
  let cap = cut - min;
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].start <= cap + EPS) break;
    const s = cap;
    cost += out[i].start - s;
    out[i].start = r3(s);
    out[i].end = r3(Math.min(Math.max(out[i].end, s), i + 1 < out.length ? out[i + 1].start : cut));
    cap = s - min;
  }
  const ok = out.every((w, i) => i === 0 || w.start >= out[i - 1].start - EPS) && out[0].start >= floor - EPS;
  for (let i = 0; i + 1 < out.length; i++) out[i].end = r3(Math.min(Math.max(out[i].end, out[i].start), out[i + 1].start));
  return { words: out, cost, ok };
}

/**
 * The whole song's lyrics, made safe to render (see file comment). Returns the same array when
 * nothing needed a change.
 */
export function doctorLyricTiming(input: LyricLine[], opts: TimingDoctorOptions = {}): TimingDoctorResult {
  const o: Required<TimingDoctorOptions> = {
    durationSec: Number.isFinite(opts.durationSec) && (opts.durationSec as number) > 0 ? (opts.durationSec as number) : 0,
    minWordSec: Math.max(0, Math.min(0.3, opts.minWordSec ?? DOCTOR_MIN_WORD_SEC)),
    tailSec: Math.max(0, Math.min(1, opts.tailSec ?? 0.3)),
    strayGapSec: Math.max(0.8, opts.strayGapSec ?? STRAY_GAP_SEC),
    includeLocked: Boolean(opts.includeLocked),
    dropSqueezedBacking: Boolean(opts.dropSqueezedBacking),
    mergeDuplicates: Boolean(opts.mergeDuplicates),
  };
  const changes: TimingChange[] = [];
  if (!Array.isArray(input) || !input.length) return { lines: Array.isArray(input) ? input : [], changes };
  const valid = (l: LyricLine | null | undefined): l is LyricLine => Boolean(l && typeof l === 'object' && Number.isFinite(l.start) && Number.isFinite(l.end));
  const frozen = (l: LyricLine) => Boolean(l.locked) && !o.includeLocked;
  const out: LyricLine[] = input.slice();
  const order = out.map((_, i) => i).filter((i) => valid(out[i])).sort((a, b) => out[a].start - out[b].start || a - b);

  // 1. inside each line: order, duplicates, stray first word, minimum word time
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    if (frozen(out[i])) continue;
    const nextStart = k + 1 < order.length ? out[order[k + 1]].start : o.durationSec || Number.POSITIVE_INFINITY;
    const hi = Number.isFinite(nextStart) && nextStart > out[i].start ? nextStart - o.minWordSec : Number.POSITIVE_INFINITY;
    out[i] = fixLineWords(out[i], o, Math.max(hi, (out[i].words?.[out[i].words.length - 1]?.start ?? out[i].start)), changes);
  }
  // re-sort: a moved stray word can change a line's start
  order.sort((a, b) => out[a].start - out[b].start || a - b);

  // 2. between lines: an overlap moves whichever side needs the smaller shift; no sung word is hidden
  const dropped = new Set<number>();
  let prevFloor = Number.NEGATIVE_INFINITY;
  let ak = 0;
  for (let k = 1; k <= order.length; k++) {
    const ai = order[ak];
    if (k === order.length) break;
    const bi = order[k];
    const a = out[ai];
    const b = out[bi];
    const aw = Array.isArray(a.words) && a.words.every(finiteWord) ? a.words : [];
    const bw = Array.isArray(b.words) && b.words.every(finiteWord) ? b.words : [];
    const lastA = aw.length ? aw[aw.length - 1].start : a.start;
    const need = lastA + o.minWordSec;
    // where the line after b starts (b's words must fit before it)
    let after = Number.POSITIVE_INFINITY;
    for (let q = k + 1; q < order.length; q++) if (!dropped.has(order[q])) { after = out[order[q]].start; break; }
    if (!Number.isFinite(after) && o.durationSec) after = o.durationSec + o.minWordSec;
    if (bw.length && aw.length && b.start < need - EPS) {
      const canB = !frozen(b);
      const canA = !frozen(a);
      const backB = isBackingLine(b) && !isBackingLine(a);
      const backA = isBackingLine(a) && !isBackingLine(b);
      let d = delayWords(bw, need, o.minWordSec);
      const p = pullWords(aw, b.start, o.minWordSec, Math.max(prevFloor, aw[0].start - 1.0));
      const preferB = canB && (!canA || backB || (!backA && (d.cost <= p.cost || !p.ok)));
      if (preferB) {
        const lastB = d.words[d.words.length - 1].start;
        if (lastB > after - o.minWordSec + EPS) {
          if (backB && o.dropSqueezedBacking) {
            // a backing line with no room left between two sung lines can not be read anyway
            dropped.add(bi);
            changes.push({ kind: 'backing', lineId: b.id, at: b.start, words: bw.map((w) => w.text), label: `Backing vocals "${b.text}" overlap the sung line and have no room of their own` });
            continue;
          }
          // no room at full spacing: spread b evenly between `need` and the next line
          const hi = Math.max(need, after - o.minWordSec);
          const step = bw.length > 1 ? Math.max(0, hi - need) / (bw.length - 1) : 0;
          d = { cost: d.cost, words: bw.map((w, j) => ({ ...w, start: r3(need + step * j), end: r3(Math.max(need + step * j, j + 1 < bw.length ? need + step * (j + 1) : Math.max(w.end, need + step * j + Math.min(o.minWordSec, Math.max(0, after - (need + step * j)))))) })) };
        }
        out[bi] = { ...b, start: d.words[0].start, end: Math.max(b.end, d.words[d.words.length - 1].end), words: d.words };
        changes.push({ kind: 'overlap', lineId: b.id, at: d.words[0].start, words: bw.filter((w, j) => Math.abs(w.start - d.words[j].start) > 0.005).map((w) => w.text), label: `"${b.text}" overlapped the line before: it now waits for "${aw[aw.length - 1].text}"` });
      } else if (canA && p.ok) {
        out[ai] = { ...a, start: Math.min(a.start, p.words[0].start), end: b.start, words: p.words };
        changes.push({ kind: 'overlap', lineId: a.id, at: p.words[0].start, words: aw.filter((w, j) => Math.abs(w.start - p.words[j].start) > 0.005).map((w) => w.text), label: `The end of "${a.text}" ran into the next line: its last words now finish just before it` });
      }
    }
    // the line ends after its last word (+ tail), never inside the next line
    const A = out[ai];
    const B = out[bi];
    const aws = Array.isArray(A.words) ? A.words : [];
    const lastEnd = aws.reduce((m, w) => (finiteWord(w) ? Math.max(m, w.end) : m), A.start);
    const lastStart = aws.length && finiteWord(aws[aws.length - 1]) ? aws[aws.length - 1].start : A.start;
    if (!frozen(A)) {
      let end = Math.max(A.end, lastEnd);
      if (end < lastEnd + o.tailSec) end = Math.min(lastEnd + o.tailSec, B.start);
      if (end > B.start) end = Math.max(B.start, lastStart + o.minWordSec);
      end = Math.max(end, lastStart + Math.min(o.minWordSec, Math.max(0, B.start - lastStart)));
      if (Math.abs(end - A.end) > 0.005) {
        const cut = end < A.end;
        const words = aws.map((w) => (finiteWord(w) && w.end > end + EPS ? { ...w, end: r3(Math.max(w.start, end)) } : w));
        out[ai] = { ...A, end: r3(end), words };
        if (cut || end - A.end > 0.05) changes.push({ kind: 'lineEnd', lineId: A.id, at: end, words: [], label: cut ? `"${A.text}" no longer covers the next line` : `"${A.text}" now stays until its last word is sung` });
      }
    }
    prevFloor = lastStart + o.minWordSec;
    ak = k;
  }
  // last line: through its last word (+ tail), inside the clip
  const kept = order.filter((i) => !dropped.has(i));
  if (kept.length) {
    const li = kept[kept.length - 1];
    const L = out[li];
    if (!frozen(L)) {
      const ws = Array.isArray(L.words) ? L.words : [];
      const lastEnd = ws.reduce((m, w) => (finiteWord(w) ? Math.max(m, w.end) : m), L.start);
      let end = Math.max(L.end, lastEnd + o.tailSec);
      if (o.durationSec) end = Math.min(end, Math.max(o.durationSec, lastEnd));
      if (end - L.end > 0.05) out[li] = { ...L, end: r3(end) };
    }
  }
  const same = !dropped.size && out.every((l, i) => l === input[i]);
  return { lines: same ? input : out.filter((_, i) => !dropped.has(i)), changes };
}

/* ------------------------------------------- measurements ------------------------------------------- */

export interface TimingHealth {
  words: number;
  /** Words whose own time (start to next start) is under `minWordSec` (they flash). */
  flashing: number;
  /** Words that start after their line ends (never drawn) or have no time at all. */
  hidden: number;
  /** Line pairs whose words overlap in time. */
  overlaps: number;
  /** Lines whose first word sits more than `strayGapSec` before the rest. */
  strays: number;
  /** Words out of order inside their line. */
  disorder: number;
}

/** Counts the problems doctorLyricTiming fixes (used by tests, the eval and the free review agent). */
export function measureTimingHealth(lines: ReadonlyArray<LyricLine>, opts: { minWordSec?: number; strayGapSec?: number } = {}): TimingHealth {
  const min = opts.minWordSec ?? 0.1;
  const stray = opts.strayGapSec ?? STRAY_GAP_SEC;
  const h: TimingHealth = { words: 0, flashing: 0, hidden: 0, overlaps: 0, strays: 0, disorder: 0 };
  const sorted = lines.filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  sorted.forEach((l, k) => {
    const ws = (Array.isArray(l.words) ? l.words : []).filter(finiteWord);
    const next = sorted[k + 1];
    h.words += ws.length;
    ws.forEach((w, i) => {
      if (w.start > l.end + 1e-3 || (next && w.start >= next.start + 1e-3 && i > 0)) h.hidden++;
      const until = i + 1 < ws.length ? ws[i + 1].start : Math.min(l.end, next ? next.start : Number.POSITIVE_INFINITY);
      if (until - w.start < min - 1e-6) h.flashing++;
      if (i > 0 && w.start < ws[i - 1].start - 1e-6) h.disorder++;
    });
    if (ws.length >= 2 && ws[1].start - ws[0].start > stray && ws[1].start - ws[0].end > STRAY_PAUSE_SEC) h.strays++;
    if (next && ws.length) {
      const nws = (Array.isArray(next.words) ? next.words : []).filter(finiteWord);
      if (nws.length && nws[0].start < ws[ws.length - 1].start - 1e-6) h.overlaps++;
    }
  });
  return h;
}
