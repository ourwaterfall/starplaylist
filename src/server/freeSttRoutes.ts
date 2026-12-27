/**
 * Server routes for the free transcription ensemble (2026-12-26):
 *
 *   POST /api/stt/gemini        one window (multipart audio, durationSec, prompt, language) →
 *                               { transcript, model, tried }: Gemini's free models in rotation
 *                               (models.list, Flash-Lite first; 429 → the next model; refusals get
 *                               the phonetic ask once - the #220 RECITATION rescue)
 *   POST /api/stt/model         one window with a keyed free model (model=groq-whisper, deepgram, …,
 *                               mistral-voxtral, gladia, speechmatics) using the user's own key
 *   GET  /api/stt/status        which keys are set + the Gemini rotation and its status (the Models list)
 *   POST /api/stt/cf            same-origin proxy to the Cloudflare Worker (2026-12-26): the raw audio
 *                               body, ?model / ?language / ?vad and the X-STT-* headers are passed
 *                               through server to server, so no browser CORS / Origin allow-list is
 *                               involved (the AI Studio preview runs on ais-dev-*.run.app, which the
 *                               Worker refused). GET answers the Worker's health / model list.
 *   GET  /api/free-lyrics/search  ?title&artist&duration&heard → ranked song hits from NetEase (name
 *                               + lyric-text search), Kugou, QQ, iTunes, Deezer, MusicBrainz, plus
 *                               the top hits' lyrics (synced when available); cached 6 h
 *
 * Every outside call has a timeout; answers are cached; each IP gets a modest per-minute budget.
 * The network and Gemini come from `deps`, so tests run the routes on mocks.
 */
import express from 'express';
import type { Multer } from 'multer';
import { GeminiRotation, GEMINI_FALLBACK_ROTATION, rankGeminiTranscribeModels, transcribeWithRotation, type ListedModel } from '../utils/geminiFreeModels.ts';
import { transcribeKeyed, KEYED_STT_ENV, type KeyedSttId } from '../utils/keyedStt.ts';
import {
  deezerSearchUrl,
  itunesSearchUrl,
  kugouDownloadUrl,
  kugouSearchUrl,
  lyricQueryFromHeard,
  lyricsOvhUrl,
  musicbrainzSearchUrl,
  MUSICBRAINZ_UA,
  NETEASE_HEADERS,
  neteaseLyricUrl,
  neteaseSearchUrl,
  parseDeezerSearch,
  parseItunesSearch,
  parseKugouDownload,
  parseKugouSearch,
  parseLyricsOvh,
  parseMusicbrainz,
  parseNeteaseLyric,
  parseNeteaseSearch,
  parseQqLyric,
  parseQqSearch,
  QQ_HEADERS,
  qqLyricUrl,
  qqSearchUrl,
  rankSongHits,
  TtlCache,
  UA,
  baseTitle,
  type LyricsHit,
  type SongHit,
} from '../utils/lyricsSources.ts';
import type { ModelTranscript } from '../utils/transcriptionModels.ts';
import { fetchMoreLyrics } from './moreLyricsSources.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface FreeSttDeps {
  upload: Multer;
  fetchFn: FetchLike;
  hasGeminiKey: () => boolean;
  /** models.list (names with supportedActions). */
  listGeminiModels: () => Promise<ListedModel[]>;
  /** One generateContent call with inline audio; text + finish reason. */
  geminiGenerate: (p: { model: string; prompt: string; audioBase64: string; mimeType: string; signal?: AbortSignal }) => Promise<{ text: string; finishReason?: string }>;
  /** The user (when signed in) for their saved keys. */
  uid: (req: express.Request) => Promise<string | null>;
  /** The user's / server's key for a provider name (groq, deepgram, …) or an env name (MISTRAL_API_KEY …). */
  resolveKey: (name: string, uid: string | null) => Promise<string | undefined>;
  /** The existing keyed models (groq-whisper, deepgram, assemblyai, elevenlabs-scribe, cohere-transcribe, groq-whisper-turbo). */
  runExistingModel: (id: string, p: { audio: Buffer; mimeType: string; fileName: string; language: string; prompt: string; apiKey: string }) => Promise<ModelTranscript>;
  /** Provider name (apiKeys.ts) for each existing keyed model id. */
  existingModelKey: Record<string, string>;
  /** The Cloudflare Worker the /api/stt/cf proxy forwards to (default: the deployed Worker). */
  sttWorkerUrl?: string;
  now?: () => number;
  log?: (m: string) => void;
}

