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
import { alignExcerpt, bestTempoFit, heardWordsOf, lineTokens, localAlign, placeLrcOnClip, refLinesFromEntries, refWordsOf, syllableWeight, type TimedWordIn } from './excerptAlign';
import type { VocalAnalysis } from './audioRefine';
import type { ReferenceLyrics } from './songFinder';
import type { LrcEntry } from './syncCore';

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

export type PinHow = 'aligned' | 'shazam-lrc' | 'heard-order-lrc' | 'whole-song-lrc' | 'mashup';

export interface PinResult {
  lines: PinnedLine[];
  how: PinHow;
  /** 0..1 */
  confidence: number;
  /** Official words whose time came from a heard word. */
  heardTimed: number;
  /** The clip's position / speed in the song after refining Shazam's on the heard words (skeleton pins). */
  songSecAtClipStart?: number;
  speed?: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Official lines whose times are known only roughly (LRC line times): every official word that
 * matches a heard word within `maxShift` s of its place takes the heard time; the words between
 * two such anchors are spread by syllables between them.
 */
export function retimeWithHeard(lines: PinnedLine[], heard: TimedWordIn[], maxShift = 2, decaySec = Infinity, withinLine = false, firstWordMaxShift = Infinity): { lines: PinnedLine[]; anchored: number } {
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
    // a line's first word: its LRC time is the human-set line start, heard starts only nudge it
    if (Number.isFinite(firstWordMaxShift) && (p.r === 0 || flat[p.r - 1].li !== flat[p.r].li) && Math.abs(hw.start - ow.start) > firstWordMaxShift) continue;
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
  // `withinLine`: an unheard first word keeps the line's LRC start (its own pseudo-anchor), so words of
  // a held line are not dragged by a syllable-spread guess (e2e Devil In Disguise, 2026-12-27: "Walk"
  // moved 0.5 s early off "like an angel")
  if (withinLine) {
    for (let i = 0; i < flat.length; i++) {
      if (anchor[i] || (i > 0 && flat[i - 1].li === flat[i].li)) continue;
      const before = anchor.slice(0, i).reverse().find((a) => a);
      const after = anchor.slice(i + 1).find((a) => a);
      const t = flat[i].w.start;
      if ((!before || before.s < t - 0.05) && (!after || after.s > t + 0.05)) anchor[i] = { s: t, e: flat[i].w.end };
    }
  }
  // shift between anchors: interpolate the offset (anchor time - LRC time) for the words between
  const idx = anchor.map((a, i) => (a ? i : -1)).filter((i) => i >= 0);
  // offsets against the ORIGINAL (LRC) times: the loop below overwrites starts as it goes, and an
  // anchor read after it was moved used to give offset 0 to every word after it
  const orig = flat.map((x) => x.w.start);
  const offsetAt = (i: number): number => {
    // `withinLine`: only anchors of the word's own line move it (the gap between two lines is the LRC's)
    const prev = [...idx].reverse().find((k) => k <= i && (!withinLine || flat[k].li === flat[i].li));
    const next = idx.find((k) => k >= i && (!withinLine || flat[k].li === flat[i].li));
    if (withinLine && prev === undefined && next === undefined) return 0;
    const off = (k: number) => (anchor[k] as { s: number }).s - orig[k];
    // `decaySec`: a word far from every anchor keeps its own (LRC) time instead of inheriting an offset
    const near = Math.min(prev === undefined ? Infinity : Math.abs(orig[i] - orig[prev]), next === undefined ? Infinity : Math.abs(orig[next] - orig[i]));
    const w = Number.isFinite(decaySec) ? Math.max(0, 1 - near / decaySec) : 1;
    if (prev === undefined) return off(next as number) * w;
    if (next === undefined) return off(prev) * w;
    if (prev === next) return off(prev);
    const t = (orig[i] - orig[prev]) / Math.max(1e-3, orig[next] - orig[prev]);
    return (off(prev) + (off(next) - off(prev)) * Math.max(0, Math.min(1, t))) * w;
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
  // words between two anchors stay in order: when the interpolated times cross an anchor (or each
  // other), they are spread by syllables between the anchors instead (e2e Flashlight, 2026-12-27:
  // "I look around me" came out "I look and around see a me" after sorting by time)
  for (let a = -1; a < idx.length; a++) {
    const i0 = a >= 0 ? idx[a] : -1;
    const i1 = a + 1 < idx.length ? idx[a + 1] : flat.length;
    if (i1 - i0 <= 1) continue;
    const lo = i0 >= 0 ? flat[i0].w.start : -Infinity;
    const hi = i1 < flat.length ? flat[i1].w.start : Infinity;
    let ok = true;
    let prev = lo;
    for (let i = i0 + 1; i < i1; i++) {
      if (!(flat[i].w.start > prev + 0.04) || !(flat[i].w.start < hi - 0.04)) ok = false;
      prev = flat[i].w.start;
    }
    if (ok || i0 < 0 || i1 >= flat.length) continue;
    const from = Math.min(flat[i0].w.end, lo + (hi - lo) * 0.5);
    const wts = flat.slice(i0 + 1, i1).map((x) => syllableWeight(x.w.text));
    const tot = wts.reduce((x, y) => x + y, 0) + syllableWeight(flat[i0].w.text) * 0;
    let acc = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const k = i - i0 - 1;
      const s0 = from + ((hi - from) * acc) / tot;
      acc += wts[k];
      flat[i].w.start = s0;
      flat[i].w.end = from + ((hi - from) * acc) / tot;
    }
  }
  // before the first / after the last anchor the words only shift; keep them on their side of it
  if (idx.length) {
    for (let i = idx[idx.length - 1] + 1; i < flat.length; i++) {
      const prev = flat[i - 1].w;
      if (flat[i].w.start < prev.start + 0.1) {
        const len = Math.max(0.1, flat[i].w.end - flat[i].w.start);
        flat[i].w.start = Math.max(prev.end, prev.start + 0.12);
        flat[i].w.end = flat[i].w.start + len;
      }
    }
    for (let i = idx[0] - 1; i >= 0; i--) {
      const next = flat[i + 1].w;
      if (flat[i].w.start > next.start - 0.1) {
        const len = Math.max(0.1, flat[i].w.end - flat[i].w.start);
        flat[i].w.start = next.start - Math.max(0.12, Math.min(len, 0.3));
        flat[i].w.end = Math.min(next.start, flat[i].w.start + len);
      }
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

/** Share of the synced lines inside the clip (by Shazam's position) that `lines` has, in order; 1 when under 3 lines. */
export function lineAgreement(lines: Array<{ text: string }>, entries: LrcEntry[], songSecAtClipStart: number, speed: number, durationSec: number): number {
  const sp = speed > 0.5 && speed < 2 ? speed : 1;
  const norm = (t: string) => lineTokens(t).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).join(' ');
  const win = entries.filter((e) => e.text.trim() && (e.time - songSecAtClipStart) / sp >= -0.3 && (e.time - songSecAtClipStart) / sp < durationSec - 0.5).map((e) => norm(e.text));
  if (win.length < 3) return 1;
  const got = lines.map((l) => norm(l.text));
  const D = Array.from({ length: win.length + 1 }, () => new Array<number>(got.length + 1).fill(0));
  for (let i = 0; i < win.length; i++) for (let j = 0; j < got.length; j++) D[i + 1][j + 1] = win[i] === got[j] ? D[i][j] + 1 : Math.max(D[i][j + 1], D[i + 1][j]);
  return D[win.length][got.length] / win.length;
}

/**
 * Does the synced LRC cover the whole clip at Shazam's position? (the lyrics going on past its end,
 * at least 2 sung lines inside).
 */
export function lrcCoversClip(entries: LrcEntry[], songSecAtClipStart: number, speed: number, durationSec: number): boolean {
  const sp = speed > 0.5 && speed < 2 ? speed : 1;
  const ct = (t: number) => (t - songSecAtClipStart) / sp;
  const timed = entries.filter((e) => Number.isFinite(e.time));
  if (!timed.length) return false;
  const inside = timed.filter((e) => e.text.trim() && ct(e.time) > -1.5 && ct(e.time) < durationSec - 0.35);
  if (inside.length < 2) return false;
  // the lyrics must go on past the clip (a truncated LRC would leave its end unsung); a clip that starts
  // before the first line is an intro, still covered
  return ct(timed[timed.length - 1].time) >= durationSec - 3;
}

/**
 * The clip's rate refined on the heard words (2026-12-27, remixes / sped-up edits): heard words that
 * match an official line's FIRST word near where Shazam puts that line give (song time, clip time)
 * anchors; a tempo + offset is fitted on them (common edit speeds first). A new speed is kept only when
 * it differs from Shazam's by 3 % or more, fits clearly better, and stays within 2 s of Shazam's
 * position. Otherwise Shazam's position is kept (a fingerprint offset is good to ~0.1 s) and the
 * median lead / lag of the heard line starts is returned as `bias`: the transcriber's own delay
 * (e2e Diamonds remix: every heard line start 0.4 s late), not a reason to move the lyrics.
 */
export function refineShazamPlacement(entries: LrcEntry[], heard: TimedWordIn[], songSecAtClipStart: number, speed: number, durationSec: number): { songSecAtClipStart: number; speed: number; anchors: number; refined: boolean; bias: number; spread?: number } {
  const sp = speed > 0.5 && speed < 2 ? speed : 1;
  const keep = { songSecAtClipStart, speed: sp, anchors: 0, refined: false, bias: 0 };
  const lines = refLinesFromEntries(entries).filter((l) => ((l.time as number) - songSecAtClipStart) / sp > -4 && ((l.time as number) - songSecAtClipStart) / sp < durationSec + 2);
  if (lines.length < 2 || heard.length < 3) return keep;
  const ref = refWordsOf(lines);
  const toClip = (t: number) => (t - songSecAtClipStart) / sp;
  const { pairs } = localAlign(
    heard.map((h) => h.text),
    ref.map((r) => r.text)
  );
  const pts: Array<[number, number]> = [];
  const firstOf = new Set<number>();
  ref.forEach((r, i) => {
    if (i === 0 || ref[i - 1].line !== r.line) firstOf.add(i);
  });
  for (const pr of pairs) {
    if (!firstOf.has(pr.r)) continue;
    const songT = ref[pr.r].t as number;
    const hs = heard[pr.h].start;
    if (Math.abs(hs - toClip(songT)) > 1.5) continue; // another repeat of the same words
    pts.push([songT, hs]);
  }
  if (pts.length < 3) return { ...keep, anchors: pts.length };
  const med = (xs: number[]) => {
    const b = xs.slice().sort((x, y) => x - y);
    const m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  };
  const lags = pts.map(([x, y]) => y - toClip(x));
  const bias = med(lags);
  // how much the heard line starts disagree with the LRC beyond a steady delay (median |lag - bias|)
  const spread = Math.round(med(lags.map((l) => Math.abs(l - bias))) * 1000) / 1000;
  const kept = { ...keep, anchors: pts.length, bias: Math.abs(bias) <= 0.6 ? Math.round(bias * 1000) / 1000 : 0, spread };
  // a tempo needs enough line starts over a long enough stretch (3 points "proved" 1.1x on Devil In Disguise)
  const span = Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0]));
  if (pts.length < 5 || span < 10) return kept;
  const fit = bestTempoFit(pts);
  if (!fit) return kept;
  const newSpeed = 1 / fit.scale;
  if (Math.abs(newSpeed - sp) / sp < 0.03 || !(newSpeed > 0.6 && newSpeed < 1.7)) return kept;
  const at = -fit.offset / fit.scale;
  const shazamRes = med(lags.map((l) => Math.abs(l - bias)));
  if (Math.abs(at - songSecAtClipStart) > 2 || !(fit.residual < shazamRes - 0.08)) return kept;
  return { songSecAtClipStart: Math.round(at * 1000) / 1000, speed: Math.round(newSpeed * 10000) / 10000, anchors: pts.length, refined: true, bias: 0 };
}

