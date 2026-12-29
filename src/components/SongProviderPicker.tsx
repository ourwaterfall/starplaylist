import React from 'react';
import {
  LOCAL_WHISPER_SIZES,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  TRANSCRIPTION_MODELS,
  type ApiKeyProvider,
  type LocalWhisperSize,
  type ProviderChoice,
  type SongProviderPrefs,
  type TranscriptionModelId,
} from '../utils/songProviders';
import { LOCAL_WHISPER_OPTIONS, describeLocalModel, isLowMemoryDevice } from '../utils/localWhisper';
import { FreeModelsList } from './FreeModelsList';

export interface SongProviderPickerProps {
  prefs: SongProviderPrefs;
  onChange: (next: SongProviderPrefs) => void;
  /** Which optional keys exist (env or saved); null while unknown. */
  keys?: Partial<Record<ApiKeyProvider, boolean>> | null;
  disabled?: boolean;
}

const CHOICES: Array<{ id: ProviderChoice; label: string }> = [
  { id: 'auto', label: 'Auto (recommended)' },
  ...PROVIDER_IDS.map((p) => ({ id: p as ProviderChoice, label: PROVIDER_LABELS[p] })),
];

/**
 * Pick who finds the song, who gives the lyrics, which providers Auto may use, and which model
 * writes down the sung words. Auto order: find the song (Shazam → Genius → LRCLIB → Gemini web),
 * then the lyrics (LRCLIB synced → Genius → Shazam → Gemini web); word timing / sync runs last.
 */
export const SongProviderPicker: React.FC<SongProviderPickerProps> = ({ prefs, onChange, keys, disabled }) => {
  const set = (patch: Partial<SongProviderPrefs>) => onChange({ ...prefs, ...patch, enabled: { ...prefs.enabled, ...(patch.enabled || {}) } });
  const autoOn = prefs.identify === 'auto' || prefs.lyrics === 'auto';
  return (
    <div className="space-y-2 text-[11px]" data-testid="song-provider-picker">
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5">
          <span className="text-[var(--text-muted)]">Find the song with</span>
          <select
            className="ui-field w-full !h-8 text-xs"
            aria-label="Find the song with"
            value={prefs.identify}
            disabled={disabled}
            onChange={(e) => set({ identify: e.target.value as ProviderChoice })}
          >
            {CHOICES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-0.5">
          <span className="text-[var(--text-muted)]">Get lyrics from</span>
          <select
            className="ui-field w-full !h-8 text-xs"
            aria-label="Get lyrics from"
            value={prefs.lyrics}
            disabled={disabled}
            onChange={(e) => set({ lyrics: e.target.value as ProviderChoice })}
          >
            {CHOICES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {autoOn && (
        <fieldset className="flex flex-wrap gap-x-3 gap-y-1" disabled={disabled}>
          <legend className="text-[var(--text-muted)] mb-0.5">Auto uses</legend>
          {PROVIDER_IDS.map((p) => (
            <label key={p} className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.enabled[p]}
                onChange={(e) => {
                  const enabled = { ...prefs.enabled, [p]: e.target.checked };
                  if (!PROVIDER_IDS.some((x) => enabled[x])) return; // keep at least one
                  set({ enabled });
                }}
              />
              {PROVIDER_LABELS[p]}
            </label>
          ))}
        </fieldset>
      )}

      <label className="block space-y-0.5">
        <span className="text-[var(--text-muted)]">Lyrics transcription model</span>
        <select
          className="ui-field w-full !h-8 text-xs"
          aria-label="Lyrics transcription model"
          value={prefs.transcription}
          disabled={disabled}
          onChange={(e) => set({ transcription: e.target.value as TranscriptionModelId })}
        >
          {TRANSCRIPTION_MODELS.map((m) => {
            const missing = Boolean(m.needsKey && keys && !keys[m.needsKey]);
            return (
              <option key={m.id} value={m.id} disabled={missing}>
                {m.label}
                {missing ? ' — needs key' : ''}
              </option>
            );
          })}
        </select>
        <span className="block text-[var(--text-muted)] leading-snug">
          {TRANSCRIPTION_MODELS.find((m) => m.id === prefs.transcription)?.detail}. Whatever model listens, the words are then put on the official lyrics and synced last.
        </span>
      </label>
      <label className="block space-y-0.5">
        <span className="text-[var(--text-muted)]">On-device model</span>
        <select
          className="ui-field w-full !h-8 text-xs"
          aria-label="On-device model"
          value={prefs.localModel}
          disabled={disabled}
          onChange={(e) => set({ localModel: e.target.value as LocalWhisperSize })}
        >
          {LOCAL_WHISPER_SIZES.map((size) => (
            <option key={size} value={size}>
              {LOCAL_WHISPER_OPTIONS[size].label}
            </option>
          ))}
        </select>
        <span className="block text-[var(--text-muted)] leading-snug">
          Used by “On-device Whisper” and as the backup when the server can’t make the lyrics.{' '}
          {describeLocalModel(prefs.localModel, { webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator, lowMemory: isLowMemoryDevice() })}
        </span>
      </label>

      <label className="inline-flex items-start gap-1.5 cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={prefs.geminiTranscribe1} disabled={disabled} onChange={(e) => set({ geminiTranscribe1: e.target.checked })} />
        <span className="leading-snug">
          Gemini Transcribe 1 also votes in deep sync and “Add missing words” <span className="text-[var(--text-muted)]">(off by default; uses the app’s Gemini quota)</span>
        </span>
      </label>
      <label className="inline-flex items-start gap-1.5 cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={prefs.geminiFallback} disabled={disabled} onChange={(e) => set({ geminiFallback: e.target.checked })} data-testid="gemini-fallback" />
        <span className="leading-snug">
          Let Gemini transcribe <span className="text-[var(--text-muted)]">(on by default: Gemini’s free models listen next to Whisper and vote on every word; off: Gemini never transcribes or times your lyrics)</span>
        </span>
      </label>
      <FreeModelsList prefs={prefs.freeSources} disabled={disabled} onChange={(freeSources) => set({ freeSources })} />
      <p className="text-[var(--text-muted)] leading-snug">
        Order: 1) find the song + its real lyrics, 2) prepare the lines, 3) word timing and sync.
      </p>
    </div>
  );
};
