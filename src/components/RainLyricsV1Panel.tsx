/**
 * rain lyrics v1 settings (Style tab). Every knob lives in `style.rainLyricsV1` (one Firestore field).
 * Ranges come from RAIN_LYRICS_V1_SPEC so the panel and the clamping agree. Laid out for a 360-390 px phone.
 *
 * Kept short on purpose (2026-12-26, the user: "make the settings easier and more simple, there's too
 * much"): the effect mix is a row of chips (tap to add / remove an effect), one effect's settings open
 * only when it is picked in "Adjust an effect", "How often" is Rare / Normal / Often, and the fine knobs
 * (outline weight, tilt, dim level, band height, fade time, cloud, custom colours ...) sit in closed
 * "Advanced" groups. No value is reset by hiding it: a saved project keeps everything it had.
 */
import React, { useState } from 'react';
import {
  AlignJustify,
  Bold,
  CaseUpper,
  ChevronDown,
  Circle,
  Footprints,
  Highlighter,
  Image as ImageIcon,
  Layers,
  PenLine,
  RectangleHorizontal,
  RotateCcw,
  Shuffle,
  Square,
  Type,
  X,
} from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  RAIN_BIG_FONTS,
  RAIN_EFFECTS,
  RAIN_EFFECT_LABELS,
  RAIN_LYRICS_V1_SPEC,
  RAIN_OFTEN_WEIGHT,
  RAIN_PALETTES,
  RAIN_RANDOM_FONTS,
  RAIN_SCRIPT_FONTS,
  RAIN_SERIF_FONTS,
  RAIN_SMALL_FONTS,
  rainColors,
  rainLyricsV1Settings,
  rainMixEffects,
  rainMixToggle,
  rainOftenOf,
  rainResetToReference,
  type RainEffect,
  type RainExit,
  type RainLyricsV1Settings,
  type RainNumKey,
  type RainOften,
  type RainOnly,
  type RainWeightKey,
  type RainScriptFont,
  type RainSerifFont,
  type RainSwapMode,
  type RainWarpTarget,
  type RainWm2Place,
  type RainWmMode,
  type RainWmPlace,
} from '../utils/rainLyricsV1Style';
import { RAIN_BASIC_HINTS, isRainBasic } from '../utils/rainBasic';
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

/** Short chip names and icons of the effects (the full names are in the "Adjust an effect" list). */
export const RAIN_CHIP: Record<RainEffect, { label: string; Icon: React.ComponentType<{ className?: string }> }> = {
  random: { label: 'Random words', Icon: Shuffle },
  big: { label: 'Big words', Icon: Bold },
  circle: { label: 'Circle', Icon: Circle },
  bars: { label: 'Invert bars', Icon: AlignJustify },
  build: { label: 'Word build', Icon: Type },
  highlight: { label: 'Highlight', Icon: Highlighter },
  fade: { label: 'Fade-in', Icon: Layers },
  script: { label: 'Script', Icon: PenLine },
  outline: { label: 'Outline', Icon: Square },
  backdrop: { label: 'Backdrop', Icon: ImageIcon },
  oneword: { label: 'One word', Icon: CaseUpper },
  walk: { label: 'Word walk', Icon: Footprints },
  band: { label: 'Band', Icon: RectangleHorizontal },
};

/** Each effect's "How often" weight (the chips put it at its default or 0; Rare / Normal / Often set it). */
const WEIGHT_OF: Record<RainEffect, RainWeightKey> = {
  random: 'wRandom',
  big: 'wBig',
  circle: 'wCircle',
  bars: 'wBars',
  build: 'wBuild',
  highlight: 'wHighlight',
  fade: 'wFade',
  script: 'wScript',
  outline: 'wOutline',
  backdrop: 'wBackdrop',
  oneword: 'wOneWord',
  walk: 'wWalk',
  band: 'wBand',
};

const EFFECT_HINTS: Record<RainEffect, string> = {
  random: 'Words of mixed sizes land one by one in a loose cluster.',
  big: 'One huge capital word at a time.',
  circle: 'A circle grows behind the line as it is sung.',
  bars: 'A band cuts across the words, inverting their colours.',
  ...RAIN_BASIC_HINTS,
};

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const capCls = 'text-[11px] text-[var(--text-muted)]';
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** A closed-by-default group of the finer settings (always mounted, so search still finds them). */
function Advanced(p: { children: React.ReactNode; label?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={p.testId} className="rounded-md border border-[var(--border-subtle)]/70">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full min-h-9 px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] text-[var(--text-secondary)]">
        <span>{p.label ?? 'Advanced'}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
      </button>
      <div hidden={!open} className="px-2.5 pb-2.5 space-y-3">
        {p.children}
      </div>
    </div>
  );
}

