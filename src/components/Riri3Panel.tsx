/**
 * riri v3 settings (Style tab). Every knob lives in `style.riri3` (one Firestore field); text case
 * uses the shared top-level key. Ranges come from RIRI3_SPEC so the panel and the clamping agree.
 * Laid out for a 360 px phone (two controls per row at most).
 */
import React, { useState } from 'react';
import { Shuffle, Upload, X } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import {
  RIRI3_PALETTES,
  RIRI3_SPEC,
  riri3Colors,
  riri3Settings,
  type Riri3GlitchMode,
  type Riri3NumKey,
  type Riri3Settings,
  type Riri3VideoMode,
} from '../utils/riri3Style';
import { createAssetId, saveAsset } from '../utils/assetStore';
import { movingBackdropKind } from '../utils/movingBackdrop';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField, PAdvanced, PSection, CensorToggle } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const selectCls = 'w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]';
const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

function Box(p: { title: string; open?: boolean; testId?: string; children: React.ReactNode }) {
  return (
    <details className={panelBox} open={p.open} data-testid={p.testId}>
      <summary className={`${panelH3} cursor-pointer select-none`}>{p.title}</summary>
      <div className="space-y-3 pt-2">{p.children}</div>
    </details>
  );
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const Riri3Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = riri3Settings(style);
  const set = (patch: Partial<Riri3Settings>) => onUpdateStyle({ riri3: { ...s, ...patch } });
  const cur = riri3Colors(s);
  const [bgError, setBgError] = useState<string | null>(null);

  const sl = (k: Riri3NumKey, label: string, unit = '', digits?: number) => {
    const sp = RIRI3_SPEC[k];
    return (
      <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<Riri3Settings>)} />
    );
  };
  const tg = (k: keyof Riri3Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<Riri3Settings>)} />;

  const pickBackground = async (file: File) => {
    const kind = movingBackdropKind(file);
    if (!kind) {
      setBgError('Choose a video (MP4, MOV, WebM) or a GIF.');
      return;
    }
    if (file.size > 400 * 1024 * 1024) {
      setBgError('That file is over 400 MB.');
      return;
    }
    const id = createAssetId('bgmedia');
    const ok = await saveAsset({ id, kind: 'bgmedia', blob: file, name: file.name, mimeType: file.type || (kind === 'gif' ? 'image/gif' : 'video/mp4'), savedAt: Date.now() });
    if (!ok) {
      setBgError('Could not store the file on this device.');
      return;
    }
    setBgError(null);
    set({ bgMediaId: id, bgMediaKind: kind, bgMediaName: file.name.slice(0, 120) });
  };

  return (
    <div data-testid="riri3-section" className="contents">
      {/* ---------------- background ---------------- */}
      <PSection group="background" title="Background video" testId="riri3-video">
        <div className="flex items-center gap-2 min-w-0">
          <label className={`${panelBtn} shrink-0 cursor-pointer`}>
            <Upload className="w-3 h-3" /> {s.bgMediaId ? 'Replace' : 'Add video / GIF'}
            <input
              type="file"
              accept="video/*,image/gif"
              aria-label="Background video for riri v3"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void pickBackground(f);
              }}
            />
          </label>
          {s.bgMediaId ? (
            <>
              <span className="text-[11px] text-[var(--text-secondary)] truncate flex-1 min-w-0">{s.bgMediaName || 'Background video'}</span>
              <button type="button" className={`${panelBtn} shrink-0`} aria-label="Remove background video" onClick={() => set({ bgMediaId: '', bgMediaKind: '', bgMediaName: '' })}>
                <X className="w-3 h-3" />
              </button>
            </>
          ) : (
            <span className={`${panelHint} flex-1 min-w-0`}>None yet</span>
          )}
        </div>
        {bgError && <p className="text-[11px] text-red-400">{bgError}</p>}
        <p className={panelHint}>
          Your video loops behind the lyrics once it takes over. With none picked, an imported video project uses its own video, otherwise your
          background photo; with neither, the colours keep swapping.
        </p>
        <span className="text-[11px] text-[var(--text-muted)]">When the video takes over</span>
        <PSeg<Riri3VideoMode>
          label="When the video takes over"
          value={s.videoMode}
          options={[
            ['after', 'After lines'],
            ['alternate', 'Alternate'],
            ['always', 'Always'],
            ['never', 'Never'],
          ]}
          onChange={(v) => set({ videoMode: v })}
        />
        <Grid>
          {(s.videoMode === 'after' || s.videoMode === 'alternate') && sl('colourLines', 'Lines on colours')}
          {s.videoMode === 'alternate' && sl('videoLines', 'Lines on video')}
          {sl('videoDim', 'Darken video', '%')}
        </Grid>
      </PSection>

      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colours & palette (${RIRI3_PALETTES.length} combos)`} testId="riri3-colours">
        <PaletteGrid
          label="riri v3 colours"
          items={[...RIRI3_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.light })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Dark" value={cur.dark} onChange={(v) => set({ ...cur, dark: v, palette: 'custom' })} />
          <PColor label="Light" value={cur.light} onChange={(v) => set({ ...cur, light: v, palette: 'custom' })} />
          <PColor label="Light flicker" value={cur.light2} onChange={(v) => set({ ...cur, light2: v, palette: 'custom' })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => set({ ...cur, textOnDark: v, palette: 'custom' })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => set({ ...cur, textOnLight: v, palette: 'custom' })} />
        </Grid>
        {tg('flipOnWords', 'Swap colours on every word')}
        {tg('flicker', 'Light colour flicker')}
        {tg('startLight', 'First word on the light colour')}
        {sl('idleFlipSec', 'Swap every (no lyric on screen)', ' s', 2)}
      </PSection>

      {/* ---------------- lyrics ---------------- */}
      <PSection group="text" testId="riri3-lyrics">
        <div className="space-y-1 min-w-0">
          <label htmlFor="riri3-font" className="text-[11px] text-[var(--text-muted)]">
            Font
          </label>
          <div className="flex gap-1.5">
            <select id="riri3-font" value={s.font} onChange={(e) => set({ font: e.target.value })} className={`${selectCls} flex-1 min-w-0`}>
              <option value="narrow">Arial Narrow (reference)</option>
              <option value="arial">Arial</option>
              {userFonts.length > 0 && (
                <optgroup label="Your fonts">
                  {userFonts.map((f) => (
                    <option key={f.id} value={`custom:${f.family}`}>
                      {f.label} (uploaded)
                    </option>
                  ))}
                </optgroup>
              )}
              {s.font.startsWith('custom:') && !userFonts.some((f) => `custom:${f.family}` === s.font) && <option value={s.font}>Uploaded font (not on this device)</option>}
            </select>
            {onUploadFont && (
              <label className={`${panelBtn} shrink-0 cursor-pointer`}>
                <Upload className="w-3 h-3" /> Upload
                <input
                  type="file"
                  accept={FONT_ACCEPT}
                  aria-label="Upload a font for riri v3"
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
        <Grid>
          {sl('textSize', 'Size', '%')}
          {sl('textWidth', 'Letter width', '%')}
          {sl('italicChance', 'Italic words', '%')}
          {sl('outline', 'Dark outline', '%')}
        </Grid>
        <div className="space-y-1">
          <label htmlFor="riri3-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select id="riri3-case" value={style.textCase ?? 'none'} onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })} className={selectCls}>
            <option value="none">As written</option>
            <option value="lower">lower case</option>
            <option value="upper">UPPER CASE</option>
            <option value="title">Title Case</option>
          </select>
        </div>
        {tg('ghostFrame', 'One-frame overlap on each new word')}
        <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
          <Shuffle className="w-3 h-3" /> New italic words
        </button>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <p className={panelHint}>Words pop in one at a time and stay still; each row stays centred.</p>
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" testId="riri3-layout">
        <Grid>
          {sl('rowEm', 'Row width', ' em', 1)}
          {sl('lineGap', 'Row spacing', '%')}
          {sl('textY', 'Height on screen', '%')}
          {sl('textX', 'Across', '%', 1)}
          {sl('maxWords', 'Most words on screen')}
        </Grid>
      </PSection>

      {/* ---------------- glitch ---------------- */}
      <PSection group="effects" title="Stretch glitch" order={20} testId="riri3-glitch">
        <PSeg<Riri3GlitchMode>
          label="When the glitch fires"
          value={s.glitch}
          options={[
            ['sections', 'New sections'],
            ['lines', 'Every line'],
            ['off', 'Off'],
          ]}
          onChange={(v) => set({ glitch: v })}
        />
        <Grid>
          {sl('glitchAmount', 'Strength', '%')}
        </Grid>
        <PAdvanced>
          <Grid>
            {sl('glitchFrames', 'Frames')}
            {sl('glitchAfterGapSec', 'Also after a pause of', ' s', 1)}
          </Grid>
        </PAdvanced>
        <p className={panelHint}>The old line blows up tall for a few frames, then the new line lands stretched and settles (the first lyric and when the video starts).</p>
      </PSection>

      {/* ---------------- symbol ---------------- */}
      <PSection group="effects" title="Spinning symbol" order={30} testId="riri3-symbol">
        <PToggle label="Show the planet" checked={s.symbol} onChange={(v) => set({ symbol: v })}>
          <PColor label="Line colour" value={s.symbolColor} onChange={(v) => set({ symbolColor: v })} />
          <Grid>
            {sl('symbolSize', 'Size', '%')}
            {sl('symbolY', 'Height on screen', '%', 1)}
            {sl('symbolSpeed', 'Spin speed', '°/s')}
          </Grid>
          {tg('symbolClockwise', 'Spin clockwise')}
          {tg('symbolRise', 'Rise in at the start')}
        </PToggle>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="riri3-watermark">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="riri v3 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>
            {sl('wmEvery', 'Every N lines')}
            {sl('wmSec', 'Stays for', ' s', 1)}
            {sl('wmSize', 'Size', '%')}
          </Grid>
          <p className={panelHint}>Small, under the lyric, in the lyric colour.</p>
        </PToggle>
      </PSection>
    </div>
  );
};
