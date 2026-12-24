/**
 * Lyric edits the on-device agent proposes are never applied silently (2026-12-24): the panel
 * shows a line-by-line diff with the changed words marked, and only an Apply tap changes the
 * project (as one undo step). Pure (tested in lyricsDiff.test.ts).
 */
import type { LyricLine } from '../../types/studio';
import { distributeWordsProportionally } from '../lyrics';

export type WordOp = { op: 'same' | 'add' | 'del'; text: string };

export interface LineChange {
  kind: 'same' | 'edit' | 'add' | 'del';
  /** index in the old lyrics (edit/del/same) */
  oldIndex: number | null;
  /** index in the new lyrics (edit/add/same) */
  newIndex: number | null;
  before: string;
  after: string;
  words: WordOp[];
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

function lcsTable<T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean): number[][] {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = eq(a[i], b[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  return t;
}

/** Word diff of one line (case and punctuation do not count as a change). */
export function diffWords(before: string, after: string): WordOp[] {
  const a = before.trim().split(/\s+/).filter(Boolean);
  const b = after.trim().split(/\s+/).filter(Boolean);
  const eq = (x: string, y: string) => norm(x) === norm(y);
  const t = lcsTable(a, b, eq);
  const out: WordOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (eq(a[i], b[j])) {
      out.push({ op: 'same', text: b[j] });
      i++;
      j++;
    } else if (t[i + 1][j] >= t[i][j + 1]) out.push({ op: 'del', text: a[i++] });
    else out.push({ op: 'add', text: b[j++] });
  }
  while (i < a.length) out.push({ op: 'del', text: a[i++] });
  while (j < b.length) out.push({ op: 'add', text: b[j++] });
  return out;
}

/** Share of words two lines have in common (0..1), used to pair an edited line with its old self. */
export function lineSimilarity(a: string, b: string): number {
  const wa = a.split(/\s+/).map(norm).filter(Boolean);
  const wb = b.split(/\s+/).map(norm).filter(Boolean);
  if (!wa.length && !wb.length) return 1;
  if (!wa.length || !wb.length) return 0;
  const ops = diffWords(a, b);
  const same = ops.filter((o) => o.op === 'same').length;
  return (2 * same) / (wa.length + wb.length);
}

/**
 * Line diff of old -> new lyric texts. Lines are matched exactly (normalized) by LCS; between two
 * matched anchors, old and new lines are paired in order as edits, the rest are adds / deletes.
 */
export function diffLyrics(oldTexts: readonly string[], newTexts: readonly string[]): LineChange[] {
  const key = (s: string) => s.split(/\s+/).map(norm).filter(Boolean).join(' ');
  const ka = oldTexts.map(key);
  const kb = newTexts.map(key);
  const t = lcsTable(ka, kb, (x, y) => x === y);
  const out: LineChange[] = [];
  let i = 0;
  let j = 0;
  const flush = (ia: number, ib: number, ea: number, eb: number) => {
    // pair the gap's lines: in order, as edits when they look alike, else add/del
    let x = ia;
    let y = ib;
    while (x < ea || y < eb) {
      if (x < ea && y < eb) {
        const sim = lineSimilarity(oldTexts[x], newTexts[y]);
        const simNextNew = y + 1 < eb ? lineSimilarity(oldTexts[x], newTexts[y + 1]) : -1;
        const simNextOld = x + 1 < ea ? lineSimilarity(oldTexts[x + 1], newTexts[y]) : -1;
        if (simNextNew > sim && simNextNew >= 0.4) {
          out.push({ kind: 'add', oldIndex: null, newIndex: y, before: '', after: newTexts[y], words: diffWords('', newTexts[y]) });
          y++;
          continue;
        }
        if (simNextOld > sim && simNextOld >= 0.4) {
          out.push({ kind: 'del', oldIndex: x, newIndex: null, before: oldTexts[x], after: '', words: diffWords(oldTexts[x], '') });
          x++;
          continue;
        }
        out.push({ kind: 'edit', oldIndex: x, newIndex: y, before: oldTexts[x], after: newTexts[y], words: diffWords(oldTexts[x], newTexts[y]) });
        x++;
        y++;
      } else if (x < ea) {
        out.push({ kind: 'del', oldIndex: x, newIndex: null, before: oldTexts[x], after: '', words: diffWords(oldTexts[x], '') });
        x++;
      } else {
        out.push({ kind: 'add', oldIndex: null, newIndex: y, before: '', after: newTexts[y], words: diffWords('', newTexts[y]) });
        y++;
      }
    }
  };
  let gi = 0;
  let gj = 0;
  while (i < ka.length && j < kb.length) {
    if (ka[i] === kb[j]) {
      flush(gi, gj, i, j);
      const textChanged = oldTexts[i].trim() !== newTexts[j].trim();
      out.push({ kind: textChanged ? 'edit' : 'same', oldIndex: i, newIndex: j, before: oldTexts[i], after: newTexts[j], words: diffWords(oldTexts[i], newTexts[j]) });
      i++;
      j++;
      gi = i;
      gj = j;
    } else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  }
  flush(gi, gj, ka.length, kb.length);
  return out;
}

export function diffSummary(changes: readonly LineChange[]): { edited: number; added: number; removed: number; wordsChanged: number } {
  let edited = 0;
  let added = 0;
  let removed = 0;
  let wordsChanged = 0;
  for (const c of changes) {
    if (c.kind === 'edit') edited++;
    else if (c.kind === 'add') added++;
    else if (c.kind === 'del') removed++;
    if (c.kind !== 'same') wordsChanged += c.words.filter((w) => w.op !== 'same').length;
  }
  return { edited, added, removed, wordsChanged };
}

/**
 * New lyric lines from an accepted diff. Unchanged lines keep their exact timing and words; an
 * edited line keeps its line time with the words re-spread over it (word times of the words that
 * stayed are kept where they can be); an added line takes the gap between its neighbours; locked
 * lines are never changed. Ids are kept for edited lines.
 */
export function applyLyricsChanges(
  lines: readonly LyricLine[],
  changes: readonly LineChange[],
  makeId: () => string,
  durationSec: number,
  /** where an added line was heard (missing lines found in the transcript) */
  timeHint?: (text: string) => { start: number; end: number } | undefined
): LyricLine[] {
  const out: LyricLine[] = [];
  const pendingAdds: string[] = [];
  const placeAdds = (nextStart: number) => {
    if (!pendingAdds.length) return;
    const prevEnd = out.length ? out[out.length - 1].end : 0;
    const hinted = pendingAdds.map((t) => timeHint?.(t));
    if (hinted.every((h) => h && h.start >= prevEnd - 0.05 && h.end <= nextStart + 0.05 && h.end > h.start)) {
      pendingAdds.forEach((text, k) => {
        const h = hinted[k]!;
        out.push({ id: makeId(), text, start: Number(h.start.toFixed(3)), end: Number(h.end.toFixed(3)), words: distributeWordsProportionally(text, h.start, h.end) });
      });
      pendingAdds.length = 0;
      return;
    }
    const lo = prevEnd + 0.05;
    const hi = Math.max(lo + 0.6 * pendingAdds.length, nextStart - 0.05);
    const step = (hi - lo) / pendingAdds.length;
    pendingAdds.forEach((text, k) => {
      const s = Number((lo + k * step).toFixed(3));
      const e = Number(Math.min(durationSec || Infinity, lo + (k + 1) * step - 0.02).toFixed(3));
      out.push({ id: makeId(), text, start: s, end: Math.max(s + 0.3, e), words: distributeWordsProportionally(text, s, Math.max(s + 0.3, e)) });
    });
    pendingAdds.length = 0;
  };
  for (const c of changes) {
    if (c.kind === 'add') {
      pendingAdds.push(c.after.trim());
      continue;
    }
    const old = c.oldIndex !== null ? lines[c.oldIndex] : null;
    if (!old) continue;
    if (c.kind === 'del') {
      if (old.locked) {
        placeAdds(old.start);
        out.push(old);
      }
      continue;
    }
    placeAdds(old.start);
    if (c.kind === 'same' || old.locked) {
      out.push(old);
      continue;
    }
    out.push({ ...old, text: c.after.trim(), words: retimeWords(old, c.after.trim()) });
  }
  placeAdds(durationSec > 0 ? durationSec : (out.length ? out[out.length - 1].end + 3 : 3));
  return out;
}

/** Word times for an edited line: words that stayed keep their times, new ones fill the gaps. */
export function retimeWords(line: LyricLine, text: string): LyricLine['words'] {
  const ops = diffWords(line.text, text);
  const oldWords = line.words?.length ? line.words : distributeWordsProportionally(line.text, line.start, line.end);
  const newTokens = text.split(/\s+/).filter(Boolean);
  if (!newTokens.length) return [];
  const times: Array<{ start: number; end: number } | null> = [];
  let oi = 0;
  for (const op of ops) {
    if (op.op === 'same') {
      const w = oldWords[oi];
      times.push(w ? { start: w.start, end: w.end } : null);
      oi++;
    } else if (op.op === 'del') oi++;
    else times.push(null);
  }
  // fill unknown runs between known neighbours
  const res: LyricLine['words'] = [];
  let k = 0;
  while (k < newTokens.length) {
    if (times[k]) {
      res.push({ text: newTokens[k], start: times[k]!.start, end: times[k]!.end });
      k++;
      continue;
    }
    let e = k;
    while (e < newTokens.length && !times[e]) e++;
    let lo = k === 0 ? line.start : res[res.length - 1].end;
    const hi = e < newTokens.length ? times[e]!.start : Math.max(line.end, lo + 0.3 * (e - k));
    const need = 0.15 * (e - k);
    if (hi - lo < need && res.length) {
      // make room: the previous word gives up its tail
      const prev = res[res.length - 1];
      lo = Math.max(prev.start + 0.06, hi - need);
      prev.end = Math.min(prev.end, lo);
    }
    const filled = distributeWordsProportionally(newTokens.slice(k, e).join(' '), lo, Math.max(lo + 0.12, hi));
    if (filled.length && e < newTokens.length) filled[filled.length - 1].end = Math.min(filled[filled.length - 1].end, hi);
    res.push(...filled);
    k = e;
  }
  return res;
}
