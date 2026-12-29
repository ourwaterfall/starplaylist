/**
 * The network side of the extra keyless lyric sources in src/utils/moreLyrics.ts (2026-12-27).
 *
 * fetchMoreLyrics(fetchFn, hit) asks every source for one song side by side, each with its own
 * timeout, a server-wide per-minute budget (the server's IP is shared by every visitor, and e.g.
 * Megalobiz allows 30 a minute per IP) and a cool-down after a 429 (its Retry-After). It never
 * throws: a source that fails is skipped and its reason is kept for GET /api/free-lyrics/sources.
 */
import express from 'express';
import {
  amllTtmlUrl,
  betterLyricsUrl,
  LYRICSPLUS_HOSTS,
  lrcmuxUrl,
  lyricsPlusUrl,
  megalobizLrcUrl,
  megalobizSearchUrl,
  musicUtilsUrl,
  parseBetterLyrics,
  parseLrcmux,
  parseLyricsPlus,
  parseMegalobizLrc,
  parseMusicUtils,
  parsePopcat,
  pickMegalobiz,
  popcatUrl,
  ttmlAnswer,
  type LyricsQuery,
  type MoreLyricsAnswer,
  type MoreLyricsSource,
} from '../utils/moreLyrics.ts';
import { stripAlternatingTranslation, stripTranslationRows } from '../utils/lyricLanguage.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** A descriptive User-Agent with a contact URL (Megalobiz and lrcmux ask for one). */
export const MORE_LYRICS_UA = 'ourstarplaylist/1.0 (+https://ourstarplaylist.us; ourstarplaylist@gmail.com)';

/** Calls a minute, server-wide, per source (under each source's published per-IP limit). */
export const MORE_LYRICS_BUDGET: Record<MoreLyricsSource, number> = {
  megalobiz: 24,
  lyricsplus: 40,
  'lrcmux-deezer': 45,
  'music-utils': 40,
  popcat: 40,
  amll: 60,
  betterlyrics: 40,
};

export interface SourceStatusRow {
  source: MoreLyricsSource;
  ok: boolean;
  /** found / not found / why it failed */
  reason: string;
  ms: number;
  at: number;
}

class SourceGate {
  private hits = new Map<string, number[]>();
  private coolUntil = new Map<string, number>();
  readonly last = new Map<string, SourceStatusRow>();
  constructor(private now: () => number = Date.now) {}
  /** null = go ahead; else why it is skipped. */
  check(src: MoreLyricsSource): string | null {
    const t = this.now();
    const cool = this.coolUntil.get(src) || 0;
    if (cool > t) return `cooling down after a 429 (${Math.ceil((cool - t) / 1000)} s left)`;
    const list = (this.hits.get(src) || []).filter((x) => t - x < 60_000);
    if (list.length >= MORE_LYRICS_BUDGET[src]) {
      this.hits.set(src, list);
      return `server budget of ${MORE_LYRICS_BUDGET[src]} calls a minute used up`;
    }
    list.push(t);
    this.hits.set(src, list);
    return null;
  }
  cool(src: MoreLyricsSource, sec: number) {
    this.coolUntil.set(src, this.now() + Math.max(5, Math.min(600, sec)) * 1000);
  }
  record(row: SourceStatusRow) {
    this.last.set(row.source, row);
  }
}

export const moreLyricsGate = new SourceGate();

class SourceError extends Error {
  constructor(message: string, readonly status?: number, readonly retryAfter?: number) {
    super(message);
  }
}

async function get(fetchFn: FetchLike, url: string, as: 'json' | 'text', timeoutMs = 7000, headers: Record<string, string> = {}): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(url, { headers: { 'User-Agent': MORE_LYRICS_UA, Accept: as === 'json' ? 'application/json' : '*/*', ...headers }, signal: ctrl.signal });
    if (r.status === 404) return null;
    if (!r.ok) {
      const ra = Number(r.headers?.get?.('retry-after'));
      const body = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90);
      throw new SourceError(`HTTP ${r.status}${body ? ` ${body}` : ''}`, r.status, Number.isFinite(ra) && ra > 0 ? ra : undefined);
    }
    const text = await r.text();
    if (as === 'text') return text;
    try {
      return JSON.parse(text);
    } catch {
      throw new SourceError('unreadable answer');
    }
  } catch (e) {
    if (e instanceof SourceError) throw e;
    throw new SourceError(ctrl.signal.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : `not reachable (${e instanceof Error ? e.message : String(e)})`.slice(0, 120));
  } finally {
    clearTimeout(timer);
  }
}

type Runner = (fetchFn: FetchLike, q: LyricsQuery, extra: { neteaseId?: string }) => Promise<MoreLyricsAnswer | null>;