/**
 * Heard words whose times were made up rather than heard: most gaps between word starts are the same
 * to 20 ms (an even-spacing fallback; the e2e Diamonds and mashup runs, 2026-12-27, had words every
 * 0.727 s / 1.97 s). Their order is still useful, their times are not.
 */
export function heardTimesSynthetic(heard: TimedWordIn[]): boolean {
  if (heard.length < 8) return false;
  const gaps: number[] = [];
  for (let i = 1; i < heard.length; i++) gaps.push(Math.round((heard[i].start - heard[i - 1].start) * 50) / 50);
  const counts = new Map<number, number>();
  for (const g of gaps) if (g > 0.05) counts.set(g, (counts.get(g) || 0) + 1);
  const top = Math.max(0, ...counts.values());
  return top >= gaps.length * 0.45;
}

/** Share of a line's span where the voice is active (vocal analysis), or null without analysis. */
function voicedShare(a: VocalAnalysis | null | undefined, start: number, end: number): number | null {
  if (!a || !a.energy || !(a.hopSec > 0)) return null;
  const f0 = Math.max(0, Math.floor(start / a.hopSec));
  const f1 = Math.min(a.energy.length, Math.ceil(end / a.hopSec));
  if (f1 - f0 < 5) return null;
  let v = 0;
  for (let f = f0; f < f1; f++) if (a.energy[f] >= a.activeThreshold) v++;
  return v / (f1 - f0);
}

