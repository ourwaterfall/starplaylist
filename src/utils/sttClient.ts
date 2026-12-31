/**
 * Browser side of the no-Gemini lyric transcription (2026-12-26): runs the Whisper ladder
 * (sttLadder.ts) over one stretch of the decoded song, with the song's official lyrics as each
 * window's prompt once they are known to be this song (verified by the song search, or ≥ 60 % of
 * the first heard words match them; a song found by searching LRCLIB with the first heard lines
 * passes the same check). Answers in the shape the import pipeline's parts use: line / word times
 * in seconds from the stretch start.
 */
import { isKeylessSttId } from './keylessStt.ts';
import { keylessServerAdapter } from './keylessSttClient.ts';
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
  STT_PROXY_ROUTE,
  workerFetch,
  type FetchFn,
  type LadderResult,
  type OfficialLyricsRef,
  type SttProvider,
} from './sttLadder.ts';
import { cloudflareAdapter, isolateVocals, ovhAdapter, serverAdapter, spaceAdapter, SPACE_SPECS, type AsrAdapter } from './sttAdapters.ts';
import { runSttEnsemble, type EnsembleRunResult } from './sttRun.ts';
import { focusOfficialLines, heardCoverage } from './lyricsSources.ts';
import { isSourceOn, orderedAsr, SOURCE_BY_ID, sourceStatus, type AsrProviderId, type FreeSourcePrefs, type StatusContext } from './sttProviders.ts';

export interface OfficialCandidate {
  title?: string;
  artist?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  songDurationSec?: number | null;
  /** Where the clip starts in the original song (e.g. Shazam match offset), when known. */
  songSecAtClipStart?: number | null;
  /** Playback speed of the clip relative to the original song (e.g. 1.25 for sped-up). */
  speedHint?: number | null;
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
  return {
    synced: synced.length ? synced : null,
    plainLines: plain.length ? plain : synced.map((e) => e.text),
    songDurationSec: c.songDurationSec ?? null,
    songSecAtClipStart: c.songSecAtClipStart ?? null,
    speedHint: c.speedHint ?? null,
  };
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
  ladder: LadderResult | EnsembleRunResult;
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
  if (opts.workerUrl) out.push(cloudflareProvider({ url: opts.workerUrl, fetchFn: workerFetch(opts.fetchFn, directWorkerUrl()) }));
  out.push(ovhProvider({ fetchFn: opts.fetchFn }));
  if (opts.groqAvailable) out.push(groqServerProvider({ fetchFn: opts.fetchFn, headers: opts.authHeaders }));
  if (opts.local) out.push(opts.local);
  return out;
}

/**
 * The ensemble's adapters in the user's order (Models list): only sources that are on and can run
 * here (keys set, Gemini allowed, the Worker serving the model). The on-device model is passed in.
 */
export function buildEnsembleAdapters(opts: {
  prefs: FreeSourcePrefs;
  ctx: StatusContext;
  fetchFn: FetchFn;
  workerUrl: string;
  geminiAllowed: boolean;
  authHeaders?: () => Promise<Record<string, string>>;
  local?: SttProvider | null;
}): AsrAdapter[] {
  const out: AsrAdapter[] = [];
  for (const id of orderedAsr(opts.prefs)) {
    const info = SOURCE_BY_ID[id];
    if (!info || !isSourceOn(opts.prefs, id)) continue;
    const st = sourceStatus(info, opts.prefs, { ...opts.ctx, coolUntil: {}, busy: undefined });
    if (st === 'needs-key' || st === 'needs-redeploy' || st === 'off') continue;
    const a = buildOne(id, opts);
    if (a) out.push(a);
  }
  return out;
}

function buildOne(id: AsrProviderId, opts: Parameters<typeof buildEnsembleAdapters>[0]): AsrAdapter | null {
  if (id === 'gemini') return opts.geminiAllowed ? serverAdapter('gemini', { fetchFn: opts.fetchFn, headers: opts.authHeaders, timeoutMs: 75_000 }) : null;
  if (id === 'cf-whisper-turbo' || id === 'cf-whisper' || id === 'cf-nova-3') return opts.workerUrl ? cloudflareAdapter(id, { url: opts.workerUrl, fetchFn: workerFetch(opts.fetchFn, directWorkerUrl()) }) : null;
  if (id === 'ovh-whisper-turbo' || id === 'ovh-whisper-v3') return ovhAdapter(id, { fetchFn: opts.fetchFn });
  if (id === 'local-whisper') return opts.local ? { id: 'local-whisper', transcribe: opts.local.transcribe } : null;
  if (SPACE_SPECS[id]) return spaceAdapter(id, { fetchFn: opts.fetchFn, timeoutMs: id === 'hf-qwen3-asr-demo' || id === 'hf-sensevoice' ? 45_000 : 75_000 });
  if (isKeylessSttId(id)) return keylessServerAdapter(id, { fetchFn: opts.fetchFn });
  if (SOURCE_BY_ID[id]?.setup === 'key') return serverAdapter(id, { fetchFn: opts.fetchFn, headers: opts.authHeaders });
  return null;
}

