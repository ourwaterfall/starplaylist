/**
 * Runs "Add missing words" (see missingWords.ts): finds the stretches with singing but no words,
 * has every available model hear each one (/api/fill-missing), keeps the answer the models agree
 * on (on-device Whisper when no server model answers) and merges it into the lyrics.
 */
import { encodeAudioSliceToWav } from './audioExtract';
import { localWhisperSupported, transcribeLocally } from './localWhisper';
import type { Span } from './lyricCoverage';
import { findMissingSpans, heardWordsOf, unfinishedRanges, insertWords, listenWindows, mergeFilledLines, pickBestFill, wordsToAdd, type ExistingLine, type FillLine, type FillWord } from './missingWords';
import { tokenMatch } from './lyricReconcile';
import { appendTranscriptionFlags, providerAuthHeaders } from './providerClient';
import { runPool, PART_STAGGER_MS } from './runPool';
import { guardedLongFetch } from './rateGuard';

export interface AddMissingRun<T extends ExistingLine> {
  lines: T[];
  audioBuffer: AudioBuffer;
  durationSec: number;
  /** Vocal phrases from the audio analysis (energy hints). */
  vocalPhrases: ReadonlyArray<Span> | undefined;
  fileName?: string;
  title?: string;
  artist?: string;
  /** The song's real lyrics when known: the models' words are written in them. */
  officialLyrics?: string;
  language?: string;
  signal?: AbortSignal;
  onStage?: (label: string, progress: number) => void;
  /** At most this many stretches (default 12; gaps mode only). */
  maxSpans?: number;
  /**
   * 'full' (default, 2026-12-23): every model and the lyric agent hear the WHOLE audio in ~40 s
   * windows with the lyrics already there, and every sung word the lyrics lack is added with its
   * heard time. 'gaps': only stretches with singing and no words (needs vocalPhrases).
   */
  mode?: 'full' | 'gaps';
  /** Windows heard at once (default 2). */
  parallel?: number;
  /** Full listen only over these ranges of the audio (default: all of it). */
  ranges?: ReadonlyArray<Span>;
  /** Asks again when a part got no answer (default 0). */
  retries?: number;
  /** test seam */
  fetchImpl?: typeof fetch;
  encode?: (buf: AudioBuffer, from: number, to: number) => Promise<Blob>;
  local?: typeof transcribeLocally | null;
}

export interface AddMissingOutcome<T extends ExistingLine> {
  lines: Array<T | ExistingLine>;
  spans: number;
  wordsAdded: number;
  linesAdded: number;
  models: string[];
  skipped: string[];
}

export async function runAddMissingWords<T extends ExistingLine>(run: AddMissingRun<T>): Promise<AddMissingOutcome<T>> {
  if ((run.mode ?? 'full') === 'full') return runFullListen(run);
  return runGaps(run);
}

