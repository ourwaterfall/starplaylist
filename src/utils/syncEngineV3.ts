/**
 * Lyric sync engine v3 (Dec 2026): the client half of every AI lyrics path (agent sync, import,
 * Re-sync, AI Resync whole song / one line).
 *
 * Why: the post-PR-94 export of the sped-up chorus clip showed every line placed at the ORIGINAL
 * song's tempo (lines 1.7 s, 3 s, 4.5 s late, the last ones squeezed into the clip's final frames
 * or gone). The AI's own times were not the problem: the LRCLIB fit was pinned to the speed the AI
 * said it heard (`playbackSpeed`), and Gemini does not reliably hear that a clip is sped up. One
 * wrong number moved every line. A single source of truth that can be wrong is the failure mode, so
 * v3 never trusts one: it builds several complete candidate timings and lets the audio decide.
 *
 *   1. Candidates: the AI's times located on LRCLIB by their own fit (no speed hint), at the
 *      AI's heard speed, at each common edit speed (0.8x - 1.5x), and without LRCLIB at all. Each is
 *      the full PR-94 pipeline (repair, reconcile against the real lyrics, soft LRCLIB anchors).
 *   2. Audio verdict: every candidate is scored against the vocal-band energy of the upload -
 *      lines should start where the voice comes in after a breath, words should sit on voiced
 *      audio, nothing may be squeezed against the clip end. The data fit wins ties; another
 *      candidate must beat it clearly.
 *   3. Polish: monotonic words, minimum / maximum word durations, no overlapping lines.
 *   4. Report: which candidate won and why, speed, word coverage vs the real lyrics, an audio
 *      agreement score and a confidence (0..1) the UI can show; warnings when a pass looked wrong.
 *
 * Pure and deterministic (no network, no randomness); measured offline by scripts/sync-eval.
 */
import type { LyricLine } from '../types/studio';
import { applyRevealLead, type VocalAnalysis } from './audioRefine';
import { finalizeSyncedLines, type FinalizeResult, type LrclibPayload } from './syncPipeline';
import { fitLrcToClip, parseSyncedLrc, relaxRushedLines, repairAlignedLines, type SyncLine } from './syncCore';
import { alignTokenSequences, tokenSimilarity } from './lyricReconcile';
import { alignExcerpt, placeLrcOnClip, type ExcerptResult } from './excerptAlign';
import { expandRepeatMarks } from './lyricRepeats';

export const ENGINE_VERSION = 'v3';

/** Edit speeds tried when the song's LRC is known (1.0 = original; nightcore / sped-up / slowed). */
export const CANDIDATE_SPEEDS = [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5];

/** The AI's heard speed must beat the AI's own fit by this much audio agreement to replace it. */
export const SWITCH_MARGIN = 0.06;
/** A speed-grid / no-LRC candidate (nothing but the audio speaks for it) needs a clearer win. */
export const GRID_MARGIN = 0.15;
/** ...and only when the base's line starts miss the voice (mean onset rise below this)... */
export const GRID_BASE_MAX_ONSET = 0.12;
/** ...and the candidate's land on it (mean onset rise at least this). */
export const GRID_MIN_ONSET = 0.2;
/** ...unless the candidate's agreement is at least double the base's and this much higher. */
export const GRID_DECISIVE = 0.3;

export interface V3Params {
  rawLines: unknown;
  durationSec: number;
  lrclib?: LrclibPayload | null;
  referenceText?: string | null;
  /** The song's whole official lyrics (plain), used to locate the sung part when no LRC is synced. */
  fullLyrics?: string | null;
  /** Where the clip starts in the song (Shazam's match), when known: places the LRC when the heard words cannot. */
  songSecAtClipStart?: number | null;
  speedHint?: number | null;
  analysis?: VocalAnalysis | null;
  revealLeadMs?: number;
  audioSnap?: boolean;
  previousLines?: Array<Pick<LyricLine, 'id' | 'text'>>;
}

