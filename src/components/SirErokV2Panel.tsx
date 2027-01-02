/**
 * sir.erok v2 settings (Style tab). Every knob lives in `style.sirErokV2` (one Firestore field). Ranges
 * come from SIR_EROK_V2_SPEC so the panel and the clamping agree. Laid out for a 360-390 px phone.
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  EROK2_FONTS,
  SIR_EROK_V2_SPEC,
  erok2IsReferenceMove,
  erok2MatchReferenceMove,
  erok2ResetToReference,
  sirErokV2Settings,
  type Erok2BgFlip,
  type Erok2Case,
  type Erok2FrameCamVersion,
  type Erok2StretchScope,
  type SirErokV2Settings,
} from '../utils/sirErokV2Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, WatermarkTextField, panelBtn, panelHint, type FeatureReset } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { SIR_EROK_V2_FX } from '../utils/styleFx/sirErokV2';
import { fxRowIsDefault, resetFxRowPatch } from '../utils/styleFx/reset';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { FacePicker } from './FacePicker';
import { CdImagePicker } from './CdImagePicker';
import { CdStylePicker } from './CdStylePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
  /** The disc picture (cdImage.ts): the first background photo id, its thumbnail, and the CD image actions. */
  photoId?: string;
  thumb?: React.ReactNode;
  photosPreparing?: number;
  onRemovePhoto?: (id: string) => void;
  onSetCdImage?: (file: File) => void;
  onClearCdImage?: () => void;
}

