import React, { useCallback, useEffect, useState } from 'react';
import { providerAuthHeaders } from '../utils/providerClient';

interface Row {
  id: string;
  label: string;
  configured: boolean;
  free: string;
  exhausted: { until: number; kind: string; message: string } | null;
  quota: { remaining: Record<string, string>; usedToday?: number; dailyLimit?: number; unit?: string } | null;
  lastUsed: { at: number; ok: boolean; note?: string } | null;
}

interface Status {
  order: { transcription: string[]; text: string[] };
  providers: Row[];
}

const TESTABLE = new Set(['cloudflare', 'groq', 'gemini']);

const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "6,900 audio s left · 87 requests left" from the provider's own headers or the day's estimate. */
export function quotaText(q: Row['quota']): string {
  if (!q) return '';
  const parts: string[] = [];
  if (q.dailyLimit) parts.push(`${Math.max(0, Math.round(q.dailyLimit - (q.usedToday || 0))).toLocaleString()} of ${q.dailyLimit.toLocaleString()} free ${q.unit || 'units'} left today (estimate)`);
  for (const [k, v] of Object.entries(q.remaining || {})) parts.push(`${Number(v).toLocaleString()} ${k.replace(/-/g, ' ')} left`);
  return parts.join(' · ');
}

/**
 * Settings → AI providers (Dec 2026): which free providers are set up, what is left of their free
 * quota, the order they are tried in, and a Test button that sends a 2 s sample.
 */
export const AiProvidersSection: React.FC<{ refreshKey?: unknown }> = ({ refreshKey }) => {
  const [status, setStatus] = useState<Status | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai-providers', { headers: { Accept: 'application/json', ...(await providerAuthHeaders()) } });
      if (resp.ok) setStatus((await resp.json()) as Status);
    } catch {
      /* offline: keep the last status */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const test = async (id: string) => {
    setTesting(id);
    try {
      const resp = await fetch('/api/ai-providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(await providerAuthHeaders()) },
        body: JSON.stringify({ provider: id }),
      });
      const j = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string; note?: string; ms?: number };
      setResults((r) => ({ ...r, [id]: { ok: Boolean(j.ok), text: j.ok ? `Works (${Math.round((j.ms || 0) / 100) / 10} s). ${j.note || ''}` : j.error || 'The test failed.' } }));
    } catch (err) {
      setResults((r) => ({ ...r, [id]: { ok: false, text: err instanceof Error ? err.message : 'The test failed.' } }));
    } finally {
      setTesting(null);
      void load();
    }
  };

  return (
    <section className="space-y-3" data-testid="ai-providers-section">
      <div>
        <h2 className="ui-section-title">AI providers</h2>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Tried in this order; one that is out of free quota or credit is skipped at once until it resets.
          {status && (
            <>
              {' '}
              Lyrics: {status.order.transcription.join(' → ')}. AI Review: {status.order.text.join(' → ')}.
            </>
          )}
        </p>
      </div>
      <div className="ui-card !rounded-2xl divide-y divide-[var(--border-subtle)] overflow-hidden">
        {!status && <div className="px-4 sm:px-5 py-3 text-xs text-[var(--text-muted)]">Reading the AI providers…</div>}
        {status?.providers.map((p, i) => {
          const state = !p.configured ? 'Not set up' : p.exhausted ? `Paused until ${fmtTime(p.exhausted.until)} (${p.exhausted.kind.replace('_', ' ')})` : 'Ready';
          const q = quotaText(p.quota);
          const res = results[p.id];
          return (
            <div key={p.id} className="px-4 sm:px-5 py-3 space-y-1 text-[13px]" data-testid={`ai-provider-${p.id}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[var(--text-primary)] font-medium">
                    {i + 1}. {p.label}
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">{p.free}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-xs ${p.exhausted ? 'text-[var(--warning,#d97706)]' : 'text-[var(--text-muted)]'}`}>{state}</span>
                  {TESTABLE.has(p.id) && p.configured && (
                    <button type="button" className="ui-btn ui-btn-secondary ui-btn-pill !h-8 !text-xs" disabled={testing !== null} onClick={() => void test(p.id)}>
                      {testing === p.id ? 'Testing…' : 'Test'}
                    </button>
                  )}
                </div>
              </div>
              {q && <div className="text-xs text-[var(--text-muted)]">{q}</div>}
              {p.exhausted && <div className="text-xs text-[var(--text-muted)] break-words">{p.exhausted.message}</div>}
              {res && (
                <div className={`text-xs break-words ${res.ok ? 'text-[var(--text-muted)]' : 'text-[var(--warning,#d97706)]'}`} aria-live="polite">
                  {res.text}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
