/**
 * ourplaylist v2, v23 (2027-01-01, the user: "for ourplaylist v2 add a pattern for the effects for
 * example normal words, big words, etc."): one pattern says WHICH lines / words an effect takes.
 *
 *  - kind: 'normal' = the normal lines (small words), 'big' = the big words (huge, one at a time),
 *    'both' = either.
 *  - pick: 'all' = every one, 'first' = the first word of the line (line-level: the first line),
 *    'last' = the last word of the line (the last line), 'every' = every Nth word of the line
 *    (line-level: every Nth line of the song), 'picked' = only the words (lines) listed, counted
 *    from 1 inside the line (from 1 over the song).
 *
 * Word-level effects (Text spacing, Ghost big word, Big-word zoom burst) count the words inside the
 * line; line-level effects (Fade in text, Circle iris, Band backdrop) count the lines of the kind
 * over the song. The sweep counts like it always has (every Nth normal line / big word over the
 * song), so a saved style keeps its look.
 *
 * Pure, DOM-free, unit-tested in op2FxPattern.test.ts.
 */

export type Op2FxKind = 'normal' | 'big' | 'both';
export const OP2_FX_KINDS: readonly Op2FxKind[] = ['normal', 'big', 'both'];
export const OP2_FX_KIND_LABELS: Record<Op2FxKind, string> = {
  normal: 'Normal words',
  big: 'Big words',
  both: 'Both',
};

export type Op2FxPick = 'all' | 'first' | 'last' | 'every' | 'picked';
export const OP2_FX_PICKS: readonly Op2FxPick[] = ['all', 'first', 'last', 'every', 'picked'];
/** Pick labels for a word-level effect (the words of the line). */
export const OP2_FX_PICK_LABELS: Record<Op2FxPick, string> = {
  all: 'Every word',
  first: 'First word',
  last: 'Last word',
  every: 'Every Nth word',
  picked: 'Picked words',
};
/** Pick labels for a line-level effect (the lines of the song). */
export const OP2_FX_PICK_LABELS_LINE: Record<Op2FxPick, string> = {
  all: 'Every line',
  first: 'First line',
  last: 'Last line',
  every: 'Every Nth line',
  picked: 'Picked lines',
};

export interface Op2FxPattern {
  kind: Op2FxKind;
  pick: Op2FxPick;
  /** Every Nth (pick 'every'): 1 = every one, 2 = the 1st, 3rd, ... */
  every: number;
  /** The words (lines) picked, 1-based, in order, no repeats. */
  picked: number[];
}

export const OP2_FX_PATTERN_RANGES = { every: [1, 12], pickedMax: 40 } as const;
export const OP2_FX_PATTERN_MAX_PICKED = OP2_FX_PATTERN_RANGES.pickedMax;
export const OP2_FX_PATTERN_DEFAULT: Op2FxPattern = { kind: 'both', pick: 'all', every: 2, picked: [] };

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** "1, 3, 5-7" -> [1, 3, 5, 6, 7] (1-based word / line numbers; anything else is ignored). */
export function parseOp2PickedWords(v: string): number[] {
  const out = new Set<number>();
  for (const part of v.split(/[,;]+/)) {
    const m = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) continue;
    const a = parseInt(m[1], 10);
    const b = m[2] === undefined ? a : parseInt(m[2], 10);
    const lo = Math.max(1, Math.min(a, b));
    const hi = Math.min(99, Math.max(a, b));
    for (let n = lo; n <= hi && out.size < OP2_FX_PATTERN_MAX_PICKED; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y).slice(0, OP2_FX_PATTERN_MAX_PICKED);
}

