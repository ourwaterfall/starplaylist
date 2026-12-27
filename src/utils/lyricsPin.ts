/**
 * Pin the official lyrics onto a clip (2026-12-27).
 *
 * The exact words come from the reference lyrics (LRCLIB / NetEase / Kugou / QQ / lyrics.ovh /
 * Genius); what the speech models heard is used only for WHEN each word is sung. Order of trust:
 *   1. heard words aligned word-by-word to the reference (excerptAlign: local alignment, every
 *      chorus repeat weighed) - the official words of the part the clip sings, on the heard times;
 *   2. synced lyrics placed by Shazam's position of the clip in the song (and its speed), then each
 *      official word that matches a heard word near its place moves onto the heard time;
 *   3. synced lyrics located by the heard words' order (untimed) and the vocal energy;
 *   4. nothing reliable: null (the caller keeps what it has; showing another verse is worse).
 * Pure and deterministic.
 */
import { alignExcerpt, heardWordsOf, lineTokens, localAlign, placeLrcOnClip, syllableWeight, type TimedWordIn } from './excerptAlign';
import type { VocalAnalysis } from './audioRefine';
import type { ReferenceLyrics } from './songFinder';

export interface PinnedWord {
  text: string;
  start: number;
  end: number;
}
export interface PinnedLine {
  text: string;
  start: number;
  end: number;
  words: PinnedWord[];
}

export type PinHow = 'aligned' | 'shazam-lrc' | 'heard-order-lrc' | 'whole-song-lrc';

