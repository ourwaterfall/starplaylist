/**
 * Deep sync, browser side (Dec 2026): one flow for the Improve sync button AND every import.
 *
 *   1. Vocal focus: a vocals-forward 16 kHz copy of the audio (vocalFocus.ts) and its vocal onsets.
 *   2. Gather (/api/improve-sync stage=gather): every timing model the server (or the user's own
 *      saved keys) can run, on the mix and on the vocal-focus copy, plus the official lyrics.
 *   3. First vote (deepSyncLines: lyric check + timing consensus + weak-word onset snap).
 *   4. Close-up (stage=closeup): Gemini re-times each line on a short window where the vote put it.
 *   5. Final vote with every source.
 *
 * Nothing here throws for a missing key: sources that cannot run are listed in `skipped`, and when
 * no source answers the caller keeps its lines (`changed: false`).
 */
import type { LyricLine } from '../types/studio';
import { analyzeVocalOnsets, type VocalOnset } from './audioRefine';
import { deepSyncLines, describeDeepSync, type DeepReference, type DeepSyncReport } from './deepSync';
import { describeImprove, type ImproveLine, type SyncCandidate } from './improveSync';
import { providerAuthHeaders } from './providerClient';
import { isNetworkFetchError, isRetryableHttpStatus } from './transcriptionPlan';
import { encodeMonoWav, vocalFocus } from './vocalFocus';

export interface FocusAudio {
  wav: Blob;
  onsets: VocalOnset[];
  centreShare: number;
}

/** The vocal-focus copy of a decoded track (null when it cannot be made, e.g. no audio). */
export function makeFocusAudio(buffer: { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array } | null | undefined): FocusAudio | null {
  try {
    if (!buffer || !buffer.numberOfChannels) return null;
    const chans: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) chans.push(buffer.getChannelData(c));
    const r = vocalFocus(chans, buffer.sampleRate);
    if (!r.samples.length) return null;
    const onsets = analyzeVocalOnsets(r.samples, r.sampleRate).onsets;
    const bytes = encodeMonoWav(r.samples, r.sampleRate);
    return { wav: new Blob([bytes], { type: 'audio/wav' }), onsets, centreShare: r.centreShare };
  } catch {
    return null;
  }
}

export interface DeepSyncRun<T extends ImproveLine> {
  /** The track as uploaded for transcription (WAV / original). */
  audio: Blob;
  /** Decoded audio (for the vocal-focus copy); optional. */
  audioBuffer?: { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array } | null;
  durationSec: number;
  fileName: string;
  title?: string;
  artist?: string;
  lrclibId?: number;
  /** Official lyrics the client already has (verified sheet); LRCLIB comes from the server. */
  referenceText?: string | null;
  lrclib?: DeepReference['lrclib'];
  lines: T[];
  onStage?: (label: string, progress: number) => void;
  signal?: AbortSignal;
  /** Skip the Gemini close-up pass (faster; used on import). */
  skipCloseUp?: boolean;
}

export interface DeepSyncOutcome {
  changed: boolean;
  lines: Array<LyricLine | ImproveLine>;
  report: DeepSyncReport | null;
  sources: string[];
  skipped: Array<{ source: string; reason: string }>;
  summary: string;
}

type GatherPayload = { error?: string; candidates?: SyncCandidate[]; skipped?: Array<{ source: string; reason: string }>; reference?: { syncedLyrics?: string | null; plainLyrics?: string | null } | null };

