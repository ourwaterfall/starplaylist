/**
 * vibey v1 settings (Style tab). Every knob lives in `style.vibeyV1` (one Firestore field). Ranges
 * come from VIBEY_V1_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most).
 */
import React from 'react';
import { ChevronDown, RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  VIBEY_COMBOS,
  VIBEY_PRESETS,
  vibeyApplyPreset,
  vibeyPresetOf,
  vibeyWeightOf,
  type VibeyEffect,
  type VibeyFlashOn,
  type VibeySerifIn,
  VIBEY_INTRO_ANIMS,
  VIBEY_WORD_INS,
  type VibeyIntroMix,
  type VibeyWordIn,
  type VibeyIntroAnim,
  VIBEY_V1_SPEC,
  vibeyColors,
  vibeyV1Settings,
  type VibeyLineCase,
  type VibeyNumKey,
  type VibeyOnly,
  type VibeyNatInvertBy,
  type VibeyScriptZoom,
  type VibeyV1Settings,
  type VibeyDirectorMode,
  VIBEY_V1_DEFAULTS,
  buildVibeyPlan,
} from '../utils/vibeyV1Style';
import { VIBEY_EFFECT_INFO, vibeyEffectInfo, vibeyPartKey, vibeyPinTag } from '../utils/vibeyDirector';
import { heldDisplayLyrics } from '../utils/displayHold';
import { activeBeatsFor } from '../utils/beatStore';
import type { LyricLine } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PAdvanced, PSection, CensorToggle, StyleFontPicker } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { VIBEY_SYMBOLS, vibeySymbolPathData } from '../utils/vibeySymbols';

/** Path data of every intro symbol, built once (the picker's live icons). */
const SYMBOL_ICONS = VIBEY_SYMBOLS.map((sym) => ({ id: sym.id, label: sym.label, rule: sym.rule, d: vibeySymbolPathData(sym) }));

/**
 * Intro symbol grid: live vector icons. "One" mode: a tap picks that symbol. "Several" mode: taps add
 * or remove (at least one stays); the first picked is the main symbol unless the mix is random.
 */
