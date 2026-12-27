/**
 * Server side of the song / lyrics providers: Shazam, Genius, LRCLIB (network calls with
 * timeouts, retries, rate-limit handling and a small in-memory cache) plus their HTTP routes.
 * No key is needed for any of them; GENIUS_ACCESS_TOKEN (env or the user's saved key) only adds
 * the official Genius API and annotations. Keys never reach the browser.
 */
import crypto from 'crypto';
import express from 'express';
import {
  LRCLIB_USER_AGENT,
  extractGeniusLyrics,
  isGeniusBlocked,
  lrclibText,
  parseGeniusSearch,
  parseShazamResponse,
  rankLrclib,
  shazamRequestBody,
  shazamTagUrl,
  stripSectionHeaders,
  type GeniusHit,
  type LrclibTrackLite,
  type ProviderCandidate,
  type ShazamParsed,
  acceptShazamMatch,
} from '../utils/songProviders.ts';
import { signatureCrcOk, SIG_DATA_URI_PREFIX, type ShazamSample } from '../utils/shazamSignature.ts';

export type FetchLike = typeof fetch;

/* ------------------------------------------ Plumbing ----------------------------------------- */

interface CacheEntry {
  at: number;
  value: unknown;
}
const cache = new Map<string, CacheEntry>();
const CACHE_MAX = 500;

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await fn();
  // failures (null) are cached briefly only, so a hiccup is retried soon
  cache.set(key, { at: value === null ? Date.now() - ttlMs + 60_000 : Date.now(), value });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return value;
}

export function clearProviderCache() {
  cache.clear();
}

/** Remembers a "slow down" answer per host so we stop calling it until it is over. */
const backoffUntil = new Map<string, number>();

