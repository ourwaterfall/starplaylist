/**
 * Locked lines + scoped edits for AI Resync.
 *
 * A locked line (the user checked it) is kept exactly: words, timing and id. When AI Resync works on
 * only some lines (the selected line), every other line is treated as locked for that run. The AI's
 * new lines are fitted around the fixed ones:
 *  - a new line that is the AI's version of a fixed line (same words, nearby) is dropped,
 *  - a new line that mostly sits inside a fixed line's time is dropped,
 *  - words that spill into a fixed line are squeezed out of it,
 *  - in a scoped run, only new lines inside the gap the scoped lines occupy are used.
 */
import { lineSimilarity, enforceTimingConstraints, type SyncLine } from './syncCore.ts';

export interface LockableLine extends SyncLine {
  id?: string;
  locked?: boolean;
}

export interface MergeReport {
  fixedLines: number;
  replacedLines: number;
  droppedDuplicates: number;
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

export function mergeWithLockedLines<T extends LockableLine, U extends SyncLine>(
  prev: T[],
  next: U[],
  opts: { durationSec: number; scopeIds?: string[] | null }
): { lines: Array<T | (U & { locked?: boolean })>; report: MergeReport } {
  const scope = opts.scopeIds && opts.scopeIds.length ? new Set(opts.scopeIds) : null;
  const isFixed = (l: T) => Boolean(l.locked) || (scope !== null && !scope.has(String(l.id)));
  const fixed = prev.filter(isFixed);
  const report: MergeReport = { fixedLines: fixed.length, replacedLines: 0, droppedDuplicates: 0 };
  if (fixed.length === 0) {
    report.replacedLines = prev.length;
    return { lines: next.map((l) => ({ ...l })), report };
  }

  // Scoped run: the window the scoped lines occupy, between their fixed neighbours.
  let win: [number, number] = [-Infinity, Infinity];
  if (scope) {
    const scoped = prev.filter((l) => scope.has(String(l.id)) && !l.locked);
    if (scoped.length) {
      const s0 = Math.min(...scoped.map((l) => l.start));
      const s1 = Math.max(...scoped.map((l) => l.end));
      const before = fixed.filter((l) => l.end <= s0 + 0.05).pop();
      const after = fixed.find((l) => l.start >= s1 - 0.05);
      win = [before ? before.end : 0, after ? after.start : opts.durationSec];
    }
  }

  const kept: U[] = [];
  for (const nl of next) {
    if (!nl.words.length) continue;
    const mid = (nl.start + nl.end) / 2;
    if (mid < win[0] - 0.25 || mid > win[1] + 0.25) continue;
    const dup = fixed.some((f) => lineSimilarity(f.text, nl.text) >= 0.6 && Math.abs(f.start - nl.start) < 2.5);
    if (dup) {
      report.droppedDuplicates++;
      continue;
    }
    const inside = fixed.some((f) => overlap(f.start, f.end, nl.start, nl.end) > 0.5 * Math.max(0.05, nl.end - nl.start));
    if (inside) {
      report.droppedDuplicates++;
      continue;
    }
    // Squeeze words out of any fixed line they spill into.
    let words = nl.words.map((w) => ({ ...w }));
    for (const f of fixed) {
      const before = words.filter((w) => w.start < f.start);
      const after = words.filter((w) => w.start >= f.start);
      if (before.length && before[before.length - 1].end > f.start - 0.02) {
        const s0 = before[0].start;
        const room = Math.max(0.06 * before.length, f.start - 0.02 - s0);
        const span = Math.max(0.001, before[before.length - 1].end - s0);
        const k = Math.min(1, room / span);
        before.forEach((w) => {
          w.start = s0 + (w.start - s0) * k;
          w.end = s0 + (w.end - s0) * k;
        });
      }
      const spill = after.filter((w) => w.start < f.end + 0.02);
      if (spill.length) {
        const shift = f.end + 0.02 - spill[0].start;
        after.forEach((w) => {
          w.start += shift;
          w.end += shift;
        });
      }
      words = [...before, ...after];
    }
    kept.push({ ...nl, words, start: words[0].start, end: words[words.length - 1].end });
    report.replacedLines++;
  }

  // Lines between fixed ones are enforced one gap at a time, so fixed lines never move.
  const sortedFixed = [...fixed].sort((a, b) => a.start - b.start);
  const out: Array<T | (U & { locked?: boolean })> = [];
  const bounds = [-Infinity, ...sortedFixed.map((f) => f.start), Infinity];
  for (let g = 0; g <= sortedFixed.length; g++) {
    const lo = g === 0 ? 0 : sortedFixed[g - 1].end;
    const hi = g < sortedFixed.length ? sortedFixed[g].start : opts.durationSec;
    const inGap = kept.filter((l) => l.start >= bounds[g] && l.start < bounds[g + 1]);
    if (inGap.length) {
      const shifted = inGap.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: w.start - lo, end: w.end - lo })) }));
      const fittedRel = enforceTimingConstraints(shifted, { durationSec: Math.max(0.5, hi - lo) });
      fittedRel.forEach((l) => {
        const words = l.words.map((w) => ({ ...w, start: Math.round((w.start + lo) * 1000) / 1000, end: Math.round((w.end + lo) * 1000) / 1000 }));
        out.push({ ...(l as U), words, start: words[0].start, end: words[words.length - 1].end });
      });
    }
    if (g < sortedFixed.length) out.push(sortedFixed[g]);
  }
  return { lines: out, report };
}
