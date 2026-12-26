/**
 * ilham v5 settings (Style tab). Every knob lives in `style.ilhamV5` (one Firestore field). Ranges
 * come from ILHAM_V5_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most). The Effects switches (styleEffects.ts) drive the same fields.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  ILHAM_V5_AUTO_MIN_GAP,
  ILHAM_V5_COMBOS,
  ILHAM_V5_FONTS,
  ILHAM_V5_SPEC,
  ilhamV5Colors,
  ilhamV5ResetToReference,
  ilhamV5Settings,
  type IlhamV5Case,
  type IlhamV5InvertBy,
  type IlhamV5Mark,
  type IlhamV5NumKey,
  type IlhamV5PopMode,
  type IlhamV5Reveal,
  type IlhamV5Settings,
  type IlhamV5SmearDir,
  type IlhamV5WarpTarget,
  type IlhamV5WmPos,
} from '../utils/ilhamV5Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle } from './styleControls';
import { FacePicker } from './FacePicker';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** Fractal warp (Effects section): lyrics only or the whole video. */
export const IlhamV5WarpOptions: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }> = ({ style, onUpdateStyle }) => {
  const s = ilhamV5Settings(style);
  return (
    <PSeg<IlhamV5WarpTarget>
      label="Warp"
      value={s.warpTarget}
      options={[
        ['text', 'Lyrics only'],
        ['video', 'Whole video'],
      ]}
      onChange={(v) => onUpdateStyle({ ilhamV5: { ...s, warpTarget: v } })}
    />
  );
};

