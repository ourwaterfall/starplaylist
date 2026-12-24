/**
 * rain lyrics v1 settings (Style tab). Every knob lives in `style.rainLyricsV1` (one Firestore field).
 * Ranges come from RAIN_LYRICS_V1_SPEC so the panel and the clamping agree. Every effect switch shows
 * its full settings beneath it when on. Laid out for a 360-390 px phone.
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  RAIN_BIG_FONTS,
  RAIN_EFFECTS,
  RAIN_EFFECT_LABELS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_LYRICS_V1_SPEC,
  RAIN_PALETTES,
  RAIN_RANDOM_FONTS,
  RAIN_SMALL_FONTS,
  RAIN_WARP_PRESETS,
  rainColors,
  rainLyricsV1Settings,
  rainResetToReference,
  type RainExit,
  type RainLyricsV1Settings,
  type RainNumKey,
  type RainOnly,
  type RainWarpPreset,
} from '../utils/rainLyricsV1Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { FacePicker } from './FacePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const RainLyricsV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = rainLyricsV1Settings(style);
  const set = (patch: Partial<RainLyricsV1Settings>) => onUpdateStyle({ rainLyricsV1: { ...s, ...patch } });
  const cur = rainColors(s);
  const custom = (patch: Partial<RainLyricsV1Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const sl = (k: RainNumKey, label: string, unit = '', digits?: number) => {
    const sp = RAIN_LYRICS_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<RainLyricsV1Settings>)} />;
  };
  const weightSwitch = (k: 'wRandom' | 'wBig' | 'wCircle' | 'wBars', label: string, children: React.ReactNode) => {
    const on = s[k] > 0;
    const others = (['wRandom', 'wBig', 'wCircle', 'wBars'] as const).filter((x) => x !== k && s[x] > 0).length;
    return (
      <PToggle label={label} checked={on} onChange={(v) => (v || others > 0 ? set({ [k]: v ? RAIN_LYRICS_V1_DEFAULTS[k] : 0 } as Partial<RainLyricsV1Settings>) : undefined)}>
        {sl(k, 'How often')}
        {children}
      </PToggle>
    );
  };

  return (
    <div data-testid="rainlyricsv1-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Palettes (${RAIN_PALETTES.length})`} testId="rainlyricsv1-colours" keywords="palette grey black cloud invert">
        <PaletteGrid
          label="rain lyrics v1 palettes"
          items={[...RAIN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.cloudHi, c: p.cloudLo })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.cloudHi, c: cur.cloudLo }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Dark background" value={cur.dark} onChange={(v) => custom({ dark: v })} />
          <PColor label="Cloud light" value={cur.cloudHi} onChange={(v) => custom({ cloudHi: v })} />
          <PColor label="Cloud shadow" value={cur.cloudLo} onChange={(v) => custom({ cloudLo: v })} />
          <PColor label="Text on dark" value={cur.inkDark} onChange={(v) => custom({ inkDark: v })} />
          <PColor label="Text on light" value={cur.inkLight} onChange={(v) => custom({ inkLight: v })} />
        </Grid>
        <PToggle label="Swap colours on every word" checked={s.flipWords} onChange={(v) => set({ flipWords: v })} />
        <PToggle label="First word on the light background" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" title="Cloud" testId="rainlyricsv1-cloud" keywords="cloud texture drift rain grey">
        <PToggle label="Cloud texture on the light background" checked={s.cloudOn} onChange={(v) => set({ cloudOn: v })}>
          <Grid>
            {sl('cloudScale', 'Cloud size', '%')}
            {sl('cloudDrift', 'Drift', '%')}
            {sl('cloudContrast', 'Contrast', '%')}
          </Grid>
        </PToggle>
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="rainlyricsv1-text" keywords="font arial narrow bebas coolvetica upload">
        <FacePicker id="rainlyricsv1-random-font" label="Random words font" value={s.randomFont} options={RAIN_RANDOM_FONTS} userFonts={userFonts} onChange={(v) => set({ randomFont: v })} onUploadFont={onUploadFont} hint="Arial Narrow when this device has it; the bundled Liberation Sans Narrow otherwise." />
        <FacePicker id="rainlyricsv1-big-font" label="Big words font" value={s.bigFont} options={RAIN_BIG_FONTS} userFonts={userFonts} onChange={(v) => set({ bigFont: v })} onUploadFont={onUploadFont} />
        <FacePicker
          id="rainlyricsv1-small-font"
          label="Circle / bar words font"
          value={s.smallFont}
          options={RAIN_SMALL_FONTS}
          userFonts={userFonts}
          onChange={(v) => set({ smallFont: v })}
          onUploadFont={onUploadFont}
          hint="Coolvetica Rg (Typodermic) draws when this device has it or you upload your copy; until then the free look-alike Onest draws. Its licence does not allow bundling it in a web app."
        />
        <Grid>{sl('smallSize', 'Circle / bar word size', '%')}</Grid>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" testId="rainlyricsv1-layout" keywords="height words per line">
        <Grid>
          {sl('textY', 'Height on screen', '%')}
          {sl('maxWords', 'Most words per line')}
        </Grid>
      </PSection>

      {/* ---------------- effect mix ---------------- */}
      <PSection group="effects" title="Effect mix" order={10} testId="rainlyricsv1-mix" keywords="random words big words circle bars planner">
        <span className="text-[11px] text-[var(--text-muted)]">Effect for every line</span>
        <select aria-label="Effect for every line" value={s.only} onChange={(e) => set({ only: e.target.value as RainOnly })} className={selectCls}>
          <option value="auto">Mix (picked per line)</option>
          {RAIN_EFFECTS.map((e) => (
            <option key={e} value={e}>
              {RAIN_EFFECT_LABELS[e]} only
            </option>
          ))}
        </select>
        <p className={panelHint}>Long lines get random words, short ones big words; the circle and the bars take lines of a few words. Switched-off effects hand their lines to the others.</p>
        {weightSwitch(
          'wRandom',
          'Random words',
          <>
            <Grid>
              {sl('randomSize', 'Word size', '%', 1)}
              {sl('randomSmall', 'Small words', '%')}
              {sl('randomSmallShare', 'Small share', '%')}
              {sl('randomJitter', 'Size jitter', '%')}
              {sl('randomRowWidth', 'Row width', '%')}
              {sl('randomFollow', 'Glide to centre', '%')}
              {sl('randomGlideSec', 'Glide time', ' s', 2)}
              {sl('randomDrift', 'Drift', '%')}
              {sl('randomSlide', 'Slide in', '%', 1)}
              {sl('randomSlideSec', 'Slide time', ' s', 2)}
              {sl('randomPush', 'Push per word', '%', 1)}
            </Grid>
            <span className="text-[11px] text-[var(--text-muted)]">Leaves by</span>
            <PSeg<RainExit>
              label="Random words exit"
              value={s.randomExit}
              options={[
                ['auto', 'Mix'],
                ['zoom', 'Zoom'],
                ['slide', 'Slide'],
                ['cut', 'Cut'],
              ]}
              onChange={(v) => set({ randomExit: v })}
            />
            {s.randomExit !== 'cut' && (
              <Grid>
                {sl('exitZoom', 'Zoom to', '%')}
                {sl('exitSec', 'Exit time', ' s', 2)}
              </Grid>
            )}
          </>
        )}
        {weightSwitch(
          'wBig',
          'Big words',
          <>
            <Grid>
              {sl('bigCap', 'Height', '%')}
              {sl('bigWidth', 'Widest', '%')}
              {sl('fadeSec', 'Last word fades', ' s', 2)}
              {sl('bigExitZoom', 'Leaves zooming to', '%')}
              {sl('bigGrow', 'Keeps growing', '%/s')}
            </Grid>
            <PToggle label="Word pop" checked={s.popOn} onChange={(v) => set({ popOn: v })}>
              <Grid>
                {sl('popFrom', 'Lands at', '%')}
                {sl('popSec', 'Pop time', ' s', 2)}
                {sl('popStretch', 'Taller, not wider', '%')}
              </Grid>
            </PToggle>
            <PToggle label="Big word scales down" checked={s.scaleDownOn} onChange={(v) => set({ scaleDownOn: v })}>
              <Grid>
                {sl('scaleDownFrom', 'Comes in at', '%')}
                {sl('scaleDownSec', 'Scale time', ' s', 2)}
              </Grid>
            </PToggle>
          </>
        )}
        {weightSwitch(
          'wCircle',
          'Growing circle',
          <Grid>
            {sl('circleStart', 'First size', '%')}
            {sl('circleSpeed', 'Growth speed', '%/s')}
            {sl('circleGrow', 'Extra per word', '%')}
            {sl('circleGlideSec', 'Opening time', ' s', 2)}
          </Grid>
        )}
        {weightSwitch(
          'wBars',
          'Invert bars',
          <Grid>
            {sl('barMin', 'Thinnest', '%')}
            {sl('barMax', 'Widest', '%')}
            {sl('barTilt', 'Tilt', '°', 1)}
            {sl('barGlideSec', 'Glide time', ' s', 2)}
            {sl('barFadeSec', 'Fade out', ' s', 2)}
          </Grid>
        )}
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(rainResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </PSection>

      {/* ---------------- fractal warp ---------------- */}
      <PSection group="effects" title="Fractal Warp" order={11} testId="rainlyricsv1-fractal" keywords="fractal warp noise wobble liquid morph cloud whole video">
        <PToggle label="Fractal Warp" checked={s.fwOn} onChange={(v) => set({ fwOn: v })}>
          <PSeg<'bg' | 'video'> label="Warp" value={s.fwBgOnly ? 'bg' : 'video'} options={[['bg', 'Cloud only'], ['video', 'Whole video']]} onChange={(v) => set({ fwBgOnly: v === 'bg' })} />
          <PSeg<RainWarpPreset>
            label="Fractal Warp setting"
            value={s.fwPreset}
            options={[...(Object.keys(RAIN_WARP_PRESETS) as Array<Exclude<RainWarpPreset, 'custom'>>).map((k) => [k, RAIN_WARP_PRESETS[k].label] as [RainWarpPreset, string]), ['custom', 'Custom']]}
            onChange={(v) => set(v === 'custom' ? { fwPreset: 'custom' } : { fwPreset: v, ...RAIN_WARP_PRESETS[v].values })}
          />
          <p className={panelHint}>{s.fwBgOnly ? 'The cloud slowly morphs like the reference; the words stay sharp.' : 'Everything ripples, words too (as the Fractal warp on kenn v1).'}</p>
          <Grid>
            {(
              [
                ['fwMagnitude', 'Strength', ''],
                ['fwDetail', 'Detail', ''],
                ['fwLacunarity', 'Lacunarity', ''],
                ['fwOctaves', 'Octaves', ''],
                ['fwSpeedX', 'Flow sideways', ''],
                ['fwSpeedY', 'Flow up', ''],
                ['fwParallaxX', 'Swirl X', ''],
                ['fwParallaxY', 'Swirl Y', ''],
                ['fwParallaxSpeed', 'Swirl speed', ''],
              ] as Array<[RainNumKey, string, string]>
            ).map(([k, label, unit]) => {
              const sp = RAIN_LYRICS_V1_SPEC[k];
              // moving a slider turns a quick setting into Custom, keeping its values
              return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} onChange={(v) => set({ [k]: v, fwPreset: 'custom' } as Partial<RainLyricsV1Settings>)} />;
            })}
          </Grid>
        </PToggle>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="rainlyricsv1-watermark">
        <PToggle label="Handle in the gaps" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="rain lyrics v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>{sl('wmSize', 'Size', '%')}</Grid>
        </PToggle>
        <PToggle label="Paw print" checked={s.pawShow} onChange={(v) => set({ pawShow: v })}>
          <Grid>{sl('pawSize', 'Size', '%')}</Grid>
        </PToggle>
      </PSection>
    </div>
  );
};

export default RainLyricsV1Panel;
