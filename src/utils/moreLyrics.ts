/**
 * More free, keyless lyric sources (2026-12-27, the user: "10+ more free verified-lyrics sources,
 * no setup"). Every one was called live from a server on 2026-12-27 with 8 real songs (Blinding
 * Lights, Cannibal, No Idea, Shape of You, DÁKITI, Cruel Summer, Kill Bill, Flowers):
 *
 *   Megalobiz API     api.megalobiz.com/api/public/v1  official free API, no key: 30 a minute /
 *                     1,000 a day per IP; hand-synced LRC lines                          8/8
 *   LyricsPlus        lyricsplus.binimum.org (YouLy+ backend, open source)  Apple Music
 *                     timelines, word-synced for most songs                              8/8
 *   lrcmux (Deezer)   api.lrcmux.dev  free public aggregator; Deezer word-level sync; 60 a
 *                     minute, cache hits free                                            8/8
 *   music-utils       music.gru0.dev  free LRCLIB-compatible aggregator (LRCLIB, BetterLyrics,
 *                     Kugou, LyricsPlus, AMLL, NetEase…) answering in LRCLIB's shape     8/8
 *   popcat            api.popcat.xyz  plain lyrics (YouTube Music's lyrics shelf)        8/8
 *   AMLL TTML DB      raw.githubusercontent.com/amll-dev/amll-ttml-db  human-made word-synced
 *                     TTML keyed by the NetEase song id (the app already finds that id)  3/8
 *   BetterLyrics      api.betterlyrics.org  Apple TTML; keyless only for songs already in its
 *                     cache (others answer 401 "API key required")                       6/8
 *
 * Tried and NOT used (2026-12-27): lrcmux's YouTube Music source (0/8 "no lyrics found"), Kuwo
 * (search returns covers first, 5/8 and mostly wrong recordings), JioSaavn (no English lyrics),
 * YouTube Music directly (403 "Sorry" page from datacenter IPs), Letras / AZLyrics / lyrics.com /
 * lyricsify / songlyrics / lyricstranslate (Cloudflare challenge, captcha or no lyric body),
 * textyl.co (gone), lyrist (429), some-random-api (endpoint removed), lyrics.lewdhutao (shut
 * down), ChartLyrics (404), Genius API (403 from servers). Musixmatch stays out (terms).
 *
 * Pure: URL builders and answer parsers; the network lives in src/server/moreLyricsSources.ts.
 */

export type MoreLyricsSource = 'megalobiz' | 'lyricsplus' | 'lrcmux-deezer' | 'music-utils' | 'popcat' | 'amll' | 'betterlyrics';

/** What a source gives back: line LRC when synced, plain text, and whether words are timed too. */
export interface MoreLyricsAnswer {
  source: MoreLyricsSource;
  title: string;
  artist: string;
  durationSec?: number;
  /** Line-synced LRC ("[mm:ss.xx]line"), the shape the rest of the app reads. */
  synced: string | null;
  plain: string | null;
  /** The source timed every word (Apple / Deezer / AMLL word sync); the LRC keeps the line starts. */
  wordLevel?: boolean;
}

export interface LyricsQuery {
  title: string;
  artist: string;
  durationSec?: number;
  album?: string;
}

const enc = encodeURIComponent;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const firstArtist = (a: string) => str(a).split(/,|&| feat\.? | ft\.? | x /i)[0].trim();

/** Seconds → "[mm:ss.xx]". */
export function lrcStamp(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `[${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}]`;
}