async function postImprove(form: FormData, label: string, signal?: AbortSignal, onRetry?: (n: number) => void): Promise<GatherPayload> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch('/api/improve-sync', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form, signal });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) throw new Error('Your session returned a web page instead of the sync API. Please refresh and try again.');
      const payload = (await resp.json().catch(() => ({}))) as GatherPayload;
      if (!resp.ok) {
        if (isRetryableHttpStatus(resp.status) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
          continue;
        }
        throw new Error(payload.error || `${label} failed (HTTP ${resp.status}).`);
      }
      return payload;
    } catch (err) {
      if (signal?.aborted) throw err;
      if (isNetworkFetchError(err) && attempt < 2) {
        onRetry?.(attempt + 2);
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return {};
}

const toJson = (ls: ImproveLine[]) =>
  JSON.stringify(ls.map((l) => ({ text: l.text, start: l.start, end: l.end, locked: Boolean(l.locked), words: (l.words || []).map((w) => ({ text: w.text, start: w.start, end: w.end })) })));

export async function runDeepSync<T extends ImproveLine>(run: DeepSyncRun<T>): Promise<DeepSyncOutcome> {
  const stage = (label: string, p: number) => run.onStage?.(label, p);
  const none = (summary: string, skipped: DeepSyncOutcome['skipped'] = []): DeepSyncOutcome => ({ changed: false, lines: run.lines, report: null, sources: [], skipped, summary });
  if (!run.lines.length) return none('no lyrics');
  stage('Isolating the vocals…', 0.06);
  const focus = makeFocusAudio(run.audioBuffer);
  const base = () => {
    const form = new FormData();
    form.append('audio', run.audio, 'track.wav');
    form.append('mimeType', run.audio.type || 'audio/wav');
    form.append('durationSec', String(run.durationSec));
    form.append('fileName', run.fileName || 'track.wav');
    if (run.title && !/^untitled track$/i.test(run.title)) form.append('titleHint', run.title);
    if (run.artist && !/^unknown artist$/i.test(run.artist)) form.append('artistHint', run.artist);
    if (run.lrclibId) form.append('lrclibId', String(run.lrclibId));
    return form;
  };
  stage('Listening with every model at once…', 0.1);
  const g = base();
  g.append('stage', 'gather');
  g.append('linesJson', toJson(run.lines));
  if (focus) g.append('vocalAudio', focus.wav, 'vocals.wav');
  const gathered = await postImprove(g, 'Improve sync', run.signal, (n) => stage(`Reconnecting (${n}/3)…`, 0.2));
  const candidates = (gathered.candidates || []).filter((c) => Array.isArray(c.words) && c.words.length > 0);
  const skipped = gathered.skipped || [];
  if (!candidates.length) return none(`no timing source answered${skipped.length ? ` (${skipped.map((x) => `${x.source}: ${x.reason}`).join('; ')})` : ''}`, skipped);
  const reference: DeepReference = {
    lrclib: gathered.reference || run.lrclib || null,
    referenceText: run.referenceText || null,
  };
  const hasRef = Boolean(reference.lrclib?.syncedLyrics || reference.lrclib?.plainLyrics || reference.referenceText);
  stage(`Voting across ${candidates.length} timings…`, 0.58);
  const first = deepSyncLines({ lines: run.lines, candidates, durationSec: run.durationSec, reference: hasRef ? reference : null, onsets: focus?.onsets ?? null });
  let all = candidates;
  if (!run.skipCloseUp) {
    stage('Close-up pass on every line…', 0.66);
    const c = base();
    c.append('stage', 'closeup');
    c.append('linesJson', toJson(first.lines as ImproveLine[]));
    const close = await postImprove(c, 'Improve sync close-up', run.signal).catch(() => ({ candidates: [] as SyncCandidate[] }));
    all = [...candidates, ...((close.candidates || []) as SyncCandidate[]).filter((x) => x.words?.length)];
  }
  stage('Final vote and polish…', 0.92);
  // the lyric check already ran: the final vote times the checked lines with every source
  const final = all.length > candidates.length ? deepSyncLines({ lines: first.lines as ImproveLine[], candidates: all, durationSec: run.durationSec, reference: null, onsets: focus?.onsets ?? null, fixWords: false }) : first;
  const report: DeepSyncReport = { ...final.report, lyricCheck: first.report.lyricCheck };
  const sources = Array.from(new Set(all.map((x) => x.source)));
  const extra = describeDeepSync(report);
  return {
    changed: true,
    lines: final.lines,
    report,
    sources,
    skipped,
    summary: [describeImprove(report.timing), extra].filter(Boolean).join(' · '),
  };
}
