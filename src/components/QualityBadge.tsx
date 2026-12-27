import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { qualityBadge, type QualityLevel } from '../utils/transcribeRescue';

/** Neutral pill naming the speech model that made the lyrics ("Whisper (Cloudflare)"). */
export const ProviderBadge: React.FC<{ provider?: string; className?: string }> = ({ provider, className = '' }) => {
  if (!provider) return null;
  return (
    <span
      className={`shrink-0 inline-flex items-center h-5 px-1.5 rounded-full text-[10px] font-medium whitespace-nowrap text-[var(--text-muted)] bg-[var(--bg-input)] max-w-[11rem] truncate ${className}`}
      title={`Lyrics transcribed by ${provider}`}
      data-testid="lyrics-provider"
    >
      {provider}
    </span>
  );
};

/**
 * Small pill on a song whose lyrics came from a fallback (2026-12-26): "Partial", "From LRCLIB",
 * "Low confidence" or "Add lyrics". The note explains it (title / screen readers). Fits a 360 px row.
 */
export const QualityBadge: React.FC<{ level: QualityLevel; note?: string; className?: string }> = ({ level, note, className = '' }) => {
  const text = qualityBadge({ level });
  if (!text) return null;
  const tone =
    level === 'placeholder' || level === 'low'
      ? 'text-[var(--warning,#f5a524)] bg-[color-mix(in_srgb,var(--warning,#f5a524)_14%,transparent)]'
      : 'text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]';
  return (
    <span
      className={`shrink-0 inline-flex items-center gap-1 h-5 px-1.5 rounded-full text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${tone} ${className}`}
      title={note}
      aria-label={note ? `${text}: ${note}` : text}
      data-testid="lyrics-quality"
    >
      {(level === 'placeholder' || level === 'low') && <AlertTriangle className="w-3 h-3" />}
      {text}
    </span>
  );
};

/**
 * "Why?" under a fallback note (2026-12-26): every transcription service that was tried and why it
 * failed ("Whisper turbo (Cloudflare): this site is not allowed by the Worker (403 …)"), collapsed
 * to one tappable line so a 360 px card stays short.
 */
export const SttTriedList: React.FC<{ tried?: string[]; className?: string }> = ({ tried, className = '' }) => {
  if (!tried || !tried.length) return null;
  return (
    <details className={`text-[11px] text-[var(--text-muted)] ${className}`} data-testid="stt-tried">
      <summary className="cursor-pointer select-none min-h-[32px] flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
        Why? {tried.length} transcription service{tried.length === 1 ? '' : 's'} tried
      </summary>
      <ul className="mt-1 space-y-0.5 pl-1">
        {tried.map((t, i) => (
          <li key={i} className="break-words leading-snug">
            · {t}
          </li>
        ))}
      </ul>
    </details>
  );
};
