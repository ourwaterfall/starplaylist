/**
 * natlusmd v1 settings (Style tab). Every knob lives in `style.natlus` (one Firestore field); text
 * case uses the shared top-level key, the font the shared custom font (Arial Narrow otherwise).
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { NATLUS_PALETTES, natlusColors, natlusSettings, type NatEntryMode, type NatInvertBy, type NatMotionMode, type NatlusPaletteId, type NatlusSettings } from '../utils/natlusStyle';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField, PAdvanced, PSection, CensorToggle, StyleFontPicker } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts uploaded on this device (font override). */
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

export const NatlusPanel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = natlusSettings(style);
  const set = (patch: Partial<NatlusSettings>) => onUpdateStyle({ natlus: { ...s, ...patch } });
  const cur = natlusColors(s);
  // editing a colour turns the palette into a custom one that starts from the current colours
  const setColour = (patch: Partial<NatlusSettings>) => set({ ...cur, ...patch, palette: 'custom' });
  return (
    <div data-testid="natlus-section" className="contents">
      <PSection group="colours" testId="natlus-colours">
        <PaletteGrid
          label="natlusmd palette"
          items={[...NATLUS_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bgDark, b: p.bgLight })), { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight }]}
          value={s.palette}
          onPick={(id) => set({ palette: id as NatlusPaletteId })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark background" value={cur.bgDark} onChange={(v) => setColour({ bgDark: v })} />
          <PColor label="Light background" value={cur.bgLight} onChange={(v) => setColour({ bgLight: v })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => setColour({ textOnDark: v })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => setColour({ textOnLight: v })} />
        </div>
        <PToggle label="First phrase on the light colour" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
        <PToggle label="Auto invert" checked={s.autoInvert} onChange={(v) => set({ autoInvert: v })} />
        {s.autoInvert && (
          <>
            <span className="text-[11px] text-[var(--text-muted)]">Invert by</span>
            <PSeg<NatInvertBy>
              label="Invert by"
              value={s.invertBy}
              options={[
                ['line', 'Line'],
                ['word', 'Word'],
              ]}
              onChange={(v) => set({ invertBy: v })}
            />
          </>
        )}
        <PAdvanced>
          <PSlider label="Flip ahead of the words" value={s.flipLeadMs} min={0} max={500} unit=" ms" onChange={(v) => set({ flipLeadMs: v })} />
        </PAdvanced>
      </PSection>

      <PSection group="text" testId="natlus-text">
        <StyleFontPicker id="natlus-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel="Arial Narrow" />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Spread" value={s.spread} min={40} max={200} unit="%" onChange={(v) => set({ spread: v })} />
        </div>
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Fade out" value={s.outMs} min={0} max={1500} unit=" ms" onChange={(v) => set({ outMs: v })} />
            <PSlider label="Softness" value={s.softness} min={0} max={100} unit="%" onChange={(v) => set({ softness: v })} />
            <PSlider label="Flicker" value={s.flicker} min={0} max={100} unit="%" onChange={(v) => set({ flicker: v })} />
            <PSlider label="Grain" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
          </div>
        </PAdvanced>
        <div className="space-y-1">
          <label htmlFor="natlus-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select
            id="natlus-case"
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
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="motion" testId="natlus-motion">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Movement" value={s.drift} min={0} max={300} unit="%" onChange={(v) => set({ drift: v })} />
          <PSlider label="Lean" value={s.lean} min={0} max={100} unit="%" onChange={(v) => set({ lean: v })} />
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">How words move</span>
        <PSeg<NatMotionMode>
          label="How words move"
          value={s.motion}
          options={[
            ['converge', 'Every word its own way'],
            ['glide', 'Rows glide one way'],
          ]}
          onChange={(v) => set({ motion: v })}
        />
        <div className="space-y-1">
          <label htmlFor="natlus-entry" className="text-[11px] text-[var(--text-muted)]">
            Words come in
          </label>
          <select
            id="natlus-entry"
            value={s.entry}
            onChange={(e) => set({ entry: e.target.value as NatEntryMode })}
            className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
          >
            <option value="slide">Smooth slide (reference)</option>
            <option value="fade">Fade</option>
            <option value="strobe">Strobe + slide (old v2)</option>
          </select>
        </div>
        {s.entry !== 'strobe' && (
          <PSlider label="Fade in" value={s.fadeMs} min={0} max={1500} unit=" ms" onChange={(v) => set({ fadeMs: v })} />
        )}
        <PToggle label="Long words come in by syllables" checked={s.syllables} onChange={(v) => set({ syllables: v })} />
        <p className={panelHint}>Every word its own way: each word drifts in from its own direction and keeps settling into the cluster while the next words come in. Movement sets how far they travel.</p>
        <PToggle label="Blurred echoes at the edges" checked={s.echo} onChange={(v) => set({ echo: v })} />
        {s.echo && (
          <PAdvanced label="Echo fine-tuning">
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Echo blur" value={s.echoBlur} min={0} max={300} unit="%" onChange={(v) => set({ echoBlur: v })} />
              <PSlider label="Echo strength" value={s.echoStrength} min={0} max={100} unit="%" onChange={(v) => set({ echoStrength: v })} />
            </div>
          </PAdvanced>
        )}
      </PSection>

      <PSection group="motion" title="Instrumental gaps" order={60} testId="natlus-gaps">
        <PToggle label='"..." in instrumental gaps' checked={s.dots} onChange={(v) => set({ dots: v })} />
        {s.dots && (
          <PAdvanced>
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Shortest gap" value={s.gapMin} min={0.3} max={10} step={0.1} digits={1} unit=" s" onChange={(v) => set({ gapMin: v })} />
              <PSlider label="Flip every" value={s.gapFlipSec} min={0} max={10} step={0.05} digits={2} unit=" s" onChange={(v) => set({ gapFlipSec: v })} />
            </div>
          </PAdvanced>
        )}
      </PSection>

      <PSection group="watermark" testId="natlus-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="natlusmd watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="On phrases" value={s.wmChance} min={0} max={100} unit="%" onChange={(v) => set({ wmChance: v })} />
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
        <p className={panelHint}>The handle sits next to the words at a random spot and fades with them.</p>
      </PSection>

      <PSection group="advanced" title="Random layout" testId="natlus-random" action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        }
      >
        <p className={panelHint}>Word sizes and places are random but fixed: the preview and the export match. Shuffle for new clusters.</p>
      </PSection>
    </div>
  );
};
