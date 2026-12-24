/**
 * rincvz v1 settings (Style tab). Every knob lives in `style.rincvzV1` (one Firestore field). Ranges
 * come from RINCVZ_V1_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most). The Effects switches (styleEffects.ts) drive the same fields.
 */
import React from 'react';
import { RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  RINC_BIG_FONTS,
  RINC_COMBOS,
  RINC_EFFECT_LABELS,
  RINC_EFFECTS,
  RINC_SMALL_FONTS,
  RINCVZ_V1_DEFAULTS,
  RINCVZ_V1_SPEC,
  rincColors,
  rincResetToReference,
  rincvzV1Settings,
  type RincLineCase,
  type RincNumKey,
  type RincOnly,
  type RincWmPlace,
  type RincvzV1Settings,
} from '../utils/rincvzV1Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';
const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** A face picker: the bundled faces, the user's uploaded fonts and an Upload button. */
const FontPick: React.FC<{
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ id: string; label: string }>;
  userFonts: UserFont[];
  onChange: (v: string) => void;
  onUploadFont?: (file: File) => void;
}> = ({ id, label, value, options, userFonts, onChange, onUploadFont }) => (
  <div className="space-y-1 min-w-0">
    <label htmlFor={id} className="text-[11px] text-[var(--text-muted)]">
      {label}
    </label>
    <div className="flex gap-1.5">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${selectCls} flex-1 min-w-0`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
        {userFonts.length > 0 && (
          <optgroup label="Your fonts">
            {userFonts.map((f) => (
              <option key={f.id} value={`custom:${f.family}`}>
                {f.label} (uploaded)
              </option>
            ))}
          </optgroup>
        )}
        {value.startsWith('custom:') && !userFonts.some((f) => `custom:${f.family}` === value) && <option value={value}>Uploaded font (not on this device)</option>}
      </select>
      {onUploadFont && (
        <label className={`${panelBtn} shrink-0 cursor-pointer`}>
          <Upload className="w-3 h-3" /> Upload
          <input
            type="file"
            accept={FONT_ACCEPT}
            aria-label={`Upload a font: ${label}`}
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
);

export const RincvzV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = rincvzV1Settings(style);
  const set = (patch: Partial<RincvzV1Settings>) => onUpdateStyle({ rincvzV1: { ...s, ...patch } });
  const cur = rincColors(s);
  const custom = (patch: Partial<RincvzV1Settings>) => set({ ...cur, ...patch, combo: 'custom' });

  const sl = (k: RincNumKey, label: string, unit = '', digits?: number) => {
    const sp = RINCVZ_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<RincvzV1Settings>)} />;
  };
  const tg = (k: keyof RincvzV1Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<RincvzV1Settings>)} />;
  const weightKey = { line: 'wLine', ghost: 'wGhost', big: 'wBig', fill: 'wFill' } as const;
  const onCount = RINC_EFFECTS.filter((e) => s[weightKey[e]] > 0).length;

  return (
    <div data-testid="rincvzv1-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colour pairs (${RINC_COMBOS.length})`} testId="rincvzv1-colours" keywords="palette pair two tone navy flip">
        <PaletteGrid
          label="rincvz v1 colour pairs"
          items={[...RINC_COMBOS.map((c) => ({ id: c.id, label: c.label, a: c.dark, b: c.light })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light }]}
          value={s.combo}
          onPick={(id) => set({ combo: id })}
        />
        <p className={panelHint}>The background is one colour of the pair and the words the other; they swap on every cut.</p>
        <Grid>
          <PColor label="Dark" value={cur.dark} onChange={(v) => custom({ dark: v })} />
          <PColor label="Light" value={cur.light} onChange={(v) => custom({ light: v })} />
        </Grid>
        {tg('flip', 'Swap colours on every word / syllable')}
        {s.flip && tg('holdFlips', 'Keep swapping on the beat while a line holds')}
        {tg('startLight', 'First word on the light colour')}
      </PSection>

      {/* ---------------- effect mix ---------------- */}
      <PSection group="effects" title="Effect mix" order={10} testId="rincvzv1-mix" keywords="ghost big fill typed line frequency planner">
        <span className="text-[11px] text-[var(--text-muted)]">Effect for every line</span>
        <select aria-label="Effect for every line" value={s.only} onChange={(e) => set({ only: e.target.value as RincOnly })} className={selectCls}>
          <option value="auto">Mix (picked per line)</option>
          {RINC_EFFECTS.map((e) => (
            <option key={e} value={e}>
              {RINC_EFFECT_LABELS[e]} only
            </option>
          ))}
        </select>
        {s.only === 'auto' && (
          <>
            <div role="group" aria-label="rincvz v1 effects on / off" className="grid grid-cols-2 gap-1.5">
              {RINC_EFFECTS.map((e) => {
                const k = weightKey[e];
                const on = s[k] > 0;
                return (
                  <button
                    key={e}
                    type="button"
                    aria-pressed={on}
                    disabled={on && onCount <= 1}
                    onClick={() => set({ [k]: on ? 0 : RINCVZ_V1_DEFAULTS[k] } as Partial<RincvzV1Settings>)}
                    className={`h-9 rounded-[10px] border text-xs ${on ? 'border-[var(--accent)] text-[var(--text-primary)] bg-[var(--bg-input)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}
                  >
                    {RINC_EFFECT_LABELS[e]}
                  </button>
                );
              })}
            </div>
            <p className={panelHint}>
              Each line gets the effect that suits it: one or two long words get the ghost or the fill-in (a repeated line swaps between them), short slow lines giant words, longer lines the typed line. Switched-off effects hand their lines to the others.
            </p>
            <Grid>
              {sl('wLine', 'Typed lines')}
              {sl('wGhost', 'Syllable ghost')}
              {sl('wBig', 'Big words')}
              {sl('wFill', 'Big word fill-in')}
            </Grid>
          </>
        )}
        <Grid>{sl('maxWords', 'Most words per line')}</Grid>
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(rincResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </PSection>

      {/* ---------------- effects detail ---------------- */}
      <PSection group="motion" testId="rincvzv1-motion" keywords="ghost opacity fill outline snap tilde syllable">
        <Grid>
          {sl('ghostOpacity', 'Ghost opacity', '%')}
          {sl('outlineWidth', 'Outline width', '%')}
          {sl('fillFrom', 'Fill-in lands at', '%')}
          {sl('fillSec', 'Fill-in snap time', ' s', 2)}
        </Grid>
        {tg('tilde', 'Show "~" after a part-sung word')}
      </PSection>

      {/* ---------------- texture ---------------- */}
      <PSection group="effects" title="Texture" order={20} testId="rincvzv1-texture" keywords="grunge distress scratch wobble glitch">
        <Grid>
          {sl('distress', 'Distressed letters', '%')}
          {sl('scratch', 'Hair scratches', '%')}
          {sl('wobble', 'Giant letter wobble', '%')}
          {sl('glitch', 'Break-up before cuts', '%')}
        </Grid>
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="rincvzv1-text" keywords="font upload league gothic onest condensed">
        <FontPick id="rincvzv1-small-font" label="Line font" value={s.smallFont} options={RINC_SMALL_FONTS} userFonts={userFonts} onChange={(v) => set({ smallFont: v })} onUploadFont={onUploadFont} />
        <FontPick id="rincvzv1-big-font" label="Giant word font" value={s.bigFont} options={RINC_BIG_FONTS} userFonts={userFonts} onChange={(v) => set({ bigFont: v })} onUploadFont={onUploadFont} />
        <span className="text-[11px] text-[var(--text-muted)]">Lines</span>
        <PSeg<RincLineCase>
          label="Line letter case"
          value={s.lineCase}
          options={[
            ['asis', 'As written'],
            ['lower', 'lower case'],
          ]}
          onChange={(v) => set({ lineCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <p className={panelHint}>Giant words are always capitals.</p>
      </PSection>

      {/* ---------------- sizes ---------------- */}
      <PSection group="layout" testId="rincvzv1-layout" keywords="size width height">
        <Grid>
          {sl('smallSize', 'Line size', '%')}
          {sl('bigSize', 'Giant word height', '%')}
          {sl('bigWidth', 'Giant letter width', '%')}
          {sl('textY', 'Height on screen', '%')}
        </Grid>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="rincvzv1-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="rincvz v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<RincWmPlace>
            label="Watermark place"
            value={s.wmPlace}
            options={[
              ['underLine', 'Under a line'],
              ['bottom', 'Always, bottom'],
            ]}
            onChange={(v) => set({ wmPlace: v })}
          />
          <Grid>
            {sl('wmSize', 'Size', '%')}
            {s.wmPlace === 'underLine' && sl('wmEverySec', 'Again after (0 = once)', ' s')}
          </Grid>
          <p className={panelHint}>Under a line: small, under the end of a finished typed line, in the text colour.</p>
        </PToggle>
      </PSection>
    </div>
  );
};

export default RincvzV1Panel;
