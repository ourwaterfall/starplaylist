/**
 * Browser side of the song / lyrics providers and transcription models: the user's picks (kept
 * in their preferences — Postgres when signed in — with this device's localStorage as fallback),
 * Shazam signatures made from the decoded audio (they are tiny, so the audio never goes to
 * Shazam), and the masked API-key status.
 */
import { makeShazamSample, shazamSamplePlan, type ShazamSample } from './shazamSignature.ts';
import { DEFAULT_SONG_PROVIDER_PREFS, geminiTranscriptionAllowed, normalizeProviderPrefs, type ApiKeyProvider, type SongProviderPrefs } from './songProviders.ts';
import { guardedFetch } from './rateGuard.ts';

const LS_KEY = 'starplaylist_song_providers_v1';

export function loadLocalProviderPrefs(): SongProviderPrefs {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    return raw ? normalizeProviderPrefs(JSON.parse(raw)) : { ...DEFAULT_SONG_PROVIDER_PREFS, enabled: { ...DEFAULT_SONG_PROVIDER_PREFS.enabled } };
  } catch {
    return { ...DEFAULT_SONG_PROVIDER_PREFS, enabled: { ...DEFAULT_SONG_PROVIDER_PREFS.enabled } };
  }
}

export function saveLocalProviderPrefs(p: SongProviderPrefs): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(normalizeProviderPrefs(p)));
  } catch {
    /* private mode / full: the choice lasts this session */
  }
}

/**
 * Opt-in flags the server's model passes read (2026-12-25): Gemini Transcribe 1 only votes in deep
 * sync / add-missing-words when the user turned it on. Reads this device's copy of the picks.
 */
export function appendTranscriptionFlags(form: FormData, prefs: SongProviderPrefs = loadLocalProviderPrefs()): void {
  if (prefs.geminiTranscribe1) form.append('geminiTranscribe1', '1');
  // no Gemini word passes / agent listens unless the user turned Gemini on (2026-12-26)
  if (!geminiTranscriptionAllowed(prefs)) form.append('noGemini', '1');
}

/** Preferences win (they follow the user across devices); this device's copy fills in. */
export function resolveProviderPrefs(fromPreferences: unknown): SongProviderPrefs {
  return fromPreferences && typeof fromPreferences === 'object' ? normalizeProviderPrefs(fromPreferences) : loadLocalProviderPrefs();
}

/**
 * Shazam signatures from a decoded AudioBuffer (a few points of the song + sped-up / slowed
 * guesses). Yields to the browser between samples so the page stays responsive on phones.
 */
export async function shazamSamplesFromAudioBuffer(buf: { numberOfChannels: number; sampleRate: number; duration?: number; getChannelData: (c: number) => Float32Array }): Promise<ShazamSample[]> {
  try {
    const channels: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) channels.push(buf.getChannelData(c));
    if (!channels.length) return [];
    const out: ShazamSample[] = [];
    for (const p of shazamSamplePlan(channels[0].length / buf.sampleRate)) {
      await new Promise((r) => setTimeout(r, 0));
      const s = makeShazamSample(channels, buf.sampleRate, p.atSec, p.speed);
      if (s) out.push(s);
    }
    return out;
  } catch {
    return [];
  }
}

let tokenGetter: (() => Promise<string>) | null = null;
/** Set once by the app (Firebase ID token) so provider / transcription calls can use saved keys. */
export function setProviderTokenGetter(fn: () => Promise<string>) {
  tokenGetter = fn;
}

export async function providerAuthHeaders(): Promise<Record<string, string>> {
  if (!tokenGetter) return {};
  try {
    const t = await tokenGetter();
    return t ? { Authorization: `Bearer ${t}` } : {};
  } catch {
    return {};
  }
}

export type KeyStatus = Record<ApiKeyProvider, { available: boolean; source: 'env' | 'saved' | null; preview?: string }>;

export async function fetchKeyStatus(): Promise<KeyStatus | null> {
  try {
    const resp = await guardedFetch('/api/api-keys', { headers: { Accept: 'application/json', ...(await providerAuthHeaders()) } });
    if (!resp.ok) return null;
    return ((await resp.json()) as { keys?: KeyStatus }).keys || null;
  } catch {
    return null;
  }
}

export async function saveApiKey(provider: ApiKeyProvider, key: string): Promise<KeyStatus> {
  const resp = await guardedFetch(`/api/api-keys/${provider}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(await providerAuthHeaders()) },
    body: JSON.stringify({ key }),
  });
  const j = (await resp.json().catch(() => ({}))) as { keys?: KeyStatus; error?: string };
  if (!resp.ok || !j.keys) throw new Error(j.error || `Could not save the key (HTTP ${resp.status}).`);
  return j.keys;
}

export async function removeApiKey(provider: ApiKeyProvider): Promise<KeyStatus> {
  const resp = await guardedFetch(`/api/api-keys/${provider}`, { method: 'DELETE', headers: { Accept: 'application/json', ...(await providerAuthHeaders()) } });
  const j = (await resp.json().catch(() => ({}))) as { keys?: KeyStatus; error?: string };
  if (!resp.ok || !j.keys) throw new Error(j.error || `Could not remove the key (HTTP ${resp.status}).`);
  return j.keys;
}

export interface LyricsVersionSummary {
  provider: 'lrclib' | 'genius';
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  lrclibId?: number;
  url?: string;
  geniusId?: number;
  coverArt?: string;
  synced: boolean;
}

/** Other lyrics versions of a named song (LRCLIB + Genius) for the "pick another version" list. */
export async function fetchLyricsVersions(title: string, artist: string, durationSec?: number): Promise<LyricsVersionSummary[]> {
  const q = new URLSearchParams({ title, artist });
  if (durationSec) q.set('durationSec', String(Math.round(durationSec)));
  try {
    const resp = await guardedFetch(`/api/providers/lyrics-versions?${q}`, { headers: { Accept: 'application/json', ...(await providerAuthHeaders()) } });
    if (!resp.ok) return [];
    return ((await resp.json()) as { versions?: LyricsVersionSummary[] }).versions || [];
  } catch {
    return [];
  }
}
