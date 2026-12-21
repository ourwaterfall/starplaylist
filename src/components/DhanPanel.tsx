/**
 * dhan lyrics v1 settings (Style tab). Every knob lives in `style.dhan` (one Firestore field); text case
 * uses the shared top-level key. Grouped as: colours, lyrics, one box per effect, whole video.
 * Slider ranges come from DHAN_SPEC so the panel and the clamping never disagree.
 */
import React from 'react';
import { RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import {
  DHAN_FLARE_FONTS,
  DHAN_PALETTES,
  DHAN_SANS_FONTS,
  DHAN_SOFT_FONTS,
  DHAN_SPEC,
  DHAN_UPLOAD_FONTS,
  DHAN_VERSION,
  dhanColors,
  dhanFontEntry,
  dhanSettings,
  type DhanBuild,
  type DhanCorner,
  type DhanFraming,
  type DhanEntry,
  type DhanFont,
  type DhanSettings,
} from '../utils/dhanStyle';
import { isFontFamilyAvailable } from '../utils/fonts';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts the user uploaded (offered in every font slot). */
  userFonts?: UserFont[];
  /** Registers an uploaded font file (the app's shared font upload). */
  onUploadFont?: (file: File) => void;
}

type NumKey = { [K in keyof DhanSettings]: DhanSettings[K] extends number ? K : never }[keyof DhanSettings];

const selectCls = 'w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]';

const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

function UploadBtn(p: { label: string; onUploadFont: (file: File) => void }) {
  return (
    <label className={`${panelBtn} shrink-0 cursor-pointer`}>
      <Upload className="w-3 h-3" /> Upload
      <input
        type="file"
        accept={FONT_ACCEPT}
        aria-label={p.label}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) p.onUploadFont(f);
        }}
      />
    </label>
  );
}

/**
 * A font slot: the reference fonts (Coolvetica Rg, Veere), the bundled ones and the user's uploads,
 * with a notice and an upload button while the chosen font is not on this device.
 */
