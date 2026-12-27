/**
 * POST /api/translate {texts: string[], to: "en"} -> {translations: string[], provider} (2026-12-27,
 * "Translate lyrics"). Free keyless providers only, tried in order until one answers every line:
 *   1. Google Translate's public gtx endpoint (translate.googleapis.com, client=gtx)
 *   2. MyMemory (api.mymemory.translated.net, anonymous quota)
 *   3. Lingva (Google Translate front-ends: lingva.ml, lingva.lunar.icu)
 * Results are cached in memory (per target language and line) for 24 h.
 */
import express from 'express';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const MAX_LINES = 60;
const MAX_CHARS = 500;

async function withTimeout(fetchFn: FetchLike, url: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** gtx answers [[["translated","source",...],...], null, "detected-lang", ...]. */
export function parseGtx(j: unknown): { text: string; src: string } | null {
  if (!Array.isArray(j) || !Array.isArray(j[0])) return null;
  const text = (j[0] as unknown[])
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
    .trim();
  return text ? { text, src: typeof j[2] === 'string' ? j[2] : '' } : null;
}

export type TranslateProvider = { name: string; one: (fetchFn: FetchLike, text: string, to: string) => Promise<string | null> };

export const TRANSLATE_PROVIDERS: TranslateProvider[] = [
  {
    name: 'Google (gtx)',
    one: async (f, text, to) => {
      const r = await withTimeout(f, `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`, { headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      return parseGtx(await r.json())?.text ?? null;
    },
  },
  {
    name: 'MyMemory',
    one: async (f, text, to) => {
      const r = await withTimeout(f, `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`autodetect|${to}`)}`);
      if (!r.ok) return null;
      const j = (await r.json()) as { responseStatus?: number | string; responseData?: { translatedText?: string } };
      const t = j?.responseData?.translatedText;
      if (Number(j?.responseStatus) !== 200 || typeof t !== 'string' || /MYMEMORY WARNING|INVALID/i.test(t)) return null;
      return t.trim() || null;
    },
  },
  {
    name: 'Lingva',
    one: async (f, text, to) => {
      for (const host of ['https://lingva.ml', 'https://lingva.lunar.icu']) {
        try {
          const r = await withTimeout(f, `${host}/api/v1/auto/${encodeURIComponent(to)}/${encodeURIComponent(text)}`, {}, 6000);
          if (!r.ok) continue;
          const j = (await r.json()) as { translation?: string };
          if (typeof j?.translation === 'string' && j.translation.trim()) return j.translation.trim();
        } catch {
          /* next host */
        }
      }
      return null;
    },
  },
];

const cache = new Map<string, { v: string; at: number }>();
const DAY = 24 * 3600_000;

export async function translateTexts(fetchFn: FetchLike, texts: string[], to: string, providers: TranslateProvider[] = TRANSLATE_PROVIDERS): Promise<{ translations: string[]; provider: string }> {
  const out: Array<string | null> = texts.map((t) => {
    const c = cache.get(`${to}|${t}`);
    return c && Date.now() - c.at < DAY ? c.v : null;
  });
  let used = out.every((x) => x !== null) ? 'cache' : '';
  for (const p of providers) {
    const todo = out.map((x, i) => (x === null ? i : -1)).filter((i) => i >= 0);
    if (!todo.length) break;
    let ok = 0;
    // a few at a time (keyless endpoints dislike bursts)
    for (let k = 0; k < todo.length; k += 4) {
      await Promise.all(
        todo.slice(k, k + 4).map(async (i) => {
          try {
            const v = await p.one(fetchFn, texts[i], to);
            if (v) {
              out[i] = v;
              cache.set(`${to}|${texts[i]}`, { v, at: Date.now() });
              ok++;
            }
          } catch {
            /* next provider */
          }
        })
      );
    }
    if (ok) used = used ? `${used} + ${p.name}` : p.name;
  }
  if (out.some((x) => x === null)) throw new Error(`Free translation is not answering right now (${out.filter((x) => x === null).length} of ${texts.length} lines left)`);
  return { translations: out as string[], provider: used || 'cache' };
}

export function createTranslateRouter(deps: { fetchFn: FetchLike }) {
  const router = express.Router();
  router.post('/api/translate', express.json({ limit: '200kb' }), async (req, res) => {
    const to = String(req.body?.to || 'en');
    const texts = Array.isArray(req.body?.texts) ? (req.body.texts as unknown[]).map((t) => String(t ?? '').slice(0, MAX_CHARS)) : [];
    if (!LANG.test(to)) return void res.status(400).json({ error: 'Pick a language.' });
    if (!texts.length || texts.length > MAX_LINES) return void res.status(400).json({ error: `Send 1-${MAX_LINES} lines.` });
    try {
      res.json(await translateTexts(deps.fetchFn, texts, to));
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  return router;
}
