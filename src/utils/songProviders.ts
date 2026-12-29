/**
 * Song & lyrics providers (pure: no DOM, no network — shared by server.ts, the browser and tests).
 *
 *   Shazam   audio fingerprint → song (title, artist, album, cover art, Shazam key, lyrics section)
 *   Genius   lyric / name search → song; lyrics from the song page ([data-lyrics-container])
 *   LRCLIB   name + duration → synced (LRC) or plain lyrics
 *   Gemini   listens + Google Search (the existing "find song" agent, src/utils/songIdentify.ts)
 *
 * Pipeline order on an audio upload / "find song":
 *   Stage 1  identify the song AND get its actual lyrics
 *            (identify: Shazam → Genius → LRCLIB → Gemini web; lyrics: LRCLIB synced → Genius →
 *            Shazam lyrics → Gemini web), cross-verified between providers
 *   Stage 2  the other processing steps (unchanged)
 *   Stage 3  word timing + syncing, last (sync engine + official-word correction)
 */
import { normalizeSongText, nameSimilarity } from './lyricsAgent.ts';
import { parseSyncedLrc } from './syncCore.ts';

/* ------------------------------------------ Types ----------------------------------------- */

export type ProviderId = 'shazam' | 'genius' | 'lrclib' | 'gemini';
export type ProviderChoice = 'auto' | ProviderId;

export const PROVIDER_IDS: ProviderId[] = ['shazam', 'genius', 'lrclib', 'gemini'];

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  shazam: 'Shazam',
  genius: 'Genius',
  lrclib: 'LRCLIB',
  gemini: 'Gemini web search',
};

/** Auto order for finding WHICH song it is (Shazam listens first). */
export const AUTO_IDENTIFY_ORDER: ProviderId[] = ['shazam', 'genius', 'lrclib', 'gemini'];
/** Auto order for the song's actual lyrics (synced LRCLIB first). */
export const AUTO_LYRICS_ORDER: ProviderId[] = ['lrclib', 'genius', 'shazam', 'gemini'];

export type TranscriptionModelId = 'auto' | 'cloudflare-whisper' | 'gemini' | 'gemini-transcribe-1' | 'groq-whisper' | 'openrouter-whisper' | 'whisperx' | 'local-whisper' | 'deepgram' | 'assemblyai' | 'elevenlabs-scribe' | 'ovh-whisper';

export interface TranscriptionModelInfo {
  id: TranscriptionModelId;
  label: string;
  detail: string;
  /** Key it needs (env name); null = works with the app's Gemini key. */
  needsKey: ApiKeyProvider | null;
}

export type ApiKeyProvider = 'cloudflare' | 'cloudflare-account' | 'groq' | 'replicate' | 'genius' | 'openrouter' | 'sambanova' | 'deepgram' | 'assemblyai' | 'elevenlabs';

export const API_KEY_ENV: Record<ApiKeyProvider, string> = {
  cloudflare: 'CLOUDFLARE_AI_TOKEN',
  'cloudflare-account': 'CLOUDFLARE_ACCOUNT_ID',
  groq: 'GROQ_API_KEY',
  replicate: 'REPLICATE_API_TOKEN',
  genius: 'GENIUS_ACCESS_TOKEN',
  openrouter: 'OPENROUTER_API_KEY',
  sambanova: 'SAMBANOVA_API_KEY',
  deepgram: 'DEEPGRAM_API_KEY',
  assemblyai: 'ASSEMBLYAI_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
};

