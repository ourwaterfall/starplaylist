/**
 * Controls shared by the ourplaylist v1 and v2 panels: the big-word font picker (12 bundled faces +
 * uploaded fonts), the Coolvetica Rg line-font note and the corner decorations.
 */
import React, { useEffect, useRef } from 'react';
import { Pause, Upload } from 'lucide-react';
import type { UserFont } from '../utils/fontStore';
import { OP_BIG_FONTS, OP_BIG_FONT_USER, OP_DECO_OFFSET_MAX, OP_DECO_PEEK_INSET_MAX, OP_SYMBOL_MAX_SIZE, type OpDecoMode, type OpDecoPair, type OpDecoPlacement, type OpDecoSettings, type OpDecoSwitchOn, type OpColorMode } from '../utils/ourplaylistShared';
import { OP_SYMBOLS, drawOpSymbol, opSymbolInfo, type OpSymbolPaintMode } from '../utils/opSymbols';
import { LYRIC_LIB_FONTS, libFontById } from '../utils/lyricFontLibrary';
import { SHARED_FONTS, sharedFont } from '../utils/fontCatalogue';
import type { Op2LineFont } from '../utils/ourplaylist2Style';
import { PColor, PSeg, PSlider, PToggle, panelBtn, panelHint, usePick } from './styleControls';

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

