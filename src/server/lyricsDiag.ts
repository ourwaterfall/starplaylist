/**
 * GET /api/lyrics-diag?q=<title artist>  (or ?title=&artist=)  (2026-12-27)
 *
 * The user's clips from the deployed app showed none of the song-finder / pin improvements that work
 * in the sandbox. This endpoint tests every lyric / song source LIVE from the server it runs on (the
 * AI Studio Cloud Run egress, the .us Worker origin, …) and returns plain JSON the user can open in a
 * browser: per source whether it answered, the HTTP status, how long it took, whether the song was
 * found (synced or not), and the error. Plus which build / lyric pipeline the server is serving.
 */
import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  deezerSearchUrl,
  itunesSearchUrl,
  kugouSearchUrl,
  lyricsOvhUrl,
  musicbrainzSearchUrl,
  MUSICBRAINZ_UA,
  NETEASE_HEADERS,
  neteaseSearchUrl,
  parseDeezerSearch,
  parseItunesSearch,
  parseKugouSearch,
  parseMusicbrainz,
  parseNeteaseSearch,
  parseQqSearch,
  QQ_HEADERS,
  qqSearchUrl,
  UA,
  type SongHit,
} from '../utils/lyricsSources.ts';
import { shazamRequestBody, shazamTagUrl } from '../utils/songProviders.ts';
import { fetchMoreLyrics } from './moreLyricsSources.ts';
import { IpBudget } from './freeSttRoutes.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Kept in step with src/utils/pinStage.ts LYRICS_PIPELINE_VERSION (the server does not import client code). */
export const SERVER_LYRICS_PIPELINE = 'lyrics-round3 (2026-12-27): pin on every path, Shazam skeleton, mashups, cross-source timing agreement, exact remix version';

export interface DiagRow {
  source: string;
  ok: boolean;
  status: number | null;
  ms: number;
  found: string;
  error?: string;
}

/** "Diamonds Rihanna" / "Diamonds - Rihanna" / "Rihanna - Diamonds" -> a title + artist guess. */
export function splitQuery(q: string): { title: string; artist: string } {
  const t = String(q || '').trim();
  const dash = t.split(/\s+[-–—]\s+/);
  if (dash.length >= 2) return { title: dash[0].trim(), artist: dash.slice(1).join(' ').trim() };
  return { title: t, artist: '' };
}

async function probe(fetchFn: FetchLike, source: string, url: string, init: RequestInit, read: (body: string) => string, timeoutMs = 12_000): Promise<DiagRow> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(url, { ...init, signal: ctrl.signal });
    const body = await r.text();
    let found = '';
    try {
      found = r.ok ? read(body) : '';
    } catch (e) {
      found = `unreadable answer (${e instanceof Error ? e.message : String(e)})`;
    }
    return { source, ok: r.ok, status: r.status, ms: Date.now() - t0, found: found || (r.ok ? 'answered, song not found' : ''), ...(r.ok ? {} : { error: body.replace(/\s+/g, ' ').slice(0, 160) }) };
  } catch (e) {
    return { source, ok: false, status: null, ms: Date.now() - t0, found: '', error: ctrl.signal.aborted ? `timed out after ${timeoutMs / 1000} s` : `${e instanceof Error ? e.message : String(e)}`.slice(0, 160) };
  } finally {
    clearTimeout(timer);
  }
}

const hitsLine = (hs: SongHit[]) => (hs.length ? `${hs.length} hits, first: ${hs[0].title} – ${hs[0].artist}` : '');

