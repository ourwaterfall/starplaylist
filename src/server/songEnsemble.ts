/**
 * Server side of the free recognition ensemble (2026-12-31): every keyless text / catalogue /
 * lyric engine runs here (network calls stay on the server, the browser only sees votes) and the
 * Shazam multi-window scan + preview-audio proxy live here too.
 *
 * Engines on this side: LRCLIB, NetEase, Genius, lyrics.ovh (lyric search), iTunes, Deezer,
 * MusicBrainz (catalogue), the file-name hint and Gemini listen (only when the server has a Gemini
 * key). The audio-fingerprint engines (Shazam ×3, on-device landmark DB, preview-audio match) are
 * produced by the browser, which then merges everything with voteSongEnsemble().
 */
import express from 'express';
import {
  MUSICBRAINZ_UA,
  NETEASE_HEADERS,
  deezerSearchUrl,
  heardCoverage,
  itunesSearchUrl,
  lyricQueryFromHeard,
  lyricsOvhUrl,
  musicbrainzSearchUrl,
  neteaseLyricUrl,
  neteaseSearchUrl,
  parseDeezerSearch,
  parseItunesSearch,
  parseLyricsOvh,
  parseMusicbrainz,
  parseNeteaseLyric,
  parseNeteaseSearch,
  type LyricsHit,
  type SongHit,
} from '../utils/lyricsSources.ts';
import { nameSimilarity } from '../utils/lyricsAgent.ts';
import { lrclibText, parseLrc, type LrclibTrackLite } from '../utils/songProviders.ts';
import {
  cached,
  fetchWithRetry,
  geniusCandidates,
  geniusLyrics,
  lrclibSearch,
  lrclibVersions,
  shazamBackoffMs,
  shazamRecognize,
  cleanShazamSamples,
  type FetchLike,
} from './songProviders.ts';
import { ENSEMBLE_ENGINES, voteSongEnsemble, type EngineVote, type EnsembleEngineId, type EnsembleVerdict } from '../utils/songEnsemble.ts';
import type { ShazamSample } from '../utils/shazamSignature.ts';

/* ------------------------------------------ Types ----------------------------------------- */

export interface EnsembleRunContext {
  /** Song name to check (from Shazam, the file name, …). */
  title?: string;
  artist?: string;
  /** Words heard in this part of the audio (the app's transcript), used for lyric search + checking. */
  heard?: string;
  durationSec?: number;
  fileName?: string;
  /** One short WAV window (base64) for the Gemini listen engine. */
  audioWavBase64?: string;
  audioMime?: string;
}

export interface GeminiListenResult {
  title: string;
  artist: string;
  confidence?: number;
}

export interface EnsembleDeps {
  fetchFn?: FetchLike;
  geniusToken?: string;
  /** Injected by server.ts (the app's Gemini key + SDK); skipped when absent. */
  geminiListen?: (p: { wavBase64: string; mime: string }) => Promise<GeminiListenResult | null>;
}