export const TRANSCRIPTION_MODELS: TranscriptionModelInfo[] = [
  {
    id: 'auto',
    label: 'Auto: free providers first (recommended)',
    detail: 'Cloudflare Whisper (free daily quota) → Groq Whisper (free) → Gemini → on-device Whisper; a provider that is out of quota or credit is skipped at once',
    needsKey: null,
  },
  { id: 'cloudflare-whisper', label: 'Cloudflare Whisper large-v3 turbo (free daily)', detail: 'Workers AI Whisper with word timestamps: about 214 free minutes a day, no card (needs CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_TOKEN)', needsKey: 'cloudflare' },
  { id: 'gemini', label: 'Gemini (default)', detail: 'The current Gemini transcription + word sync', needsKey: null },
  { id: 'gemini-transcribe-1', label: 'Gemini Transcribe 1', detail: 'Verbatim, word timestamps, song words as vocabulary', needsKey: null },
  { id: 'groq-whisper', label: 'Groq Whisper large-v3', detail: 'Whisper with word + segment timestamps (needs GROQ_API_KEY)', needsKey: 'groq' },
  { id: 'openrouter-whisper', label: 'OpenRouter Whisper large-v3', detail: 'Whisper with word timestamps through OpenRouter (needs OPENROUTER_API_KEY)', needsKey: 'openrouter' },
  { id: 'elevenlabs-scribe', label: 'ElevenLabs Scribe (free monthly)', detail: 'Very strong on sung vocals, word timestamps (needs ELEVENLABS_API_KEY; free plan, no card)', needsKey: 'elevenlabs' },
  { id: 'deepgram', label: 'Deepgram Nova-3 (free $200 credit)', detail: 'Word timestamps, song words as key terms (needs DEEPGRAM_API_KEY; no card)', needsKey: 'deepgram' },
  { id: 'assemblyai', label: 'AssemblyAI (free $50 credit)', detail: 'Word timestamps, word boost from the song (needs ASSEMBLYAI_API_KEY; no card)', needsKey: 'assemblyai' },
  { id: 'ovh-whisper', label: 'OVH Whisper large-v3 (free, no key)', detail: 'Free Whisper with word timestamps, no sign-up; slow limit of about 2 requests a minute', needsKey: null },
  { id: 'local-whisper', label: 'On-device Whisper (free, no limits)', detail: 'Runs on this phone / computer: no key, no quota (first use downloads the model, ~80 MB)', needsKey: null },
  { id: 'whisperx', label: 'WhisperX (large-v3 + alignment)', detail: 'Forced-aligned word timestamps on Replicate (needs REPLICATE_API_TOKEN)', needsKey: 'replicate' },
];

export interface SongProviderPrefs {
  /** Who decides which song it is. */
  identify: ProviderChoice;
  /** Where the lyrics come from. */
  lyrics: ProviderChoice;
  /** Providers Auto may use. */
  enabled: Record<ProviderId, boolean>;
  /** Who writes down the sung words (with timings) before the official-lyrics sync. */
  transcription: TranscriptionModelId;
  /**
   * True once the user picked Gemini on purpose. Saves from before the free providers (Dec 2026)
   * stored 'gemini' as the plain default; those become 'auto' (which still uses Gemini when no free
   * provider is set up).
   */
  transcriptionPinned?: boolean;
}

export const DEFAULT_SONG_PROVIDER_PREFS: SongProviderPrefs = {
  identify: 'auto',
  lyrics: 'auto',
  enabled: { shazam: true, genius: true, lrclib: true, gemini: true },
  transcription: 'auto',
};

const isProvider = (x: unknown): x is ProviderId => typeof x === 'string' && (PROVIDER_IDS as string[]).includes(x);
const isChoice = (x: unknown): x is ProviderChoice => x === 'auto' || isProvider(x);
const isModel = (x: unknown): x is TranscriptionModelId => TRANSCRIPTION_MODELS.some((m) => m.id === x);

/** Whatever was saved (older saves, other devices, hand edits) → valid prefs. */
export function normalizeProviderPrefs(raw: unknown): SongProviderPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SongProviderPrefs>;
  const enabled = { ...DEFAULT_SONG_PROVIDER_PREFS.enabled };
  if (r.enabled && typeof r.enabled === 'object') {
    for (const p of PROVIDER_IDS) if (typeof (r.enabled as Record<string, unknown>)[p] === 'boolean') enabled[p] = (r.enabled as Record<ProviderId, boolean>)[p];
  }
  // Auto with every provider switched off would find nothing: keep the defaults on then.
  if (!PROVIDER_IDS.some((p) => enabled[p])) Object.assign(enabled, DEFAULT_SONG_PROVIDER_PREFS.enabled);
  return {
    identify: isChoice(r.identify) ? r.identify : 'auto',
    lyrics: isChoice(r.lyrics) ? r.lyrics : 'auto',
    enabled,
    transcription: !isModel(r.transcription) || (r.transcription === 'gemini' && r.transcriptionPinned !== true) ? 'auto' : r.transcription,
    ...(r.transcription === 'gemini' && r.transcriptionPinned === true ? { transcriptionPinned: true } : {}),
  };
}