/** Vocal isolation for the ensemble when the Models list has it on (else null = keep the mix). */
export function buildIsolator(prefs: FreeSourcePrefs, fetchFn: FetchFn): ((audio: Blob, signal?: AbortSignal) => Promise<Blob | null>) | null {
  return isSourceOn(prefs, 'sep-spleeter') ? (audio, signal) => isolateVocals(fetchFn, audio, { signal }) : null;
}

/** The Worker itself (VITE_STT_WORKER_URL or the constant): the proxy's fallback. */
export function directWorkerUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  return resolveSttWorkerUrl(env?.VITE_STT_WORKER_URL, host);
}

/**
 * The Worker URL the browser calls (2026-12-26): the app server's same-origin proxy, so it works on
 * every host the app runs on (AI Studio preview ais-dev-*.run.app, *.ai.studio, ourstarplaylist.us,
 * localhost) whatever the Worker's Origin allow-list says. Calls fall back to the Worker directly
 * when the server has no proxy (workerFetch). Outside a page (tests, Node) the Worker itself.
 */
export function browserWorkerUrl(): string {
  return typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? STT_PROXY_ROUTE : directWorkerUrl();
}

/**
 * The absolute [start, end] of every ~30 s window transcribeStretchWithWhisper hears for a stretch
 * (the same numbers its prepareAudio is called with), so a caller can make that audio ahead of time
 * (2026-12-31, speed: window audio + vocal isolation start while the song search runs).
 */