export const MORE_LYRICS_RUNNERS: Record<MoreLyricsSource, Runner> = {
  megalobiz: async (f, q) => {
    const pick = pickMegalobiz(await get(f, megalobizSearchUrl(q), 'json'), q);
    if (!pick) return null;
    return parseMegalobizLrc(await get(f, megalobizLrcUrl(pick.id), 'json'));
  },
  lyricsplus: async (f, q) => {
    let lastErr: unknown = null;
    for (const host of LYRICSPLUS_HOSTS) {
      try {
        const j = await get(f, lyricsPlusUrl(host, q), 'json', 6000);
        if (j) return parseLyricsPlus(j, q);
        return null;
      } catch (e) {
        lastErr = e; // next mirror
      }
    }
    throw lastErr;
  },
  'lrcmux-deezer': async (f, q) => parseLrcmux(await get(f, lrcmuxUrl(q, 'deezer'), 'json', 6000), q),
  'music-utils': async (f, q) => parseMusicUtils(await get(f, musicUtilsUrl(q), 'json', 6000), q),
  popcat: async (f, q) => parsePopcat(await get(f, popcatUrl(q), 'json'), q),
  amll: async (f, q, x) => {
    if (!x.neteaseId) return null;
    const t = await get(f, amllTtmlUrl(x.neteaseId), 'text', 7000);
    return typeof t === 'string' && t.includes('<tt') ? ttmlAnswer('amll', t, q) : null;
  },
  betterlyrics: async (f, q) => {
    try {
      return parseBetterLyrics(await get(f, betterLyricsUrl(q), 'json'), q);
    } catch (e) {
      // keyless answers only cover songs it already has cached; 401 = not cached (not a failure)
      if (e instanceof SourceError && e.status === 401) return null;
      throw e;
    }
  },
};

export const MORE_LYRICS_ORDER = Object.keys(MORE_LYRICS_RUNNERS) as MoreLyricsSource[];

/**
 * Every extra source for one song, side by side. Returns what was found (synced first) and the
 * per-source rows (found / not found / skipped / failed with the reason).
 */
export async function fetchMoreLyrics(
  fetchFn: FetchLike,
  q: LyricsQuery,
  opts: { neteaseId?: string; sources?: ReadonlyArray<MoreLyricsSource>; gate?: SourceGate; now?: () => number } = {}
): Promise<{ found: MoreLyricsAnswer[]; tried: SourceStatusRow[] }> {
  const gate = opts.gate || moreLyricsGate;
  const now = opts.now || Date.now;
  const list = (opts.sources || MORE_LYRICS_ORDER).filter((s) => MORE_LYRICS_RUNNERS[s]);
  const tried: SourceStatusRow[] = [];
  const found: MoreLyricsAnswer[] = [];
  if (!q.title || !q.artist) return { found, tried };
  await Promise.all(
    list.map(async (src) => {
      const t0 = now();
      if (src === 'amll' && !opts.neteaseId) {
        tried.push({ source: src, ok: false, reason: 'skipped: needs the NetEase song id', ms: 0, at: t0 });
        return;
      }
      const skip = gate.check(src);
      if (skip) {
        const row = { source: src, ok: false, reason: `skipped: ${skip}`, ms: 0, at: t0 };
        tried.push(row);
        gate.record(row);
        return;
      }
      try {
        const a = await MORE_LYRICS_RUNNERS[src](fetchFn, q, { neteaseId: opts.neteaseId });
        const row = { source: src, ok: Boolean(a), reason: a ? `found (${a.synced ? (a.wordLevel ? 'word-synced' : 'line-synced') : 'plain'})` : 'not found', ms: now() - t0, at: t0 };
        tried.push(row);
        gate.record(row);
        // bilingual answers (original + translation rows): the original only (2026-12-28)
        if (a) found.push({ ...a, synced: a.synced ? stripTranslationRows(a.synced) : a.synced, plain: a.plain ? stripAlternatingTranslation(a.plain) : a.plain });
      } catch (e) {
        const err = e as SourceError;
        if (err.status === 429) gate.cool(src, err.retryAfter || 60);
        const row = { source: src, ok: false, reason: `failed: ${err.message || String(e)}`.slice(0, 160), ms: now() - t0, at: t0 };
        tried.push(row);
        gate.record(row);
      }
    })
  );
  found.sort((a, b) => Number(Boolean(b.synced)) - Number(Boolean(a.synced)) || Number(Boolean(b.wordLevel)) - Number(Boolean(a.wordLevel)));
  return { found, tried };
}

/** GET /api/free-lyrics/sources: the last answer of each extra source (the "Why?" list). */
export function createMoreLyricsRouter(deps: { fetchFn: FetchLike }): express.Router {
  const router = express.Router();
  router.get('/api/free-lyrics/sources', (_req, res) => {
    res.json({ sources: MORE_LYRICS_ORDER.map((s) => moreLyricsGate.last.get(s) || { source: s, ok: null, reason: 'not asked yet', ms: 0, at: 0 }), budgetPerMinute: MORE_LYRICS_BUDGET });
  });
  // one song from every extra source, for checking a source by hand (?title&artist&duration&neteaseId)
  router.get('/api/free-lyrics/more', async (req, res) => {
    const title = String(req.query.title || '').trim().slice(0, 160);
    const artist = String(req.query.artist || '').trim().slice(0, 160);
    if (!title || !artist) return void res.status(400).json({ error: 'title and artist needed' });
    const durationSec = Number(req.query.duration) || undefined;
    const neteaseId = /^\d{1,14}$/.test(String(req.query.neteaseId || '')) ? String(req.query.neteaseId) : undefined;
    res.json(await fetchMoreLyrics(deps.fetchFn, { title, artist, durationSec }, { neteaseId }));
  });
  return router;
}