/** Headers the Worker reads (passed through by the proxy). */
export const WORKER_PASS_HEADERS = ['content-type', 'x-stt-prompt', 'x-stt-language', 'x-stt-model', 'x-stt-vad', 'x-stt-keyterms'];
/** The Worker refuses bigger bodies (MAX_BYTES 8 MB); a little headroom for JSON / base64. */
export const WORKER_PROXY_MAX_BYTES = 12 * 1024 * 1024;

/** The upstream URL for one proxied call: the Worker + the allowed query keys. Pure. */
export function workerProxyUrl(workerUrl: string, query: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const k of ['model', 'language', 'vad', 'prefix']) {
    const v = query[k];
    if (typeof v === 'string' && v.length <= 80) q.set(k, v);
  }
  const s = q.toString();
  return `${workerUrl.replace(/\/+$/, '')}${s ? `?${s}` : ''}`;
}

const EXISTING_KEYED = ['groq-whisper', 'groq-whisper-turbo', 'deepgram', 'assemblyai', 'elevenlabs-scribe', 'cohere-transcribe'];

/** Per-IP sliding-minute budget. */
export class IpBudget {
  private hits = new Map<string, number[]>();
  constructor(private perMin: number, private now: () => number = Date.now) {}
  take(ip: string): boolean {
    const t = this.now();
    const list = (this.hits.get(ip) || []).filter((x) => t - x < 60_000);
    if (list.length >= this.perMin) {
      this.hits.set(ip, list);
      return false;
    }
    list.push(t);
    this.hits.set(ip, list);
    if (this.hits.size > 5000) this.hits.clear();
    return true;
  }
}

async function getJson(fetchFn: FetchLike, url: string, headers: Record<string, string> = {}, timeoutMs = 6000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: ctrl.signal });
    if (!resp.ok) return null;
    const text = await resp.text();
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Search every free source by name (and NetEase by heard lyric words). */
export async function searchFreeSources(fetchFn: FetchLike, q: { title?: string; artist?: string; heard?: string }): Promise<SongHit[]> {
  const name = [q.artist, q.title].filter(Boolean).join(' ').trim();
  const lyricQ = q.heard ? lyricQueryFromHeard(q.heard) : '';
  const jobs: Array<Promise<SongHit[]>> = [];
  if (name) {
    jobs.push(getJson(fetchFn, neteaseSearchUrl(name, 1), NETEASE_HEADERS).then(parseNeteaseSearch));
    jobs.push(getJson(fetchFn, qqSearchUrl(name), QQ_HEADERS).then(parseQqSearch));
    jobs.push(getJson(fetchFn, itunesSearchUrl(name)).then(parseItunesSearch));
    jobs.push(getJson(fetchFn, deezerSearchUrl(name)).then(parseDeezerSearch));
    if (q.title) jobs.push(getJson(fetchFn, musicbrainzSearchUrl(q.title, q.artist), { 'User-Agent': MUSICBRAINZ_UA }).then(parseMusicbrainz));
  }
  if (lyricQ.split(' ').length >= 3) jobs.push(getJson(fetchFn, neteaseSearchUrl(lyricQ, 1006), NETEASE_HEADERS).then(parseNeteaseSearch));
  const all = await Promise.all(jobs.map((j) => j.catch(() => [] as SongHit[])));
  return all.flat();
}