function FontSelect(p: {
  id: string;
  label: string;
  fonts: DhanFont[];
  value: string;
  onChange: (v: string) => void;
  userFonts: UserFont[];
  onUploadFont?: (file: File) => void;
}) {
  const custom = p.value.startsWith('custom:') ? p.value.slice(7) : '';
  const chosen = dhanFontEntry(p.fonts, p.value);
  const gen = p.userFonts.length;
  const missing = !!chosen.needs && !chosen.needs.some((fam) => isFontFamilyAvailable(fam, gen));
  return (
    <div className="space-y-1 min-w-0">
      <label htmlFor={p.id} className="text-[11px] text-[var(--text-muted)]">
        {p.label}
      </label>
      <div className="flex gap-1.5">
        <select id={p.id} value={p.value} onChange={(e) => p.onChange(e.target.value)} className={`${selectCls} flex-1 min-w-0`}>
          {p.fonts.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
          {p.userFonts.length > 0 && (
            <optgroup label="Your fonts">
              {p.userFonts.map((f) => (
                <option key={f.id} value={`custom:${f.family}`}>
                  {f.label} (uploaded)
                </option>
              ))}
            </optgroup>
          )}
          {custom && !p.userFonts.some((f) => f.family === custom) && <option value={p.value}>Uploaded font (not on this device)</option>}
        </select>
        {p.onUploadFont && <UploadBtn label={`Upload a font for: ${p.label}`} onUploadFont={p.onUploadFont} />}
      </div>
      {missing && (
        <p className={panelHint} data-testid={`${p.id}-missing`}>
          {custom
            ? `That uploaded font isn't on this device; ${chosen.fallback?.label.replace(/ \(.*\)$/, '') ?? 'a built-in font'} draws until you upload it again.`
            : `${chosen.label.replace(/ \(.*\)$/, '')} isn't on this device yet. Its licence doesn't allow bundling it, so upload your copy (.otf / .ttf) with Upload and it is used straight away (once per device); ${chosen.fallback?.label.replace(/ \(.*\)$/, '') ?? 'a built-in font'} stands in until then.`}
        </p>
      )}
    </div>
  );
}

/** A collapsible box per group. */
function Box(p: { title: string; open?: boolean; testId?: string; children: React.ReactNode }) {
  return (
    <details className={panelBox} open={p.open} data-testid={p.testId}>
      <summary className={`${panelH3} cursor-pointer select-none`}>{p.title}</summary>
      <div className="space-y-3 pt-2">{p.children}</div>
    </details>
  );
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const DhanPanel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = dhanSettings(style);
  const set = (patch: Partial<DhanSettings>) => onUpdateStyle({ dhan: { ...s, ...patch } });
  const cur = dhanColors(s);
  const needUpload = Object.values(DHAN_UPLOAD_FONTS)
    .filter((font) => !font.needs?.some((fam) => isFontFamilyAvailable(fam, userFonts.length)))
    .map((font) => font.label.replace(/ \(.*\)$/, ''));
  const sl = (k: NumKey, label: string, unit = '%', step?: number, digits?: number) => {
    const sp = DHAN_SPEC[k as Exclude<NumKey, 'v'>];
    if (!sp || sp.k !== 'n') return null;
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={step ?? (sp.int ? 1 : sp.max - sp.min <= 20 ? 0.1 : 1)} digits={digits} unit={unit} onChange={(v) => set({ [k]: v } as Partial<DhanSettings>)} />;
  };
  const tg = (k: keyof DhanSettings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<DhanSettings>)} />;

  return (
    <div data-testid="dhan-section">
      {/* ---------------- colours ---------------- */}
      <Box title={`Colours (${DHAN_PALETTES.length} combos)`} open>
        <PaletteGrid
          label="dhan lyrics colours"
          items={[...DHAN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.a, b: p.b })), { id: 'custom', label: 'Custom', a: cur.a, b: cur.b }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Bright colour" value={cur.a} onChange={(v) => set({ ...cur, a: v, palette: 'custom' })} />
          <PColor label="Dark colour" value={cur.b} onChange={(v) => set({ ...cur, b: v, palette: 'custom' })} />
        </Grid>
        {tg('startBright', 'First line on the bright colour')}
        <p className={panelHint}>The type is always the other colour; the colours swap on every cut.</p>
      </Box>

      {needUpload.length > 0 && (
        <div className={`${panelBox} flex items-start justify-between gap-2`} data-testid="dhan-fonts-note">
          <p className={panelHint}>
            The reference is set in Coolvetica Rg (lines) and Veere (giant words). Their licences don&apos;t allow bundling them, so upload your copy of{' '}
            {needUpload.join(' and ')} once (.otf / .ttf); until then Space Grotesk and Elsie Black stand in.
          </p>
          {onUploadFont && <UploadBtn label="Upload Coolvetica Rg or Veere" onUploadFont={onUploadFont} />}
        </div>
      )}

      {/* ---------------- lyrics ---------------- */}
      <Box title="Lyrics: lines" open testId="dhan-lyrics">
        <FontSelect id="dhan-sans" label="Line font" fonts={DHAN_SANS_FONTS} value={s.sansFont} onChange={(v) => set({ sansFont: v })} userFonts={userFonts} onUploadFont={onUploadFont} />
        <Grid>
          {sl('lineSize', 'Line size')}
          {sl('shortBoost', 'Short lines size')}
          {sl('capsBoost', 'CAPS lines size')}
          {sl('lineWidth', 'Max line width')}
          {sl('lineWeight', 'Weight', '', 100)}
          {sl('capsWeight', 'CAPS weight', '', 100)}
          {sl('tracking', 'Letter spacing', '', 1)}
          {sl('lineY', 'Height on screen')}
        </Grid>
        <div className="space-y-1">
          <label htmlFor="dhan-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select id="dhan-case" value={style.textCase ?? 'none'} onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })} className={selectCls}>
            <option value="none">As written</option>
            <option value="lower">lower case</option>
            <option value="upper">UPPER CASE</option>
            <option value="title">Title Case</option>
          </select>
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">Line build</span>
        <PSeg<DhanBuild>
          label="Line build"
          value={s.build}
          options={[
            ['auto', 'Auto'],
            ['recenter', 'Re-centre'],
            ['anchored', 'Fixed'],
          ]}
          onChange={(v) => set({ build: v })}
        />
        <Grid>
          {sl('recenterMs', 'Re-centre slide', ' ms')}
          {sl('wordInMs', 'Word blur-in', ' ms')}
          {sl('wordInBlur', 'Blur-in amount')}
          {sl('holdMax', 'Hold after a line', ' s', 0.1, 1)}
        </Grid>
        {tg('repeatCaps', 'A line sung again comes back in CAPS')}
        {s.repeatCaps && tg('repeatPrefix', 'Count a line starting the same as a repeat')}
        <p className={panelHint}>Auto keeps two-word lines in their final place and re-centres longer lines as each word lands.</p>
      </Box>

      {/* ---------------- effects ---------------- */}
      <Box title="Effect: giant words" testId="dhan-giant">
        <FontSelect id="dhan-flare" label="Giant font" fonts={DHAN_FLARE_FONTS} value={s.flareFont} onChange={(v) => set({ flareFont: v })} userFonts={userFonts} onUploadFont={onUploadFont} />
        <Grid>
          {sl('giant', 'Two-word lines giant')}
          {sl('bigSize', 'Overall size')}
          {sl('giantCap', 'Letter height')}
          {sl('giantMaxW', 'Max width')}
          {sl('condense', 'Squeeze (100 = font width)')}
          {sl('longScale', '6+ letter words')}
          {sl('giantY', 'Height on screen', '%', 0.5, 1)}
        </Grid>
        <span className="text-[11px] text-[var(--text-muted)]">Entry</span>
        <PSeg<DhanEntry>
          label="Giant word entry"
          value={s.entry}
          options={[
            ['mixed', 'Mix'],
            ['drop', 'Drop'],
            ['rise', 'Rise'],
            ['zoomIn', 'Zoom in'],
            ['zoomOut', 'Zoom out'],
            ['cut', 'Cut'],
          ]}
          onChange={(v) => set({ entry: v })}
        />
        <Grid>
          {sl('entryMs', 'Entry time', ' ms')}
          {sl('entryDist', 'Drop distance')}
          {sl('entryZoom', 'Zoom amount')}
          {sl('motionBlur', 'Motion blur')}
          {sl('overshoot', 'Overshoot')}
        </Grid>
      </Box>

      <Box title="Effect: held last word, letter play" testId="dhan-letters">
        <Grid>
          {sl('heroCap', 'Held word height')}
          {sl('heroHold', 'Counts as held after', ' s', 0.1, 1)}
        </Grid>
        {tg('letterPlay', 'Play with its letters (MAN → A → MA → AN)')}
        {s.letterPlay && (
          <>
            {tg('letterPreview', 'Show the middle letter first')}
            <Grid>
              {s.letterPreview && sl('letterPreviewMs', 'First letter for', ' ms')}
              {sl('letterDelayMs', 'Whole word for', ' ms')}
              {sl('letterStepMs', 'Each step', ' ms')}
              {sl('letterPop', 'Pop on each step')}
            </Grid>
            {tg('letterFlip', 'Swap the colours on single letters')}
          </>
        )}
      </Box>

      <Box title="Effect: stretch-in" testId="dhan-stretch">
        {tg('stretch', 'Last word of a two-word line stretches in tall')}
        {s.stretch && (
          <Grid>
            {sl('stretchAmt', 'Stretch', 'x', 0.5, 1)}
            {sl('stretchMs', 'Length', ' ms')}
          </Grid>
        )}
      </Box>

      <Box title="Effect: CAPS flash" testId="dhan-flash">
        {tg('flash', 'Strong words of a CAPS line flash giant')}
        {s.flash && (
          <Grid>
            {sl('flashFrames', 'Frames', '')}
            {sl('flashMinLetters', 'Shortest word', ' letters')}
          </Grid>
        )}
      </Box>

      <Box title="Effect: bold lead, giant ending" testId="dhan-tail">
        <Grid>
          {sl('tail', 'Lines ending giant')}
          {sl('bold', 'Two-word lines bold')}
          {sl('boldSize', 'Bold size')}
        </Grid>
        <p className={panelHint}>A line of short words ending in two long ones: the short ones big and bold, the long ones giant ("i see / POLICE / LIGHTS").</p>
      </Box>

      <Box title="Effect: outlined pair, band" testId="dhan-pair">
        <Grid>
          {sl('pair', 'Two-word lines as a pair')}
          {sl('pairCap', 'Pair letter height', '%', 0.5, 1)}
          {sl('outlineW', 'Outline width')}
          {sl('pairInMs', 'Entry time', ' ms')}
        </Grid>
        {tg('band', 'The next short line slides into a band over the pair')}
        {s.band && (
          <>
            <Grid>
              {sl('bandH', 'Band height')}
              {sl('ghostOpacity', 'Pair behind the band')}
              {sl('bandInMs', 'Slide in', ' ms')}
            </Grid>
            {tg('bandLines', 'Thin lines at the band edges')}
          </>
        )}
      </Box>

      <Box title="Effect: top-left stack, side panel, wipe" testId="dhan-stack">
        <FontSelect id="dhan-soft" label="Stack font" fonts={DHAN_SOFT_FONTS} value={s.softFont} onChange={(v) => set({ softFont: v })} userFonts={userFonts} onUploadFont={onUploadFont} />
        <Grid>
          {sl('stack', 'Lines as a stack')}
          {sl('stackSize', 'Word size')}
          {sl('stackBig', 'Last word size')}
          {sl('stackSqueeze', 'Squeeze')}
          {sl('stackX', 'From the left', '%', 0.1, 1)}
          {sl('stackY', 'From the top', '%', 0.5, 1)}
        </Grid>
        {tg('stackBigCaps', 'Last word in CAPS')}
        {tg('side', 'Side panel with the last word turned (5+ words)')}
        {s.side && (
          <>
            <Grid>
              {sl('sideW', 'Panel width')}
              {sl('sideInMs', 'Panel slide in', ' ms')}
            </Grid>
            {tg('wipe', 'The panel wipes the frame at the end')}
            {s.wipe && <Grid>{sl('wipeMs', 'Wipe time', ' ms')}</Grid>}
          </>
        )}
      </Box>

      <Box title="Effect: scattered words" testId="dhan-scatter">
        <Grid>
          {sl('scatter', 'Lines scattered')}
          {sl('scatterSize', 'Word size')}
          {sl('scatterFrom', 'First word at', '%', 0.5, 1)}
          {sl('scatterTo', 'Last word at', '%', 0.5, 1)}
          {sl('scatterJitter', 'Wobble', '%', 0.5, 1)}
        </Grid>
        <p className={panelHint}>One short word per screen, stepping left to right, the colours swapping each word.</p>
      </Box>

      {/* ---------------- whole video ---------------- */}
      <Box title="Whole video" testId="dhan-video">
        <PSeg<DhanFraming>
          label="Portrait / square framing"
          value={s.framing}
          options={[
            ['letterbox', '16:9 with black bars'],
            ['fill', 'Fill the frame'],
          ]}
          onChange={(v) => set({ framing: v })}
        />
        <p className={panelHint}>For 9:16, 1:1 and 4:3 videos. The reference is a 16:9 picture between black bars.</p>
        {tg('intro', 'Opens with a growing star')}
        {s.intro && (
          <Grid>
            {sl('introMs', 'Intro length', ' ms')}
            {sl('starSize', 'Star start size')}
            {sl('starGrowth', 'Star growth')}
            <PColor label="Behind the star" value={s.introBg} onChange={(v) => set({ introBg: v })} />
          </Grid>
        )}
        <Grid>
          {sl('cutMs', 'Cut softness', ' ms')}
          {sl('flicker', 'Frame flicker', '%', 0.5, 1)}
          {sl('breathe', 'Tone breathing')}
          {sl('grain', 'Grain')}
          {sl('push', 'Slow push in')}
          {sl('vignette', 'Vignette')}
          {sl('glow', 'Glow')}
        </Grid>
        {tg('fadeOut', 'Fade to black at the end')}
        {s.fadeOut && (
          <Grid>
            {sl('fadeMs', 'Fade length', ' ms', 50)}
            {sl('fadeGapMs', 'Black before the end', ' ms', 10)}
          </Grid>
        )}
        <span className={panelH3}>Watermark</span>
        <input type="text" aria-label="dhan lyrics watermark text" maxLength={64} value={s.wmText} onChange={(e) => set({ wmText: e.target.value })} placeholder="@yourhandle" className={panelInput} />
        {s.wmText.trim() && (
          <>
            <Grid>
              {sl('wmSize', 'Size')}
              {sl('wmOpacity', 'Opacity')}
            </Grid>
            <PSeg<DhanCorner>
              label="Watermark corner"
              value={s.wmCorner}
              options={[
                ['tl', 'Top left'],
                ['tr', 'Top right'],
                ['bl', 'Bottom left'],
                ['br', 'Bottom right'],
              ]}
              onChange={(v) => set({ wmCorner: v })}
            />
          </>
        )}
      </Box>

      <div className={panelBox}>
        <div className="flex items-center justify-between gap-2">
          <span className={panelH3}>Layout picks</span>
          <div className="flex gap-2">
            <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
              <Shuffle className="w-3 h-3" /> Shuffle
            </button>
            <button type="button" className={panelBtn} onClick={() => onUpdateStyle({ dhan: { v: DHAN_VERSION } })}>
              <RotateCcw className="w-3 h-3" /> Reference look
            </button>
          </div>
        </div>
        <p className={panelHint}>Shuffle re-picks which lines go giant, pair, stack or scatter and the giant entries; they are fixed per seed, so the preview and the export match. Reference look puts every setting back.</p>
      </div>
    </div>
  );
};
