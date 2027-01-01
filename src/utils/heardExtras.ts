/**
 * Words heard in the audio that are NOT in the song's official lyrics (2026-12-27, the user: "if a
 * song says 'i love you harvey but it's just a crime' it adds it in there, it doesn't always need to
 * be the song lyrics, like if someone speaks it adds it"). After the official lyrics are pinned, a
 * run of transcribed words that sits clear of every official line is added as its own line, tagged
 * `heard` (the editor shows a small "heard" tag so it can be deleted).
 *
 * Guards against made-up words (the user's pass rule "0 invented words" still holds for silence):
 *   - the words must be confirmed: heard by two transcriptions at the same time (the pipeline's lines
 *     and the raw transcript; text match within 0.6 s), or carry a model confidence >= 0.8;
 *   - at least 4 words in a run, at least 0.5 s away from any official line, inside the clip;
 *   - most of the run is not in the official lyrics (otherwise it is a misheard lyric, not speech);
 *   - the voice is active over the run (vocal analysis), when the analysis is available;
 *   - known transcriber hallucinations ("thank you for watching", "subscribe", music symbols) never.
 * Pure and deterministic.
 */
import { lineTokens, syllableWeight, type TimedWordIn } from './excerptAlign';
import { tokenMatch } from './lyricReconcile';
import { honestWordEnd } from './syncCore';
import type { VocalAnalysis } from './audioRefine';
import { allowedScripts, textFitsScripts } from './lyricLanguage';

export interface ExtraLine {
  text: string;
  start: number;
  end: number;
  words: Array<{ text: string; start: number; end: number }>;
  heard: true;
}

type Word = TimedWordIn & { confidence?: number };

const key = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').replace(/'/g, '');
const HALLUCINATION = /(thank(s| you) for watching|subscribe|like and share|amara\.org|subtitles? by|transcribed by|♪|\[music\]|\(music\)|copyright)/i;

function voiced(a: VocalAnalysis | null | undefined, s: number, e: number): number | null {
  if (!a?.energy || !(a.hopSec > 0)) return null;
  const f0 = Math.max(0, Math.floor(s / a.hopSec));
  const f1 = Math.min(a.energy.length, Math.ceil(e / a.hopSec));
  if (f1 - f0 < 3) return null;
  let v = 0;
  for (let f = f0; f < f1; f++) if (a.energy[f] >= a.activeThreshold) v++;
  return v / (f1 - f0);
}

export function heardExtraLines(p: {
  /** The pinned official lines (clip times). */
  lines: Array<{ start: number; end: number; text: string }>;
  /** Every official word of the song (all lines), to tell speech from misheard lyrics. */
  officialText: string;
  /** Heard words, first source (the pipeline's lines). */
  heardA: Word[];
  /** Heard words, second source (the raw transcript), when there is one. */
  heardB: Word[];
  durationSec: number;
  analysis?: VocalAnalysis | null;
  maxLines?: number;
}): ExtraLine[] {
  const official = new Set(lineTokens(p.officialText).map(key).filter(Boolean));
  const B = p.heardB.map((w) => ({ k: key(w.text), s: w.start }));
  const sameObj = p.heardA === p.heardB;
  const confirmed = (w: Word) => (Number(w.confidence) >= 0.8) || (!sameObj && B.some((b) => b.k === key(w.text) && Math.abs(b.s - w.start) <= 0.6));
  const clear = (s: number, e: number) => p.lines.every((l) => e < l.start - 0.5 || s > l.end + 0.5);
  // runs of consecutive heard words outside the official lines
  const runs: Word[][] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length) runs.push(cur);
    cur = [];
  };
  // (2026-12-28) words in another script than the official lyrics are a mis-detected model's translation
  const allowed = allowedScripts(p.officialText);
  const A = p.heardA.filter((w) => key(w.text) && textFitsScripts(w.text, allowed) && Number.isFinite(w.start) && w.start >= 0 && w.start < p.durationSec - 0.15).sort((a, b) => a.start - b.start);
  for (const w of A) {
    const e = Math.max(w.end, w.start + 0.1);
    if (!clear(w.start, e)) {
      flush();
      continue;
    }
    if (cur.length && w.start - cur[cur.length - 1].end > 1.2) flush();
    cur.push(w);
  }
  flush();
  const out: ExtraLine[] = [];
  for (const run of runs) {
    const text = run.map((w) => w.text).join(' ').trim();
    if (run.length < 4 || HALLUCINATION.test(text)) continue;
    const ks = run.map((w) => key(w.text));
    // a lyric misheard ("raise, love, on" for "rage, love, lust, on fire") is not speech: words that are,
    // or sound like, official words count as lyrics
    const officialList = [...official];
    const isLyric = (k: string) => official.has(k) || (k.length >= 3 && officialList.some((o) => o.length >= 3 && tokenMatch(k, o) >= 0.75));
    const notLyrics = ks.filter((k) => !isLyric(k)).length / ks.length;
    if (notLyrics < 0.6) continue;
    if (run.filter(confirmed).length < Math.ceil(run.length * 0.7)) continue;
    const s = run[0].start;
    const e = Math.min(p.durationSec, Math.max(run[run.length - 1].end, s + 0.3));
    const v = voiced(p.analysis, s, e);
    if (v != null && v < 0.5) continue;
    // no vocal analysis and no model confidence: nothing proves a voice is there
    if (v == null && !run.some((w) => Number.isFinite(w.confidence))) continue;
    // natural pace (no runs faster than ~0.15 s a word): keep the heard times, pushed apart when crammed
    const words = run.map((w) => ({ text: w.text, start: w.start, end: Math.max(w.end, w.start + 0.05) }));
    for (let k = 1; k < words.length; k++) if (words[k].start < words[k - 1].start + 0.16) words[k].start = words[k - 1].start + 0.16;
    // a word lasts until the next one only when they are sung straight on (never stretched across a gap)
    for (let k = 0; k < words.length; k++) {
      const last = k + 1 >= words.length;
      const nextS = last ? Number.POSITIVE_INFINITY : words[k + 1].start;
      const heard = Math.min(p.durationSec, Math.max(words[k].end, words[k].start + 0.1 * syllableWeight(words[k].text) + 0.1));
      words[k].end = Math.min(p.durationSec, Math.max(words[k].start + 0.05, honestWordEnd(words[k].start, heard, nextS, words[k].text, last)));
    }
    if (words[words.length - 1].start >= p.durationSec) continue;
    out.push({ text, start: words[0].start, end: words[words.length - 1].end, words, heard: true });
    if (out.length >= (p.maxLines ?? 4)) break;
  }
  return out;
}