/** Lyrics for one song from NetEase / QQ / Kugou / lyrics.ovh (synced first). */
export async function fetchFreeLyrics(fetchFn: FetchLike, hit: SongHit, all: ReadonlyArray<SongHit>, opts: { more?: boolean } = {}): Promise<LyricsHit[]> {
  const out: LyricsHit[] = [];
  const key = (t: string) => t.toLowerCase().replace(/\W+/g, '');
  const artistKey = (a: string) => key(a.split(',')[0] || '');
  const same = (h: SongHit) => key(h.title) === key(hit.title) && artistKey(h.artist) === artistKey(hit.artist);
  // an edit (remix, sped up, chopped…) sings the original's words: fall back to the original's lyrics
  const base = baseTitle(hit.title);
  const sameBase = (h: SongHit) => key(baseTitle(h.title)) === key(base) && artistKey(h.artist) === artistKey(hit.artist);
  const pick = (src: SongHit['source']) => (hit.source === src ? hit : all.find((h) => h.source === src && same(h)) || all.find((h) => h.source === src && sameBase(h) && key(h.title) === key(base)) || all.find((h) => h.source === src && sameBase(h)));
  const ne = pick('netease');
  const qq = pick('qq');
  const jobs: Array<Promise<LyricsHit | null>> = [];
  if (ne) jobs.push(getJson(fetchFn, neteaseLyricUrl(ne.id), NETEASE_HEADERS).then((j) => parseNeteaseLyric(j, ne)));
  if (qq) jobs.push(getJson(fetchFn, qqLyricUrl(qq.id), QQ_HEADERS).then((j) => parseQqLyric(j, qq)));
  jobs.push(
    getJson(fetchFn, kugouSearchUrl(hit.artist.split(',')[0].trim(), base, base === hit.title ? hit.durationSec : undefined)).then(async (j) => {
      const k = parseKugouSearch(j)[0];
      if (!k?.accessKey) return null;
      return parseKugouDownload(await getJson(fetchFn, kugouDownloadUrl(k.id, k.accessKey)), { title: hit.title, artist: hit.artist, durationSec: hit.durationSec || k.durationSec });
    })
  );
  jobs.push(getJson(fetchFn, lyricsOvhUrl(hit.artist.split(',')[0].trim(), base), {}, 8000).then((j) => parseLyricsOvh(j, hit)));
  // the extra keyless sources (moreLyricsSources.ts, 2026-12-27): Megalobiz, LyricsPlus, lrcmux, …
  const more = opts.more === false ? null : fetchMoreLyrics(fetchFn, { title: base, artist: hit.artist, durationSec: base === hit.title ? hit.durationSec : undefined, album: hit.album }, { neteaseId: ne?.id }).catch(() => null);
  for (const r of await Promise.all(jobs.map((j) => j.catch(() => null)))) if (r) out.push(r);
  for (const a of (await more)?.found || []) out.push(a);
  return out.sort((a, b) => Number(Boolean(b.synced)) - Number(Boolean(a.synced)));
}