/** Providers to try for identification, in order. A specific choice is used on its own. */
export function identifyOrder(prefs: SongProviderPrefs): ProviderId[] {
  if (prefs.identify !== 'auto') return [prefs.identify];
  return AUTO_IDENTIFY_ORDER.filter((p) => prefs.enabled[p]);
}

/** Providers to try for the lyrics, in order. */
export function lyricsOrder(prefs: SongProviderPrefs): ProviderId[] {
  if (prefs.lyrics !== 'auto') return [prefs.lyrics];
  return AUTO_LYRICS_ORDER.filter((p) => prefs.enabled[p]);
}

/** The chosen transcription model, or Gemini when its key is missing. */
export function effectiveTranscriptionModel(prefs: SongProviderPrefs, keys: Partial<Record<ApiKeyProvider, boolean>>): TranscriptionModelId {
  const m = TRANSCRIPTION_MODELS.find((x) => x.id === prefs.transcription);
  if (!m) return 'auto';
  // a model whose key is missing → the free chain (it still ends with Gemini and on-device Whisper)
  if (m.needsKey && !keys[m.needsKey]) return 'auto';
  return m.id;
}

/* ----------------------------------- Candidates & agreement ------------------------------- */

export interface ProviderCandidate {
  provider: ProviderId;
  title: string;
  artist: string;
  album?: string;
  coverArt?: string;
  durationSec?: number;
  url?: string;
  shazamKey?: string;
  geniusId?: number;
  lrclibId?: number;
  isrc?: string;
  /** 0..1 how sure that provider is. */
  confidence: number;
  hasSyncedLyrics?: boolean;
  /** Speed correction Shazam matched at (1.25 = the upload is sped up 25 %). */
  speed?: number;
  /** Which evidence: 'audio-fingerprint' | 'lyrics-search' | 'name-search' | 'web'. */
  via?: string;
}

/** The main artist without "feat." parts / "& others", normalised. */
function mainArtist(a: string): string {
  return normalizeSongText(String(a || '').split(/\s*(?:,|&|\bx\b|\band\b|\bwith\b|\bfeat\.?|\bft\.?)\s*/i)[0] || a);
}

/** Two providers name the same song (title + artist, normalised; artist optional when one is blank). */
export function sameSong(a: Pick<ProviderCandidate, 'title' | 'artist'>, b: Pick<ProviderCandidate, 'title' | 'artist'>): boolean {
  if (!a.title || !b.title) return false;
  const t = nameSimilarity(a.title, b.title);
  if (t < 0.85) return false;
  const aa = mainArtist(a.artist);
  const ba = mainArtist(b.artist);
  if (!aa || !ba) return true;
  return aa === ba || aa.includes(ba) || ba.includes(aa) || nameSimilarity(a.artist, b.artist) >= 0.5;
}

export interface AgreementGroup {
  title: string;
  artist: string;
  providers: ProviderId[];
  members: ProviderCandidate[];
  score: number;
}

/** Group candidates naming the same song; best group first (most providers, then confidence). */
export function groupCandidates(cands: ProviderCandidate[]): AgreementGroup[] {
  const groups: AgreementGroup[] = [];
  for (const c of cands) {
    if (!c || !c.title) continue;
    const g = groups.find((x) => sameSong(x, c));
    if (g) {
      g.members.push(c);
      if (!g.providers.includes(c.provider)) g.providers.push(c.provider);
      g.score += c.confidence;
    } else {
      groups.push({ title: c.title, artist: c.artist, providers: [c.provider], members: [c], score: c.confidence });
    }
  }
  // the representative name: Shazam's (exact release metadata) when present, else the most confident
  for (const g of groups) {
    const rep = g.members.find((m) => m.provider === 'shazam') || [...g.members].sort((x, y) => y.confidence - x.confidence)[0];
    g.title = rep.title;
    g.artist = rep.artist;
  }
  return groups.sort((x, y) => y.providers.length - x.providers.length || y.score - x.score);
}

