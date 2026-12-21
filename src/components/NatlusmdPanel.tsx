/**
 * natlusmd v1 settings (Style tab). Every knob lives in `style.natlusmd` (one Firestore field);
 * font, case and the watermark text use the shared top-level keys. Laid out for a 360 px phone:
 * two controls per row at most, no fixed widths.
 */
import React from 'react';
import { Dices, RotateCcw, Upload } from 'lucide-react';
import type { LyricFontFamily, LyricStyleConfig, TextCaseMode } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { FONT_OPTIONS } from '../data/presets';
import {
  NATLUSMD_DEFAULTS,
  NAT_PALETTES,
  natColors,
  natlusmdSettings,
  type NatEntry,
  type NatPaletteId,
  type NatlusmdSettings,
} from '../utils/natlusmdStyle';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts: UserFont[];
  onUploadFont: (file: File) => void;
}

const box = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
const h3 = 'text-xs font-medium text-[var(--text-secondary)]';
const hint = 'text-[10.5px] leading-snug text-[var(--text-muted)]';
const select = 'w-full min-w-0 h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]';
const smallBtn =
  'h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1';

function Slider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; digits?: number }) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-muted)] truncate">{p.label}</span>
        <span className="font-mono-time text-[var(--text-secondary)] shrink-0">
          {p.digits ? p.value.toFixed(p.digits) : Math.round(p.value)}
          {p.unit ?? ''}
        </span>
      </div>
      <input type="range" aria-label={p.label} min={p.min} max={p.max} step={p.step ?? 1} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} className="w-full studio-slider" />
    </div>
  );
}

function Toggle(p: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)] cursor-pointer">
      <span>{p.label}</span>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} className="accent-[var(--accent)] w-4 h-4 rounded" />
    </label>
  );
}

function Color(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] min-w-0">
      <span className="truncate">{p.label}</span>
      <input type="color" value={p.value} onChange={(e) => p.onChange(e.target.value.toUpperCase())} className="w-8 h-7 shrink-0 rounded border border-[var(--border-subtle)] bg-transparent" aria-label={p.label} />
    </label>
  );
}