export const IlhamV5Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ilhamV5Settings(style);
  const set = (patch: Partial<IlhamV5Settings>) => onUpdateStyle({ ilhamV5: { ...s, ...patch } });
  const cur = ilhamV5Colors(s);
  const custom = (patch: Partial<IlhamV5Settings>) => set({ ...cur, ...patch, combo: 'custom' });

  const sl = (k: IlhamV5NumKey, label: string, unit = '', digits?: number) => {
    const sp = ILHAM_V5_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<IlhamV5Settings>)} />;
  };
  const tg = (k: keyof IlhamV5Settings, label: string, children?: React.ReactNode) => (
    <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<IlhamV5Settings>)}>
      {children}
    </PToggle>
  );

  return (
    <div data-testid="ilhamv5-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colour combos (${ILHAM_V5_COMBOS.length})`} testId="ilhamv5-colours" keywords="palette combo black white text background tint">
        <PaletteGrid
          label="ilham v5 colour combos"
          items={[...ILHAM_V5_COMBOS.map((c) => ({ id: c.id, label: c.label, a: c.bg, b: c.text })), { id: 'custom', label: 'Custom', a: cur.bg, b: cur.text }]}
          value={s.combo}
          onPick={(id) => set({ combo: id })}
        />
        <p className={panelHint}>The words take the text colour. With no video the background is the background colour; with your video it can tint the video (Background tint below).</p>
        <Grid>
          <PColor label="Background" value={cur.bg} onChange={(v) => custom({ bg: v })} />
          <PColor label="Text" value={cur.text} onChange={(v) => custom({ text: v })} />
        </Grid>
      </PSection>

      {/* ---------------- type-in ---------------- */}
      <PSection group="motion" title="Type-in" order={5} testId="ilhamv5-type" keywords="smear smooth type in blur syllable dash reveal auto every word by line">
        <PSeg<IlhamV5Reveal>
          label="Lyrics appear"
          value={s.reveal}
          options={[
            ['auto', 'Auto'],
            ['word', 'Every word'],
            ['line', 'By line'],
          ]}
          onChange={(v) => set({ reveal: v })}
        />
        <p className={panelHint} data-testid="ilhamv5-reveal-hint">
          {s.reveal === 'word'
            ? 'Every word (and syllable) types in on its own beat.'
            : s.reveal === 'line'
              ? 'The whole line appears at once, with the same smear and small / big pop.'
              : `Auto picks per line: word by word when the line has its own word timings and its words are at least ${ILHAM_V5_AUTO_MIN_GAP.toFixed(2)} s apart (on average, the middle gap); otherwise the whole line appears at once (only the line was timed, or it is sung too fast to read word by word).`}
        </p>
        {tg(
          'typeOn',
          'Smooth type-in (smear)',
          <>
            <Grid>
              {sl('typeSec', 'Smear time', ' s', 3)}
              {sl('typePre', 'Smear before next word', ' s', 3)}
              {sl('typeSmear', 'New word smear', '%')}
              {sl('lineSmear', 'Line smear', '%')}
              {sl('typeFade', 'New word fade', '%')}
            </Grid>
            <PSeg<IlhamV5SmearDir>
              label="Smear direction"
              value={s.smearDir}
              options={[
                ['horizontal', 'Sideways'],
                ['vertical', 'Up / down'],
                ['mixed', 'Mixed'],
              ]}
              onChange={(v) => set({ smearDir: v })}
            />
          </>
        )}
        {tg(
          'syllables',
          'Type syllable by syllable',
          <>
          <Grid>
            {sl('syllableMinLetters', 'Words from (letters)')}
            {sl('syllableMinSec', 'Sung at least', ' s', 2)}
          </Grid>
          <PSeg<IlhamV5Mark>
            label="After a part-sung word"
            value={s.syllableMark}
            options={[
              ['dash', '–'],
              ['hyphen', '-'],
              ['tilde', '~'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ syllableMark: v })}
          />
          </>
        )}
        <p className={panelHint}>Each new word (or syllable, like "in–" then "inside") smears in for about a frame, the words already there smear a little, then everything is sharp.</p>
      </PSection>

      {/* ---------------- small then big ---------------- */}
      <PSection group="motion" title="Small then big" order={6} testId="ilhamv5-pop" keywords="pop scale bigger small big pulse size">
        <PSeg<IlhamV5PopMode>
          label="Size on every word"
          value={s.popMode}
          options={[
            ['alternate', 'Small then big'],
            ['pop', 'Pop & settle'],
            ['off', 'Off'],
          ]}
          onChange={(v) => set({ popMode: v })}
        />
        {s.popMode !== 'off' && (
          <Grid>
            {sl('popScale', 'Big size', '%')}
            {sl('popSec', s.popMode === 'pop' ? 'Settle time' : 'Change time', ' s', 2)}
          </Grid>
        )}
        {s.popMode === 'alternate' && tg('startBig', 'First word of a line is big')}
        <p className={panelHint}>Small then big: the whole line switches between its small size and the big size on every word or syllable (reference 119 %). Pop & settle: every step lands big and eases back.</p>
      </PSection>

      {/* ---------------- first word stretch ---------------- */}
      <PSection group="motion" title="First word stretch" order={7} testId="ilhamv5-stretch" keywords="stretch tall first word intro">
        {tg(
          'stretchOn',
          'First word of a line lands stretched',
          <>
            <Grid>
              {sl('stretchX', 'Intensity X (width)', '×', 2)}
              {sl('stretchY', 'Intensity Y (height)', '×', 2)}
              {sl('stretchSmooth', 'Smoothness', '%')}
            </Grid>
            <p className={panelHint}>Intensity is how wide (X) and how tall (Y) the first word lands: 1× = no change, the reference is 1× wide and 3.4× tall. Smoothness is how slowly and softly it settles back: low snaps back (the reference is 25 %), high eases back over about half a second.</p>
          </>
        )}
      </PSection>

      {/* ---------------- line change ---------------- */}
      <PSection group="motion" title="Line change" order={8} testId="ilhamv5-exit" keywords="exit smear fade hold out">
        {tg(
          'exitOn',
          'Old line smears out',
          <Grid>
            {sl('exitSec', 'Smear-out time', ' s', 3)}
            {sl('exitSmear', 'Smear-out length', '%')}
          </Grid>
        )}
        <Grid>
          {sl('holdSec', 'Stay after last word', ' s', 1)}
          {sl('fadeOutSec', 'Fade out', ' s', 2)}
        </Grid>
        <p className={panelHint}>A line with the next one right behind it smears out; otherwise it stays a moment after its last word, then fades.</p>
      </PSection>

      {/* ---------------- auto invert ---------------- */}
      <PSection group="effects" title="Auto invert" order={9} testId="ilhamv5-invert" keywords="invert swap negative reverse light dark background video colours word syllable finisher">
        {tg('autoInvert', 'Auto invert on every word')}
        {s.autoInvert && (
          <PSeg<IlhamV5InvertBy>
            label="Invert by"
            value={s.invertBy}
            options={[
              ['word', 'Word'],
              ['line', 'Line'],
            ]}
            onChange={(v) => set({ invertBy: v })}
          />
        )}
        <p className={panelHint} data-testid="ilhamv5-invert-hint">
          {s.invertBy === 'word'
            ? 'Every word swaps everything to its negative — background and video go light, the words, glow, shadow and watermark go dark — then back on the next word. Each syllable as it types in and each word-finisher step swaps too. The first word stays normal.'
            : 'Every line swaps everything to its negative — background and video go light, the words, glow, shadow and watermark go dark — then back on the next line. The first line stays normal.'}
        </p>
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="ilhamv5-text" keywords="font arial narrow upload case">
        <FacePicker id="ilhamv5-font" label="Font" value={s.font} options={ILHAM_V5_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="Arial Narrow when this device has it; the bundled Liberation Sans Narrow otherwise. Upload your own Arial Narrow for the exact font." />
        <PSeg<IlhamV5Case>
          label="Letter case"
          value={s.textCase}
          options={[
            ['lower', 'lower case'],
            ['asis', 'As written'],
            ['upper', 'CAPITALS'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <Grid>
          {sl('glow', 'Glow', '%')}
          {sl('glowSize', 'Glow size', '%')}
          {sl('shadow', 'Shadow', '%')}
        </Grid>
        {tg('curlyQuotes', 'Curly apostrophes (i’m, won’t)')}
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" testId="ilhamv5-layout" keywords="size width spacing rows wrap position">
        <Grid>
          {sl('textSize', 'Text size', '%')}
          {sl('letterWidth', 'Letter width', '%')}
          {sl('letterSpacing', 'Letter spacing', '%')}
          {sl('lineGap', 'Row spacing', '%')}
          {sl('rowWidth', 'Row width before wrap', '%')}
          {sl('maxRows', 'Most rows (1-5)')}
          {sl('maxWords', 'Most words per line')}
          {sl('textX', 'Across', '%')}
          {sl('textY', 'Height on screen', '%')}
        </Grid>
        <p className={panelHint}>Lines wrap into balanced rows ("i hate to / see you cry"). Most rows is a maximum: each line takes only the rows its length needs (a short line stays on one row); past the maximum the rows widen, then the text gets smaller. Longer lines are cut into parts (Most words per line).</p>
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" testId="ilhamv5-background" keywords="video photo dim grey desaturate tint blur vignette">
        <Grid>
          {sl('bgDim', 'Darken video', '%')}
          {sl('bgDesat', 'Grey video', '%')}
          {sl('bgTint', 'Background tint', '%')}
          {sl('bgBlur', 'Soften video', ' px', 1)}
          {sl('vignette', 'Vignette', '%')}
        </Grid>
        {tg('clipFade', 'Export fades to black at the end')}
        <p className={panelHint}>Your imported video (or background photo) plays behind the words; without one the background is the combo colour.</p>
        <button type="button" className={panelBtn} onClick={() => set(ilhamV5ResetToReference(s))}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="ilhamv5-watermark">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="ilham v5 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<IlhamV5WmPos>
            label="Position"
            value={s.wmPos}
            options={[
              ['bottom', 'Bottom centre'],
              ['lyrics', 'Near the lyrics'],
            ]}
            onChange={(v) => set({ wmPos: v })}
          />
          {s.wmPos === 'bottom' ? (
            <>
              <Grid>
                {sl('wmSize', 'Size', '%')}
                {sl('wmOpacity', 'Opacity', '%')}
                {sl('wmY', 'Height on screen', '%', 1)}
              </Grid>
              <p className={panelHint}>Small, at the bottom centre, in the text colour (the reference).</p>
            </>
          ) : (
            <>
              <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
              <p className={panelHint}>The TikTok glass stamp with your @handle, right next to the line on screen and moving with it. Shows: Always, or Every N lines to put it on every Nth line only.</p>
            </>
          )}
        </PToggle>
      </PSection>
    </div>
  );
};

export default IlhamV5Panel;
