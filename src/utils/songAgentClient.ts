/**
 * Browser side of "AI: find song + sync": calls the server agent endpoints (the Gemini key stays
 * on the server) and remembers, per project, which song the agent matched so the Studio can show
 * it and let the user correct it.
 */
import type { LrclibPayload } from './syncPipeline';
import { isNetworkFetchError, isRetryableHttpStatus } from './transcriptionPlan';
import { describeVerification } from './songVerify';
import { describeIdentity, type IdConfidence, type IdStage, type SongIdentity } from './songIdentify';
import { extractSseFrames } from './transcribeStream';
import type { ShazamSample } from './shazamSignature';
import type { CrossVerdict, ProviderCandidate, ProviderId, SongProviderPrefs } from './songProviders';
import { providerAuthHeaders } from './providerClient';
import { guardedFetch, guardedLongFetch } from './rateGuard';

/** What the providers found (Shazam / Genius / LRCLIB / Gemini) and where the lyrics came from. */
export interface ProviderReport {
  prefs?: SongProviderPrefs;
  foundBy: ProviderId | null;
  verdict: CrossVerdict | null;
  coverArt?: string;
  lyricsFrom: { provider: ProviderId; title: string; artist: string; synced: boolean; url?: string; lrclibId?: number | null; match?: number | null } | null;
  lyricsTried?: ProviderId[];
  candidates: ProviderCandidate[];
  shazam?: { tried: number; matched: boolean; speed?: number; error?: string; songSecAtClipStart?: number } | null;
  speed?: number | null;
  trace?: string[];
}

export interface SongCandidateSummary {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  hasSynced?: boolean;
  lyricScore?: number | null;
  score?: number;
  confirmed?: boolean;
}

export interface IdentifiedSong {
  /** Always a name now: verified, likely, or the best guess marked low confidence. */
  song: { title: string; artist: string; album?: string; source: string } | null;
  /** What the agent decided, how sure it is and why (never a blank title). */
  identity: SongIdentity | null;
  /** Official words of the verified / likely song (database full text, or the published form of each heard line). */
  officialLyrics: { source: string; text: string; lineCount?: number } | null;
  /** Stage log (listening / searching / verifying / official-lyrics / done). */
  steps: Array<{ stage: string; label: string; atMs?: number }>;
  confirmed: boolean;
  lyricScore: number | null;
  tempoHint?: string;
  usedWebSearch?: boolean;
  lrclib: (LrclibPayload & { id?: number; albumName?: string; duration?: number }) | null;
  candidates: SongCandidateSummary[];
  /** Agent transcript (when not identified: after the grounded word-accuracy pass). */
  transcript: string;
  /** Verified against a real source, or "not identified". */
  verification: {
    status: 'verified' | 'not_identified';
    confidence?: IdConfidence;
    source?: 'LRCLIB' | 'lyrics.ovh' | 'web';
    title?: string;
    artist?: string;
    overlap?: number;
    durationDelta?: number | null;
    message: string;
  };
  /** Authoritative words of the verified song (null when not identified). */
  verifiedLyrics: { source: string; plainLyrics: string; syncedLyrics: string | null } | null;
  /** Web pages / databases the agent used. */
  sources: string[];
  correctionsApplied: number;
  /** Provider details (null from an older server). */
  providers: ProviderReport | null;
}

/** What the Studio shows under "AI: find song + sync" (kept on this device, per project). */
export interface SongMatchInfo {
  title: string;
  artist: string;
  source: string;
  confirmed: boolean;
  lyricScore: number | null;
  lrclibId?: number;
  hasSynced: boolean;
  /** Which real source verified the song (LRCLIB / lyrics.ovh / web). */
  verifiedSource?: string;
  /** verified / likely / low (older saves have only `confirmed`). */
  confidence?: IdConfidence;
  /** Why: e.g. "Verified: 4 different sung lines match the published lyrics of …". */
  note?: string;
  /** Sung lines that matched the published lyrics. */
  matchedLines?: Array<{ heard: string; published: string }>;
  /** Pages / databases behind it (Google Search grounding sources). */
  sources?: string[];
  /** Lines whose words were corrected from the official lyrics. */
  correctedLines?: number;
  officialSource?: string;
  /** Upload speed vs the original (1.25 = sped up 25 %), when LRCLIB timing could measure it. */
  speed?: number | null;
  anchoredLines?: number;
  candidates: SongCandidateSummary[];
  /** Which provider found the song, which gave the lyrics, cover art, other provider candidates. */
  foundBy?: ProviderId | null;
  lyricsProvider?: ProviderId | null;
  lyricsSynced?: boolean;
  coverArt?: string;
  providerCandidates?: ProviderCandidate[];
  providerNote?: string;
  updatedAt: number;
}