export interface EngineStatus {
  engine: EnsembleEngineId;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface EnsembleRunResult {
  votes: EngineVote[];
  statuses: EngineStatus[];
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Enough words to search lyrics by and to check a lyric match? */
function heardOk(heard?: string): heard is string {
  return Boolean(heard && heard.trim().split(/\s+/).length >= 4);
}

function nameConf(want: { title?: string; artist?: string }, hit: { title: string; artist: string }): number {
  const t = want.title ? nameSimilarity(want.title, hit.title) : 0;
  const a = want.artist ? nameSimilarity(want.artist, hit.artist) : 0;
  if (want.title && want.artist) return clamp01(t * 0.65 + a * 0.35);
  return clamp01(t);
}

function pickBest<T extends { title: string; artist: string }>(hits: T[], want: { title?: string; artist?: string }, minConf = 0.4): Array<{ hit: T; conf: number }> {
  return hits
    .map((hit) => ({ hit, conf: nameConf(want, hit) }))
    .filter((x) => x.hit.title && x.conf >= minConf)
    .sort((a, b) => b.conf - a.conf);
}

async function getJson(fetchFn: FetchLike, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const resp = await fetchWithRetry(fetchFn, url, { timeoutMs: 8000, retries: 1, headers: { Accept: 'application/json', ...headers } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/* ----------------------------------------- Engines ---------------------------------------- */

/** LRCLIB: lyric-text search from the heard words, else the named song's versions. */
export async function runLrclib(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist), durationSec: ctx.durationSec };
  let tracks: LrclibTrackLite[] = [];
  if (heardOk(ctx.heard)) {
    try {
      tracks = await lrclibSearch(fetchFn, { q: lyricQueryFromHeard(ctx.heard) });
    } catch {
      tracks = [];
    }
  }
  if (!tracks.length && want.title) tracks = await lrclibVersions(fetchFn, want);
  if (!tracks.length) throw new Error('no LRCLIB result');
  const scored = tracks
    .filter((t) => t.trackName)
    .map((t) => {
      const text = lrclibText(t).text;
      const cov = heardOk(ctx.heard) && text ? heardCoverage(ctx.heard, text) : null;
      const nm = want.title ? nameConf(want, { title: t.trackName || '', artist: t.artistName || '' }) : 0;
      const s = (cov != null ? cov * 2 : 0) + nm + (t.syncedLyrics ? 0.2 : 0) + (want.durationSec && t.duration && Math.abs(t.duration - want.durationSec) <= 4 ? 0.2 : 0);
      return { t, cov, nm, s };
    })
    .sort((a, b) => b.s - a.s);
  if (!scored.length) throw new Error('no LRCLIB lyrics');
  const best = scored[0];
  if (want.title && best.nm < 0.4 && (best.cov == null || best.cov < 0.35)) throw new Error('no close LRCLIB match');
  if (!want.title && best.cov != null && best.cov < 0.25) throw new Error('LRCLIB lyric search did not match what is heard');
  const confidence = clamp01(best.cov != null ? 0.4 + 0.55 * best.cov : 0.45 + 0.4 * best.nm);
  return {
    engine: 'lrclib',
    title: best.t.trackName || '',
    artist: best.t.artistName || '',
    confidence,
    via: best.cov != null ? 'lyrics-search' : 'name-search',
    lyricMatch: best.cov,
    ...(best.t.id ? { lrclibId: best.t.id, url: `https://lrclib.net/api/get/${best.t.id}` } : {}),
  };
}

/** NetEase Cloud Music: lyric-word search (type 1006) or name search, then checks its LRC. */
export async function runNetease(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  let hits: SongHit[] = [];
  if (heardOk(ctx.heard)) {
    hits = parseNeteaseSearch(await getJson(fetchFn, neteaseSearchUrl(lyricQueryFromHeard(ctx.heard), 1006), NETEASE_HEADERS));
  }
  if (!hits.length && want.title) {
    hits = parseNeteaseSearch(await getJson(fetchFn, neteaseSearchUrl(`${want.title} ${want.artist}`.trim(), 1), NETEASE_HEADERS));
  }
  if (!hits.length) throw new Error('no NetEase result');
  const candidates: Array<{ hit: SongHit; nm: number }> = want.title
    ? pickBest(hits, want, 0.4)
        .slice(0, 2)
        .map((x) => ({ hit: x.hit, nm: x.conf }))
    : hits.slice(0, 2).map((hit) => ({ hit, nm: 0 }));
  if (!candidates.length) throw new Error('no close NetEase match');
  let best: { hit: SongHit; nm: number; cov: number | null; hasLyrics: boolean; s: number } | null = null;
  for (const c of candidates) {
    let lyr: LyricsHit | null = null;
    try {
      lyr = parseNeteaseLyric(await getJson(fetchFn, neteaseLyricUrl(c.hit.id), NETEASE_HEADERS), c.hit);
    } catch {
      lyr = null;
    }
    const cov = heardOk(ctx.heard) && lyr ? heardCoverage(ctx.heard, lyr.synced || lyr.plain || '') : null;
    const s = (cov != null ? cov * 2 : 0) + c.nm + (lyr ? 0.2 : 0);
    if (!best || s > best.s) best = { hit: c.hit, nm: c.nm, cov, hasLyrics: Boolean(lyr), s };
  }
  if (!best) throw new Error('no NetEase result');
  if (want.title && best.nm < 0.4 && (best.cov == null || best.cov < 0.35)) throw new Error('no close NetEase match');
  if (!want.title && best.cov != null && best.cov < 0.25) throw new Error('NetEase lyric search did not match what is heard');
  const confidence = clamp01(best.cov != null ? 0.35 + 0.55 * best.cov : 0.4 + 0.35 * best.nm);
  return {
    engine: 'netease',
    title: best.hit.title,
    artist: best.hit.artist,
    confidence,
    via: heardOk(ctx.heard) ? 'lyrics-search' : 'name-search',
    lyricMatch: best.cov,
    ...(best.hit.cover ? { coverArt: best.hit.cover } : {}),
  };
}

/** Genius: public search by the heard lines / by name. */
export async function runGenius(ctx: EnsembleRunContext, deps: EnsembleDeps): Promise<EngineVote | null> {
  const fetchFn = deps.fetchFn || fetch;
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  const lines = ctx.heard ? ctx.heard.split(/\r?\n+/).map((l) => l.trim()).filter((l) => l.split(/\s+/).length >= 3).slice(0, 6) : undefined;
  const cands = await geniusCandidates(fetchFn, { lines: lines && lines.length ? lines : undefined, title: want.title || undefined, artist: want.artist || undefined }, deps.geniusToken);
  const usable = cands.filter((c) => c.title && (c.via === 'lyrics-search' || !want.title || nameConf(want, c) >= 0.4));
  const first = usable[0];
  if (!first) throw new Error('no Genius result');
  const nm = want.title ? nameConf(want, first) : 0;
  const confidence = clamp01(Math.max(0.35, Math.min(0.75, (first.confidence || 0.5) * (first.via === 'lyrics-search' ? 1 : 0.85))));
  return {
    engine: 'genius',
    title: first.title,
    artist: first.artist || '',
    confidence: first.via === 'lyrics-search' ? Math.max(confidence, 0.55) : confidence,
    via: first.via === 'lyrics-search' ? 'lyrics-search' : 'name-search',
    ...(first.coverArt ? { coverArt: first.coverArt } : {}),
    ...(first.url ? { url: first.url } : {}),
  };
}

/** lyrics.ovh: needs a song name (title + artist); confirms the name and its words. */
export async function runLyricsOvh(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  if (!want.title || !want.artist) throw new Error('needs a song and artist name');
  const hit = parseLyricsOvh(await getJson(fetchFn, lyricsOvhUrl(want.artist, want.title)), want);
  if (!hit || !hit.plain) throw new Error('no lyrics.ovh result');
  const cov = heardOk(ctx.heard) ? heardCoverage(ctx.heard, hit.plain) : null;
  if (cov != null && cov < 0.25) throw new Error('lyrics.ovh lyrics do not match what is heard');
  return {
    engine: 'lyricsovh',
    title: hit.title,
    artist: hit.artist,
    confidence: clamp01(cov != null ? 0.35 + 0.55 * cov : 0.5),
    via: 'lyrics-search',
    lyricMatch: cov,
  };
}

interface ItunesRaw {
  results?: Array<Record<string, unknown>>;
}

/** iTunes Search: catalogue confirmation + the free 30 s preview URL. */
export async function runItunes(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  if (!want.title) throw new Error('needs a song name to search');
  const raw = (await getJson(fetchFn, itunesSearchUrl(`${want.title} ${want.artist}`.trim(), 8))) as ItunesRaw;
  const hits = parseItunesSearch(raw);
  const best = pickBest(hits, want, 0.4)[0];
  if (!best) throw new Error('no close iTunes match');
  const preview = new Map<string, string>();
  for (const r of raw.results || []) if (r && r.trackId != null && typeof r.previewUrl === 'string') preview.set(String(r.trackId), r.previewUrl);
  const previewUrl = preview.get(best.hit.id);
  return {
    engine: 'itunes',
    title: best.hit.title,
    artist: best.hit.artist,
    confidence: clamp01(0.35 + 0.4 * best.conf),
    via: 'name-search',
    ...(best.hit.cover ? { coverArt: best.hit.cover } : {}),
    ...(previewUrl ? { previewUrl } : {}),
  };
}

interface DeezerRaw {
  data?: Array<Record<string, unknown>>;
}

/** Deezer: catalogue confirmation + its free 30 s preview. */
export async function runDeezer(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  if (!want.title) throw new Error('needs a song name to search');
  const raw = (await getJson(fetchFn, deezerSearchUrl(`${want.title} ${want.artist}`.trim(), 8))) as DeezerRaw;
  const hits = parseDeezerSearch(raw);
  const best = pickBest(hits, want, 0.4)[0];
  if (!best) throw new Error('no close Deezer match');
  const preview = new Map<string, string>();
  for (const r of raw.data || []) if (r && r.id != null && typeof r.preview === 'string') preview.set(String(r.id), r.preview);
  const previewUrl = preview.get(best.hit.id);
  return {
    engine: 'deezer',
    title: best.hit.title,
    artist: best.hit.artist,
    confidence: clamp01(0.35 + 0.4 * best.conf),
    via: 'name-search',
    ...(best.hit.cover ? { coverArt: best.hit.cover } : {}),
    ...(previewUrl ? { previewUrl } : {}),
  };
}

let mbLastAt = 0;
let mbGate: Promise<void> = Promise.resolve();
function mbTurn<T>(fn: () => Promise<T>, gapMs = 1100): Promise<T> {
  const run = mbGate.then(async () => {
    const wait = mbLastAt + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      mbLastAt = Date.now();
    }
  });
  mbGate = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** MusicBrainz: open database confirmation (one request a second, cached). */
export async function runMusicbrainz(ctx: EnsembleRunContext, fetchFn: FetchLike): Promise<EngineVote | null> {
  const want = { title: clean(ctx.title), artist: clean(ctx.artist) };
  if (!want.title) throw new Error('needs a song name to search');
  const url = musicbrainzSearchUrl(want.title, want.artist || undefined);
  const raw = await cached(`mb:${url}`, 6 * 3600_000, () => mbTurn(() => getJson(fetchFn, url, { 'User-Agent': MUSICBRAINZ_UA })));
  const hits = parseMusicbrainz(raw);
  const best = pickBest(hits, want, 0.4)[0];
  if (!best) throw new Error('no close MusicBrainz match');
  return { engine: 'musicbrainz', title: best.hit.title, artist: best.hit.artist, confidence: clamp01(0.3 + 0.35 * best.conf), via: 'name-search' };
}

/** "Artist - Title.mp3" → { artist, title }; null when the name does not look like a song. */
export function parseFileNameSong(fileName?: string): { title: string; artist: string } | null {
  const base = String(fileName || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return null;
  const parts = base.split(/\s+[-–—]\s+|\s*–\s*/).map((p) => p.trim()).filter(Boolean);
  let artist = '';
  let title = '';
  if (parts.length >= 2) {
    artist = parts[0];
    title = parts.slice(1).join(' - ');
  } else {
    title = parts[0];
  }
  // drop bracketed extras ("(Official Audio)", "[HD]")
  title = title.replace(/[([][^)\]]*(official|audio|video|lyrics?|hd|hq|4k|mp3|visualizer)[^)\]]*[)\]]/gi, '').trim();
  if (!title || title.length < 2 || !/[a-z\p{L}]/iu.test(title)) return null;
  if (/^[\da-f]{8,}(-[\da-f]{4,})+$/i.test(title) || /^\d+$/.test(title)) return null;
  return { title, artist };
}