/**
 * Word starts at least `minGap` s apart inside each line (the user's pass rule: no runs faster than
 * ~0.15 s a word), pushed forward, then pulled back from the next line's start when they overrun it.
 * A line too short for its words at that pace is spread evenly over its room instead.
 */
export function paceLines(lines: PinnedLine[], durationSec: number, minGap = 0.16): PinnedLine[] {
  const out = lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }));
  out.forEach((l, i) => {
    const ws = l.words;
    if (ws.length < 2) return;
    const limit = Math.min(i + 1 < out.length ? out[i + 1].start - 0.05 : durationSec, durationSec);
    for (let k = 1; k < ws.length; k++) if (ws[k].start < ws[k - 1].start + minGap) ws[k].start = ws[k - 1].start + minGap;
    // the clip ends mid-line: the words that only fit after its end are not in it (e2e Get Low, 2026-12-27:
    // the last line's 10 words squeezed into 1.3 s, 0.13 s apart)
    if (limit >= durationSec - 1e-6 && ws.length > 2) {
      let keep = ws.length;
      while (keep > 2 && ws[keep - 1].start > durationSec - 0.12) keep--;
      if (keep < ws.length) {
        ws.length = keep;
        l.text = ws.map((w) => w.text).join(' ');
      }
    }
    const over = ws[ws.length - 1].start - (limit - minGap);
    if (over > 0) {
      for (let k = ws.length - 1; k >= 1; k--) {
        const cap = k === ws.length - 1 ? limit - minGap : ws[k + 1].start - minGap;
        if (ws[k].start > cap) ws[k].start = Math.max(ws[0].start + (minGap * k) / 2, cap);
      }
    }
    for (let k = 0; k < ws.length; k++) {
      const next = k + 1 < ws.length ? ws[k + 1].start : Math.max(ws[k].end, ws[k].start + 0.1);
      ws[k].end = Math.max(ws[k].start + 0.05, Math.min(ws[k].end, next));
    }
    l.start = ws[0].start;
    l.end = Math.max(ws[ws.length - 1].end, l.start + 0.2);
  });
  return out;
}