export interface AudioAgreement {
  /** Mean energy rise at line starts (voice coming in after a breath); about -0.1 .. 0.5. */
  lineOnsets: number;
  /** Share of word time that is voiced. */
  voicedWords: number;
  /** Words squeezed under 60 ms (bad sign: lines pushed against each other or the clip end). */
  squeezed: number;
  /** Combined score (higher is better). */
  score: number;
}

export interface V3Report {
  engine: typeof ENGINE_VERSION;
  candidate: string;
  candidates: Array<{ name: string; score: number; speed?: number; anchored: number; plausible?: boolean }>;
  speed?: number;
  /** Share of the final words the AI heard itself (the rest were restored from the real lyrics). */
  heardShare?: number;
  /** The real lyrics were used to restore missing words. */
  reconciled: boolean;
  audio?: AudioAgreement;
  confidence: number;
  warnings: string[];
}

export type V3Result = FinalizeResult & { report: FinalizeResult['report'] & { v3: V3Report } };

const MIN_WORD_SEC = 0.06;
const MAX_WORD_SEC = 4;

function meanEnergy(a: VocalAnalysis, t0: number, t1: number): number {
  const f0 = Math.max(0, Math.floor(t0 / a.hopSec));
  const f1 = Math.min(a.energy.length, Math.ceil(t1 / a.hopSec));
  if (f1 <= f0) return 0;
  let s = 0;
  for (let f = f0; f < f1; f++) s += a.energy[f];
  return s / (f1 - f0);
}

function voicedShare(a: VocalAnalysis, t0: number, t1: number): number {
  const f0 = Math.max(0, Math.floor(t0 / a.hopSec));
  const f1 = Math.min(a.energy.length, Math.ceil(t1 / a.hopSec));
  if (f1 <= f0) return 0;
  let on = 0;
  for (let f = f0; f < f1; f++) if (a.energy[f] >= a.activeThreshold) on++;
  return on / (f1 - f0);
}

/**
 * How well a timing agrees with the audio. Line starts are the strongest evidence: a sung line
 * starts where the voice comes back after a breath, which shows as an energy rise even in a full
 * mix. Words on voiced audio and no squeezed words are weaker tie-breakers.
 */
export function scoreAgainstAudio(lines: Array<{ start: number; end: number; words: Array<{ start: number; end: number }> }>, a: VocalAnalysis, durationSec: number): AudioAgreement {
  let onset = 0;
  let nLines = 0;
  let voiced = 0;
  let wordTime = 0;
  let squeezed = 0;
  let nWords = 0;
  for (const l of lines) {
    if (!l || !Number.isFinite(l.start)) continue;
    const ws = Array.isArray(l.words) ? l.words : [];
    const first = ws.length && Number.isFinite(ws[0].start) ? ws[0].start : l.start;
    if (first > 0.25 && first < durationSec - 0.3) {
      onset += meanEnergy(a, first, first + 0.3) - meanEnergy(a, first - 0.4, first - 0.05);
      nLines++;
    }
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (!Number.isFinite(w.start)) continue;
      nWords++;
      const next = i + 1 < ws.length ? ws[i + 1].start : Math.max(w.end, w.start + 0.25);
      const span = Math.max(0.05, Math.min(Number.isFinite(w.end) && w.end > w.start ? w.end : next, w.start + 1.2) - w.start);
      voiced += voicedShare(a, w.start, w.start + span) * span;
      wordTime += span;
      if (next - w.start < MIN_WORD_SEC) squeezed++;
    }
  }
  const lineOnsets = nLines ? onset / nLines : 0;
  const voicedWords = wordTime > 0 ? voiced / wordTime : 0;
  const sq = nWords ? squeezed / nWords : 0;
  return { lineOnsets, voicedWords, squeezed: sq, score: lineOnsets + 0.25 * voicedWords - 0.8 * sq };
}