/** The file name / caption hint (low weight: it is only what someone typed). */
export function runFilename(ctx: EnsembleRunContext): EngineVote | null {
  const parsed = parseFileNameSong(ctx.fileName);
  if (!parsed) throw new Error('file name does not name a song');
  return { engine: 'filename', title: parsed.title, artist: parsed.artist, confidence: 0.55, via: 'file-name' };
}

/** Gemini listens to a short WAV window and names the song (only when the server has a Gemini key). */
export async function runGemini(ctx: EnsembleRunContext, deps: EnsembleDeps): Promise<EngineVote | null> {
  if (!deps.geminiListen) throw new Error('Gemini listen is off on this server (no Gemini key)');
  if (!ctx.audioWavBase64) throw new Error('no audio was sent for Gemini to listen to');
  const g = await deps.geminiListen({ wavBase64: ctx.audioWavBase64, mime: ctx.audioMime || 'audio/wav' });
  if (!g || !g.title) throw new Error('Gemini did not name a song');
  return { engine: 'gemini', title: g.title, artist: g.artist || '', confidence: clamp01(g.confidence ?? 0.6), via: 'ai-listen' };
}

/** Engines the browser runs itself (they need the audio / localStorage). */
export const CLIENT_ENGINES: EnsembleEngineId[] = ['shazam', 'shazam-speed', 'shazam-alt', 'local-fingerprint', 'preview-fingerprint'];

