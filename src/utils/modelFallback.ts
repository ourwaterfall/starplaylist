/**
 * Last-resort Gemini model for lyrics transcription / generation / sync.
 *
 * The server's lyrics pipeline uses its configured models first (gemini-3.5-transcribe for the
 * verbatim pass, gemini-helium for identify / search / alignment / word sync). When one of those
 * is unavailable (model not found, quota / rate limit, overloaded, server error) the same request
 * is retried once on Gemini 3.8 Flash so the user still gets lyrics instead of an error.
 *
 * Gemini 3.8 Flash takes thinking_level low | medium | high (not 'minimal') and does not use
 * thinking_budget, which is exactly what the existing calls send, so the request is reused as is.
 */
export const LYRICS_FALLBACK_MODEL = 'gemini-3.8-flash';

/** Thinking levels Gemini 3.8 Flash accepts. */
export const FALLBACK_THINKING_LEVELS = ['low', 'medium', 'high'] as const;

/** The models a lyrics call tries, in order: the configured ones first, Gemini 3.8 Flash last. */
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
  return /\b(404|429|500|502|503|504)\b|NOT_FOUND|not found|is not supported|RESOURCE_EXHAUSTED|quota|rate limit|UNAVAILABLE|overloaded|INTERNAL|DEADLINE_EXCEEDED|timed? ?out|temporar/i.test(
    msg
  );
}

/**
 * Run `run(model)` on each model of the chain until one succeeds. Moves on only when the error
 * says the model is unavailable; any other error is thrown straight away.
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
