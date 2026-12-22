/**
 * Controls shared by the ourplaylist v1 and v2 panels: the big-word font picker (12 bundled faces +
 * uploaded fonts), the Coolvetica Rg line-font note and the corner decorations.
 */
import React from 'react';
import { Upload } from 'lucide-react';
import type { UserFont } from '../utils/fontStore';
import { OP_BIG_FONTS, OP_BIG_FONT_USER, OP_DECO_SHAPES, type OpDecoMode, type OpDecoPair, type OpDecoSettings, type OpDecoShape, type OpDecoSwitchOn, type OpColorMode } from '../utils/ourplaylistShared';
import { PColor, PSeg, PSlider, PToggle, panelBtn, panelHint } from './styleControls';

const selectCls =
  'flex-1 min-w-0 h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';

function UploadFontButton(p: { onUploadFont?: (file: File) => void; ariaLabel: string }) {
  if (!p.onUploadFont) return null;
  return (
    <label className={`${panelBtn} h-9 shrink-0 cursor-pointer`}>
      <Upload className="w-3 h-3" /> Upload
      <input
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
        aria-label={p.ariaLabel}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) p.onUploadFont?.(f);
        }}
      />
    </label>
  );
}

/** Big-word font: the 12 bundled faces, `extra` style-specific options first, then uploaded fonts. */
export function BigFontPicker(p: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
  extra?: Array<[string, string]>;
  label?: string;
}) {
  const fonts = p.userFonts ?? [];
  const userVal = p.value.startsWith(OP_BIG_FONT_USER) ? p.value : '';
  return (
    <div className="space-y-1 min-w-0">
      <label htmlFor={p.id} className="text-[11px] font-medium text-[var(--text-secondary)]">
        {p.label ?? 'Big word font'}
      </label>
      <div className="flex gap-1.5">
        <select id={p.id} aria-label={p.label ?? 'Big word font'} value={p.value} onChange={(e) => p.onChange(e.target.value)} className={selectCls}>
          {(p.extra ?? []).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
          {OP_BIG_FONTS.map((f) => (
            <option key={f.id} value={f.id} style={{ fontFamily: `"${f.family}"` }}>
              {f.label}
            </option>
          ))}
          {fonts.length > 0 && (
            <optgroup label="Your fonts">
              {fonts.map((f) => (
                <option key={f.id} value={OP_BIG_FONT_USER + f.family}>
                  {f.label} (uploaded)
                </option>
              ))}
            </optgroup>
          )}
          {userVal && !fonts.some((f) => OP_BIG_FONT_USER + f.family === userVal) && <option value={userVal}>Uploaded font (not on this device)</option>}
        </select>
        <UploadFontButton onUploadFont={p.onUploadFont} ariaLabel="Upload a big word font" />
      </div>
    </div>
  );
}

/** Line font: Coolvetica Rg (Onest until installed / uploaded) or the style's other face. */
export function LineFontPicker<T extends string>(p: { value: T; coolvetica: T; other: T; otherLabel: string; onChange: (v: T) => void; onUploadFont?: (file: File) => void }) {
  return (
    <div className="space-y-1.5">
      <span className="text-[11px] text-[var(--text-muted)]">Line font</span>
      <div className="flex gap-1.5 items-center">
        <div className="flex-1 min-w-0">
          <PSeg<T>
            label="Line font"
            value={p.value}
            options={[
              [p.coolvetica, 'Coolvetica Rg'],
              [p.other, p.otherLabel],
            ]}
            onChange={p.onChange}
          />
        </div>
        {p.value === p.coolvetica && <UploadFontButton onUploadFont={p.onUploadFont} ariaLabel="Upload Coolvetica Rg" />}
      </div>
      {p.value === p.coolvetica && (
        <p className={panelHint}>
          Coolvetica Rg (Typodermic) draws when this device has it or you upload your copy; until then the free look-alike Onest draws. Its licence does not allow bundling it in a web app.
        </p>
      )}
    </div>
  );
}

/** Corner decorations: on/off, shape, stay or swap corners, size, spin, colour. */
export function DecoControls(p: { s: OpDecoSettings; set: (patch: Partial<OpDecoSettings>) => void; inkLabel: string }) {
  const { s, set } = p;
  return (
    <PToggle label="Decorations in the corners" checked={s.decoOn} onChange={(v) => set({ decoOn: v })}>
      <div className="space-y-1">
        <label htmlFor="op-deco-shape" className="text-[11px] text-[var(--text-muted)]">
          Shape
        </label>
        <select id="op-deco-shape" aria-label="Decoration shape" value={s.decoShape} onChange={(e) => set({ decoShape: e.target.value as OpDecoShape })} className={`${selectCls} w-full`}>
          {OP_DECO_SHAPES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <span className="text-[11px] text-[var(--text-muted)]">Corners</span>
      <PSeg<OpDecoPair>
        label="Decoration corners"
        value={s.decoPair}
        options={[
          ['tlbr', '↖ + ↘'],
          ['trbl', '↗ + ↙'],
          ['all', 'All four'],
        ]}
        onChange={(v) => set({ decoPair: v })}
      />
      {s.decoPair !== 'all' && (
        <>
          <PSeg<OpDecoMode>
            label="Decoration motion"
            value={s.decoMode}
            options={[
              ['stay', 'Stay there'],
              ['switch', 'Swap corners'],
            ]}
            onChange={(v) => set({ decoMode: v })}
          />
          {s.decoMode === 'switch' && (
            <PSeg<OpDecoSwitchOn>
              label="Swap corners on"
              value={s.decoSwitchOn}
              options={[
                ['line', 'Every line'],
                ['word', 'Every word'],
              ]}
              onChange={(v) => set({ decoSwitchOn: v })}
            />
          )}
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Size" value={s.decoSize} min={30} max={300} unit="%" onChange={(v) => set({ decoSize: v })} />
        <PSlider label="From the edge" value={s.decoInset} min={3} max={30} unit="%" onChange={(v) => set({ decoInset: v })} />
        <PSlider label="Spin" value={s.decoSpin} min={-360} max={360} unit="°/s" onChange={(v) => set({ decoSpin: v })} />
      </div>
      <PSeg<OpColorMode>
        label="Decoration colour"
        value={s.decoColorMode}
        options={[
          ['ink', p.inkLabel],
          ['custom', 'Own colour'],
        ]}
        onChange={(v) => set({ decoColorMode: v })}
      />
      {s.decoColorMode === 'custom' && <PColor label="Decoration colour" value={s.decoColor} onChange={(v) => set({ decoColor: v })} />}
      <p className={panelHint}>Swap corners: the shapes jump to the opposite two corners on every new line (or word). Stay there: they keep their corners.</p>
    </PToggle>
  );
}

/** A row of quick colour swatches. */
export function SwatchRow(p: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={p.label}>
      {p.colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={p.value.toUpperCase() === c.toUpperCase()}
          aria-label={c}
          title={c}
          onClick={() => p.onPick(c)}
          className={`w-7 h-7 rounded-full border ${p.value.toUpperCase() === c.toUpperCase() ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]' : 'border-[var(--border-subtle)]'}`}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}