/** Full listen (see AddMissingRun.mode). */
async function runFullListen<T extends ExistingLine>(run: AddMissingRun<T>): Promise<AddMissingOutcome<T>> {
  const stage = (l: string, p: number) => run.onStage?.(l, p);
  const windows = (run.ranges?.length ? run.ranges : [{ start: 0, end: run.durationSec }]).flatMap((r) =>
    listenWindows(Math.max(0, r.end - r.start)).map((w) => ({ start: w.start + r.start, end: w.end + r.start, keepFrom: w.keepFrom + r.start, keepTo: w.keepTo + r.start }))
  );
  if (!windows.length || run.durationSec < 0.5) return { lines: run.lines, spans: 0, wordsAdded: 0, linesAdded: 0, models: [], skipped: [] };
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => guardedLongFetch(u, i));
  const encode = run.encode ?? ((b: AudioBuffer, f: number, t: number) => encodeAudioSliceToWav(b, f, t, 16000));
  const local = run.local === undefined ? (localWhisperSupported() ? transcribeLocally : null) : run.local;
  const used = new Set<string>();
  const skipped = new Set<string>();
  let done = 0;
  let maxAnswered = 0;
  stage(`Every model and the lyric agent are listening to the whole song (${windows.length} ${windows.length === 1 ? 'part' : 'parts'})…`, 0.06);
  const perWindow = await runPool(
    windows.map((win) => async () => {
      const shift = (ls: FillLine[]): FillWord[] =>
        heardWordsOf(ls)
          .map((w) => ({ text: w.text, start: w.start + win.start, end: w.end + win.start }))
          .filter((w) => w.start >= win.keepFrom && w.start < win.keepTo && w.start < run.durationSec);
      let answers: Array<{ source: string; words: FillWord[] }> = [];
      for (let attempt = 0; attempt <= (run.retries ?? 0) && !answers.length; attempt++) {
      if (attempt) stage(`Asking again for ${win.start.toFixed(0)}-${win.end.toFixed(0)} s…`, 0.5);
      try {
        const form = new FormData();
        form.append('audio', await encode(run.audioBuffer, win.start, win.end), 'part.wav');
        form.append('mimeType', 'audio/wav');
        form.append('durationSec', String(win.end - win.start));
        form.append('fileName', run.fileName || 'part.wav');
        if (run.title) form.append('titleHint', run.title);
        if (run.artist) form.append('artistHint', run.artist);
        if (run.officialLyrics) form.append('officialLyrics', run.officialLyrics);
        if (run.language) form.append('language', run.language);
        appendTranscriptionFlags(form);
        const inWin = run.lines
          .filter((l) => l.end > win.start && l.start < win.end)
          .map((l) => ({ text: l.text, start: Math.max(0, l.start - win.start), end: Math.max(0, l.end - win.start) }));
        form.append('linesJson', JSON.stringify(inWin));
        const resp = await doFetch('/api/fill-missing', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form, signal: run.signal });
        const data = (await resp.json().catch(() => ({}))) as { results?: Array<{ source: string; lines: FillLine[] }>; skipped?: Array<{ source: string; reason: string }>; error?: string };
        if (data.error) skipped.add(`server: ${data.error.slice(0, 120)}`);
        for (const x of data.skipped || []) skipped.add(`${x.source}: ${x.reason}`);
        answers = (data.results || []).map((r) => ({ source: r.source, words: shift(r.lines || []) })).filter((a) => a.words.length);
      } catch (err) {
        if (run.signal?.aborted) throw err;
        skipped.add(`server: ${err instanceof Error ? err.message.slice(0, 120) : 'failed'}`);
      }
      }
      if (!answers.length && local) {
        try {
          const p = await local({ audioBuffer: run.audioBuffer, startSec: win.start, endSec: win.end, language: run.language, officialLyrics: run.officialLyrics, title: run.title, artist: run.artist, signal: run.signal });
          const ws = shift((p.lines || []) as FillLine[]);
          if (ws.length) answers = [{ source: 'local-whisper', words: ws }];
        } catch (err) {
          if (run.signal?.aborted) throw err;
          skipped.add(`local-whisper: ${err instanceof Error ? err.message.slice(0, 120) : 'failed'}`);
        }
      }
      done++;
      stage(`Heard ${done} of ${windows.length} ${windows.length === 1 ? 'part' : 'parts'}…`, 0.08 + 0.82 * (done / windows.length));
      return answers;
    }),
    Math.max(1, run.parallel ?? 2),
    { staggerMs: PART_STAGGER_MS }
  );
  if (run.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const heard: FillWord[] = [];
  const supportOf = new Map<FillWord, number>();
  for (const r of perWindow) {
    if (r.status !== 'fulfilled' || !r.value.length) continue;
    const answers = r.value;
    maxAnswered = Math.max(maxAnswered, answers.length);
    const best = pickBestFill(answers.map((a) => ({ source: a.source, lines: [{ words: a.words }] })));
    if (!best) continue;
    used.add(best.source);
    const bestWords = answers.find((a) => a.source === best.source)!.words;
    for (const w of bestWords) {
      const support = 1 + answers.filter((a) => a.source !== best.source && a.words.some((x) => Math.abs(x.start - w.start) <= 1.2 && tokenMatch(x.text, w.text) >= 0.6)).length;
      supportOf.set(w, support);
      heard.push(w);
    }
  }
  stage('Adding the missing words in time…', 0.94);
  const add = wordsToAdd(run.lines, heard, (w) => supportOf.get(w) ?? 1, maxAnswered);
  const merged = insertWords(run.lines, add, run.durationSec);
  return { lines: merged.lines, spans: windows.length, wordsAdded: merged.wordsAdded, linesAdded: merged.linesAdded, models: Array.from(used), skipped: Array.from(skipped) };
}

