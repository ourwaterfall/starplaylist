/**
 * vibey v1 settings (Style tab). Every knob lives in `style.vibeyV1` (one Firestore field). Ranges
 * come from VIBEY_V1_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most).
 */
import React from 'react';
import { Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  VIBEY_COMBOS,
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
  const weightOn = (id: string) => (weights[vibeyEffectInfo(id)?.weightKey ?? ''] ?? 0) > 0;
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

      {/* ---------------- effect director ---------------- */}
      <PSection group="effects" title="Effect director" order={10} testId="vibeyv1-mix" keywords="effects order director automatic custom shuffle random big script typed stack single italic fade slam outline scatter corner build caps band stutter spell">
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
            <div>
              <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })} data-testid="vibeyv1-shuffle">
                <Shuffle className="w-3 h-3" /> Shuffle
              </button>
            </div>
          </>
        ) : (
          <>
            <p className={panelHint}>Tap effects to build your order: line 1 gets the first, line 2 the next, and so on, starting over at the end. Leave it empty to let the director fill every line you have not picked yourself.</p>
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

        <span className="block text-[11px] text-[var(--text-muted)]">Effects (switched-off effects are never used)</span>
        {(['orig', 'ref', 'ref3'] as const).map((fam) => (
          <div key={fam} className="space-y-1 min-w-0">
            <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">{fam === 'orig' ? 'vibey v1' : fam === 'ref' ? 'From the 2nd video' : 'From the 3rd video'}</span>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {VIBEY_EFFECT_INFO.filter((e) => e.family === fam).map((e) => (
                <PToggle key={e.id} label={e.label} hint={e.hint} checked={weightOn(e.id)} onChange={(v) => set({ [e.weightKey]: v ? onWeight(e.weightKey) : 0 } as Partial<VibeyV1Settings>)} />
              ))}
            </div>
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
            {sl('scriptInBig', 'Script inside big lines', '%')}
            {sl('maxWords', 'Most words per line')}
          </Grid>
        </PAdvanced>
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

      {/* ---------------- intro + motion ---------------- */}
      <PSection group="motion" testId="vibeyv1-motion" keywords="intro star symbol moon heart slide zoom typing entry">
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
        <Grid>
          {sl('slideWords', 'Slide in first big words')}
          {sl('slideSec', 'Slide time', ' s', 2)}
          {sl('slideAfterGapSec', 'Also slide after a pause of', ' s', 1)}
          {sl('typeCps', 'Typing, letters / s')}
          {sl('lineZoom', 'Line zoom-in', '%')}
          {sl('stackZoom', 'Stack growth / s', '%')}
          {sl('fadeSec', 'Word fade', ' s', 2)}
          {sl('fadeBlur', 'Fade blur', '%')}
          {sl('stutterSec', 'Letter stutter step', ' s', 2)}
        </Grid>
        <PToggle label="Long lines: one row at a time" checked={s.oneRow} onChange={(v) => set({ oneRow: v })}>
          <p className={panelHint}>A typed or italic line too long for one row is cut into rows that replace each other, so only one line is on screen. Off: the rows stack up.</p>
        </PToggle>
        {s.oneRow && (
          <>
            <Grid>{sl('italicTilt', 'Italic evx tilt (0 = off)', '%')}</Grid>
            <p className={panelHint}>Italic lines alternate: a flat row typed in word by word, then a row on a turning 3D plane like evxlyrics. A 4+ word italic line always plays both.</p>
          </>
        )}
        <span className="text-[11px] text-[var(--text-muted)]">Script zoom-in</span>
        <PSeg<VibeyScriptZoom>
          label="Script zoom-in"
          value={s.scriptZoom}
          options={[
            ['afterBig', 'After a big word'],
            ['always', 'Every script word'],
            ['off', 'Off'],
          ]}
          onChange={(v) => set({ scriptZoom: v })}
        />
        <PAdvanced>
          <Grid>
            {sl('scriptZoomFrom', 'Zoom starts at', '%')}
            {sl('scriptZoomSec', 'Zoom time', ' s', 2)}
          </Grid>
        </PAdvanced>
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
        <p className={panelHint}>Big words are Bebas Neue capitals; typed lines Onest, stacks League Gothic, italic lines bold italic sans, fading rows Fraunces Soft. The 2nd-video effects use these same faces. Every effect keeps lyrics at a readable size (never below about 5 % of the frame).</p>
      </PSection>

      {/* ---------------- sizes ---------------- */}
      <PSection group="layout" testId="vibeyv1-layout" keywords="size width height">
        <Grid>
          {sl('bigSize', 'Big word height', '%')}
          {sl('bigWidth', 'Big letter width', '%')}
          {sl('ghostSize', 'Giant word size', '%')}
          {sl('ghostOpacity', 'Giant word opacity', '%')}
          {sl('scriptSize', 'Script size', '%')}
          {sl('lineSize', 'Typed line size', '%')}
          {sl('italicSize', 'Italic line size', '%')}
          {sl('stackSize', 'Stack size', '%')}
          {sl('singleSize', 'Single word size', '%')}
          {sl('fadeSize', 'Fading rows size', '%')}
          {sl('fadeRows', 'Most fading rows')}
          {sl('refSize', '2nd-video effects size', '%')}
          {sl('textY', 'Height on screen', '%')}
        </Grid>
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