/**
 * Shazam-placed synced lyrics as the line skeleton (2026-12-27, the user's Diamonds remix recording:
 * the heard-word alignment pulled album-chorus lines - "Shining bright…", an extra "We're
 * beautiful…" - into a part that only repeats "Shine bright like a diamond"). The lines are exactly
 * the synced lines Shazam's position covers (rate refined on the heard words); heard words only move
 * each official word onto its heard time (within 1 s). A line no heard word supports, sung over
 * silence by the vocal analysis, is dropped.
 */
export function shazamSkeleton(p: { entries: LrcEntry[]; durationSec: number; songSecAtClipStart: number; speed?: number | null; heard: TimedWordIn[]; analysis?: VocalAnalysis | null }): { lines: PinnedLine[]; anchored: number; dropped: number; refined: boolean; speed: number; songSecAtClipStart: number } | null {
  const dur = p.durationSec;
  const sp = p.speed && p.speed > 0.5 && p.speed < 2 ? p.speed : 1;
  if (!lrcCoversClip(p.entries, p.songSecAtClipStart, sp, dur)) return null;
  const heard0 = heardTimesSynthetic(p.heard) ? [] : p.heard;
  const pos = refineShazamPlacement(p.entries, heard0, p.songSecAtClipStart, sp, dur);
  const placed = placeLrcOnClip({ entries: p.entries, durationSec: dur, songSecAtClipStart: pos.songSecAtClipStart, speed: pos.speed });
  if (!placed || !placed.lines.length) return null;
  // a last line that starts in the clip's final 0.8 s cannot be sung in it: its words would be squeezed
  // or pulled early onto the previous line's heard words (e2e Odetari, 2026-12-27: "I'm heartless, I'm
  // nobody" 0.8 s early in the last second)
  const lastRef = refLinesFromEntries(p.entries)
    .map((l) => ({ key: lineTokens(l.text).join(' ').toLowerCase(), ct: ((l.time as number) - pos.songSecAtClipStart) / pos.speed }))
    .filter((l) => l.ct < dur - 0.35)
    .pop();
  // the mirror at the start: a first line whose synced start is over 0.8 s before the clip was mostly sung
  // before it; it stays only when a heard word of it falls in the clip before the next line (e2e Get Low,
  // 2026-12-27: "Let me see you get low" from -1.5 s squeezed into 0-0.9 s)
  const refCt = refLinesFromEntries(p.entries).map((l) => ({ key: lineTokens(l.text).join(' ').toLowerCase(), text: l.text, ct: ((l.time as number) - pos.songSecAtClipStart) / pos.speed }));
  const firstIdx = refCt.findIndex((l) => l.ct > -1.5);
  const firstRef = firstIdx >= 0 ? refCt[firstIdx] : undefined;
  // with no real heard times (round 3, e2e Get Low with made-up even word times): the LRC alone says how much
  // of that first line falls in the clip, its words taking ~0.28 s a syllable (+0.3 s) up to 85% of the gap
  // to the next line; under 40% of it in the clip and it goes
  const firstMostlyBefore = (() => {
    if (!firstRef || firstRef.ct >= -0.8) return false;
    const next = refCt[firstIdx + 1];
    const syl = lineTokens(firstRef.text).reduce((n, w) => n + syllableWeight(w), 0);
    const len = Math.min(Math.max(0.3, (next ? next.ct - firstRef.ct : 5) * pos.speed) * 0.85, syl * 0.28 + 0.3) / pos.speed;
    return len > 0 && (firstRef.ct + len) / len < 0.4;
  })();
  const nrm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const firstHeard = (l: PinnedLine, until: number) => {
    const toks = new Set(l.words.map((w) => nrm(w.text)));
    return heard0.some((h) => h.start - (pos.bias || 0) < until && toks.has(nrm(h.text)));
  };
  const sk = placed.lines.filter((l, i) => {
    if (i === placed.lines.length - 1 && i > 0 && lastRef && lastRef.ct > dur - 0.8 && lineTokens(l.text).join(' ').toLowerCase() === lastRef.key) return false;
    // (only with real heard times: made-up ones can't say what was sung before the second line)
    if (i === 0 && heard0.length >= 3 && placed.lines.length > 1 && firstRef && firstRef.ct < -0.8 && lineTokens(l.text).join(' ').toLowerCase() === firstRef.key && !firstHeard(l, placed.lines[1].start)) return false;
    if (i === 0 && heard0.length < 3 && placed.lines.length > 1 && firstRef && firstMostlyBefore && lineTokens(l.text).join(' ').toLowerCase() === firstRef.key) return false;
    return true;
  });
  // the clip ends mid-line: that line's words keep the song's pace (the LRC gap to its next line, ~0.28 s a
  // syllable) and the ones past the clip's end are not in it, instead of all of them squeezed into the last
  // second and then pulled early by the review (round 3, e2e Get Low: "Pop that ass, to the left and the
  // right" from 14.89 s in a 15.7 s clip came out at 14.41 s, 8 words 0.16 s apart)
  const lastSk = sk[sk.length - 1];
  if (lastSk && lastSk.words.length >= 2) {
    const key = lineTokens(lastSk.text).join(' ').toLowerCase();
    const ri = refCt.findIndex((l) => l.key === key && Math.abs(l.ct - lastSk.start) < 0.6);
    const next = ri >= 0 ? refCt[ri + 1] : undefined;
    if (ri >= 0 && (!next || next.ct > dur)) {
      const wts = lastSk.words.map((w) => syllableWeight(w.text));
      const tot = wts.reduce((a, b) => a + b, 0);
      const len = Math.min(Math.max(0.3, (next ? next.ct - refCt[ri].ct : 5) * pos.speed) * 0.85, tot * 0.28 + 0.3) / pos.speed;
      // (from the LRC's own start: the placement squeezes a clip-end line earlier to fit all of it)
      const t0 = Math.max(lastSk.start, Math.min(refCt[ri].ct, dur - 0.3));
      if (t0 + len > dur) {
        let acc = 0;
        const words = lastSk.words.map((w, k) => {
          const st = t0 + (len * acc) / tot;
          acc += wts[k];
          return { ...w, start: st, end: t0 + (len * acc) / tot };
        });
        let keep = words.length;
        while (keep > 1 && words[keep - 1].start > dur - 0.12) keep--;
        words.length = keep;
        words[keep - 1].end = Math.min(dur, Math.max(words[keep - 1].end, words[keep - 1].start + 0.2));
        sk[sk.length - 1] = { ...lastSk, words, text: words.map((w) => w.text).join(' '), end: Math.min(dur, words[keep - 1].end) };
      }
    }
  }
  // heard times without the transcriber's steady delay: the official words move only for what differs line to line
  // heard line starts all over the place against Shazam's placement (an AI's instant sync spreading the
  // lines over the clip, e2e Gemini mock 2026-12-27: worst late 0.96 s): the LRC's own timing is better
  const heardUntimed = pos.anchors >= 3 && (pos.spread ?? 0) > 0.45;
  const heard = heardUntimed ? [] : pos.bias ? heard0.map((h) => ({ ...h, start: h.start - pos.bias, end: h.end - pos.bias })) : heard0;
  // line starts stay within 0.35 s of the synced time (e2e Odetari, 2026-12-27: a heard "Rage" 0.44 s
  // after the LRC's line start dragged the line late; worst late 0.40 -> 0.64 s)
  const re = retimeWithHeard(sk, heard, 1.0, 1.5, true, 0.35);
  // which lines a heard word supports
  const lines = re.lines;
  let dropped = 0;
  const kept: PinnedLine[] = [];
  const supported = lines.map((l) => {
    const toks = new Set(l.words.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')));
    return heard.some((h) => h.start >= l.start - 1 && h.start <= l.end + 1 && toks.has(h.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')));
  });
  lines.forEach((l, i) => {
    if (!supported[i] && heard.length >= 6) {
      const v = voicedShare(p.analysis, l.start, Math.max(l.end, l.start + 0.6));
      if (v != null && v < 0.2) {
        dropped++;
        return;
      }
    }
    kept.push(l);
  });
  return { lines: paceLines(kept, dur), anchored: re.anchored, dropped, refined: pos.refined, speed: pos.speed, songSecAtClipStart: pos.songSecAtClipStart };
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
  /** Shazam matched this song (the position is its fingerprint's, not a guess): its synced lines are the skeleton. */
  shazamSure?: boolean;
}): PinResult | null {
  const dur = p.durationSec;
  if (!(dur > 0)) return null;
  const heard = heardWordsOf(p.heardLines).filter((w) => w.start < dur + 0.5);
  const clamp = (ls: PinnedLine[]) =>
    ls
      .map((l) => ({ ...l, words: l.words.filter((w) => w.end > 0 && w.start < dur).map((w) => ({ text: w.text, start: r3(Math.max(0, w.start)), end: r3(Math.min(dur, Math.max(w.start + 0.05, w.end))) })) }))
      .filter((l) => l.words.length)
      .map((l) => ({ ...l, text: l.words.map((w) => w.text).join(' '), start: l.words[0].start, end: Math.min(dur, Math.max(l.words[l.words.length - 1].end, l.words[0].start + 0.2)) }));

  // 0. a sure Shazam match + synced lyrics covering the clip: those lines, timed on the heard words
  if (p.shazamSure && p.ref.entries && Number.isFinite(p.songSecAtClipStart as number)) {
    const sk = shazamSkeleton({ entries: p.ref.entries, durationSec: dur, songSecAtClipStart: p.songSecAtClipStart as number, speed: p.speed, heard, analysis: p.analysis });
    const lines = sk ? clamp(sk.lines) : [];
    if (sk && lines.length) return { lines, how: 'shazam-lrc', confidence: r3(0.8 + Math.min(0.15, sk.anchored / 40)), heardTimed: sk.anchored, songSecAtClipStart: sk.songSecAtClipStart, speed: sk.speed };
  }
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
      // the lines Shazam's position covers must mostly be there, in order: a repeated chant the
      // transcriber merged into the song's usual chorus (e2e Diamonds remix, 2026-12-27: 7x "Shine bright
      // like a diamond" became 3 + "So shine bright tonight") goes to 2. instead
      if (lines.length && p.ref.entries && Number.isFinite(p.songSecAtClipStart as number) && lineAgreement(lines, p.ref.entries, p.songSecAtClipStart as number, p.speed || 1, dur) < 0.6) continue;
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

/**
 * Line starts checked against the synced lyrics placed by Shazam's position (2026-12-27, the
 * user's recording: a repeated "Rage, love, lust, on fire" spread over 8 s, starting 1.6 s early and
 * its last words 3.8 s late). A line more than `maxOff` s away from where the synced lyrics put the
 * same words, or stretched to over 0.9 s a word, is moved to the synced time with a natural pace
 * (never past the next line). Lines that agree are left exactly as they are.
 */
export function anchorLinesToLrc<T extends PinnedLine>(lines: T[], entries: LrcEntry[], songSecAtClipStart: number, speed: number, durationSec: number, maxOff = 1.2): { lines: T[]; moved: number } {
  const sp = speed > 0.5 && speed < 2 ? speed : 1;
  const norm = (t: string) => lineTokens(t).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).join(' ');
  const refs = entries
    .map((e, i) => {
      const next = entries.slice(i + 1).find((x) => x.time > e.time + 0.05);
      return { key: norm(e.text), ct: (e.time - songSecAtClipStart) / sp, nextCt: next ? (next.time - songSecAtClipStart) / sp : null };
    })
    .filter((r) => r.key && r.ct > -1 && r.ct < durationSec);
  const used = new Set<number>();
  let moved = 0;
  const out = lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }));
  for (let i = 0; i < out.length; i++) {
    const l = out[i];
    const key = norm(l.text);
    const stretched = (l.end - l.start) / Math.max(1, l.words.length) > 0.9;
    let best = -1;
    let bestD = Infinity;
    refs.forEach((r, k) => {
      if (used.has(k) || r.key !== key) return;
      const d = Math.abs(r.ct - l.start);
      // a line stretched over a gap can start far from its sung time (the e2e run, 2026-12-27:
      // the 2nd "Rage, love, lust, on fire" started 5.5 s early, spread over 11.5 s): look further
      if (d < bestD && d <= (stretched ? 9 : 5)) {
        bestD = d;
        best = k;
      }
    });
    if (best < 0) continue;
    used.add(best);
    const r = refs[best];
    const perWord = (l.end - l.start) / Math.max(1, l.words.length);
    if (bestD <= maxOff && perWord <= 0.9) continue;
    const syl = l.words.reduce((n, w) => n + syllableWeight(w.text), 0);
    const natural = syl * 0.28 + 0.3;
    const prevEnd = i > 0 ? out[i - 1].end : 0;
    const nextStart = i + 1 < out.length ? out[i + 1].start : durationSec;
    const start = Math.max(prevEnd, Math.max(0, r.ct));
    const roomEnd = Math.min(nextStart - 0.02, r.nextCt ?? durationSec, durationSec);
    const end = Math.min(roomEnd, start + Math.max(natural * 1.15, 0.3 * l.words.length));
    if (end - start < 0.12 * l.words.length) continue;
    const ws = spreadWords(l.words.map((w) => w.text).join(' '), start, end);
    if (ws.length !== l.words.length) continue;
    l.words = l.words.map((w, k) => ({ ...w, start: ws[k].start, end: ws[k].end }));
    l.start = l.words[0].start;
    l.end = l.words[l.words.length - 1].end;
    moved++;
  }
  return { lines: out, moved };
}