export interface PinResult {
  lines: PinnedLine[];
  how: PinHow;
  /** 0..1 */
  confidence: number;
  /** Official words whose time came from a heard word. */
  heardTimed: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Official lines whose times are known only roughly (LRC line times): every official word that
 * matches a heard word within `maxShift` s of its place takes the heard time; the words between
 * two such anchors are spread by syllables between them.
 */
export function retimeWithHeard(lines: PinnedLine[], heard: TimedWordIn[], maxShift = 2): { lines: PinnedLine[]; anchored: number } {
  const flat: Array<{ li: number; w: PinnedWord }> = [];
  lines.forEach((l, li) => l.words.forEach((w) => flat.push({ li, w: { ...w } })));
  if (!flat.length || heard.length < 2) return { lines, anchored: 0 };
  const { pairs } = localAlign(
    heard.map((h) => h.text),
    flat.map((x) => x.w.text)
  );
  const anchor: Array<{ s: number; e: number } | null> = flat.map(() => null);
  let anchored = 0;
  for (const p of pairs) {
    const hw = heard[p.h];
    const ow = flat[p.r].w;
    if (Math.abs(hw.start - ow.start) > maxShift) continue;
    anchor[p.r] = { s: hw.start, e: Math.max(hw.start + 0.08, hw.end) };
    anchored++;
  }
  if (!anchored) return { lines, anchored: 0 };
  // keep anchors monotonic (drop any that go back in time)
  let last = -Infinity;
  for (let i = 0; i < flat.length; i++) {
    const a = anchor[i];
    if (!a) continue;
    if (a.s < last) anchor[i] = null;
    else last = a.s;
  }
  // shift between anchors: interpolate the offset (anchor time - LRC time) for the words between
  const idx = anchor.map((a, i) => (a ? i : -1)).filter((i) => i >= 0);
  const offsetAt = (i: number): number => {
    const prev = [...idx].reverse().find((k) => k <= i);
    const next = idx.find((k) => k >= i);
    const off = (k: number) => (anchor[k] as { s: number }).s - flat[k].w.start;
    if (prev === undefined) return off(next as number);
    if (next === undefined) return off(prev);
    if (prev === next) return off(prev);
    const t = (flat[i].w.start - flat[prev].w.start) / Math.max(1e-3, flat[next].w.start - flat[prev].w.start);
    return off(prev) + (off(next) - off(prev)) * Math.max(0, Math.min(1, t));
  };
  for (let i = 0; i < flat.length; i++) {
    const a = anchor[i];
    if (a) {
      flat[i].w.start = a.s;
      flat[i].w.end = a.e;
    } else {
      const d = offsetAt(i);
      const len = flat[i].w.end - flat[i].w.start;
      flat[i].w.start += d;
      flat[i].w.end = flat[i].w.start + len;
    }
  }
  const out = lines.map((l) => ({ ...l, words: [] as PinnedWord[] }));
  for (const x of flat) out[x.li].words.push(x.w);
  for (const l of out) {
    if (!l.words.length) continue;
    l.start = l.words[0].start;
    l.end = Math.max(l.start + 0.2, l.words[l.words.length - 1].end);
  }
  return { lines: out.filter((l) => l.words.length), anchored };
}

/** Words of a line spread evenly (by syllables) over [start, end]. */
export function spreadWords(text: string, start: number, end: number): PinnedWord[] {
  const toks = lineTokens(text);
  if (!toks.length) return [];
  const wts = toks.map(syllableWeight);
  const tot = wts.reduce((a, b) => a + b, 0);
  const span = Math.max(0.1, end - start);
  let acc = 0;
  return toks.map((t, k) => {
    const s = start + (span * acc) / tot;
    acc += wts[k];
    return { text: t, start: r3(s), end: r3(start + (span * acc) / tot) };
  });
}

export function pinReferenceLyrics(p: {
  heardLines: unknown;
  durationSec: number;
  ref: Pick<ReferenceLyrics, 'entries' | 'plain'>;
  songSecAtClipStart?: number | null;
  speed?: number | null;
  analysis?: VocalAnalysis | null;
  /** Words heard while finding the song, untimed (used when no timed words exist). */
  heardText?: string | null;
}): PinResult | null {
  const dur = p.durationSec;
  if (!(dur > 0)) return null;
  const heard = heardWordsOf(p.heardLines).filter((w) => w.start < dur + 0.5);
  const clamp = (ls: PinnedLine[]) =>
    ls
      .map((l) => ({ ...l, words: l.words.filter((w) => w.end > 0 && w.start < dur).map((w) => ({ text: w.text, start: r3(Math.max(0, w.start)), end: r3(Math.min(dur, Math.max(w.start + 0.05, w.end))) })) }))
      .filter((l) => l.words.length)
      .map((l) => ({ ...l, text: l.words.map((w) => w.text).join(' '), start: l.words[0].start, end: Math.min(dur, Math.max(l.words[l.words.length - 1].end, l.words[0].start + 0.2)) }));

  // 1. heard words aligned to the reference words
  if (heard.length >= 3) {
    const tries: Array<{ entries?: typeof p.ref.entries; plainLines?: string[] }> = [];
    if (p.ref.entries) tries.push({ entries: p.ref.entries });
    if (p.ref.plain.length) tries.push({ plainLines: p.ref.plain });
    for (const t of tries) {
      const r = alignExcerpt({ heardLines: p.heardLines, durationSec: dur, entries: t.entries || null, plainLines: t.plainLines || null, analysis: p.analysis || null });
      if (!r || r.confidence < 0.4) continue;
      // a Shazam position that disagrees by a whole section means the wrong repeat was picked: let 2. decide
      if (Number.isFinite(p.songSecAtClipStart as number) && r.candidate.timeTrusted && t.entries) {
        const clipStartInSong = -r.candidate.offset / r.candidate.scale;
        if (Math.abs(clipStartInSong - (p.songSecAtClipStart as number)) > 6) continue;
      }
      const lines = clamp(r.lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) })));
      if (lines.length) return { lines, how: 'aligned', confidence: r.confidence, heardTimed: r.heardWords };
    }
  }
  // 2./3. synced lyrics placed on the clip, then re-timed on the heard words
  if (p.ref.entries) {
    const placed = placeLrcOnClip({
      entries: p.ref.entries,
      durationSec: dur,
      songSecAtClipStart: p.songSecAtClipStart ?? null,
      speed: p.speed ?? null,
      heardText: p.heardText || heard.map((w) => w.text).join(' ') || null,
      analysis: p.analysis || null,
    });
    if (placed && placed.how !== 'whole-song' && placed.lines.length) {
      const re = retimeWithHeard(placed.lines, heard);
      const lines = clamp(re.lines);
      if (lines.length) {
        const conf = placed.how === 'shazam' ? 0.75 + Math.min(0.2, re.anchored / 40) : 0.5 + Math.min(0.2, re.anchored / 40);
        return { lines, how: placed.how === 'shazam' ? 'shazam-lrc' : 'heard-order-lrc', confidence: r3(conf), heardTimed: re.anchored };
      }
    }
    if (placed && placed.how === 'whole-song') {
      const re = retimeWithHeard(placed.lines, heard);
      const lines = clamp(re.lines);
      if (lines.length) return { lines, how: 'whole-song-lrc', confidence: 0.6, heardTimed: re.anchored };
    }
  }
  return null;
}
