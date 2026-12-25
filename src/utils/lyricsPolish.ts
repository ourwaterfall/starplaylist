/**
 * One timing + accuracy pass for every lyrics mode (2026-12-24, the user: "improve all of the lyrics
 * generation modes to 5x more effort and accuracy and timing"). Used by Find song + sync and by
 * Improve sync, so both get the same, strongest pipeline for the chosen effort:
 *
 *   1. Deep sync (deepSyncClient.ts): every model the server has a key for votes on every word,
 *      on the mix and on the isolated vocals. Server Gemini word passes per effort: Normal 6,
 *      Powerful 12, Ultra Max 24 (were 0 / 3 / 6 in the import flow); Powerful now also runs the
 *      close-up pass on every line (was skipped on import) and every keyed model on the isolated
 *      vocals; Ultra Max runs all of it in two rounds.
 *   2. Precision sync (precisionSync.ts): every word re-timed on the vocal onsets in the audio
 *      itself. Normal now runs it too (Powerful plan); Ultra Max uses its 13-curve plan.
 *
 * keepWords (verified official lyrics): the words never change, only their timing. Otherwise the
 * deep sync's lyric check / text repair also corrects misheard words.
 * Nothing here throws for a missing key or a failed model: the lines it was given come back.
 */
import type { LyricLine } from '../types/studio';
import { runDeepSync, runDeepSyncUltra } from './deepSyncClient';
import { describePrecision, runPrecisionOnBuffer } from './precisionSync';
import type { SyncEffort } from './syncSettings';

export interface PolishRun {
  lines: LyricLine[];
  audio: Blob;
  audioBuffer?: AudioBuffer | null;
  durationSec: number;
  fileName: string;
  title?: string;
  artist?: string;
  lrclibId?: number;
  /** Official lyrics (only the sung part) for the lyric check when words may change. */
  referenceText?: string | null;
  /** Verified lyrics: timing only, the words stay exactly. */
  keepWords: boolean;
  effort: SyncEffort;
  signal?: AbortSignal;
  onStage?: (label: string, progress: number) => void;
}

export interface PolishOutcome {
  lines: LyricLine[];
  aiChanged: boolean;
  aiSummary: string;
  aiSources: string[];
  audioSummary: string;
}

/** Human name of an effort, as the pickers show it. */
export const EFFORT_TITLE: Record<SyncEffort, string> = { fastest: 'Normal', powerful: 'Powerful', max: 'Ultra Max' };

/** What each effort runs (for the picker's help text and the PR notes). */
export const EFFORT_PLAN: Record<SyncEffort, { geminiPasses: number; closeUp: boolean; rounds: number; precision: 'power' | 'ultra'; vocalModels: string }> = {
  fastest: { geminiPasses: 6, closeUp: false, rounds: 1, precision: 'power', vocalModels: 'Whisper + WhisperX on the isolated vocals' },
  powerful: { geminiPasses: 12, closeUp: true, rounds: 1, precision: 'power', vocalModels: 'every keyed model on the isolated vocals' },
  max: { geminiPasses: 24, closeUp: true, rounds: 2, precision: 'ultra', vocalModels: 'every keyed model (and Gemini) on the isolated vocals' },
};

export async function polishLyrics(run: PolishRun): Promise<PolishOutcome> {
  const say = (l: string, p: number) => run.onStage?.(l, Math.max(0, Math.min(1, p)));
  let lines = run.lines;
  let aiChanged = false;
  let aiSummary = '';
  let aiSources: string[] = [];
  if (lines.length) {
    const args = {
      audio: run.audio,
      audioBuffer: run.audioBuffer,
      durationSec: run.durationSec,
      fileName: run.fileName,
      title: run.title,
      artist: run.artist,
      lrclibId: run.lrclibId,
      referenceText: run.keepWords ? null : run.referenceText || null,
      lines,
      keepWords: run.keepWords,
      signal: run.signal,
      onStage: (l: string, p: number) => say(l, p * 0.62),
    };
    try {
      const outcome =
        run.effort === 'max'
          ? await runDeepSyncUltra({ ...args, effort: 'ultra' })
          : await runDeepSync({ ...args, effort: run.effort === 'powerful' ? 'power' : undefined, skipCloseUp: run.effort === 'fastest' });
      if (outcome.changed && outcome.lines.length) {
        lines = outcome.lines as LyricLine[];
        aiChanged = true;
        aiSummary = outcome.summary;
        aiSources = outcome.sources;
      } else aiSummary = `AI vote skipped (${outcome.summary})`;
    } catch (err) {
      if (run.signal?.aborted) throw err;
      aiSummary = `AI vote skipped (${err instanceof Error ? err.message : 'failed'})`;
    }
  }
  let audioSummary = '';
  if (run.audioBuffer && lines.length) {
    try {
      const prec = await runPrecisionOnBuffer(run.audioBuffer, lines, EFFORT_PLAN[run.effort].precision, {
        signal: run.signal,
        onProgress: (label, p) => say(label, 0.62 + p * 0.36),
      });
      if (prec && prec.lines.length) {
        lines = prec.lines;
        audioSummary = `audio: ${describePrecision(prec.report)}`;
      }
    } catch (err) {
      if (run.signal?.aborted) throw err;
      audioSummary = 'audio: skipped';
    }
  } else if (!run.audioBuffer) audioSummary = 'audio: no decoded audio in this browser';
  return { lines, aiChanged, aiSummary, aiSources, audioSummary };
}
