/**
 * ourplaylist v2 settings (Style tab). Every knob lives in `style.ourplaylist2` (one Firestore field);
 * letter case of the normal lines uses the shared top-level key; the face is Coolvetica Rg by default
 * (v2), the bundled condensed grotesk as an option, or an uploaded font (the shared customFontFamily). "Reset this style" (above) restores the reference.
 */
import React from 'react';
import { Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import {
  OP2_BIG_SIZE_MAX,
  OP2_PALETTES,
  op2Colors,
  ourplaylist2Settings,
  type Op2BigFont,
  type Op2BigRule,
  type Op2Font,
  type Op2Reveal,
  type Op2WmPlace,
  type Ourplaylist2Settings,
} from '../utils/ourplaylist2Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts the user uploaded (the app's shared font upload). */
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]';

export const Ourplaylist2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ourplaylist2Settings(style);
  const set = (patch: Partial<Ourplaylist2Settings>) => onUpdateStyle({ ourplaylist2: { ...s, ...patch } });
  const cur = op2Colors(s);
  const setColour = (patch: Partial<Ourplaylist2Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const custom = (style.customFontFamily || '').trim();
  const fontValue = custom ? `custom:${custom}` : s.font;
  return (
    <div data-testid="ourplaylist2-section">
      <div className={panelBox}>
        <h3 className={panelH3}>Colours</h3>
        <PaletteGrid
          label="ourplaylist v2 palette"
          items={[...OP2_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bgDark, b: p.bgLight })), { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark background" value={cur.bgDark} onChange={(v) => setColour({ bgDark: v })} />
          <PColor label="Light background" value={cur.bgLight} onChange={(v) => setColour({ bgLight: v })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => setColour({ textOnDark: v })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => setColour({ textOnLight: v })} />
        </div>
        <PToggle label="Swap colours on every word / syllable" checked={s.flipOnWords} onChange={(v) => set({ flipOnWords: v })} />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Beat swaps every" value={s.idleFlipSec} min={0} max={3} step={0.05} digits={2} unit=" s" onChange={(v) => set({ idleFlipSec: v })} />
          <PSlider label="Light colour flicker" value={s.flicker} min={0} max={300} unit="%" onChange={(v) => set({ flicker: v })} />
        </div>
        <PToggle label="First word on the dark colour" checked={s.startDark} onChange={(v) => set({ startDark: v })} />
        <p className={panelHint}>The reference swaps on every word and on the beat (~0.55 s) while a line holds. 0 s = no swaps between words.</p>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Words</h3>
        <span className="text-[11px] text-[var(--text-muted)]">Words come in</span>
        <PSeg<Op2Reveal>
          label="Words come in"
          value={s.reveal}
          options={[
            ['syllable', 'By syllable'],
            ['word', 'Whole words'],
          ]}
          onChange={(v) => set({ reveal: v })}
        />
        <div className="space-y-1">
          <label htmlFor="op2-font" className="text-[11px] text-[var(--text-muted)]">
            Font
          </label>
          <div className="flex gap-1.5">
            <select
              id="op2-font"
              value={fontValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('custom:')) onUpdateStyle({ customFontFamily: v.slice(7) });
                else onUpdateStyle({ customFontFamily: '', ourplaylist2: { ...s, font: v as Op2Font } });
              }}
              className={`${selectCls} flex-1 min-w-0`}
            >
              <option value="coolvetica">Coolvetica Rg (default)</option>
              <option value="condensed">Condensed (Archivo ExtraCondensed)</option>
              {userFonts.map((f) => (
                <option key={f.id} value={`custom:${f.family}`}>
                  {f.label} (uploaded)
                </option>
              ))}
              {custom && !userFonts.some((f) => f.family === custom) && <option value={`custom:${custom}`}>Uploaded font (not on this device)</option>}
            </select>
            {onUploadFont && (
              <label className={`${panelBtn} shrink-0 cursor-pointer`}>
                <Upload className="w-3 h-3" /> Upload
                <input
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                  aria-label="Upload a font for ourplaylist v2"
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
          <p className={panelHint}>Coolvetica Rg draws from your device, the Coolvetica web font, or your own uploaded copy (Onest stands in until it loads).</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Line size" value={s.lineSize} min={40} max={250} unit="%" onChange={(v) => set({ lineSize: v })} />
          <PSlider label="Line width" value={s.lineSqueeze} min={40} max={140} unit="%" onChange={(v) => set({ lineSqueeze: v })} />
          <PSlider label="Word spacing" value={s.wordSpace} min={40} max={300} unit="%" onChange={(v) => set({ wordSpace: v })} />
          <PSlider label="Line stays after" value={s.holdSec} min={0} max={10} step={0.1} digits={1} unit=" s" onChange={(v) => set({ holdSec: v })} />
        </div>
        <div className="space-y-1">
          <label htmlFor="op2-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case (normal lines)
          </label>
          <select
            id="op2-case"
            value={style.textCase ?? 'none'}
            onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })}
            className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
          >
            <option value="none">As written</option>
            <option value="lower">lower case</option>
            <option value="upper">UPPER CASE</option>
            <option value="title">Title Case</option>
          </select>
        </div>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Big words</h3>
        <span className="text-[11px] text-[var(--text-muted)]">Which lines go big (one huge word at a time)</span>
        <PSeg<Op2BigRule>
          label="Which lines go big"
          value={s.bigRule}
          options={[
            ['alternate', 'Every other'],
            ['short', 'Short lines'],
            ['all', 'All'],
            ['none', 'None'],
          ]}
          onChange={(v) => set({ bigRule: v })}
        />
        <div className="space-y-1">
          <label htmlFor="op2-big-font" className="text-[11px] text-[var(--text-muted)]">
            Big word font
          </label>
          <select id="op2-big-font" value={s.bigFont} onChange={(e) => set({ bigFont: e.target.value as Op2BigFont })} className={selectCls}>
            <option value="same">Same as the lines</option>
            <option value="condensed">Ultra-condensed (Anton)</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {s.bigRule !== 'none' && <PSlider label="Big only up to" value={s.bigMaxWords} min={1} max={6} unit=" words" onChange={(v) => set({ bigMaxWords: v })} />}
          <PSlider label="Big word size" value={s.bigSize} min={30} max={OP2_BIG_SIZE_MAX} step={5} unit="%" onChange={(v) => set({ bigSize: v })} />
          <PSlider label="Big word width" value={s.bigSqueeze} min={30} max={140} unit="%" onChange={(v) => set({ bigSqueeze: v })} />
          {s.bigFit && <PSlider label="Big word max width" value={s.bigMaxWidth} min={40} max={100} unit="%" onChange={(v) => set({ bigMaxWidth: v })} />}
        </div>
        <PToggle label="Keep big words inside the frame" checked={s.bigFit} onChange={(v) => set({ bigFit: v })} />
        <PToggle label="Big words in CAPITALS" checked={s.bigCaps} onChange={(v) => set({ bigCaps: v })} />
        <p className={panelHint}>
          The reference alternates: a normal line, then a short line as big words. With "Keep inside the frame" on, a long word stops growing at the max width (raise it to 100 % or lower "Big word width" to make it bigger); switch it off to let big words run off the edges.
        </p>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Spinning star</h3>
        <PToggle label="Show the star" checked={s.symbol} onChange={(v) => set({ symbol: v })} />
        {s.symbol && (
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Size" value={s.symbolSize} min={30} max={300} unit="%" onChange={(v) => set({ symbolSize: v })} />
            <PSlider label="Spin" value={s.symbolSpin} min={-360} max={360} unit="°/s" onChange={(v) => set({ symbolSpin: v })} />
            <PSlider label="Points" value={s.symbolPoints} min={4} max={12} onChange={(v) => set({ symbolPoints: v })} />
            <PSlider label="Distance below" value={s.symbolDistance} min={30} max={150} unit="%" onChange={(v) => set({ symbolDistance: v })} />
          </div>
        )}
        <p className={panelHint}>Reference: 7 points, 73°/s clockwise (negative spins the other way).</p>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Texture</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Worn print (lines)" value={s.grunge} min={0} max={200} unit="%" onChange={(v) => set({ grunge: v })} />
          <PSlider label="Worn print (big words)" value={s.bigGrunge} min={0} max={200} unit="%" onChange={(v) => set({ bigGrunge: v })} />
          <PSlider label="Grain" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
        </div>
        <PToggle label="Fade to black at the end" checked={s.endFade} onChange={(v) => set({ endFade: v })} />
        <div className="flex items-center justify-between gap-2">
          <span className={panelHint}>Worn-print pattern</span>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        </div>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Watermark</h3>
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="ourplaylist v2 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <span className="text-[11px] text-[var(--text-muted)]">Where it sits under the line</span>
        <PSeg<Op2WmPlace>
          label="Watermark place"
          value={s.wmPlace}
          options={[
            ['jump', 'Jumps'],
            ['right', 'End'],
            ['centre', 'Centre'],
            ['left', 'Start'],
          ]}
          onChange={(v) => set({ wmPlace: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="On every Nth line" value={s.wmEvery} min={0} max={8} onChange={(v) => set({ wmEvery: v })} />
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
        <PToggle label='Dashes around it ("- handle -")' checked={s.wmDashes} onChange={(v) => set({ wmDashes: v })} />
        <p className={panelHint}>Shows under a finished normal line. "Jumps" = the reference: under the end of the line on the dark colour, further in on the light one. 0 = never.</p>
      </div>
    </div>
  );
};
