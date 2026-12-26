/**
 * Browser wiring of the Free Review & Fix agent (freeReviewAgent.ts): the clip's vocal energy from
 * the decoded audio, the on-device Whisper model as the listener (optional, downloads once, then
 * offline) and the in-browser precision alignment for changed lines. No key, no server AI.
 */
import { analyzeVocalOnsets, mixToMono } from './audioRefine';
import { runFreeReview, type FreeReviewOutcome } from './freeReviewAgent';
import { localWhisperSupported, transcribeLocally } from './localWhisper';
import { runPrecisionOnBuffer } from './precisionSync';
import type { ReviewEvent } from '../server/lyricsReview';
import type { ReviewLine, ReviewWord } from './lyricsReview';
import type { Span } from './lyricCoverage';

export interface FreeReviewClientRun {
  lines: ReviewLine[];
  audioBuffer: AudioBuffer;
  durationSec: number;
  vocalPhrases?: Span[];
  title?: string;
  artist?: string;
  lrclibId?: number;
  officialLyrics?: string;
  includeLocked?: boolean;
  /** Re-listen to doubtful parts with the on-device Whisper model. */
  listen: boolean;
  signal?: AbortSignal;
  onEvent: (e: ReviewEvent) => void;
}

export async function runFreeReviewClient(run: FreeReviewClientRun): Promise<FreeReviewOutcome> {
  const buf = run.audioBuffer;
  // vocal energy of the clip (the same analysis the sync uses; decimated, so cheap on phones)
  let vocals: ReturnType<typeof analyzeVocalOnsets> | null = null;
  try {
    vocals = analyzeVocalOnsets(mixToMono(buf), buf.sampleRate);
  } catch {
    vocals = null;
  }
  let lastNote = '';
  const listen =
    run.listen && localWhisperSupported()
      ? async (req: { start: number; end: number }): Promise<ReviewWord[]> => {
          const parsed = await transcribeLocally({
            audioBuffer: buf,
            startSec: Math.max(0, req.start),
            endSec: Math.min(run.durationSec, req.end),
            title: run.title,
            artist: run.artist,
            officialLyrics: run.officialLyrics,
            signal: run.signal,
            onProgress: (label) => {
              // one line per stage (the download percentage would flood the log)
              const key = label.replace(/\d+%/, '');
              if (key === lastNote) return;
              lastNote = key;
              run.onEvent({ type: 'log', text: label.replace(/…\s*\d+%$/, '…'), tone: 'info' });
            },
          });
          const off = Math.max(0, req.start);
          return parsed.lines.flatMap((l) => l.words).map((w) => ({ text: w.text, start: w.start + off, end: w.end + off }));
        }
      : undefined;
  return runFreeReview({
    lines: run.lines,
    durationSec: run.durationSec,
    vocals,
    vocalPhrases: run.vocalPhrases,
    officialLyrics: run.officialLyrics,
    title: run.title,
    artist: run.artist,
    lrclibId: run.lrclibId,
    includeLocked: run.includeLocked,
    signal: run.signal,
    onEvent: run.onEvent,
    listen,
    retime: async (lines) => {
      const r = await runPrecisionOnBuffer(buf, lines, 'power', { signal: run.signal });
      return (r?.lines as ReviewLine[] | undefined) ?? null;
    },
  });
}
