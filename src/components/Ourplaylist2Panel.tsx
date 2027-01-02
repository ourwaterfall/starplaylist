/**
 * ourplaylist v2 settings (Style tab). Every knob lives in `style.ourplaylist2` (one Firestore field);
 * letter case of the normal lines uses the shared top-level key, their font the shared custom font
 * (the bundled condensed grotesk otherwise). "Reset this style" (above) restores the reference.
 * "Show all settings" / "Choose settings" (top of the Style tab) can hide the settings she does not
 * use; every control here is picked by its label (shared controls) or a PickItem (custom ones).
 */
import React, { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Minus, Plus, Shuffle, X } from 'lucide-react';
import type { AspectRatio, LyricStyleConfig, TextCaseMode } from '../types/studio';
import { OP2_INTENSITY_RANGE, OP2_MIN_ADJUSTED_CONTRAST, OP2_PALETTES, OP2_STROBE_BURST_MAX, OP2_STROBE_BURST_MIN, OP2_STROBE_RATE_MAX, OP2_STROBE_RATE_MIN, op2ApplyIntensity, op2ColorInfo, ourplaylist2Settings, type Op2BigRule, type Op2BlackWhere, type Op2StrobeMode, type Op2LineCase, type Op2BigCase, OP2_BIG_CASES, OP2_BIG_CASE_LABELS, type Op2Reveal, type Op2WmPlace, type Op2WmMode, type Op2WmTarget, type Op2Wm2Place, type Op2WmAnim, OP2_BIG_FONT_SAME, type Op2ScriptLines, type Op2ScriptWords, type Op2ScriptColorMode, OP2_WM_ANIMS, OP2_WM_ANIM_LABELS, type Ourplaylist2Settings } from '../utils/ourplaylist2Style';
import { OP_FILL_SWATCHES, OP_SYMBOL_MAX_SIZE, type OpColorMode, type OpFillMode, type OpUnfilled } from '../utils/ourplaylistShared';
import { BigFontPicker, DecoControls, NormalWordsFontPicker, SYMBOL_THICKNESS_HINT, SpinSlider, SwatchRow, SymbolPaintSeg, SymbolPicker, symbolHasPoints } from './ourplaylistControls';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField, PAdvanced, PSection, CensorToggle, StyleFontPicker, PickItem } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { TextShadowControls } from './textShadowControls';
import type { AutoInvertMode } from '../utils/smartInvert';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { tiktokWmSettings } from '../utils/tiktokWatermark';
import { OP2_FX_PRESETS, OP2_FX_RANGES, type Op2ExtendLetter, type Op2FxTarget, type Op2Liq2Timing, type Op2PopTarget } from '../utils/op2LiquidFx';
import {
  OP2_BAND_INS,
  OP2_BAND_IN_LABELS,
  OP2_BAND_OUTS,
  OP2_BAND_OUT_LABELS,
  OP2_FONT_CASES,
  OP2_FONT_CASE_LABELS,
  OP2_TEXTFX_RANGES,
  OP2_WORD_CASES,
  OP2_WORD_CASE_LABELS,
  OP2_ZOOM_EASES,
  OP2_ZOOM_EASE_LABELS,
  op2FadePattern,
  op2SpacingPattern,
  type Op2BandIn,
  type Op2BandOut,
  type Op2FontApply,
  type Op2FontCase,
  type Op2SpacingDir,
  type Op2SweepColorMode,
  type Op2WordCase,
  type Op2ZoomEase,
} from '../utils/op2TextFx';
import {
  OP2_FX_KINDS,
  OP2_FX_KIND_LABELS,
  OP2_FX_PATTERN_RANGES,
  OP2_FX_PICKS,
  OP2_FX_PICK_LABELS,
  OP2_FX_PICK_LABELS_LINE,
  formatOp2PickedWords,
  parseOp2PickedWords,
  type Op2FxKind,
  type Op2FxPattern,
  type Op2FxPick,
} from '../utils/op2FxPattern';
import {
  OP2_FX_ORDER_DEFAULTS,
  OP2_FX_ORDER_EFFECT_KINDS,
  OP2_FX_ORDER_EFFECT_LABELS,
  OP2_FX_ORDER_RANGES,
  op2FxOrderAddStep,
  op2FxOrderChoices,
  op2FxOrderEnablePatch,
  op2FxOrderOffInSteps,
  op2FxOrderTargetNote,
  type Op2FxOrderEffect,
  type Op2FxOrderMode,
  type Op2FxOrderStep,
} from '../utils/op2FxOrder';
import { OP2_PREVIEW_SCOPE, op2EffectPreview, type Op2EffectId } from '../utils/op2Preview';
import { op2ThumbRenderer, type Op2ThumbRender } from '../utils/op2PreviewThumb';
import { getLivePreview, startLivePreview, stopLivePreview, subscribeLivePreview } from '../utils/livePreview';
import { thumbSize } from '../utils/effectPicker';
import { applyTextShadowPreset } from '../utils/textShadow';
import { EffectPicker, EffectThumb, type PickerRow } from './EffectPicker';
import { Op2FontPicker } from './Op2FontPicker';
import { WordFxControls } from './WordFxControls';
import { SizeAltControls } from './SizeAltControls';
import { SIZE_ALT_HINT } from '../utils/sizeAlternator';
import { wordFxHiddenBy, wordFxToggle } from '../utils/wordFx';
import { ElectricBorderControls, ElectricControls, FireControls, FluidGlassControls, LightningControls, MetallicControls, MovingLineControls, StarBorderControls } from './Op2EdgeFxControls';

const FX_TARGETS: Array<[Op2FxTarget, string]> = [
  ['both', 'All words'],
  ['big', 'Big words'],
  ['normal', 'Normal lines'],
];
const R = OP2_FX_RANGES;
const TR = OP2_TEXTFX_RANGES;
const capCls = 'text-[11px] text-[var(--text-muted)]';

/** The effect rows, top to bottom (the four v20 type effects first). */
export const OP2_EFFECT_ORDER: readonly Op2EffectId[] = ['sweep', 'spacing', 'font', 'fade', 'ghost', 'iris', 'zoom', 'band', 'big', 'fill', 'stretch', 'script', 'extend', 'pop', 'sizeAlt', 'liq2', 'strobe', 'shadow', 'starBorder', 'electric', 'fire', 'electricBorder', 'fluidGlass', 'lightning', 'metallic', 'movingLine', 'explode', 'vbars', 'deco', 'symbol'];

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

/** The running live-player preview's key ('' when none). */
function usePreviewKey(): string {
  return useSyncExternalStore(
    subscribeLivePreview,
    () => {
      const p = getLivePreview();
      return p && p.scope === OP2_PREVIEW_SCOPE ? p.key : '';
    },
    () => ''
  );
}

const WM_TARGETS: Array<[Op2WmTarget, string]> = [
  ['normal', 'Normal words'],
  ['big', 'Big words'],
  ['both', 'Both'],
];
const BIG_EVERY: Array<['1' | '2' | '3' | '4', string]> = [
  ['1', 'Every'],
  ['2', '2nd'],
  ['3', '3rd'],
  ['4', '4th'],
];

