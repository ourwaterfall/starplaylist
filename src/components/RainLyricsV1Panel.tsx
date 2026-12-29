/**
 * rain lyrics v1 settings (Style tab). Every knob lives in `style.rainLyricsV1` (one Firestore field).
 * Ranges come from RAIN_LYRICS_V1_SPEC so the panel and the clamping agree. Laid out for a 360-390 px phone.
 *
 * Kept short on purpose (2026-12-26, the user: "make the settings easier and more simple, there's too
 * much"): "How often" is Rare / Normal / Often, and the fine knobs (outline weight, tilt, dim level,
 * band height, fade time, cloud, custom colours ...) sit in closed "Advanced" groups. No value is reset
 * by hiding it: a saved project keeps everything it had.
 *
 * Effect pickers (2026-12-26, the user: "if I press one of the effects it should show its settings, like
 * add a settings button next to that effect. And before I select an effect, show a preview of that
 * effect ... and everything"): the effect mix, the big-word entries, the background swap and the
 * watermark style are EffectPicker lists. Each row: a live thumbnail of that option (tap = play it in
 * the player for a few seconds, nothing saved), its name, its switch / radio, and a gear that opens its
 * own settings under it.
 */
import React, { useMemo, useState, useSyncExternalStore } from 'react';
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
} from 'lucide-react';
import type { AspectRatio, LyricStyleConfig } from '../types/studio';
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
  type RainWordCase,
} from '../utils/rainLyricsV1Style';
import { RAIN_BASIC_HINTS, isRainBasic } from '../utils/rainBasic';
import { EffectPicker, type PickerRow } from './EffectPicker';
import { thumbSize } from '../utils/effectPicker';
import { getLivePreview, startLivePreview, stopLivePreview, subscribeLivePreview } from '../utils/livePreview';
import { RAIN_PREVIEW_SCOPE, RAIN_ENTRY_KEY, rainEffectPreview, rainEntryPreview, rainSwapPreview, rainWmPreview, type RainEntryOpt, type RainPreviewSpec } from '../utils/rainPreview';
import { rainThumbRenderer } from '../utils/rainPreviewThumb';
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
  /** The project's aspect (the preview thumbnails' shape). */
  aspectRatio?: AspectRatio;
}

/** The running live-player preview's key ('' when none). */
function usePreviewKey(): string {
  return useSyncExternalStore(
    subscribeLivePreview,
    () => {
      const p = getLivePreview();
      return p && p.scope === RAIN_PREVIEW_SCOPE ? p.key : '';
    },
    () => ''
  );
}

/** Plays `spec` in the live player (or stops it when it is the one playing). */
function togglePreview(current: string, key: string, spec: RainPreviewSpec) {
  if (current === key) stopLivePreview();
  else startLivePreview(RAIN_PREVIEW_SCOPE, key, spec);
}

/** Short names and icons of the effects (the effect rows). */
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