export function createFreeSttRouter(deps: FreeSttDeps): express.Router {
  const router = express.Router();
  const now = deps.now || Date.now;
  const rotation = new GeminiRotation(now);
  const sttBudget = new IpBudget(40, now);
  const workerBudget = new IpBudget(120, now);
  const searchBudget = new IpBudget(20, now);
  const searchCache = new TtlCache<unknown>(6 * 3600_000);
  let chain: string[] = [];
  let chainSource: 'models.list' | 'fallback' = 'fallback';
  let chainAt = 0;
  const geminiChain = async (): Promise<string[]> => {
    if (chain.length && now() - chainAt < 6 * 3600_000) return chain;
    try {
      const listed = await deps.listGeminiModels();
      chain = rankGeminiTranscribeModels(listed);
      chainSource = listed.length ? 'models.list' : 'fallback';
    } catch {
      chain = GEMINI_FALLBACK_ROTATION.slice();
      chainSource = 'fallback';
    }
    chainAt = now();
    return chain;
  };
  const ip = (req: express.Request) => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();

  router.post('/api/stt/gemini', deps.upload.single('audio'), async (req, res) => {
    const file = req.file;
    if (!file?.buffer?.length) return void res.status(400).json({ error: 'Attach the audio.', code: 'bad_request' });
    if (!deps.hasGeminiKey()) return void res.status(503).json({ error: 'GEMINI_API_KEY is not set on the server.', code: 'no_key' });
    if (!sttBudget.take(ip(req))) return void res.status(429).set('Retry-After', '60').json({ error: 'Too many requests, wait a minute.', code: 'rate_limit' });
    const durationSec = Math.max(0.5, Math.min(120, Number(req.body?.durationSec) || 30));
    const mimeType = String(req.body?.mimeType || file.mimetype || 'audio/wav').slice(0, 60);
    try {
      const c = await geminiChain();
      const audioBase64 = file.buffer.toString('base64');
      const out = await transcribeWithRotation({
        chain: c,
        rotation,
        durationSec,
        hint: String(req.body?.prompt || '').slice(0, 2500),
        language: String(req.body?.language || '').slice(0, 40),
        call: ({ model, prompt }) => deps.geminiGenerate({ model, prompt, audioBase64, mimeType }),
        log: deps.log,
      });
      res.json({ transcript: out.transcript, model: `gemini:${out.model}`, tried: out.tried });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      const msg = err instanceof Error ? err.message : String(err);
      const billing = status === 402 || /\b402\b|PAYMENT_REQUIRED|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?/i.test(msg);
      if (billing) {
        res.status(402).json({ error: 'Your Gemini API prepayment credits are depleted. Add billing funds or select a funded API key in AI Studio > Settings > Secrets.', code: 'billing' });
        return;
      }
      const limited = status === 429 || /429|quota|limit|RESOURCE_EXHAUSTED/i.test(msg);
      res.status(limited ? 429 : 502).set(limited ? { 'Retry-After': '120' } : {}).json({ error: msg.slice(0, 200), code: limited ? 'rate_limit' : 'ai_error' });
    }
  });

  router.post('/api/stt/model', deps.upload.single('audio'), async (req, res) => {
    const file = req.file;
    const id = String(req.body?.model || '');
    if (!file?.buffer?.length) return void res.status(400).json({ error: 'Attach the audio.', code: 'bad_request' });
    const isNew = id in KEYED_STT_ENV;
    if (!isNew && !EXISTING_KEYED.includes(id)) return void res.status(400).json({ error: `Unknown model ${id.slice(0, 40)}`, code: 'bad_request' });
    if (!sttBudget.take(ip(req))) return void res.status(429).set('Retry-After', '60').json({ error: 'Too many requests, wait a minute.', code: 'rate_limit' });
    const uid = await deps.uid(req).catch(() => null);
    const key = await deps.resolveKey(isNew ? KEYED_STT_ENV[id as KeyedSttId] : deps.existingModelKey[id], uid).catch(() => undefined);
    if (!key) return void res.status(503).json({ error: `${id} needs its free key.`, code: 'no_key' });
    const mimeType = String(req.body?.mimeType || file.mimetype || 'audio/wav').slice(0, 60);
    const fileName = file.originalname || (mimeType.includes('wav') ? 'audio.wav' : 'audio.mp3');
    try {
      const transcript = isNew
        ? await transcribeKeyed(id as KeyedSttId, { audio: new Blob([new Uint8Array(file.buffer)], { type: mimeType }), fileName, language: String(req.body?.language || ''), prompt: String(req.body?.prompt || ''), apiKey: key, fetchFn: deps.fetchFn })
        : await deps.runExistingModel(id, { audio: file.buffer, mimeType, fileName, language: String(req.body?.language || '').slice(0, 40), prompt: String(req.body?.prompt || '').slice(0, 900), apiKey: key });
      res.json({ transcript, model: id });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      const msg = err instanceof Error ? err.message : String(err);
      const limited = status === 429 || status === 402 || /429|quota|rate limit|credit/i.test(msg);
      res.status(limited ? 429 : 502).json({ error: msg.slice(0, 200), code: limited ? 'rate_limit' : 'ai_error' });
    }
  });

  // Same-origin Cloudflare Worker proxy (2026-12-26). Server to server: no Origin header is sent, so
  // the Worker's browser allow-list does not apply (it only checks a present Origin).
  const workerUrl = (deps.sttWorkerUrl || 'https://ourstarplaylist-stt.ourstarplaylist.workers.dev').replace(/\/+$/, '');
  router.get('/api/stt/cf', async (_req, res) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const r = await deps.fetchFn(workerUrl, { method: 'GET', signal: ctrl.signal }).finally(() => clearTimeout(timer));
      res.status(r.status).type('application/json').send(await r.text());
    } catch (err) {
      res.status(502).json({ ok: false, error: `Worker not reachable: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200), code: 'upstream' });
    }
  });
  router.post('/api/stt/cf', express.raw({ type: () => true, limit: WORKER_PROXY_MAX_BYTES }), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : null;
    if (!body?.length) return void res.status(400).json({ ok: false, error: 'Attach the audio.', code: 'bad_request' });
    if (!workerBudget.take(ip(req))) return void res.status(429).set('Retry-After', '60').json({ ok: false, error: 'Too many requests, wait a minute.', code: 'rate_limit' });
    const headers: Record<string, string> = {};
    for (const h of WORKER_PASS_HEADERS) {
      const v = req.headers[h];
      if (typeof v === 'string' && v) headers[h] = v.slice(0, 8000);
    }
    // the visitor's IP, so the Worker's per-IP limit is per visitor and not per server
    headers['x-stt-client-ip'] = ip(req).slice(0, 64);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90_000);
    // the visitor left (res closes before it was answered): stop the upstream call. Not req 'close':
    // Node fires that as soon as the body has been read, which aborted every call.
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort();
    });
    try {
      const r = await deps.fetchFn(workerProxyUrl(workerUrl, req.query as Record<string, unknown>), { method: 'POST', headers, body: new Uint8Array(body), signal: ctrl.signal });
      const ra = r.headers.get('retry-after');
      if (ra) res.set('Retry-After', ra);
      res.status(r.status).type('application/json').send(await r.text());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(ctrl.signal.aborted ? 504 : 502).json({ ok: false, error: `Worker ${ctrl.signal.aborted ? 'timed out' : 'not reachable'}: ${msg}`.slice(0, 200), code: 'upstream' });
    } finally {
      clearTimeout(timer);
    }
  });

  router.get('/api/stt/status', async (req, res) => {
    const uid = await deps.uid(req).catch(() => null);
    const names = [...new Set([...Object.values(deps.existingModelKey), ...Object.values(KEYED_STT_ENV)])];
    const keys: Record<string, boolean> = {};
    await Promise.all(names.map(async (n) => (keys[n] = Boolean(await deps.resolveKey(n, uid).catch(() => undefined)))));
    const c = deps.hasGeminiKey() ? await geminiChain() : [];
    res.json({ keys, gemini: { available: deps.hasGeminiKey(), source: chainSource, models: rotation.status(c) } });
  });

  router.get('/api/free-lyrics/search', async (req, res) => {
    const title = String(req.query.title || '').trim().slice(0, 160);
    const artist = String(req.query.artist || '').trim().slice(0, 160);
    const heard = String(req.query.heard || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    const durationSec = Number(req.query.duration) || undefined;
    if (!title && heard.split(' ').length < 3) return void res.status(400).json({ error: 'title or heard words needed' });
    // more=0: the caller asks the extra sources itself (songFinder calls /api/free-lyrics/more), so they are not asked twice
    const askMore = String(req.query.more ?? '') !== '0';
    const key = JSON.stringify([title.toLowerCase(), artist.toLowerCase(), heard.toLowerCase().slice(0, 200), Math.round(durationSec || 0), askMore]);
    const cached = searchCache.get(key, now());
    if (cached) return void res.json({ ...(cached as object), cached: true });
    if (!searchBudget.take(ip(req))) return void res.status(429).set('Retry-After', '60').json({ error: 'Too many searches, wait a minute.', code: 'rate_limit' });
    const hits = await searchFreeSources(deps.fetchFn, { title, artist, heard });
    let ranked = rankSongHits(hits, { title, artist, heard, durationSec });
    // lyrics for the best few; with heard words, re-rank by how much of them each song contains
    const lyrics = new Map<SongHit, LyricsHit[]>();
    await Promise.all(ranked.slice(0, 3).map(async (r, i) => lyrics.set(r.hit, await fetchFreeLyrics(deps.fetchFn, r.hit, hits, { more: askMore && i === 0 }))));
    if (heard) ranked = rankSongHits(hits, { title, artist, heard, durationSec }, (h) => lyrics.get(h)?.[0]?.plain || null);
    const body = { hits: ranked.slice(0, 8), lyrics: ranked.slice(0, 3).flatMap((r) => lyrics.get(r.hit) || []) };
    searchCache.set(key, body, now());
    res.json(body);
  });

  return router;
}
