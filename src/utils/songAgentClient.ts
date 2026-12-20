/**
 * Browser side of "AI: find song + sync": calls the server agent endpoints (the Gemini key stays
 * on the server) and remembers, per project, which song the agent matched so the Studio can show
 * it and let the user correct it.
 */
import type { LrclibPayload } from './syncPipeline';
import { isNetworkFetchError, isRetryableHttpStatus } from './transcriptionPlan';
import { describeVerification } from './songVerify';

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
  song: { title: string; artist: string; album?: string; source: string } | null;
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
    source?: 'LRCLIB' | 'lyrics.ovh';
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
  /** Which real source verified the song (LRCLIB / lyrics.ovh). */
  verifiedSource?: string;
  /** Upload speed vs the original (1.25 = sped up 25 %), when LRCLIB timing could measure it. */
  speed?: number | null;
  anchoredLines?: number;
  candidates: SongCandidateSummary[];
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

async function withRetries<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = (err as { status?: number }).status;
      if ((isNetworkFetchError(err) || (status && isRetryableHttpStatus(status))) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** Step 1+2: identify the song in the audio and find (and confirm) its real lyrics. */
export async function identifySong(params: {
  audio: Blob;
  durationSec: number;
  /** Length of the whole upload when `audio` is only its first seconds (for the ±4 s check). */
  fullDurationSec?: number;
  fileName?: string;
  titleHint?: string;
  artistHint?: string;
  languageHint?: string;
  signal?: AbortSignal;
}): Promise<IdentifiedSong> {
  return withRetries(async () => {
    const form = new FormData();
    form.append('audio', params.audio, params.fileName || 'track.wav');
    form.append('mimeType', params.audio.type || 'audio/wav');
    form.append('durationSec', String(params.durationSec));
    if (params.fullDurationSec) form.append('fullDurationSec', String(params.fullDurationSec));
    if (params.fileName) form.append('fileName', params.fileName);
    if (params.titleHint) form.append('titleHint', params.titleHint);
    if (params.artistHint) form.append('artistHint', params.artistHint);
    if (params.languageHint) form.append('languageHint', params.languageHint);
    const attemptCtrl = new AbortController();
    const timer = window.setTimeout(() => attemptCtrl.abort(), 75_000);
    const onParentAbort = () => attemptCtrl.abort();
    if (params.signal?.aborted) {
      window.clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    try {
      const resp = await fetch('/api/identify-song', {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: form,
        signal: attemptCtrl.signal,
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('Your session returned a web page instead of the song agent. Please refresh and try again.');
      }
      const payload = (await resp.json().catch(() => ({}))) as Partial<IdentifiedSong> & { error?: string };
      if (!resp.ok) {
        const err = new Error(payload.error || `Song search failed (HTTP ${resp.status}).`) as Error & { status?: number };
        err.status = resp.status;
        throw err;
      }
      return {
        song: payload.song || null,
        confirmed: Boolean(payload.confirmed),
        lyricScore: typeof payload.lyricScore === 'number' ? payload.lyricScore : null,
        tempoHint: payload.tempoHint,
        usedWebSearch: payload.usedWebSearch,
        lrclib: payload.lrclib || null,
        candidates: Array.isArray(payload.candidates) ? payload.candidates : [],
        transcript: typeof payload.transcript === 'string' ? payload.transcript : '',
        verification:
          payload.verification && payload.verification.status === 'verified' && payload.confirmed
            ? payload.verification
            : { status: 'not_identified', message: describeVerification(null) },
        verifiedLyrics: payload.confirmed && payload.verifiedLyrics ? payload.verifiedLyrics : null,
        sources: Array.isArray(payload.sources) ? payload.sources.filter((u) => typeof u === 'string') : [],
        correctionsApplied: Number(payload.correctionsApplied) || 0,
      };
    } catch (err) {
      if (attemptCtrl.signal.aborted && !params.signal?.aborted) {
        throw new TypeError('Failed to fetch: song search timed out');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  });
}

/** One exact LRCLIB track (when the user picks a different match). */
export async function fetchLrclibTrack(id: number): Promise<IdentifiedSong['lrclib']> {
  const resp = await fetch(`/api/lrclib?id=${encodeURIComponent(String(id))}`, { headers: { Accept: 'application/json' } });
  if (!resp.ok) return null;
  const payload = (await resp.json().catch(() => ({}))) as { track?: IdentifiedSong['lrclib'] };
  return payload.track || null;
}