/** [{start (s), text}] → LRC text (blank / tag-only lines dropped). */
export function linesToLrc(lines: ReadonlyArray<{ start: number; text: string }>): string | null {
  const rows = lines
    .map((l) => ({ start: Number(l.start), text: str(l.text).replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text && Number.isFinite(l.start) && l.start >= 0)
    .sort((a, b) => a.start - b.start)
    .map((l) => `${lrcStamp(l.start)}${l.text}`);
  return rows.length ? rows.join('\n') : null;
}

const plainOf = (lines: ReadonlyArray<{ text: string }>) => {
  const t = lines.map((l) => str(l.text).trim()).filter(Boolean).join('\n');
  return t || null;
};

/** Same song? Loose title match (feat./remix/punctuation ignored) - stops covers and wrong hits. */
export function sameSong(want: string, got: string): boolean {
  const norm = (t: string) =>
    str(t)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\((?:feat|ft|with)[^)]*\)|\[(?:feat|ft|with)[^\]]*\]/g, ' ')
      .replace(/\b(?:official|lyric|lyrics|video|audio|visualizer|explicit)\b/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const a = norm(want);
  const b = norm(got);
  if (!a || !b) return false;
  return b.includes(a) || a.includes(b);
}

/* ------------------------------------- Megalobiz ------------------------------------- */

export const MEGALOBIZ_BASE = 'https://api.megalobiz.com/api/public/v1';
export const megalobizSearchUrl = (q: LyricsQuery) =>
  `${MEGALOBIZ_BASE}/search?title=${enc(q.title)}&artist=${enc(firstArtist(q.artist))}${q.durationSec ? `&duration=${Math.round(q.durationSec)}` : ''}&limit=5`;
export const megalobizLrcUrl = (id: string | number) => `${MEGALOBIZ_BASE}/lrc/${enc(String(id))}`;

/** The best search result: same title, closest length (Megalobiz already ranks by duration). */
export function pickMegalobiz(j: unknown, q: LyricsQuery): { id: string; title: string; artist: string; durationSec?: number } | null {
  const results = ((j as { results?: unknown[] })?.results || []) as Array<Record<string, unknown>>;
  const ok = results.filter((r) => r && r.id != null && sameSong(q.title, str(r.title)));
  const best = ok.sort((a, b) => (Number(a.duration_diff) || 99) - (Number(b.duration_diff) || 99))[0];
  if (!best) return null;
  if (q.durationSec && Number(best.duration_diff) > 12) return null;
  return { id: str(best.id), title: str(best.title), artist: str(best.artist), durationSec: Number(best.duration) || undefined };
}

export function parseMegalobizLrc(j: unknown): MoreLyricsAnswer | null {
  const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
  const lines = (Array.isArray(o.lines) ? o.lines : []) as Array<{ time_ms?: unknown; text?: unknown }>;
  const rows = lines.map((l) => ({ start: Number(l.time_ms) / 1000, text: str(l.text) }));
  const synced = linesToLrc(rows);
  if (!synced) return null;
  return { source: 'megalobiz', title: str(o.title), artist: str(o.artist), durationSec: Number(o.duration) || undefined, synced, plain: plainOf(rows) };
}

/* ------------------------------------- LyricsPlus (YouLy+) ------------------------------------- */

/** Community mirrors of the open-source backend; binimum answered on 2026-12-27, the others were down. */
export const LYRICSPLUS_HOSTS = ['https://lyricsplus.binimum.org', 'https://lyricsplus.prjktla.my.id'];
/** Sources asked for, in order (Musixmatch left out on purpose). */
export const LYRICSPLUS_SOURCES = 'apple,lyricsplus,spotify,qq,deezer';
export const lyricsPlusUrl = (host: string, q: LyricsQuery) =>
  `${host}/v2/lyrics/get?title=${enc(q.title)}&artist=${enc(firstArtist(q.artist))}${q.album ? `&album=${enc(q.album)}` : ''}${q.durationSec ? `&duration=${Math.round(q.durationSec)}` : ''}&source=${LYRICSPLUS_SOURCES}`;