const WM_INFO: Record<RainWmMode, { label: string; hint: string }> = {
  v1: { label: 'v1 · Handle', hint: 'Your handle near the words (one spot per line, clear of the text).' },
  v2: { label: 'v2 · Band cut', hint: 'Your handle on a band cut through the letters.' },
  v3: { label: 'v3 · TikTok', hint: 'The TikTok stamp.' },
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

export const RainLyricsV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont, aspectRatio }) => {
  const s = rainLyricsV1Settings(style);
  const set = (patch: Partial<RainLyricsV1Settings>) => onUpdateStyle({ rainLyricsV1: { ...s, ...patch } });
  const cur = rainColors(s);
  const custom = (patch: Partial<RainLyricsV1Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const mix = rainMixEffects(s);
  const previewKey = usePreviewKey();
  const thumb = thumbSize(aspectRatio);
  // the lists nested in an effect's settings get smaller thumbnails (narrower rows)
  const thumbSm = { w: Math.round(thumb.w * 0.75), h: Math.round(thumb.h * 0.75) };
  // thumbnail renderers, made again only when the settings (or the style around them) change
  const rainSrc = style.rainLyricsV1;
  const thumbs = useMemo(() => {
    const fx = mix[0] ?? 'random';
    return {
      effect: Object.fromEntries(RAIN_EFFECTS.map((e) => [e, rainThumbRenderer(style, rainEffectPreview(e))])) as Record<RainEffect, ReturnType<typeof rainThumbRenderer>>,
      entry: Object.fromEntries((['pop', 'stretch', 'scaleDown'] as const).map((en) => [en, rainThumbRenderer(style, rainEntryPreview(en))])) as Record<RainEntryOpt, ReturnType<typeof rainThumbRenderer>>,
      swap: Object.fromEntries((['word', 'line', 'off'] as const).map((m) => [m, rainThumbRenderer(style, rainSwapPreview(m, 'random'))])) as Record<RainSwapMode, ReturnType<typeof rainThumbRenderer>>,
      wm: Object.fromEntries((['v1', 'v2', 'v3'] as const).map((m) => [m, rainThumbRenderer(style, rainWmPreview(m, fx))])) as Record<RainWmMode, ReturnType<typeof rainThumbRenderer>>,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rainSrc, style.tiktokWm, style.blurProfanity, style.watermarkText, style.watermarkCreator]);
  const ENTRY: Record<RainEntryOpt, { label: string; hint: string; from: RainNumKey; fromLabel: string; sec: RainNumKey; secLabel: string }> = {
    pop: { label: 'Word pop', hint: 'Pops up from small (after random words, or any line).', from: 'popFrom', fromLabel: 'Starts at', sec: 'popSec', secLabel: 'Pop time' },
    stretch: { label: 'Stretch up', hint: 'Grows up from a flat word (after the bars).', from: 'stretchFrom', fromLabel: 'Starts at height', sec: 'stretchSec', secLabel: 'Stretch time' },
    scaleDown: { label: 'Scales down', hint: 'Comes in huge and settles (after the circle).', from: 'scaleDownFrom', fromLabel: 'Comes in at', sec: 'scaleDownSec', secLabel: 'Scale time' },
  };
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
  const entryRows: PickerRow[] = (['pop', 'stretch', 'scaleDown'] as const).map((en) => ({
    id: en,
    label: ENTRY[en].label,
    hint: ENTRY[en].hint,
    on: s[RAIN_ENTRY_KEY[en]],
    render: thumbs.entry[en],
    settings: () => (
      <Grid>
        {sl(ENTRY[en].from, ENTRY[en].fromLabel, '%')}
        {sl(ENTRY[en].sec, ENTRY[en].secLabel, ' s', 2)}
      </Grid>
    ),
    previewing: previewKey === `entry:${en}`,
    onPreview: () => togglePreview(previewKey, `entry:${en}`, rainEntryPreview(en)),
  }));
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
          main: (
            <>
              <Grid>{sl('bigCap', 'Height', '%')}</Grid>
              <div className="space-y-1">
                <span className={`block ${capCls}`}>First word of a line comes in by</span>
                <EffectPicker label="Big word entries" testId="rain-entry" mode="multi" thumb={thumbSm} rows={entryRows} onToggle={(id) => set(id === 'pop' ? { popOn: !s.popOn } : id === 'stretch' ? { stretchOn: !s.stretchOn } : { scaleDownOn: !s.scaleDownOn })} />
              </div>
            </>
          ),
          more: (
            <Grid>
              {sl('bigWidth', 'Widest', '%')}
              {sl('bigBold', 'Extra weight', '%')}
              {sl('fadeSec', 'Last word dissolves', ' s', 2)}
              {sl('fadeZoom', 'Grows while it dissolves', '%')}
            </Grid>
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

  /** One effect's settings (opened by its gear): How often, its essentials, its Advanced group. */
  const effectSettings = (e: RainEffect) => {
    const k = WEIGHT_OF[e];
    const often = rainOftenOf(s[k]);
    const { main, more } = effectControls(e);
    return (
      <div className="space-y-3" data-testid="rain-mix-tune">
        <div className="space-y-1">
          <span className={`block ${capCls}`}>{often === 'off' ? 'How often · off now, pick one to add it' : 'How often'}</span>
          <PSeg<RainOften | 'off'>
            label="How often"
            value={often}
            options={[
              ['rare', 'Rare'],
              ['normal', 'Normal'],
              ['often', 'Often'],
            ]}
            onChange={(v) => v !== 'off' && set({ [k]: RAIN_OFTEN_WEIGHT[v] } as Partial<RainLyricsV1Settings>)}
          />
        </div>
        {main}
        {!main && isRainBasic(e) && <p className={panelHint}>Uses the Text size and Font in Text &amp; font.</p>}
        {more && <Advanced testId="rain-mix-tune-advanced">{more}</Advanced>}
      </div>
    );
  };

  const effectRows: PickerRow[] = RAIN_EFFECTS.map((e) => ({
    id: e,
    label: RAIN_CHIP[e].label,
    hint: EFFECT_HINTS[e],
    on: mix.includes(e),
    render: thumbs.effect[e],
    settings: () => effectSettings(e),
    previewing: previewKey === `effect:${e}`,
    onPreview: () => togglePreview(previewKey, `effect:${e}`, rainEffectPreview(e)),
  }));

  /** One watermark style's settings (opened by its gear). */
  const wmSettings = (m: RainWmMode) => (
    <>
      {m !== 'v2' && (
        <PSeg<RainWmPlace>
          label={m === 'v3' ? 'Where it sits (Watermark v1 place)' : 'Where it sits'}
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
      {m !== 'v3' && <Grid>{sl('wmSize', 'Size', '%')}</Grid>}
      {m === 'v3' && <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />}
      {m !== 'v3' && (
        <Advanced testId="rainlyricsv1-watermark-advanced">
          {m === 'v2' && (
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
          {!(m !== 'v2' && s.wmPlace === 'gaps') && <Grid>{sl('wmEvery', 'On every Nth line')}</Grid>}
        </Advanced>
      )}
    </>
  );

  return (
    <div data-testid="rainlyricsv1-section" className="contents">
      {/* ---------------- effect mix ---------------- */}
      <PSection group="effects" title="Effect mix" order={10} testId="rainlyricsv1-mix" keywords="random words big words circle bars planner typography build highlight fade script outline backdrop walk band">
        <span className={capCls}>Switch = in the mix · gear = settings · tap a preview to play it</span>
        <EffectPicker
          label="Effects in the mix"
          testId="rain-mix"
          mode="multi"
          keepOne
          thumb={thumb}
          rows={effectRows}
          onToggle={(id) => {
            const patch = rainMixToggle(s, id as RainEffect);
            if (patch) set(patch);
          }}
        />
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
      <PSection group="text" testId="rainlyricsv1-text" keywords="font size arial narrow bebas coolvetica upload height words per line lowercase uppercase case capitals as written">
        {sl('bxSize', 'Text size', '%', 1)}
        <PSeg<RainWordCase>
          label="Normal words"
          value={s.wordCase}
          options={[
            ['lower', 'lowercase'],
            ['asis', 'As written'],
          ]}
          onChange={(v) => set({ wordCase: v })}
        />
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
          <FacePicker tiles id="rainlyricsv1-big-font" label="Big words font" value={s.bigFont} options={RAIN_BIG_FONTS} userFonts={userFonts} onChange={(v) => set({ bigFont: v })} onUploadFont={onUploadFont} />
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
          <EffectPicker
            label="Background swap"
            testId="rain-swap"
            mode="single"
            thumb={thumb}
            rows={(
              [
                ['word', 'Every word', 'The background flips between dark and cloud on every word.'],
                ['line', 'Every line', 'One background per line, flipping on the next line.'],
                ['off', 'Off', 'The background stays the same.'],
              ] as const
            ).map(([m, label, hint]) => ({
              id: m,
              label,
              hint,
              on: s.swapMode === m,
              render: thumbs.swap[m],
              previewing: previewKey === `swap:${m}`,
              onPreview: () => togglePreview(previewKey, `swap:${m}`, rainSwapPreview(m)),
            }))}
            // flipWords is kept in step for the Effects list's "Colour swap on every word" (rainSwapPatch)
            onToggle={(id) => set({ swapMode: id as RainSwapMode, flipWords: id === 'word' })}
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
          <div className="space-y-1">
            <span className={capCls}>Watermark style</span>
            <EffectPicker
              label="Watermark style"
              testId="rain-wm"
              mode="single"
              thumb={thumbSm}
              rows={(['v1', 'v2', 'v3'] as const).map((m) => ({
                id: m,
                label: WM_INFO[m].label,
                hint: WM_INFO[m].hint,
                on: s.wmMode === m,
                render: thumbs.wm[m],
                settings: () => wmSettings(m),
                previewing: previewKey === `wm:${m}`,
                onPreview: () => togglePreview(previewKey, `wm:${m}`, rainWmPreview(m)),
              }))}
              // the picked style's settings stay mounted (hidden) so settings search finds them
              mountClosed={(id) => id === s.wmMode}
              onToggle={(id) => {
                const v = id as RainWmMode;
                // v3 = the TikTok stamp: picking it turns the stamp on and makes it take v1's spot
                onUpdateStyle({
                  rainLyricsV1: { ...s, wmMode: v },
                  tiktokWm: { ...(style.tiktokWm ?? {}), enabled: true, ...(v === 'v3' ? { place: 'follow' as const } : {}) },
                });
              }}
            />
          </div>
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
