/**
 * Free lyric + song-search sources beyond LRCLIB / Genius / Shazam (2026-12-26), all keyless and
 * checked live that day (recorded answers in __fixtures__/lyrics/):
 *
 *   NetEase Cloud Music  search by name AND by lyric words (type 1006), synced LRC   (server only)
 *   Kugou                lyric search by "artist - title" + duration, synced LRC (base64)
 *   QQ Music             search + synced LRC (needs the y.qq.com Referer → server only)
 *   lyrics.ovh           plain lyrics by artist / title
 *   iTunes Search        name → title, artist, length, cover (no lyrics)
 *   Deezer search        name → title, artist, length (no lyrics without sign-in)
 *   MusicBrainz          name → recording, length (1 request a second, needs a User-Agent)
 *
 * Not used: Musixmatch (its desktop token came back blank / captcha, and its terms forbid it),
 * Megalobiz (HTML scraping only). Every fetch is done by the server with a timeout and a cache.
 *
 * Pure: URL builders, answer parsers and the ranking; no network here.
 */
import { parseLrcText } from './transcribeRescue.ts';
import type { MoreLyricsSource } from './moreLyrics.ts';
import { stripAlternatingTranslation, stripTranslationRows } from './lyricLanguage.ts';

export type FreeLyricsSource = 'netease' | 'kugou' | 'qq' | 'lyrics-ovh' | 'itunes' | 'deezer' | 'musicbrainz' | 'lrclib' | MoreLyricsSource;

export interface SongHit {
  source: FreeLyricsSource;
  /** The source's own id (to fetch its lyrics). */
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  cover?: string;
  /** Kugou needs this with the id. */
  accessKey?: string;
}

export interface LyricsHit {
  source: FreeLyricsSource;
  title: string;
  artist: string;
  durationSec?: number;
  synced: string | null;
  plain: string | null;
  /** The source timed every word too (moreLyrics.ts); `synced` keeps the line starts. */
  wordLevel?: boolean;
}

export const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const enc = encodeURIComponent;

/* ------------------------------------- NetEase ------------------------------------- */

/** type 1 = songs by name, 1006 = songs by lyric words. */
export const neteaseSearchUrl = (q: string, type: 1 | 1006 = 1, limit = 6) => `https://music.163.com/api/cloudsearch/pc?s=${enc(q)}&type=${type}&limit=${limit}`;
export const neteaseLyricUrl = (id: string) => `https://music.163.com/api/song/lyric?id=${enc(id)}&lv=1&kv=1&tv=-1`;
export const NETEASE_HEADERS = { Referer: 'https://music.163.com/', 'User-Agent': UA };