/**
 * Where the clip starts in the song, estimated from lines whose words match a synced line (used when
 * Shazam gave no position; user recording "Devil In Disguise", 2026-12-27: no Shazam, and two lines
 * started 1.3-1.8 s early on a held first word). The median of (synced time - line start) over at
 * least 3 matched lines, only when they agree (median absolute deviation under 1.2 s); else null.
 */
export function estimateSongSecAtClipStart(lines: Array<{ text: string; start: number }>, entries: LrcEntry[]): number | null {
  const norm = (t: string) => lineTokens(t).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).join(' ');
  const keyed = entries.map((e) => ({ key: norm(e.text), time: e.time })).filter((e) => e.key);
  // every occurrence of each line votes (2026-12-27: the FIRST occurrence used to be taken, so a clip of
  // the 2nd / last chorus was "estimated" at the first one); the offset most lines agree on wins
  const per: number[][] = [];
  for (const l of lines) {
    const key = norm(l.text);
    if (!key) continue;
    const offs = keyed.filter((e) => e.key === key).map((e) => e.time - l.start);
    if (offs.length) per.push(offs);
  }
  if (per.length < 3) return null;
  const all = [...new Set(per.flat().map((o) => Math.round(o * 10) / 10))];
  let best: { o: number; n: number; spread: number } | null = null;
  for (const o of all) {
    const near = per.map((offs) => offs.reduce((b, x) => (Math.abs(x - o) < Math.abs(b - o) ? x : b), Infinity)).filter((x) => Math.abs(x - o) < 1.2);
    const spread = near.reduce((a, x) => a + Math.abs(x - o), 0);
    // most lines agreeing; then the tighter fit; then the earlier occurrence (stable)
    if (!best || near.length > best.n || (near.length === best.n && spread < best.spread - 1e-6)) best = { o, n: near.length, spread };
  }
  if (!best || best.n < 3 || best.n < per.length * 0.6) return null;
  const med = (a: number[]) => {
    const b = a.slice().sort((x, y) => x - y);
    const m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  };
  // the vote only picks WHICH occurrence of each line; the offset itself is the median over every
  // matched line (as before), so a sung line that drifts a little still counts
  const o0 = best.o;
  const chosen = per.map((offs) => offs.reduce((b, x) => (Math.abs(x - o0) < Math.abs(b - o0) ? x : b), Infinity));
  const m = med(chosen);
  const mad = med(chosen.map((o) => Math.abs(o - m)));
  return mad < 1.2 ? m : null;
}