/** Monotonic words, min / max durations, no overlapping lines (display stays readable). */
export function polishLines<T extends LyricLine>(input: T[], durationSec: number): T[] {
  // words fired off faster than anyone sings, then a long wait: spread over the free time first
  const lines = relaxRushedLines(input as unknown as Array<T & SyncLine>, durationSec) as T[];
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
  const out: T[] = [];
  let floor = 0;
  for (const l of lines) {
    if (!l || !Array.isArray(l.words)) {
      out.push(l);
      continue;
    }
    const ws = l.words.map((w) => ({ ...w }));
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (!Number.isFinite(w.start)) continue;
      w.start = Math.min(Math.max(w.start, floor), dur);
      floor = w.start;
    }
    // minimum duration: push the following starts (never past the clip end), pull back if they hit it
    for (let i = 1; i < ws.length; i++) if (ws[i].start - ws[i - 1].start < MIN_WORD_SEC) ws[i].start = Math.min(dur, ws[i - 1].start + MIN_WORD_SEC);
    for (let i = ws.length - 1; i >= 1; i--) {
      if (ws[i].start - ws[i - 1].start < MIN_WORD_SEC && ws[i].start >= dur - 1e-6) ws[i - 1].start = Math.max(0, ws[i].start - MIN_WORD_SEC);
    }
    for (let i = 0; i < ws.length; i++) {
      const next = i + 1 < ws.length ? ws[i + 1].start : Number.POSITIVE_INFINITY;
      let e = Number.isFinite(ws[i].end) ? ws[i].end : ws[i].start + 0.3;
      e = Math.min(e, next, ws[i].start + MAX_WORD_SEC, dur);
      ws[i].end = Math.max(e, Math.min(ws[i].start + MIN_WORD_SEC, next, dur));
    }
    // a line starts when its first word is sung: never on screen before the voice
    const start = ws.length && Number.isFinite(ws[0].start) ? ws[0].start : l.start;
    const end = ws.length ? Math.max(ws[ws.length - 1].end, Math.min(l.end, ws[ws.length - 1].start + MAX_WORD_SEC)) : l.end;
    floor = ws.length ? ws[ws.length - 1].start : floor;
    out.push({ ...l, start: Math.max(0, start), end: Math.min(dur, Math.max(end, start + MIN_WORD_SEC)), words: ws });
  }
  // lines never overlap the next line's first word
  for (let i = 0; i + 1 < out.length; i++) {

    const a = out[i];
    const b = out[i + 1];
    if (a && b && Number.isFinite(a.end) && Number.isFinite(b.start) && a.end > b.start && b.start > a.start) {
      out[i] = { ...a, end: b.start, words: a.words.map((w) => (w.end > b.start ? { ...w, end: Math.max(w.start, b.start) } : w)) };
    }
  }
  return out;
}

/**
 * Does a candidate keep the shape of what the AI heard? The AI may follow another tempo (its times
 * stretched around its first line) or be off by a constant, but it does not invent the ORDER and
 * spacing of the lines. A candidate is plausible when its word starts are a straight-line map of
 * the AI's (slope 0.6 - 1.6, Theil-Sen fit) with a small median residual. This stops the speed grid
 * from choosing a timing that happens to land line starts on other energy rises.
 */