const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });

/**
 * Run every server-side engine for one piece of audio (a section or a whole single-song clip).
 * Each engine is isolated: a failure / missing key becomes a status line, never an exception.
 */
export async function runServerEngines(ctx: EnsembleRunContext, deps: EnsembleDeps = {}, skip: EnsembleEngineId[] = []): Promise<EnsembleRunResult> {
  const fetchFn = deps.fetchFn || fetch;
  const d: EnsembleDeps = { ...deps, fetchFn };
  const runners: Array<[EnsembleEngineId, () => Promise<EngineVote | null> | EngineVote | null]> = [
    ['lrclib', () => runLrclib(ctx, fetchFn)],
    ['netease', () => runNetease(ctx, fetchFn)],
    ['genius', () => runGenius(ctx, d)],
    ['lyricsovh', () => runLyricsOvh(ctx, fetchFn)],
    ['itunes', () => runItunes(ctx, fetchFn)],
    ['deezer', () => runDeezer(ctx, fetchFn)],
    ['musicbrainz', () => runMusicbrainz(ctx, fetchFn)],
    ['filename', () => runFilename(ctx)],
    ['gemini', () => runGemini(ctx, d)],
  ];
  const skipSet = new Set<string>([...skip, ...CLIENT_ENGINES]);
  const results = await Promise.all(
    runners
      .filter(([id]) => !skipSet.has(id))
      .map(async ([id, run]) => {
        const t0 = Date.now();
        try {
          const vote = await withTimeout(Promise.resolve(run()), 12_000, id);
          const ms = Date.now() - t0;
          if (!vote) return { vote: null as EngineVote | null, status: { engine: id, ok: false, detail: 'no result', ms } };
          return { vote, status: { engine: id, ok: true, detail: vote.via || 'voted', ms } };
        } catch (err) {
          const ms = Date.now() - t0;
          const detail = err instanceof Error ? err.message : String(err);
          return { vote: null as EngineVote | null, status: { engine: id, ok: false, detail: detail.slice(0, 160), ms } };
        }
      })
  );
  return { votes: results.map((r) => r.vote).filter((v): v is EngineVote => Boolean(v)), statuses: results.map((r) => r.status) };
}