export async function runLyricsDiag(fetchFn: FetchLike, title: string, artist: string): Promise<DiagRow[]> {
  const name = [artist, title].filter(Boolean).join(' ');
  const json = (b: string) => JSON.parse(b) as unknown;
  const rows = await Promise.all([
    probe(fetchFn, 'LRCLIB search', `https://lrclib.net/api/search?${artist ? `track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}` : `q=${encodeURIComponent(title)}`}`, { headers: { 'User-Agent': UA } }, (b) => {
      const a = json(b) as Array<{ trackName: string; artistName: string; syncedLyrics?: string | null }>;
      if (!Array.isArray(a) || !a.length) return '';
      return `${a.length} tracks, first: ${a[0].trackName} – ${a[0].artistName}${a.some((x) => x.syncedLyrics) ? ' (synced available)' : ' (no synced)'}`;
    }),
    probe(fetchFn, 'NetEase search', neteaseSearchUrl(name, 1), { headers: NETEASE_HEADERS }, (b) => hitsLine(parseNeteaseSearch(json(b)))),
    probe(fetchFn, 'QQ Music search', qqSearchUrl(name), { headers: QQ_HEADERS }, (b) => hitsLine(parseQqSearch(json(b)))),
    probe(fetchFn, 'Kugou search', kugouSearchUrl(artist, title), {}, (b) => {
      const k = parseKugouSearch(json(b));
      return k.length ? `${k.length} candidates${k[0].accessKey ? ' (lyrics downloadable)' : ''}` : '';
    }),
    probe(fetchFn, 'lyrics.ovh', lyricsOvhUrl(artist || title, title), {}, (b) => ((json(b) as { lyrics?: string }).lyrics ? 'plain lyrics found' : ''), 8_000),
    probe(fetchFn, 'iTunes search', itunesSearchUrl(name), {}, (b) => hitsLine(parseItunesSearch(json(b)))),
    probe(fetchFn, 'Deezer search', deezerSearchUrl(name), {}, (b) => hitsLine(parseDeezerSearch(json(b)))),
    probe(fetchFn, 'MusicBrainz', musicbrainzSearchUrl(title, artist), { headers: { 'User-Agent': MUSICBRAINZ_UA } }, (b) => hitsLine(parseMusicbrainz(json(b)))),
    // Shazam needs a real fingerprint: an empty one tells whether amp.shazam.com answers this server at all
    probe(
      fetchFn,
      'Shazam (reachability only)',
      shazamTagUrl('00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000001'),
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(shazamRequestBody('data:audio/vnd.shazam.sig;base64,', 0)) },
      () => 'reachable (an empty fingerprint matches nothing; real imports send real ones)'
    ).then((r) => (r.status && r.status < 500 && r.status !== 403 && r.status !== 429 ? { ...r, ok: true, found: `reachable (HTTP ${r.status} to an empty fingerprint)`, error: undefined } : r)),
  ]);
  // the extra keyless sources (#239), each with its own budget and cool-down
  const t0 = Date.now();
  if (title && artist) {
    const more = await fetchMoreLyrics(fetchFn, { title, artist }).catch((e) => ({ found: [], tried: [{ source: 'more sources', ok: false, reason: String(e), ms: Date.now() - t0, at: t0 }] }));
    for (const t of more.tried) rows.push({ source: String(t.source), ok: Boolean(t.ok), status: null, ms: t.ms, found: t.ok ? t.reason : '', ...(t.ok ? {} : { error: t.reason }) });
  } else {
    rows.push({ source: 'Megalobiz / LyricsPlus / lrcmux / music.gru0.dev / popcat / AMLL / BetterLyrics', ok: false, status: null, ms: 0, found: '', error: 'skipped: give the artist too (?q=Title - Artist)' });
  }
  return rows;
}

function buildInfo(root: string): Record<string, unknown> {
  const out: Record<string, unknown> = { lyricsPipeline: SERVER_LYRICS_PIPELINE, node: process.version };
  try {
    const st = JSON.parse(fs.readFileSync(path.join(root, 'dist', '.build-stamp.json'), 'utf8')) as { fingerprint?: string; builtAt?: number };
    out.distFingerprint = st.fingerprint;
    out.distBuiltAt = st.builtAt ? new Date(st.builtAt).toISOString() : null;
  } catch {
    out.distFingerprint = null;
  }
  try {
    // does the served bundle contain this pipeline? (a stale dist would not)
    const assets = path.join(root, 'dist', 'assets');
    const js = fs.readdirSync(assets).filter((f) => f.endsWith('.js'));
    out.distHasPinStatusLine = js.some((f) => fs.readFileSync(path.join(assets, f), 'utf8').includes('pin-status-line'));
  } catch {
    out.distHasPinStatusLine = null;
  }
  return out;
}

export function createLyricsDiagRouter(deps: { fetchFn: FetchLike; root: string; now?: () => number }): express.Router {
  const router = express.Router();
  const budget = new IpBudget(6, deps.now);
  router.get('/api/lyrics-diag', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    let title = String(req.query.title || '').trim().slice(0, 160);
    let artist = String(req.query.artist || '').trim().slice(0, 160);
    if (!title) ({ title, artist } = splitQuery(String(req.query.q || '').slice(0, 200)));
    const build = buildInfo(deps.root);
    if (!title) return void res.json({ build, usage: '/api/lyrics-diag?q=Diamonds - Rihanna  (or ?title=Diamonds&artist=Rihanna)' });
    if (!budget.take(ip)) return void res.status(429).set('Retry-After', '60').json({ error: 'At most 6 checks a minute.', build });
    const t0 = Date.now();
    const sources = await runLyricsDiag(deps.fetchFn, title, artist);
    const blocked = sources.filter((s) => !s.ok && (s.status === 403 || s.status === 429 || (s.status === null && !/not found|skipped/i.test(s.error || '')))).map((s) => s.source);
    res.json({
      query: { title, artist },
      build,
      summary: `${sources.filter((s) => s.ok).length}/${sources.length} sources answered from this server${blocked.length ? `; not reachable / blocked: ${blocked.join(', ')}` : ''}`,
      ms: Date.now() - t0,
      sources,
    });
  });
  return router;
}
