/**
 * ourstarplaylist-stt — Cloudflare Worker: lyric transcription with Workers AI Whisper.
 *
 * Deploy (Cloudflare dashboard → Workers & Pages → Create → "Hello World" → paste this file):
 *   - Worker name: ourstarplaylist-stt
 *   - Settings → Bindings → Add → Workers AI, variable name: AI
 *   - (optional) Settings → Variables: MAX_BYTES (default 8 MB), RATE_PER_MIN (default 20 per IP, 0 = off)
 *   - URL: https://ourstarplaylist-stt.<your-subdomain>.workers.dev
 *     (optional route: ourstarplaylist.us/__/stt* → this Worker)
 * wrangler.toml equivalent:
 *   name = "ourstarplaylist-stt"
 *   main = "worker-stt.js"
 *   compatibility_date = "2026-12-01"
 *   [ai]
 *   binding = "AI"
 *
 * Request: POST <url>[?model=...&language=xx]
 *   a) raw audio body (Content-Type audio/wav, audio/mpeg, application/octet-stream, ...),
 *      optional headers X-STT-Prompt (URI-encoded initial prompt), X-STT-Language, X-STT-Model
 *   b) JSON { audio: "<base64>", language?, initial_prompt?, model?, prefix? }
 * model (2026-12-26, every speech-to-text model in the Workers AI catalog that takes a whole file):
 *   "whisper-large-v3-turbo" (default; segments + word timestamps)
 *   "whisper"                (@cf/openai/whisper; word timestamps)
 *   "nova-3"                 (@cf/deepgram/nova-3; Deepgram, word timestamps + confidence; the
 *                             answer is mapped to { text, words:[{word,start,end,confidence}] })
 *   (@cf/deepgram/flux is WebSocket-only and @cf/openai/whisper-tiny-en was removed: not offered)
 * vad: "0" turns Whisper's voice-activity filter off (?vad=0, header X-STT-Vad or JSON vad:false):
 *      on music the filter can cut whole sung lines, so the app sends vad=0 for songs.
 * keyterms: up to 40 song words for nova-3 (header X-STT-Keyterms, URI-encoded, comma separated).
 * Response: { ok: true, model, result: <Workers AI output> }  or  { ok: false, error, code }
 * GET <url> → { ok: true, service: "ourstarplaylist-stt", models: [...] } (health check)
 * CORS (browser calls): ourstarplaylist.us, *.ai.studio, aistudio.google.com, *.goog, the AI Studio
 *   Cloud Run previews ais-dev-*.run.app / ais-pre-*.run.app, localhost. The app normally calls
 *   through its own server (/api/stt/cf), which sends no Origin and X-STT-Client-IP for the limit.
 * Nothing beyond the AI binding is needed.
 */

const MODELS = {
  'whisper-large-v3-turbo': '@cf/openai/whisper-large-v3-turbo',
  '@cf/openai/whisper-large-v3-turbo': '@cf/openai/whisper-large-v3-turbo',
  whisper: '@cf/openai/whisper',
  '@cf/openai/whisper': '@cf/openai/whisper',
  'nova-3': '@cf/deepgram/nova-3',
  '@cf/deepgram/nova-3': '@cf/deepgram/nova-3',
};
const MODEL_NAMES = ['whisper-large-v3-turbo', 'whisper', 'nova-3'];

/** Deepgram nova-3 answer → the Whisper-like shape the app reads ({ text, words }). */
function mapNova(out) {
  const alt = out && out.results && out.results.channels && out.results.channels[0] && out.results.channels[0].alternatives && out.results.channels[0].alternatives[0];
  if (!alt) return { text: '', words: [] };
  const words = (alt.words || []).map((w) => ({ word: String(w.punctuated_word || w.word || ''), start: Number(w.start) || 0, end: Number(w.end) || 0, confidence: typeof w.confidence === 'number' ? w.confidence : undefined }));
  return { text: String(alt.transcript || ''), words, confidence: alt.confidence };
}

function sniffType(bytes) {
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return 'audio/wav';
  if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67) return 'audio/ogg';
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return 'audio/flac';
  return 'audio/wav';
}