export function parseLyricsPlus(j: unknown, q: LyricsQuery): MoreLyricsAnswer | null {
  const o = (j && typeof j === 'object' ? j : {}) as { type?: unknown; metadata?: Record<string, unknown>; lyrics?: unknown[] };
  const list = (Array.isArray(o.lyrics) ? o.lyrics : []) as Array<{ time?: unknown; text?: unknown; syllabus?: Array<{ text?: unknown }> }>;
  if (!list.length) return null;
  const title = str(o.metadata?.title) || q.title;
  if (o.metadata?.title && !sameSong(q.title, title)) return null;
  const rows = list.map((l) => ({
    start: Number(l.time) / 1000,
    text: str(l.text) || (l.syllabus || []).map((s) => str(s.text)).join(''),
  }));
  const timed = rows.some((r) => r.start > 0);
  const kind = str(o.type).toLowerCase();
  return {
    source: 'lyricsplus',
    title,
    artist: str(o.metadata?.artist) || q.artist,
    durationSec: q.durationSec,
    synced: timed && kind !== 'none' ? linesToLrc(rows) : null,
    plain: plainOf(rows),
    wordLevel: kind === 'word' || kind === 'syllable',
  };
}

/* ------------------------------------- lrcmux (Deezer word sync) ------------------------------------- */

export const lrcmuxUrl = (q: LyricsQuery, sources = 'deezer') =>
  `https://api.lrcmux.dev/get?title=${enc(q.title)}&artist=${enc(firstArtist(q.artist))}${q.album ? `&album=${enc(q.album)}` : ''}${q.durationSec ? `&duration=${Math.round(q.durationSec)}` : ''}&sources=${enc(sources)}&format=json`;

export function parseLrcmux(j: unknown, q: LyricsQuery): MoreLyricsAnswer | null {
  const o = (j && typeof j === 'object' ? j : {}) as { track?: Record<string, unknown>; meta?: { level?: unknown }; lines?: unknown[] };
  const lines = (Array.isArray(o.lines) ? o.lines : []) as Array<{ text?: unknown; start?: unknown }>;
  if (!lines.length) return null;
  const title = str(o.track?.title) || q.title;
  if (!sameSong(q.title, title)) return null;
  const level = str(o.meta?.level);
  const rows = lines.map((l) => ({ start: Number(l.start) / 1000, text: str(l.text) }));
  return {
    source: 'lrcmux-deezer',
    title,
    artist: str(o.track?.artist) || q.artist,
    durationSec: Number(o.track?.duration) || q.durationSec,
    synced: level === 'none' ? null : linesToLrc(rows),
    plain: plainOf(rows),
    wordLevel: level === 'word',
  };
}

/* ------------------------------------- music-utils (LRCLIB shape) ------------------------------------- */

export const musicUtilsUrl = (q: LyricsQuery) =>
  `https://music.gru0.dev/api/lyrics/get?track_name=${enc(q.title)}&artist_name=${enc(firstArtist(q.artist))}${q.album ? `&album_name=${enc(q.album)}` : ''}${q.durationSec ? `&duration=${Math.round(q.durationSec)}` : ''}`;

export function parseMusicUtils(j: unknown, q: LyricsQuery): MoreLyricsAnswer | null {
  const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
  if (o.instrumental === true) return null;
  const synced = str(o.syncedLyrics).trim() || null;
  const plain = str(o.plainLyrics).trim() || null;
  if (!synced && !plain) return null;
  const title = str(o.trackName || o.name) || q.title;
  if (!sameSong(q.title, title)) return null;
  return { source: 'music-utils', title, artist: str(o.artistName) || q.artist, durationSec: Number(o.duration) || undefined, synced, plain };
}

/* ------------------------------------- popcat (plain) ------------------------------------- */

export const popcatUrl = (q: LyricsQuery) => `https://api.popcat.xyz/v2/lyrics?song=${enc(`${q.title} ${firstArtist(q.artist)}`.trim())}`;

