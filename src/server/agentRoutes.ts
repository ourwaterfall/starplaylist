/**
 * The AI tab's Gemini routes (2026-12-24). Gemini is the tab's default free provider: the app's own
 * GEMINI_API_KEY, so the user sets nothing up. Signed-in users only (Firebase ID token, the same
 * check as the other routes) with a per-user rate limit, so the routes are not a free proxy for
 * anyone on the internet.
 *
 *   GET  /api/agent-models   the key's generateContent models (models.list), ranked, cached 10 min
 *   POST /api/agent-chat     one chat turn (text only; the browser runs every tool itself)
 *   POST /api/agent-image    one picture, only when the key offers a Gemini image model
 *
 * A 429 from Gemini is passed on as 429 with retryAfterSec so the browser falls back to Pollinations.
 */
import express from 'express';
import { geminiImageModels, rankGeminiTextModels, type GeminiModelInfo } from '../utils/agent/cloudCatalog.ts';

/** The parts of @google/genai the routes use (injected so tests run without a key). */
export interface AgentGenAi {
  models: {
    list: (p?: { config?: { pageSize?: number } }) => Promise<AsyncIterable<GeminiModelInfo>>;
    generateContent: (p: {
      model: string;
      contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
      config?: Record<string, unknown>;
    }) => Promise<{ text?: string; candidates?: Array<{ content?: { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string } }> } }> }>;
  };
}

export interface RateLimitRule {
  perMinute: number;
  perDay: number;
}

/** Per-user sliding window limiter (in memory; one server process). */
export function createRateLimiter(rule: RateLimitRule, now: () => number = () => Date.now()) {
  const hits = new Map<string, number[]>();
  return {
    /** null = allowed (and counted); else seconds until the next request is allowed. */
    take(user: string): number | null {
      const t = now();
      const list = (hits.get(user) || []).filter((x) => t - x < 86_400_000);
      const lastMin = list.filter((x) => t - x < 60_000);
      if (lastMin.length >= rule.perMinute) {
        hits.set(user, list);
        return Math.max(1, Math.ceil((lastMin[0] + 60_000 - t) / 1000));
      }
      if (list.length >= rule.perDay) {
        hits.set(user, list);
        return Math.max(1, Math.ceil((list[0] + 86_400_000 - t) / 1000));
      }
      list.push(t);
      hits.set(user, list);
      // keep the map small
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 86_400_000) hits.delete(k);
      return null;
    },
  };
}

export const CHAT_LIMIT: RateLimitRule = { perMinute: 20, perDay: 400 };
export const IMAGE_LIMIT: RateLimitRule = { perMinute: 3, perDay: 30 };

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

/** The request's messages, cleaned: known roles, strings, newest 24, each ≤ 12k chars. */
export function cleanMessages(raw: unknown): Msg[] {
  const arr = Array.isArray(raw) ? (raw as Array<{ role?: unknown; content?: unknown }>) : [];
  return arr
    .filter((m) => m && typeof m.content === 'string' && ['system', 'user', 'assistant'].includes(String(m.role)))
    .slice(-24)
    .map((m) => ({ role: String(m.role) as Msg['role'], content: String(m.content).slice(0, 12_000) }));
}

/** Gemini contents: alternating user/model turns (merged when two in a row share a role). */
export function toGeminiContents(msgs: Msg[], putSystemInUser: boolean): { system: string; contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> } {
  const system = msgs.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const m of msgs) {
    if (m.role === 'system') continue;
    const role = m.role === 'user' ? 'user' : 'model';
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += `\n\n${m.content}`;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (contents[0]?.role === 'model') contents.unshift({ role: 'user', parts: [{ text: '(start)' }] });
  if (putSystemInUser && system && contents[0]) contents[0].parts[0].text = `${system}\n\n${contents[0].parts[0].text}`;
  return { system, contents };
}

export function isQuotaError(err: unknown): boolean {
  const e = err as { status?: unknown; code?: unknown; message?: unknown };
  return Number(e?.status) === 429 || Number(e?.code) === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(String(e?.message || ''));
}