/** Watermark entry / exit animation picker (a list: 8 choices do not fit one row at 360 px) and its length. */
function WmAnimControls(p: { label: string; anim: Op2WmAnim; ms: number; onAnim: (v: Op2WmAnim) => void; onMs: (v: number) => void }) {
  return (
    <PickItem label={p.label}>
      <div className="grid grid-cols-2 gap-3 items-end">
        <label className="block min-w-0 space-y-1">
          <span className="block text-[11px] text-[var(--text-muted)]">Animation</span>
          <select aria-label={p.label} className={`${panelInput} w-full`} value={p.anim} onChange={(e) => p.onAnim(e.target.value as Op2WmAnim)}>
            {OP2_WM_ANIMS.map((a) => (
              <option key={a} value={a}>
                {OP2_WM_ANIM_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
        {p.anim !== 'none' ? <PSlider label="Duration" value={p.ms} min={80} max={1000} step={10} unit=" ms" onChange={p.onMs} /> : <span />}
      </div>
    </PickItem>
  );
}

function RerollRow(p: { onReroll: () => void }) {
  return (
    <PickItem label="Watermark spots">
      <div className="flex items-center justify-between gap-2">
        <span className={panelHint}>Random spots pattern</span>
        <button type="button" className={panelBtn} onClick={p.onReroll}>
          <Shuffle className="w-3 h-3" /> Re-roll
        </button>
      </div>
    </PickItem>
  );
}

/**
 * v23 Pattern picker (the user: "for ourplaylist v2 add a pattern for the effects for example normal
 * words, big words, etc."): which lines / words an effect takes - Normal words / Big words / Both,
 * then Every word / First word / Last word / Every Nth word / Picked words (line-level effects say
 * line instead of word). One component shared by every text effect's settings.
 */
function PatternPicker(p: { label: string; pattern: Op2FxPattern; onChange: (v: Op2FxPattern) => void; unit: 'word' | 'line'; kinds?: readonly Op2FxKind[]; testId?: string; countLabels?: { every: string; picked: string }; hint?: string }) {
  const kinds = p.kinds ?? OP2_FX_KINDS;
  const pickLabels = p.unit === 'line' ? OP2_FX_PICK_LABELS_LINE : OP2_FX_PICK_LABELS;
  const set = (patch: Partial<Op2FxPattern>) => p.onChange({ ...p.pattern, ...patch });
  const cur = p.pattern.picked.join(',');
  const [text, setText] = useState(() => formatOp2PickedWords(p.pattern.picked));
  useEffect(() => {
    // keep the box in step with the saved list, without rewriting what is being typed
    if (parseOp2PickedWords(text).join(',') !== cur) setText(formatOp2PickedWords(p.pattern.picked));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);
  return (
    <PickItem label={p.label}>
      <div className="space-y-2" data-testid={p.testId}>
        <div className="grid grid-cols-2 gap-2 items-end">
          {kinds.length > 1 ? (
            <label className="block min-w-0 space-y-1">
              <span className="block text-[11px] text-[var(--text-muted)]">Applies to</span>
              <select aria-label={`${p.label}: applies to`} data-testid={p.testId ? `${p.testId}-kind` : undefined} className={`${panelInput} w-full`} value={p.pattern.kind} onChange={(e) => set({ kind: e.target.value as Op2FxKind })}>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {OP2_FX_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="block min-w-0 pb-2 text-[11px] text-[var(--text-muted)]">{OP2_FX_KIND_LABELS[kinds[0]]}</span>
          )}
          <label className="block min-w-0 space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">Pattern</span>
            <select aria-label={`${p.label}: pattern`} data-testid={p.testId ? `${p.testId}-pick` : undefined} className={`${panelInput} w-full`} value={p.pattern.pick} onChange={(e) => set({ pick: e.target.value as Op2FxPick })}>
              {OP2_FX_PICKS.map((k) => (
                <option key={k} value={k}>
                  {pickLabels[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {p.pattern.pick === 'every' && (
          <PSlider
            label={p.countLabels?.every ?? (p.unit === 'line' ? 'Every Nth line' : 'Every Nth word')}
            value={p.pattern.every}
            min={OP2_FX_PATTERN_RANGES.every[0]}
            max={OP2_FX_PATTERN_RANGES.every[1]}
            unit={p.pattern.every === 1 ? ' = every one' : ''}
            onChange={(v) => set({ every: v })}
          />
        )}
        {p.pattern.pick === 'picked' && (
          <label className="block min-w-0 space-y-1">
            <span className="block text-[11px] text-[var(--text-muted)]">{p.countLabels?.picked ?? (p.unit === 'line' ? 'Lines, counted over the song (1, 3, 5-7)' : 'Words in the line (1, 3, 5-7)')}</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label={`${p.label}: picked ${p.unit === 'line' ? 'lines' : 'words'}`}
              data-testid={p.testId ? `${p.testId}-list` : undefined}
              className={`${panelInput} w-full`}
              value={text}
              placeholder="1, 3, 5-7"
              onChange={(e) => {
                setText(e.target.value);
                set({ picked: parseOp2PickedWords(e.target.value) });
              }}
            />
          </label>
        )}
        {p.hint && <p className={panelHint}>{p.hint}</p>}
      </div>
    </PickItem>
  );
}

/** An effect a step can run (everything but Plain) — the keys of the preview thumbnails. */
type FxOrderEffectId = Exclude<Op2FxOrderEffect, 'none'>;
const fxOrderIconBtn =
  'h-7 w-7 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] inline-flex items-center justify-center disabled:opacity-35';
const fxOrderRemoveBtn =
  'h-7 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-0.5';
const fxOrderTargetChip = (on: boolean) =>
  `h-7 px-2 rounded-md border text-[10.5px] transition-colors ${on ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)] font-semibold' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'}`;

/**
 * Effects pattern (2027-01-02; v3 the same day: "I want even normal words or big words to be in
 * here and also where it's easier to put them in and also where I can remove effects and add").
 * A prominent "+ Add effect" button opens the effect picker: every effect switched on in the
 * Effects list (plus Plain), each with its preview and its own one-tap targets — Normal words, Big
 * words, and Both where the effect can take either — so one tap adds that step straight away (an
 * effect that only runs on one kind keeps its rule visible: the other target is shown crossed out
 * with "Big words only" / "Normal words only"). Steps are compact cards: preview, effect name,
 * inline Normal words / Big words / Both target buttons (only the kinds the effect can take), a
 * clear ✕ Remove button and up / down reorder. A step whose effect is switched off afterwards
 * stays where it is, says so in amber and offers a one-tap "Turn on". At most 6 steps.
 */
export function FxOrderSteps(p: {
  steps: Op2FxOrderStep[];
  onChange: (v: Op2FxOrderStep[]) => void;
  /** What the picker offers: Plain, then the effects switched on in the Effects list. */
  choices: Op2FxOrderEffect[];
  /** The preview thumbnail of each effect (the same ones the Effects list draws). */
  thumbs: Partial<Record<FxOrderEffectId, Op2ThumbRender>>;
  thumb: { w: number; h: number };
  /** Switches an effect on in the Effects list (for a step that uses a switched-off effect). */
  onEnable: (fx: FxOrderEffectId) => void;
  /** Opens the add-effect picker straight away (tests). */
  openAdd?: boolean;
}) {
  const uid = useId();
  const [adding, setAdding] = useState(p.openAdd ?? false);
  const set = (i: number, patch: Partial<Op2FxOrderStep>) => p.onChange(p.steps.map((st, j) => (j === i ? { ...st, ...patch } : st)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= p.steps.length) return;
    const next = [...p.steps];
    [next[i], next[j]] = [next[j], next[i]];
    p.onChange(next);
  };
  const add = (fx: Op2FxOrderEffect, target: Op2FxKind) => {
    const next = op2FxOrderAddStep(p.steps, fx, target);
    if (next !== p.steps) p.onChange(next);
  };
  const counts = Array.from({ length: OP2_FX_ORDER_RANGES.count[1] - OP2_FX_ORDER_RANGES.count[0] + 1 }, (_, i) => OP2_FX_ORDER_RANGES.count[0] + i);
  // the picker's previews are a little bigger than the cards', small enough for a 3-column grid on a phone
  const tileScale = Math.min(1.15, 72 / p.thumb.w);
  const tile = { w: Math.round(p.thumb.w * tileScale), h: Math.round(p.thumb.h * tileScale) };
  const atMax = p.steps.length >= OP2_FX_ORDER_RANGES.stepsMax;
  return (
    <div className="space-y-2" data-testid="op2-fx-order-steps">
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="op2-fx-order-add"
          aria-expanded={adding}
          aria-controls={`${uid}-add`}
          disabled={atMax}
          onClick={() => setAdding((v) => !v)}
          className={`h-9 flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 rounded-md border text-[12px] font-semibold disabled:opacity-40 ${
            adding ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text-primary)]' : 'border-[var(--accent)]/60 bg-[var(--accent)]/10 text-[var(--text-primary)]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" /> Add effect
        </button>
        <span className="text-[10.5px] text-[var(--text-muted)] shrink-0" data-testid="op2-fx-order-total">
          {p.steps.length} of {OP2_FX_ORDER_RANGES.stepsMax} steps
        </span>
      </div>
      {atMax && (
        <p className={panelHint} data-testid="op2-fx-order-max">
          {OP2_FX_ORDER_RANGES.stepsMax} steps is the most: remove one to add another.
        </p>
      )}
      {adding && !atMax && (
        <div id={`${uid}-add`} data-testid="op2-fx-order-picker" className="rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-input)]/40 p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="block text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Add an effect — tap Normal words or Big words</span>
            <button type="button" data-testid="op2-fx-order-add-done" className={`${panelBtn} shrink-0`} onClick={() => setAdding(false)}>
              Done
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {p.choices.map((fx) => {
              const tileLabel = fx === 'none' ? 'Plain' : OP2_FX_ORDER_EFFECT_LABELS[fx];
              const tileThumb = fx === 'none' ? undefined : p.thumbs[fx];
              const kinds = OP2_FX_ORDER_EFFECT_KINDS[fx];
              const note = op2FxOrderTargetNote(fx);
              return (
                <div key={fx} data-testid={`op2-fx-order-pick-${fx}`} className="flex flex-col items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]/30 p-1.5 min-w-0">
                  {fx === 'none' ? (
                    <span className="flex items-center justify-center rounded-[5px] bg-black/40 text-[var(--text-muted)]" style={{ width: tile.w, height: tile.h }} aria-hidden="true">
                      <Minus className="w-4 h-4" />
                    </span>
                  ) : tileThumb ? (
                    <EffectThumb render={tileThumb} w={tile.w} h={tile.h} label={tileLabel} />
                  ) : (
                    <span className="block rounded-[5px] bg-black/40" style={{ width: tile.w, height: tile.h }} aria-hidden="true" />
                  )}
                  <span className="block w-full text-center text-[10px] leading-tight text-[var(--text-secondary)]">{tileLabel}</span>
                  <div className="w-full space-y-1">
                    {(['normal', 'big'] as const).map((k) => {
                      const ok = (kinds as readonly string[]).includes(k);
                      return (
                        <button
                          key={k}
                          type="button"
                          disabled={!ok}
                          aria-label={ok ? `Add ${tileLabel} for ${OP2_FX_KIND_LABELS[k]}` : `${tileLabel} does not run on ${OP2_FX_KIND_LABELS[k].toLowerCase()}`}
                          data-testid={`op2-fx-order-add-${fx}-${k}`}
                          onClick={() => add(fx, k)}
                          className={`block w-full rounded border px-1 py-1 text-[9.5px] leading-tight text-center ${
                            ok ? 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-primary)]' : 'border-dashed border-[var(--border-subtle)] text-[var(--text-muted)] line-through opacity-50'
                          }`}
                        >
                          {OP2_FX_KIND_LABELS[k]}
                        </button>
                      );
                    })}
                    {(kinds as readonly string[]).includes('both') && (
                      <button
                        type="button"
                        aria-label={`Add ${tileLabel} for Both`}
                        data-testid={`op2-fx-order-add-${fx}-both`}
                        onClick={() => add(fx, 'both')}
                        className="block w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1 py-1 text-[9.5px] leading-tight text-center text-[var(--text-primary)]"
                      >
                        {OP2_FX_KIND_LABELS.both}
                      </button>
                    )}
                  </div>
                  {note && <span className="block w-full text-center text-[9px] leading-tight text-[var(--text-muted)]">{note}</span>}
                </div>
              );
            })}
          </div>
          {p.choices.length === 1 && <p className={panelHint}>No effect is switched on yet: turn one on in Effects (below) to add it here.</p>}
        </div>
      )}
      {p.steps.map((st, i) => {
        const label = st.effect === 'none' ? 'Plain' : OP2_FX_ORDER_EFFECT_LABELS[st.effect];
        const off = st.effect !== 'none' && !p.choices.includes(st.effect);
        const preview = st.effect === 'none' ? undefined : p.thumbs[st.effect];
        return (
          <div key={i} data-testid={`op2-fx-order-step-${i}`} className={`rounded-lg border bg-[var(--bg-input)]/30 ${off ? 'border-amber-500/50' : 'border-[var(--border-subtle)]'}`}>
            <div className="flex items-center gap-1.5 p-2">
              <span className={`shrink-0 block ${off ? 'opacity-40' : ''}`}>
                {st.effect === 'none' ? (
                  <span className="flex items-center justify-center rounded-[5px] bg-black/40 text-[var(--text-muted)]" style={{ width: p.thumb.w, height: p.thumb.h }} aria-hidden="true">
                    <Minus className="w-4 h-4" />
                  </span>
                ) : preview ? (
                  <EffectThumb render={preview} w={p.thumb.w} h={p.thumb.h} label={label} />
                ) : (
                  <span className="block rounded-[5px] bg-black/40" style={{ width: p.thumb.w, height: p.thumb.h }} aria-hidden="true" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Step {i + 1}</span>
                <span className={`block text-[12px] font-semibold leading-tight break-words ${off ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>{label}</span>
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button type="button" aria-label={`Move step ${i + 1} up`} title="Move up" data-testid={`op2-fx-order-up-${i}`} className={fxOrderIconBtn} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button type="button" aria-label={`Move step ${i + 1} down`} title="Move down" data-testid={`op2-fx-order-down-${i}`} className={fxOrderIconBtn} disabled={i === p.steps.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button type="button" aria-label={`Remove step ${i + 1}`} title="Remove step" data-testid={`op2-fx-order-del-${i}`} className={fxOrderRemoveBtn} onClick={() => p.onChange(p.steps.filter((_, j) => j !== i))}>
                  <X className="w-3 h-3" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1 px-2 pb-2" role="group" aria-label={`Step ${i + 1} applies to`}>
              {OP2_FX_ORDER_EFFECT_KINDS[st.effect].map((k) => {
                const on = st.target === k;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    data-testid={`op2-fx-order-target-${i}-${k}`}
                    onClick={() => set(i, { target: k })}
                    className={fxOrderTargetChip(on)}
                  >
                    {OP2_FX_KIND_LABELS[k]}
                  </button>
                );
              })}
              <label className="ml-auto flex items-center gap-1 text-[10px] text-[var(--text-muted)] shrink-0">
                Lasts
                <select
                  aria-label={`Step ${i + 1} lasts`}
                  data-testid={`op2-fx-order-count-${i}`}
                  className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1 text-[10.5px] text-[var(--text-primary)]"
                  value={st.count}
                  onChange={(e) => set(i, { count: Number(e.target.value) })}
                >
                  {counts.map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? '1 line' : `${n} lines`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {off && (
              <div className="flex items-center justify-between gap-2 px-2 pb-2 -mt-1">
                <span className="text-[10.5px] leading-snug text-amber-500 min-w-0">Switched off in Effects — this step does not run.</span>
                <button type="button" data-testid={`op2-fx-order-enable-${i}`} className={`${panelBtn} shrink-0`} onClick={() => p.onEnable(st.effect as FxOrderEffectId)}>
                  Turn on
                </button>
              </div>
            )}
          </div>
        );
      })}
      {p.steps.length === 0 && <p className={panelHint}>No steps yet: tap Add effect and pick Normal words or Big words to put an effect in the order.</p>}
    </div>
  );
}

/** A letter-case choice (v22): a labelled dropdown, because six choices do not fit one row at 360 px. */
function CaseSelect<T extends string>(p: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void; testId?: string }) {
  return (
    <PickItem label={p.label}>
      <label className="block min-w-0 space-y-1">
        <span className="block text-[11px] text-[var(--text-muted)]">{p.label}</span>
        <select aria-label={p.label} data-testid={p.testId} className={`${panelInput} w-full`} value={p.value} onChange={(e) => p.onChange(e.target.value as T)}>
          {p.options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    </PickItem>
  );
}

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts uploaded on this device (font override). */
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
  /** The project's aspect (the effect thumbnails' shape). */
  aspectRatio?: AspectRatio;
}

export const Ourplaylist2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont, aspectRatio }) => {
  const s = ourplaylist2Settings(style);
  const previewKey = usePreviewKey();
  const thumb = thumbSize(aspectRatio);
  // thumbnail renderers, made again only when the settings (or the style around them) change
  const op2Src = style.ourplaylist2;
  const thumbs = useMemo(() => {
    const cur = ourplaylist2Settings(style);
    return Object.fromEntries(OP2_EFFECT_ORDER.map((id) => [id, op2ThumbRenderer(style, op2EffectPreview(id, cur), id, cur.lineSize)])) as Record<Op2EffectId, Op2ThumbRender>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [op2Src, style.customFontFamily, style.textCase, style.blurProfanity]);
  const set = (patch: Partial<Ourplaylist2Settings>) => onUpdateStyle({ ourplaylist2: { ...s, ...patch } });
  // 2026-12-30 ('the side corner and bottoms symbols don't work at all'): 'Hide symbols while these
  // effects are on' (Word explode / Closing bars) hid the star and the corner symbols even with their
  // own switches on, with nothing on the rows to say so. It is off by default now; if it is on, the
  // symbol rows say which effect hides them and bring them back in one tap (or when their switch is
  // turned on).
  const symbolsHiddenBy = wordFxHiddenBy(s.wordFx);
  const showSymbols = () => set({ wordFx: { ...s.wordFx, hideSymbols: false } });
  const hiddenNote = (on: boolean, id: string) =>
    on && symbolsHiddenBy ? (
      <>
        Hidden while {symbolsHiddenBy} is on.{' '}
        <button type="button" data-testid={`op2-fx-show-symbols-${id}`} className="underline font-semibold" onClick={showSymbols}>
          Show symbols
        </button>
      </>
    ) : undefined;
  // v11: the colours as drawn (after Saturation / Brightness / Hue shift) and the combo's own ones
  const info = op2ColorInfo(s);
  const cur = info.colors;
  const base = info.base;
  // own colours: still exactly two (the text on each is the other one); edits start from the combo's own colours
  const setColour = (patch: Partial<Ourplaylist2Settings>) => set({ ...base, ...patch, palette: 'custom' });
  // the chips show every combo with the current intensity, so what you pick is what you get
  const chip = (c: { bgDark: string; bgLight: string }) => op2ApplyIntensity(c, s).colors;
  const intensityTouched = s.darkSat !== 100 || s.darkBright !== 100 || s.lightSat !== 100 || s.lightBright !== 100 || s.hueShift !== 0;

  // ---- effect rows (2026-12-26): the shared EffectPicker - each effect a row with a live thumbnail
  // (tap = 5 s in the player, not saved), an on / off switch and a gear that opens its settings
  const fx: Record<Op2EffectId, { label: string; hint: string; note?: React.ReactNode; on: boolean; toggle: () => void; settings: () => React.ReactNode }> = {
    sweep: {
      label: 'Line sweep',
      hint: 'A deep, glowing light passes through the inside of the letters once the text is complete (a big word once it is fully shown), and always finishes before the text leaves.',
      on: s.sweepOn,
      toggle: () => set({ sweepOn: !s.sweepOn }),
      settings: () => (
        <>
          <PatternPicker
            label="Sweep pattern"
            testId="op2-sweep-pattern"
            unit={s.sweepTarget === 'normal' ? 'line' : 'word'}
            countLabels={{ every: 'Every Nth line / big word', picked: 'Normal lines, then big words, counted over the song (1, 3, 5-7)' }}
            hint={s.sweepTarget === 'both' ? 'Both: normal lines are counted among the normal lines, big words among the big words, each over the whole song.' : undefined}
            pattern={{ kind: s.sweepTarget, pick: s.sweepPick, every: s.sweepEvery, picked: s.sweepPicked }}
            onChange={(v) => set({ sweepTarget: v.kind, sweepPick: v.pick, sweepEvery: v.every, sweepPicked: v.picked })}
          />
          <span className={capCls}>Sweep colour</span>
          <PSeg<Op2SweepColorMode>
            label="Sweep colour"
            value={s.sweepColorMode}
            options={[
              ['opposite', 'Opposite colour'],
              ['white', 'White'],
            ]}
            onChange={(v) => set({ sweepColorMode: v })}
          />
          <PSlider label="Sweep length" value={s.sweepMs} min={TR.sweepMs[0]} max={TR.sweepMs[1]} step={50} unit=" ms" onChange={(v) => set({ sweepMs: v })} />
          <Advanced testId="op2-sweep-advanced">
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Core thickness" value={s.sweepWidth} min={TR.sweepWidth[0]} max={TR.sweepWidth[1]} step={5} unit="%" onChange={(v) => set({ sweepWidth: v })} />
              <PSlider label="Sweep opacity" value={s.sweepOpacity} min={TR.sweepOpacity[0]} max={TR.sweepOpacity[1]} unit="%" onChange={(v) => set({ sweepOpacity: v })} />
              <PSlider label="Glow" value={s.sweepGlow} min={TR.sweepGlow[0]} max={TR.sweepGlow[1]} unit="%" onChange={(v) => set({ sweepGlow: v })} />
              <PSlider label="Tilt" value={s.sweepAngle} min={TR.sweepAngle[0]} max={TR.sweepAngle[1]} unit="°" onChange={(v) => set({ sweepAngle: v })} />
            </div>
            <PToggle label="Own sweep colour" checked={s.sweepColorMode === 'custom'} onChange={(v) => set({ sweepColorMode: v ? 'custom' : 'opposite' })} />
            {s.sweepColorMode === 'custom' && <PColor label="Own sweep colour" value={s.sweepColor} onChange={(v) => set({ sweepColor: v })} />}
            <p className={panelHint}>Opposite colour (default) is the other colour of the pair, so the style stays two colours. White adds a white shine inside the letters. The light never leaves the letters, and it is shortened so it is always over at least 0.15 s before the text leaves.</p>
            <PToggle label="Right to left" checked={s.sweepReverse} onChange={(v) => set({ sweepReverse: v })} />
          </Advanced>
        </>
      ),
    },
    spacing: {
      label: 'Text spacing',
      hint: "Each big word's letter spacing animates smoothly. It takes as long as the word is sung: a quick word settles fast, a held word slowly opens up. Joined script faces (Font changer) keep their own spacing.",
      on: s.spacingOn,
      toggle: () => set({ spacingOn: !s.spacingOn }),
      settings: () => (
        <>
          <PatternPicker
            label="Spacing pattern"
            testId="op2-spacing-pattern"
            unit="word"
            pattern={op2SpacingPattern(s)}
            onChange={(v) => set({ spacingKind: v.kind, spacingPick: v.pick, spacingEvery: v.every, spacingPicked: v.picked })}
          />
          <span className={capCls}>Spacing moves</span>
          <PSeg<Op2SpacingDir>
            label="Spacing moves"
            value={s.spacingDir}
            options={[
              ['out', 'Normal → wide'],
              ['in', 'Wide → normal'],
              ['alternate', 'By turns'],
            ]}
            onChange={(v) => set({ spacingDir: v })}
          />
          <PSlider label="Intensity" value={s.spacingIntensity} min={TR.spacingIntensity[0]} max={TR.spacingIntensity[1]} unit="%" onChange={(v) => set({ spacingIntensity: v })} />
          <Advanced testId="op2-spacing-advanced">
            <PSlider label="Pace (of the word's length)" value={s.spacingPace} min={TR.spacingPace[0]} max={TR.spacingPace[1]} step={5} unit="%" onChange={(v) => set({ spacingPace: v })} />
            <p className={panelHint}>100 % = the whole sung word (0.2 - 4 s); lower = it gets there sooner and holds. The word is sized for its widest spacing, so it never resizes while the letters move.</p>
          </Advanced>
        </>
      ),
    },
    font: {
      label: 'Font changer',
      hint: 'Big words in the same font list every style uses (Primo v2\'s list: Coolvetica Rg, Arial, Arial Narrow, Plus Jakarta Sans, Fraunces, DM Sans, Syne, Oswald, JetBrains Mono, Playfair Display, Vogue, Mickten, Berkshire Swash, Bebas Neue, Victory Striker Sans, Might, Breaking, Marathon, Biscora), or Two faces — every big word alternates Mickten → Coolvetica Rg → repeat, each face with its own letter case and its own size (Face A size / Face B size). Picked per word (the same every time you play or export), never the same face twice in a row.',
      on: s.fontRandOn,
      toggle: () => set({ fontRandOn: !s.fontRandOn }),
      settings: () => (
        <>
          {s.fontRandPick === 'alternate' ? (
            <p className={panelHint}>Every big word alternates — Face A, Face B, Face A… (the “Use on” / “Every N” choices apply to Random and In turn; for only some big words alternating, pick In turn with just those two faces selected).</p>
          ) : (
            <>
              <span className={capCls}>Use on</span>
              <PSeg<Op2FontApply>
                label="Use on"
                value={s.fontRandApply}
                options={[
                  ['first', 'First big word'],
                  ['last', 'Last big word'],
                  ['every', 'Every N'],
                ]}
                onChange={(v) => set({ fontRandApply: v })}
              />
              {s.fontRandApply === 'every' && <PSlider label="Every Nth big word" value={s.fontRandEvery} min={TR.fontRandEvery[0]} max={TR.fontRandEvery[1]} onChange={(v) => set({ fontRandEvery: v })} />}
            </>
          )}
          <Op2FontPicker
            value={s.fontRandList}
            pick={s.fontRandPick}
            onChange={(v) => set({ fontRandList: v })}
            onPick={(v) => set({ fontRandPick: v })}
            altA={s.fontRandAltA}
            altB={s.fontRandAltB}
            altStart={s.fontRandAltStart}
            onAltA={(v) => set({ fontRandAltA: v })}
            onAltB={(v) => set({ fontRandAltB: v })}
            onAltStart={(v) => set({ fontRandAltStart: v })}
            altACase={s.fontRandAltACase}
            altBCase={s.fontRandAltBCase}
            onAltACase={(v) => set({ fontRandAltACase: v })}
            onAltBCase={(v) => set({ fontRandAltBCase: v })}
            altASize={s.fontRandAltASize}
            altBSize={s.fontRandAltBSize}
            onAltASize={(v) => set({ fontRandAltASize: v })}
            onAltBSize={(v) => set({ fontRandAltBSize: v })}
          />
          <Advanced testId="op2-font-advanced">
            <CaseSelect<Op2FontCase>
              label="Letter case (these faces)"
              value={s.fontRandCase}
              options={OP2_FONT_CASES.map((c) => [c, OP2_FONT_CASE_LABELS[c]] as const)}
              onChange={(v) => set({ fontRandCase: v })}
              testId="op2-font-case"
            />
            {/* Two faces: each face has its own size (Face A size / Face B size, above), so the shared Font size is for Random / In turn */}
            {s.fontRandPick !== 'alternate' && <PSlider label="Font size" value={s.fontRandSize} min={TR.fontRandSize[0]} max={TR.fontRandSize[1]} step={5} unit="%" onChange={(v) => set({ fontRandSize: v })} />}
          </Advanced>
        </>
      ),
    },
    fade: {
      label: 'Fade in text',
      hint: 'Normal lines: each word fades (and rises a touch) in as it is sung.',
      on: s.fadeOn,
      toggle: () => set({ fadeOn: !s.fadeOn }),
      settings: () => (
        <>
          <PatternPicker
            label="Fade pattern"
            testId="op2-fade-pattern"
            unit="line"
            kinds={['normal']}
            pattern={op2FadePattern(s)}
            onChange={(v) => set({ fadeKind: v.kind, fadePick: v.pick, fadeEvery: v.every, fadePicked: v.picked })}
          />
          <PSlider label="Fade length" value={s.fadeMs} min={TR.fadeMs[0]} max={TR.fadeMs[1]} step={50} unit=" ms" onChange={(v) => set({ fadeMs: v })} />
          <Advanced testId="op2-fade-advanced">
            <PSlider label="Rise while fading" value={s.fadeRise} min={TR.fadeRise[0]} max={TR.fadeRise[1]} unit="%" onChange={(v) => set({ fadeRise: v })} />
          </Advanced>
        </>
      ),
    },
    // ---- v23 (reference clips 1000043260 / 1000043261) ----
    ghost: {
      label: 'Ghost big word',
      hint: 'The word being typed shows again in huge, dim block letters behind the line (reference clip 1000043260). Choose which words take it, its size, opacity and letter case.',
      on: s.ghostOn,
      toggle: () => set({ ghostOn: !s.ghostOn }),
      settings: () => (
        <>
          <PatternPicker label="Ghost pattern" testId="op2-ghost-pattern" unit="word" kinds={['normal']} pattern={s.ghostPattern} onChange={(v) => set({ ghostPattern: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Ghost size" value={s.ghostSize} min={TR.ghostSize[0]} max={TR.ghostSize[1]} unit="% of height" onChange={(v) => set({ ghostSize: v })} />
            <PSlider label="Ghost opacity" value={s.ghostOpacity} min={TR.ghostOpacity[0]} max={TR.ghostOpacity[1]} unit="%" onChange={(v) => set({ ghostOpacity: v })} />
          </div>
          <CaseSelect<Op2WordCase> label="Ghost letter case" value={s.ghostCase} options={OP2_WORD_CASES.map((c) => [c, OP2_WORD_CASE_LABELS[c]] as const)} onChange={(v) => set({ ghostCase: v })} testId="op2-ghost-case" />
          <p className={panelHint}>The whole word in the big-word face, centred behind the line, in the text colour at the opacity above (fitted to the frame width when it would be wider). It sits behind the line and the normal words stay on top.</p>
        </>
      ),
    },
    iris: {
      label: 'Circle iris',
      hint: 'A circle of the current colours grows over the inverted ones across the line (reference clip 1000043260): outside it the screen and the text are the other colour of the pair, inside the current colours.',
      on: s.irisOn,
      toggle: () => set({ irisOn: !s.irisOn }),
      settings: () => (
        <>
          <PatternPicker label="Iris pattern" testId="op2-iris-pattern" unit="line" pattern={s.irisPattern} onChange={(v) => set({ irisPattern: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Start size" value={s.irisFrom} min={TR.irisFrom[0]} max={TR.irisFrom[1]} unit="%" onChange={(v) => set({ irisFrom: v })} />
            <PSlider label="End size" value={s.irisTo} min={TR.irisTo[0]} max={TR.irisTo[1]} unit="%" onChange={(v) => set({ irisTo: v })} />
          </div>
          <Advanced testId="op2-iris-advanced">
            <PSlider label="Pace" value={s.irisPace} min={TR.irisPace[0]} max={TR.irisPace[1]} step={5} unit="% of the line" onChange={(v) => set({ irisPace: v })} />
            <PSlider label="Soft edge" value={s.irisSoft} min={TR.irisSoft[0]} max={TR.irisSoft[1]} unit="% of radius" onChange={(v) => set({ irisSoft: v })} />
            <PToggle label="Shrink instead of grow" checked={s.irisReverse} onChange={(v) => set({ irisReverse: v })} />
            <p className={panelHint}>Sizes are % of the radius that reaches the frame&apos;s corner: 0 % is a point in the middle, 100 % fills the frame. Pace is how much of the line&apos;s time on screen the circle takes to grow (100 % = all of it).</p>
          </Advanced>
        </>
      ),
    },
    zoom: {
      label: 'Big-word zoom burst',
      hint: 'A big word comes in huge and snaps down to its own size (reference clip 1000043261). Choose which big words take it, how big they start, how long the burst lasts and how it settles.',
      on: s.zoomOn,
      toggle: () => set({ zoomOn: !s.zoomOn }),
      settings: () => (
        <>
          <PatternPicker label="Zoom pattern" testId="op2-zoom-pattern" unit="word" kinds={['big']} pattern={s.zoomPattern} onChange={(v) => set({ zoomPattern: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Starts at" value={s.zoomFrom} min={TR.zoomFrom[0]} max={TR.zoomFrom[1]} step={10} unit="%" onChange={(v) => set({ zoomFrom: v })} />
            <PSlider label="Burst length" value={s.zoomMs} min={TR.zoomMs[0]} max={TR.zoomMs[1]} step={10} unit=" ms" onChange={(v) => set({ zoomMs: v })} />
          </div>
          <CaseSelect<Op2ZoomEase> label="Settle" value={s.zoomEase} options={OP2_ZOOM_EASES.map((e) => [e, OP2_ZOOM_EASE_LABELS[e]] as const)} onChange={(v) => set({ zoomEase: v })} testId="op2-zoom-ease" />
          <p className={panelHint}>The word is scaled about the middle of the frame from &ldquo;Starts at&rdquo; (100 % = its normal size) down to its own size over the burst length, from the moment the word first shows. Fast settle is the reference&apos;s quick landing.</p>
        </>
      ),
    },
    band: {
      label: 'Band backdrop',
      hint: 'A full-width band of the current screen colour crosses the frame while the line is on (reference clip 1000043261). The frame outside it is the other colour of the pair and the text swaps with the band, so it stays readable.',
      on: s.bandOn,
      toggle: () => set({ bandOn: !s.bandOn }),
      settings: () => (
        <>
          <PatternPicker label="Band pattern" testId="op2-band-pattern" unit="line" pattern={s.bandPattern} onChange={(v) => set({ bandPattern: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Band height" value={s.bandHeight} min={TR.bandHeight[0]} max={TR.bandHeight[1]} unit="%" onChange={(v) => set({ bandHeight: v })} />
            <PSlider label="Band position" value={s.bandY} min={TR.bandY[0]} max={TR.bandY[1]} unit="%" onChange={(v) => set({ bandY: v })} />
          </div>
          <CaseSelect<Op2BandIn> label="Comes in" value={s.bandIn} options={OP2_BAND_INS.map((e) => [e, OP2_BAND_IN_LABELS[e]] as const)} onChange={(v) => set({ bandIn: v })} testId="op2-band-in" />
          <CaseSelect<Op2BandOut> label="Goes out" value={s.bandOut} options={OP2_BAND_OUTS.map((e) => [e, OP2_BAND_OUT_LABELS[e]] as const)} onChange={(v) => set({ bandOut: v })} testId="op2-band-out" />
          <Advanced testId="op2-band-advanced">
            <PSlider label="Wavy edges" value={s.bandWave} min={TR.bandWave[0]} max={TR.bandWave[1]} unit="%" onChange={(v) => set({ bandWave: v })} />
            <PSlider label="In / out length" value={s.bandMs} min={TR.bandMs[0]} max={TR.bandMs[1]} step={20} unit=" ms" onChange={(v) => set({ bandMs: v })} />
            <p className={panelHint}>Band height and position are % of the frame height (position 0 = the middle, negative = higher). Wavy edges 100 % = 3 % of the frame height.</p>
          </Advanced>
        </>
      ),
    },
    big: {
      label: 'Big words',
      hint: 'Lines that come in as huge words, one word at a time.',
      on: s.bigRule !== 'none',
      toggle: () => set({ bigRule: s.bigRule === 'none' ? 'alternate' : 'none' }),
      settings: () => (
        <>
          <span className="text-[11px] text-[var(--text-muted)]">Which lines go big (one huge word at a time)</span>
          <PSeg<Op2BigRule>
            label="Which lines go big"
            value={s.bigRule}
            options={[
              ['alternate', 'Every other'],
              ['short', 'Short lines'],
              ['all', 'All'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ bigRule: v })}
          />
          <PSlider label="Most words on a normal line" value={s.normalMaxWords} min={1} max={6} unit=" words" onChange={(v) => set({ normalMaxWords: v })} />
          <div className="grid grid-cols-2 gap-3">
            {s.bigRule === 'alternate' && <PSlider label="Big on every" value={s.bigEvery} min={2} max={6} unit={s.bigEvery === 2 ? 'nd line' : s.bigEvery === 3 ? 'rd line' : 'th line'} onChange={(v) => set({ bigEvery: v })} />}
            {s.bigRule === 'short' && <PSlider label="Big only up to" value={s.bigMaxWords} min={1} max={6} unit=" words" onChange={(v) => set({ bigMaxWords: v })} />}
            <PSlider label="Big size" value={s.bigSize} min={30} max={150} unit="%" onChange={(v) => set({ bigSize: v })} />
            <PSlider label="Big width" value={s.bigSqueeze} min={30} max={140} unit="%" onChange={(v) => set({ bigSqueeze: v })} />
          </div>
          <CaseSelect<Op2BigCase>
            label="Big words letter case"
            value={s.bigCase}
            options={OP2_BIG_CASES.filter((c) => c !== 'asis' || s.bigCase === 'asis').map((c) => [c, OP2_BIG_CASE_LABELS[c]] as const)}
            onChange={(v) => set({ bigCase: v, bigCaps: v === 'upper' })}
            testId="op2-big-case"
          />
          <p className={panelHint}>Every other (default): every 2nd line comes in as big words, one huge word at a time, however long the line is. A lyric line longer than "Most words on a normal line" (4) shows its first words as a normal line and the rest as big words, then the next line starts normal again. Big words always fit the frame width; Big width 100 % = the font's own best width.</p>
        </>
      ),
    },
    script: {
      label: 'Script overlay',
      hint: 'The big word again in a handwritten script (Italianno), in front of it like a signature over block letters; the block word behind fades.',
      on: s.scriptOn,
      toggle: () => set({ scriptOn: !s.scriptOn }),
      settings: () => (
        <>
          <PSeg<Op2ScriptLines>
            label="Which lines"
            value={s.scriptLines}
            options={[
              ['all', 'Every big-word line'],
              ['alternate', 'Every other'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ scriptLines: v })}
          />
          <PSeg<Op2ScriptWords>
            label="Which words"
            value={s.scriptWords}
            options={[
              ['all', 'All words'],
              ['first', 'First'],
              ['last', 'Last'],
            ]}
            onChange={(v) => set({ scriptWords: v })}
          />
          {s.scriptWords !== 'all' && <PSlider label={`${s.scriptWords === 'first' ? 'First' : 'Last'} how many words`} value={s.scriptCount} min={1} max={4} onChange={(v) => set({ scriptCount: v })} />}
          <PSeg<Op2ScriptColorMode>
            label="Script colour"
            value={s.scriptColorMode}
            options={[
              ['custom', 'Own colour'],
              ['ink', 'Text colour'],
            ]}
            onChange={(v) => set({ scriptColorMode: v })}
          />
          {s.scriptColorMode === 'custom' && <PColor label="Script colour" value={s.scriptColor} onChange={(v) => set({ scriptColor: v })} />}
          {s.scriptColorMode === 'custom' && (
            <PToggle label="Follow invert" checked={s.scriptFollowInvert} onChange={(v) => set({ scriptFollowInvert: v })} />
          )}
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Script size" value={s.scriptSize} min={40} max={200} step={5} unit="%" onChange={(v) => set({ scriptSize: v })} />
            <PSlider label="Background word opacity" value={s.scriptBgOpacity} min={0} max={100} unit="%" onChange={(v) => set({ scriptBgOpacity: v })} />
            <PSlider label="Tilt" value={s.scriptRotate} min={-20} max={20} step={0.5} unit="°" onChange={(v) => set({ scriptRotate: v })} />
            <PSlider label="Sideways" value={s.scriptOffsetX} min={-60} max={60} unit="%" onChange={(v) => set({ scriptOffsetX: v })} />
            <PSlider label="Up / down" value={s.scriptOffsetY} min={-60} max={60} unit="%" onChange={(v) => set({ scriptOffsetY: v })} />
          </div>
          <p className={panelHint}>The script shows what the big word shows (word finisher syllables too) and stretches with it. Text colour inverts on every step; an own colour stays put unless Follow invert is on (then it flips to its opposite on the inverted screens). The watermark stays on top.</p>
        </>
      ),
    },
    extend: {
      label: 'Word extend',
      hint: "Only a word that is really held stretches: it is laid out again as one row with its vowel repeated (MAAAAAAN), scrolls left and brakes to a stop. Normal words never trigger it.",
      on: s.extendOn,
      toggle: () => set({ extendOn: !s.extendOn }),
      settings: () => (
        <>
          <PSeg<Op2ExtendLetter>
            label="Letter that repeats"
            value={s.extendLetter}
            options={[
              ['vowel', 'Last vowel (maaaan)'],
              ['last', 'Last letter (mannnn)'],
            ]}
            onChange={(v) => set({ extendLetter: v })}
          />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Held at least" value={s.extendMinSec} min={R.extendMinSec[0]} max={R.extendMinSec[1]} step={0.05} digits={2} unit=" s" onChange={(v) => set({ extendMinSec: v })} />
            <PSlider label="Times a typical word" value={s.extendRatio} min={R.extendRatio[0]} max={R.extendRatio[1]} step={0.1} digits={1} unit="x" onChange={(v) => set({ extendRatio: v })} />
            <PSlider label="Repeated letters opacity" value={s.extendAlpha} min={R.extendAlpha[0]} max={R.extendAlpha[1]} unit="%" onChange={(v) => set({ extendAlpha: v })} />
            <PSlider label="Scroll speed" value={s.extendSpeed} min={R.extendSpeed[0]} max={R.extendSpeed[1]} step={5} unit="%" onChange={(v) => set({ extendSpeed: v })} />
          </div>
        </>
      ),
    },
    pop: {
      label: 'Word pop',
      hint: 'The word springs in and one echo copy of it scales out and fades.',
      on: s.popOn,
      toggle: () => set({ popOn: !s.popOn }),
      settings: () => (
        <>
          <PSeg<Op2PopTarget>
            label="Which words"
            value={s.popTarget}
            options={[
              ['big', 'Big words'],
              ['last', 'Last word of a line'],
              ['all', 'Every word'],
            ]}
            onChange={(v) => set({ popTarget: v })}
          />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Burst size" value={s.popSize} min={R.popSize[0]} max={R.popSize[1]} step={5} unit="%" onChange={(v) => set({ popSize: v })} />
            <PSlider label="Pop length" value={s.popMs} min={R.popMs[0]} max={R.popMs[1]} step={10} unit=" ms" onChange={(v) => set({ popMs: v })} />
          </div>
        </>
      ),
    },
    liq2: {
      label: 'Liquid text v2',
      hint: "One drip at a time: the letter itself flows down into a long drip that falls away, while the letter springs back. The text's own pixels are warped (GPU); without GPU support the text stays clean.",
      on: s.liq2On,
      toggle: () => set({ liq2On: !s.liq2On }),
      settings: () => (
        <>
          <button type="button" className={panelBtn} data-testid="op2-liq2-look" onClick={() => set({ ...OP2_FX_PRESETS.liq2 })}>
            Reference look (dark grey on light grey)
          </button>
          <PSeg<Op2FxTarget> label="On" value={s.liq2Target} options={FX_TARGETS} onChange={(v) => set({ liq2Target: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Drip pace" value={s.liq2Every} min={R.liq2Every[0]} max={R.liq2Every[1]} step={0.01} digits={2} unit=" s" onChange={(v) => set({ liq2Every: v })} />
            <PSlider label="Drip length" value={s.liq2Length} min={R.liq2Length[0]} max={R.liq2Length[1]} step={5} unit="%" onChange={(v) => set({ liq2Length: v })} />
            <PSlider label="Drip width" value={s.liq2Width} min={R.liq2Width[0]} max={R.liq2Width[1]} step={5} unit="%" onChange={(v) => set({ liq2Width: v })} />
          </div>
          <PSeg<string>
            label="Drips at a time"
            value={String(s.liq2Count)}
            options={[
              ['0', 'Auto'],
              ['1', '1'],
              ['2', '2'],
              ['3', '3'],
              ['4', '4'],
            ]}
            onChange={(v) => set({ liq2Count: Number(v) })}
          />
          <PSeg<Op2Liq2Timing>
            label="Next drip"
            value={s.liq2Timing}
            options={[
              ['overlap', 'Overlap slightly'],
              ['sequential', 'One after another'],
            ]}
            onChange={(v) => set({ liq2Timing: v })}
          />
          <PToggle label="Hollow drips from round letters (the counter stretches)" checked={s.liq2Hollow} onChange={(v) => set({ liq2Hollow: v })} />
          <p className={panelHint}>Letters are picked at random over the whole line (never the same one twice in a row). Auto = one drip at a time on a word or short line, more on long or fast lines. Overlap slightly = the next drip starts just before the last lets go (the reference). Big words drip from the moment they land; normal lines once complete. Pace 1.02 s and 100 % = the reference.</p>
        </>
      ),
    },
    stretch: {
      label: 'First-word stretch',
      hint: 'The first word of every normal line comes in stretched tall for a split second, then snaps back.',
      on: s.stretchOn,
      toggle: () => set({ stretchOn: !s.stretchOn }),
      settings: () => (
        <>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Stretch intensity" value={s.stretchIntensity} min={0} max={200} unit="%" onChange={(v) => set({ stretchIntensity: v })} />
            <PSlider label="Stretch length" value={s.stretchFrames} min={1} max={8} unit={s.stretchFrames === 1 ? ' frame' : ' frames'} onChange={(v) => set({ stretchFrames: v })} />
          </div>
          <PToggle label="Also on the first big word" checked={s.stretchBig} onChange={(v) => set({ stretchBig: v })} />
          <p className={panelHint}>The first word of every normal line comes in stretched tall for a split second, then snaps back. 100 % = the reference (5.3x as tall, 1.8x as wide, 2 frames); 0 % = off.</p>
        </>
      ),
    },
    fill: {
      label: 'Word fill-in',
      hint: 'A big word fills in as it is sung (outlined or dim until then).',
      on: s.fillOn,
      toggle: () => set({ fillOn: !s.fillOn }),
      settings: () => (
        <>
          <PSeg<OpFillMode>
            label="Fill moves"
            value={s.fillMode}
            options={[
              ['syllable', 'By syllable'],
              ['smooth', 'Smooth sweep'],
            ]}
            onChange={(v) => set({ fillMode: v })}
          />
          <span className="text-[11px] text-[var(--text-muted)]">Not sung yet</span>
          <PSeg<OpUnfilled>
            label="Not sung yet"
            value={s.fillUnfilled}
            options={[
              ['outline', 'Outline'],
              ['dim', 'Dim'],
            ]}
            onChange={(v) => set({ fillUnfilled: v })}
          />
          <PSeg<OpColorMode>
            label="Fill colour"
            value={s.fillColorMode}
            options={[
              ['ink', 'Text colour'],
              ['custom', 'Own colour'],
            ]}
            onChange={(v) => set({ fillColorMode: v })}
          />
          {s.fillColorMode === 'custom' && (
            <>
              <SwatchRow label="Fill colour swatches" colors={OP_FILL_SWATCHES} value={s.fillColor} onPick={(c) => set({ fillColor: c })} />
              <PColor label="Fill colour" value={s.fillColor} onChange={(v) => set({ fillColor: v })} />
            </>
          )}
          <p className={panelHint}>
            Only words that come in by syllables (syllable reveal or a word finisher) fill in: "CXN" fills, then "CXNNI", then the whole word, and it stays filled until the line ends. Plain one-step words just appear filled.
          </p>
        </>
      ),
    },
    strobe: {
      label: 'Strobe',
      hint: 'The two colours swap (or the frame dims) and back, in bursts as lines / big words land, or continuously.',
      on: s.blackOn,
      toggle: () => set({ blackOn: !s.blackOn }),
      settings: () => (
        <>
          <span className="text-[11px] text-[var(--text-muted)]">Each flash</span>
          <PSeg<Op2StrobeMode>
            label="Each strobe flash"
            value={s.blackMode}
            options={[
              ['swap', 'Swaps the two colours'],
              ['dim', 'Dims'],
            ]}
            onChange={(v) => set({ blackMode: v })}
          />
          <span className="text-[11px] text-[var(--text-muted)]">Strobe on</span>
          <PSeg<Op2BlackWhere>
            label="Strobe on"
            value={s.blackWhere}
            options={[
              ['lines', 'New lines'],
              ['big', 'Big words'],
              ['both', 'Both'],
              ['continuous', 'Continuous'],
            ]}
            onChange={(v) => set({ blackWhere: v })}
          />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Speed" value={s.blackRate} min={OP2_STROBE_RATE_MIN} max={OP2_STROBE_RATE_MAX} step={0.5} digits={1} unit=" /s" onChange={(v) => set({ blackRate: v })} />
            {s.blackMode === 'dim' && <PSlider label="Intensity" value={s.blackIntensity} min={0} max={100} unit="%" onChange={(v) => set({ blackIntensity: v })} />}
            {s.blackWhere !== 'continuous' && (
              <PSlider label="Burst length" value={s.blackMs} min={OP2_STROBE_BURST_MIN} max={OP2_STROBE_BURST_MAX} step={10} unit=" ms" onChange={(v) => set({ blackMs: v })} />
            )}
          </div>
          <p className={panelHint}>
            {s.blackMode === 'swap' ? 'The two colours swap and swap back' : 'The frame flashes dark and back, at Intensity darkness,'} Speed times a second ({s.blackWhere === 'continuous'
              ? 'the whole time lyrics are on screen'
              : `a ${(s.blackMs / 1000).toFixed(2)} s burst ≈ ${Math.max(1, Math.round((s.blackMs / 1000) * s.blackRate))} flashes as each ${s.blackWhere === 'big' ? 'big word' : s.blackWhere === 'both' ? 'new line or big word' : 'new line'} lands`}).
            Same in the preview and the export, on whole frames: up to {OP2_STROBE_RATE_MAX} flashes a second (at 30 fps that is 1 frame on, 1 frame off; a 24 fps export caps it at 12 / s so there is always at least one clear frame between flashes).
            {s.blackRate > 3 ? ' Fast strobes can affect viewers with photosensitive epilepsy.' : ''}
          </p>
        </>
      ),
    },
    shadow: {
      label: 'Text shadow',
      hint: 'A shadow or glow under the lyrics (and the watermark, if you like).',
      on: s.textShadow.preset !== 'none',
      toggle: () => set({ textShadow: applyTextShadowPreset(s.textShadow, s.textShadow.preset === 'none' ? 'soft' : 'none') }),
      settings: () => <TextShadowControls value={s.textShadow} onChange={(v) => set({ textShadow: v })} testId="op2-shadow" />,
    },
    starBorder: {
      label: 'Star border',
      hint: 'A comet of light with a fading trail runs at a steady speed round the text, the watermark, the bottom symbol and / or the corner symbols (their own shape, or a box). Speed-ups & bursts (off by default) adds a fast lap or pulse on each new line.',
      on: s.starBorder.on,
      toggle: () => set({ starBorder: { ...s.starBorder, on: !s.starBorder.on } }),
      settings: () => <StarBorderControls value={s.starBorder} onChange={(v) => set({ starBorder: v })} />,
    },
    electric: {
      label: 'Electric',
      hint: 'Electric strands crackle round the outline of the text, the watermark, the bottom symbol and / or the corner symbols, with arcs jumping between edges (Speed-ups & bursts, off by default, adds a hot spot and ripple on each new line).',
      on: s.electric.on,
      toggle: () => set({ electric: { ...s.electric, on: !s.electric.on } }),
      settings: () => <ElectricControls value={s.electric} onChange={(v) => set({ electric: v })} />,
    },
    fire: {
      label: 'Fire',
      hint: 'Flames rise from the top edges of the text, the watermark, the bottom symbol and / or the corner symbols, with embers, glow and a heat shimmer.',
      on: s.fire.on,
      toggle: () => set({ fire: { ...s.fire, on: !s.fire.on } }),
      settings: () => <FireControls value={s.fire} onChange={(v) => set({ fire: v })} />,
    },
    electricBorder: {
      label: 'Electric border',
      hint: 'React Bits Electric border: electric strands and arcs run along the border of the text, the watermark, the bottom symbol and / or the corner symbols.',
      on: s.electricBorder.on,
      toggle: () => set({ electricBorder: { ...s.electricBorder, on: !s.electricBorder.on } }),
      settings: () => <ElectricBorderControls value={s.electricBorder} onChange={(v) => set({ electricBorder: v })} />,
    },
    fluidGlass: {
      label: 'Fluid glass',
      hint: 'React Bits Fluid glass: the text, watermark and / or symbols turn into thick refracting glass (or a glass lens, blob, cube... sits on them).',
      on: s.fluidGlass.on,
      toggle: () => set({ fluidGlass: { ...s.fluidGlass, on: !s.fluidGlass.on } }),
      settings: () => <FluidGlassControls value={s.fluidGlass} onChange={(v) => set({ fluidGlass: v })} />,
    },
    lightning: {
      label: 'Lightning',
      hint: 'React Bits Lightning: flickering bolts with branches strike out from the text, the watermark, the bottom symbol and / or the corner symbols.',
      on: s.lightning.on,
      toggle: () => set({ lightning: { ...s.lightning, on: !s.lightning.on } }),
      settings: () => <LightningControls value={s.lightning} onChange={(v) => set({ lightning: v })} />,
    },
    metallic: {
      label: 'Metallic paint',
      hint: 'React Bits Metallic paint: the text, watermark and / or symbols become flowing liquid metal.',
      on: s.metallic.on,
      toggle: () => set({ metallic: { ...s.metallic, on: !s.metallic.on } }),
      settings: () => <MetallicControls value={s.metallic} onChange={(v) => set({ metallic: v })} />,
    },
    movingLine: {
      label: 'Moving line',
      hint: 'One smooth line (plain, glow or star line) comes on screen, travels across the video in a new pattern and direction each pass, then disappears. Different for every video.',
      on: s.movingLine.on,
      toggle: () => set({ movingLine: { ...s.movingLine, on: !s.movingLine.on } }),
      settings: () => <MovingLineControls value={s.movingLine} onChange={(v) => set({ movingLine: v })} />,
    },
    sizeAlt: {
      label: 'Text size alternator',
      hint: SIZE_ALT_HINT,
      on: s.sizeAlt.on,
      toggle: () => set({ sizeAlt: { ...s.sizeAlt, on: !s.sizeAlt.on } }),
      settings: () => <SizeAltControls value={s.sizeAlt} onChange={(v) => set({ sizeAlt: v })} />,
    },
    explode: {
      label: 'Word explode',
      hint: 'The letters of normal words fly apart to random spots as the line leaves (or burst out on a word ring); every other line by default, never big words or symbols.',
      on: s.wordFx.explode.on,
      toggle: () => set({ wordFx: wordFxToggle(s.wordFx, 'explode', !s.wordFx.explode.on) }),
      settings: () => <WordFxControls part="explode" value={s.wordFx} onChange={(v) => set({ wordFx: v })} />,
    },
    vbars: {
      label: 'Closing bars',
      hint: 'One bar at the top and one at the bottom (or left and right) slide in on every other line (or every N lines) and smoothly close, open, close and open round the words in a varied rhythm; colours invert inside the bars.',
      on: s.wordFx.bars.on,
      toggle: () => set({ wordFx: wordFxToggle(s.wordFx, 'bars', !s.wordFx.bars.on) }),
      settings: () => <WordFxControls part="bars" value={s.wordFx} onChange={(v) => set({ wordFx: v })} />,
    },
    deco: {
      label: 'Side & corner symbols',
      hint: 'Spinning symbols in the corners / at the sides, in the text colour.',
      note: hiddenNote(s.decoOn, 'deco'),
      on: s.decoOn,
      toggle: () => set(s.decoOn ? { decoOn: false } : { decoOn: true, ...(symbolsHiddenBy ? { wordFx: { ...s.wordFx, hideSymbols: false } } : {}) }),
      settings: () => <DecoControls s={s} set={set} inkLabel="Text colour" bare />,
    },
    symbol: {
      label: 'Bottom symbol',
      hint: 'The small spinning star under the text.',
      note: hiddenNote(s.symbol, 'symbol'),
      on: s.symbol,
      toggle: () => set(s.symbol ? { symbol: false } : { symbol: true, ...(symbolsHiddenBy ? { wordFx: { ...s.wordFx, hideSymbols: false } } : {}) }),
      settings: () => (
        <>
          <SymbolPicker label="Bottom symbol" value={s.symbolShape} points={s.symbolPoints} weight={s.symbolWeight / 100} mode={s.symbolFill} onChange={(v) => set({ symbolShape: v })} />
          <SymbolPaintSeg label="Bottom symbol paint" value={s.symbolFill} onChange={(v) => set({ symbolFill: v })} />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Thickness" value={s.symbolWeight} min={0} max={100} unit="%" onChange={(v) => set({ symbolWeight: v })} />
            <PSlider label="Size" value={s.symbolSize} min={30} max={OP_SYMBOL_MAX_SIZE} step={5} unit="%" onChange={(v) => set({ symbolSize: v })} />
            <PSlider label="Opacity" value={s.symbolOpacity} min={5} max={100} unit="%" onChange={(v) => set({ symbolOpacity: v })} />
            {s.symbolFill === 'both' && <PSlider label="Fill opacity" value={s.symbolFillOpacity} min={0} max={100} unit="%" onChange={(v) => set({ symbolFillOpacity: v })} />}
            {symbolHasPoints(s.symbolShape) && <PSlider label="Points" value={s.symbolPoints} min={4} max={12} onChange={(v) => set({ symbolPoints: v })} />}
            <PSlider label="Glow" value={s.symbolGlow} min={0} max={100} unit="%" onChange={(v) => set({ symbolGlow: v })} />
            <PSlider label="Rotation" value={s.symbolRotate} min={-180} max={180} unit="°" onChange={(v) => set({ symbolRotate: v })} />
            <PSlider label="Distance below" value={s.symbolDistance} min={30} max={150} unit="%" onChange={(v) => set({ symbolDistance: v })} />
            <PSlider label="Sideways" value={s.symbolOffsetX} min={-45} max={45} step={0.5} unit="%" onChange={(v) => set({ symbolOffsetX: v })} />
          </div>
          <p className={panelHint}>{SYMBOL_THICKNESS_HINT}</p>
          <SpinSlider label="Spin" value={s.symbolSpin} onChange={(v) => set({ symbolSpin: v })} hint="Right = clockwise, left = the other way; the middle of the track is very slow, ⏸ stops it." />
          <PToggle label="Mirror symbols on each step" checked={s.mirrorOnSteps} onChange={(v) => set({ mirrorOnSteps: v })} hint="The bottom star and the corner symbols flip on every word, syllable and word-finisher step (and on every beat invert in Smart); symmetric stars jump half a point so the flip always shows." />
          <PSeg<OpColorMode>
            label="Bottom symbol colour"
            value={s.symbolColorMode}
            options={[
              ['ink', 'Text colour'],
              ['custom', 'Own colour'],
            ]}
            onChange={(v) => set({ symbolColorMode: v })}
          />
          {s.symbolColorMode === 'custom' && <PColor label="Bottom symbol colour" value={s.symbolColor} onChange={(v) => set({ symbolColor: v })} />}
          <p className={panelHint}>Reference: the 7-point star. Up to 800 %; a big symbol moves up so it always stays inside the frame.</p>
        </>
      ),
    },
  };
  const effectRows: PickerRow[] = OP2_EFFECT_ORDER.map((id) => ({
    id,
    label: fx[id].label,
    hint: fx[id].hint,
    note: fx[id].note,
    on: fx[id].on,
    render: thumbs[id],
    settings: fx[id].settings,
    previewing: previewKey === id,
    onPreview: () => (previewKey === id ? stopLivePreview() : startLivePreview(OP2_PREVIEW_SCOPE, id, op2EffectPreview(id, s))),
  }));

  // Effects pattern (2027-01-02): a step can only pick an effect switched on in the Effects list (or
  // Plain), its preview is the same thumbnail the Effects list draws, and the list holds at most 6
  // steps. Steps whose effect is switched off are listed so the panel can say so and switch it on.
  const fxOrderChoices = op2FxOrderChoices(s);
  const fxOrderOff = op2FxOrderOffInSteps(s);
  const fxOrderStart = Math.min(Math.max(1, s.fxOrderStart), Math.max(1, s.fxOrderSteps.length));
  const fxOrderThumbs: Partial<Record<FxOrderEffectId, Op2ThumbRender>> = {
    sweep: thumbs.sweep,
    spacing: thumbs.spacing,
    font: thumbs.font,
    fade: thumbs.fade,
    ghost: thumbs.ghost,
    iris: thumbs.iris,
    zoom: thumbs.zoom,
    band: thumbs.band,
  };

  return (
    <div data-testid="ourplaylist2-section" className="contents">
      <PSection group="colours" testId="op2-colours">
        <PaletteGrid
          label="ourplaylist v2 palette"
          items={[
            ...OP2_PALETTES.map((p) => {
              const c = chip(p);
              return { id: p.id, label: p.label, a: c.bgDark, b: c.bgLight };
            }),
            { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight },
          ]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark colour" value={base.bgDark} onChange={(v) => setColour({ bgDark: v })} />
          <PColor label="Light colour" value={base.bgLight} onChange={(v) => setColour({ bgLight: v })} />
        </div>
        <p className={panelHint}>Two colours that invert: light text on the dark colour, then dark text on the light colour. The symbols and the watermark take the text colour.</p>
        <div data-testid="op2-intensity" className="space-y-2">
          <span className="text-[11px] text-[var(--text-muted)]">Colour intensity (every combo, Custom too)</span>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Dark saturation" value={s.darkSat} min={OP2_INTENSITY_RANGE.sat[0]} max={OP2_INTENSITY_RANGE.sat[1]} unit="%" onChange={(v) => set({ darkSat: v })} />
            <PSlider label="Dark brightness" value={s.darkBright} min={OP2_INTENSITY_RANGE.bright[0]} max={OP2_INTENSITY_RANGE.bright[1]} unit="%" onChange={(v) => set({ darkBright: v })} />
            <PSlider label="Light saturation" value={s.lightSat} min={OP2_INTENSITY_RANGE.sat[0]} max={OP2_INTENSITY_RANGE.sat[1]} unit="%" onChange={(v) => set({ lightSat: v })} />
            <PSlider label="Light brightness" value={s.lightBright} min={OP2_INTENSITY_RANGE.bright[0]} max={OP2_INTENSITY_RANGE.bright[1]} unit="%" onChange={(v) => set({ lightBright: v })} />
            <PSlider label="Hue shift (both)" value={s.hueShift} min={OP2_INTENSITY_RANGE.hue[0]} max={OP2_INTENSITY_RANGE.hue[1]} unit="°" onChange={(v) => set({ hueShift: v })} />
            {intensityTouched && (
              <button type="button" className={panelBtn} onClick={() => set({ darkSat: 100, darkBright: 100, lightSat: 100, lightBright: 100, hueShift: 0 })}>
                Reset intensity
              </button>
            )}
          </div>
          {info.clamped ? (
            <p data-testid="op2-contrast-warning" className="text-[11px] text-amber-500">
              These settings would leave only {info.rawContrast.toFixed(1)}:1 contrast, so the two colours were nudged apart to {info.contrast.toFixed(1)}:1 to keep the words readable (minimum {OP2_MIN_ADJUSTED_CONTRAST}:1).
            </p>
          ) : (
            <p className={panelHint}>100 % = the combo as designed. Saturation 0 % = grey, 200 % = extra vivid; Brightness 0 % = black, 200 % = white. Contrast now {info.contrast.toFixed(1)}:1.</p>
          )}
        </div>
        <PSeg<AutoInvertMode>
          label="Auto invert"
          value={s.invertMode}
          options={[
            ['screen', 'Per screen'],
            ['step', 'Every step'],
            ['smart', 'Smart'],
          ]}
          onChange={(v) => set({ invertMode: v, flipOnWords: v !== 'screen' })}
        />
        {s.invertMode === 'smart' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Beat offset" value={s.beatOffsetMs} min={-100} max={100} step={5} unit=" ms" onChange={(v) => set({ beatOffsetMs: v })} />
              <PSeg<'1' | '2' | '4'>
                label="Beats per invert"
                value={String(s.beatsPerInvert) as '1' | '2' | '4'}
                options={[
                  ['1', '1'],
                  ['2', '2'],
                  ['4', '4'],
                ]}
                onChange={(v) => set({ beatsPerInvert: Number(v) })}
              />
            </div>
            <p className={panelHint}>Smart: every word / syllable step while lyrics are sung; on the beat of the song whenever none are (intro, instrumental breaks, outro). The beats are worked out from your audio once; without audio a steady 0.55 s pulse is used.</p>
          </>
        )}
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Beat swaps every" value={s.idleFlipSec} min={0} max={3} step={0.05} digits={2} unit=" s" onChange={(v) => set({ idleFlipSec: v > 0 && v < 0.35 ? 0.35 : v })} />
            <PSlider label="Flicker (dims both colours)" value={s.flicker} min={0} max={100} unit="%" onChange={(v) => set({ flicker: v })} />
          </div>
        </PAdvanced>
        <PToggle label="Keep colours steady (no invert)" checked={s.invertOff} onChange={(v) => set({ invertOff: v })} hint="The background and text never swap (the Liquid text looks use this)." />
        <PToggle label="First word on the dark colour" checked={s.startDark} onChange={(v) => set({ startDark: v })} />
        <p className={panelHint}>By default (Smart) the background, text, watermark and symbols invert on every word, syllable and word-finisher step while lyrics are sung, and on the beat in the gaps. Per screen swaps only once per screen, in step with the normal / BIG screens. Beat swaps: 0 s = off, otherwise at least 0.35 s apart.</p>
      </PSection>

      <PSection group="text" testId="op2-text">
        {/* 2026-12-29 two pickers: Normal words font + Big words font (the lyric font library, lyricFontLibrary.ts) */}
        <NormalWordsFontPicker value={s.lineFont} onChange={(v) => set({ lineFont: v })} onUploadFont={onUploadFont} />
        <BigFontPicker id="op2-big-font" label="Big words font" value={s.bigFont} extra={[[OP2_BIG_FONT_SAME, 'Same as normal words']]} onChange={(v) => set({ bigFont: v })} userFonts={userFonts} onUploadFont={onUploadFont} />
        <StyleFontPicker id="op2-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel={s.lineFont === 'coolvetica' ? 'Coolvetica Rg / Onest' : 'Condensed'} />
        <CaseSelect<Op2LineCase>
          label="Normal words letter case"
          value={s.lineCase}
          options={([...OP2_WORD_CASES, ...(s.lineCase === 'asis' ? (['asis'] as const) : [])] as ReadonlyArray<Op2LineCase>).map((c) => [c, c === 'asis' ? 'Letter case…' : OP2_WORD_CASE_LABELS[c as Op2WordCase]] as const)}
          onChange={(v) => set({ lineCase: v })}
          testId="op2-line-case"
        />
        <span className="text-[11px] text-[var(--text-muted)]">Words come in</span>
        <PSeg<Op2Reveal>
          label="Words come in"
          value={s.reveal}
          options={[
            ['syllable', 'By syllable'],
            ['word', 'Whole words'],
          ]}
          onChange={(v) => set({ reveal: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Line size" value={s.lineSize} min={40} max={250} unit="%" onChange={(v) => set({ lineSize: v })} />
          <PSlider label="Line stays after" value={s.holdSec} min={0} max={10} step={0.1} digits={1} unit=" s" onChange={(v) => set({ holdSec: v })} />
        </div>
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Line width" value={s.lineSqueeze} min={40} max={140} unit="%" onChange={(v) => set({ lineSqueeze: v })} />
            <PSlider label="Word spacing" value={s.wordSpace} min={40} max={300} unit="%" onChange={(v) => set({ wordSpace: v })} />
          </div>
        </PAdvanced>
        {s.lineCase === 'asis' && (
        <PickItem label="Letter case (normal lines)">
        <div className="space-y-1">
          <label htmlFor="op2-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case (normal lines)
          </label>
          <select
            id="op2-case"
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
        </PickItem>
        )}
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="effects" title="Effects pattern" order={9} testId="op2-fx-order" keywords="effects pattern order sequence steps in order random order start step normal words big words both line sweep text spacing font changer fade in ghost iris zoom burst band last lines">
        <PToggle
          label="Effects pattern"
          hint="Plays one effect after another: each step is an effect on Normal words, Big words or Both, lasting its number of lines of that kind. Only effects switched on in Effects can be used, up to 6 steps."
          checked={s.fxOrderOn}
          onChange={(v) => set({ fxOrderOn: v })}
          featureReset={{
            show:
              s.fxOrderOn !== OP2_FX_ORDER_DEFAULTS.fxOrderOn ||
              s.fxOrderMode !== OP2_FX_ORDER_DEFAULTS.fxOrderMode ||
              s.fxOrderStart !== OP2_FX_ORDER_DEFAULTS.fxOrderStart ||
              s.fxOrderAlso !== OP2_FX_ORDER_DEFAULTS.fxOrderAlso ||
              s.fxOrderSeed !== OP2_FX_ORDER_DEFAULTS.fxOrderSeed ||
              JSON.stringify(s.fxOrderSteps) !== JSON.stringify(OP2_FX_ORDER_DEFAULTS.fxOrderSteps),
            onReset: () => set({ ...OP2_FX_ORDER_DEFAULTS, fxOrderSteps: OP2_FX_ORDER_DEFAULTS.fxOrderSteps.map((st) => ({ ...st })) }),
            testId: 'op2-fx-order-reset',
          }}
        >
          <span className={capCls}>Order</span>
          <PSeg<Op2FxOrderMode>
            label="Effects pattern order"
            value={s.fxOrderMode}
            options={[
              ['order', 'In order'],
              ['random', 'Random order'],
            ]}
            onChange={(v) => set({ fxOrderMode: v })}
          />
          {s.fxOrderMode === 'random' && (
            <div className="flex items-center justify-between gap-2">
              <span className={panelHint}>Random order shuffles the steps (the same every play and export); Shuffle picks a new sequence.</span>
              <button type="button" data-testid="op2-fx-order-reroll" className={panelBtn} onClick={() => set({ fxOrderSeed: (s.fxOrderSeed % 99991) + 1 })}>
                <Shuffle className="w-3 h-3" /> Shuffle
              </button>
            </div>
          )}
          {s.fxOrderSteps.length > 1 && (
            <PickItem label="Start step">
              <div className="space-y-1" role="group" aria-label="Start step" data-testid="op2-fx-order-start">
                <span className="block text-[11px] text-[var(--text-muted)]">Starts at step</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {s.fxOrderSteps.map((st, i) => {
                    const on = fxOrderStart === i + 1;
                    return (
                      <button
                        key={i}
                        type="button"
                        aria-label={`Start at step ${i + 1}`}
                        aria-pressed={on}
                        title={OP2_FX_ORDER_EFFECT_LABELS[st.effect]}
                        data-testid={`op2-fx-order-start-${i + 1}`}
                        onClick={() => set({ fxOrderStart: i + 1 })}
                        className={`w-9 h-9 rounded-md border text-[12px] font-semibold transition-colors ${
                          on ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {i + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            </PickItem>
          )}
          {fxOrderOff.length > 0 && (
            <div data-testid="op2-fx-order-off-note" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 space-y-1.5">
              <p className="text-[11px] leading-snug text-amber-500">
                Switched off in Effects, so {fxOrderOff.length === 1 ? 'this step does' : 'these steps do'} not run: {fxOrderOff.map((fx) => OP2_FX_ORDER_EFFECT_LABELS[fx]).join(', ')}.
              </p>
              <button type="button" data-testid="op2-fx-order-enable-all" className={panelBtn} onClick={() => set(op2FxOrderEnablePatch(fxOrderOff))}>
                Turn {fxOrderOff.length === 1 ? 'it' : 'them'} on
              </button>
            </div>
          )}
          <FxOrderSteps
            steps={s.fxOrderSteps}
            choices={fxOrderChoices}
            thumbs={fxOrderThumbs}
            thumb={thumb}
            onEnable={(fx) => set(op2FxOrderEnablePatch([fx]))}
            onChange={(steps) => set({ fxOrderSteps: steps, fxOrderStart: Math.min(Math.max(1, s.fxOrderStart), Math.max(1, steps.length)) })}
          />
          <PToggle label="Also keep the effects' own patterns" checked={s.fxOrderAlso} onChange={(v) => set({ fxOrderAlso: v })} />
          <p className={panelHint}>On, the pattern takes over: each line takes the next step in turn and runs that step's effect; the other stepped effects wait their turn, and a line of the other kind stays plain while its step waits. Only effects switched on in Effects can be picked; a step whose effect is switched off stays listed but does not run until you turn it on. Off, every effect keeps its own targeting and pattern. "Also keep" adds each step's effect on top of the effects' own patterns.</p>
        </PToggle>
      </PSection>

      <PSection group="effects" title="Effects" order={10} testId="op2-effects" keywords="moving line ribbon forcefield fluid neon pattern shuffle line sweep inside glow shine text spacing tracking random font font changer ghost big word circle iris zoom burst band backdrop normal words big words picked words first word last word every nth word fonts mickten berkshire swash coolvetica rg script serif display playfair fraunces bebas neue oswald vogue fade in big words script overlay word extend word pop liquid drip stretch fill strobe shadow symbols star border comet trail electric lightning arcs fire flames embers burning electric border fluid glass refraction lens metallic paint liquid metal chrome bolts speed-ups bursts">
        <span className="text-[11px] text-[var(--text-muted)]">Switch = on / off · gear = settings · tap a preview to play it (5 s, not saved)</span>
        <EffectPicker label="ourplaylist v2 effects" testId="op2-fx" mode="multi" thumb={thumb} rows={effectRows} onToggle={(id) => fx[id as Op2EffectId].toggle()} mountClosed={() => true} />
      </PSection>

      <PSection group="effects" title="Texture & ending" order={40} testId="op2-texture">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Worn print (specks)" value={s.grunge} min={0} max={200} unit="%" onChange={(v) => set({ grunge: v })} />
          <PSlider label="Grain" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
        </div>
        <p className={panelHint}>Worn print 0 % = clean letters (default). The reference had specks and scratches at 100 %.</p>
        <PToggle label="Fade out at the end (into the dark colour)" checked={s.endFade} onChange={(v) => set({ endFade: v })} />
        <PickItem label="Worn-print pattern">
        <div className="flex items-center justify-between gap-2">
          <span className={panelHint}>Worn-print pattern</span>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        </div>
        </PickItem>
      </PSection>

      <PSection group="watermark" testId="op2-watermark">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="ourplaylist v2 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <PSeg<Op2WmMode>
          label="Watermark style"
          value={s.wmMode}
          options={[
            ['v1', 'Watermark v1'],
            ['v2', 'Watermark v2'],
            ['v3', 'Watermark v3'],
          ]}
          onChange={(v) =>
            // v3 = the TikTok stamp: picking it turns the stamp on; picking v1 / v2 turns it off (and
            // ends an old save's "stamp too")
            onUpdateStyle({ ourplaylist2: { ...s, wmMode: v, wmStampToo: false }, tiktokWm: { ...tiktokWmSettings(style), enabled: v === 'v3' } })
          }
        />
        {s.wmMode !== 'v3' && s.wmStampToo && (
          <>
            <p className={panelHint} data-testid="op2-stamp-too">This project was made before Watermark v3, so it shows the Watermark v3 stamp as well. Switch it off below, or pick a watermark style to use just that one.</p>
            <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
          </>
        )}
        {s.wmMode === 'v3' ? (
          <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        ) : s.wmMode === 'v2' ? (
          <>
            <PSeg<Op2WmTarget> label="Watermark v2 shows on" value={s.wm2Target} options={WM_TARGETS} onChange={(v) => set({ wm2Target: v })} />
            <PSeg<Op2Wm2Place>
              label="Watermark v2 placement"
              value={s.wm2Place}
              options={[
                ['reference', 'Reference spot'],
                ['random', 'Random spots'],
              ]}
              onChange={(v) => set({ wm2Place: v })}
            />
            {s.wm2Target !== 'normal' && (
              <PSeg<'1' | '2' | '3' | '4'> label="Watermark v2 on big words" value={String(s.wmBigEvery) as '1' | '2' | '3' | '4'} options={BIG_EVERY} onChange={(v) => set({ wmBigEvery: Number(v) })} />
            )}
            <div className="grid grid-cols-2 gap-3">
              {s.wm2Target !== 'big' && <PSlider label="On every Nth line (v2)" value={s.wm2Every} min={1} max={8} onChange={(v) => set({ wm2Every: v })} />}
              <PSlider label="Size (v2)" value={s.wm2Size} min={40} max={250} unit="%" onChange={(v) => set({ wm2Size: v })} />
            </div>
            <WmAnimControls label="Watermark v2 animation" anim={s.wm2Anim} ms={s.wm2AnimMs} onAnim={(v) => set({ wm2Anim: v })} onMs={(v) => set({ wm2AnimMs: v })} />
            {s.wm2Place === 'random' && <RerollRow onReroll={() => set({ wmSeed: (s.wmSeed + 1 + Math.floor(Math.random() * 9998)) % 99999 })} />}
            <p className={panelHint}>The handle on a band of the background colour cut through the letters, in the text colour. Reference spot = the measured spot every time; Random spots = a shuffled set of tidy spots (upper / middle / lower band x left / centre / right edge, plus the reference), never the same twice in a row.</p>
          </>
        ) : (
          <>
            <PSeg<Op2WmTarget> label="Watermark v1 shows on" value={s.wmTarget} options={WM_TARGETS} onChange={(v) => set({ wmTarget: v })} />
            <span className="text-[11px] text-[var(--text-muted)]">Where it sits (never on the lyrics)</span>
            <PSeg<Op2WmPlace>
              label="Watermark place"
              value={s.wmPlace}
              options={[
                ['jump', 'Jumps'],
                ['right', 'End'],
                ['centre', 'Centre'],
                ['left', 'Start'],
                ['around', 'Random'],
              ]}
              onChange={(v) => set({ wmPlace: v })}
            />
            {s.wmTarget !== 'normal' && (
              <PSeg<'1' | '2' | '3' | '4'> label="Watermark v1 on big words" value={String(s.wm1BigEvery) as '1' | '2' | '3' | '4'} options={BIG_EVERY} onChange={(v) => set({ wm1BigEvery: Number(v) })} />
            )}
            <div className="grid grid-cols-2 gap-3">
              {s.wmTarget !== 'big' && <PSlider label="On every Nth line" value={s.wmEvery} min={0} max={8} onChange={(v) => set({ wmEvery: v })} />}
              <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
            </div>
            <PToggle label='Dashes around it ("- handle -")' checked={s.wmDashes} onChange={(v) => set({ wmDashes: v })} />
            <WmAnimControls label="Watermark v1 animation" anim={s.wmAnim} ms={s.wmAnimMs} onAnim={(v) => set({ wmAnim: v })} onMs={(v) => set({ wmAnimMs: v })} />
            {s.wmPlace === 'around' && <RerollRow onReroll={() => set({ wmSeed: (s.wmSeed + 1 + Math.floor(Math.random() * 9998)) % 99999 })} />}
            <p className={panelHint}>"Jumps" = the reference: under the end of a finished normal line on the dark colour, further in on the light one. On big words it sits under the word, lined up with its edges. Random = a different tidy spot each time (shuffled, never the same twice in a row). 0 = never.</p>
          </>
        )}
        </PToggle>
      </PSection>
    </div>
  );
};
