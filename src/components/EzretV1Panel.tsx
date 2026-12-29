/**
 * ezret v1 settings (Style tab). Every knob lives in `style.ezretV1` (one Firestore field). Ranges
 * come from EZRET_V1_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most). The Effects switches (styleEffects.ts) drive the same fields.
 */
import React from 'react';
import { RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  EZRET_BIG_FONTS,
  EZRET_COMBOS,
  EZRET_LINE_FONTS,
  EZRET_V1_SPEC,
  ezretColors,
  ezretResetToReference,
  ezretV1Settings,
  type EzretCutMode,
  type EzretLineCase,
  type EzretNumKey,
  type EzretV1Settings,
  type EzretWmSide,
} from '../utils/ezretV1Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { EZRET_FX } from '../utils/styleFx/ezret';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** A face picker: the bundled faces, the user's uploaded fonts and an Upload button. */
const FontPick: React.FC<{
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ id: string; label: string }>;
  userFonts: UserFont[];
  onChange: (v: string) => void;
  onUploadFont?: (file: File) => void;
}> = ({ id, label, value, options, userFonts, onChange, onUploadFont }) => (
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
  </div>
);

export const EzretV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ezretV1Settings(style);
  const set = (patch: Partial<EzretV1Settings>) => onUpdateStyle({ ezretV1: { ...s, ...patch } });
  const cur = ezretColors(s);
  const custom = (patch: Partial<EzretV1Settings>) => set({ ...cur, ...patch, combo: 'custom' });

  const sl = (k: EzretNumKey, label: string, unit = '', digits?: number) => {
    const sp = EZRET_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<EzretV1Settings>)} />;
  };
  const tg = (k: keyof EzretV1Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<EzretV1Settings>)} />;

  return (
    <div data-testid="ezretv1-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colour pairs (${EZRET_COMBOS.length})`} testId="ezretv1-colours" keywords="palette pair two tone light dark ink paper black white flip">
        <PaletteGrid
          label="ezret v1 colour pairs"
          items={[...EZRET_COMBOS.map((c) => ({ id: c.id, label: c.label, a: c.dark, b: c.light })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light }]}
          value={s.combo}
          onPick={(id) => set({ combo: id })}
        />
        <p className={panelHint}>Two screens: the light one (paper background, deep ink) and the dark one (ink background, paper ink). They swap on every word and syllable.</p>
        <Grid>
          <PColor label="Light screen" value={cur.light} onChange={(v) => custom({ light: v })} />
          <PColor label="Ink on light" value={cur.inkLight} onChange={(v) => custom({ inkLight: v })} />
          <PColor label="Dark screen" value={cur.dark} onChange={(v) => custom({ dark: v })} />
          <PColor label="Ink on dark" value={cur.inkDark} onChange={(v) => custom({ inkDark: v })} />
        </Grid>
        {tg('flip', 'Swap colours on every word / syllable')}
        {tg('startLight', 'First word on the light screen')}
      </PSection>

      {/* ---------------- effects (effect picker: utils/styleFx/ezret.ts) ---------------- */}
      <StyleFxSection adapter={EZRET_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ezretv1-mix">
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New flicker pattern
          </button>
          <button type="button" className={panelBtn} onClick={() => set(ezretResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </StyleFxSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="ezretv1-text" keywords="font upload instrument serif italic oswald condensed anton bebas">
        <FontPick id="ezretv1-line-font" label="Typed line font (italic serif)" value={s.lineFont} options={EZRET_LINE_FONTS} userFonts={userFonts} onChange={(v) => set({ lineFont: v })} onUploadFont={onUploadFont} />
        <FontPick id="ezretv1-big-font" label="Giant word font (condensed capitals)" value={s.bigFont} options={EZRET_BIG_FONTS} userFonts={userFonts} onChange={(v) => set({ bigFont: v })} onUploadFont={onUploadFont} />
        <PSeg<EzretLineCase>
          label="Line letter case"
          value={s.lineCase}
          options={[
            ['asis', 'As written'],
            ['lower', 'lower case'],
          ]}
          onChange={(v) => set({ lineCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <p className={panelHint}>Giant words are always capitals. The reference clip uses Instrument Serif Italic with Oswald Bold squeezed narrower.</p>
      </PSection>

      {/* ---------------- sizes ---------------- */}
      <PSection group="layout" testId="ezretv1-layout" keywords="size width height outline spacing">
        <Grid>
          {sl('smallSize', 'Typed line size', '%')}
          {sl('bigSize', 'Giant word height', '%')}
          {sl('bigWidth', 'Giant letter width', '%')}
          {sl('textY', 'Height on screen', '%')}
          {sl('wordSpacing', 'Serif word spacing', '%')}
          {sl('outlineWidth', 'Outline width', '%')}
        </Grid>
      </PSection>

      {/* ---------------- motion ---------------- */}
      <PSection group="effects" title="Landing, glow & flicker" order={20} testId="ezretv1-motion" keywords="stretch smear blur halo glow flicker weave camera fade cut dissolve">
        <Grid>
          {sl('stretch', 'Landing stretch', '%')}
          {sl('blur', 'Landing smear', '%')}
          {sl('halo', 'Light-screen glow', '%')}
          {sl('flicker', 'Background flicker', '%', 1)}
          {sl('weave', 'Camera weave', '%')}
          {sl('endFade', 'Fade out at the end', ' s', 2)}
        </Grid>
        <PSeg<EzretCutMode>
          label="Colour flip transition"
          value={s.cutMode}
          options={[
            ['smooth', 'Smooth dissolve'],
            ['instant', 'Instant cut'],
          ]}
          onChange={(v) => set({ cutMode: v })}
        />
        {s.cutMode === 'smooth' ? sl('transDur', 'Smooth dissolve time', ' s', 2) : null}
        <p className={panelHint}>When the screens swap: Smooth = a short cross-dissolve of the time above (0.07 s in the reference); Instant = a hard cut on the beat, with no dissolve. Flicker at 9 % matches the reference clip&apos;s film-like frame-to-frame brightness.</p>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="ezretv1-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="ezret v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<EzretWmSide>
            label="Watermark place"
            value={s.wmSide}
            options={[
              ['left', 'Under the start of the line'],
              ['right', 'Under the end of the line'],
              ['auto', 'Alternate'],
            ]}
            onChange={(v) => set({ wmSide: v })}
          />
          <Grid>
            {sl('wmSize', 'Size', '%')}
            {sl('wmHold', 'Shows after a line holds', ' s', 2)}
          </Grid>
          <p className={panelHint}>Small, in the text colour, under a finished typed line that holds for the time above (like @erzel.lyrics in the reference).</p>
        </PToggle>
      </PSection>
    </div>
  );
};

export default EzretV1Panel;