export function plausibleVsAi(cand: Array<{ words: Array<{ text: string; start: number }> }>, ai: Array<{ words: Array<{ text: string; start: number }> }>): { ok: boolean; slope: number; residual: number } {
  const o = cand.flatMap((l) => l.words);
  const g = ai.flatMap((l) => l.words);
  if (!o.length || !g.length) return { ok: false, slope: 1, residual: Number.POSITIVE_INFINITY };
  const { ops } = alignTokenSequences(o.map((w) => w.text), g.map((w) => w.text));
  const pts: Array<[number, number]> = [];
  for (const op of ops) if (op.a >= 0 && op.r >= 0 && tokenSimilarity(o[op.a].text, g[op.r].text) > 0) pts.push([g[op.r].start, o[op.a].start]);
  if (pts.length < 3) return { ok: true, slope: 1, residual: 0 };
  const slopes: number[] = [];
  const step = Math.max(1, Math.floor(pts.length / 40));
  for (let i = 0; i < pts.length; i += step) for (let j = i + 1; j < pts.length; j += step) {
    const dx = pts[j][0] - pts[i][0];
    if (dx > 0.3) slopes.push((pts[j][1] - pts[i][1]) / dx);
  }
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : 0;
  };
  const slope = slopes.length ? med(slopes) : 1;
  const icpt = med(pts.map(([x, y]) => y - slope * x));
  const residual = med(pts.map(([x, y]) => Math.abs(y - (icpt + slope * x))));
  // where the AI's first heard word lands: a tempo error stretches times AROUND the start, so the
  // start itself stays put (a whole-clip shift is a wrong LRC match, not a tempo fix)
  const x0 = pts[0][0];
  const shift0 = Math.abs(icpt + slope * x0 - x0);
  return { ok: slope >= 0.6 && slope <= 1.6 && residual <= 0.3 && shift0 <= 0.6, slope, residual };
}

/**
 * Is the speed the AI says it heard consistent with the AI's OWN line times? Both are Gemini's,
 * but the times are far more reliable: the post-PR-94 export failed because a wrong heard speed
 * (1.0 on a 1.27x clip) overrode line times that were right. Returns true when the AI's line starts
 * fit the LRC at the heard scale about as well as at their own best scale.
 */
export function heardSpeedConsistent(aiLines: Array<{ text: string; start: number }>, syncedLrc: string, speed: number): boolean {
  const entries = parseSyncedLrc(syncedLrc);
  const fit = entries.length && aiLines.length ? fitLrcToClip(aiLines, entries) : null;
  if (!fit) return true; // nothing to contradict it
  const pts: Array<[number, number]> = [];
  fit.lineToEntry.forEach((e, i) => {
    if (e >= 0 && entries[e]) pts.push([entries[e].time, aiLines[i].start]);
  });
  if (pts.length < 3) return true;
  const resid = (k: number) => {
    const offs = pts.map(([T, t]) => t - k * T).sort((a, b) => a - b);
    const off = offs[Math.floor(offs.length / 2)];
    const r = pts.map(([T, t]) => Math.abs(t - (off + k * T))).sort((a, b) => a - b);
    return r[Math.floor(r.length / 2)];
  };
  const free = resid(fit.scale);
  const heard = resid(1 / speed);
  return heard <= Math.max(0.35, free * 1.5);
}

/** Share of the final words the AI itself heard (the rest were restored from the real lyrics). */
function heardShareOf(r: FinalizeResult): number | undefined {
  const rec = r.report.reconcile;
  if (!rec || !rec.applied) return undefined;
  const total = r.lines.reduce((n, l) => n + (Array.isArray(l.words) ? l.words.length : 0), 0);
  if (!total) return undefined;
  return Math.max(0, Math.min(1, 1 - rec.wordsAdded / total));
}

/**
 * The v3 finalize: candidates -> audio verdict -> polish -> report. Never throws for bad AI output
 * (an empty result has no lines; callers keep the old lyrics then).
 */
/**
 * Excerpt alignment first (Dec 2026 accuracy overhaul): the heard words are located in the song's
 * official lyrics word by word (every repeat of a section weighed, the heard times checked against
 * the LRC tempo), and the clip gets every official word of the part it sings. Null when the song's
 * lyrics are not known or the heard words cannot be placed in them with confidence.
 */
