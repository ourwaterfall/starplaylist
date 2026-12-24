/**
 * The AI tab's provider fallback (2026-12-24). Every provider is free and needs no setup, and every
 * one has limits: Gemini's free tier answers 429 when its daily quota is used, Pollinations allows
 * one reply per 45 s per network (402 FREE_LIMIT + Retry-After), AI Horde queues. "Auto" tries them
 * in the user's order, skips one that is cooling down, and only waits (with a countdown) when every
 * provider is cooling down. Pure apart from the injected clock / sleep (tested in cloudFallback.test.ts).
 */
import type { ProviderId } from './cloudCatalog';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/** A provider said "not now": 429 / 402 FREE_LIMIT / 503. `retryAfterSec` is how long to wait. */
export class ProviderLimitError extends Error {
  constructor(
    public provider: ProviderId,
    message: string,
    public retryAfterSec: number,
    public status = 429
  ) {
    super(message);
    this.name = 'ProviderLimitError';
  }
}

/** Any other provider failure. `fatal` = do not try this provider again this session (e.g. not signed in). */
export class ProviderError extends Error {
  constructor(
    public provider: ProviderId,
    message: string,
    public status = 0,
    public fatal = false
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/**
 * Retry-After as seconds: a number of seconds or an HTTP date. Missing / unreadable → `fallbackSec`.
 * Clamped to 1 s … 1 day.
 */
export function parseRetryAfter(header: string | null | undefined, fallbackSec: number, nowMs = Date.now()): number {
  const h = String(header ?? '').trim();
  let sec = NaN;
  if (/^\d+(\.\d+)?$/.test(h)) sec = Number(h);
  else if (h) {
    const t = Date.parse(h);
    if (Number.isFinite(t)) sec = (t - nowMs) / 1000;
  }
  if (!Number.isFinite(sec) || sec <= 0) sec = fallbackSec;
  return Math.min(86_400, Math.max(1, Math.ceil(sec)));
}

/** "Retry after 45s" / "retry in 12 seconds" inside an error message (when the header is hidden). */
export function retryAfterFromText(text: string): number | null {
  const m = /retry(?:\s+(?:after|in))?\s+(\d+(?:\.\d+)?)\s*s/i.exec(String(text || ''));
  return m ? Math.ceil(Number(m[1])) : null;
}

const totalChars = (ms: readonly ChatMessage[]) => ms.reduce((n, m) => n + m.content.length + 16, 0);

/**
 * Fits a conversation into `maxChars` (Pollinations: 16,000 incl. tool definitions). Keeps the
 * system prompt and the newest message, drops the oldest turns first, then shortens long turns,
 * then the system prompt itself (its head, where the rules and tools are, is kept).
 */
export function trimMessages(messages: readonly ChatMessage[], maxChars: number): ChatMessage[] {
  const out = messages.map((m) => ({ ...m }));
  if (totalChars(out) <= maxChars) return out;
  const sysIdx = out.findIndex((m) => m.role === 'system');
  const isPinned = (i: number, arr: ChatMessage[]) => i === arr.length - 1 || (sysIdx === 0 && i === 0);
  // 1. drop the oldest middle turns
  while (totalChars(out) > maxChars) {
    const i = out.findIndex((_, k) => !isPinned(k, out));
    if (i < 0) break;
    out.splice(i, 1);
  }
  // 2. shorten what is left: the newest message keeps its end, the system prompt its head
  const cut = (s: string, n: number, keepEnd: boolean) => (s.length <= n ? s : keepEnd ? `…${s.slice(s.length - n + 1)}` : `${s.slice(0, n - 1)}…`);
  if (totalChars(out) > maxChars) {
    const last = out[out.length - 1];
    const sys = out.length > 1 && out[0].role === 'system' ? out[0] : null;
    const room = maxChars - out.length * 16;
    if (sys) {
      const sysRoom = Math.max(Math.floor(room * 0.6), room - last.content.length);
      sys.content = cut(sys.content, Math.max(200, sysRoom), false);
      last.content = cut(last.content, Math.max(200, room - sys.content.length), true);
    } else {
      last.content = cut(last.content, Math.max(200, room), true);
    }
  }
  return out;
}

/** Per-provider "not before" times (ms since epoch). Shared by text and images per provider+kind. */
export class Cooldowns {
  private until = new Map<string, number>();
  constructor(private now: () => number = () => Date.now()) {}
  set(key: string, seconds: number) {
    this.until.set(key, Math.max(this.until.get(key) || 0, this.now() + seconds * 1000));
  }
  /** Seconds left (0 = ready). */
  left(key: string): number {
    const u = this.until.get(key) || 0;
    return Math.max(0, Math.ceil((u - this.now()) / 1000));
  }
  clear(key: string) {
    this.until.delete(key);
  }
}

export interface FallbackOptions {
  /** Providers in the order to try (Auto) or just one (a pinned provider). */
  order: readonly ProviderId[];
  /** Cooldown key suffix, e.g. 'text' or 'image'. */
  kind: string;
  cooldowns: Cooldowns;
  /** Providers that failed for good this session (e.g. not signed in). Skipped. */
  disabled?: Set<ProviderId>;
  sleep: (ms: number) => Promise<void>;
  /** Short, user-facing note when it moves on ("Gemini is at its daily limit, using Pollinations"). */
  onNotice?: (text: string) => void;
  /** Countdown while it waits: seconds left (0 when the wait ends). */
  onWait?: (provider: ProviderId, secondsLeft: number) => void;
  /** Longest wait it accepts when every provider is cooling down (default 75 s). */
  maxWaitSec?: number;
  isStopped?: () => boolean;
}

const LABEL: Record<ProviderId, string> = { gemini: 'Gemini', pollinations: 'Pollinations', horde: 'AI Horde' };

function why(err: unknown): string {
  if (err instanceof ProviderLimitError) return err.status === 503 ? 'is busy' : 'is at its free limit';
  const m = err instanceof Error ? err.message : String(err);
  if (/sign in|auth|401|403/i.test(m)) return 'needs you signed in';
  const short = m.replace(/^AI Horde:\s*/i, '').slice(0, 70);
  return short ? `did not answer (${short})` : 'did not answer';
}

/**
 * Runs `attempt` on the first provider that is ready, falling back down `order` on a limit or an
 * error. When all are cooling down, waits for the soonest (counting down) if that is under
 * `maxWaitSec`, then tries again. Returns the provider used with the result.
 */
export async function runWithFallback<T>(attempt: (provider: ProviderId) => Promise<T>, o: FallbackOptions): Promise<{ provider: ProviderId; value: T }> {
  const maxWait = o.maxWaitSec ?? 75;
  const key = (p: ProviderId) => `${p}:${o.kind}`;
  const failedThisRun = new Set<ProviderId>();
  let lastErr: unknown = null;
  for (let round = 0; round < 3; round++) {
    for (const p of o.order) {
      if (o.isStopped?.()) throw new Error('Stopped');
      if (o.disabled?.has(p) || failedThisRun.has(p)) continue;
      if (o.cooldowns.left(key(p)) > 0) continue;
      try {
        const value = await attempt(p);
        return { provider: p, value };
      } catch (err) {
        lastErr = err;
        if (err instanceof Error && err.message === 'Stopped') throw err;
        if (err instanceof ProviderLimitError) o.cooldowns.set(key(p), err.retryAfterSec);
        else {
          failedThisRun.add(p);
          if (err instanceof ProviderError && err.fatal) o.disabled?.add(p);
        }
        const next = o.order.find((q) => q !== p && !o.disabled?.has(q) && !failedThisRun.has(q) && o.cooldowns.left(key(q)) === 0 && o.order.indexOf(q) > o.order.indexOf(p));
        if (next) o.onNotice?.(`${LABEL[p]} ${why(err)}, using ${LABEL[next]}.`);
      }
    }
    // nothing ready: wait for the soonest cooldown, if it is short enough
    const waiting = o.order.filter((p) => !o.disabled?.has(p) && !failedThisRun.has(p)).map((p) => ({ p, s: o.cooldowns.left(key(p)) }));
    if (!waiting.length) break;
    const soonest = waiting.sort((a, b) => a.s - b.s)[0];
    if (soonest.s <= 0) continue;
    if (soonest.s > maxWait) {
      throw new ProviderLimitError(soonest.p, `${LABEL[soonest.p]} is at its free limit for about ${formatWait(soonest.s)}.${lastErr instanceof Error ? ` (${lastErr.message.slice(0, 160)})` : ''}`, soonest.s);
    }
    o.onNotice?.(`Every free AI is cooling down; ${LABEL[soonest.p]} is ready in ${soonest.s} s.`);
    for (let s = soonest.s; s > 0; s--) {
      if (o.isStopped?.()) throw new Error('Stopped');
      o.onWait?.(soonest.p, s);
      await o.sleep(1000);
    }
    o.onWait?.(soonest.p, 0);
  }
  if (lastErr) throw lastErr;
  throw new ProviderError(o.order[0] || 'gemini', 'No free AI provider is available right now.');
}

export function formatWait(sec: number): string {
  if (sec < 90) return `${Math.ceil(sec)} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${Math.round(sec / 3600)} h`;
}
