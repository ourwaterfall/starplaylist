/**
 * Speech-to-text words for the Paste lyrics fallback (2026-12-26): when the AI word timing is not
 * available, the pasted words are aligned onto whatever the free speech-to-text models hear. Same
 * models and order as the import (the Models list: free ensemble, else Cloudflare / OVH Whisper),
 * no on-device model (too heavy for a budget phone here). Throws when no model answered.
 */
import { browserWorkerUrl, buildBrowserProviders, buildEnsembleAdapters, buildIsolator, transcribeStretchWithWhisper } from './sttClient';
import { loadSttStatus, noteSourceLimit } from './sttStatus';
import { sttWindowWav } from './sttAudio';
import { providerAuthHeaders } from './providerClient';
import { geminiTranscriptionAllowed, type SongProviderPrefs } from './songProviders';
import { guardedFetch } from './rateGuard';

export async function heardWordsForPaste(p: {
  audioBuffer: AudioBuffer;
  durationSec: number;
  prefs: SongProviderPrefs;
  title?: string;
  artist?: string;
  signal: AbortSignal;
}): Promise<Array<{ text: string; start: number; end: number }>> {
  const fetchFn = (u: RequestInfo | URL, i?: RequestInit) => guardedFetch(u, i);
  const snap = await Promise.race([loadSttStatus(), new Promise<null>((r) => setTimeout(() => r(null), 5000))]).catch(() => null);
  const providers = buildBrowserProviders({ fetchFn, workerUrl: browserWorkerUrl(), groqAvailable: false, authHeaders: () => providerAuthHeaders(), local: null });
  const adapters = buildEnsembleAdapters({
    prefs: p.prefs.freeSources,
    ctx: snap?.ctx || { workerModels: ['whisper-large-v3-turbo', 'whisper'] },
    fetchFn,
    workerUrl: browserWorkerUrl(),
    geminiAllowed: geminiTranscriptionAllowed(p.prefs),
    authHeaders: () => providerAuthHeaders(),
    local: null,
  });
  const out = await transcribeStretchWithWhisper({
    ensemble: adapters.length ? { adapters, parallel: p.prefs.freeSources.parallel, isolate: buildIsolator(p.prefs.freeSources, fetchFn), onCool: noteSourceLimit } : null,
    startSec: 0,
    endSec: Math.max(0.5, p.durationSec),
    providers,
    prepareAudio: (a, b) => sttWindowWav(p.audioBuffer, a, b),
    title: p.title,
    artist: p.artist,
    signal: p.signal,
  });
  return out.ladder.transcript.words.map((w) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) }));
}
