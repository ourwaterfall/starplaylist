/**
 * Text shadow controls, shared by every style that stores a TextShadowSettings block (see
 * utils/textShadow.ts). Easy: six one-tap looks. Full settings: colour, opacity, softness, angle,
 * distance, spread, drop / long. Separate switches for the lyrics and the watermark. Fits 360 px.
 */
import React from 'react';
import {
  TEXT_SHADOW_PRESET_LIST,
  applyTextShadowPreset,
  editTextShadow,
  type TextShadowKind,
  type TextShadowSettings,
} from '../utils/textShadow';
import { PAdvanced, PColor, PSeg, PSlider, PToggle, panelHint } from './styleControls';

export function TextShadowControls(p: { value: TextShadowSettings; onChange: (v: TextShadowSettings) => void; testId?: string }) {
  const s = p.value;
  const edit = (patch: Parameters<typeof editTextShadow>[1]) => p.onChange(editTextShadow(s, patch));
  return (
    <div className="space-y-3 min-w-0" data-testid={p.testId ?? 'text-shadow'}>
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Text shadow look">
        {TEXT_SHADOW_PRESET_LIST.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={s.preset === id}
            data-testid={`shadow-${id}`}
            onClick={() => p.onChange(applyTextShadowPreset(s, id))}
            className={`h-8 px-1 rounded-md text-[11px] truncate border ${
              s.preset === id ? 'bg-[var(--accent)] text-black font-semibold border-transparent' : 'bg-[var(--bg-input)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <PToggle label="On lyrics" checked={s.lyrics} onChange={(v) => p.onChange({ ...s, lyrics: v })} />
        <PToggle label="On watermark" checked={s.watermark} onChange={(v) => p.onChange({ ...s, watermark: v })} />
      </div>
      <PAdvanced label="Full shadow settings">
        <PSeg<TextShadowKind> label="Shadow type" value={s.kind} options={[['drop', 'Drop'], ['long', 'Long']]} onChange={(v) => edit({ kind: v })} />
        <PColor label="Shadow colour" value={s.color} onChange={(v) => edit({ color: v })} />
        <div className="grid grid-cols-2 gap-2.5">
          <PSlider label="Opacity" value={s.opacity} min={0} max={100} unit="%" onChange={(v) => edit({ opacity: v })} />
          <PSlider label="Softness" value={s.blur} min={0} max={40} step={0.5} digits={1} onChange={(v) => edit({ blur: v })} />
          <PSlider label="Angle" value={s.angle} min={0} max={360} step={5} unit="°" onChange={(v) => edit({ angle: v })} />
          <PSlider label={s.kind === 'long' ? 'Length' : 'Distance'} value={s.distance} min={0} max={60} step={0.5} digits={1} onChange={(v) => edit({ distance: v })} />
          <PSlider label="Spread" value={s.spread} min={0} max={12} step={0.5} digits={1} onChange={(v) => edit({ spread: v })} />
        </div>
        <p className={panelHint}>
          Sizes are pixels at 720p. Angle 90° = straight down. The shadow sits under the letters, so text that inverts the picture keeps inverting it. Watermark off = its usual look.
        </p>
      </PAdvanced>
    </div>
  );
}