const EXACT_ORIGINS = new Set([
  'https://ourstarplaylist.ai.studio',
  'https://ourstarplaylist.us',
  'https://www.ourstarplaylist.us',
  'https://aistudio.google.com',
]);

/**
 * The app runs on its own domain, in AI Studio (aistudio.google.com / *.ai.studio / *.goog previews,
 * and the Build preview + shared preview on Cloud Run: https://ais-dev-<id>-<n>.<region>.run.app /
 * https://ais-pre-<id>-<n>.<region>.run.app, added 2026-12-26) and on localhost. The app's own server
 * also calls this Worker through its same-origin proxy (/api/stt/cf): no Origin header, so no list.
 */
const AI_STUDIO_RUN_APP = /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/;
function allowedOrigin(origin) {
  if (!origin) return '';
  if (EXACT_ORIGINS.has(origin)) return origin;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return '';
  }
  const h = u.hostname;
  if (u.protocol === 'https:' && (h.endsWith('.goog') || h.endsWith('.ai.studio') || h === 'ai.studio' || h.endsWith('.aistudio.google.com') || h.endsWith('.ourstarplaylist.us') || AI_STUDIO_RUN_APP.test(h))) return origin;
  if ((u.protocol === 'http:' || u.protocol === 'https:') && (h === 'localhost' || h === '127.0.0.1')) return origin;
  return '';
}

function corsHeaders(origin) {
  const o = allowedOrigin(origin);
  const h = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-STT-Prompt, X-STT-Language, X-STT-Model, X-STT-Vad, X-STT-Keyterms',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (o) h['Access-Control-Allow-Origin'] = o;
  return h;
}

function json(body, status, origin, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin), ...extra } });
}

