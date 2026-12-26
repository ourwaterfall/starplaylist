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
