/**
 * Lyric coverage guards (2026-12-22, the user: "near the end it stops the lyrics and it's cut off
 * and a lot of missing lyrics").
 *
 * Two pure checks used by the import pipeline:
 *  - findUncoveredVocalSpans: stretches where the audio clearly has vocals but no lyric line sits
 *    (most often the last part of the song, or a line lost at a chunk boundary). The pipeline
 *    transcribes just those stretches again and adds what it hears.
 *  - restoreDroppedLines: after the official-lyrics reconcile / deep sync, any line the AI heard
 *    that the final lines no longer cover (by time and by words) is put back with its own timing,
 *    so a later step can never silently cut the end off or drop a verse.
 */
import type { RawAlignedLine } from './transcriptionPlan';

export interface TimedText {
  text: string;
  start: number;
  end: number;
}

export interface Span {
  start: number;
  end: number;
}

const words = (t: string) =>
  String(t || '')
    .toLowerCase()
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Share of `a`'s words that also appear in `b` (0..1). */
export function wordOverlap(a: string, b: string): number {
  const wa = words(a);
  if (!wa.length) return 1;
  const bag = new Map<string, number>();
  for (const w of words(b)) bag.set(w, (bag.get(w) ?? 0) + 1);
  let hit = 0;
  for (const w of wa) {
    const n = bag.get(w) ?? 0;
    if (n > 0) {
      hit++;
      bag.set(w, n - 1);
    }
  }
  return hit / wa.length;
}

/**
 * Vocal stretches with no lyric line on them: the phrases (from the audio's vocal-band analysis)
 * not covered by any line (each line widened by `pad` s), joined when close, padded for context,
 * and kept only when they hold at least `minVocalSec` of singing. At most `maxSpans`, longest first,
 * returned in time order; each is at most `maxSpanSec` long.
 */
export function findUncoveredVocalSpans(
  lines: ReadonlyArray<{ start?: number; end?: number }>,
  vocalPhrases: ReadonlyArray<Span> | undefined,
  durationSec: number,
  opts: { pad?: number; joinGap?: number; minVocalSec?: number; context?: number; maxSpans?: number; maxSpanSec?: number } = {}
): Span[] {
  const pad = opts.pad ?? 0.6;
  const joinGap = opts.joinGap ?? 3;
  const minVocal = opts.minVocalSec ?? 2.5;
  const context = opts.context ?? 3;
  const maxSpans = opts.maxSpans ?? 4;
  const maxSpanSec = opts.maxSpanSec ?? 55;
  const dur = Math.max(0, durationSec);
  const covered: Span[] = lines
    .map((l) => ({ start: Number(l.start) - pad, end: Number(l.end) + pad }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end))
    .sort((a, b) => a.start - b.start);
  // the uncovered parts of every phrase
  const bare: Span[] = [];
  for (const p of vocalPhrases || []) {
    let pieces: Span[] = [{ start: Math.max(0, p.start), end: Math.min(dur, p.end) }];
    for (const c of covered) {
      if (c.start > p.end) break;
      const next: Span[] = [];
      for (const s of pieces) {
        if (c.end <= s.start || c.start >= s.end) next.push(s);
        else {
          if (c.start > s.start) next.push({ start: s.start, end: c.start });
          if (c.end < s.end) next.push({ start: c.end, end: s.end });
        }
      }
      pieces = next;
    }
    for (const s of pieces) if (s.end - s.start >= 0.25) bare.push(s);
  }
  bare.sort((a, b) => a.start - b.start);
  // join close pieces into stretches, counting the singing in each
  const groups: Array<Span & { vocal: number }> = [];
  for (const s of bare) {
    const g = groups[groups.length - 1];
    if (g && s.start - g.end <= joinGap && s.end - g.start <= maxSpanSec - 2 * context) {
      g.end = Math.max(g.end, s.end);
      g.vocal += s.end - s.start;
    } else groups.push({ start: s.start, end: s.end, vocal: s.end - s.start });
  }
  return groups
    .filter((g) => g.vocal >= minVocal)
    .sort((a, b) => b.vocal - a.vocal)
    .slice(0, maxSpans)
    .map((g) => ({ start: Math.max(0, g.start - context), end: Math.min(dur, g.end + context) }))
    .sort((a, b) => a.start - b.start);
}

/**
 * Lines heard when a stretch was transcribed again, moved onto the song's timeline and kept only
 * when they sit in the stretch's uncovered middle and are not already in `existing` nearby.
 */
export function linesFromRepair(
  repairLines: ReadonlyArray<RawAlignedLine>,
  span: Span,
  existing: ReadonlyArray<TimedText>,
  durationSec: number,
  context = 3
): RawAlignedLine[] {
  const out: RawAlignedLine[] = [];
  const lo = span.start + (span.start > 0 ? context * 0.5 : 0);
  const hi = span.end - (span.end < durationSec ? context * 0.5 : 0);
  for (const r of repairLines) {
    const text = String(r.text || '').trim();
    const s = Number(r.start) + span.start;
    const e = Number(r.end) + span.start;
    if (!text || !Number.isFinite(s) || !Number.isFinite(e)) continue;
    const mid = (s + e) / 2;
    if (mid < lo || mid > hi) continue;
    const dup = existing.some((x) => Math.abs((x.start + x.end) / 2 - mid) < 4 && wordOverlap(text, x.text) >= 0.7);
    if (dup) continue;
    out.push({
      ...r,
      text,
      start: Math.max(0, s),
      end: Math.min(durationSec, Math.max(s + 0.2, e)),
      words: Array.isArray(r.words)
        ? r.words.map((w) => ({ ...w, start: Number(w.start) + span.start, end: Number(w.end) + span.start }))
        : undefined,
    });
  }
  return out;
}

/**
 * Heard lines the final lines lost: a raw line whose time is not covered by any final line (with
 * `tol` s of slack) and whose words are not in the final lines around it. Returned in time order,
 * ready to add back.
 */
export function droppedHeardLines<T extends TimedText>(finalLines: ReadonlyArray<TimedText>, heard: ReadonlyArray<T>, tol = 0.5): T[] {
  const lost: T[] = [];
  for (const h of heard) {
    if (!h || !String(h.text || '').trim() || !Number.isFinite(h.start) || !Number.isFinite(h.end)) continue;
    const mid = (h.start + h.end) / 2;
    const near = finalLines.filter((f) => f.end + 6 >= h.start && f.start - 6 <= h.end);
    const timeCovered = finalLines.some((f) => f.start - tol <= mid && f.end + tol >= mid);
    const wordsThere = near.length > 0 && wordOverlap(h.text, near.map((f) => f.text).join(' ')) >= 0.6;
    if (!timeCovered && !wordsThere) lost.push(h);
  }
  return lost.sort((a, b) => a.start - b.start);
}

/** Near-duplicate test for lines meeting at a chunk boundary ("I wanna be your" / "I wanna be your lover"). */
export function isBoundaryDuplicate(a: TimedText, b: TimedText): boolean {
  const overlapInTime = Math.min(a.end, b.end) - Math.max(a.start, b.start) > -0.4;
  if (!overlapInTime && Math.abs(a.start - b.start) > 2.5) return false;
  const ab = wordOverlap(a.text, b.text);
  const ba = wordOverlap(b.text, a.text);
  return Math.max(ab, ba) >= 0.8 && Math.min(ab, ba) >= 0.4;
}