async function runGaps<T extends ExistingLine>(run: AddMissingRun<T>): Promise<AddMissingOutcome<T>> {
  const stage = (l: string, p: number) => run.onStage?.(l, p);
  const spans = findMissingSpans(run.lines, run.vocalPhrases, run.durationSec, run.maxSpans ?? 12);
  if (!spans.length) return { lines: run.lines, spans: 0, wordsAdded: 0, linesAdded: 0, models: [], skipped: [] };
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => guardedLongFetch(u, i));
  const encode = run.encode ?? ((b: AudioBuffer, f: number, t: number) => encodeAudioSliceToWav(b, f, t, 16000));
  const local = run.local === undefined ? (localWhisperSupported() ? transcribeLocally : null) : run.local;
  const used = new Set<string>();
  const skipped = new Set<string>();
  let done = 0;
  stage(`Found ${spans.length} ${spans.length === 1 ? 'stretch' : 'stretches'} with missing words. Every model is listening…`, 0.08);
  const heard = await runPool(
    spans.map((span) => async () => {
      let lines: FillLine[] = [];
      try {
        const form = new FormData();
        form.append('audio', await encode(run.audioBuffer, span.start, span.end), 'part.wav');
        form.append('mimeType', 'audio/wav');
        form.append('fileName', run.fileName || 'part.wav');
        if (run.title) form.append('titleHint', run.title);
        if (run.artist) form.append('artistHint', run.artist);
        if (run.officialLyrics) form.append('officialLyrics', run.officialLyrics);
        if (run.language) form.append('language', run.language);
        appendTranscriptionFlags(form);
        const resp = await doFetch('/api/fill-missing', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form, signal: run.signal });
        const data = (await resp.json().catch(() => ({}))) as { results?: Array<{ source: string; lines: FillLine[] }>; skipped?: Array<{ source: string; reason: string }>; error?: string };
        for (const s of data.skipped || []) skipped.add(`${s.source}: ${s.reason}`);
        const best = pickBestFill(data.results || []);
        if (best) {
          lines = best.lines;
          used.add(best.source);
        }
      } catch (err) {
        if (run.signal?.aborted) throw err;
        skipped.add(`server: ${err instanceof Error ? err.message.slice(0, 120) : 'failed'}`);
      }
      // no server model answered: on-device Whisper (free, no key)
      if (!lines.length && local) {
        try {
          const p = await local({ audioBuffer: run.audioBuffer, startSec: span.start, endSec: span.end, language: run.language, officialLyrics: run.officialLyrics, title: run.title, artist: run.artist, signal: run.signal });
          const best = pickBestFill([{ source: 'local-whisper', lines: (p.lines || []) as FillLine[] }]);
          if (best) {
            lines = best.lines;
            used.add('local-whisper');
          }
        } catch (err) {
          if (run.signal?.aborted) throw err;
          skipped.add(`local-whisper: ${err instanceof Error ? err.message.slice(0, 120) : 'failed'}`);
        }
      }
      done++;
      stage(`Heard ${done} of ${spans.length} ${spans.length === 1 ? 'stretch' : 'stretches'}…`, 0.1 + 0.8 * (done / spans.length));
      // onto the song's timeline; keep what lies in the stretch (its context edges are already covered)
      const lo = span.start + (span.start > 0 ? 0.8 : 0);
      const hi = span.end - (span.end < run.durationSec ? 0.8 : 0);
      return lines
        .map((l) => ({
          text: l.text,
          start: Number(l.start) + span.start,
          end: Number(l.end) + span.start,
          words: (l.words || []).map((w) => ({ text: w.text, start: Number(w.start) + span.start, end: Number(w.end) + span.start })).filter((w) => w.start >= lo && w.start <= hi),
        }))
        .filter((l) => (l.words.length ? true : (l.start + l.end) / 2 >= lo && (l.start + l.end) / 2 <= hi));
    }),
    Math.max(1, Math.min(2, run.parallel ?? 2)),
    { staggerMs: PART_STAGGER_MS }
  );
  if (run.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const all = heard.flatMap((h) => (h.status === 'fulfilled' ? h.value : []));
  stage('Adding the words…', 0.94);
  const merged = mergeFilledLines(run.lines, all, run.durationSec);
  return { lines: merged.lines, spans: spans.length, wordsAdded: merged.wordsAdded, linesAdded: merged.linesAdded, models: Array.from(used), skipped: Array.from(skipped) };
}

/**
 * Finish the lyrics to the end (2026-12-23): when the lyrics stop part-way (or break off for a
 * while) and the audio goes on, every model and the lyric agent hear just those parts (asked twice
 * when one gets no answer) and the words sung there are added with their times. Nothing to finish:
 * null.
 */
export async function finishLyricsToEnd<T extends ExistingLine>(run: Omit<AddMissingRun<T>, 'mode' | 'ranges'>): Promise<AddMissingOutcome<T> | null> {
  const ranges = unfinishedRanges(run.lines, run.durationSec, run.vocalPhrases);
  if (!ranges.length) return null;
  run.onStage?.(`The lyrics stop before the audio ends: listening to ${ranges.length === 1 ? 'that part' : `${ranges.length} parts`} again…`, 0.05);
  return runFullListen({ ...run, ranges, retries: run.retries ?? 1 });
}
