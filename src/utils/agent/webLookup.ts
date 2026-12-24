/**
 * Free, keyless web sources the on-device agent may read (2026-12-24): LRCLIB (lyrics, synced
 * lyrics, lyric-text search), Wikipedia (REST search) and MusicBrainz (recordings). All three
 * send CORS headers, so the browser asks them directly; nothing goes through a paid API.
 * The ranking helpers are pure (tested in webLookup.test.ts).
 */

export interface LrclibHit {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export interface SongGuess {
  title: string;
  artist: string;
  lrclibId?: number;
  /** share of the heard words found in the published lyrics (0..1) */
  score: number;
  hasSynced: boolean;
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'i', 'you', 'me', 'my', 'it', 'is', 'in', 'on', 'of', 'oh', 'yeah', 'la', 'na', 'ooh', 'ah', 'uh', 'be', 'that', 'this', 'with', 'for', 'so', 'but', 'we', 'im', "i'm", 'do', 'just']);

export function contentWords(text: string): string[] {
  return text.split(/\s+/).map(norm).filter((w) => w.length > 1 && !STOP.has(w));
}

/** A few distinctive search phrases (6-8 words) from a transcript, spread through it. */
export function searchPhrases(transcript: string, n = 3): string[] {
  const words = transcript.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}' ]/gu, '')).filter(Boolean);
  if (words.length < 4) return words.length ? [words.join(' ')] : [];
  const len = Math.min(8, Math.max(5, Math.floor(words.length / 3)));
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const at = Math.floor(((words.length - len) * (k + 0.5)) / n);
    const p = words.slice(Math.max(0, at), Math.max(0, at) + len).join(' ');
    if (p && !out.includes(p) && contentWords(p).length >= 2) out.push(p);
  }
  return out.length ? out : [words.slice(0, len).join(' ')];
}

/** Share of the heard content words that appear in the lyrics (0..1). */
export function lyricOverlap(heard: string, lyrics: string): number {
  const h = contentWords(heard);
  if (!h.length) return 0;
  const set = new Set(contentWords(lyrics));
  return h.filter((w) => set.has(w)).length / h.length;
}

/** Ranks LRCLIB hits by how many heard words their lyrics contain (duration as a tie-breaker). */
export function rankLrclibHits(hits: readonly LrclibHit[], heard: string, durationSec?: number): SongGuess[] {
  const seen = new Set<string>();
  return hits
    .map((h) => {
      const score = lyricOverlap(heard, `${h.plainLyrics || ''} ${(h.syncedLyrics || '').replace(/\[[^\]]*\]/g, ' ')}`);
      const durPenalty = durationSec && h.duration ? Math.min(0.1, Math.abs(h.duration - durationSec) / 600) : 0;
      return { title: h.trackName, artist: h.artistName, lrclibId: h.id, score: Math.max(0, score - durPenalty), hasSynced: Boolean(h.syncedLyrics) };
    })
    .filter((g) => {
      const k = `${g.title.toLowerCase()}|${g.artist.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.score - a.score || Number(b.hasSynced) - Number(a.hasSynced));
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return (await r.json()) as T;
}

export async function lrclibSearch(params: { q?: string; title?: string; artist?: string }, signal?: AbortSignal): Promise<LrclibHit[]> {
  const u = new URL('https://lrclib.net/api/search');
  if (params.q) u.searchParams.set('q', params.q);
  if (params.title) u.searchParams.set('track_name', params.title);
  if (params.artist) u.searchParams.set('artist_name', params.artist);
  const res = await getJson<LrclibHit[]>(u.toString(), signal);
  return Array.isArray(res) ? res.slice(0, 20) : [];
}

export async function lrclibGet(id: number, signal?: AbortSignal): Promise<LrclibHit | null> {
  try {
    return await getJson<LrclibHit>(`https://lrclib.net/api/get/${id}`, signal);
  } catch {
    return null;
  }
}

/** Guesses the song from heard lyrics: LRCLIB lyric-text search with a few phrases, ranked by overlap. */
export async function guessSongFromLyrics(heard: string, durationSec?: number, signal?: AbortSignal): Promise<SongGuess[]> {
  const phrases = searchPhrases(heard, 3);
  const all: LrclibHit[] = [];
  for (const p of phrases) {
    try {
      all.push(...(await lrclibSearch({ q: p }, signal)));
    } catch {
      /* try the next phrase */
    }
  }
  return rankLrclibHits(all, heard, durationSec).slice(0, 5);
}

export interface LookupResult {
  source: string;
  items: Array<{ title: string; detail: string; url?: string }>;
}

export async function webLookup(source: string, query: string, signal?: AbortSignal): Promise<LookupResult> {
  const q = query.trim().slice(0, 200);
  if (!q) return { source, items: [] };
  const s = source.toLowerCase();
  if (s.startsWith('wiki')) {
    const res = await getJson<{ pages?: Array<{ key: string; title: string; excerpt?: string; description?: string }> }>(`https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=4`, signal);
    return {
      source: 'Wikipedia',
      items: (res.pages || []).map((p) => ({ title: p.title, detail: (p.description || p.excerpt || '').replace(/<[^>]+>/g, '').slice(0, 200), url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}` })),
    };
  }
  if (s.startsWith('music')) {
    const res = await getJson<{ recordings?: Array<{ id: string; title: string; length?: number; 'artist-credit'?: Array<{ name: string }>; releases?: Array<{ title: string; date?: string }> }> }>(
      `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(q)}&fmt=json&limit=5`,
      signal
    );
    return {
      source: 'MusicBrainz',
      items: (res.recordings || []).map((r) => ({
        title: `${r.title} — ${(r['artist-credit'] || []).map((a) => a.name).join(', ')}`,
        detail: [r.releases?.[0]?.title, r.releases?.[0]?.date, r.length ? `${Math.round(r.length / 1000)} s` : ''].filter(Boolean).join(' · '),
        url: `https://musicbrainz.org/recording/${r.id}`,
      })),
    };
  }
  const hits = await lrclibSearch({ q }, signal);
  return {
    source: 'LRCLIB',
    items: hits.slice(0, 5).map((h) => ({
      title: `${h.trackName} — ${h.artistName}`,
      detail: [h.albumName, h.duration ? `${Math.round(h.duration)} s` : '', h.syncedLyrics ? 'synced lyrics' : h.plainLyrics ? 'lyrics' : ''].filter(Boolean).join(' · '),
      url: `https://lrclib.net/api/get/${h.id}`,
    })),
  };
}