export function excerptFromLyrics(p: Pick<V3Params, 'rawLines' | 'durationSec' | 'lrclib' | 'referenceText' | 'fullLyrics' | 'analysis' | 'songSecAtClipStart' | 'speedHint'>): ExcerptResult | null {
  try {
    const entries = p.lrclib?.syncedLyrics ? parseSyncedLrc(p.lrclib.syncedLyrics) : [];
    if (entries.some((e) => e.text)) {
      const r = alignExcerpt({ heardLines: p.rawLines, durationSec: p.durationSec, entries, analysis: p.analysis ?? null });
      if (r) return r;
      // the heard words could not be placed (another language model's garble, a chant): Shazam's
      // position of the clip in the song places the synced lines, and the heard words time them
      if (Number.isFinite(p.songSecAtClipStart as number)) {
        const placed = placeLrcOnClip({ entries, durationSec: p.durationSec, songSecAtClipStart: p.songSecAtClipStart, speed: p.speedHint ?? 1 });
        if (placed) {
          const heardOn = alignExcerpt({ heardLines: placed.lines, durationSec: p.durationSec, entries });
          if (heardOn) return { ...heardOn, confidence: Math.min(heardOn.confidence, 0.6) };
        }
      }
    }
    // the whole lyrics first: the alignment finds the sung part itself (a pre-cut part can be the wrong one)
    // repeats a sheet only marks ("(x2)", an empty "[Chorus]") are written out before alignment
    const plain = expandRepeatMarks(String(p.lrclib?.plainLyrics || p.fullLyrics || p.referenceText || ''))
      .split(/\r?\n/)
      .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim())
      .filter((l) => l && !/^\[[^\]]*\]$/.test(l) && !/^\([^)]*\)$/.test(l));
    if (plain.length) return alignExcerpt({ heardLines: p.rawLines, durationSec: p.durationSec, plainLines: plain });
  } catch (err) {
    console.warn('excerpt alignment failed:', err instanceof Error ? err.message : String(err));
  }
  return null;
}

export function finalizeSyncV3(p: V3Params): V3Result {
  const dur = p.durationSec;
  const ex = p.lrclib || p.referenceText || p.fullLyrics ? excerptFromLyrics(p) : null;
  if (ex) {
    const exLines = ex.lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }));
    const r = finalizeSyncedLines({ rawLines: exLines, durationSec: dur, lrclib: null, reconcile: false, analysis: p.analysis ?? null, audioSnap: p.audioSnap, revealLeadMs: 0, previousLines: p.previousLines });
    if (r.lines.length) {
      let lines = polishLines(r.lines as LyricLine[], dur);
      if (p.revealLeadMs) lines = applyRevealLead(lines, p.revealLeadMs, dur);
      const total = lines.reduce((n, l) => n + (Array.isArray(l.words) ? l.words.length : 0), 0);
      const heardShare = total ? Math.min(1, ex.heardWords / total) : undefined;
      const audio = p.analysis ? scoreAgainstAudio(lines, p.analysis, dur) : undefined;
      const warnings: string[] = [];
      if (heardShare !== undefined && heardShare < 0.6) warnings.push(`${Math.round((1 - heardShare) * 100)}% of the words were placed from the official lyrics' timing (the AI did not hear them clearly).`);
      const report: V3Report = {
        engine: ENGINE_VERSION,
        candidate: 'excerpt-align',
        candidates: ex.alternatives.slice(0, 4).map((c, i) => ({ name: i === 0 ? 'excerpt-align' : `excerpt-alt-${i}`, score: Number(c.textScore.toFixed(2)), speed: c.timeTrusted ? Number((1 / c.scale).toFixed(3)) : undefined, anchored: c.pairs.length, plausible: c.timeTrusted })),
        speed: ex.speed,
        heardShare,
        reconciled: true,
        audio,
        confidence: ex.confidence,
        warnings,
      };
      const exResult: V3Result = { lines, report: { ...r.report, lrcScale: ex.candidate.timeTrusted ? ex.candidate.scale : undefined, speed: ex.speed, v3: report } };
      // The excerpt alignment decides the WORDS. The audio-checked candidates below still decide the
      // timing when they found the AI's own times wrong (a speed the audio confirms, not the AI's
      // fit), or when there is no audio to check against (the pre-v3 behaviour) - as long as they end
      // with exactly the same official words. Otherwise the excerpt's timing (the heard times,
      // misheard words included, with the LRC between them) measured closer on the user's clips.
      // The excerpt drops the words whose own time falls past the clip end; the legacy candidates
      // squeeze those into the clip's last frames (clip 1000040070: "...so don't ask me why" at
      // 0.08 s a word). When that tail is the only difference, the legacy timing is kept for the
      // excerpt's words and its squeezed tail words are dropped.
      try {
        const legacy = finalizeSyncLegacy(p);
        const lv3 = legacy.report.v3;
        const exSeq = wordSeq(lines as LyricLine[]);
        const tailCut = Boolean(exSeq) && wordSeq(legacy.lines as LyricLine[]).startsWith(exSeq + ' ');
        if (lv3 && legacy.lines.length && (sameWords(legacy.lines as LyricLine[], lines) || tailCut)) {
          const legacyLines = tailCut ? trimToWords(legacy.lines as LyricLine[], exSeq.split(' ').length) : (legacy.lines as LyricLine[]);
          if (lv3.candidate !== 'ai-fit' && lv3.candidate !== 'none') {
            return { ...legacy, lines: legacyLines, report: { ...legacy.report, v3: { ...lv3, candidate: `${lv3.candidate}+excerpt-words` } } };
          }
          // keep what the audio check found out about the AI's speed claim
          report.warnings.push(...lv3.warnings.filter((w) => /said the audio plays|Timing follows/.test(w)));
        }
      } catch (err) {
        console.warn('sync v3 audio-checked candidates failed:', err instanceof Error ? err.message : String(err));
      }
      return exResult;
    }
  }
  return finalizeSyncLegacy(p);
}