/**
 * Big-word font: 2026-12-31 the one shared list (fontCatalogue.ts, Primo v2's 19 faces) first, then
 * `extra` style-specific options, the style's own bundled big-word faces that are not in the shared
 * list (Anton, League Gothic, ...), and uploaded fonts. An old saved id ('bebas', 'oswald', a library
 * id) shows as its shared face.
 */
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
  const value = sharedFont(p.value)?.id ?? p.value;
  const styleFaces = OP_BIG_FONTS.filter((f) => !sharedFont(f.id));
  const pick = usePick(p.label ?? 'Big word font');
  if (pick.hidden) return null;
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <label htmlFor={p.id} className="text-[11px] font-medium text-[var(--text-secondary)]">
        {p.label ?? 'Big word font'}
      </label>
      <div className="flex gap-1.5">
        <select id={p.id} aria-label={p.label ?? 'Big word font'} value={value} onChange={(e) => p.onChange(e.target.value)} className={selectCls}>
          {(p.extra ?? []).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
          {SHARED_FONTS.map((f) => (
            <option key={f.id} value={f.id} style={{ fontFamily: f.stack }}>
              {f.label}
            </option>
          ))}
          {styleFaces.length > 0 && (
            <optgroup label="Style faces">
              {styleFaces.map((f) => (
                <option key={f.id} value={f.id} style={{ fontFamily: `"${f.family}"` }}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          )}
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

/** Library faces that are free for personal use only (their hint shows in the picker). */
const LIB_PERSONAL = new Set(LYRIC_LIB_FONTS.filter((f) => f.licence === 'Free for personal use').map((f) => f.id));

/**
 * ourplaylist v2 "Normal words font": Coolvetica Rg (Onest until installed / uploaded), the style's
 * condensed reference, or any face of the one shared list (fontCatalogue.ts, 2026-12-31).
 */
export function NormalWordsFontPicker(p: { value: string; onChange: (v: Op2LineFont) => void; onUploadFont?: (file: File) => void }) {
  const pick = usePick('Normal words font');
  if (pick.hidden) return null;
  return (
    <div className="space-y-1 min-w-0" {...pick.attrs}>
      <label htmlFor="op2-normal-font" className="text-[11px] font-medium text-[var(--text-secondary)]">
        Normal words font
      </label>
      <div className="flex gap-1.5 items-center">
        <select id="op2-normal-font" aria-label="Normal words font" value={sharedFont(p.value)?.id ?? p.value} onChange={(e) => p.onChange(e.target.value as Op2LineFont)} className={selectCls}>
          <option value="coolvetica">Coolvetica Rg</option>
          <option value="condensed">Condensed (reference)</option>
          {SHARED_FONTS.filter((f) => f.id !== 'coolvetica').map((f) => (
            <option key={f.id} value={f.id} style={{ fontFamily: f.stack }}>
              {f.label}
              {LIB_PERSONAL.has(f.id) ? ' (personal use)' : ''}
            </option>
          ))}
        </select>
        {p.value === 'coolvetica' && <UploadFontButton onUploadFont={p.onUploadFont} ariaLabel="Upload Coolvetica Rg" />}
      </div>
      {p.value === 'coolvetica' && (
        <p className={panelHint}>
          Coolvetica Rg (Typodermic) draws when this device has it or you upload your copy; until then the free look-alike Onest draws. Its licence does not allow bundling it in a web app.
        </p>
      )}
      {libFontById(p.value)?.licence === 'Free for personal use' && <p className={panelHint}>This font is free for personal use only: buy the foundry's licence before using it in commercial videos.</p>}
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

/** One symbol drawn small on a canvas (picker tiles). */
function SymbolTile(p: { id: string; points?: number; weight?: number; mode?: OpSymbolPaintMode }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = ref.current;
    const c = cv?.getContext('2d');
    if (!cv || !c) return;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const px = 28;
    cv.width = px * dpr;
    cv.height = px * dpr;
    c.setTransform(dpr, 0, 0, dpr, px / 2 * dpr, px / 2 * dpr);
    c.clearRect(-px, -px, px * 2, px * 2);
    const ink = getComputedStyle(cv).color || '#ddd';
    drawOpSymbol(c, p.id, px * 0.4, { color: ink, points: p.points ?? 7, weight: p.weight, mode: p.mode });
  }, [p.id, p.points, p.weight, p.mode]);
  return <canvas ref={ref} aria-hidden="true" className="w-7 h-7 text-[var(--text-primary)]" />;
}

/** Grid of every symbol (30+), each drawn as it renders; the chosen one is highlighted. */
export function SymbolPicker(p: { label: string; value: string; onChange: (v: string) => void; points?: number; exclude?: string[]; weight?: number; mode?: OpSymbolPaintMode }) {
  const items = OP_SYMBOLS.filter((x) => !(p.exclude ?? []).includes(x.id));
  const cur = OP_SYMBOLS.find((x) => x.id === p.value);
  const pick = usePick(p.label);
  if (pick.hidden) return null;
  return (
    <div className="space-y-1" {...pick.attrs}>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-[var(--text-secondary)]">{p.label}</span>
        <span className="text-[var(--text-muted)] truncate">{cur?.label ?? p.value}</span>
      </div>
      <div role="radiogroup" aria-label={p.label} className="grid grid-cols-8 gap-1 max-h-[164px] overflow-y-auto studio-scroll p-0.5">
        {items.map((x) => (
          <button
            key={x.id}
            type="button"
            role="radio"
            aria-checked={p.value === x.id}
            aria-label={x.label}
            title={x.label}
            onClick={() => p.onChange(x.id)}
            className={`h-9 rounded-lg border flex items-center justify-center transition-colors ${
              p.value === x.id ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
            }`}
          >
            <SymbolTile id={x.id} points={p.points} weight={p.weight} mode={p.mode} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Filled / outline / both. */
export function SymbolPaintSeg(p: { label: string; value: OpSymbolPaintMode; onChange: (v: OpSymbolPaintMode) => void }) {
  return (
    <PSeg<OpSymbolPaintMode>
      label={p.label}
      value={p.value}
      options={[
        ['fill', 'Filled'],
        ['outline', 'Outline'],
        ['both', 'Both'],
      ]}
      onChange={p.onChange}
    />
  );
}

/** True when the symbol takes the Points setting. */
export function symbolHasPoints(id: string): boolean {
  return opSymbolInfo(id)?.points === true;
}

export const SYMBOL_THICKNESS_HINT = 'Thickness: 0 % = hairline. It sets the pen of outlines and line symbols, and how slim the arms of filled stars, sparkles and bursts are.';

/** Spin slider position (-100..100) <-> speed (°/s): squared, so the slow speeds get most of the track. */
export const SPIN_MAX = 360;
export function spinToPos(v: number): number {
  const a = Math.min(1, Math.abs(v) / SPIN_MAX);
  return Math.round(Math.sign(v) * Math.sqrt(a) * 1000) / 10;
}
export function posToSpin(p: number): number {
  const a = Math.min(1, Math.abs(p) / 100);
  const v = Math.sign(p) * a * a * SPIN_MAX;
  return Math.abs(v) < 0.05 ? 0 : Math.round(v * 10) / 10;
}

/**
 * Spin speed: fine control near zero (half the track is 0-90°/s, the first tenth 0-3.6°/s), a
 * Stop button, and a direction hint. Negative = the other way.
 */
export function SpinSlider(p: { label: string; value: number; onChange: (v: number) => void; hint?: string }) {
  const v = p.value;
  const shown = Math.abs(v) < 10 ? v.toFixed(1) : String(Math.round(v));
  const pick = usePick(p.label);
  if (pick.hidden) return null;
  return (
    <div className="space-y-0.5 min-w-0" {...pick.attrs}>
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-secondary)] font-medium truncate">{p.label}</span>
        <span className="flex items-center gap-1 shrink-0">
          <span className="font-mono-time text-[11px] text-[var(--text-primary)] tabular-nums px-1.5 py-px rounded-md bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]">
            {v === 0 ? 'stopped' : `${shown}°/s`}
          </span>
          <button type="button" className={`${panelBtn} !h-6 !px-1.5`} aria-label={`${p.label}: stop`} title="Stop spinning" onClick={() => p.onChange(0)}>
            <Pause className="w-3 h-3" />
          </button>
        </span>
      </div>
      <input
        type="range"
        aria-label={p.label}
        min={-100}
        max={100}
        step={0.5}
        value={spinToPos(v)}
        onChange={(e) => p.onChange(posToSpin(Number(e.target.value)))}
        className="w-full studio-slider"
      />
      {p.hint && <p className={panelHint}>{p.hint}</p>}
    </div>
  );
}

/** Side / corner symbols: on/off, symbol, where, mirror pair, stay or swap, size (to 800 %), spin, colour. */
/**
 * The side / corner symbol settings under their on / off switch. `bare` (an effect row that has its
 * own switch, e.g. ourplaylist v2's effect picker): the settings alone, without the switch.
 */
export function DecoControls(p: { s: OpDecoSettings; set: (patch: Partial<OpDecoSettings>) => void; inkLabel: string; bare?: boolean }) {
  const { s, set } = p;
  const swappable = s.decoPair !== 'all' && s.decoPair !== 'sides';
  const body = (
    <>
      <SymbolPicker label="Side symbol" value={s.decoShape} points={s.decoPoints} weight={s.decoWeight / 100} mode={s.decoFill} onChange={(v) => set({ decoShape: v })} />
      <SymbolPaintSeg label="Side symbol paint" value={s.decoFill} onChange={(v) => set({ decoFill: v })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Thickness" value={s.decoWeight} min={0} max={100} unit="%" onChange={(v) => set({ decoWeight: v })} />
        <PSlider label="Opacity" value={s.decoOpacity} min={5} max={100} unit="%" onChange={(v) => set({ decoOpacity: v })} />
        {s.decoFill === 'both' && <PSlider label="Fill opacity" value={s.decoFillOpacity} min={0} max={100} unit="%" onChange={(v) => set({ decoFillOpacity: v })} />}
        {symbolHasPoints(s.decoShape) && <PSlider label="Points" value={s.decoPoints} min={3} max={12} onChange={(v) => set({ decoPoints: v })} />}
        <PSlider label="Glow" value={s.decoGlow} min={0} max={100} unit="%" onChange={(v) => set({ decoGlow: v })} />
        <PSlider label="Rotation" value={s.decoRotate} min={-180} max={180} unit="°" onChange={(v) => set({ decoRotate: v })} />
      </div>
      <p className={panelHint}>{SYMBOL_THICKNESS_HINT}</p>
      <span className="text-[11px] text-[var(--text-muted)]">Where</span>
      <PSeg<OpDecoPair>
        label="Symbol corners"
        value={s.decoPair}
        options={[
          ['tlbr', '↖ ↘'],
          ['trbl', '↗ ↙'],
          ['sides', '← →'],
          ['top', '↖ ↗'],
          ['bottom', '↙ ↘'],
          ['all', 'All 4'],
        ]}
        onChange={(v) => set({ decoPair: v })}
      />
      <PSeg<OpDecoPlacement>
        label="Symbol placement"
        value={s.decoPlacement}
        options={[
          ['peek', 'Peek'],
          ['bleed', 'Corner bleed'],
          ['inset', 'Inside'],
        ]}
        onChange={(v) => set({ decoPlacement: v })}
      />
      <PToggle label="Mirror: left turns right, right turns left" checked={s.decoMirror} onChange={(v) => set({ decoMirror: v })} />
      {swappable && (
        <>
          <PSeg<OpDecoMode>
            label="Symbol motion"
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
                ['word', 'Every step'],
              ]}
              onChange={(v) => set({ decoSwitchOn: v })}
            />
          )}
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Size" value={s.decoSize} min={30} max={OP_SYMBOL_MAX_SIZE} step={5} unit="%" onChange={(v) => set({ decoSize: v })} />
        {s.decoPlacement === 'inset' && <PSlider label="From the edge" value={s.decoInset} min={3} max={30} unit="%" onChange={(v) => set({ decoInset: v })} />}
        {s.decoPlacement === 'peek' && <PSlider label="Centre in from the corner" value={s.decoPeek} min={0} max={OP_DECO_PEEK_INSET_MAX} step={0.5} unit="%" onChange={(v) => set({ decoPeek: v })} />}
        <PSlider label="Nudge sideways" value={s.decoOffsetX} min={-OP_DECO_OFFSET_MAX} max={OP_DECO_OFFSET_MAX} step={0.5} unit="%" onChange={(v) => set({ decoOffsetX: v })} />
        <PSlider label="Nudge up / down" value={s.decoOffsetY} min={-OP_DECO_OFFSET_MAX} max={OP_DECO_OFFSET_MAX} step={0.5} unit="%" onChange={(v) => set({ decoOffsetY: v })} />
      </div>
      <p className={panelHint}>Nudge: + moves each symbol toward the middle of the frame, − toward its edge.</p>
      <SpinSlider
        label="Spin"
        value={s.decoSpin}
        onChange={(v) => set({ decoSpin: v })}
        hint={s.decoMirror ? 'Slide right: the left symbol turns right and the right one turns left (slide left for the other way). Big symbols stay inside the frame.' : 'The two diagonals spin opposite ways. Negative = the other way.'}
      />
      <PSeg<OpColorMode>
        label="Symbol colour"
        value={s.decoColorMode}
        options={[
          ['ink', p.inkLabel],
          ['custom', 'Own colour'],
        ]}
        onChange={(v) => set({ decoColorMode: v })}
      />
      {s.decoColorMode === 'custom' && <PColor label="Symbol colour" value={s.decoColor} onChange={(v) => set({ decoColor: v })} />}
      <p className={panelHint}>Swap corners: the symbols jump to the other corners on every new line, or on every lyric step (each word, each syllable like 'per-' and its word finisher 'perfect'). Stay there: they keep their place.</p>
    </>
  );
  if (p.bare) return body;
  return (
    <PToggle label="Side & corner symbols" checked={s.decoOn} onChange={(v) => set({ decoOn: v })}>
      {body}
    </PToggle>
  );
}

/** A row of quick colour swatches. */
export function SwatchRow(p: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  const pick = usePick(p.label);
  if (pick.hidden) return null;
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={p.label} {...pick.attrs}>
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