export interface CrossVerdict {
  title: string;
  artist: string;
  /** verified: ≥ 2 providers agree (or one provider + the lyrics match what is sung). */
  confidence: 'verified' | 'likely' | 'low';
  providers: ProviderId[];
  foundBy: ProviderId | null;
  note: string;
}

/**
 * Cross-check: a song is VERIFIED when two different providers agree on title + artist, or when
 * one names it and its lyrics match the heard lines (`lyricsMatched`). One audio fingerprint
 * alone is LIKELY (Shazam is rarely wrong, but say so honestly).
 */
export function crossVerify(cands: ProviderCandidate[], lyricsMatched = false): CrossVerdict | null {
  const groups = groupCandidates(cands);
  const best = groups[0];
  if (!best) return null;
  const order = AUTO_IDENTIFY_ORDER;
  const foundBy = [...best.providers].sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] || null;
  const names = best.providers.map((p) => PROVIDER_LABELS[p]).join(' + ');
  if (best.providers.length >= 2) {
    return { title: best.title, artist: best.artist, confidence: 'verified', providers: best.providers, foundBy, note: `Verified: ${names} agree on this song.` };
  }
  if (lyricsMatched) {
    return { title: best.title, artist: best.artist, confidence: 'verified', providers: best.providers, foundBy, note: `Verified: found by ${names} and its lyrics match the sung lines.` };
  }
  const shazam = best.members.find((m) => m.provider === 'shazam');
  if (shazam) {
    return { title: best.title, artist: best.artist, confidence: 'likely', providers: best.providers, foundBy, note: 'Likely: Shazam matched the audio fingerprint; no second source confirmed it yet.' };
  }
  return { title: best.title, artist: best.artist, confidence: 'low', providers: best.providers, foundBy, note: `Low confidence: only ${names} suggested it.` };
}

/* ----------------------------------------- Shazam ----------------------------------------- */

export interface ShazamParsed {
  match: ProviderCandidate | null;
  /** Lyrics from Shazam's LYRICS section (plain lines), when it has one. */
  lyrics: string | null;
  timeSkew?: number;
  frequencySkew?: number;
  offsetSec?: number;
}