type NumKey = keyof typeof SIR_EROK_V2_SPEC;

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const SirErokV2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont, photoId, thumb, photosPreparing = 0, onRemovePhoto, onSetCdImage, onClearCdImage }) => {
  const s = sirErokV2Settings(style);
  const set = (patch: Partial<SirErokV2Settings>) => onUpdateStyle({ sirErokV2: { ...s, ...patch } });
  const sl = (k: NumKey, label: string, unit = '', digits?: number) => {
    const sp = SIR_EROK_V2_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<SirErokV2Settings>)} />;
  };
  const tg = (k: keyof SirErokV2Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<SirErokV2Settings>)} />;
  /** Whole-feature Reset for a picker row (its switch and every setting it owns), shown only while dirty. */
  const featureReset = (rowId: string): FeatureReset | undefined => {
    for (const g of SIR_EROK_V2_FX.groups) {
      const r = g.rows.find((x) => x.id === rowId);
      if (!r) continue;
      return {
        show: !fxRowIsDefault(SIR_EROK_V2_FX, g, r, style),
        onReset: () => {
          const patch = resetFxRowPatch(SIR_EROK_V2_FX, g, r, style);
          if (Object.keys(patch).length) onUpdateStyle(patch);
        },
        testId: `sirerokv2-feature-reset-${rowId}`,
      };
    }
    return undefined;
  };
  /** The same Reset as a section-header button (e.g. CD style, whose switch is a picker list). */
  const featureResetButton = (rowId: string, label: string) => {
    const fr = featureReset(rowId);
    if (!fr?.show) return undefined;
    return (
      <button
        type="button"
        aria-label={`Reset ${label} to default`}
        title={`Reset ${label} to default`}
        data-testid={fr.testId}
        onClick={fr.onReset}
        className="shrink-0 h-7 px-2 inline-flex items-center gap-1 text-[11px] rounded-md border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
      >
        <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset
      </button>
    );
  };
  return (
    <div data-testid="sirerokv2-section" className="contents">
      {/* ---------------- effects (effect picker: utils/styleFx/sirErokV2.ts) ---------------- */}
      <StyleFxSection adapter={SIR_EROK_V2_FX} style={style} onUpdateStyle={onUpdateStyle} testId="sirerokv2-mix">
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(erok2ResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </StyleFxSection>

      {/* ---------------- CD style (artwork) ---------------- */}
      <PSection group="background" title="CD style" testId="sirerokv2-cd-style-section" action={featureResetButton('cdStyle', 'CD style')} keywords="cd disc case jewel case artwork xray glass classic gold amethyst frost outline chrome smoke rose gold filigree obsidian silver glacier ice kawaii pink serpent cyber neon marble magma lava thunderclouds black and white monochrome bw greyscale grayscale">
        <CdStylePicker value={s.cdStyle} onChange={(v) => set({ cdStyle: v })} />
        <PToggle label="Black and white CD" checked={s.cdMono} onChange={(v) => set({ cdMono: v })} />
        <p className={panelHint}>16 disc and case styles. <b>Classic</b> is the original look (your CD image printed on the disc in the white line-art case) and <b>X-ray Glass</b> the clear see-through disc in a glowing wireframe case. The other 14 are painted jewel cases with real tray texture, bevels, stickers and hubs: the six thunderclouds looks (gold, amethyst, frost, clear outline, chrome, smoke) and eight ornate cases (rose gold filigree, obsidian silver, glacier ice, pink kawaii, matte black serpent, cyber neon, Carrara marble, magma lava). Your CD image is printed on the disc that shows through each case and spins inside it; the spin, tilt, size and camera movement apply to all of them. Turn on <b>Black and white CD</b> to make the whole case and disc monochrome.</p>
      </PSection>

      {/* ---------------- CD image ---------------- */}
      {onSetCdImage && onClearCdImage && (
        <PSection group="background" title="CD image" testId="sirerokv2-cd-image" keywords="cd disc picture cover album photo spin">
          <CdImagePicker
            testId="sirerokv2-disc-picture"
            source={s.cdImageId ? 'own' : photoId ? 'photo' : 'default'}
            thumb={thumb}
            preparing={photosPreparing > 0}
            onPick={onSetCdImage}
            onClear={onClearCdImage}
            onRemoveFallback={!s.cdImageId && photoId && onRemovePhoto ? () => onRemovePhoto(photoId) : undefined}
          />
          <p className={panelHint}>The reference prints the album cover on the disc. Without a picture the disc shows the built-in red print.</p>
          <PToggle label="Black and white picture" checked={s.discMono} onChange={(v) => set({ discMono: v })} />
        </PSection>
      )}

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="sirerokv2-text" keywords="font roboto arial narrow liberation sans narrow condensed case tracking weight width apostrophe">
        <FacePicker
          id="sirerokv2-font"
          label="Font"
          value={s.font}
          options={EROK2_FONTS}
          userFonts={userFonts}
          onChange={(v) => set({ font: v })}
          onUploadFont={onUploadFont}
          hint="The reference text is a regular neo-grotesque (Roboto, bundled, at 92 % letter width)."
        />
        <Grid>
          {sl('fontWeight', 'Weight')}
          {sl('tracking', 'Letter spacing', '%')}
          {sl('squeeze', 'Letter width', '%')}
        </Grid>
        {tg('curly', 'Curly apostrophes (you’re)')}
        <PSeg<Erok2Case>
          label="Letter case"
          value={s.textCase}
          options={[
            ['asis', 'As written'],
            ['upper', 'CAPITALS'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- text block ---------------- */}
      <PSection group="layout" title="Text block & motion" testId="sirerokv2-layout" keywords="box size width height centre fit rows balanced short lines phrases pages max words on screen tilt 3d perspective roll swing rotate sway stretch stretchy taller grow reset snap back intensity speed">
        <p className={panelHint}>One lyric animation: the words appear one by one as they are sung (no fade). A long line is shown a short phrase at a time (at most “Max words on screen”, in at most “Max rows” rows of one or two words); each phrase clears the screen and starts big. The first word shows big and the block re-fits smaller as each word arrives, each with one clean cut (Word blur adds an optional soft blur). The text sits on a plane turned toward you on the left and swings and sways like your clip.</p>
        <PToggle label="Auto text stretch" checked={s.stretch} onChange={(v) => set({ stretch: v })} featureReset={featureReset('stretch')}>
          <p className={panelHint} data-testid="sirerokv2-stretch">Your clip’s stretch: a word lands at its normal height and then the text keeps growing taller (widths unchanged) for as long as that word is the newest one on screen; the moment the next word lands it snaps back to its normal height and starts growing again. <b>Intensity</b> is how much taller it gets before the next word lands (50 % = 1.5× taller, the clip’s measured peak); <b>Speed</b> is how quickly it gets there (100 % = full height exactly at the next landing).</p>
          <Grid>
            {sl('stretchIntensity', 'Intensity', '%')}
            {sl('stretchSpeed', 'Speed', '%')}
          </Grid>
          <PSeg<Erok2StretchScope>
            label="Stretches"
            value={s.stretchScope}
            options={[
              ['block', 'Whole block'],
              ['word', 'New word only'],
            ]}
            onChange={(v) => set({ stretchScope: v })}
          />
        </PToggle>
        <Grid>
          {sl('wordKick', 'Word blur on arrival', '%')}
          {sl('rowLen', 'Longest row', ' em', 1)}
          {sl('maxWords', 'Max words on screen')}
          {sl('maxRows', 'Max rows')}
          {sl('pitch', 'Row spacing', ' em', 2)}
          {sl('boxWidth', 'Box width', '%')}
          {sl('boxHeight', 'Box height', '%')}
          {sl('boxCenterX', 'Centre across', '%')}
          {sl('boxCenterY', 'Centre down', '%')}
          {sl('maxEm1', 'Single word size', '%')}
          {sl('maxEm', 'Multi-word size', '%')}
          {sl('persp', '3D turn', '%')}
          {sl('textRoll', 'Roll', '°', 1)}
          {sl('swing', 'Rotate-swing', '%')}
          {sl('swingSpeed', 'Swing speed', 'x', 2)}
          {sl('sway', 'Sideways sway', '%')}
        </Grid>
      </PSection>

      {/* ---------------- camera / CD / transitions ---------------- */}
      <PSection group="motion" title="CD movement, camera & transitions" testId="sirerokv2-motion" keywords="riri whole frame camera movement motion loop amplitude speed angle slack lag overshoot shake z shake depth lean zoom pulse beat kick seed spin disc cd tilt 3d turn sway size morph smear blur intro outro ring iris black wait reference">
        <PToggle label="Wobble movement v2 (whole video)" checked={s.frameCam} onChange={(v) => set({ frameCam: v })} featureReset={featureReset('frameCam')}>
          <p className={panelHint} data-testid="sirerokv2-framecam">The whole frame moves as one: text, CD, case, handle and bars. <b>Wobble movement v2</b> is the reference clip’s 3 s loop: it turns and sways the picture about the frame centre so the layout stays in place (zoom 95–104 %, roll ±2.3°, sway ±64 px, mean offset 0). <b>riri v1</b> is riri’s older 5.65 s zoom / roll / drift curve.</p>
          <PSeg<Erok2FrameCamVersion>
            label="Movement"
            value={s.frameCamVersion}
            options={[
              ['v2', 'Wobble v2'],
              ['v1', 'riri v1'],
            ]}
            onChange={(v) => set({ frameCamVersion: v })}
          />
          <Grid>
            {sl('frameCamStrength', 'Strength', '%')}
            {sl('frameCamSpeed', 'Speed', '%')}
          </Grid>
          <PToggle label="Glow on camera moves" checked={s.moveGlow} onChange={(v) => set({ moveGlow: v })} featureReset={featureReset('moveGlow')}>
            <p className={panelHint} data-testid="sirerokv2-moveglow">A bloom burst on camera moves (50 % = reference). Wobble movement v2 has no glow of its own, so it only blooms on the faster sways; riri v1 blooms on every move and settles on each hold. On the white flipped pages it becomes a soft dark halo, so the page never washes out.</p>
            <Grid>{sl('moveGlowStrength', 'Glow strength', '%')}</Grid>
          </PToggle>
        </PToggle>
        <PToggle label="CD movement (your motion clip)" checked={s.camOn} onChange={(v) => set({ camOn: v })} featureReset={featureReset('camera')}>
          <p className={panelHint} data-testid="sirerokv2-move-state">
            {erok2IsReferenceMove(s) ? 'Matches the reference movement exactly: ' : 'Changed from the reference movement. The reference: '}
            the case glides along one loop every 1.25 s (measured frame by frame on your clip), no zoom, no turn.
          </p>
          <div className="flex gap-1.5 flex-wrap">
            <button type="button" data-testid="sirerokv2-move-match" className={panelBtn} onClick={() => set(erok2MatchReferenceMove(s))}>
              <RotateCcw className="w-3 h-3" /> Match reference movement
            </button>
            <button type="button" className={panelBtn} onClick={() => set({ moveSeed: Math.floor(Math.random() * 99999) })}>
              <Shuffle className="w-3 h-3" /> New shake
            </button>
          </div>
          <Grid>
            {sl('camAmount', 'Amplitude', '%')}
            {sl('camSpeed', 'Speed', 'x', 2)}
            {sl('camStrength', 'Camera strength', '%')}
            {sl('moveAngle', 'Path angle', '°')}
            {sl('moveSlack', 'Slack (lag + overshoot)', '%')}
            {sl('shakeXY', 'XY shake', '%')}
            {sl('shakeZ', 'Z shake (depth)', '%')}
            {sl('lean', 'Lean into movement', '°', 1)}
            {sl('zoomPulse', 'Zoom pulse', '%')}
            {sl('beatReact', 'Beat kick', '%')}
            {sl('tiltSway', 'CD sway (3D)', '°', 1)}
            {sl('moveSeed', 'Shake seed')}
          </Grid>
        </PToggle>
        <Grid>
          {sl('spin', 'CD spin', '°/s')}
          {sl('cdSize', 'CD size', '%')}
          {sl('caseYaw', 'CD turn', '°', 1)}
          {sl('casePitch', 'CD lean', '°', 1)}
          {sl('introSec', 'Intro / outro', ' s', 2)}
        </Grid>
        <PToggle label="Black until the first lyric" checked={s.waitFirst} onChange={(v) => set({ waitFirst: v })} featureReset={featureReset('wait')}>
          <p className={panelHint} data-testid="sirerokv2-wait">Off by default: the CD, case, handle and bars are shown from the intro on. On: the frame stays black after the intro until the first lyric, then the scene cuts in with the first word.</p>
        </PToggle>
      </PSection>

      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title="Colours" testId="sirerokv2-colours" keywords="colour palette black white red accent text background">
        <Grid>
          <PColor label="Background" value={s.bg} onChange={(v) => set({ bg: v })} />
          <PColor label="Flipped background" value={s.bgAlt} onChange={(v) => set({ bgAlt: v })} />
          <PColor label="Text" value={s.ink} onChange={(v) => set({ ink: v })} />
          <PColor label="Text on flipped" value={s.inkAlt} onChange={(v) => set({ inkAlt: v })} />
        </Grid>
        <PSeg<Erok2BgFlip>
          label="Background flips to white"
          value={s.bgFlip}
          options={[
            ['off', 'Never'],
            ['line', 'Every other line'],
            ['word', 'Every word'],
            ['beat', 'On the beat'],
          ]}
          onChange={(v) => set({ bgFlip: v })}
        />
      </PSection>

      {/* ---------------- handle, bars, watermark ---------------- */}
      <PSection group="watermark" title="Handle & audio bars" testId="sirerokv2-watermark" keywords="handle sir.erok slab serif watermark audio bars waveform">
        <PToggle label="Show handle" checked={s.handleShow} onChange={(v) => set({ handleShow: v })} featureReset={featureReset('handle')}>
          <WatermarkTextField value={s.handleText} creator={creatorHandle(style)} ariaLabel="sir.erok v2 handle text" maxLength={64} onChange={(v) => set({ handleText: v })} />
          <Grid>{sl('handleSize', 'Handle size', '%')}</Grid>
          {tg('handleHideAt', 'Without the "@"')}
          <p className={panelHint}>The slab-serif handle above the jewel case; blank uses your creator handle.</p>
        </PToggle>
        <PToggle label="Audio bars under the case" checked={s.waveShow} onChange={(v) => set({ waveShow: v })} featureReset={featureReset('wave')}>
          <Grid>{sl('waveAmp', 'Bar height', '%')}</Grid>
        </PToggle>
        {/* the shared TikTok stamp (off until switched on) */}
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- advanced ---------------- */}
      <PSection group="advanced" testId="sirerokv2-advanced" keywords="seed random mix variation" defaultOpen={false}>
        <Grid>{sl('seed', 'Variation seed')}</Grid>
        <p className={panelHint}>The variation seed (kept for older saves).</p>
      </PSection>
    </div>
  );
};

export default SirErokV2Panel;
