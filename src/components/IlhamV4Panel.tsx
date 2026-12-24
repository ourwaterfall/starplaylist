/**
 * ilham v4 (flower edit) settings, Style tab. Every knob lives in `style.ilhamV4` (one Firestore
 * field); ranges come from the *_SPEC tables in ilhamV4Style.ts so the panel and the clamping agree.
 * Laid out for a 360 px phone (two controls per row at most).
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import {
  ILHAM_V4_FRACTAL_PRESETS,
  ILHAM_V4_FRACTAL_SPEC,
  ILHAM_V4_OSC_SPEC,
  ILHAM_V4_PALETTES,
  ILHAM_V4_SPEC,
  ILHAM_V4_SWEEP_SPEC,
  ILHAM_V4_WAVE_SPEC,
  ilhamV4ResetToReference,
  ilhamV4Settings,
  type IlhamV4Fractal,
  type IlhamV4FractalPreset,
  type IlhamV4GradientRow,
  type IlhamV4Oscillate,
  type IlhamV4Settings,
  type IlhamV4Sweep,
  type IlhamV4Wave,
  type IlhamV4WaveShape,
} from '../utils/ilhamV4Style';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { CensorToggle, StyleFontPicker, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';

export const IlhamV4Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = ilhamV4Settings(style);
  const set = (patch: Partial<IlhamV4Settings>) => onUpdateStyle({ ilhamV4: { ...s, ...patch } });
  const setWave = (patch: Partial<IlhamV4Wave>) => set({ wave: { ...s.wave, ...patch } });
  const setOsc = (patch: Partial<IlhamV4Oscillate>) => set({ oscillate: { ...s.oscillate, ...patch } });
  const setFr = (patch: Partial<IlhamV4Fractal>) => set({ fractal: { ...s.fractal, ...patch } });
  const setSw = (patch: Partial<IlhamV4Sweep>) => set({ sweep: { ...s.sweep, ...patch } });
  const swl = (k: keyof typeof ILHAM_V4_SWEEP_SPEC, label: string, unit = '', step = 1) => (
    <PSlider key={k} label={label} value={s.sweep[k] as number} min={ILHAM_V4_SWEEP_SPEC[k][0]} max={ILHAM_V4_SWEEP_SPEC[k][1]} step={step} unit={unit} onChange={(v) => setSw({ [k]: v } as Partial<IlhamV4Sweep>)} />
  );

  type TopNum = keyof typeof ILHAM_V4_SPEC;
  const sl = (k: TopNum, label: string, unit = '', step = 1, digits?: number) => (
    <PSlider key={k} label={label} value={s[k] as number} min={ILHAM_V4_SPEC[k][0]} max={ILHAM_V4_SPEC[k][1]} step={step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<IlhamV4Settings>)} />
  );
  const wsl = (k: keyof typeof ILHAM_V4_WAVE_SPEC, label: string, unit = '', step = 1) => (
    <PSlider key={k} label={label} value={s.wave[k] as number} min={ILHAM_V4_WAVE_SPEC[k][0]} max={ILHAM_V4_WAVE_SPEC[k][1]} step={step} unit={unit} onChange={(v) => setWave({ [k]: v } as Partial<IlhamV4Wave>)} />
  );
  const osl = (k: keyof typeof ILHAM_V4_OSC_SPEC, label: string, unit = '', step = 1, digits?: number) => (
    <PSlider key={k} label={label} value={s.oscillate[k] as number} min={ILHAM_V4_OSC_SPEC[k][0]} max={ILHAM_V4_OSC_SPEC[k][1]} step={step} unit={unit} digits={digits} onChange={(v) => setOsc({ [k]: v } as Partial<IlhamV4Oscillate>)} />
  );
  // moving a fractal slider turns the preset into Custom, keeping the values it had
  const fsl = (k: keyof typeof ILHAM_V4_FRACTAL_SPEC, label: string, unit = '', step = 1) => (
    <PSlider key={k} label={label} value={s.fractal[k] as number} min={ILHAM_V4_FRACTAL_SPEC[k][0]} max={ILHAM_V4_FRACTAL_SPEC[k][1]} step={step} unit={unit} onChange={(v) => setFr({ [k]: v, preset: 'custom' } as Partial<IlhamV4Fractal>)} />
  );
  const palId = ILHAM_V4_PALETTES.find((p) => p.gradTop === s.gradTop && p.gradBottom === s.gradBottom && p.accent === s.accent)?.id ?? 'custom';

  return (
    <div data-testid="ilhamv4-section" className="contents">
      <PSection
        group="presets"
        title="ilham v4 (flower edit)"
        testId="ilhamv4-reset"
        keywords="reference reset flower mickten"
        action={
          <button type="button" className={panelBtn} onClick={() => onUpdateStyle({ ilhamV4: ilhamV4ResetToReference() })}>
            <RotateCcw className="w-3 h-3" /> Reference
          </button>
        }
      >
        <p className={panelHint}>Mickten lyrics on the left, the flower on the right, white row + gradient row, wave warp, fractal warp and oscillate, as in the reference edit.</p>
      </PSection>

      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title="Text colours & gradient" testId="ilhamv4-colours" keywords="gradient row purple violet glow white">
        <PaletteGrid
          label="ilham v4 colours"
          items={[...ILHAM_V4_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.gradTop, b: p.gradBottom, c: p.accent })), { id: 'custom', label: 'Custom', a: s.gradTop, b: s.gradBottom, c: s.accent }]}
          value={palId}
          onPick={(id) => {
            const p = ILHAM_V4_PALETTES.find((x) => x.id === id);
            if (p) set({ gradTop: p.gradTop, gradBottom: p.gradBottom, accent: p.accent, flowerHue: p.flowerHue });
          }}
        />
        <span className="text-[11px] text-[var(--text-muted)]">Gradient on</span>
        <select aria-label="Gradient on" value={s.gradientRow} onChange={(e) => set({ gradientRow: e.target.value as IlhamV4GradientRow })} className={selectCls}>
          <option value="last">Last line of every lyric (reference)</option>
          <option value="row2">2nd line only</option>
          <option value="row3">3rd line only</option>
          <option value="all">Every line</option>
          <option value="none">No gradient (all white)</option>
        </select>
        <Grid>
          <PColor label="Gradient top" value={s.gradTop} onChange={(v) => set({ gradTop: v })} />
          <PColor label="Gradient bottom" value={s.gradBottom} onChange={(v) => set({ gradBottom: v })} />
          <PColor label="Glow colour" value={s.accent} onChange={(v) => set({ accent: v })} />
          <PColor label="Text colour" value={s.textColor} onChange={(v) => set({ textColor: v })} />
        </Grid>
        <Grid>
          {sl('glow', 'Glow', '%')}
          {sl('glowSize', 'Glow size', '%')}
        </Grid>
      </PSection>

      {/* ---------------- light sweeps ---------------- */}
      <PSection group="effects" title="Light sweeps" order={9} testId="ilhamv4-sweep" keywords="light sweep shine glint white band gradient shimmer">
        <PToggle label="White light sweeps on the gradient line" checked={s.sweep.enabled} onChange={(v) => setSw({ enabled: v })} />
        {s.sweep.enabled && (
          <>
            <Grid>
              {swl('strength', 'Brightness', '%')}
              {swl('width', 'Band width', ' px')}
              {swl('spacing', 'Gap between bands', ' px', 5)}
              {swl('speed', 'Speed', ' px/s', 10)}
              {swl('angle', 'Lean', '°')}
              <PColor label="Light colour" value={s.sweep.color} onChange={(v) => setSw({ color: v })} />
            </Grid>
            <PSeg<'left' | 'right'>
              label="Bands move"
              value={s.sweep.direction}
              options={[
                ['left', 'Right to left (reference)'],
                ['right', 'Left to right'],
              ]}
              onChange={(v) => setSw({ direction: v })}
            />
            <p className={panelHint}>Soft "/" bands of white light sliding across the gradient line, inside the letters only. Sizes are pixels of a 720p frame.</p>
          </>
        )}
      </PSection>

      {/* ---------------- font ---------------- */}
      <PSection group="text" title="Font" testId="ilhamv4-font" keywords="font mickten upload typeface">
        <StyleFontPicker style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel="Mickten (reference)" id="ilhamv4-font" />
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" title="Text size & position" testId="ilhamv4-layout" keywords="size left position width rows">
        <Grid>
          {sl('size', 'Text size', '%')}
          {sl('maxWidth', 'Line width', '%')}
          {sl('textX', 'Left edge', '%', 0.1, 1)}
          {sl('textY', 'Height', '%', 0.1, 1)}
        </Grid>
        <p className={panelHint}>Type " / " or a line break in a lyric line to choose where the next row starts.</p>
      </PSection>

      {/* ---------------- timing ---------------- */}
      <PSection group="motion" title="Word landing" order={10} testId="ilhamv4-landing" keywords="fade in white warm land exit">
        <Grid>
          {sl('whiteSec', 'White row lands in', ' s', 0.01, 2)}
          {sl('warmSec', 'Gradient row warms in', ' s', 0.01, 2)}
        </Grid>
        {sl('fadeOut', 'Phrase dims out', ' s', 0.01, 2)}
      </PSection>

      {/* ---------------- wave warp ---------------- */}
      <PSection group="effects" title="Wave Warp" order={10} testId="ilhamv4-wave" keywords="wave warp bend sine phase spacing magnitude damping anchor screen space alight motion">
        <PToggle label="Wave Warp on the text" checked={s.wave.enabled} onChange={(v) => setWave({ enabled: v })} />
        {s.wave.enabled && (
          <>
            <Grid>
              {wsl('magnitude', 'Magnitude', ' px', 0.5)}
              {wsl('spacing', 'Spacing', ' px', 5)}
              {wsl('phase', 'Phase', '°')}
              {wsl('phaseSpeed', 'Phase speed', '°/s', 5)}
              {wsl('direction', 'Direction', '°')}
              {wsl('warpAngle', 'Warp angle', '°')}
              {wsl('damping', 'Damping', '%')}
              {wsl('anchorX', 'Anchor X', '%')}
            </Grid>
            {wsl('anchorY', 'Anchor Y', '%')}
            <Grid>
              {wsl('rowTilt', 'Row tilt', '°', 0.1)}
              {wsl('rowTiltSpeed', 'Row tilt speed', ' Hz', 0.05)}
            </Grid>
            <p className={panelHint}>Row tilt adds an extra random lean per row (off in the reference: its rows lean through the wave itself).</p>
            <PToggle label="Screen space (text moves through the wave)" checked={s.wave.screenSpace} onChange={(v) => setWave({ screenSpace: v })} />
            <p className={panelHint}>Magnitude and spacing are in pixels of a 720p frame, like Alight Motion; they scale with the video.</p>
          </>
        )}
      </PSection>

      {/* ---------------- fractal warp ---------------- */}
      <PSection group="effects" title="Fractal Warp" order={11} testId="ilhamv4-fractal" keywords="fractal warp noise wobble liquid shimmer whole video">
        <PToggle label="Fractal Warp" checked={s.fractal.enabled} onChange={(v) => setFr({ enabled: v })} />
        {s.fractal.enabled && (
          <>
            <PSeg<'text' | 'video'> label="Warp" value={s.fractal.target} options={[['text', 'Text only'], ['video', 'Whole video']]} onChange={(v) => setFr({ target: v })} />
            <PSeg<IlhamV4FractalPreset>
              label="Settings"
              value={s.fractal.preset}
              options={[
                ['setting1', 'Setting 1'],
                ['setting2', 'Setting 2'],
                ['custom', 'Custom'],
              ]}
              onChange={(v) => setFr(v === 'custom' ? { preset: 'custom' } : { preset: v, ...ILHAM_V4_FRACTAL_PRESETS[v].values })}
            />
            <p className={panelHint}>{s.fractal.preset === 'custom' ? 'Your own values.' : `${ILHAM_V4_FRACTAL_PRESETS[s.fractal.preset].label}: ${ILHAM_V4_FRACTAL_PRESETS[s.fractal.preset].hint}.`}</p>
            <Grid>
              {fsl('magnitude', 'Magnitude', ' px', 0.5)}
              {fsl('detail', 'Detail', '%', 5)}
              {fsl('evolution', 'Evolution', '%', 5)}
              {fsl('octaves', 'Complexity', '', 1)}
            </Grid>
            {fsl('flow', 'Flow direction', '°', 5)}
          </>
        )}
      </PSection>

      {/* ---------------- oscillate ---------------- */}
      <PSection group="motion" title="Oscillate" order={20} testId="ilhamv4-osc" keywords="oscillate bounce bob sway move beat">
        <PToggle label="Oscillate the text" checked={s.oscillate.enabled} onChange={(v) => setOsc({ enabled: v })} />
        {s.oscillate.enabled && (
          <>
            <PToggle label="Once per beat (when the song's beats are known)" checked={s.oscillate.beatSync} onChange={(v) => setOsc({ beatSync: v })} />
            <span className="text-[11px] text-[var(--text-muted)]">Wave</span>
            <select aria-label="Oscillate wave" value={s.oscillate.shape} onChange={(e) => setOsc({ shape: e.target.value as IlhamV4WaveShape })} className={selectCls}>
              <option value="sine">Sine (smooth)</option>
              <option value="triangle">Triangle</option>
              <option value="square">Square (soft)</option>
              <option value="sawtooth">Sawtooth</option>
            </select>
            <Grid>
              {osl('magnitude', 'Magnitude', ' px', 0.1, 1)}
              {osl('frequency', 'Frequency', ' Hz', 0.01, 2)}
              {osl('direction', 'Direction', '°')}
              {osl('phase', 'Phase', '°')}
            </Grid>
            <span className="text-[11px] text-[var(--text-muted)]">Second up-and-down layer</span>
            <Grid>
              {osl('bob2', 'Magnitude 2', ' px', 0.1, 1)}
              {osl('bob2Freq', 'Frequency 2', ' Hz', 0.01, 2)}
            </Grid>
            {osl('bob2Phase', 'Phase 2', '°')}
            <span className="text-[11px] text-[var(--text-muted)]">Side drift</span>
            <Grid>
              {osl('drift', 'Side drift', ' px', 0.1, 1)}
              {osl('driftFreq', 'Drift rate', ' Hz', 0.01, 2)}
            </Grid>
            {osl('driftPhase', 'Drift phase', '°')}
            <span className="text-[11px] text-[var(--text-muted)]">Sway (turn)</span>
            <Grid>
              {osl('rotation', 'Sway', '°', 0.05, 2)}
              {osl('rotationFreq', 'Sway rate', ' Hz', 0.01, 2)}
              {osl('rotationPhase', 'Sway phase', '°')}
              {osl('pivot', 'Turn about', '%')}
              {osl('rotation2', 'Sway 2', '°', 0.05, 2)}
              {osl('rotation2Freq', 'Sway 2 rate', ' Hz', 0.01, 2)}
            </Grid>
            {osl('rotation2Phase', 'Sway 2 phase', '°')}
            <p className={panelHint}>Rates of 0 Hz follow the old behaviour (half the up-and-down rate). Turn about: 0 % = the text's left edge, 50 % = its middle.</p>
            {osl('grow', 'Grow over a phrase', '%', 0.5, 1)}
          </>
        )}
      </PSection>

      {/* ---------------- flower ---------------- */}
      <PSection group="background" title="Flower" order={5} testId="ilhamv4-flower" keywords="flower petal side size pulse hue">
        <PToggle label="Show the flower" checked={s.flower} onChange={(v) => set({ flower: v })} />
        {s.flower && (
          <>
            <PSeg<'right' | 'left'> label="Side" value={s.flowerSide} options={[['right', 'Right'], ['left', 'Left']]} onChange={(v) => set({ flowerSide: v, textX: v === 'left' ? 52 : 12.6 })} />
            <Grid>
              {sl('flowerSize', 'Size', '%')}
              {sl('flowerPulse', 'Breathing', '%')}
              {sl('flowerSway', 'Drift & turn', '%')}
              {sl('flowerGlow', 'Glow', '%')}
              {sl('flowerX', 'Across', '%', 0.1, 1)}
              {sl('flowerY', 'Height', '%', 0.1, 1)}
            </Grid>
            {sl('flowerHue', 'Flower colour shift', '°')}
          </>
        )}
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" title="Background grade" order={10} testId="ilhamv4-bg" keywords="background video dim grey desaturate bokeh">
        <p className={panelHint}>Add your clip as the background video; it is greyed and darkened like the reference.</p>
        <Grid>
          {sl('bgDim', 'Darken', '%')}
          {sl('bgDesat', 'Grey', '%')}
        </Grid>
        {sl('bokeh', 'Light specks', '%')}
      </PSection>

      <PSection group="watermark" testId="ilhamv4-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="advanced" title="Words" testId="ilhamv4-words" keywords="censor profanity">
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>
    </div>
  );
};