/** Shazam `discovery/v5/.../tag` reply → candidate + lyrics. */
export function parseShazamResponse(json: unknown, speed = 1): ShazamParsed {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const track = (j.track && typeof j.track === 'object' ? j.track : null) as Record<string, unknown> | null;
  const matches = Array.isArray(j.matches) ? (j.matches as Array<Record<string, unknown>>) : [];
  if (!track || typeof track.title !== 'string' || matches.length === 0) return { match: null, lyrics: null };
  const sections = Array.isArray(track.sections) ? (track.sections as Array<Record<string, unknown>>) : [];
  const songSec = sections.find((s) => s.type === 'SONG');
  const meta = Array.isArray(songSec?.metadata) ? (songSec!.metadata as Array<{ title?: string; text?: string }>) : [];
  const album = meta.find((m) => /album/i.test(String(m.title || '')))?.text || '';
  const lyrSec = sections.find((s) => s.type === 'LYRICS');
  const lyricLines = Array.isArray(lyrSec?.text) ? (lyrSec!.text as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  const images = (track.images && typeof track.images === 'object' ? track.images : {}) as Record<string, string>;
  const m0 = matches[0] || {};
  return {
    match: {
      provider: 'shazam',
      title: String(track.title),
      artist: String(track.subtitle || ''),
      album: album || undefined,
      coverArt: images.coverarthq || images.coverart || undefined,
      url: typeof track.url === 'string' ? track.url : undefined,
      shazamKey: typeof track.key === 'string' ? track.key : undefined,
      isrc: typeof track.isrc === 'string' ? track.isrc : undefined,
      confidence: 0.95,
      speed,
      via: 'audio-fingerprint',
    },
    lyrics: lyricLines.length ? lyricLines.join('\n').trim() || null : null,
    timeSkew: Number(m0.timeskew) || 0,
    frequencySkew: Number(m0.frequencyskew) || 0,
    offsetSec: Number(m0.offset) || 0,
  };
}

/**
 * Is a Shazam match trustworthy? Right answers have a tiny time/frequency skew; an audio that is
 * a bit faster or slower than the release shows the SAME skew in time and frequency (a speed
 * shift). A wrong answer tends to have a large, inconsistent skew (ShazamIO's max_skew note).
 * Returns the measured real speed of the upload when accepted, or null to reject.
 */
export function acceptShazamMatch(p: Pick<ShazamParsed, 'match' | 'timeSkew' | 'frequencySkew'>, sampleSpeed = 1): { speed: number } | null {
  if (!p.match) return null;
  const t = p.timeSkew ?? 0;
  const f = p.frequencySkew ?? 0;
  if (Math.abs(t) <= 0.002 && Math.abs(f) <= 0.002) return { speed: Number(sampleSpeed.toFixed(3)) };
  if (Math.abs(t - f) <= 0.004 && Math.abs(t) <= 0.08) return { speed: Number((sampleSpeed * (1 + (t + f) / 2)).toFixed(3)) };
  return null;
}

/** The tag URL ShazamIO uses (iPhone profile; amp.shazam.com). */
export function shazamTagUrl(uuid1: string, uuid2: string, lang = 'en-US', country = 'US'): string {
  return (
    `https://amp.shazam.com/discovery/v5/${encodeURIComponent(lang)}/${encodeURIComponent(country)}/iphone/-/tag/${uuid1.toUpperCase()}/${uuid2.toUpperCase()}` +
    '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3'
  );
}

export function shazamRequestBody(uri: string, samplems: number, now = Date.now(), timezone = 'America/New_York') {
  return { timezone, signature: { uri, samplems }, timestamp: now, context: {}, geolocation: {} };
}

/* ----------------------------------------- Genius ----------------------------------------- */

export interface GeniusHit {
  id: number;
  title: string;
  artist: string;
  url: string;
  coverArt?: string;
  /** Which search found it (lyrics snippet search is the strongest). */
  via?: string;
}

function hitFromResult(r: Record<string, unknown>): GeniusHit | null {
  if (!r || typeof r.id !== 'number' || typeof r.url !== 'string') return null;
  const primary = (r.primary_artist && typeof r.primary_artist === 'object' ? r.primary_artist : {}) as Record<string, unknown>;
  const artist = String(r.artist_names || primary.name || '');
  return {
    id: r.id,
    title: String(r.title || r.title_with_featured || ''),
    artist,
    url: r.url,
    coverArt: typeof r.song_art_image_url === 'string' ? r.song_art_image_url : typeof r.header_image_thumbnail_url === 'string' ? r.header_image_thumbnail_url : undefined,
  };
}

/** api.genius.com/search (token) or genius.com/api/search/song → song hits. */
export function parseGeniusSearch(json: unknown): GeniusHit[] {
  const resp = ((json as { response?: unknown })?.response || {}) as Record<string, unknown>;
  const out: GeniusHit[] = [];
  const push = (h: unknown) => {
    const hh = h as { type?: string; index?: string; result?: Record<string, unknown> };
    if (!hh || (hh.type && hh.type !== 'song') || !hh.result) return;
    const hit = hitFromResult(hh.result);
    if (hit && !out.some((x) => x.id === hit.id)) out.push(hit);
  };
  if (Array.isArray(resp.hits)) (resp.hits as unknown[]).forEach(push);
  // genius.com/api/search/multi: sections [{type:'top_hit'|'song'|'lyric', hits:[...]}]
  if (Array.isArray(resp.sections)) {
    const secs = resp.sections as Array<{ type?: string; hits?: unknown[] }>;
    for (const type of ['lyric', 'top_hit', 'song']) for (const s of secs) if (s.type === type && Array.isArray(s.hits)) s.hits.forEach(push);
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    const k = e.toLowerCase();
    if (ENTITIES[k] !== undefined) return ENTITIES[k];
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return all;
  });
}