export class ProviderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** fetch with a timeout, retries on network errors / 5xx, and 429 handling (retry-after ≤ 4 s). */
export async function fetchWithRetry(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit & { timeoutMs?: number; retries?: number } = {}
): Promise<Response> {
  const host = new URL(url).host;
  const until = backoffUntil.get(host) || 0;
  if (until > Date.now()) throw new ProviderError(`${host} asked us to slow down; try again in ${Math.ceil((until - Date.now()) / 1000)} s`, 429);
  const retries = init.retries ?? 2;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 8000);
    try {
      const resp = await fetchFn(url, { ...init, signal: ctrl.signal });
      if (resp.status === 429) {
        const ra = Number(resp.headers.get('retry-after'));
        const waitMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000 * (attempt + 1);
        if (waitMs > 4000 || attempt === retries) {
          backoffUntil.set(host, Date.now() + Math.min(waitMs, 10 * 60_000));
          return resp;
        }
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (resp.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/* ------------------------------------------- Shazam ------------------------------------------ */

const SHAZAM_UAS = [
  'Shazam/3685 CFNetwork/1197 Darwin/20.0.0',
  'Shazam/3685 CFNetwork/1220.1 Darwin/20.3.0',
  'Shazam/3685 CFNetwork/1240.0.4 Darwin/20.6.0',
];

export interface ShazamResult extends ShazamParsed {
  tried: number;
  sample?: Pick<ShazamSample, 'atSec' | 'speed'>;
  error?: string;
}

/** Recognise one signature (the same POST ShazamIO's recognize() sends). */
export async function shazamRecognizeOne(fetchFn: FetchLike, sample: Pick<ShazamSample, 'uri' | 'samplems' | 'speed'>, lang = 'en-US', country = 'US'): Promise<ShazamParsed> {
  const url = shazamTagUrl(crypto.randomUUID(), crypto.randomUUID(), lang, country);
  const resp = await fetchWithRetry(fetchFn, url, {
    method: 'POST',
    timeoutMs: 10_000,
    retries: 1,
    headers: {
      'X-Shazam-Platform': 'IPHONE',
      'X-Shazam-AppVersion': '14.1.0',
      Accept: '*/*',
      'Accept-Language': lang,
      'Content-Type': 'application/json',
      'User-Agent': SHAZAM_UAS[Math.floor(Math.random() * SHAZAM_UAS.length)],
    },
    body: JSON.stringify(shazamRequestBody(sample.uri, sample.samplems)),
  });
  if (resp.status === 429) throw new ProviderError('Shazam is rate limiting this server right now', 429);
  if (!resp.ok) throw new ProviderError(`Shazam answered HTTP ${resp.status}`, resp.status);
  return parseShazamResponse(await resp.json(), sample.speed || 1);
}

/** Valid, small signatures only (they come from the browser). */
export function cleanShazamSamples(raw: unknown, max = 14): ShazamSample[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: ShazamSample[] = [];
  for (const x of list) {
    const s = x as Partial<ShazamSample>;
    if (!s || typeof s.uri !== 'string' || !s.uri.startsWith(SIG_DATA_URI_PREFIX) || s.uri.length > 200_000) continue;
    if (!signatureCrcOk(s.uri)) continue;
    const samplems = Math.round(Number(s.samplems));
    if (!(samplems > 1000 && samplems < 60_000)) continue;
    out.push({ uri: s.uri, samplems, atSec: Number(s.atSec) || 0, speed: Number(s.speed) > 0.5 && Number(s.speed) < 2 ? Number(s.speed) : 1 });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Try samples in order (as uploaded first, then sped-up / slowed corrections) until Shazam gives a
 * trustworthy match (see acceptShazamMatch: a wrong song has a large, inconsistent skew). Shazam
 * rate-limits after a few quick tags, so tries are spaced out and a 429 stops the run.
 */
/**
 * One Shazam tag at a time for the whole server, at least `gapMs` apart (2026-12-27): a batch of 5
 * imports each sending 6 signatures got "Shazam is rate limiting this server" after the FIRST tag,
 * so most clips had no Shazam position and their lyrics were placed by text alone - the wrong
 * chorus / verse ("it sometimes chooses the wrong song lyrics section even if the song is identified").
 */
let shazamGate: Promise<void> = Promise.resolve();
let shazamLastAt = 0;
export function shazamTurn<T>(fn: () => Promise<T>, gapMs = 1500): Promise<T> {
  const run = shazamGate.then(async () => {
    const wait = shazamLastAt + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      shazamLastAt = Date.now();
    }
  });
  shazamGate = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** How long Shazam asked this server to wait (0 when it did not). */
export function shazamBackoffMs(): number {
  const host = 'amp.shazam.com';
  return Math.max(0, (backoffUntil.get(host) || 0) - Date.now());
}

export async function shazamRecognize(fetchFn: FetchLike, samples: ShazamSample[], opts: { deadline?: number; spacingMs?: number } = {}): Promise<ShazamResult> {
  let tried = 0;
  let lastError = '';
  let rejected: ShazamParsed['match'] = null;
  const ordered = [...samples.filter((s) => s.speed === 1), ...samples.filter((s) => s.speed !== 1)];
  const gap = opts.spacingMs ?? 1500;
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    if (opts.deadline && Date.now() > opts.deadline) break;
    tried++;
    try {
      const key = `shazam:${crypto.createHash('sha1').update(s.uri).digest('hex')}`;
      const r = await cached(key, 6 * 3600_000, () => shazamTurn(() => shazamRecognizeOne(fetchFn, s), gap));
      const ok = acceptShazamMatch(r, s.speed);
      if (r.match && ok) return { ...r, match: { ...r.match, speed: ok.speed }, tried, sample: { atSec: s.atSec, speed: s.speed } };
      if (r.match && !rejected) rejected = r.match;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if ((err as ProviderError).status === 429) {
        // a short "slow down" is waited out (the same sample again) while the deadline allows; a long one ends the run
        const wait = Math.max(shazamBackoffMs(), 2500);
        if (opts.deadline && Date.now() + wait + 1500 < opts.deadline && wait <= 12_000) {
          await new Promise((r) => setTimeout(r, wait));
          i--;
          tried--;
          continue;
        }
        break;
      }
    }
  }
  return {
    match: null,
    lyrics: null,
    tried,
    ...(lastError ? { error: lastError } : rejected ? { error: `Shazam suggested "${rejected.title}" but its timing did not fit this audio, so it was not used` } : {}),
  };
}

/* ------------------------------------------- Genius ------------------------------------------ */

const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/** Song search: the official API when a token is available, else the public genius.com search. */
export async function geniusSearch(fetchFn: FetchLike, q: string, token?: string): Promise<GeniusHit[]> {
  const query = q.trim().slice(0, 200);
  if (!query) return [];
  return cached(`genius:search:${token ? 't' : 'p'}:${query.toLowerCase()}`, 24 * 3600_000, async () => {
    if (token) {
      try {
        const resp = await fetchWithRetry(fetchFn, `https://api.genius.com/search?q=${encodeURIComponent(query)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          timeoutMs: 7000,
        });
        if (resp.ok) return parseGeniusSearch(await resp.json());
      } catch {
        /* fall back to the public search */
      }
    }
    const resp = await fetchWithRetry(fetchFn, `https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json', 'Accept-Language': 'en-US,en;q=0.9' },
      timeoutMs: 7000,
    });
    if (!resp.ok) throw new ProviderError(resp.status === 403 ? 'Genius blocked the search from this server (Cloudflare)' : `Genius search HTTP ${resp.status}`, resp.status);
    return parseGeniusSearch(await resp.json());
  });
}

/** One song's metadata by id (official API; needs a token). */
export async function geniusSong(fetchFn: FetchLike, id: number, token: string): Promise<GeniusHit | null> {
  const resp = await fetchWithRetry(fetchFn, `https://api.genius.com/songs/${id}`, { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 7000 });
  if (!resp.ok) return null;
  const j = (await resp.json()) as { response?: { song?: Record<string, unknown> } };
  const s = j.response?.song;
  return s && typeof s.url === 'string' ? (parseGeniusSearch({ response: { hits: [{ type: 'song', result: s }] } })[0] ?? null) : null;
}

export interface GeniusLyrics {
  text: string;
  /** With [Section] headers. */
  withHeaders: string;
  url: string;
  via: 'page' | 'gemini-url-context';
}

/**
 * Lyrics from the song's genius.com page. When Genius' Cloudflare blocks this server, an optional
 * `fallback` (Gemini URL-context reading the same page from Google's side) is tried.
 */
export async function geniusLyrics(fetchFn: FetchLike, pageUrl: string, fallback?: (url: string) => Promise<string>): Promise<GeniusLyrics | null> {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (!/(^|\.)genius\.com$/i.test(url.hostname)) return null;
  return cached(`genius:lyrics:${url.href}`, 7 * 24 * 3600_000, async () => {
    let blocked = false;
    try {
      const resp = await fetchWithRetry(fetchFn, url.href, { headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' }, timeoutMs: 9000, retries: 1 });
      const html = await resp.text();
      if (isGeniusBlocked(resp.status, html)) blocked = true;
      else if (resp.ok) {
        const withHeaders = extractGeniusLyrics(html);
        if (withHeaders) return { text: stripSectionHeaders(withHeaders), withHeaders, url: url.href, via: 'page' as const };
      }
    } catch {
      blocked = true;
    }
    void blocked;
    if (fallback) {
      const t = await fallback(url.href).catch(() => '');
      if (t && t.trim().split('\n').length >= 4) return { text: stripSectionHeaders(t), withHeaders: t.trim(), url: url.href, via: 'gemini-url-context' as const };
    }
    return null;
  });
}

/** Annotations (referents) of a song — official API, token only (optional extra). */
export async function geniusReferents(fetchFn: FetchLike, songId: number, token: string): Promise<Array<{ fragment: string; annotation: string; url?: string }>> {
  return cached(`genius:ref:${songId}`, 24 * 3600_000, async () => {
    const resp = await fetchWithRetry(fetchFn, `https://api.genius.com/referents?song_id=${songId}&text_format=plain&per_page=50`, {
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 8000,
    });
    if (!resp.ok) throw new ProviderError(`Genius referents HTTP ${resp.status}`, resp.status);
    const j = (await resp.json()) as { response?: { referents?: Array<Record<string, unknown>> } };
    return (j.response?.referents || [])
      .map((r) => {
        const ann = Array.isArray(r.annotations) ? (r.annotations as Array<{ body?: { plain?: string } }>)[0] : undefined;
        return { fragment: String(r.fragment || ''), annotation: String(ann?.body?.plain || '').slice(0, 2000), url: typeof r.url === 'string' ? r.url : undefined };
      })
      .filter((x) => x.fragment && x.annotation);
  });
}

/** Genius candidates for a song: search by heard lyric lines (strongest) and by name. */
export async function geniusCandidates(fetchFn: FetchLike, params: { lines?: string[]; title?: string; artist?: string }, token?: string): Promise<ProviderCandidate[]> {
  const out: ProviderCandidate[] = [];
  const add = (hits: GeniusHit[], via: string, conf: number) => {
    for (const h of hits.slice(0, 3)) {
      if (out.some((o) => o.geniusId === h.id)) continue;
      out.push({ provider: 'genius', title: h.title, artist: h.artist, coverArt: h.coverArt, url: h.url, geniusId: h.id, confidence: conf, via });
    }
  };
  const lines = (params.lines || []).filter((l) => l.split(/\s+/).length >= 4).slice(0, 2);
  for (const l of lines) {
    try {
      add(await geniusSearch(fetchFn, l, token), 'lyrics-search', 0.7);
    } catch {
      break;
    }
  }
  if (params.title) {
    try {
      add(await geniusSearch(fetchFn, `${params.title} ${params.artist || ''}`.trim(), token), 'name-search', 0.6);
    } catch {
      /* blocked or down: other providers carry on */
    }
  }
  return out;
}

/* ------------------------------------------- LRCLIB ------------------------------------------ */

const LRCLIB = 'https://lrclib.net/api';

async function lrclibJson(fetchFn: FetchLike, path: string): Promise<unknown> {
  return cached(`lrclib:${path}`, 6 * 3600_000, async () => {
    const resp = await fetchWithRetry(fetchFn, `${LRCLIB}${path}`, {
      headers: { 'User-Agent': LRCLIB_USER_AGENT, 'Lrclib-Client': LRCLIB_USER_AGENT, Accept: 'application/json' },
      timeoutMs: 6000,
    });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new ProviderError(`LRCLIB HTTP ${resp.status}`, resp.status);
    return resp.json();
  });
}

/** /api/get (exact signature; may fetch from external sources) or /api/get-cached (internal only). */
export async function lrclibGet(fetchFn: FetchLike, p: { title: string; artist: string; album?: string; durationSec?: number }, cachedOnly = false): Promise<LrclibTrackLite | null> {
  if (!p.title || !p.artist) return null;
  const q = new URLSearchParams({ track_name: p.title, artist_name: p.artist });
  if (p.album) q.set('album_name', p.album);
  if (p.durationSec) q.set('duration', String(Math.round(p.durationSec)));
  return ((await lrclibJson(fetchFn, `/${cachedOnly ? 'get-cached' : 'get'}?${q}`).catch(() => null)) as LrclibTrackLite | null) || null;
}

export async function lrclibGetById(fetchFn: FetchLike, id: number): Promise<LrclibTrackLite | null> {
  return ((await lrclibJson(fetchFn, `/get/${id}`).catch(() => null)) as LrclibTrackLite | null) || null;
}

export async function lrclibSearch(fetchFn: FetchLike, p: { q?: string; title?: string; artist?: string; album?: string }): Promise<LrclibTrackLite[]> {
  const q = new URLSearchParams();
  if (p.q) q.set('q', p.q);
  if (p.title) q.set('track_name', p.title);
  if (p.artist) q.set('artist_name', p.artist);
  if (p.album) q.set('album_name', p.album);
  if ([...q.keys()].length === 0) return [];
  const j = await lrclibJson(fetchFn, `/search?${q}`).catch(() => null);
  return Array.isArray(j) ? (j as LrclibTrackLite[]).slice(0, 20) : [];
}

/**
 * Best LRCLIB versions of a named song: get-cached → get (exact, with duration) → search.
 * Synced lyrics first.
 */
export async function lrclibVersions(fetchFn: FetchLike, p: { title: string; artist: string; album?: string; durationSec?: number }): Promise<LrclibTrackLite[]> {
  const [exactCached, s1, s2] = await Promise.all([
    lrclibGet(fetchFn, p, true),
    lrclibSearch(fetchFn, { title: p.title, artist: p.artist }),
    lrclibSearch(fetchFn, { q: `${p.title} ${p.artist}`.trim() }),
  ]);
  const exact = exactCached || (await lrclibGet(fetchFn, p, false));
  const seen = new Set<number>();
  const all: LrclibTrackLite[] = [];
  for (const t of [exact, ...s1, ...s2]) {
    if (!t || typeof t.id !== 'number' || seen.has(t.id)) continue;
    seen.add(t.id);
    all.push(t);
  }
  const ranked = rankLrclib(all, p);
  if (exact && !ranked.includes(exact)) ranked.unshift(exact);
  return ranked.slice(0, 8);
}

export function lrclibToCandidate(t: LrclibTrackLite): ProviderCandidate {
  return {
    provider: 'lrclib',
    title: t.trackName || '',
    artist: t.artistName || '',
    album: t.albumName,
    durationSec: t.duration,
    lrclibId: t.id,
    hasSyncedLyrics: Boolean(t.syncedLyrics),
    url: t.id ? `https://lrclib.net/api/get/${t.id}` : undefined,
    confidence: 0.6,
    via: 'name-search',
  };
}

export { lrclibText };

/* -------------------------------------------- Routes ----------------------------------------- */

export interface ProviderRouteOptions {
  fetchFn?: FetchLike;
  /** The Genius token for this request (env first, then the signed-in user's saved key). */
  geniusToken: (req: express.Request) => Promise<string | undefined>;
  /** Gemini URL-context reader used when genius.com blocks the server (optional). */
  readPageWithGemini?: (url: string) => Promise<string>;
  /** Which keys are available for this request (no values). */
  keyStatus: (req: express.Request) => Promise<Record<string, boolean>>;
}

export function createSongProviderRoutes(opts: ProviderRouteOptions) {
  const router = express.Router();
  const f = opts.fetchFn || fetch;
  const fail = (res: express.Response, err: unknown) => {
    const status = (err as ProviderError).status;
    res.status(status === 429 ? 429 : status === 403 ? 502 : 502).json({ error: err instanceof Error ? err.message : String(err) });
  };

  router.get('/api/providers/status', async (req, res) => {
    const keys = await opts.keyStatus(req).catch(() => ({}));
    res.json({
      providers: { shazam: true, genius: true, lrclib: true, gemini: Boolean(process.env.GEMINI_API_KEY) },
      geniusToken: Boolean((keys as Record<string, boolean>).genius),
      keys,
    });
  });

  router.post('/api/providers/shazam', express.json({ limit: '3mb' }), async (req, res) => {
    const samples = cleanShazamSamples((req.body as { samples?: unknown })?.samples);
    if (samples.length === 0) return res.status(400).json({ error: 'Send Shazam signatures (samples) made from the audio.' });
    try {
      res.json(await shazamRecognize(f, samples, { deadline: Date.now() + 25_000 }));
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/providers/genius/search', async (req, res) => {
    try {
      const hits = await geniusSearch(f, String(req.query.q || ''), await opts.geniusToken(req));
      res.json({ hits });
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/providers/genius/lyrics', async (req, res) => {
    try {
      let url = String(req.query.url || '');
      const id = Number(req.query.id);
      const token = await opts.geniusToken(req);
      if (!url && Number.isInteger(id) && id > 0 && token) url = (await geniusSong(f, id, token))?.url || '';
      if (!url) return res.status(400).json({ error: 'url (a genius.com song page) or id is required' });
      const lyr = await geniusLyrics(f, url, opts.readPageWithGemini);
      if (!lyr) return res.status(404).json({ error: 'No lyrics found on that Genius page (or Genius blocked the server).' });
      res.json(lyr);
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/providers/genius/referents', async (req, res) => {
    const token = await opts.geniusToken(req);
    if (!token) return res.status(400).json({ error: 'Annotations need a Genius access token (GENIUS_ACCESS_TOKEN or Settings → API keys).' });
    const id = Number(req.query.song_id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'song_id is required' });
    try {
      res.json({ referents: await geniusReferents(f, id, token) });
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/providers/lrclib/search', async (req, res) => {
    try {
      res.json({
        tracks: await lrclibSearch(f, {
          q: String(req.query.q || '') || undefined,
          title: String(req.query.track_name || req.query.title || '') || undefined,
          artist: String(req.query.artist_name || req.query.artist || '') || undefined,
          album: String(req.query.album_name || '') || undefined,
        }),
      });
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/api/providers/lrclib/get', async (req, res) => {
    const id = Number(req.query.id);
    if (Number.isInteger(id) && id > 0) return res.json({ track: await lrclibGetById(f, id) });
    const title = String(req.query.track_name || req.query.title || '').trim();
    const artist = String(req.query.artist_name || req.query.artist || '').trim();
    if (!title || !artist) return res.status(400).json({ error: 'track_name and artist_name are required' });
    const p = { title, artist, album: String(req.query.album_name || '') || undefined, durationSec: Number(req.query.duration) || undefined };
    res.json({ track: (await lrclibGet(f, p, String(req.query.cached || '') === '1')) || null });
  });

  /** Every lyrics version we can find for a named song (the "pick another version" list). */
  router.get('/api/providers/lyrics-versions', async (req, res) => {
    const title = String(req.query.title || '').trim().slice(0, 160);
    const artist = String(req.query.artist || '').trim().slice(0, 160);
    const durationSec = Number(req.query.durationSec) || undefined;
    if (!title) return res.status(400).json({ error: 'title is required' });
    const token = await opts.geniusToken(req);
    const [lr, gh] = await Promise.all([
      lrclibVersions(f, { title, artist, durationSec }).catch(() => []),
      geniusSearch(f, `${title} ${artist}`.trim(), token).catch(() => [] as GeniusHit[]),
    ]);
    res.json({
      versions: [
        ...lr.map((t) => ({ provider: 'lrclib', title: t.trackName, artist: t.artistName, album: t.albumName, durationSec: t.duration, lrclibId: t.id, synced: Boolean(t.syncedLyrics) })),
        ...gh.slice(0, 4).map((h) => ({ provider: 'genius', title: h.title, artist: h.artist, url: h.url, geniusId: h.id, coverArt: h.coverArt, synced: false })),
      ],
    });
  });

  return router;
}
