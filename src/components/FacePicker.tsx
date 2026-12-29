/**
 * A face picker for style panels: the style's bundled faces, the user's uploaded fonts and an Upload
 * button (sir.erok v1, rain lyrics v1). Values are a face id or 'custom:<family>'.
 */
import React from 'react';
import { Upload } from 'lucide-react';
import type { UserFont } from '../utils/fontStore';
import { panelBtn, panelHint } from './styleControls';
import { FontTileGrid, tileStack } from './FontTiles';

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

export const FacePicker: React.FC<{
  id: string;
  label: string;
  value: string;
  /** `family` (a CSS stack) + `weight` let `tiles` draw each name in its own face. */
  options: ReadonlyArray<{ id: string; label: string; family?: string; weight?: number; note?: string }>;
  userFonts: UserFont[];
  onChange: (v: string) => void;
  onUploadFont?: (file: File) => void;
  hint?: string;
  /** Show the faces as tiles, each name in its own face (big-word font lists, 2026-12-29). */
  tiles?: boolean;
}> = ({ id, label, value, options, userFonts, onChange, onUploadFont, hint, tiles }) =>
  tiles ? (
  <div className="space-y-1 min-w-0 col-span-full">
    <div className="flex items-center justify-between gap-2">
      <span id={`${id}-label`} className="text-[11px] text-[var(--text-muted)]">
        {label}
      </span>
      {onUploadFont && (
        <label className={`${panelBtn} shrink-0 cursor-pointer`}>
          <Upload className="w-3 h-3" /> Upload
          <input
            type="file"
            accept={FONT_ACCEPT}
            aria-label={`Upload a font: ${label}`}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onUploadFont(f);
            }}
          />
        </label>
      )}
    </div>
    <FontTileGrid
      id={id}
      labelledBy={`${id}-label`}
      value={value}
      onChange={onChange}
      options={[
        ...options.map((o) => ({ value: o.id, label: o.label, stack: o.family, weight: o.weight, note: o.note })),
        ...userFonts.map((f) => ({ value: `custom:${f.family}`, label: `${f.label} (uploaded)`, stack: tileStack(f.family) })),
        ...(value.startsWith('custom:') && !userFonts.some((f) => `custom:${f.family}` === value) ? [{ value, label: 'Uploaded font (not on this device)' }] : []),
      ]}
    />
    {hint && <p className={panelHint}>{hint}</p>}
  </div>
  ) : (
  <div className="space-y-1 min-w-0">
    <label htmlFor={id} className="text-[11px] text-[var(--text-muted)]">
      {label}
    </label>
    <div className="flex gap-1.5">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${selectCls} flex-1 min-w-0`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
        {userFonts.length > 0 && (
          <optgroup label="Your fonts">
            {userFonts.map((f) => (
              <option key={f.id} value={`custom:${f.family}`}>
                {f.label} (uploaded)
              </option>
            ))}
          </optgroup>
        )}
        {value.startsWith('custom:') && !userFonts.some((f) => `custom:${f.family}` === value) && <option value={value}>Uploaded font (not on this device)</option>}
      </select>
      {onUploadFont && (
        <label className={`${panelBtn} shrink-0 cursor-pointer`}>
          <Upload className="w-3 h-3" /> Upload
          <input
            type="file"
            accept={FONT_ACCEPT}
            aria-label={`Upload a font: ${label}`}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onUploadFont(f);
            }}
          />
        </label>
      )}
    </div>
    {hint && <p className={panelHint}>{hint}</p>}
  </div>
);

export default FacePicker;