const SymbolGrid: React.FC<{ value: string[]; onChange: (ids: string[]) => void }> = ({ value, onChange }) => {
  const [several, setSeveral] = React.useState(value.length > 1);
  const pick = (id: string) => {
    if (!several) return onChange([id]);
    if (value.includes(id)) {
      if (value.length > 1) onChange(value.filter((x) => x !== id));
    } else onChange([...value, id].slice(0, 16));
  };
  return (
    <div className="space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--text-muted)]">Intro symbol{several ? `s (${value.length})` : ''}</span>
        <PSeg<'one' | 'several'>
          label="Pick one or several intro symbols"
          value={several ? 'several' : 'one'}
          options={[
            ['one', 'One'],
            ['several', 'Several'],
          ]}
          onChange={(v) => {
            setSeveral(v === 'several');
            if (v === 'one' && value.length > 1) onChange([value[0]]);
          }}
        />
      </div>
      <div role="group" aria-label="vibey v1 intro symbols" data-testid="vibeyv1-symbols" className="grid grid-cols-6 gap-1 max-h-56 overflow-y-auto pr-1">
        {SYMBOL_ICONS.map((ic) => {
          const on = value.includes(ic.id);
          const n = value.indexOf(ic.id);
          return (
            <button
              key={ic.id}
              type="button"
              aria-pressed={on}
              aria-label={ic.label}
              title={ic.label}
              onClick={() => pick(ic.id)}
              className={`relative h-11 rounded-md border flex items-center justify-center ${on ? 'border-[var(--accent)] bg-[var(--bg-input)]' : 'border-[var(--border-subtle)]'}`}
            >
              <svg viewBox="-1.12 -1.12 2.24 2.24" className="w-7 h-7" aria-hidden="true">
                <path d={ic.d} fillRule={ic.rule} fill="currentColor" className={on ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'} />
              </svg>
              {several && on && <span className="absolute top-0 right-0.5 text-[9px] text-[var(--accent)]">{n + 1}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const GROUPS = [
  { id: 'big', label: 'Big words' },
  { id: 'lines', label: 'Lines' },
  { id: 'words', label: 'One word at a time' },
] as const;
/** Where an effect came from (shown under its name). */
const FAMILY_NOTE: Record<'orig' | 'ref' | 'ref3' | 'red', string> = {
  orig: '',
  ref: '(2nd video)',
  ref3: '(3rd video)',
  red: '(red / black video, 2nd pass)',
};

/** One effect: an on / off switch, how often (in the mix) and its own settings behind a tap. */
const EffectCard: React.FC<{
  id: string;
  label: string;
  hint: string;
  on: boolean;
  weight: number;
  showWeight: boolean;
  onToggle: (v: boolean) => void;
  onWeight: (v: number) => void;
  children: React.ReactNode;
}> = ({ id, label, hint, on, weight, showWeight, onToggle, onWeight, children }) => {
  const [open, setOpen] = React.useState(false);
  return (
    <div data-testid={`vibeyv1-fx-${id}`} className={`rounded-lg border px-2.5 py-2 space-y-2 ${on ? 'border-[var(--border-strong)]' : 'border-[var(--border-subtle)] opacity-70'}`}>
      <div className="flex items-start gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${label} on`}
          onClick={() => onToggle(!on)}
          className={`mt-0.5 shrink-0 w-9 h-5 rounded-full relative transition-colors ${on ? 'bg-[var(--accent)]' : 'bg-[var(--bg-input)] border border-[var(--border-subtle)]'}`}
        >
          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-xs text-[var(--text-primary)]">{label}</div>
          <div className={panelHint}>{hint}</div>
        </div>
        <button type="button" aria-expanded={open} aria-label={`${label} settings`} onClick={() => setOpen(!open)} className="shrink-0 h-7 w-7 rounded-md border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)]">
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {on && showWeight && <PSlider label={`${label}: how often`} value={weight} min={0} max={100} step={1} onChange={onWeight} />}
      {open && <div className="space-y-2.5 pt-1 border-t border-[var(--border-subtle)]">{children}</div>}
    </div>
  );
};

interface Props {
  style: LyricStyleConfig;
  /** The project's lyric and length (the per-line effect list). */
  lyrics?: LyricLine[];
  durationSec?: number;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const VibeyV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont, lyrics, durationSec = 0 }) => {
  const s = vibeyV1Settings(style);
  const set = (patch: Partial<VibeyV1Settings>) => onUpdateStyle({ vibeyV1: { ...s, ...patch } });
  const weights = s as unknown as Record<string, number>;
  const weightOn = (id: string) => vibeyWeightOf(s, id as VibeyEffect) > 0;
  /** Switching an effect back on restores its default weight. */
  const onWeight = (k: string) => {
    const d = (VIBEY_V1_DEFAULTS as unknown as Record<string, number>)[k];
    return typeof d === 'number' && d > 0 ? d : 50;
  };
  // the same plan the preview and the export draw (held lines, the song's beats), for the per-line list
  const beats = activeBeatsFor(style);
  const parts = React.useMemo(
    () => (Array.isArray(lyrics) && lyrics.length ? buildVibeyPlan(heldDisplayLyrics(lyrics, durationSec), s, durationSec, beats).segs : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lyrics, durationSec, beats, JSON.stringify(style.vibeyV1 ?? {})]
  );
  const cur = vibeyColors(s);
  const custom = (patch: Partial<VibeyV1Settings>) => set({ ...cur, ...patch, combo: 'custom' });

  const sl = (k: VibeyNumKey, label: string, unit = '', digits?: number) => {
    const sp = VIBEY_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<VibeyV1Settings>)} />;
  };
  const tg = (k: keyof VibeyV1Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<VibeyV1Settings>)} />;

  const preset = vibeyPresetOf(s);
  const seg = <T extends string>(k: keyof VibeyV1Settings, label: string, options: Array<[T, string]>) => (
    <React.Fragment key={k}>
      <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
      <PSeg<T> label={label} value={s[k] as T} options={options} onChange={(v) => set({ [k]: v } as Partial<VibeyV1Settings>)} />
    </React.Fragment>
  );
  /** Each effect's own settings (shown when its card is opened). */
  const effectSettings = (id: VibeyEffect): React.ReactNode => {
    switch (id) {
      case 'big':
        return (
          <>
            <Grid>
              {sl('bigSize', 'Height', '%')}
              {sl('bigWidth', 'Letter width', '%')}
              {sl('slideWords', 'Slide in first words')}
              {sl('slideSec', 'Slide time', ' s', 2)}
              {sl('slideAfterGapSec', 'Also slide after a pause of', ' s', 1)}
            </Grid>
            <label htmlFor="vibeyv1-word-in" className="text-[11px] text-[var(--text-muted)]">
              Word entry (big, script and single words)
            </label>
            <select id="vibeyv1-word-in" value={s.wordIn} onChange={(e) => set({ wordIn: e.target.value as VibeyWordIn })} className={selectCls}>
              {VIBEY_WORD_INS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            {s.wordIn !== 'cut' && <Grid>{sl('wordInSec', 'Entry time', ' s', 2)}</Grid>}
          </>
        );
      case 'serif':
        return (
          <>
            {seg<VibeySerifIn>('serifIn', 'Coming in', [
              ['mix', 'Blur / smear'],
              ['blur', 'Blur'],
              ['smear', 'Smear'],
              ['cut', 'Cut'],
            ])}
            <Grid>
              {sl('serifSize', 'Height', '%')}
              {sl('serifWidth', 'Letter width', '%')}
              {sl('serifInSec', 'Entry time', ' s', 2)}
            </Grid>
            <p className={panelHint}>Height, width and entry also set the outline + band, held-word stutter and flash words.</p>
          </>
        );
      case 'script':
        return (
          <>
            <Grid>
              {sl('scriptInBig', 'Inside big-word lines', '%')}
              {sl('ghostOpacity', 'Giant word opacity', '%')}
              {sl('ghostSize', 'Giant word size', '%')}
              {sl('scriptSize', 'Script size', '%')}
            </Grid>
            {seg<VibeyScriptZoom>('scriptZoom', 'Script zoom-in', [
              ['afterBig', 'After a big word'],
              ['always', 'Every script word'],
              ['off', 'Off'],
            ])}
            <Grid>
              {sl('scriptZoomFrom', 'Zoom starts at', '%')}
              {sl('scriptZoomSec', 'Zoom time', ' s', 2)}
            </Grid>
          </>
        );
      case 'redOutline':
        return tg('outlineBanner', 'Third word in a band across the middle');
      case 'redStutter':
        return <Grid>{sl('redStutterSec', 'Beat', ' s', 2)}</Grid>;
      case 'stutter':
        return (
          <Grid>
            {sl('stutterSec', 'Step (no beats)', ' s', 2)}
            {sl('refSize', '2nd-video effects size', '%')}
          </Grid>
        );
      case 'slam':
      case 'outline':
      case 'scatter':
      case 'corner':
      case 'build':
      case 'caps':
      case 'band':
      case 'spell':
        return (
          <>
            <Grid>{sl('refSize', '2nd-video effects size', '%')}</Grid>
            <p className={panelHint}>The size is shared by every 2nd-video effect.</p>
          </>
        );
      case 'natlus':
        return (
          <>
            {tg('natNarrow', 'Arial Narrow for these lines')}
            {tg('natEcho', 'Blurred echo copies at the edges')}
            <Grid>
              {sl('natSize', 'Word size', '%')}
              {sl('natSpread', 'Spread', '%')}
              {sl('natDrift', 'Slide & glide', '%')}
            </Grid>
            <p className={panelHint}>Font upload and the colour flip are under Random words & camera focus.</p>
          </>
        );
      case 'camera':
        return (
          <Grid>
            {sl('camZoom', 'Zoom', '%')}
            {sl('camPanSec', 'Glide to next word', ' s', 2)}
            {sl('camOutSec', 'Zoom out', ' s', 2)}
            {sl('camSize', 'Text size', '%')}
          </Grid>
        );
      case 'words':
        return (
          <>
            <Grid>
              {sl('wordsSize', 'Size', '%')}
              {sl('wordsFadeSec', 'First word fade', ' s', 2)}
              {sl('stretch', 'Stretch-snap words', '%')}
            </Grid>
            {tg('capsRepeat', 'Repeated line in CAPS')}
            {seg<VibeyFlashOn>('flashOn', 'Flash frames (giant word for one frame)', [
              ['caps', 'On CAPS lines'],
              ['all', 'Every line'],
              ['off', 'Off'],
            ])}
          </>
        );
      case 'type':
        return (
          <>
            <Grid>
              {sl('lineSize', 'Size', '%')}
              {sl('typeCps', 'Letters / s')}
              {sl('lineZoom', 'Zoom-in', '%')}
            </Grid>
            {tg('oneRow', 'Long lines: one row at a time')}
          </>
        );
      case 'italic':
        return (
          <>
            <Grid>
              {sl('italicSize', 'Size', '%')}
              {sl('italicTilt', 'evx tilt (0 = off)', '%')}
            </Grid>
            <p className={panelHint}>With one row at a time on (Typed lines), italic rows alternate flat and on a turning 3D plane like evxlyrics.</p>
          </>
        );
      case 'fade':
        return (
          <Grid>
            {sl('fadeSize', 'Size', '%')}
            {sl('fadeRows', 'Most rows')}
            {sl('fadeSec', 'Word fade', ' s', 2)}
            {sl('fadeBlur', 'Fade blur', '%')}
          </Grid>
        );
      case 'walk':
        return (
          <>
            <Grid>{sl('walkSpan', 'Spread across', '%')}</Grid>
            <p className={panelHint}>Uses the word-by-word size.</p>
          </>
        );
      case 'single':
        return <Grid>{sl('singleSize', 'Size', '%')}</Grid>;
      case 'stack':
        return (
          <Grid>
            {sl('stackSize', 'Size', '%')}
            {sl('stackZoom', 'Growth / s', '%')}
          </Grid>
        );
      case 'left':
        return (
          <>
            <Grid>{sl('leftSize', 'Size', '%')}</Grid>
            {tg('sidePanel', 'Last word turned in a side panel (4+ words)')}
          </>
        );
      default:
        return null;
    }
  };

  return (
    <div data-testid="vibeyv1-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colour combos (${VIBEY_COMBOS.length})`} testId="vibeyv1-colours" keywords="palette combo script colour">
        <PaletteGrid
          label="vibey v1 colour combos"
          items={[
            ...VIBEY_COMBOS.map((c) => ({ id: c.id, label: c.label, a: c.dark, b: c.light, c: c.scriptOnDark })),
            { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light, c: cur.scriptOnDark },
          ]}
          value={s.combo}
          onPick={(id) => set({ combo: id })}
        />
        <p className={panelHint}>Each combo is a dark / light pair, the text in the other colour, and its own script colour.</p>
        <Grid>
          <PColor label="Dark" value={cur.dark} onChange={(v) => custom({ dark: v })} />
          <PColor label="Light" value={cur.light} onChange={(v) => custom({ light: v })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => custom({ textOnDark: v })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => custom({ textOnLight: v })} />
          <PColor label="Script on dark" value={cur.scriptOnDark} onChange={(v) => custom({ scriptOnDark: v })} />
          <PColor label="Script on light" value={cur.scriptOnLight} onChange={(v) => custom({ scriptOnLight: v })} />
          <PColor label="Giant word on dark" value={cur.ghostOnDark} onChange={(v) => custom({ ghostOnDark: v })} />
          <PColor label="Giant word on light" value={cur.ghostOnLight} onChange={(v) => custom({ ghostOnLight: v })} />
        </Grid>
        {tg('flipOnWords', 'Swap colours on every word')}
        {tg('startLight', 'First word on the light colour')}
        {sl('flicker', 'Flicker', '%')}
      </PSection>

      {/* ---------------- effects: presets, director, picker ---------------- */}
      <PSection
        group="effects"
        title="Effects"
        order={10}
        testId="vibeyv1-mix"
        keywords="effects picker preset director automatic custom order shuffle random reset big serif script typed stack single italic fade slam outline scatter corner build caps band stutter spell natlusmd camera word line scattered left side panel frequency"
      >
        <span className="text-[11px] text-[var(--text-muted)]">Presets</span>
        <div role="group" aria-label="vibey v1 effect presets" data-testid="vibeyv1-presets" className="grid grid-cols-2 gap-1.5">
          {VIBEY_PRESETS.map((pr) => (
            <button
              key={pr.id}
              type="button"
              title={pr.hint}
              aria-pressed={preset === pr.id}
              onClick={() => onUpdateStyle({ vibeyV1: vibeyApplyPreset(s, pr.id) })}
              className={`min-h-9 px-2 py-1.5 rounded-md border text-left text-[11px] leading-tight ${preset === pr.id ? 'border-[var(--accent)] bg-[var(--bg-input)] text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
            >
              {pr.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} data-testid="vibeyv1-reset-effects" onClick={() => onUpdateStyle({ vibeyV1: vibeyApplyPreset(s, 'default') })}>
            <RotateCcw className="w-3 h-3" /> Reset all effects
          </button>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })} data-testid="vibeyv1-shuffle">
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        </div>
        <p className={panelHint}>Switch each effect on or off, set how often it plays and open its settings. Reset puts every effect back to the default mix (your watermark, fonts and locked lines stay).</p>

        <PSeg<VibeyDirectorMode>
          label="Who places the effects"
          value={s.director}
          options={[
            ['auto', 'Automatic (AI)'],
            ['custom', 'Custom order'],
          ]}
          onChange={(v) => set({ director: v, ...(v === 'auto' ? { only: 'auto' as VibeyOnly } : {}) })}
        />
        {s.director === 'auto' ? (
          <>
            <p className={panelHint}>
              The director picks an effect for every line from the ones switched on below, in a new order for each song: calm effects for long lines, big hits for short punchy lines, choruses and section starts, never the same effect twice in a row. The preview and the export always match.
            </p>
            {sl('refMix', '2nd-video effects in the mix', '%')}
            {tg('audioCues', "Follow the song's beats")}
          </>
        ) : (
          <>
            <p className={panelHint}>Tap effects to build your order: line 1 gets the first, line 2 the next, and so on, starting over at the end (repeats allowed). Leave it empty to let the director fill every line you have not picked yourself.</p>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Your effect order" data-testid="vibeyv1-order">
              {s.order.length === 0 && <span className="text-[11px] text-[var(--text-muted)]">No order yet: the director fills in.</span>}
              {s.order.map((id, i) => (
                <button
                  key={`${id}-${i}`}
                  type="button"
                  title="Remove from the order"
                  aria-label={`Step ${i + 1}: ${vibeyEffectInfo(id)?.label ?? id}, tap to remove`}
                  onClick={() => set({ order: s.order.filter((_, k) => k !== i) })}
                  className={`h-7 px-2 rounded-md border text-[10.5px] ${weightOn(id) ? 'border-[var(--accent)] text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)] line-through'}`}
                >
                  {i + 1}. {vibeyEffectInfo(id)?.label ?? id} ×
                </button>
              ))}
            </div>
            <span className="block text-[11px] text-[var(--text-muted)]">Add to the order</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Add an effect to the order">
              {VIBEY_EFFECT_INFO.filter((e) => weightOn(e.id)).map((e) => (
                <button key={e.id} type="button" onClick={() => set({ order: [...s.order, e.id].slice(0, 64) })} className="h-7 px-2 rounded-md border border-[var(--border-subtle)] text-[10.5px] text-[var(--text-secondary)]">
                  + {e.label}
                </button>
              ))}
            </div>
            {s.order.length > 0 && (
              <div>
                <button type="button" className={panelBtn} onClick={() => set({ order: [] })}>
                  Clear order
                </button>
              </div>
            )}
            <span className="block text-[11px] text-[var(--text-muted)]">Effect for every line</span>
            <select aria-label="Effect for every line" value={s.only} onChange={(e) => set({ only: e.target.value as VibeyOnly })} className={selectCls}>
              <option value="auto">Off (use the order above)</option>
              {VIBEY_EFFECT_INFO.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label} only
                </option>
              ))}
            </select>
          </>
        )}

        {GROUPS.map((g) => (
          <div key={g.id} className="space-y-1.5 pt-1" data-testid={`vibeyv1-group-${g.id}`}>
            <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">{g.label}</span>
            {VIBEY_EFFECT_INFO.filter((e) => e.group === g.id).map((e) => (
              <EffectCard
                key={e.id}
                id={e.id}
                label={e.label}
                hint={`${e.hint} ${FAMILY_NOTE[e.family]}`}
                on={weightOn(e.id)}
                weight={weights[e.weightKey] ?? 0}
                showWeight={s.only === 'auto' && (s.director === 'auto' || s.order.length === 0)}
                onToggle={(v) =>
                  set({
                    fxOff: v ? s.fxOff.filter((x) => x !== e.id) : [...s.fxOff.filter((x) => x !== e.id), e.id],
                    ...(v && (weights[e.weightKey] ?? 0) <= 0 ? { [e.weightKey]: onWeight(e.weightKey) } : {}),
                  } as Partial<VibeyV1Settings>)
                }
                onWeight={(v) => set({ [e.weightKey]: v } as Partial<VibeyV1Settings>)}
              >
                {effectSettings(e.id)}
              </EffectCard>
            ))}
          </div>
        ))}

        {parts.length > 0 && (
          <details className="min-w-0" data-testid="vibeyv1-lines">
            <summary className="cursor-pointer text-[11px] text-[var(--text-secondary)]">Effect per line ({parts.length})</summary>
            <p className={`${panelHint} pt-1`}>Pick an effect for a line to lock it (works in both modes). "Auto" shows what the {s.director === 'auto' ? 'director' : 'order'} chose and why.</p>
            <div className="mt-1 space-y-1 max-h-72 overflow-y-auto pr-1">
              {parts.map((g) => {
                const pin = s.pins.find((p) => p.i === g.index);
                const key = vibeyPartKey(g.words.map((w) => w.text));
                const pinValid = pin && (!pin.t || pin.t === vibeyPinTag(key)) && weightOn(pin.fx);
                return (
                  <div key={g.index} className="grid grid-cols-[1fr_9.5rem] gap-1.5 items-center min-w-0">
                    <span className="truncate text-[11px] text-[var(--text-secondary)]" title={g.reason}>
                      {g.index + 1}. {g.words.map((w) => w.text).join(' ')}
                    </span>
                    <select
                      aria-label={`Effect for line ${g.index + 1}`}
                      value={pinValid ? pin!.fx : 'auto'}
                      onChange={(e) => {
                        const rest = s.pins.filter((p) => p.i !== g.index);
                        set({ pins: e.target.value === 'auto' ? rest : [...rest, { i: g.index, t: vibeyPinTag(key), fx: e.target.value }] });
                      }}
                      className="h-7 px-1.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[10.5px] text-[var(--text-primary)] min-w-0"
                    >
                      <option value="auto">Auto: {vibeyEffectInfo(g.effect)?.label ?? g.effect}</option>
                      {VIBEY_EFFECT_INFO.filter((e) => weightOn(e.id)).map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.label}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
            {s.pins.length > 0 && (
              <div className="mt-1">
                <button type="button" className={panelBtn} onClick={() => set({ pins: [] })}>
                  Unlock all lines
                </button>
              </div>
            )}
          </details>
        )}

        <PAdvanced label="How often (advanced)">
          <p className={panelHint}>Leans the director towards an effect (50 = neutral, 0 = off). Short punchy lines still lean to big words and script words, long lines to typed, italic and fading rows.</p>
          <Grid>
            {sl('wBig', 'Big words')}
            {sl('wScript', 'Script words')}
            {sl('wType', 'Typed lines')}
            {sl('wStack', 'Stacks')}
            {sl('wSingle', 'Single words')}
            {sl('wItalic', 'Italic lines')}
            {sl('wFade', 'Fading rows')}
            {sl('wSlam', 'Motion-blur slam')}
            {sl('wOutline', 'Outline + fill stack')}
            {sl('wScatter', 'Scattered words')}
            {sl('wCorner', 'Corner stack')}
            {sl('wBuild', 'Word build')}
            {sl('wCaps', 'Caps build + flash')}
            {sl('wBand', 'Slit band')}
            {sl('wStutter', 'Letter stutter')}
            {sl('wSpell', 'Letter fade')}
            {sl('wNatlus', 'Random words (natlusmd)')}
            {sl('wCamera', 'Camera focus')}
            {sl('wWords', 'Word-by-word line')}
            {sl('wWalk', 'Scattered words (in place)')}
            {sl('wSerif', 'Big serif words')}
            {sl('wRedOutline', 'Outline + filled + band')}
            {sl('wLeft', 'Left stack + side panel')}
            {sl('wRedStutter', 'Held-word stutter')}
            {sl('scriptInBig', 'Script inside big lines', '%')}
            {sl('maxWords', 'Most words per line')}
          </Grid>
        </PAdvanced>
        <PToggle label="Hold the colours through a line" checked={s.lineHold} onChange={(v) => set({ lineHold: v })}>
          <p className={panelHint}>Lines that build up (typed, word-by-word, stacks, outline) keep one background; one-word-at-a-time effects still swap on every word. Off: every word swaps.</p>
        </PToggle>
      </PSection>

      {/* ---------------- 3rd-video effects ---------------- */}
      <PSection group="effects" title="Random words & camera focus" testId="vibeyv1-ref3" keywords="natlusmd random words arial narrow slide camera focus zoom pan follow word">
        <span className="block text-[11px] text-[var(--text-muted)]">Random words (natlusmd v1 for a line)</span>
        {tg('natNarrow', 'Arial Narrow for these lines')}
        {s.natNarrow && <StyleFontPicker id="vibeyv1-nat-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel="Arial Narrow" />}
        <p className={panelHint}>Uses Arial Narrow when your device has it (or the font you upload here, e.g. your own Arial Narrow), otherwise the free look-alike Liberation Sans Narrow. Only these lines change font.</p>
        {tg('natEcho', 'Blurred echo copies at the edges')}
        <label htmlFor="vibeyv1-nat-invert" className="text-[11px] text-[var(--text-muted)]">
          Colour flip on these lines
        </label>
        <select id="vibeyv1-nat-invert" value={s.natInvertBy} onChange={(e) => set({ natInvertBy: e.target.value as VibeyNatInvertBy })} className={selectCls}>
          <option value="line">Once per line (natlusmd v1)</option>
          <option value="word">On every word</option>
        </select>
        <Grid>
          {sl('natSize', 'Word size', '%')}
          {sl('natSpread', 'Spread', '%')}
          {sl('natDrift', 'Slide & glide', '%')}
        </Grid>
        <span className="block text-[11px] text-[var(--text-muted)]">Camera focus</span>
        <Grid>
          {sl('camZoom', 'Zoom', '%')}
          {sl('camPanSec', 'Glide to next word', ' s', 2)}
          {sl('camOutSec', 'Zoom out', ' s', 2)}
          {sl('camSize', 'Text size', '%')}
        </Grid>
        <p className={panelHint}>The camera follows the sung word and zooms back out when the next line uses another effect.</p>
      </PSection>

      {/* ---------------- intro + ending ---------------- */}
      <PSection group="motion" testId="vibeyv1-motion" keywords="intro star symbol moon heart zoom ending fade out">
        {tg('intro', 'Symbol intro before the first word')}
        {s.intro && (
          <>
            <label htmlFor="vibeyv1-intro-anim" className="text-[11px] text-[var(--text-muted)]">
              Intro animation
            </label>
            <select id="vibeyv1-intro-anim" value={s.introAnim} onChange={(e) => set({ introAnim: e.target.value as VibeyIntroAnim })} className={selectCls}>
              {VIBEY_INTRO_ANIMS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            <SymbolGrid value={s.introSymbols} onChange={(ids) => set({ introSymbols: ids })} />
            {s.introSymbols.length > 1 && (
              <>
                <span className="text-[11px] text-[var(--text-muted)]">With several symbols</span>
                <PSeg<VibeyIntroMix>
                  label="Intro symbol order"
                  value={s.introMix}
                  options={[
                    ['cycle', 'In order'],
                    ['random', 'Random'],
                  ]}
                  onChange={(v) => set({ introMix: v })}
                />
                <p className={panelHint}>In order: the first is the one that fills the screen. Burst, rain, orbit, kaleidoscope and tunnel show all of them; New mix reshuffles a random pick.</p>
              </>
            )}
            <Grid>
              {sl('introSec', 'Intro length (0 = auto)', ' s', 1)}
              {sl('introSize', 'Symbol size', '%')}
            </Grid>
          </>
        )}
        <Grid>{sl('outroSec', 'Fade to black at the end (0 = off)', ' s', 1)}</Grid>
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="vibeyv1-text" keywords="font script bebas italianno fraunces">
        <div className="space-y-1 min-w-0">
          <label htmlFor="vibeyv1-script-font" className="text-[11px] text-[var(--text-muted)]">
            Script font
          </label>
          <div className="flex gap-1.5">
            <select id="vibeyv1-script-font" value={s.scriptFont} onChange={(e) => set({ scriptFont: e.target.value })} className={`${selectCls} flex-1 min-w-0`}>
              <option value="italianno">Italianno (reference)</option>
              <option value="allison">Allison</option>
              <option value="sacramento">Sacramento</option>
              {userFonts.length > 0 && (
                <optgroup label="Your fonts">
                  {userFonts.map((f) => (
                    <option key={f.id} value={`custom:${f.family}`}>
                      {f.label} (uploaded)
                    </option>
                  ))}
                </optgroup>
              )}
              {s.scriptFont.startsWith('custom:') && !userFonts.some((f) => `custom:${f.family}` === s.scriptFont) && <option value={s.scriptFont}>Uploaded font (not on this device)</option>}
            </select>
            {onUploadFont && (
              <label className={`${panelBtn} shrink-0 cursor-pointer`}>
                <Upload className="w-3 h-3" /> Upload
                <input
                  type="file"
                  accept={FONT_ACCEPT}
                  aria-label="Upload a script font for vibey v1"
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
        <span className="text-[11px] text-[var(--text-muted)]">Lines</span>
        <PSeg<VibeyLineCase>
          label="Line letter case"
          value={s.lineCase}
          options={[
            ['lower', 'lower case'],
            ['asis', 'As written'],
          ]}
          onChange={(v) => set({ lineCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <p className={panelHint}>Big words are Bebas Neue capitals, serif words Abril Fatface; typed lines Onest, word-by-word lines and italic lines a bold grotesk, stacks League Gothic, fading rows and the left stack Fraunces Soft. The 2nd-video effects use these same faces. Every effect keeps lyrics at a readable size (never below about 5 % of the frame).</p>
      </PSection>

      {/* ---------------- sizes ---------------- */}
      <PSection group="layout" testId="vibeyv1-layout" keywords="size height position">
        <Grid>{sl('textY', 'Height on screen', '%')}</Grid>
        <p className={panelHint}>Each effect's own size is in its settings under Effects.</p>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="vibeyv1-watermark">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="vibey v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>{sl('wmSize', 'Size', '%')}</Grid>
          <p className={panelHint}>Small, at the bottom, in the text colour.</p>
        </PToggle>
      </PSection>
    </div>
  );
};

export default VibeyV1Panel;
