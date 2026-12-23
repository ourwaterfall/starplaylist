/**
 * Runs "Add missing words" (see missingWords.ts): finds the stretches with singing but no words,
 * has every available model hear each one (/api/fill-missing), keeps the answer the models agree
 * on (on-device Whisper when no server model answers) and merges it into the lyrics.
 */
import { encodeAudioSliceToWav } from './audioExtract';
import { localWhisperSupported, transcribeLocally } from './localWhisper';
import type { Span } from './lyricCoverage';
import { findMissingSpans, mergeFilledLines, pickBestFill, type ExistingLine, type FillLine } from './missingWords';
import { providerAuthHeaders } from './providerClient';
import { runPool } from './runPool';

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
  /** At most this many stretches (default 12). */
  maxSpans?: number;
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
  const stage = (l: string, p: number) => run.onStage?.(l, p);
  const spans = findMissingSpans(run.lines, run.vocalPhrases, run.durationSec, run.maxSpans ?? 12);
  if (!spans.length) return { lines: run.lines, spans: 0, wordsAdded: 0, linesAdded: 0, models: [], skipped: [] };
  const doFetch = run.fetchImpl ?? ((u: RequestInfo | URL, i?: RequestInit) => fetch(u, i));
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
    3
  );
  if (run.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const all = heard.flatMap((h) => (h.status === 'fulfilled' ? h.value : []));
  stage('Adding the words…', 0.94);
  const merged = mergeFilledLines(run.lines, all, run.durationSec);
  return { lines: merged.lines, spans: spans.length, wordsAdded: merged.wordsAdded, linesAdded: merged.linesAdded, models: Array.from(used), skipped: Array.from(skipped) };
}