/** "Please retry in 37.2s" / retryDelay "37s" inside a Gemini error. */
export function retryDelayFromError(err: unknown, fallbackSec = 60): number {
  const m = /retry(?:Delay)?["':\s]*(?:in\s*)?"?(\d+(?:\.\d+)?)s/i.exec(String((err as { message?: unknown })?.message || ''));
  return m ? Math.max(1, Math.ceil(Number(m[1]))) : fallbackSec;
}

export function createAgentRoutes(deps: {
  ai: AgentGenAi | null;
  verifyUser: (req: express.Request) => Promise<{ uid: string }>;
  now?: () => number;
}) {
  const router = express.Router();
  const now = deps.now || (() => Date.now());
  const chatLimit = createRateLimiter(CHAT_LIMIT, now);
  const imageLimit = createRateLimiter(IMAGE_LIMIT, now);
  let cache: { at: number; text: ReturnType<typeof rankGeminiTextModels>; image: ReturnType<typeof geminiImageModels> } | null = null;

  async function catalog() {
    if (cache && now() - cache.at < 10 * 60_000) return cache;
    if (!deps.ai) throw Object.assign(new Error('No Gemini key on the server.'), { status: 503 });
    const pager = await deps.ai.models.list({ config: { pageSize: 100 } });
    const all: GeminiModelInfo[] = [];
    for await (const m of pager) {
      all.push(m);
      if (all.length > 400) break;
    }
    cache = { at: now(), text: rankGeminiTextModels(all), image: geminiImageModels(all) };
    return cache;
  }

  async function auth(req: express.Request, res: express.Response): Promise<string | null> {
    try {
      return (await deps.verifyUser(req)).uid;
    } catch (err) {
      const status = Number((err as { status?: unknown })?.status) || 401;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Sign in first.' });
      return null;
    }
  }

  function fail(res: express.Response, err: unknown, what: string) {
    if (isQuotaError(err)) {
      const sec = retryDelayFromError(err);
      res.setHeader('Retry-After', String(sec));
      res.status(429).json({ error: `Gemini's free ${what} quota is used up for now.`, code: 'QUOTA', retryAfterSec: sec });
      return;
    }
    const status = Number((err as { status?: unknown })?.status);
    const msg = err instanceof Error ? err.message : String(err);
    res.status(status >= 400 && status < 600 ? status : 502).json({ error: msg.slice(0, 300) });
  }

  router.get('/api/agent-models', async (req, res) => {
    if (!(await auth(req, res))) return;
    try {
      const c = await catalog();
      res.json({ text: c.text, image: c.image, defaultText: c.text[0]?.id || '', defaultImage: c.image[0]?.id || '' });
    } catch (err) {
      fail(res, err, 'model list');
    }
  });

  router.post('/api/agent-chat', express.json({ limit: '300kb' }), async (req, res) => {
    const uid = await auth(req, res);
    if (!uid) return;
    const wait = chatLimit.take(uid);
    if (wait !== null) {
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: `Too many AI messages; try again in ${wait} s.`, code: 'RATE_LIMIT', retryAfterSec: wait });
      return;
    }
    try {
      if (!deps.ai) throw Object.assign(new Error('No Gemini key on the server.'), { status: 503 });
      const msgs = cleanMessages(req.body?.messages);
      if (!msgs.some((m) => m.role === 'user')) {
        res.status(400).json({ error: 'No messages.' });
        return;
      }
      const c = await catalog();
      const asked = String(req.body?.model || '').replace(/^models\//, '');
      const model = c.text.find((m) => m.id === asked)?.id || c.text[0]?.id;
      if (!model) throw Object.assign(new Error('This Gemini key offers no chat model.'), { status: 503 });
      const gemma = /^gemma/i.test(model);
      const { system, contents } = toGeminiContents(msgs, gemma);
      const temperature = Math.min(1.5, Math.max(0, Number(req.body?.temperature) || 0.3));
      const maxOutputTokens = Math.min(4096, Math.max(64, Number(req.body?.maxTokens) || 1024));
      const r = await deps.ai.models.generateContent({
        model,
        contents,
        config: { temperature, maxOutputTokens, ...(system && !gemma ? { systemInstruction: system } : {}) },
      });
      const text = String(r.text ?? r.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '').slice(0, 20_000);
      if (!text.trim()) throw Object.assign(new Error('Gemini sent an empty reply.'), { status: 502 });
      res.json({ text, model });
    } catch (err) {
      fail(res, err, 'chat');
    }
  });

  router.post('/api/agent-image', express.json({ limit: '20kb' }), async (req, res) => {
    const uid = await auth(req, res);
    if (!uid) return;
    const wait = imageLimit.take(uid);
    if (wait !== null) {
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: `Too many pictures; try again in ${wait} s.`, code: 'RATE_LIMIT', retryAfterSec: wait });
      return;
    }
    try {
      if (!deps.ai) throw Object.assign(new Error('No Gemini key on the server.'), { status: 503 });
      const c = await catalog();
      const model = c.image[0]?.id;
      if (!model) {
        res.status(404).json({ error: 'This Gemini key offers no image model.' });
        return;
      }
      const prompt = String(req.body?.prompt || '').trim().slice(0, 1500);
      if (!prompt) {
        res.status(400).json({ error: 'No prompt.' });
        return;
      }
      const w = Number(req.body?.width) || 1;
      const h = Number(req.body?.height) || 1;
      const aspect = w > h * 1.3 ? '16:9' : h > w * 1.3 ? '9:16' : '1:1';
      const r = await deps.ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: `${prompt}\nNo text, no letters, no watermark.` }] }],
        config: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } },
      });
      const part = r.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part?.inlineData?.data) throw Object.assign(new Error('Gemini returned no picture.'), { status: 502 });
      res.json({ mime: part.inlineData.mimeType || 'image/png', data: part.inlineData.data, model });
    } catch (err) {
      fail(res, err, 'image');
    }
  });

  return { router };
}