export function parsePopcat(j: unknown, q: LyricsQuery): MoreLyricsAnswer | null {
  const o = (j && typeof j === 'object' ? j : {}) as { error?: unknown; message?: Record<string, unknown> };
  if (o.error || !o.message) return null;
  const plain = str(o.message.lyrics).trim();
  const title = str(o.message.title);
  // popcat searches loosely ("Tuberose" came back as another artist's song): title AND artist must match
  if (!plain || !sameSong(q.title, title)) return null;
  const artist = str(o.message.artist);
  const a = firstArtist(q.artist).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const hay = `${artist} ${title}`.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (a && !hay.includes(a)) return null;
  return { source: 'popcat', title: q.title, artist: artist || q.artist, synced: null, plain };
}

/* ------------------------------------- TTML (AMLL / BetterLyrics) ------------------------------------- */

export const amllTtmlUrl = (neteaseId: string | number) => `https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/ncm-lyrics/${enc(String(neteaseId))}.ttml`;
export const betterLyricsUrl = (q: LyricsQuery) =>
  `https://api.betterlyrics.org/getLyrics?s=${enc(q.title)}&a=${enc(firstArtist(q.artist))}${q.album ? `&al=${enc(q.album)}` : ''}${q.durationSec ? `&d=${Math.round(q.durationSec)}` : ''}`;

/** "12.345", "1:02.5", "01:02:03.4", "12.3s" → seconds. */
export function ttmlTime(v: string): number {
  const s = str(v).trim().replace(/s$/, '');
  if (!s) return NaN;
  const p = s.split(':').map(Number);
  if (p.some((x) => !Number.isFinite(x))) return NaN;
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : p[0];
}

const unescapeXml = (t: string) =>
  t
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

/**
 * Apple-style TTML → lines. Translation / romanisation spans (ttm:role="x-…") and background-vocal
 * markers are dropped; word spans are joined in order. No DOM (runs on the server).
 */
export function parseTtml(ttml: string): { lines: Array<{ start: number; end: number; text: string }>; wordLevel: boolean } {
  const src = str(ttml);
  const wordLevel = /itunes:timing="(?:Word|Syllable)"/i.test(src) || /<span[^>]*\bbegin=/.test(src);
  const lines: Array<{ start: number; end: number; text: string }> = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(src))) {
    const attrs = m[1];
    const begin = ttmlTime(/\bbegin="([^"]+)"/.exec(attrs)?.[1] || '');
    const end = ttmlTime(/\bend="([^"]+)"/.exec(attrs)?.[1] || '');
    const body = m[2]
      // drop translation / romanisation spans with their text
      .replace(/<span\b[^>]*ttm:role="x-(?:translation|roman)[^"]*"[^>]*>[\s\S]*?<\/span>/g, '')
      // background vocals stay (they are sung) but their wrapper goes
      .replace(/<span\b[^>]*ttm:role="x-bg"[^>]*>/g, '');
    const text = unescapeXml(body.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (text && Number.isFinite(begin)) lines.push({ start: begin, end: Number.isFinite(end) ? end : begin, text });
  }
  return { lines, wordLevel };
}

export function ttmlAnswer(source: 'amll' | 'betterlyrics', ttml: string, q: LyricsQuery): MoreLyricsAnswer | null {
  const { lines, wordLevel } = parseTtml(ttml);
  if (!lines.length) return null;
  const metaTitle = unescapeXml(/key="musicName" value="([^"]*)"/.exec(ttml)?.[1] || '');
  if (metaTitle && !sameSong(q.title, metaTitle)) return null;
  return { source, title: metaTitle || q.title, artist: q.artist, durationSec: q.durationSec, synced: linesToLrc(lines), plain: plainOf(lines), wordLevel };
}

export function parseBetterLyrics(j: unknown, q: LyricsQuery): MoreLyricsAnswer | null {
  const ttml = str((j as { ttml?: unknown })?.ttml);
  return ttml ? ttmlAnswer('betterlyrics', ttml, q) : null;
}