/** The effect chips: tap to put an effect in the mix or take it out (one always stays). */
export function RainMixChips(p: { s: RainLyricsV1Settings; onToggle: (e: RainEffect) => void }) {
  const on = new Set(rainMixEffects(p.s));
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Effects in the mix" data-testid="rain-mix-chips">
      {RAIN_EFFECTS.map((e) => {
        const { label, Icon } = RAIN_CHIP[e];
        const active = on.has(e);
        return (
          <button
            key={e}
            type="button"
            aria-pressed={active}
            data-testid={`rain-mix-chip-${e}`}
            onClick={() => p.onToggle(e)}
            className={`h-8 pl-2 pr-2.5 rounded-full border inline-flex items-center gap-1.5 text-[11px] transition-colors ${
              active ? 'bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--text-primary)] font-medium' : 'bg-transparent border-dashed border-[var(--border-strong)] text-[var(--text-muted)] opacity-70'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

export const RainLyricsV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = rainLyricsV1Settings(style);
  const set = (patch: Partial<RainLyricsV1Settings>) => onUpdateStyle({ rainLyricsV1: { ...s, ...patch } });
  const cur = rainColors(s);
  const custom = (patch: Partial<RainLyricsV1Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const [tune, setTune] = useState<RainEffect | ''>('');
  const mix = rainMixEffects(s);
  const tuned = tune && mix.includes(tune) ? tune : '';
  const sl = (k: RainNumKey, label: string, unit = '', digits?: number) => {
    const sp = RAIN_LYRICS_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<RainLyricsV1Settings>)} />;
  };
  const fontSelect = <T extends string>(label: string, value: T, list: ReadonlyArray<{ id: string; label: string }>, onPick: (v: T) => void) => (
    <label className="flex flex-col gap-1">
      <span className={capCls}>{label}</span>
      <select aria-label={label} className={selectCls} value={value} onChange={(ev) => onPick(ev.target.value as T)}>
        {list.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
    </label>
  );
  const tallFont = fontSelect('Tall words font', s.bxTallFont, RAIN_BIG_FONTS, (v) => set({ bxTallFont: v }));

  /** One effect's settings: the essentials, then its Advanced group (null = nothing of its own). */
  const effectControls = (e: RainEffect): { main?: React.ReactNode; more?: React.ReactNode } => {
    switch (e) {
      case 'random':
        return {
          main: <Grid>{sl('randomSize', 'Word size', '%', 1)}</Grid>,
          more: (
            <>
              <Grid>
                {sl('randomSmall', 'Small words', '%')}
                {sl('randomSmallShare', 'Small share', '%')}
                {sl('randomJitter', 'Size jitter', '%')}
                {sl('randomRowWidth', 'Row width', '%')}
                {sl('randomDrift', 'Slide', '%')}
                {sl('randomFollow', 'Glide to centre', '%')}
                {s.randomFollow > 0 && sl('randomGlideSec', 'Glide time', ' s', 2)}
              </Grid>
              <PToggle label="Two rows (split in half)" checked={s.randomTwoRows} onChange={(v) => set({ randomTwoRows: v })} />
              <PSeg<RainExit>
                label="Leaves by"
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
          ),
        };
      case 'big':
        return {
          main: <Grid>{sl('bigCap', 'Height', '%')}</Grid>,
          more: (
            <>
              <Grid>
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
            </>
          ),
        };
      case 'circle':
        return {
          more: (
            <Grid>
              {sl('circleStart', 'First size', '%')}
              {sl('circleEnd', 'Size at line end', '%')}
            </Grid>
          ),
        };
      case 'bars':
        return {
          more: (
            <Grid>
              {sl('barMin', 'Thinnest', '%')}
              {sl('barMax', 'Widest', '%')}
              {sl('barGlideSec', 'Band glide', ' s', 2)}
              {sl('barTilt', 'Tilt', '°', 1)}
              {sl('barFadeSec', 'Dissolve', ' s', 2)}
            </Grid>
          ),
        };
      case 'highlight':
        return { more: <Grid>{sl('bxDim', 'Other words', '%')}</Grid> };
      case 'fade':
        return {
          main: (
            <>
              {fontSelect<RainSerifFont>('Serif font', s.bxSerif, RAIN_SERIF_FONTS, (v) => set({ bxSerif: v }))}
              <PToggle label="Longest word in an accent colour" checked={s.bxAccentOn} onChange={(v) => set({ bxAccentOn: v })}>
                <PColor label="Accent" value={s.bxAccent} onChange={(v) => set({ bxAccent: v })} />
              </PToggle>
            </>
          ),
          more: <Grid>{sl('bxFadeSec', 'Fade-in time', ' s', 2)}</Grid>,
        };
      case 'script':
        return {
          main: fontSelect<RainScriptFont>('Script font', s.bxScript, RAIN_SCRIPT_FONTS, (v) => set({ bxScript: v })),
          more: (
            <>
              <Grid>
                {sl('bxTall', 'Word size', '%')}
                {sl('bxMuted', 'Soft tone', '%')}
                {sl('bxTilt', 'Script tilt', '°')}
              </Grid>
              {tallFont}
            </>
          ),
        };
      case 'outline':
        return {
          more: (
            <>
              <Grid>
                {sl('bxTall', 'Word size', '%')}
                {sl('bxStroke', 'Outline weight', '', 1)}
              </Grid>
              {tallFont}
            </>
          ),
        };
      case 'backdrop':
        return {
          more: (
            <>
              <Grid>
                {sl('bxTall', 'Backdrop size', '%')}
                {sl('bxMuted', 'Soft tone', '%')}
              </Grid>
              {tallFont}
            </>
          ),
        };
      case 'band':
        return { more: <Grid>{sl('bxBand', 'Band height', '%')}</Grid> };
      default:
        return {};
    }
  };

  const tunedCard = (e: RainEffect) => {
    const k = WEIGHT_OF[e];
    const often = rainOftenOf(s[k]);
    const { main, more } = effectControls(e);
    return (
      <div className="rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-input)]/40 p-2.5 space-y-3" data-testid="rain-mix-tune">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-xs font-semibold text-[var(--text-primary)]">{RAIN_EFFECT_LABELS[e]}</span>
            <span className={`block ${panelHint}`}>{EFFECT_HINTS[e]}</span>
          </div>
          <button type="button" aria-label="Close effect settings" onClick={() => setTune('')} className="w-7 h-7 shrink-0 flex items-center justify-center rounded text-[var(--text-muted)]">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="space-y-1">
          <span className={`block ${capCls}`}>How often</span>
          <PSeg<RainOften>
            label="How often"
            value={often === 'off' ? 'normal' : often}
            options={[
              ['rare', 'Rare'],
              ['normal', 'Normal'],
              ['often', 'Often'],
            ]}
            onChange={(v) => set({ [k]: RAIN_OFTEN_WEIGHT[v] } as Partial<RainLyricsV1Settings>)}
          />
        </div>
        {main}
        {!main && isRainBasic(e) && <p className={panelHint}>Uses the Text size and Font in Text &amp; font.</p>}
        {more && <Advanced testId="rain-mix-tune-advanced">{more}</Advanced>}
      </div>
    );
  };

  return (
    <div data-testid="rainlyricsv1-section" className="contents">
      {/* ---------------- effect mix ---------------- */}
      <PSection group="effects" title="Effect mix" order={10} testId="rainlyricsv1-mix" keywords="random words big words circle bars planner typography build highlight fade script outline backdrop walk band">
        <span className={capCls}>Effects in the mix · tap to add or remove</span>
        <RainMixChips
          s={s}
          onToggle={(e) => {
            const patch = rainMixToggle(s, e);
            if (!patch) return;
            set(patch);
            if (tune === e && patch[WEIGHT_OF[e]] === 0) setTune('');
          }}
        />
        <label className="flex flex-col gap-1">
          <span className={capCls}>Adjust an effect</span>
          <select aria-label="Adjust an effect" data-testid="rain-mix-adjust" className={selectCls} value={tuned} onChange={(ev) => setTune(ev.target.value as RainEffect | '')}>
            <option value="">Choose an effect…</option>
            {mix.map((e) => (
              <option key={e} value={e}>
                {RAIN_EFFECT_LABELS[e]}
              </option>
            ))}
          </select>
        </label>
        {tuned && tunedCard(tuned)}
        <Advanced label="Advanced" testId="rain-mix-advanced">
          <label className="flex flex-col gap-1">
            <span className={capCls}>Effect for every line</span>
            <select aria-label="Effect for every line" value={s.only} onChange={(e) => set({ only: e.target.value as RainOnly })} className={selectCls}>
              <option value="auto">Mix (picked per line)</option>
              {(s.only !== 'auto' && !mix.includes(s.only) ? [...mix, s.only] : mix).map((e) => (
                <option key={e} value={e}>
                  {RAIN_EFFECT_LABELS[e]} only
                </option>
              ))}
            </select>
          </label>
          <Grid>{sl('maxWords', 'Most words per line')}</Grid>
        </Advanced>
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(rainResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset to reference
          </button>
        </div>
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="rainlyricsv1-text" keywords="font size arial narrow bebas coolvetica upload height words per line">
        {sl('bxSize', 'Text size', '%', 1)}
        <FacePicker
          id="rainlyricsv1-small-font"
          label="Font"
          value={s.smallFont}
          options={RAIN_SMALL_FONTS}
          userFonts={userFonts}
          onChange={(v) => set({ smallFont: v })}
          onUploadFont={onUploadFont}
          hint="Coolvetica Rg draws when this device has it or you upload your copy; until then the look-alike Onest draws."
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <Advanced testId="rainlyricsv1-text-advanced">
          <FacePicker id="rainlyricsv1-random-font" label="Random words font" value={s.randomFont} options={RAIN_RANDOM_FONTS} userFonts={userFonts} onChange={(v) => set({ randomFont: v })} onUploadFont={onUploadFont} />
          <FacePicker id="rainlyricsv1-big-font" label="Big words font" value={s.bigFont} options={RAIN_BIG_FONTS} userFonts={userFonts} onChange={(v) => set({ bigFont: v })} onUploadFont={onUploadFont} />
          <Grid>
            {sl('smallSize', 'Circle / bar word size', '%')}
            {sl('textY', 'Height on screen', '%')}
          </Grid>
        </Advanced>
      </PSection>

      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Palettes (${RAIN_PALETTES.length})`} testId="rainlyricsv1-colours" keywords="palette grey black cloud invert swap background">
        <PaletteGrid
          label="rain lyrics v1 palettes"
          items={[...RAIN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.cloudHi, c: p.cloudLo })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.cloudHi, c: cur.cloudLo }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="space-y-1">
          <span className={capCls}>Background swap</span>
          <PSeg<RainSwapMode>
            label="Background swap"
            value={s.swapMode}
            options={[
              ['word', 'Every word'],
              ['line', 'Every line'],
              ['off', 'Off'],
            ]}
            // flipWords is kept in step for the Effects list's "Colour swap on every word" (rainSwapPatch)
            onChange={(v) => set({ swapMode: v, flipWords: v === 'word' })}
          />
        </div>
        <PToggle label="Cloud texture" checked={s.cloudOn} onChange={(v) => set({ cloudOn: v })} />
        <Advanced testId="rainlyricsv1-colours-advanced">
          <Grid>
            <PColor label="Dark background" value={cur.dark} onChange={(v) => custom({ dark: v })} />
            <PColor label="Cloud light" value={cur.cloudHi} onChange={(v) => custom({ cloudHi: v })} />
            <PColor label="Cloud shadow" value={cur.cloudLo} onChange={(v) => custom({ cloudLo: v })} />
            <PColor label="Text on dark" value={cur.inkDark} onChange={(v) => custom({ inkDark: v })} />
            <PColor label="Text on light" value={cur.inkLight} onChange={(v) => custom({ inkLight: v })} />
          </Grid>
          <PToggle label="First word on the light background" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
          {s.cloudOn && (
            <>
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
              </PToggle>
            </>
          )}
        </Advanced>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="rainlyricsv1-watermark" keywords="watermark v1 v2 v3 tiktok handle gaps follow paw">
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
          {s.wmMode !== 'v2' && (
            <PSeg<RainWmPlace>
              label={s.wmMode === 'v3' ? 'Where it sits (Watermark v1 place)' : 'Where it sits'}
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
          {s.wmMode !== 'v3' && <Grid>{sl('wmSize', 'Size', '%')}</Grid>}
          {s.wmMode === 'v3' && <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />}
          {s.wmMode !== 'v3' && (
            <Advanced testId="rainlyricsv1-watermark-advanced">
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
              {!(s.wmMode !== 'v2' && s.wmPlace === 'gaps') && <Grid>{sl('wmEvery', 'On every Nth line')}</Grid>}
              <p className={panelHint}>v1 = your handle near the words (with the typography effects it keeps one spot per line, clear of the text). v2 = on a band cut through the letters. v3 = the TikTok stamp.</p>
            </Advanced>
          )}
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
