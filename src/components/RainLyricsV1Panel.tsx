/**
 * rain lyrics v1 settings (Style tab). Every knob lives in `style.rainLyricsV1` (one Firestore field).
 * Ranges come from RAIN_LYRICS_V1_SPEC so the panel and the clamping agree. Every effect switch shows
 * its full settings beneath it when on. Laid out for a 360-390 px phone.
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  RAIN_BADGE_STYLES,
  RAIN_BIG_FONTS,
  RAIN_BIG_STYLES,
  RAIN_CUT_SHAPES,
  RAIN_EFFECTS,
  RAIN_EFFECT_LABELS,
  RAIN_GIANT_SOURCES,
  RAIN_LAYERED_STYLES,
  RAIN_LINE_ACTIVES,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_LYRICS_V1_SPEC,
  RAIN_PALETTES,
  RAIN_RANDOM_FONTS,
  RAIN_SCRIPT_FONTS,
  RAIN_SMALL_FONTS,
  RAIN_TEXT_ALIGNS,
  RAIN_TEXT_FONTS,
  rainColors,
  rainLyricsV1Settings,
  rainResetToReference,
  type RainBadgeStyle,
  type RainBigStyle,
  type RainCutShape,
  type RainExit,
  type RainGiantSource,
  type RainLayeredStyle,
  type RainLineActive,
  type RainLyricsV1Settings,
  type RainNumKey,
  type RainOnly,
  type RainScriptFont,
  type RainTextAlign,
  type RainWarpTarget,
  type RainWm2Place,
  type RainWmMode,
  type RainWmPlace,
} from '../utils/rainLyricsV1Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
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
  type WeightKey = 'wRandom' | 'wBig' | 'wCircle' | 'wBars' | 'wLine' | 'wStack' | 'wOutline' | 'wLayered' | 'wBadge' | 'wSplit' | 'wEcho';
  const weightKeys: WeightKey[] = ['wRandom', 'wBig', 'wCircle', 'wBars', 'wLine', 'wStack', 'wOutline', 'wLayered', 'wBadge', 'wSplit', 'wEcho'];
  const weightSwitch = (k: WeightKey, label: string, children: React.ReactNode) => {
    const on = s[k] > 0;
    const others = weightKeys.filter((x) => x !== k && s[x] > 0).length;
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
      <PSection group="background" title="Cloud" testId="rainlyricsv1-cloud" keywords="cloud texture drift rain grey swirl noise">
        <PToggle label="Cloud texture on the light background" checked={s.cloudOn} onChange={(v) => set({ cloudOn: v })}>
          <Grid>
            {sl('cloudScale', 'Cloud size', '%')}
            {sl('cloudDrift', 'Drift', '%')}
            {sl('cloudContrast', 'Contrast', '%')}
          </Grid>
          <PToggle label="Cloud swirl" checked={s.warpOn} onChange={(v) => set({ warpOn: v })}>
            <Grid>
              {sl('warpStrength', 'Strength', '%')}
              {sl('warpSpeed', 'Speed', '%')}
              {sl('warpScale', 'Scale', '%')}
            </Grid>
            <p className={panelHint}>Folds and sways the clouds with slowly moving noise (like the reference). Light on the phone: drawn on a small grid. The real Fractal warp on the lyrics is in Effects &gt; Fractal warp.</p>
          </PToggle>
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
              {sl('randomDrift', 'Slide', '%')}
              {sl('randomFollow', 'Glide to centre', '%')}
              {s.randomFollow > 0 && sl('randomGlideSec', 'Glide time', ' s', 2)}
            </Grid>
            <PToggle label="Two rows (split in half)" checked={s.randomTwoRows} onChange={(v) => set({ randomTwoRows: v })} />
            <span className="text-[11px] text-[var(--text-muted)]">Leaves by</span>
            <PSeg<RainExit>
              label="Random words exit"
              value={s.randomExit}
              options={[
                ['auto', 'Mix'],
                ['zoom', 'Zoom'],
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
              {sl('bigBold', 'Extra weight', '%')}
              {sl('fadeSec', 'Last word dissolves', ' s', 2)}
              {sl('fadeZoom', 'Grows while it dissolves', '%')}
            </Grid>
            <PToggle label="Word pop (first word of a line)" checked={s.popOn} onChange={(v) => set({ popOn: v })}>
              <Grid>
                {sl('popFrom', 'Starts at', '%')}
                {sl('popSec', 'Pop time', ' s', 2)}
              </Grid>
            </PToggle>
            <PToggle label="Stretch up (after the bars)" checked={s.stretchOn} onChange={(v) => set({ stretchOn: v })}>
              <Grid>
                {sl('stretchFrom', 'Starts at height', '%')}
                {sl('stretchSec', 'Stretch time', ' s', 2)}
              </Grid>
            </PToggle>
            <PToggle label="Scales down (after the circle)" checked={s.scaleDownOn} onChange={(v) => set({ scaleDownOn: v })}>
              <Grid>
                {sl('scaleDownFrom', 'Comes in at', '%')}
                {sl('scaleDownSec', 'Scale time', ' s', 2)}
              </Grid>
            </PToggle>
            <span className="text-[11px] text-[var(--text-muted)]">Big word look</span>
            <select aria-label="Big word look" value={s.bigStyle} onChange={(e) => set({ bigStyle: e.target.value as RainBigStyle })} className={selectCls}>
              {RAIN_BIG_STYLES.map((v) => (
                <option key={v} value={v}>
                  {v === 'solid' ? 'Solid' : v === 'outline' ? 'Outline + fill' : v === 'ghost' ? 'Ghost' : v === 'extrude' ? '3D extrude' : v === 'script' ? 'Script overlay' : 'Layered (ghost + script)'}
                </option>
              ))}
            </select>
            <Grid>
              {s.bigStyle === 'outline' && sl('bigOutline', 'Outline width', '%', 1)}
              {s.bigStyle === 'extrude' && sl('bigExtrude', 'Extrude depth', '%', 1)}
              {(s.bigStyle === 'ghost' || s.bigStyle === 'layered') && sl('bigGhostAlpha', 'Ghost opacity', '%')}
            </Grid>
            <PToggle label="Fill outlined words as the line sings" checked={s.bigFill} onChange={(v) => set({ bigFill: v })} />
            <PToggle label="Script duplicate" checked={s.bigScript || s.bigStyle === 'script' || s.bigStyle === 'layered'} onChange={(v) => set({ bigScript: v })}>
              <Grid>{sl('bigScriptScale', 'Script size', '%')}</Grid>
            </PToggle>
            <PToggle label="Stutter on entry" checked={s.bigStutter} onChange={(v) => set({ bigStutter: v })}>
              <Grid>
                {sl('bigStutterCount', 'Beats')}
                {sl('bigStutterRate', 'Beats per second', '/s', 1)}
              </Grid>
              <PToggle label="Flip colours on beats" checked={s.bigStutterInvert} onChange={(v) => set({ bigStutterInvert: v })} />
            </PToggle>
          </>
        )}
        {weightSwitch(
          'wCircle',
          'Growing circle',
          <Grid>
            {sl('circleStart', 'First size', '%')}
            {sl('circleEnd', 'Size at line end', '%')}
          </Grid>
        )}
        {weightSwitch(
          'wBars',
          'Invert bars',
          <Grid>
            {sl('barMin', 'Thinnest', '%')}
            {sl('barMax', 'Widest', '%')}
            {sl('barGlideSec', 'Band glide', ' s', 2)}
            {sl('barTilt', 'Tilt', '°', 1)}
            {sl('barFadeSec', 'Dissolve', ' s', 2)}
          </Grid>
        )}
        {weightSwitch(
          'wLine',
          'Inline build line',
          <>
            <FacePicker id="rainlyricsv1-line-font" label="Inline line font" value={s.lineFont} options={RAIN_TEXT_FONTS} userFonts={userFonts} onChange={(v) => set({ lineFont: v })} onUploadFont={onUploadFont} />
            <Grid>
              {sl('lineSize', 'Size', '%', 1)}
              {sl('lineTracking', 'Letter spacing', ' em', 2)}
              {sl('linePast', 'Sung words opacity', '%')}
              {sl('lineActiveScale', 'Active word pop', '%')}
              {sl('lineMaxW', 'Widest', '%')}
              {sl('lineSpace', 'Word gap', ' em', 2)}
            </Grid>
            <PSeg<RainLineActive>
              label="Active word"
              value={s.lineActive}
              options={[
                ['full', 'Full ink'],
                ['accent', 'Accent colour'],
                ['pill', 'Inverted pill'],
              ]}
              onChange={(v) => set({ lineActive: v })}
            />
            <PSeg<RainTextAlign>
              label="Alignment"
              value={s.lineAlign}
              options={[
                ['center', 'Centre'],
                ['left', 'Left'],
                ['right', 'Right'],
              ]}
              onChange={(v) => set({ lineAlign: v })}
            />
            <PToggle label="Uppercase" checked={s.lineUppercase} onChange={(v) => set({ lineUppercase: v })} />
          </>
        )}
        {weightSwitch(
          'wStack',
          'Stacked accent words',
          <>
            <FacePicker id="rainlyricsv1-stack-font" label="Stack font" value={s.stackFont} options={RAIN_TEXT_FONTS} userFonts={userFonts} onChange={(v) => set({ stackFont: v })} onUploadFont={onUploadFont} />
            <Grid>
              {sl('stackSize', 'Word size', '%', 1)}
              {sl('stackWords', 'Words per row')}
              {sl('stackRowGap', 'Row gap', '%')}
              {sl('stackPast', 'Sung rows opacity', '%')}
              {sl('stackActiveScale', 'Active word pop', '%')}
              {sl('stackMaxW', 'Widest', '%')}
            </Grid>
            <PToggle label="Accent colours on rows" checked={s.stackAccent} onChange={(v) => set({ stackAccent: v })} />
            <PToggle label="Uppercase" checked={s.stackUppercase} onChange={(v) => set({ stackUppercase: v })} />
          </>
        )}
        {weightSwitch(
          'wOutline',
          'Giant outline + fill',
          <>
            <Grid>
              {sl('outlineSize', 'Giant word height', '%')}
              {sl('outlineMaxW', 'Widest', '%')}
              {sl('outlineWidth', 'Outline width', '%', 1)}
              {sl('outlineAlpha', 'Outline opacity', '%')}
              {sl('outlineFillAlpha', 'Fill opacity', '%')}
            </Grid>
            <PToggle label="Fill the word as the line sings" checked={s.outlineFill} onChange={(v) => set({ outlineFill: v })} />
            <PToggle label="Invert inline words over the filled word" checked={s.outlineCross} onChange={(v) => set({ outlineCross: v })} />
          </>
        )}
        {weightSwitch(
          'wLayered',
          'Giant word + script',
          <>
            <select aria-label="Giant word style" value={s.layeredStyle} onChange={(e) => set({ layeredStyle: e.target.value as RainLayeredStyle })} className={selectCls}>
              {RAIN_LAYERED_STYLES.map((v) => (
                <option key={v} value={v}>
                  {v === 'solid' ? 'Solid' : v === 'ghost' ? 'Ghost' : v === 'outline' ? 'Outline' : '3D extrude'}
                </option>
              ))}
            </select>
            <Grid>
              {sl('layeredSize', 'Giant word height', '%')}
              {sl('layeredMaxW', 'Widest', '%')}
              {(s.layeredStyle === 'ghost' || s.layeredStyle === 'solid') && sl('layeredGhostAlpha', 'Ghost opacity', '%')}
              {s.layeredStyle === 'extrude' && sl('layeredExtrude', 'Extrude depth', '%', 1)}
              {s.layeredScript && sl('layeredScriptScale', 'Script size', '%')}
              {s.layeredScript && sl('layeredScriptX', 'Script X', '%')}
              {s.layeredScript && sl('layeredScriptY', 'Script Y', '%')}
            </Grid>
            <PToggle label="Script overlay" checked={s.layeredScript} onChange={(v) => set({ layeredScript: v })} />
            <PToggle label="Uppercase giant word" checked={s.layeredUppercase} onChange={(v) => set({ layeredUppercase: v })} />
            <PToggle label="Inline line on top" checked={s.layeredLine} onChange={(v) => set({ layeredLine: v })} />
          </>
        )}
        {weightSwitch(
          'wBadge',
          'Circular badge',
          <>
            <select aria-label="Badge style" value={s.badgeStyle} onChange={(e) => set({ badgeStyle: e.target.value as RainBadgeStyle })} className={selectCls}>
              {RAIN_BADGE_STYLES.map((v) => (
                <option key={v} value={v}>
                  {v === 'solid' ? 'Solid disc' : v === 'ring' ? 'Thick ring' : 'Thin outline'}
                </option>
              ))}
            </select>
            <FacePicker id="rainlyricsv1-badge-font" label="Badge font" value={s.badgeFont} options={RAIN_TEXT_FONTS} userFonts={userFonts} onChange={(v) => set({ badgeFont: v })} onUploadFont={onUploadFont} />
            <Grid>
              {sl('badgeSize', 'Badge diameter', '%')}
              {sl('badgeInside', 'Inside text size', '%')}
              {s.badgeArc && sl('badgeArcSize', 'Arc text size', '%')}
              {s.badgeArc && sl('badgeArcSpan', 'Arc span', '°')}
              {sl('badgeSpin', 'Spin', '°/s')}
            </Grid>
            <PToggle label="Curved text around the badge" checked={s.badgeArc} onChange={(v) => set({ badgeArc: v })} />
            <PToggle label="Stack inside words" checked={s.badgeStack} onChange={(v) => set({ badgeStack: v })} />
          </>
        )}
        {weightSwitch(
          'wSplit',
          'Split screen',
          <>
            <FacePicker id="rainlyricsv1-split-font" label="Split text font" value={s.splitFont} options={RAIN_TEXT_FONTS} userFonts={userFonts} onChange={(v) => set({ splitFont: v })} onUploadFont={onUploadFont} />
            <Grid>
              {sl('splitSize', 'Text size', '%', 1)}
              {sl('splitPos', 'Split height', '%')}
              {sl('splitAngle', 'Tilt', '°', 1)}
              {sl('splitWave', 'Wave', '%', 1)}
              {sl('splitPast', 'Sung words opacity', '%')}
              {sl('splitActiveScale', 'Active word pop', '%')}
            </Grid>
            <PToggle label="Swap top and bottom colours" checked={s.splitSwap} onChange={(v) => set({ splitSwap: v })} />
            <PToggle label="Accent active word" checked={s.splitAccent} onChange={(v) => set({ splitAccent: v })} />
            <PToggle label="Uppercase" checked={s.splitUppercase} onChange={(v) => set({ splitUppercase: v })} />
          </>
        )}
        {weightSwitch(
          'wEcho',
          'Top / bottom echo bars',
          <>
            <FacePicker id="rainlyricsv1-echo-font" label="Echo text font" value={s.echoFont} options={RAIN_TEXT_FONTS} userFonts={userFonts} onChange={(v) => set({ echoFont: v })} onUploadFont={onUploadFont} />
            <Grid>
              {sl('echoSize', 'Text size', '%', 1)}
              {sl('echoBand', 'Dark band height', '%')}
              {sl('echoGap', 'Gap from band', '%', 1)}
              {sl('echoPast', 'Sung words opacity', '%')}
            </Grid>
            <PToggle label="Accent active word" checked={s.echoAccent} onChange={(v) => set({ echoAccent: v })} />
            <PToggle label="Uppercase" checked={s.echoUppercase} onChange={(v) => set({ echoUppercase: v })} />
            <PToggle label="Mirror bottom line" checked={s.echoMirror} onChange={(v) => set({ echoMirror: v })} />
          </>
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
      <PSection group="effects" title="Look & transitions" order={11} testId="rainlyricsv1-look" keywords="accent script distress cutout star transition">
          <Grid>
            <PColor label="Accent 1 (gold)" value={s.accent1} onChange={(v) => set({ accent1: v })} />
            <PColor label="Accent 2 (pink)" value={s.accent2} onChange={(v) => set({ accent2: v })} />
          </Grid>
          <PSeg<RainScriptFont>
            label="Script font"
            value={s.scriptFont}
            options={RAIN_SCRIPT_FONTS.map((f) => [f, f === 'allison' ? 'Allison' : 'Berkshire Swash'] as [RainScriptFont, string])}
            onChange={(v) => set({ scriptFont: v })}
          />
          <Grid>
            {sl('distress', 'Distress texture', '%')}
            {sl('distressScale', 'Distress size', '%')}
          </Grid>
          <PSeg<RainGiantSource>
            label="Giant word"
            value={s.giantSource}
            options={RAIN_GIANT_SOURCES.map((v) => [v, v === 'longest' ? 'Longest word' : v === 'first' ? 'First word' : 'Whole line'] as [RainGiantSource, string])}
            onChange={(v) => set({ giantSource: v })}
          />
          <PSeg<RainCutShape>
            label="Cutout transition shape"
            value={s.cutShape}
            options={RAIN_CUT_SHAPES.map((v) => [v, v === 'none' ? 'Off' : v[0].toUpperCase() + v.slice(1)] as [RainCutShape, string])}
            onChange={(v) => set({ cutShape: v })}
          />
          {s.cutShape !== 'none' && (
            <Grid>
              {sl('cutSec', 'Cut time', ' s', 2)}
              {sl('cutSpin', 'Cut rotation', '°')}
            </Grid>
          )}
          {s.cutShape !== 'none' && <PToggle label="Cut into light gaps too" checked={s.cutGaps} onChange={(v) => set({ cutGaps: v })} />}
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="rainlyricsv1-watermark" keywords="watermark v1 v2 v3 tiktok handle gaps follow">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="rain lyrics v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<RainWmMode>
            label="Watermark style"
            value={s.wmMode}
            options={[
              ['v1', 'Watermark v1'],
              ['v2', 'Watermark v2'],
              ['v3', 'Watermark v3'],
            ]}
            onChange={(v) =>
              // v3 = the TikTok stamp: picking it turns the stamp on and makes it take v1's spot
              onUpdateStyle({
                rainLyricsV1: { ...s, wmMode: v },
                tiktokWm: { ...(style.tiktokWm ?? {}), enabled: true, ...(v === 'v3' ? { place: 'follow' as const } : {}) },
              })
            }
          />
          {s.wmMode === 'v1' && (
            <PSeg<RainWmPlace>
              label="Where it sits"
              value={s.wmPlace}
              options={[
                ['jump', 'Jumps'],
                ['end', 'End'],
                ['centre', 'Centre'],
                ['start', 'Start'],
                ['random', 'Random'],
                ['gaps', 'Gaps'],
              ]}
              onChange={(v) => set({ wmPlace: v })}
            />
          )}
          {s.wmMode === 'v2' && (
            <PSeg<RainWm2Place>
              label="Watermark v2 placement"
              value={s.wm2Place}
              options={[
                ['reference', 'Reference spot'],
                ['random', 'Random spots'],
              ]}
              onChange={(v) => set({ wm2Place: v })}
            />
          )}
          <Grid>
            {s.wmMode !== 'v3' && sl('wmSize', 'Size', '%')}
            {/* v3 has its own "Every N lines" (in the stamp's Shows), which takes this value over */}
            {s.wmMode !== 'v3' && !(s.wmMode !== 'v2' && s.wmPlace === 'gaps') && sl('wmEvery', 'On every Nth line')}
          </Grid>
          {s.wmMode === 'v3' && <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />}
          <p className={panelHint}>
            v1 = your handle next to the words, moving, growing and gliding with them every frame (Jumps = under the end of one line, under the start of the next; Gaps = alone in the middle between lines, the old look). v2 = the handle on a band cut through the letters. v3 = the TikTok stamp: it always sits tightly under the middle of the lyrics with a small constant gap, and moves to the centre of the frame when no words are on screen.
          </p>
        </PToggle>
        <PToggle label="Paw print" checked={s.pawShow} onChange={(v) => set({ pawShow: v })}>
          <Grid>{sl('pawSize', 'Size', '%')}</Grid>
        </PToggle>
      </PSection>
    </div>
  );
};

/**
 * rain lyrics v1's own options inside the app's Fractal warp section (Effects): what the warp bends
 * (the lyrics only or the whole video) and whether the watermark bends with it.
 */
export function RainWarpOptions({ style, onUpdateStyle }: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const s = rainLyricsV1Settings(style);
  const set = (patch: Partial<RainLyricsV1Settings>) => onUpdateStyle({ rainLyricsV1: { ...s, ...patch } });
  return (
    <div className="space-y-2" data-testid="rainlyricsv1-warp-options">
      <PSeg<RainWarpTarget>
        label="Warp"
        value={s.fxTarget}
        options={[
          ['text', 'Text only'],
          ['video', 'Whole video'],
        ]}
        onChange={(v) => set({ fxTarget: v })}
      />
      <PToggle label="Warp the watermark too" checked={s.fxWarpWm} onChange={(v) => set({ fxWarpWm: v })} />
    </div>
  );
}

export default RainLyricsV1Panel;
