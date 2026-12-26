/**
 * Browser side of the no-Gemini lyric transcription (2026-12-26): runs the Whisper ladder
 * (sttLadder.ts) over one stretch of the decoded song, with the song's official lyrics as each
 * window's prompt once they are known to be this song (verified by the song search, or ≥ 60 % of
 * the first heard words match them; a song found by searching LRCLIB with the first heard lines
 * passes the same check). Answers in the shape the import pipeline's parts use: line / word times
 * in seconds from the stretch start.
 */
import { alignOfficialToHeard, parseLrcText, type RescueLine } from './transcribeRescue.ts';
import { transcriptToParsed, type ModelTranscript } from './transcriptionModels.ts';
import {
  buildWindowPrompt,
  cloudflareProvider,
  groqServerProvider,
  ovhProvider,
  planSttWindows,
  resolveSttWorkerUrl,
  runSttLadder,
  STT_PROVIDER_LABEL,
  type FetchFn,
  type LadderResult,
  type OfficialLyricsRef,
  type SttProvider,
} from './sttLadder.ts';

export interface OfficialCandidate {
  title?: string;
  artist?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  songDurationSec?: number | null;
}

/** Official lyrics → the prompt reference (synced entries, plain lines). */
export function officialRef(c: OfficialCandidate | null | undefined): OfficialLyricsRef | null {
  if (!c) return null;
  const synced = c.syncedLyrics ? parseLrcText(c.syncedLyrics).filter((e) => e.text.trim()) : [];
  const plain = String(c.plainLyrics || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim())
    .filter((l) => l && !/^\[.*\]$/.test(l));
  if (!synced.length && !plain.length) return null;
  return { synced: synced.length ? synced : null, plainLines: plain.length ? plain : synced.map((e) => e.text), songDurationSec: c.songDurationSec ?? null };
}

export function officialText(ref: OfficialLyricsRef | null): string {
  return (ref?.plainLines || ref?.synced?.map((e) => e.text) || []).join('\n');
}

/** Does what was heard sing these lyrics? (the ≥ 60 % word-match guard, local alignment) */
export function heardMatchesOfficial(heard: ModelTranscript, ref: OfficialLyricsRef | null, durationSec: number): boolean {
  if (!ref || heard.words.length < 6) return false;
  const lines: RescueLine[] = [{ text: heard.words.map((w) => w.text).join(' '), start: heard.words[0].start, end: heard.words[heard.words.length - 1].end, words: heard.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }];
  return alignOfficialToHeard(lines, ref.plainLines || [], Math.max(durationSec, lines[0].end + 1), { minMatch: 0.6 }) !== null;
}

export interface StretchResult {
  parsed: ReturnType<typeof transcriptToParsed>;
  ladder: LadderResult;
  providerLabel: string;
  /** Official lyrics used as prompts / line cuts (verified, matched, or found on LRCLIB). */
  official: OfficialCandidate | null;
}

/** The providers in ladder order: Cloudflare (when deployed), OVH, Groq (server key), on-device. */
export function buildBrowserProviders(opts: {
  fetchFn: FetchFn;
  workerUrl: string;
  groqAvailable: boolean;
  authHeaders?: () => Promise<Record<string, string>>;
  local?: SttProvider | null;
}): SttProvider[] {
  const out: SttProvider[] = [];
  if (opts.workerUrl) out.push(cloudflareProvider({ url: opts.workerUrl, fetchFn: opts.fetchFn }));
  out.push(ovhProvider({ fetchFn: opts.fetchFn }));
  if (opts.groqAvailable) out.push(groqServerProvider({ fetchFn: opts.fetchFn, headers: opts.authHeaders }));
  if (opts.local) out.push(opts.local);
  return out;
}

/** The Worker URL for this page (VITE_STT_WORKER_URL, the constant, or the same-origin route). */
export function browserWorkerUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  return resolveSttWorkerUrl(env?.VITE_STT_WORKER_URL, host);
}

export async function transcribeStretchWithWhisper(p: {
  /** The stretch [startSec, endSec] of the song (seconds). */
  startSec: number;
  endSec: number;
  providers: SttProvider[];
  prepareAudio: (absStart: number, absEnd: number) => Promise<Blob>;
  language?: string;
  title?: string;
  artist?: string;
  /** Lyrics already checked to be this song (user's, or a verified song search). */
  verified?: OfficialCandidate | null;
  /** Lyrics of a guessed song: used only once the heard words match them. */
  candidate?: OfficialCandidate | null;
  /** One LRCLIB search by the first heard words (returns a few tracks). */
  searchByLyrics?: (text: string) => Promise<OfficialCandidate[]>;
  signal?: AbortSignal;
  onLabel?: (l: string) => void;
}): Promise<StretchResult> {
  const dur = Math.max(0.5, p.endSec - p.startSec);
  const windows = planSttWindows(dur, 30, 2.5);
  let active: OfficialCandidate | null = p.verified || null;
  let activeRef = officialRef(active);
  let candidates: OfficialCandidate[] = p.candidate ? [p.candidate] : [];
  let searched = !p.searchByLyrics;
  const ladder = await runSttLadder({
    windows,
    providers: p.providers,
    language: p.language,
    signal: p.signal,
    onLabel: p.onLabel,
    prepareWindow: async (w) => ({ audio: await p.prepareAudio(p.startSec + w.start, p.startSec + w.end), mime: 'audio/wav' }),
    promptFor: (w, heard) => buildWindowPrompt({ title: active?.title || p.title, artist: active?.artist || p.artist, official: activeRef, window: w, durationSec: dur, previousText: heard }),
    onWindowDone: async (_w, t, _by, heardSoFar) => {
      if (activeRef || !t) return;
      const words = heardSoFar.split(/\s+/).filter(Boolean);
      if (words.length < 8) return;
      const heardT: ModelTranscript = { model: 'heard', text: heardSoFar, words: words.map((x, i) => ({ text: x, start: i * 0.4, end: i * 0.4 + 0.35 })), segments: [] };
      if (!searched && candidates.every((c) => !heardMatchesOfficial(heardT, officialRef(c), dur))) {
        searched = true;
        const found = await p.searchByLyrics!(words.slice(0, 14).join(' ')).catch(() => [] as OfficialCandidate[]);
        candidates = [...candidates, ...found.slice(0, 5)];
      }
      const hit = candidates.find((c) => heardMatchesOfficial(heardT, officialRef(c), dur));
      if (hit) {
        active = hit;
        activeRef = officialRef(hit);
        p.onLabel?.(`Song recognised${hit.title ? `: ${hit.title}` : ''} - using its lyrics as Whisper's guide`);
      }
    },
  });
  const parsed = transcriptToParsed(ladder.transcript, { officialLyrics: officialText(activeRef), title: active?.title || p.title || '', artist: active?.artist || p.artist || '' });
  parsed.syncMeta = { ...parsed.syncMeta, transcriptionModel: ladder.transcript.model, sttProvider: ladder.provider, sttWordsBy: ladder.wordsBy, sttFailedWindows: ladder.failedWindows } as typeof parsed.syncMeta;
  return { parsed, ladder, providerLabel: ladder.providerLabel || (ladder.provider ? STT_PROVIDER_LABEL[ladder.provider] : ''), official: active };
}