/** [1, 3, 4, 5] -> "1, 3-5" (what the Words box shows). */
export function formatOp2PickedWords(list: readonly number[]): string {
  const a = [...new Set(list.filter((n) => Number.isFinite(n) && n >= 1))].sort((x, y) => x - y);
  const out: string[] = [];
  for (let i = 0; i < a.length; ) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(i === j ? String(a[i]) : `${a[i]}-${a[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}

/** The picked list as saved: whole numbers 1 - 99, sorted, no repeats, at most 40. */
export function sanitizeOp2PickedWords(v: unknown, d: readonly number[] = []): number[] {
  if (typeof v === 'string') return parseOp2PickedWords(v);
  if (!Array.isArray(v)) return [...d];
  const set = new Set<number>();
  for (const x of v) {
    const n = typeof x === 'number' ? Math.round(x) : typeof x === 'string' ? parseInt(x, 10) : NaN;
    if (Number.isFinite(n) && n >= 1 && n <= 99) set.add(n);
  }
  return [...set].sort((x, y) => x - y).slice(0, OP2_FX_PATTERN_MAX_PICKED);
}

/** A saved pattern: unknown kinds / picks fall back to the default, numbers are clamped. */
export function sanitizeOp2FxPattern(raw: unknown, d: Op2FxPattern = OP2_FX_PATTERN_DEFAULT): Op2FxPattern {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kind = typeof r.kind === 'string' && (OP2_FX_KINDS as readonly string[]).includes(r.kind) ? (r.kind as Op2FxKind) : d.kind;
  const pick = typeof r.pick === 'string' && (OP2_FX_PICKS as readonly string[]).includes(r.pick) ? (r.pick as Op2FxPick) : d.pick;
  const every = num(r.every, OP2_FX_PATTERN_RANGES.every[0], OP2_FX_PATTERN_RANGES.every[1], d.every);
  return { kind, pick, every, picked: sanitizeOp2PickedWords(r.picked, d.picked) };
}

/** Does `kind` take a line of this sort (big screen or normal line)? */
export function op2FxKindMatch(kind: Op2FxKind, big: boolean): boolean {
  return kind === 'both' || (kind === 'big') === big;
}

/** Does the pick take the `idx1`-th (1-based) of `count` items? */
export function op2FxPickMatch(p: Pick<Op2FxPattern, 'pick' | 'every' | 'picked'>, idx1: number, count: number): boolean {
  if (!Number.isFinite(idx1) || idx1 < 1) return false;
  switch (p.pick) {
    case 'all':
      return true;
    case 'first':
      return idx1 === 1;
    case 'last':
      return idx1 === count;
    case 'every':
      return (idx1 - 1) % Math.max(1, Math.round(p.every)) === 0;
    case 'picked':
      return p.picked.includes(idx1);
    default:
      return false;
  }
}

/** How many normal lines / big screens / big words a plan has. */
export function op2FxLineCounts(plan: { lines: Array<{ big: boolean; words?: readonly string[] }> }): { normal: number; big: number; bigWords: number } {
  let normal = 0;
  let big = 0;
  let bigWords = 0;
  for (const l of plan.lines) {
    if (l.big) {
      big++;
      bigWords += l.words ? l.words.length : 1;
    } else normal++;
  }
  return { normal, big, bigWords };
}

/**
 * Line-level pattern: does the effect take this whole line? Counts the lines of the pattern's kind
 * over the song (kind 'both': every line; 'normal': the normal lines; 'big': the big screens).
 */
export function op2FxLineApplies(p: Op2FxPattern, plan: { lines: Array<{ big: boolean }> }, line: { big: boolean }): boolean {
  if (!op2FxKindMatch(p.kind, line.big)) return false;
  if (p.pick === 'all') return true;
  let idx = 0;
  let count = 0;
  for (const l of plan.lines) {
    if (p.kind !== 'both' && l.big !== line.big) continue;
    count++;
    if (l === line) idx = count;
  }
  // a line not in the plan (a preview or a test): treat it as the first
  if (!idx) {
    idx = 1;
    count = Math.max(1, count);
  }
  return op2FxPickMatch(p, idx, count);
}

/**
 * Word-level pattern: does the effect take word `w` (0-based) of a line of `n` words? Counts the
 * words inside the line: First word = word 1, Last word = the line's last, Every Nth word = words
 * 1, N+1, ..., Picked words = the numbers listed (1-based).
 */
export function op2FxWordApplies(p: Op2FxPattern, big: boolean, w: number, n: number): boolean {
  if (!op2FxKindMatch(p.kind, big)) return false;
  if (w < 0 || w >= n) return false;
  return op2FxPickMatch(p, w + 1, n);
}

/** The defaults of a pattern that only takes big words (Text spacing, Big-word zoom burst). */
export const OP2_FX_PATTERN_BIG: Op2FxPattern = { kind: 'big', pick: 'all', every: 2, picked: [] };
/** The defaults of a pattern that only takes normal lines (Fade in text, Ghost big word, Band backdrop). */
export const OP2_FX_PATTERN_NORMAL: Op2FxPattern = { kind: 'normal', pick: 'all', every: 2, picked: [] };
/** The defaults of a pattern that takes both (Line sweep, Circle iris). */
export const OP2_FX_PATTERN_BOTH: Op2FxPattern = { kind: 'both', pick: 'all', every: 2, picked: [] };