const wordKey = (t: string) => String(t || '').toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^a-z0-9']/g, '');
function wordSeq(lines: LyricLine[]): string {
  return lines
    .flatMap((l) => (Array.isArray(l.words) && l.words.length ? l.words.map((w) => w.text) : String(l.text || '').split(/\s+/)))
    .map(wordKey)
    .filter(Boolean)
    .join(' ');
}
function sameWords(a: LyricLine[], b: LyricLine[]): boolean {
  const x = wordSeq(a);
  return Boolean(x) && x === wordSeq(b);
}
/** The first `keep` words of `lines`; a line cut short ends with its last kept word. */
function trimToWords(lines: LyricLine[], keep: number): LyricLine[] {
  const out: LyricLine[] = [];
  let left = keep;
  for (const l of lines) {
    if (left <= 0) break;
    const ws = Array.isArray(l.words) ? l.words : [];
    if (!ws.length) continue;
    const take = ws.slice(0, left);
    left -= take.length;
    out.push(take.length < ws.length ? { ...l, text: take.map((w) => w.text).join(' '), words: take, end: take[take.length - 1].end } : l);
  }
  return out;
}

/** The pre-overhaul v3 path: the AI's transcript reconciled with the LRC by several timing candidates. */
function finalizeSyncLegacy(p: V3Params): V3Result {
  const dur = p.durationSec;
  const base = { rawLines: p.rawLines, durationSec: dur, referenceText: p.referenceText, analysis: p.analysis ?? null, revealLeadMs: 0, audioSnap: p.audioSnap, previousLines: p.previousLines };
  const hasSynced = Boolean(p.lrclib?.syncedLyrics);
  const hint = p.speedHint && p.speedHint > 0.5 && p.speedHint < 2 ? p.speedHint : null;
  type C = { name: string; r: FinalizeResult; speed?: number };
  const cands: C[] = [];
  const run = (name: string, extra: Partial<Parameters<typeof finalizeSyncedLines>[0]>, speed?: number) => {
    try {
      const r = finalizeSyncedLines({ ...base, lrclib: p.lrclib ?? null, ...extra });
      if (r.lines.length) cands.push({ name, r, speed });
    } catch (err) {
      console.warn(`sync v3 candidate ${name} failed:`, err instanceof Error ? err.message : String(err));
    }
  };
  // the AI's own times, located on LRCLIB by their own fit
  run('ai-fit', { speedHint: null });
  if (hasSynced) {
    if (hint) run(`heard-${hint.toFixed(2)}x`, { speedHint: hint }, hint);
    if (p.analysis) for (const s of CANDIDATE_SPEEDS) run(`speed-${s.toFixed(2)}x`, { speedHint: s }, s);
    // the LRC may be another version / edit of the song: the AI's times with only the plain words
    run('no-lrc', { lrclib: p.lrclib?.plainLyrics ? { plainLyrics: p.lrclib.plainLyrics } : null, referenceText: p.referenceText || p.lrclib?.plainLyrics || null });
  }
  const warnings: string[] = [];
  if (!cands.length) {
    const empty = finalizeSyncedLines({ ...base, lrclib: null, reconcile: false });
    return { ...empty, report: { ...empty.report, v3: { engine: ENGINE_VERSION, candidate: 'none', candidates: [], reconciled: false, confidence: 0, warnings: ['The AI returned no usable timing.'] } } };
  }
  let aiLines: ReturnType<typeof repairAlignedLines>['lines'] = [];
  try {
    aiLines = repairAlignedLines(p.rawLines, dur).lines;
  } catch {
    aiLines = [];
  }
  const scored = cands.map((c) => ({
    ...c,
    audio: p.analysis ? scoreAgainstAudio(c.r.lines, p.analysis, dur) : null,
    shape: c.name === 'ai-fit' || !aiLines.length ? { ok: true, slope: 1, residual: 0 } : plausibleVsAi(c.r.lines, aiLines),
  }));
  // base: the heard speed when the AI's own line times agree with it, else the AI's own fit
  const aiFit = scored.find((c) => c.name === 'ai-fit') ?? scored[0];
  const heard = scored.find((c) => c.name.startsWith('heard-'));
  // "1.0" is what the model answers when it is not sure, so a heard 1.0 that the AI's own line
  // times contradict is dropped; a heard speed-up / slow-down is a deliberate claim and is kept
  // unless the audio says otherwise (below).
  const heardOk = Boolean(
    heard && hint && (Math.abs(hint - 1) > 0.02 || !p.lrclib?.syncedLyrics || !aiLines.length || heardSpeedConsistent(aiLines, p.lrclib.syncedLyrics, hint))
  );
  if (heard && !heardOk) warnings.push(`The AI said the audio plays at ${hint?.toFixed(2)}x, but its own line timing disagrees; its line timing was used.`);
  const ai = heard && heardOk ? heard : aiFit;
  let best = ai;
  if (p.analysis) {
    // the audio can overrule: the other of (heard, own fit) with a small margin, any other
    // candidate (speed grid, no LRC) only with a clear win, and only when it keeps the AI's shape
    for (const c of scored) {
      if (c === ai || !c.shape.ok || !c.audio || !ai.audio) continue;
      const pair = c === aiFit || c === heard;
      // a candidate only the audio speaks for must fix a base whose line starts clearly miss the
      // voice, and land them clearly on it (full-mix energy is noisy: dense backing vocals)
      const decisive = c.audio.score >= 2 * Math.max(0.05, ai.audio.score) && c.audio.score - ai.audio.score >= GRID_DECISIVE;
      if (!pair && !decisive && !(ai.audio.lineOnsets < GRID_BASE_MAX_ONSET && c.audio.lineOnsets >= GRID_MIN_ONSET)) continue;
      const margin = pair ? SWITCH_MARGIN : GRID_MARGIN;
      if (c.audio.score > ai.audio.score + margin && (!best.audio || c === best || c.audio.score > best.audio.score)) best = c;
    }
  }
  if (best !== ai) warnings.push(`Timing follows ${best.name} (the audio agreed better than the AI's own line times).`);
  const lead = p.revealLeadMs ?? 0;
  let lines = polishLines(best.r.lines as LyricLine[], dur);
  if (lead) lines = applyRevealLead(lines, lead, dur);
  const heardShare = heardShareOf(best.r);
  const reconciled = Boolean(best.r.report.reconcile?.applied);
  if (heardShare !== undefined && heardShare < 0.85) warnings.push(`The AI missed ${Math.round((1 - heardShare) * 100)}% of the words; they were restored from the real lyrics.`);
  if (!reconciled && !p.referenceText && !p.lrclib?.plainLyrics && !p.lrclib?.syncedLyrics) warnings.push('The real lyrics were not found, so missing words could not be restored.');
  const audio = best.audio ?? undefined;
  if (audio && audio.lineOnsets < 0.05) warnings.push('Line starts do not line up with the vocals well; check the timing.');
  // confidence: audio agreement (0.35 onset ~ excellent), coverage and squeezing
  const conf = Math.max(
    0,
    Math.min(1, (audio ? Math.min(1, Math.max(0, audio.lineOnsets) / 0.3) * 0.6 + audio.voicedWords * 0.2 - audio.squeezed : 0.5) + (reconciled ? 0.2 : (heardShare ?? 0.75) * 0.2))
  );
  const report: V3Report = {
    engine: ENGINE_VERSION,
    candidate: best.name,
    candidates: scored.map((c) => ({ name: c.name, score: c.audio ? Number(c.audio.score.toFixed(3)) : 0, speed: c.r.report.speed, anchored: c.r.report.lrcAnchoredLines, plausible: c.shape.ok })),
    speed: best.r.report.speed,
    heardShare,
    reconciled,
    audio,
    confidence: Number(conf.toFixed(2)),
    warnings,
  };
  return { lines, report: { ...best.r.report, v3: report } };
}