/* ------------------------------------- Best lyrics for a song ----------------------------- */

export interface BestLyrics {
  provider: 'lrclib' | 'netease' | 'genius' | 'lyricsovh' | 'shazam';
  title: string;
  artist: string;
  /** Raw LRC text (synced) when the provider has it. */
  syncedLyrics: string | null;
  plainLyrics: string | null;
  /** Parsed timestamps (empty when only plain lyrics exist). */
  synced: Array<{ time: number; text: string }>;
  durationSec?: number;
  lrclibId?: number;
  /** How much of the heard words these lyrics contain (0..1), when checked. */
  lyricMatch: number | null;
  score: number;
}

function scoreLyrics(c: Omit<BestLyrics, 'score'>, heard?: string, want?: { title?: string; artist?: string; durationSec?: number }): number {
  const text = c.synced.length ? c.synced.map((l) => l.text).join('\n') : c.plainLyrics || '';
  const cov = heardOk(heard) && text ? heardCoverage(heard, text) : null;
  c.lyricMatch = cov;
  let s = 0;
  if (c.synced.length >= 2) s += 1.4;
  else if (c.plainLyrics) s += 0.4;
  if (cov != null) s += cov * 3;
  if (want?.title) s += nameSimilarity(want.title, c.title) * 0.8;
  if (want?.artist) s += nameSimilarity(want.artist, c.artist) * 0.4;
  if (want?.durationSec && c.durationSec) s += Math.abs(c.durationSec - want.durationSec) <= 4 ? 0.5 : Math.abs(c.durationSec - want.durationSec) <= 15 ? 0.15 : 0;
  if (c.provider === 'lrclib') s += 0.1;
  return Number(s.toFixed(3));
}

