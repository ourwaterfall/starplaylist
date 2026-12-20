/**
 * Fast, low-quota fallback Gemini model for lyrics transcription / generation / sync.
 *
 * The server's lyrics pipeline uses its configured model first (`gemini-helium` for identify /
 * search / alignment / word sync, `gemini-3.5-transcribe` on v1beta for the optional verbatim
 * draft pass). When a primary model is unavailable (model not found, 429 quota / rate limit,
 * 500/503 overloaded, or timed out), the same request is retried immediately on Gemini 3.5 Flash
 * Lite so the user still gets fast, accurate lyrics instead of hanging past proxy timeouts.
 *
 * Gemini 3.5 Flash Lite supports audio, structured JSON schemas, streaming, and
 * `thinking_level` (`minimal` | `low` | `medium` | `high`), and typically responds in ~1–3 s.
 */
export const LYRICS_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

/** Thinking levels supported by both primary and fallback lyrics models. */
export const FALLBACK_THINKING_LEVELS = ['low', 'medium', 'high'] as const;

/**
 * The models a lyrics call tries, in order: configured models first, Gemini 3.5 Flash Lite last.
 * Set `includeFallback = false` for specialized endpoints (such as `gemini-3.5-transcribe` on
 * `v1beta`) where callers fall straight back to the next pipeline stage instead.
 */
export function buildModelChain(...configured: Array<string | null | undefined>): string[] {
  const chain: string[] = [];
  for (const m of configured) {
    const id = String(m || '').trim();
    if (id && !chain.includes(id)) chain.push(id);
  }
  if (!chain.includes(LYRICS_FALLBACK_MODEL)) chain.push(LYRICS_FALLBACK_MODEL);
  return chain;
}

function errorText(err: unknown): string {
  if (err instanceof Error) {
    const extra = (err as { status?: unknown; code?: unknown }).status ?? (err as { code?: unknown }).code;
    return `${extra ?? ''} ${err.message}`;
  }
  if (err && typeof err === 'object') {
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

/**
 * True when the error means "this model can't serve the request right now" (so another model
 * may), false for problems a different model won't fix (bad API key, permission, bad input).
 */
export function isModelUnavailableError(err: unknown): boolean {
  const msg = errorText(err);
  if (/API_KEY_INVALID|invalid api key|PERMISSION_DENIED|\b401\b|\b403\b/i.test(msg)) return false;
  return /\b(404|408|429|500|502|503|504)\b|NOT_FOUND|not found|is not supported|RESOURCE_EXHAUSTED|quota|rate limit|UNAVAILABLE|overloaded|INTERNAL|DEADLINE_EXCEEDED|timed? ?out|timeout|aborted|ECONNRESET|socket hang up|fetch failed|temporar/i.test(
    msg
  );
}

/**
 * Run `run(model)` on each model of the chain until one succeeds. Moves on only when the error
 * says the model is unavailable or timed out; any other error is thrown straight away.
 */
export async function withModelFallback<T>(
  chain: string[],
  run: (model: string) => Promise<T>,
  label = 'Gemini call',
  log: (msg: string) => void = (m) => console.warn(m)
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    const model = chain[i];
    try {
      return await run(model);
    } catch (err) {
      lastErr = err;
      const next = chain[i + 1];
      if (!next || !isModelUnavailableError(err)) throw err;
      log(`${label}: ${model} unavailable (${errorText(err).trim().slice(0, 140)}), falling back to ${next}`);
    }
  }
  throw lastErr;
}