const MATCH_KEY = (projectId: string) => `cadence_song_match_v1_${projectId}`;

export function loadSongMatch(projectId: string): SongMatchInfo | null {
  try {
    const raw = localStorage.getItem(MATCH_KEY(projectId));
    return raw ? (JSON.parse(raw) as SongMatchInfo) : null;
  } catch {
    return null;
  }
}

export function saveSongMatch(projectId: string, info: SongMatchInfo): void {
  try {
    localStorage.setItem(MATCH_KEY(projectId), JSON.stringify(info));
  } catch {
    /* storage full: the card just won't be remembered */
  }
}

async function withRetries<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = (err as { status?: number }).status;
      if ((isNetworkFetchError(err) || (status && isRetryableHttpStatus(status))) && attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** Normalize the server's identify reply (JSON body or the SSE `result` event). */
export function normalizeIdentifyPayload(payload: Partial<IdentifiedSong> & { error?: string }): IdentifiedSong {
  const identity = payload.identity && typeof payload.identity === 'object' && payload.identity.title ? (payload.identity as SongIdentity) : null;
  const confirmed = identity ? identity.confidence === 'verified' : Boolean(payload.confirmed);
  const song = payload.song && payload.song.title ? payload.song : identity ? { title: identity.title, artist: identity.artist, source: identity.method } : null;
  const official = payload.officialLyrics && typeof payload.officialLyrics.text === 'string' && payload.officialLyrics.text.trim() ? payload.officialLyrics : null;
  return {
    song,
    identity,
    officialLyrics: official,
    steps: Array.isArray(payload.steps) ? payload.steps : [],
    confirmed,
    lyricScore: typeof payload.lyricScore === 'number' ? payload.lyricScore : null,
    tempoHint: payload.tempoHint,
    usedWebSearch: payload.usedWebSearch,
    lrclib: payload.lrclib || null,
    candidates: Array.isArray(payload.candidates) ? payload.candidates : [],
    transcript: typeof payload.transcript === 'string' ? payload.transcript : '',
    verification:
      payload.verification && typeof payload.verification === 'object'
        ? { ...payload.verification, status: confirmed ? 'verified' : 'not_identified', message: identity ? describeIdentity(identity) : payload.verification.message || describeVerification(null) }
        : { status: 'not_identified', message: identity ? describeIdentity(identity) : describeVerification(null) },
    verifiedLyrics: confirmed && payload.verifiedLyrics ? payload.verifiedLyrics : null,
    sources: Array.isArray(payload.sources) ? payload.sources.filter((u) => typeof u === 'string') : [],
    correctionsApplied: Number(payload.correctionsApplied) || 0,
    providers: payload.providers && typeof payload.providers === 'object' ? (payload.providers as ProviderReport) : null,
  };
}

/** Provider fields of the Studio card from an identify reply. */
export function providerMatchFields(found: Pick<IdentifiedSong, 'providers'>): Pick<SongMatchInfo, 'foundBy' | 'lyricsProvider' | 'lyricsSynced' | 'coverArt' | 'providerCandidates' | 'providerNote'> {
  const p = found.providers;
  if (!p) return {};
  return {
    foundBy: p.foundBy,
    lyricsProvider: p.lyricsFrom?.provider ?? null,
    lyricsSynced: Boolean(p.lyricsFrom?.synced),
    coverArt: p.coverArt || undefined,
    providerCandidates: (p.candidates || []).slice(0, 8),
    providerNote: p.verdict?.note || (p.shazam && !p.shazam.matched && p.shazam.error ? p.shazam.error : undefined),
  };
}

/** Read the identify SSE stream: stage events go to `onStage`, the `result` event is returned. */
export async function readIdentifyStream(
  body: ReadableStream<Uint8Array>,
  onStage?: (stage: IdStage | string, label: string) => void
): Promise<Partial<IdentifiedSong> & { error?: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: (Partial<IdentifiedSong> & { error?: string }) | null = null;
  const handle = (frames: Array<{ event: string; data: string }>) => {
    for (const f of frames) {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(f.data || '{}') as Record<string, unknown>;
      } catch {
        continue;
      }
      if (f.event === 'stage') onStage?.(String(data.stage || ''), String(data.label || ''));
      else if (f.event === 'result') result = data as Partial<IdentifiedSong>;
      else if (f.event === 'error') {
        const err = new Error(String(data.message || 'Song search failed.')) as Error & { status?: number };
        err.status = Number(data.status) || 500;
        throw err;
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: !done });
    const { frames, rest } = extractSseFrames(buffer, done);
    buffer = rest;
    handle(frames);
    if (done) break;
  }
  if (!result) throw new TypeError('Failed to fetch: the song search stream ended without a result');
  return result;
}