/**
 * Timed (or plain) lyrics for the song a section was recognised as: LRCLIB first, then NetEase,
 * Genius, lyrics.ovh — the one whose words match what is sung in that section wins.
 */
export async function bestLyricsForSong(fetchFn: FetchLike, p: { title: string; artist: string; heard?: string; durationSec?: number }): Promise<BestLyrics | null> {
  const title = clean(p.title);
  const artist = clean(p.artist);
  if (!title) return null;
  const want = { title, artist, durationSec: p.durationSec };
  const cands: BestLyrics[] = [];
  const tryAdd = async (fn: () => Promise<Omit<BestLyrics, 'score'> | null>) => {
    try {
      const c = await fn();
      if (!c) return;
      const has = c.synced.length >= 2 || (c.plainLyrics && c.plainLyrics.trim().length > 20);
      if (!has) return;
      const score = scoreLyrics(c, p.heard, want);
      cands.push({ ...c, score });
    } catch {
      /* this provider has nothing for this song */
    }
  };
  await Promise.all([
    tryAdd(async () => {
      const tracks = await lrclibVersions(fetchFn, want);
      const t = tracks[0];
      if (!t || !t.trackName) return null;
      const lrc = t.syncedLyrics && t.syncedLyrics.trim() ? t.syncedLyrics : null;
      return {
        provider: 'lrclib' as const,
        title: t.trackName,
        artist: t.artistName || '',
        syncedLyrics: lrc,
        plainLyrics: t.plainLyrics || (lrc ? parseLrc(lrc).map((l) => l.text).join('\n') : null),
        synced: lrc ? parseLrc(lrc) : [],
        ...(t.duration ? { durationSec: t.duration } : {}),
        ...(t.id ? { lrclibId: t.id } : {}),
        lyricMatch: null,
      };
    }),
    tryAdd(async () => {
      const hits = parseNeteaseSearch(await getJson(fetchFn, neteaseSearchUrl(`${title} ${artist}`.trim(), 1), NETEASE_HEADERS));
      const best = pickBest(hits, want, 0.4)[0];
      if (!best) return null;
      const lyr = parseNeteaseLyric(await getJson(fetchFn, neteaseLyricUrl(best.hit.id), NETEASE_HEADERS), best.hit);
      if (!lyr) return null;
      const lrc = lyr.synced && lyr.synced.trim() ? lyr.synced : null;
      return {
        provider: 'netease' as const,
        title: best.hit.title,
        artist: best.hit.artist,
        syncedLyrics: lrc,
        plainLyrics: lyr.plain,
        synced: lrc ? parseLrc(lrc) : [],
        ...(best.hit.durationSec ? { durationSec: best.hit.durationSec } : {}),
        lyricMatch: null,
      };
    }),
    tryAdd(async () => {
      const lines = heardOk(p.heard) ? p.heard.split(/\r?\n+/).map((l) => l.trim()).filter((l) => l.split(/\s+/).length >= 3).slice(0, 6) : undefined;
      const cs = await geniusCandidates(fetchFn, { lines: lines && lines.length ? lines : undefined, title, artist });
      const first = cs.find((c) => c.title && c.url);
      if (!first || !first.url) return null;
      const lyr = await geniusLyrics(fetchFn, first.url);
      if (!lyr || !lyr.text) return null;
      const plain = lyr.text.replace(/\[[^\]]+\]/g, '').trim();
      return {
        provider: 'genius' as const,
        title: first.title,
        artist: first.artist || '',
        syncedLyrics: null,
        plainLyrics: plain,
        synced: [],
        lyricMatch: null,
      };
    }),
    tryAdd(async () => {
      if (!artist) return null;
      const hit = parseLyricsOvh(await getJson(fetchFn, lyricsOvhUrl(artist, title)), want);
      if (!hit || !hit.plain) return null;
      return {
        provider: 'lyricsovh' as const,
        title: hit.title,
        artist: hit.artist,
        syncedLyrics: null,
        plainLyrics: hit.plain,
        synced: [],
        lyricMatch: null,
      };
    }),
  ]);
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