export function parseNeteaseSearch(j: unknown): SongHit[] {
  const songs = ((j as { result?: { songs?: unknown[] } })?.result?.songs || []) as Array<Record<string, unknown>>;
  return songs.map((s) => ({
    source: 'netease' as const,
    id: String(s.id ?? ''),
    title: String(s.name ?? ''),
    artist: ((s.ar || s.artists || []) as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(', '),
    album: String(((s.al || s.album) as { name?: string } | undefined)?.name ?? '') || undefined,
    durationSec: Number(s.dt ?? s.duration) > 0 ? Math.round(Number(s.dt ?? s.duration) / 100) / 10 : undefined,
    cover: String(((s.al || s.album) as { picUrl?: string } | undefined)?.picUrl ?? '') || undefined,
  })).filter((h) => h.id && h.title);
}

/** Credit lines NetEase puts at the top ("作词 : …", "Composer : …") are dropped. */
const CREDIT = /^\s*\[[\d:.]+\]\s*(作词|作曲|编曲|制作人|混音|母带|lyricist|composer|arranger|producer|written by|lyrics by)\s*[:：]/i;

export function cleanLrc(lrc: string): string {
  return String(lrc || '')
    .split(/\r?\n/)
    .filter((l) => !CREDIT.test(l) && !/^\s*\[(ti|ar|al|by|offset|id|length|re|ve):/i.test(l))
    .join('\n')
    .trim();
}

export function parseNeteaseLyric(j: unknown, hit: Pick<SongHit, 'title' | 'artist' | 'durationSec'>): LyricsHit | null {
  const lrc = cleanLrc(String((j as { lrc?: { lyric?: string } })?.lrc?.lyric || ''));
  if (!lrc) return null;
  return toLyricsHit('netease', hit, lrc);
}

/* ------------------------------------- Kugou ------------------------------------- */

export const kugouSearchUrl = (artist: string, title: string, durationSec?: number) =>
  `https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${enc(`${artist} - ${title}`)}&duration=${durationSec ? Math.round(durationSec * 1000) : ''}&hash=`;
export const kugouDownloadUrl = (id: string, accessKey: string) => `https://lyrics.kugou.com/download?ver=1&client=pc&id=${enc(id)}&accesskey=${enc(accessKey)}&fmt=lrc&charset=utf8`;

export function parseKugouSearch(j: unknown): SongHit[] {
  const c = ((j as { candidates?: unknown[] })?.candidates || []) as Array<Record<string, unknown>>;
  return c.map((x) => ({ source: 'kugou' as const, id: String(x.id ?? ''), accessKey: String(x.accesskey ?? ''), title: String(x.song ?? ''), artist: String(x.singer ?? ''), durationSec: Number(x.duration) > 0 ? Number(x.duration) / 1000 : undefined })).filter((h) => h.id && h.accessKey);
}

/** base64 decoder that works in the browser and Node (no Buffer). */
export function b64ToUtf8(b64: string): string {
  const bin = typeof atob === 'function' ? atob(b64) : '';
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

export function parseKugouDownload(j: unknown, hit: Pick<SongHit, 'title' | 'artist' | 'durationSec'>): LyricsHit | null {
  const content = String((j as { content?: string })?.content || '');
  if (!content) return null;
  let lrc = '';
  try {
    lrc = b64ToUtf8(content);
  } catch {
    return null;
  }
  // first line is "No Idea (Explicit) - Don Toliver" at 00:00: a title card, not lyrics
  const lines = cleanLrc(lrc).split('\n');
  if (lines.length && /^\[00:00[.:]00\]/.test(lines[0]) && / - /.test(lines[0])) lines.shift();
  return toLyricsHit('kugou', hit, lines.join('\n'));
}

/* ------------------------------------- QQ Music ------------------------------------- */

export const qqSearchUrl = (q: string, n = 5) => `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${enc(q)}&format=json&p=1&n=${n}`;
export const qqLyricUrl = (songmid: string) => `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc(songmid)}&format=json&nobase64=1&g_tk=5381`;
export const QQ_HEADERS = { Referer: 'https://y.qq.com/', 'User-Agent': UA };

export function parseQqSearch(j: unknown): SongHit[] {
  const list = ((j as { data?: { song?: { list?: unknown[] } } })?.data?.song?.list || []) as Array<Record<string, unknown>>;
  return list.map((s) => ({ source: 'qq' as const, id: String(s.songmid ?? ''), title: String(s.songname ?? ''), artist: ((s.singer || []) as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(', '), album: String(s.albumname ?? '') || undefined, durationSec: Number(s.interval) || undefined })).filter((h) => h.id && h.title);
}

export function parseQqLyric(j: unknown, hit: Pick<SongHit, 'title' | 'artist' | 'durationSec'>): LyricsHit | null {
  const raw = String((j as { lyric?: string })?.lyric || '');
  if (!raw) return null;
  const decoded = raw.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const lines = cleanLrc(decoded).split('\n');
  if (lines.length && /^\[00:00[.:]00\]/.test(lines[0]) && / - /.test(lines[0])) lines.shift();
  return toLyricsHit('qq', hit, lines.join('\n'));
}

/* ------------------------------------- lyrics.ovh / iTunes / Deezer / MusicBrainz ------------------------------------- */

export const lyricsOvhUrl = (artist: string, title: string) => `https://api.lyrics.ovh/v1/${enc(artist)}/${enc(title)}`;
export function parseLyricsOvh(j: unknown, hit: Pick<SongHit, 'title' | 'artist'>): LyricsHit | null {
  const text = String((j as { lyrics?: string })?.lyrics || '').replace(/^Paroles de la chanson[^\n]*\n/i, '').trim();
  return text ? { source: 'lyrics-ovh', title: hit.title, artist: hit.artist, synced: null, plain: text } : null;
}

export const itunesSearchUrl = (q: string, limit = 6) => `https://itunes.apple.com/search?term=${enc(q)}&media=music&entity=song&limit=${limit}`;
export function parseItunesSearch(j: unknown): SongHit[] {
  const r = ((j as { results?: unknown[] })?.results || []) as Array<Record<string, unknown>>;
  return r.map((x) => ({ source: 'itunes' as const, id: String(x.trackId ?? ''), title: String(x.trackName ?? ''), artist: String(x.artistName ?? ''), album: String(x.collectionName ?? '') || undefined, durationSec: Number(x.trackTimeMillis) > 0 ? Number(x.trackTimeMillis) / 1000 : undefined, cover: String(x.artworkUrl100 ?? '') || undefined })).filter((h) => h.id && h.title);
}

export const deezerSearchUrl = (q: string, limit = 6) => `https://api.deezer.com/search?q=${enc(q)}&limit=${limit}`;
export function parseDeezerSearch(j: unknown): SongHit[] {
  const r = ((j as { data?: unknown[] })?.data || []) as Array<Record<string, unknown>>;
  return r.map((x) => ({ source: 'deezer' as const, id: String(x.id ?? ''), title: String(x.title ?? ''), artist: String((x.artist as { name?: string } | undefined)?.name ?? ''), album: String((x.album as { title?: string } | undefined)?.title ?? '') || undefined, durationSec: Number(x.duration) || undefined, cover: String((x.album as { cover_medium?: string } | undefined)?.cover_medium ?? '') || undefined })).filter((h) => h.id && h.title);
}

export const musicbrainzSearchUrl = (title: string, artist?: string) =>
  `https://musicbrainz.org/ws/2/recording?query=${enc(`recording:"${title}"${artist ? ` AND artist:"${artist}"` : ''}`)}&fmt=json&limit=5`;
export const MUSICBRAINZ_UA = 'ourstarplaylist/1.0 ( ourstarplaylist@gmail.com )';
export function parseMusicbrainz(j: unknown): SongHit[] {
  const r = ((j as { recordings?: unknown[] })?.recordings || []) as Array<Record<string, unknown>>;
  return r.map((x) => ({ source: 'musicbrainz' as const, id: String(x.id ?? ''), title: String(x.title ?? ''), artist: ((x['artist-credit'] || []) as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(', '), durationSec: Number(x.length) > 0 ? Number(x.length) / 1000 : undefined })).filter((h) => h.id && h.title);
}

/* ------------------------------------- shared ------------------------------------- */

function toLyricsHit(source: FreeLyricsSource, hit: Pick<SongHit, 'title' | 'artist' | 'durationSec'>, lrcIn: string): LyricsHit | null {
  // bilingual LRC (the original row and its translation on the same timestamp, NetEase / QQ / Kugou
  // style): the original only (2026-12-28, lyricLanguage.ts)
  const lrc = stripTranslationRows(lrcIn);
  const entries = parseLrcText(lrc).filter((e) => e.text.trim());
  if (!entries.length) {
    const plain = stripAlternatingTranslation(lrc.replace(/^\s*\[[^\]]*\]\s*/gm, '').trim());
    return plain ? { source, title: hit.title, artist: hit.artist, durationSec: hit.durationSec, synced: null, plain } : null;
  }
  return { source, title: hit.title, artist: hit.artist, durationSec: hit.durationSec, synced: lrc, plain: entries.map((e) => e.text).join('\n') };
}

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:feat|ft|with)[^)]*\)|\[(?:feat|ft)[^\]]*\]|\(explicit\)|\(clean\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Titles that are edits of the song (remix, sped up, chopped and screwed, …). */
const EDIT_RE = /\b(remix|sped up|slowed|reverb|chopped|screwed|nightcore|instrumental|karaoke|cover|live|acoustic|8d|bass boosted|jersey club)\b/i;

function tokenSet(s: string): Set<string> {
  return new Set(norm(s).split(' ').filter((w) => w.length > 1));
}

/** Share of the heard words found, in order, in the lyrics (0..1). */
export function heardCoverage(heard: string, lyrics: string): number {
  const h = norm(heard).split(' ').filter(Boolean);
  const l = norm(lyrics).split(' ').filter(Boolean);
  if (!h.length || !l.length) return 0;
  // longest common subsequence on words (bounded)
  const H = h.slice(0, 60);
  const L = l.slice(0, 1500);
  let prev = new Uint16Array(L.length + 1);
  for (let i = 1; i <= H.length; i++) {
    const cur = new Uint16Array(L.length + 1);
    for (let j = 1; j <= L.length; j++) cur[j] = H[i - 1] === L[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[L.length] / H.length;
}

export interface RankInput {
  /** Words heard in the audio (ensemble transcript). */
  heard?: string;
  /** Name guesses (file name, tags, Shazam). */
  title?: string;
  artist?: string;
  /** The audio's length and the song's (when the clip is the whole song). */
  durationSec?: number;
}

export interface RankedHit {
  hit: SongHit;
  score: number;
  /** How many sources returned the same song. */
  agree: number;
  /** Coverage of the heard words by the lyrics, when fetched. */
  coverage?: number;
}

/**
 * Ranks search hits from every source: name similarity to the guess, how many sources agree,
 * originals over edits (unless the guess itself is an edit), length close to the audio, and - the
 * strongest signal - how much of the heard text the lyrics contain (`lyricsFor`).
 */
export function rankSongHits(hits: ReadonlyArray<SongHit>, input: RankInput, lyricsFor?: (h: SongHit) => string | null | undefined): RankedHit[] {
  const groups = new Map<string, SongHit[]>();
  for (const h of hits) {
    const key = `${norm(h.title).replace(/\s+/g, '')}|${norm(h.artist).split(' ')[0] || ''}`;
    groups.set(key, [...(groups.get(key) || []), h]);
  }
  const wantEdit = EDIT_RE.test(`${input.title || ''}`);
  const tTok = tokenSet(input.title || '');
  const aTok = tokenSet(input.artist || '');
  const out: RankedHit[] = [];
  for (const list of groups.values()) {
    const sources = new Set(list.map((h) => h.source));
    const h = list.find((x) => x.source === 'netease') || list.find((x) => x.durationSec) || list[0];
    let score = 0;
    if (tTok.size) {
      const ht = tokenSet(h.title);
      score += (2 * [...tTok].filter((t) => ht.has(t)).length) / Math.max(1, tTok.size + ht.size) * 2;
    }
    if (aTok.size) {
      const ha = tokenSet(h.artist);
      score += ([...aTok].filter((t) => ha.has(t)).length / Math.max(1, aTok.size)) * 1.2;
    }
    score += Math.min(3, sources.size - 1) * 0.35;
    if (EDIT_RE.test(h.title) && !wantEdit) score -= 0.6;
    if (input.durationSec && h.durationSec) {
      const r = input.durationSec / h.durationSec;
      if (r > 0.9 && r < 1.1) score += 0.3;
    }
    let coverage: number | undefined;
    const lyr = lyricsFor ? list.map((x) => lyricsFor(x)).find((x) => x) : null;
    if (input.heard && lyr) {
      coverage = heardCoverage(input.heard, lyr);
      score += coverage * 4;
    }
    out.push({ hit: h, score: Math.round(score * 1000) / 1000, agree: sources.size, coverage });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * The official lines a clip most likely sings: the run of lines (about as many words as were
 * heard, plus a margin) that contains the most of the heard words in order. For a short clip of a
 * long song this is the right part of the lyrics to guide the models with (not the first verse).
 */
export function focusOfficialLines(lines: ReadonlyArray<string>, heard: string, opts: { margin?: number } = {}): string[] {
  const clean = lines.map((l) => String(l || '').trim()).filter(Boolean);
  const hw = norm(heard).split(' ').filter(Boolean).length;
  if (!clean.length || hw < 3) return clean.slice();
  const target = Math.max(6, Math.round(hw * 1.3) + (opts.margin ?? 6));
  let best = { score: -1, a: 0, b: clean.length };
  for (let a = 0; a < clean.length; a++) {
    let words = 0;
    let b = a;
    while (b < clean.length && words < target) words += norm(clean[b++]).split(' ').filter(Boolean).length;
    const score = heardCoverage(heard, clean.slice(a, b).join(' '));
    if (score > best.score + 1e-9) best = { score, a, b };
    if (b >= clean.length) break;
  }
  return clean.slice(best.a, best.b);
}

/** "No Idea (CHOPNOTSLOP REMIX)" → "No Idea": the song an edit's lyrics come from. */
export function baseTitle(title: string): string {
  return String(title || '')
    .replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ')
    .replace(/\s+-\s+(?:sped up|slowed|remix|.*\bremix|.*\bversion).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim() || String(title || '').trim();
}

/** The most distinctive stretch of heard words to search lyric text with (skip fillers). */
export function lyricQueryFromHeard(heard: string, maxWords = 10): string {
  const FILL = new Set(['yeah', 'oh', 'uh', 'ooh', 'ah', 'hey', 'la', 'na', 'mm', 'woah', 'whoa', 'huh']);
  const words = norm(heard).split(' ').filter((w) => w && !FILL.has(w));
  if (words.length <= maxWords) return words.join(' ');
  // the window with the most distinct words
  let bestI = 0;
  let bestN = -1;
  for (let i = 0; i + maxWords <= words.length; i++) {
    const n = new Set(words.slice(i, i + maxWords)).size;
    if (n > bestN) {
      bestN = n;
      bestI = i;
    }
  }
  return words.slice(bestI, bestI + maxWords).join(' ');
}

/** Small TTL cache (per server process) for search / lyric answers. */
export class TtlCache<V> {
  private m = new Map<string, { v: V; until: number }>();
  constructor(private ttlMs: number, private max = 500) {}
  get(k: string, now = Date.now()): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (e.until < now) {
      this.m.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V, now = Date.now()): void {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(k, { v, until: now + this.ttlMs });
  }
}