/** Base64 of bytes, in pieces (a 10 MB file would blow the argument limit of String.fromCharCode). */
function toBase64(bytes) {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(String(b64).replace(/^data:[^,]*,/, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Simple per-IP limit per isolate (best effort; Workers have no shared memory). */
const hits = new Map();
function rateLimited(ip, perMin) {
  if (!perMin) return false;
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > perMin;
}

const lang2 = (v) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(s) ? s : undefined;
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (request.method === 'GET') return json({ ok: true, service: 'ourstarplaylist-stt', models: MODEL_NAMES }, 200, origin);
    if (request.method !== 'POST') return json({ ok: false, error: 'Use POST with the audio.', code: 'method' }, 405, origin);
    // a browser on another site gets no CORS header (and so can't read the answer); refuse it early
    if (origin && !allowedOrigin(origin)) return json({ ok: false, error: 'Origin not allowed.', code: 'origin' }, 403, origin);
    if (!env.AI) return json({ ok: false, error: 'The Workers AI binding "AI" is missing on this Worker.', code: 'config' }, 500, origin);

    // the app's proxy (no Origin) passes the visitor's IP, so the limit stays per visitor rather than
    // one shared limit for the app's server
    const proxied = !origin && request.headers.get('X-STT-Client-IP');
    const ip = `${request.headers.get('CF-Connecting-IP') || 'unknown'}${proxied ? `|${String(proxied).slice(0, 64)}` : ''}`;
    const perMin = env.RATE_PER_MIN === undefined ? 20 : Number(env.RATE_PER_MIN) || 0;
    if (rateLimited(ip, perMin)) return json({ ok: false, error: 'Too many requests, wait a minute.', code: 'rate_limit' }, 429, origin, { 'Retry-After': '60' });

    const maxBytes = Number(env.MAX_BYTES) || 8 * 1024 * 1024;
    const url = new URL(request.url);
    const ctype = (request.headers.get('Content-Type') || '').toLowerCase();
    let audio;
    let opts = {};
    try {
      if (ctype.includes('application/json')) {
        const body = await request.json();
        if (!body || typeof body.audio !== 'string') return json({ ok: false, error: 'JSON needs "audio" (base64).', code: 'bad_request' }, 400, origin);
        if (body.audio.length > Math.ceil((maxBytes * 4) / 3) + 64) return json({ ok: false, error: `Audio is over ${Math.round(maxBytes / 1048576)} MB; send shorter pieces.`, code: 'too_large' }, 413, origin);
        audio = fromBase64(body.audio);
        opts = body;
      } else {
        const len = Number(request.headers.get('Content-Length') || 0);
        if (len > maxBytes) return json({ ok: false, error: `Audio is over ${Math.round(maxBytes / 1048576)} MB; send shorter pieces.`, code: 'too_large' }, 413, origin);
        audio = new Uint8Array(await request.arrayBuffer());
        let prompt = request.headers.get('X-STT-Prompt') || '';
        try {
          prompt = decodeURIComponent(prompt);
        } catch {
          /* sent unencoded */
        }
        opts = {
          initial_prompt: prompt || url.searchParams.get('initial_prompt') || undefined,
          language: request.headers.get('X-STT-Language') || url.searchParams.get('language') || undefined,
          model: request.headers.get('X-STT-Model') || url.searchParams.get('model') || undefined,
          vad: request.headers.get('X-STT-Vad') || url.searchParams.get('vad') || undefined,
          keyterms: (() => {
            const k = request.headers.get('X-STT-Keyterms') || url.searchParams.get('keyterms') || '';
            try {
              return decodeURIComponent(k);
            } catch {
              return k;
            }
          })(),
        };
      }
    } catch (e) {
      return json({ ok: false, error: `Could not read the audio: ${String(e && e.message ? e.message : e).slice(0, 160)}`, code: 'bad_request' }, 400, origin);
    }
    if (!audio || audio.length < 512) return json({ ok: false, error: 'No audio received.', code: 'bad_request' }, 400, origin);
    if (audio.length > maxBytes) return json({ ok: false, error: `Audio is over ${Math.round(maxBytes / 1048576)} MB; send shorter pieces.`, code: 'too_large' }, 413, origin);

    const modelId = MODELS[String(opts.model || 'whisper-large-v3-turbo')] || MODELS['whisper-large-v3-turbo'];
    const vadOff = opts.vad === false || opts.vad === 0 || String(opts.vad) === '0' || String(opts.vad) === 'false';
    if (modelId === '@cf/deepgram/nova-3') {
      const input = { audio: { body: new Blob([audio]).stream(), contentType: sniffType(audio) }, punctuate: true, smart_format: false, filler_words: true };
      const lang = lang2(opts.language);
      if (lang) input.language = lang;
      else input.detect_language = true;
      const terms = String(opts.keyterms || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 40);
      if (terms.length) input.keyterm = terms.join(' ');
      try {
        const out = await env.AI.run(modelId, input);
        return json({ ok: true, model: modelId, result: mapNova(out), raw: url.searchParams.get('raw') === '1' ? out : undefined }, 200, origin);
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        const limited = /\b(429|3036|3040)\b|rate|limit|capacity|neurons|quota/i.test(msg);
        return json({ ok: false, error: msg.slice(0, 300), code: limited ? 'rate_limit' : 'ai_error' }, limited ? 429 : 502, origin, limited ? { 'Retry-After': '300' } : {});
      }
    }
    let input;
    if (modelId === '@cf/openai/whisper') {
      input = { audio: [...audio] };
    } else {
      input = {
        audio: toBase64(audio),
        task: 'transcribe',
        // music: the voice-activity filter can drop whole sung lines (vad=0 turns it off)
        vad_filter: !vadOff,
        // music: no conditioning on earlier text cuts Whisper's repeat loops
        condition_on_previous_text: false,
        beam_size: 5,
      };
      const lang = lang2(opts.language);
      if (lang) input.language = lang;
      const prompt = String(opts.initial_prompt || '').slice(0, 900).trim();
      if (prompt) input.initial_prompt = prompt;
      const prefix = String(opts.prefix || '').slice(0, 200).trim();
      if (prefix) input.prefix = prefix;
    }
    try {
      const result = await env.AI.run(modelId, input);
      return json({ ok: true, model: modelId, result }, 200, origin);
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      // daily free allowance used up / capacity: a 429 so the app moves to the next model
      const limited = /\b(429|3036|3040)\b|rate|limit|capacity|neurons|quota/i.test(msg);
      return json({ ok: false, error: msg.slice(0, 300), code: limited ? 'rate_limit' : 'ai_error' }, limited ? 429 : 502, origin, limited ? { 'Retry-After': '300' } : {});
    }
  },
};