/** Cloudflare challenge / block page instead of a lyrics page. */
export function isGeniusBlocked(status: number, html: string): boolean {
  return status === 403 || status === 429 || status === 503 || /cf-chl|challenge-platform|Just a moment\.\.\.|Attention Required/i.test(html.slice(0, 20000));
}

const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'col', 'embed', 'param', 'track']);

/**
 * Lyrics from a genius.com song page: the text of every `[data-lyrics-container="true"]` block,
 * `<br>` → new line, skipping `[data-exclude-from-selection]` parts (header, contributors,
 * translations) and scripts. Section headers like `[Chorus]` are kept on their own line (callers
 * use `stripSectionHeaders` for sung lyrics only).
 */
export function extractGeniusLyrics(html: string): string {
  const src = String(html || '');
  const parts: string[] = [];
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g;
  let depth = 0; // >0 while inside a lyrics container
  let skipDepth = 0; // >0 while inside an excluded subtree
  let rawSkip = ''; // inside <script>/<style>
  let buf = '';
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(src))) {
    if (m[0].startsWith('<!--')) continue;
    const [, closing, nameRaw, attrs, selfClose, text] = m;
    if (text !== undefined) {
      if (depth > 0 && skipDepth === 0 && !rawSkip) buf += text;
      continue;
    }
    const name = nameRaw.toLowerCase();
    if (rawSkip) {
      if (closing && name === rawSkip) rawSkip = '';
      continue;
    }
    if (!closing && (name === 'script' || name === 'style')) {
      if (!selfClose) rawSkip = name;
      continue;
    }
    const isVoid = VOID_TAGS.has(name) || Boolean(selfClose);
    if (!closing) {
      if (depth === 0) {
        if (/data-lyrics-container\s*=\s*["']?true/i.test(attrs)) {
          depth = 1;
          buf = '';
        }
        continue;
      }
      if (name === 'br') {
        if (skipDepth === 0) buf += '\n';
        continue;
      }
      if (isVoid) continue;
      if (skipDepth > 0) skipDepth++;
      else if (/data-exclude-from-selection\s*=\s*["']?true/i.test(attrs)) skipDepth = 1;
      depth++;
    } else {
      if (depth === 0 || isVoid) continue;
      if (skipDepth > 0) skipDepth--;
      depth--;
      if (depth === 0) {
        parts.push(buf);
        buf = '';
      }
    }
  }
  const text = decodeEntities(parts.join('\n'))
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

/** Remove `[Verse 1]`-style headers: what is left is only what is sung. */
export function stripSectionHeaders(lyrics: string): string {
  return String(lyrics || '')
    .split(/\r?\n/)
    .filter((l) => !/^\s*\[[^\]]*\]\s*$/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ----------------------------------------- LRCLIB ----------------------------------------- */

export const LRCLIB_USER_AGENT = 'starplaylist lyric video app v1.0 (https://github.com/ourwaterfall/starplaylist)';

export interface LrcLine {
  time: number;
  text: string;
}

/**
 * `[mm:ss.xx] text` lines → timed lines (metadata tags and blank lines dropped). Same parser as the
 * sync engine (syncCore.parseSyncedLrc): [mm:ss], [mm:ss.xx(x)], [mm:ss:xx], several stamps per
 * line, a file-wide [offset:±ms] and enhanced <mm:ss.xx> word stamps.
 */
export function parseLrc(lrc: string): LrcLine[] {
  return parseSyncedLrc(lrc).map((e) => ({ time: Number(e.time.toFixed(3)), text: e.text }));
}

export interface LrclibTrackLite {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

/** Synced first (plain text of the LRC), else plain. */
export function lrclibText(t: LrclibTrackLite): { text: string; synced: boolean } {
  if (t.syncedLyrics && t.syncedLyrics.trim()) return { text: parseLrc(t.syncedLyrics).map((l) => l.text).filter(Boolean).join('\n'), synced: true };
  if (t.plainLyrics && t.plainLyrics.trim()) return { text: t.plainLyrics.trim(), synced: false };
  return { text: '', synced: false };
}

/** Rank LRCLIB tracks for a named song: name match, duration closeness, synced lyrics. */
export function rankLrclib(list: LrclibTrackLite[], want: { title: string; artist: string; durationSec?: number }): LrclibTrackLite[] {
  return list
    .filter((t) => t && t.trackName && !t.instrumental)
    .map((t) => {
      let s = nameSimilarity(t.trackName || '', want.title) * 3;
      if (want.artist) s += nameSimilarity(t.artistName || '', want.artist) * 2;
      if (want.durationSec && t.duration) s += Math.abs(t.duration - want.durationSec) <= 4 ? 1.5 : Math.abs(t.duration - want.durationSec) <= 15 ? 0.5 : 0;
      // (Dec 2026) no song length known (a clip): a full-length entry beats an entry whose length
      // says it is a snippet / mis-tagged upload (they carry odd LRC timing or only part of the song)
      else if (t.duration) s += t.duration >= 90 ? 0.4 : t.duration < 60 ? -0.6 : 0;
      if (t.syncedLyrics) s += 1;
      return { t, s };
    })
    .filter((x) => x.s >= (want.artist ? 3.5 : 2.5))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t);
}

/* ------------------------------------- Lyrics versions ------------------------------------ */

export interface LyricsVersion {
  provider: ProviderId;
  title: string;
  artist: string;
  /** Plain sung lyrics (headers removed). */
  text: string;
  synced: boolean;
  syncedLyrics?: string | null;
  lrclibId?: number;
  url?: string;
  /** 0..1 share of heard words found in order in these lyrics (null: nothing heard to compare). */
  match: number | null;
}

/** Pick the lyrics the user's order prefers among versions whose words match what is sung. */
export function pickLyricsVersion(versions: LyricsVersion[], order: ProviderId[], minMatch = 0.5): LyricsVersion | null {
  const ok = versions.filter((v) => v.text.trim() && (v.match === null || v.match >= minMatch));
  for (const p of order) {
    const forP = ok.filter((v) => v.provider === p).sort((a, b) => Number(b.synced) - Number(a.synced) || (b.match ?? 0) - (a.match ?? 0));
    if (forP[0]) return forP[0];
  }
  return null;
}

/** Stage labels shown to the user, in pipeline order. */
export const PIPELINE_STAGES = [
  { id: 'identify', label: 'Stage 1 · Find the song and its real lyrics' },
  { id: 'process', label: 'Stage 2 · Prepare the audio and lines' },
  { id: 'sync', label: 'Stage 3 · Word timing and sync' },
] as const;

/** Free providers tried BEFORE Gemini in Auto (Dec 2026: the Gemini credits ran out). */
export const FREE_FIRST_TRANSCRIPTION: TranscriptionModelId[] = ['cloudflare-whisper', 'groq-whisper'];

/** Shown next to a result: "Transcribed with Cloudflare Whisper (free)". */
export const TRANSCRIBED_WITH_LABEL: Partial<Record<TranscriptionModelId, string>> = {
  'cloudflare-whisper': 'Cloudflare Whisper (free)',
  'groq-whisper': 'Groq Whisper (free)',
  gemini: 'Gemini',
  'gemini-transcribe-1': 'Gemini Transcribe 1',
  'local-whisper': 'on-device Whisper (free)',
  'ovh-whisper': 'OVH Whisper (free)',
  deepgram: 'Deepgram Nova-3',
  assemblyai: 'AssemblyAI',
  'elevenlabs-scribe': 'ElevenLabs Scribe',
  'openrouter-whisper': 'OpenRouter Whisper',
  whisperx: 'WhisperX',
};

/**
 * When the default Gemini transcription fails (quota, rate limit, outage) the server tries these
 * in turn, each only when its key is set (2026-12-23: "make sure it always works").
 */
export const TRANSCRIPTION_FALLBACKS: TranscriptionModelId[] = ['cloudflare-whisper', 'groq-whisper', 'elevenlabs-scribe', 'deepgram', 'assemblyai', 'openrouter-whisper', 'ovh-whisper'];