export function stretchWindowSpans(startSec: number, endSec: number): Array<{ start: number; end: number }> {
  const dur = Math.max(0.5, endSec - startSec);
  return planSttWindows(dur, 30, 2.5).map((w) => ({ start: startSec + w.start, end: startSec + w.end }));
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
  /** Where the stretch starts in the original song (Shazam offset + stretch startSec), when known. */
  songSecAtClipStart?: number | null;
  /** Playback speed of the clip relative to the original song, when known. */
  speedHint?: number | null;
  /** Lyrics already checked to be this song (user's, or a verified song search). */
  verified?: OfficialCandidate | null;
  /** Lyrics of a guessed song: used only once the heard words match them. */
  candidate?: OfficialCandidate | null;
  /** One LRCLIB search by the first heard words (returns a few tracks). */
  searchByLyrics?: (text: string) => Promise<OfficialCandidate[]>;
  signal?: AbortSignal;
  onLabel?: (l: string) => void;
  /** Several models per window, merged by vote (the default since 2026-12-26). */
  ensemble?: { adapters: AsrAdapter[]; parallel: number; isolate?: ((audio: Blob, signal?: AbortSignal) => Promise<Blob | null>) | null; onCool?: (id: string, until: number) => void } | null;
}): Promise<StretchResult> {
  const dur = Math.max(0.5, p.endSec - p.startSec);
  const windows = planSttWindows(dur, 30, 2.5);
  const withClipPos = (ref: OfficialLyricsRef | null): OfficialLyricsRef | null => {
    if (!ref) return null;
    const clipStart = ref.songSecAtClipStart ?? p.songSecAtClipStart ?? null;
    const speed = ref.speedHint ?? p.speedHint ?? null;
    return {
      ...ref,
      songSecAtClipStart: typeof clipStart === 'number' && Number.isFinite(clipStart) ? clipStart + p.startSec * (speed && speed > 0.5 && speed < 2 ? speed : 1) : null,
      speedHint: speed,
    };
  };
  let active: OfficialCandidate | null = p.verified || null;
  let activeRef = withClipPos(officialRef(active));
  let candidates: OfficialCandidate[] = p.candidate ? [p.candidate] : [];
  let searched = !p.searchByLyrics;
  const onWindowDone = async (t: ModelTranscript | null, heardSoFar: string) => {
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
      activeRef = withClipPos(officialRef(hit));
      p.onLabel?.(`Song recognised${hit.title ? `: ${hit.title}` : ''} - using its lyrics as the models' guide`);
    }
  };
  const prepareWindow = async (w: { start: number; end: number }) => ({ audio: await p.prepareAudio(p.startSec + w.start, p.startSec + w.end), mime: 'audio/wav' });
  // a clip of a longer song: guide the models with the part of the lyrics it sings (found from
  // what was heard), not the first verse
  const focusRef = (heard: string): OfficialLyricsRef | null => {
    if (!activeRef || !heard.trim()) return activeRef;
    const songDur = Number(activeRef.songDurationSec) || 0;
    if (songDur > 0 && dur >= songDur * 0.6) return activeRef;
    const lines = focusOfficialLines(activeRef.plainLines || [], heard);
    return lines.length ? { synced: null, plainLines: lines, songDurationSec: null, focused: true } : activeRef;
  };
  const promptFor = (w: { start: number; end: number }, heard: string) => buildWindowPrompt({ title: active?.title || p.title, artist: active?.artist || p.artist, official: focusRef(heard), window: w, durationSec: dur, previousText: heard });
  const initialUnguidedClip = Boolean(
    activeRef &&
      dur <= 40 &&
      !(activeRef.songDurationSec && dur >= activeRef.songDurationSec * 0.6) &&
      !(activeRef.synced?.length && typeof activeRef.songSecAtClipStart === 'number' && Number.isFinite(activeRef.songSecAtClipStart)) &&
      (activeRef.plainLines?.length || 0) > 14
  );
  const foundDuringRun = () => Boolean(activeRef) && !p.verified;
  let ladder: LadderResult | EnsembleRunResult =
    p.ensemble && p.ensemble.adapters.length
      ? await runSttEnsemble({
          windows,
          adapters: p.ensemble.adapters,
          parallel: p.ensemble.parallel,
          isolate: p.ensemble.isolate,
          language: p.language,
          signal: p.signal,
          onLabel: p.onLabel,
          onCool: p.ensemble.onCool,
          prepareWindow,
          promptFor,
          onWindowDone: (_w, t, heardSoFar) => onWindowDone(t, heardSoFar),
        })
      : await runSttLadder({
          windows,
          providers: p.providers,
          language: p.language,
          signal: p.signal,
          onLabel: p.onLabel,
          prepareWindow,
          promptFor,
          onWindowDone: (_w, t, _by, heardSoFar) => onWindowDone(t, heardSoFar),
        });
  // second listen for a short clip when the first pass had no section-focused lyric guide (either
  // the song was recognised after window 0, or it was a mid-song clip without a Shazam offset so
  // window 0 stayed unguided rather than receiving the intro): listen again guided by the true
  // sung section, keeping whichever matches the official words better.
  if (p.ensemble && p.ensemble.adapters.length && (foundDuringRun() || initialUnguidedClip) && windows.length <= 2 && !p.signal?.aborted) {
    const firstHeard = ladder.transcript.text;
    const focused = focusRef(firstHeard);
    const off = officialText(focused);
    const covBefore = off ? heardCoverage(firstHeard, off) : 1;
    if (off && covBefore < 0.78) {
      p.onLabel?.('Listening again with the song’s lyrics as the guide…');
      const again = await runSttEnsemble({
        windows,
        adapters: p.ensemble.adapters,
        parallel: p.ensemble.parallel,
        isolate: p.ensemble.isolate,
        language: p.language,
        signal: p.signal,
        onCool: p.ensemble.onCool,
        prepareWindow,
        promptFor: (w) => buildWindowPrompt({ title: active?.title || p.title, artist: active?.artist || p.artist, official: focused, window: w, durationSec: dur, previousText: firstHeard }),
      }).catch(() => null);
      if (again && heardCoverage(again.transcript.text, off) >= covBefore) ladder = again;
    }
  }
  const lineRef = focusRef(ladder.transcript.text);
  const parsed = transcriptToParsed(ladder.transcript, { officialLyrics: officialText(lineRef), title: active?.title || p.title || '', artist: active?.artist || p.artist || '' });
  const ens = 'contributors' in ladder ? ladder : null;
  parsed.syncMeta = {
    ...parsed.syncMeta,
    transcriptionModel: ladder.transcript.model,
    sttProvider: ladder.provider,
    sttWordsBy: ladder.wordsBy,
    sttFailedWindows: ladder.failedWindows,
    ...(ens ? { sttContributors: ens.contributors, sttBadge: ens.badge, sttLowConfidence: ens.lowConfidence, sttVocalsIsolated: ens.vocalsIsolated } : {}),
  } as typeof parsed.syncMeta;
  const label = ladder.providerLabel || (ladder.provider && ladder.provider in STT_PROVIDER_LABEL ? STT_PROVIDER_LABEL[ladder.provider as keyof typeof STT_PROVIDER_LABEL] : '');
  return { parsed, ladder, providerLabel: label, official: active };
}