/**
 * Step 1+2: identify the song in the audio (listen → web search → line-by-line verification) and
 * get its official words. Streams its stages to `onStage`; falls back to a plain JSON reply.
 */
export async function identifySong(params: {
  audio: Blob;
  durationSec: number;
  /** Length of the whole upload when `audio` is only its first seconds (for the ±4 s check). */
  fullDurationSec?: number;
  fileName?: string;
  titleHint?: string;
  artistHint?: string;
  languageHint?: string;
  /** Lyrics already in the project: searched with too. */
  existingLyrics?: string;
  signal?: AbortSignal;
  onStage?: (stage: IdStage | string, label: string) => void;
  /** Shazam signatures made from the decoded audio (see providerClient.shazamSamplesFromAudioBuffer). */
  shazamSamples?: ShazamSample[];
  /** The user's provider choice (Auto / Shazam / Genius / LRCLIB / Gemini). */
  providerPrefs?: SongProviderPrefs;
  /** A specific genius.com lyrics page the user picked. */
  lyricsUrl?: string;
}): Promise<IdentifiedSong> {
  return withRetries(async () => {
    const form = new FormData();
    // the blob is decoded WAV, whatever the original file was called
    const uploadName = (params.fileName || 'track').replace(/\.[^.]+$/, '') + (/wav/i.test(params.audio.type || 'audio/wav') ? '.wav' : '');
    form.append('audio', params.audio, uploadName || 'track.wav');
    form.append('mimeType', params.audio.type || 'audio/wav');
    form.append('durationSec', String(params.durationSec));
    if (params.fullDurationSec) form.append('fullDurationSec', String(params.fullDurationSec));
    if (params.fileName) form.append('fileName', params.fileName);
    if (params.titleHint) form.append('titleHint', params.titleHint);
    if (params.artistHint) form.append('artistHint', params.artistHint);
    if (params.languageHint) form.append('languageHint', params.languageHint);
    if (params.existingLyrics && params.existingLyrics.trim()) form.append('existingLyrics', params.existingLyrics.slice(0, 15000));
    if (params.shazamSamples && params.shazamSamples.length) form.append('shazamSamples', JSON.stringify(params.shazamSamples));
    if (params.providerPrefs) form.append('providers', JSON.stringify(params.providerPrefs));
    if (params.lyricsUrl) form.append('lyricsUrl', params.lyricsUrl);
    const auth = await providerAuthHeaders();
    const attemptCtrl = new AbortController();
    // listening + several grounded web checks: up to ~2.5 min on the server, kept alive by the stream
    const timer = window.setTimeout(() => attemptCtrl.abort(), 190_000);
    const onParentAbort = () => attemptCtrl.abort();
    if (params.signal?.aborted) {
      window.clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    try {
      const resp = await guardedLongFetch('/api/identify-song?stream=1', {
        method: 'POST',
        headers: { Accept: 'text/event-stream, application/json', ...auth },
        body: form,
        signal: attemptCtrl.signal,
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('Your session returned a web page instead of the song agent. Please refresh and try again.');
      }
      if (resp.ok && ct.includes('text/event-stream') && resp.body) {
        return normalizeIdentifyPayload(await readIdentifyStream(resp.body, params.onStage));
      }
      const payload = (await resp.json().catch(() => ({}))) as Partial<IdentifiedSong> & { error?: string };
      if (!resp.ok) {
        const err = new Error(payload.error || `Song search failed (HTTP ${resp.status}).`) as Error & { status?: number };
        err.status = resp.status;
        throw err;
      }
      return normalizeIdentifyPayload(payload);
    } catch (err) {
      if (attemptCtrl.signal.aborted && !params.signal?.aborted) {
        throw new TypeError('Failed to fetch: song search timed out');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  }, 2);
}

/** One exact LRCLIB track (when the user picks a different match). */
export async function fetchLrclibTrack(id: number): Promise<IdentifiedSong['lrclib']> {
  const resp = await guardedFetch(`/api/lrclib?id=${encodeURIComponent(String(id))}`, { headers: { Accept: 'application/json' } });
  if (!resp.ok) return null;
  const payload = (await resp.json().catch(() => ({}))) as { track?: IdentifiedSong['lrclib'] };
  return payload.track || null;
}
