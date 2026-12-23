import React, { useEffect, useState } from 'react';
import {
  getSyllableTimingSettings,
  onSyllableTimingChange,
  setSyllableTimingSettings,
  SYLLABLE_OFFSET_MAX_MS,
  type SyllableTimingMode,
} from '../utils/syllableTiming';

/**
 * Syllable timing (global, every style's syllable steps: word finisher "By syllable", ourplaylist,
 * thunderclouds, natlusmd, kenn fills ...): Even / By syllable length / Follow vocals (default) and an
 * offset of +-150 ms. A device setting, so the preview and the export on this phone always agree.
 */
export function SyllableTimingControls(): React.ReactElement {
  const [s, setS] = useState(getSyllableTimingSettings);
  useEffect(() => onSyllableTimingChange(() => setS(getSyllableTimingSettings())), []);
  const set = (patch: Parameters<typeof setSyllableTimingSettings>[0]) => setS(setSyllableTimingSettings(patch));
  const modes: Array<{ id: SyllableTimingMode; label: string }> = [
    { id: 'even', label: 'Even' },
    { id: 'length', label: 'By syllable length' },
    { id: 'vocals', label: 'Follow vocals' },
  ];
  return (
    <div className="space-y-1 pt-2" data-testid="syllable-timing">
      <span className="text-[11px] text-[var(--text-muted)] block">Syllable timing</span>
      <div className="grid grid-cols-3 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Syllable timing">
        {modes.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={s.mode === o.id}
            onClick={() => set({ mode: o.id })}
            className={`min-h-9 px-1 text-[11px] leading-tight font-medium rounded-[7px] transition-[background-color,color,border-color] duration-200 ${s.mode === o.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <label className="block pt-1">
        <span className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <span>Syllable offset</span>
          <span className="font-mono-time text-[var(--accent)]">
            {s.offsetMs > 0 ? '+' : ''}
            {s.offsetMs}ms
          </span>
        </span>
        <input
          type="range"
          aria-label="Syllable offset"
          min={-SYLLABLE_OFFSET_MAX_MS}
          max={SYLLABLE_OFFSET_MAX_MS}
          step={10}
          value={s.offsetMs}
          onChange={(e) => set({ offsetMs: Number(e.target.value) })}
          className="w-full accent-[var(--accent)]"
        />
      </label>
      <p className="text-[11px] leading-snug text-[var(--text-muted)]">
        {s.mode === 'vocals'
          ? 'Syllable steps snap to the sung syllables when the song\'s vocals line up clearly with the words (worked out once per song, in the background); otherwise they are timed by syllable length.'
          : s.mode === 'length'
            ? 'Longer syllables get more time (held last syllables longest).'
            : 'Every syllable gets the same share of the word.'}{' '}
        Steps always stay inside the word's own time. Applies to every style.
      </p>
    </div>
  );
}