function Seg<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="grid gap-1 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]" style={{ gridTemplateColumns: `repeat(${p.options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={p.label}>
      {p.options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={p.value === v}
          onClick={() => p.onChange(v)}
          className={`h-7 px-1 rounded text-[10.5px] truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export const NatlusmdPanel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = natlusmdSettings(style);
  const set = (patch: Partial<NatlusmdSettings>) => onUpdateStyle({ natlusmd: { ...s, ...patch } });
  const cols = natColors(s);
  const fontValue = style.customFontFamily ? `custom:${style.customFontFamily}` : style.fontFamily;
  const reroll = () => {
    let next = s.seed;
    while (next === s.seed) next = 1 + Math.floor(Math.random() * 999998);
    set({ seed: next });
  };

  return (
    <div data-testid="natlusmd-section">
      {/* Layout seed */}
      <div className={box}>
        <h3 className={h3}>Random layout</h3>
        <p className={hint}>Word sizes, places and slide directions come from this number, so the preview and the export always match. Re-roll for a new arrangement.</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={`${smallBtn} h-9`} onClick={reroll} data-testid="natlusmd-reroll">
            <Dices className="w-3.5 h-3.5" /> Re-roll
          </button>
          <label className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--text-muted)]">
            <span className="shrink-0">Seed</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={999999}
              value={s.seed}
              aria-label="Layout seed"
              onChange={(e) => set({ seed: Math.max(0, Math.min(999999, Math.round(Number(e.target.value) || 0))) })}
              className="w-full min-w-0 h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            />
          </label>
        </div>
      </div>

      {/* Colours */}
      <div className={box}>
        <h3 className={h3}>Colours</h3>
        <p className={hint}>Two colours: every line (and every "..." beat) flips the background between them, text in the other one.</p>
        <select className={select} aria-label="Colour pair" value={s.palette} onChange={(e) => set({ palette: e.target.value as NatPaletteId })}>
          {(Object.keys(NAT_PALETTES) as Array<Exclude<NatPaletteId, 'custom'>>).map((id) => (
            <option key={id} value={id}>
              {NAT_PALETTES[id].label}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
        <div className="flex gap-1.5 min-w-0" aria-hidden="true">
          <div className="flex-1 h-7 rounded flex items-center justify-center text-[11px]" style={{ background: cols.dark, color: cols.light }}>
            dark
          </div>
          <div className="flex-1 h-7 rounded flex items-center justify-center text-[11px]" style={{ background: cols.light, color: cols.dark }}>
            light
          </div>
        </div>
        {s.palette === 'custom' && (
          <div className="grid grid-cols-2 gap-2.5">
            <Color label="Dark" value={s.darkColor} onChange={(v) => set({ darkColor: v })} />
            <Color label="Light" value={s.lightColor} onChange={(v) => set({ lightColor: v })} />
          </div>
        )}
        <Toggle label="Start on the dark colour" checked={s.startDark} onChange={(v) => set({ startDark: v })} />
        <Slider label="Frame flicker" value={s.flicker} min={0} max={200} unit="%" onChange={(v) => set({ flicker: v })} />
      </div>

      {/* Text */}
      <div className={box}>
        <h3 className={h3}>Lyrics text</h3>
        <div className="flex gap-1.5 min-w-0">
          <select
            aria-label="Font"
            value={fontValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('custom:')) onUpdateStyle({ customFontFamily: v.slice(7) });
              else onUpdateStyle({ fontFamily: v as LyricFontFamily, customFontFamily: '' });
            }}
            className={`${select} flex-1`}
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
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
          </select>
          <label className={`${smallBtn} h-9 shrink-0 cursor-pointer`}>
            <Upload className="w-3 h-3" /> Font
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              aria-label="Upload a font file"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onUploadFont(f);
              }}
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] text-[var(--text-muted)] block">Case</span>
            <select className={select} aria-label="Text case" value={style.textCase} onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })}>
              <option value="none">As written</option>
              <option value="lower">lower</option>
              <option value="upper">UPPER</option>
              <option value="title">Title</option>
            </select>
          </div>
          <Slider label="Max words" value={s.maxWords} min={2} max={14} onChange={(v) => set({ maxWords: v })} />
          <Slider label="Text size" value={s.textSize} min={40} max={220} unit="%" onChange={(v) => set({ textSize: v })} />
          <Slider label="Size variety" value={s.sizeVariety} min={0} max={200} unit="%" onChange={(v) => set({ sizeVariety: v })} />
          <Slider label="Spacing" value={s.spacing} min={0} max={300} unit="%" onChange={(v) => set({ spacing: v })} />
          <Slider label="Italic lines" value={s.italicChance} min={0} max={50} unit="%" onChange={(v) => set({ italicChance: v })} />
        </div>
      </div>

      {/* Motion */}
      <div className={box}>
        <h3 className={h3}>Word entry</h3>
        <Seg<NatEntry> label="Word entry" value={s.entry} options={[['slide', 'Fade + slide'], ['fade', 'Fade'], ['flicker', 'Flicker']]} onChange={(v) => set({ entry: v })} />
        <p className={hint}>Fade + slide is the reference look; Flicker is the glitchy cut-in of the navy & cream clip.</p>
        <div className="grid grid-cols-2 gap-2.5">
          {s.entry !== 'flicker' && <Slider label="Fade in" value={s.fadeInMs} min={0} max={1500} step={10} unit="ms" onChange={(v) => set({ fadeInMs: v })} />}
          {s.entry === 'slide' && <Slider label="Slide distance" value={s.slideDist} min={0} max={300} unit="%" onChange={(v) => set({ slideDist: v })} />}
          {s.entry === 'slide' && <Slider label="Slide time" value={s.slideTime} min={25} max={300} unit="%" onChange={(v) => set({ slideTime: v })} />}
          <Slider label="Fade out" value={s.fadeOutMs} min={0} max={1500} step={10} unit="ms" onChange={(v) => set({ fadeOutMs: v })} />
        </div>
      </div>

      {/* Echo */}
      <div className={box}>
        <Toggle label="Blurred echoes" checked={s.echoOn} onChange={(v) => set({ echoOn: v })} />
        {s.echoOn && (
          <div className="grid grid-cols-2 gap-2.5">
            <Slider label="Blur" value={s.echoBlur} min={0} max={40} step={0.5} digits={1} onChange={(v) => set({ echoBlur: v })} />
            <Slider label="Strength" value={s.echoOpacity} min={0} max={100} unit="%" onChange={(v) => set({ echoOpacity: v })} />
          </div>
        )}
      </div>

      {/* Gaps */}
      <div className={box}>
        <Toggle label={'"..." in instrumental gaps'} checked={s.dotsOn} onChange={(v) => set({ dotsOn: v })} />
        <div className="grid grid-cols-2 gap-2.5">
          {s.dotsOn && <Slider label="Shortest gap" value={s.dotsGapSec} min={0.5} max={10} step={0.1} digits={1} unit="s" onChange={(v) => set({ dotsGapSec: v })} />}
          <Slider label="Gap flip (beats)" value={s.gapFlipBeats} min={0} max={16} onChange={(v) => set({ gapFlipBeats: v })} />
          {s.gapFlipBeats > 0 && <Slider label={s.gapFlipBpm > 0 ? 'BPM' : 'BPM (song)'} value={s.gapFlipBpm} min={0} max={240} onChange={(v) => set({ gapFlipBpm: v })} />}
        </div>
        <p className={hint}>Gap flip 0 = the background holds during gaps.</p>
      </div>

      {/* Watermark */}
      <div className={box}>
        <h3 className={h3}>Watermark in the word cloud</h3>
        <p className={hint}>Type your handle in Watermark below; it joins every Nth line as a small word. Blank = nothing shows.</p>
        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Every N lines" value={s.wmEvery} min={1} max={6} onChange={(v) => set({ wmEvery: v })} />
          <Slider label="Size" value={s.wmSize} min={40} max={300} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
        <button type="button" className={`${smallBtn} w-full`} onClick={() => onUpdateStyle({ natlusmd: { ...NATLUSMD_DEFAULTS } })}>
          <RotateCcw className="w-3 h-3" /> Reset natlusmd settings
        </button>
      </div>
    </div>
  );
};