/* ------------------------------------------- Routes --------------------------------------- */

const PREVIEW_HOST_RE = /^(?:audio-ssl\.itunes\.apple\.com|(?:cdns?-preview-[a-z0-9]|cdnt-preview|cdn-preview-[a-z0-9])\.dzcdn\.net)$/i;

/** Only Apple's iTunes preview CDN and Deezer's preview CDN may be proxied. */
export function isAllowedPreviewHost(host: string): boolean {
  return PREVIEW_HOST_RE.test(String(host || ''));
}

export interface SongEnsembleRouterOptions extends EnsembleDeps {
  hasGeminiKey?: () => boolean;
  /** Optional per-request Genius token (the user's own saved key), resolved by server.ts. */
  resolveGeniusToken?: (req: express.Request) => Promise<string | undefined>;
}

export function createSongEnsembleRouter(opts: SongEnsembleRouterOptions = {}) {
  const router = express.Router();
  const fetchFn = opts.fetchFn || fetch;
  const deps: EnsembleDeps = { ...opts, fetchFn };

  router.get('/api/song-ensemble/engines', (_req, res) => {
    res.json({
      engines: ENSEMBLE_ENGINES,
      geminiListen: Boolean(opts.geminiListen),
      hasGeminiKey: opts.hasGeminiKey ? opts.hasGeminiKey() : Boolean(opts.geminiListen),
    });
  });

  router.post('/api/song-ensemble/vote', async (req, res) => {
    try {
      const b = (req.body || {}) as Record<string, unknown>;
      const ctx: EnsembleRunContext = {
        title: clean(b.title).slice(0, 160) || undefined,
        artist: clean(b.artist).slice(0, 160) || undefined,
        heard: typeof b.heard === 'string' ? b.heard.slice(0, 4000) : undefined,
        durationSec: Number(b.durationSec) > 0 ? Number(b.durationSec) : undefined,
        fileName: typeof b.fileName === 'string' ? b.fileName.slice(0, 200) : undefined,
        audioWavBase64: typeof b.audioWavBase64 === 'string' && b.audioWavBase64.length < 3_000_000 ? b.audioWavBase64 : undefined,
        audioMime: typeof b.audioMime === 'string' ? b.audioMime.slice(0, 60) : undefined,
      };
      const skip = Array.isArray(b.skip) ? (b.skip as EnsembleEngineId[]) : [];
      const token = opts.resolveGeniusToken ? await opts.resolveGeniusToken(req).catch(() => undefined) : undefined;
      const { votes, statuses } = await runServerEngines(ctx, token ? { ...deps, geniusToken: token } : deps, skip);
      const verdict: EnsembleVerdict | null = voteSongEnsemble(votes, { pinned: Boolean(b.pinned) });
      res.json({ votes, statuses, verdict });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/api/song-ensemble/lyrics', async (req, res) => {
    try {
      const b = (req.body || {}) as Record<string, unknown>;
      const title = clean(b.title).slice(0, 160);
      if (!title) {
        res.json({ lyrics: null, error: 'title is required' });
        return;
      }
      const lyrics = await bestLyricsForSong(fetchFn, {
        title,
        artist: clean(b.artist).slice(0, 160),
        heard: typeof b.heard === 'string' ? b.heard.slice(0, 4000) : undefined,
        durationSec: Number(b.durationSec) > 0 ? Number(b.durationSec) : undefined,
      });
      res.json({ lyrics });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err), lyrics: null });
    }
  });

  // Shazam scan of several windows: each window's samples are tried in order (as uploaded, then
  // speed variants) until one is accepted; a global 1.2 s spacing keeps Shazam from rate limiting.
  router.post('/api/providers/shazam-scan', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const windows = Array.isArray(body.windows) ? (body.windows as Array<Record<string, unknown>>).slice(0, 20) : [];
      const budget = Math.min(120_000, Math.max(5_000, Number(body.deadlineMs) || 70_000));
      const deadline = Date.now() + budget;
      const out: Array<Record<string, unknown>> = [];
      for (let i = 0; i < windows.length; i++) {
        const w = windows[i] || {};
        const windowIndex = Number(w.windowIndex) || i;
        const atSec = Number(w.atSec) || 0;
        const samples: ShazamSample[] = cleanShazamSamples(w.samples, 5).map((s) => ({ ...s, atSec }));
        if (!samples.length) {
          out.push({ windowIndex, atSec, match: null, error: 'no valid signature for this window' });
          continue;
        }
        if (Date.now() > deadline) {
          out.push({ windowIndex, atSec, match: null, error: 'time budget reached before this window' });
          continue;
        }
        const r = await shazamRecognize(fetchFn, samples, { deadline, spacingMs: 1200 });
        out.push({
          windowIndex,
          atSec,
          match: r.match
            ? {
                title: r.match.title,
                artist: r.match.artist,
                ...(r.match.coverArt ? { coverArt: r.match.coverArt } : {}),
                ...(r.match.url ? { url: r.match.url } : {}),
                ...(r.match.album ? { album: r.match.album } : {}),
                ...(r.match.speed ? { speed: r.match.speed } : {}),
              }
            : null,
          offsetSec: typeof r.offsetSec === 'number' ? r.offsetSec : null,
          speed: r.match?.speed ?? r.sample?.speed ?? 1,
          ...(r.error ? { error: r.error } : {}),
          ...(r.lyrics ? { lyrics: r.lyrics } : {}),
        });
        const backoff = shazamBackoffMs();
        if (backoff > 8000) {
          for (let k = i + 1; k < windows.length; k++) {
            out.push({ windowIndex: Number(windows[k]?.windowIndex) || k, atSec: Number(windows[k]?.atSec) || 0, match: null, error: `Shazam asked to slow down (${Math.ceil(backoff / 1000)} s)` });
          }
          break;
        }
      }
      res.json({ windows: out, backoffMs: shazamBackoffMs() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err), windows: [] });
    }
  });

  // Free 30 s previews (iTunes / Deezer) for the preview-audio fingerprint engine; restricted hosts.
  router.get('/api/song-ensemble/preview', async (req, res) => {
    try {
      const raw = String(req.query.url || '');
      let u: URL;
      try {
        u = new URL(raw);
      } catch {
        res.status(400).json({ error: 'bad url' });
        return;
      }
      if (u.protocol !== 'https:' || !isAllowedPreviewHost(u.hostname)) {
        res.status(400).json({ error: 'preview host not allowed' });
        return;
      }
      const resp = await fetchWithRetry(fetchFn, u.toString(), { timeoutMs: 10_000, retries: 1, headers: { Accept: 'audio/*' } });
      if (!resp.ok) {
        res.status(502).json({ error: `preview HTTP ${resp.status}` });
        return;
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > 6_000_000) {
        res.status(413).json({ error: 'preview too large' });
        return;
      }
      res.setHeader('Content-Type', resp.headers.get('content-type') || 'audio/mp4');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(buf);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
