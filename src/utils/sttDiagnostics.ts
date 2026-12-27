/**
 * "What was tried" for a song whose lyrics came from a fallback (2026-12-26, the user: "always
 * can't transcribe the audio" with no way to tell why). Each provider that failed gets one short
 * plain line ("Whisper turbo (Cloudflare): this site is not allowed (403 Origin not allowed)"), shown
 * under the song's note on its card and in the lyrics panel. Pure.
 */
import { labelOfSource } from './sttRun.ts';
import { STT_PROVIDER_LABEL } from './sttLadder.ts';

export interface SttAttempt {
  provider: string;
  kind?: string;
  message?: string;
}

/** A provider id → its short name. */
export function providerName(id: string): string {
  if (id in STT_PROVIDER_LABEL) return STT_PROVIDER_LABEL[id as keyof typeof STT_PROVIDER_LABEL];
  return labelOfSource(id);
}

/** One failure → a short plain reason (keeps the HTTP status / code so it can be looked up). */
export function describeSttFailure(a: { kind?: string; message?: string }): string {
  const m = String(a.message || '').replace(/\s+/g, ' ').trim();
  const status = /\((\d{3})\)/.exec(m)?.[1] || /\b(4\d\d|5\d\d)\b/.exec(m)?.[1] || '';
  if (/origin not allowed|"code":"origin"/i.test(m)) return `this site is not allowed by the Worker (${status || '403'} Origin not allowed)`;
  if (/GEMINI_API_KEY|no_key|needs its free key|API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(m)) return `no working API key on the server${status ? ` (${status})` : ''}`;
  if (a.kind === 'rate' || /\b429\b|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(m)) return `free limit reached, try later (429)`;
  if (a.kind === 'timeout' || /timed out/i.test(m)) return 'timed out';
  if (a.kind === 'empty' || /no words/i.test(m)) return 'heard no words';
  if (a.kind === 'network' || /failed to fetch|could not be reached|networkerror|load failed/i.test(m)) return 'could not be reached (blocked by the browser / CORS, or offline)';
  if (a.kind === 'aborted') return 'stopped';
  const jsonErr = /"error"\s*:\s*"([^"]{1,140})/.exec(m)?.[1];
  if (jsonErr) return `${jsonErr.slice(0, 90)}${status ? ` (${status})` : ''}`;
  const tail = m.replace(/^[^:]{0,60}:\s*/, '').slice(0, 90);
  return tail || a.kind || 'failed';
}

/**
 * Failed provider calls → one line per provider (its last failure), in the order first tried; at
 * most `max` lines. A provider that answered at least once in the run is left out.
 */
export function summarizeAttempts(attempts: ReadonlyArray<SttAttempt>, opts: { okProviders?: ReadonlyArray<string>; max?: number } = {}): string[] {
  const ok = new Set(opts.okProviders || []);
  const last = new Map<string, SttAttempt>();
  for (const a of attempts) {
    if (!a?.provider || ok.has(a.provider)) continue;
    if (last.has(a.provider)) last.delete(a.provider);
    last.set(a.provider, a);
  }
  const firstSeen: string[] = [];
  for (const a of attempts) if (a?.provider && last.has(a.provider) && !firstSeen.includes(a.provider)) firstSeen.push(a.provider);
  return firstSeen.slice(0, opts.max ?? 10).map((id) => `${providerName(id)}: ${describeSttFailure(last.get(id)!)}`);
}

/** Lines from an error thrown by the ensemble / ladder (its attempts), else one line from its message. */
export function diagnosticsFromError(err: unknown, fallbackLabel: string): string[] {
  const attempts = (err as { attempts?: SttAttempt[] } | null)?.attempts;
  if (Array.isArray(attempts) && attempts.length) return summarizeAttempts(attempts);
  if (err == null) return [];
  const message = err instanceof Error ? err.message : String(err);
  const kind = (err as { kind?: string }).kind;
  return [`${fallbackLabel}: ${describeSttFailure({ kind, message })}`];
}

/** Keeps the first line per provider name (text before the colon), at most `max`. */
export function mergeDiagnostics(lists: ReadonlyArray<ReadonlyArray<string>>, max = 12): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const line of list) {
      const key = line.split(':')[0].trim().toLowerCase();
      if (!line.trim() || seen.has(key)) continue;
      seen.add(key);
      out.push(line.slice(0, 180));
      if (out.length >= max) return out;
    }
  }
  return out;
}
