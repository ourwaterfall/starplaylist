/**
 * "Effects" card at the top of every style's settings: one on / off switch per effect the style has
 * (each drives settings the style already has, see styleEffects.ts) and "Reset all effects", which
 * puts the style's whole look back to its reference defaults while keeping the user's own text,
 * photos, CD image, clips and uploaded font.
 */
import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { effectIsOn, effectPatch, effectsFor, resetStyleLookPatch, type StyleEffect } from '../utils/styleEffects';
import { settingPatch, settingValue, sliderBounds, visibleEffectSettings } from '../utils/effectSettings';
import { PColor, PSlider, SwitchRow, ToggleSection } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

/** A large, thumb-friendly on / off switch row (kept for callers; the shared one is SwitchRow). */
export function EffectSwitch(p: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <SwitchRow label={p.label} hint={p.hint} checked={p.checked} onChange={p.onChange} />;
}

function SegGrid(p: { label: string; value: unknown; options: Array<[string | number, string]>; onChange: (v: string | number) => void }) {
  const cols = Math.min(p.options.length, 4);
  return (
    <div className="space-y-1 min-w-0">
      <span className="block text-[11px] text-[var(--text-muted)]">{p.label}</span>
      <div
        className="grid gap-1 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        role="radiogroup"
        aria-label={p.label}
      >
        {p.options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={p.value === v}
            onClick={() => p.onChange(v)}
            className={`min-h-8 px-1 rounded text-[10.5px] truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Every setting of one effect, shown under its switch while it is on. */
export function EffectSettingsBody(p: { style: LyricStyleConfig; effect: StyleEffect; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const { style, effect, onUpdateStyle } = p;
  const items = visibleEffectSettings(style, effect);
  if (items.length === 0) return null;
  const set = (path: string, v: unknown) => onUpdateStyle(settingPatch(style, path, v));
  const sliders = items.filter((i) => i.kind === 'slider');
  const rest = items.filter((i) => i.kind !== 'slider');
  return (
    <div className="space-y-3" data-testid={`effect-settings-${effect.id}`}>
      {sliders.length > 0 && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
          {sliders.map((it) => {
            if (it.kind !== 'slider') return null;
            const b = sliderBounds(effect, it);
            const raw = Number(settingValue(style, it));
            const v = Number.isFinite(raw) ? Math.min(b.max, Math.max(b.min, raw)) : b.min;
            return <PSlider key={it.path} label={it.label} value={v} min={b.min} max={b.max} step={it.step} unit={it.unit} digits={it.digits} onChange={(n) => set(it.path, n)} />;
          })}
        </div>
      )}
      {rest.map((it) => {
        const v = settingValue(style, it);
        if (it.kind === 'seg') return <SegGrid key={it.path} label={it.label} value={v} options={it.options} onChange={(n) => set(it.path, n)} />;
        if (it.kind === 'color') return <PColor key={it.path} label={it.label} value={typeof v === 'string' && v ? v : '#FFFFFF'} onChange={(c) => set(it.path, c)} />;
        if (it.kind === 'toggle') return <SwitchRow key={it.path} small label={it.label} checked={Boolean(v)} onChange={(n) => set(it.path, n)} />;
        return null;
      })}
    </div>
  );
}

export const StyleEffectsCard: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(true);
  const effects = effectsFor(style.animationStyle);
  if (effects.length === 0) return null;
  const onCount = effects.filter((e) => effectIsOn(style, e)).length;
  return (
    <div className="space-y-2 pt-4 border-t border-[var(--border-subtle)]" data-testid="style-effects">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-9 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">Effects</h3>
        <span className="text-[10.5px] text-[var(--text-muted)]">
          {onCount} of {effects.length} on · {open ? 'Hide' : 'Show'}
        </span>
      </button>
      {open && (
        <>
          <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">Switch an effect on to see all of its settings right under it. Turning one back on brings back its last setting.</p>
          <div className="divide-y divide-[var(--border-subtle)]">
            {effects.map((e) => (
              <ToggleSection key={e.id} testId={`effect-${e.id}`} label={e.label} hint={e.hint} checked={effectIsOn(style, e)} onChange={(v) => onUpdateStyle(effectPatch(style, e, v))}>
                {visibleEffectSettings(style, e).length > 0 ? <EffectSettingsBody style={style} effect={e} onUpdateStyle={onUpdateStyle} /> : null}
              </ToggleSection>
            ))}
          </div>
          {confirm ? (
            <div className="space-y-1.5">
              <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                Every effect, colour, size and motion setting of this style goes back to the reference look. Your lyrics, typed watermark and text, photos, CD image, videos and
                uploaded font stay.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirm(false);
                    onUpdateStyle(resetStyleLookPatch(style));
                  }}
                  className="flex-1 h-10 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-xs font-medium text-[var(--danger)]"
                >
                  Reset all effects
                </button>
                <button
                  type="button"
                  onClick={() => setConfirm(false)}
                  className="h-10 px-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="w-full h-10 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset all effects
            </button>
          )}
        </>
      )}
    </div>
  );
};
