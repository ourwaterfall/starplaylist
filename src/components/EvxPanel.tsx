/**
 * evxlyrics v1 settings (Style tab). Every knob lives in `style.evx` (one Firestore field); text case
 * uses the shared top-level key, the font the shared custom font (Arial Narrow Bold otherwise).
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { EVX_PALETTES, evxColors, evxSettings, type EvxCameraMode, type EvxInvertBy, type EvxSettings, type EvxTiltSide } from '../utils/evxStyle';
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

export const EvxPanel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = evxSettings(style);
  const set = (patch: Partial<EvxSettings>) => onUpdateStyle({ evx: { ...s, ...patch } });
  const cur = evxColors(s);
  const setColour = (patch: Partial<EvxSettings>) => set({ ...cur, ...patch, palette: 'custom' });
  return (
    <div data-testid="evx-section" className="contents">
      <PSection group="colours" testId="evx-colours">
        <PaletteGrid
          label="evxlyrics palette"
          items={[...EVX_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bgDark, b: p.bgLight })), { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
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
            <PSeg<EvxInvertBy>
              label="Invert by"
              value={s.invertBy}
              options={[
                ['auto', 'Line + breaths'],
                ['line', 'Line'],
                ['word', 'Word'],
              ]}
              onChange={(v) => set({ invertBy: v })}
            />
          </>
        )}
      </PSection>

      <PSection group="text" testId="evx-text">
        <StyleFontPicker id="evx-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel="Arial Narrow" />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Spacing" value={s.spacing} min={40} max={250} unit="%" onChange={(v) => set({ spacing: v })} />
        </div>
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Size mix" value={s.sizeMix} min={0} max={200} unit="%" onChange={(v) => set({ sizeMix: v })} />
            <PSlider label="Fade in" value={s.fadeMs} min={0} max={1000} unit=" ms" onChange={(v) => set({ fadeMs: v })} />
          </div>
        </PAdvanced>
        <PToggle label="Bold" checked={s.bold} onChange={(v) => set({ bold: v })} />
        <div className="space-y-1">
          <label htmlFor="evx-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select
            id="evx-case"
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
        <p className={panelHint}>Words pack tight like the reference but never overlap: Spacing only changes how much air sits between them.</p>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="motion" testId="evx-motion">
        <span className="text-[11px] text-[var(--text-muted)]">Camera when a word lands</span>
        <PSeg<EvxCameraMode>
          label="Camera when a word lands"
          value={s.cameraMode}
          options={[
            ['smooth', 'Smooth'],
            ['instant', 'Instant'],
            ['still', 'Still'],
          ]}
          onChange={(v) => set({ cameraMode: v })}
        />
        <span className="text-[11px] text-[var(--text-muted)]">3D tilt: one smooth turn on every Nth line</span>
        <PSeg<string>
          label="Tilt every"
          value={String(s.tiltEvery)}
          options={[
            ['1', 'Every line'],
            ['2', '2'],
            ['3', '3'],
            ['4', '4'],
            ['5', '5'],
            ['6', '6'],
          ]}
          onChange={(v) => set({ tiltEvery: Number(v) })}
        />
        <span className="text-[11px] text-[var(--text-muted)]">Side that turns towards you</span>
        <PSeg<EvxTiltSide>
          label="Tilt side"
          value={s.tiltSide}
          options={[
            ['right', 'Right'],
            ['left', 'Left'],
            ['alternate', 'Alternate'],
          ]}
          onChange={(v) => set({ tiltSide: v })}
        />
        <PToggle label="Settle before last word" checked={s.tiltSettle} onChange={(v) => set({ tiltSettle: v })} />
        <span className="text-[11px] text-[var(--text-muted)]">
          {s.tiltSettle ? 'The tilt and camera stop just before the last word of each line appears, then hold still.' : 'The tilt keeps drifting until the line is replaced.'}
        </span>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="3D tilt" value={s.tilt} min={0} max={250} unit="%" onChange={(v) => set({ tilt: v })} />
          <PSlider label="Camera move" value={s.camera} min={0} max={200} unit="%" onChange={(v) => set({ camera: v })} />
          <PSlider label="Push in" value={s.pushIn} min={0} max={100} unit="%" onChange={(v) => set({ pushIn: v })} />
          <PSlider label="Vignette" value={s.vignette} min={0} max={100} unit="%" onChange={(v) => set({ vignette: v })} />
        </div>
        <PToggle label="Words flicker as they land" checked={s.flicker} onChange={(v) => set({ flicker: v })} />
        <PToggle label="Blurred echoes at the edges" checked={s.echo} onChange={(v) => set({ echo: v })} />
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Tilt time (max)" value={s.tiltSec} min={0.3} max={6} step={0.1} digits={1} unit=" s" onChange={(v) => set({ tiltSec: v })} />
            {s.flicker && <PSlider label="Flicker on later words" value={s.flickerChance} min={0} max={100} unit="%" onChange={(v) => set({ flickerChance: v })} />}
            <PSlider label="Flip inside a line every" value={s.midFlipSec} min={0} max={10} step={0.05} digits={2} unit=" s" onChange={(v) => set({ midFlipSec: v })} />
            <PSlider label="Flip ahead" value={s.flipLeadMs} min={0} max={500} unit=" ms" onChange={(v) => set({ flipLeadMs: v })} />
            {s.echo && <PSlider label="Echo blur" value={s.echoBlur} min={0} max={300} unit="%" onChange={(v) => set({ echoBlur: v })} />}
            {s.echo && <PSlider label="Echo strength" value={s.echoStrength} min={0} max={100} unit="%" onChange={(v) => set({ echoStrength: v })} />}
          </div>
        </PAdvanced>
      </PSection>

      <PSection group="motion" title="Instrumental gaps" order={60} testId="evx-gaps">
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

      <PSection group="watermark" testId="evx-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="evxlyrics watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <PToggle label="Watermark flickers" checked={s.wmFlicker} onChange={(v) => set({ wmFlicker: v })} />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="On phrases" value={s.wmChance} min={0} max={100} unit="%" onChange={(v) => set({ wmChance: v })} />
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
      </PSection>

      <PSection group="advanced" title="Random layout" testId="evx-random" action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        }
      >
        <p className={panelHint}>Where each word lands, its size and which words flicker are random but fixed (the tilt is not random: it follows Tilt every / Tilt side), so the preview and the export match.</p>
      </PSection>
    </div>
  );
};