/**
 * Import / Find & sync with the official lyrics (Dec 2026). The AI's raw lines go straight into the
 * v3 reconcile, which aligns the WHOLE transcript with the official lyrics in order (sound-alike
 * words, words heard in pieces, repeats). The older line-by-line replacement
 * (mergeOfficialIntoTimedLines) matched each AI line to its most similar official line on its own,
 * so a line the AI broke differently could be relabelled as another line ("…far away" became a
 * second "Terranova, so far away" on the user's example clip). It now only runs when the reconcile
 * could not apply (no LRCLIB text and the sheet did not cover the transcript).
 */
export function finalizeWithOfficialLyrics(
  p: V3Params & { officialText?: string | null },
  mergeOfficial: (lines: unknown, officialText: string) => { lines: unknown; corrected: number }
): { result: V3Result; correctedLines: number; path: 'reconcile' | 'line-merge' | 'none' } {
  const official = (p.officialText || '').trim();
  const referenceText = official || p.referenceText || null;
  const direct = finalizeSyncV3({ ...p, referenceText });
  // the official words of the located part, timed: nothing left for the line merge to do
  if (/excerpt/.test(direct.report.v3?.candidate || '')) return { result: direct, correctedLines: 0, path: 'reconcile' };
  if (direct.report.reconcile?.applied || (!official && !p.lrclib?.syncedLyrics && !p.lrclib?.plainLyrics)) {
    return { result: direct, correctedLines: 0, path: direct.report.reconcile?.applied ? 'reconcile' : 'none' };
  }
  if (!official) return { result: direct, correctedLines: 0, path: 'none' };
  const merged = mergeOfficial(p.rawLines, official);
  const viaMerge = finalizeSyncV3({ ...p, rawLines: merged.lines, referenceText });
  return { result: viaMerge.lines.length ? viaMerge : direct, correctedLines: merged.corrected, path: 'line-merge' };
}
