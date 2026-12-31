/**
 * ourplaylist v3 settings (Style tab): the black minimal music-player screen. Every knob lives in
 * `style.ourplaylist3` (one Firestore field). The Effects section is built from OURPLAYLIST3_FX (one
 * switch per part of the player, gear = its settings); this panel adds the cover image / video
 * upload, the moving lines size group, the colour palettes, the censor-word switch and the reset.
 * Ranges come from OURPLAYLIST3_SPEC so panel and clamping agree.
 */
import React, { useState } from 'react';
import { Film, Image as ImageIcon, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  OP3_PALETTES,
  OURPLAYLIST3_SPEC,
  op3PaletteId,
  op3PalettePatch,
  ourplaylist3ResetToReference,
  ourplaylist3Settings,
  type Op3NumKey,
  type Ourplaylist3Settings,
} from '../utils/ourplaylist3Style';
import { ingestClipFile, isImageFile, isVideoFile } from '../utils/ourplaylistMedia';
import { GALLERY_IMAGE_ACCEPT, GALLERY_VIDEO_ACCEPT } from '../utils/uploadMedia';
import { PSection, PSlider, PaletteGrid, panelBtn, panelHint, CensorToggle } from './styleControls';
import { StyleFxSection } from './StyleFxSection';
import { OURPLAYLIST3_FX } from '../utils/styleFx/ourplaylist3';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

// Gallery-friendly accepts: `image/*` / `video/*` keep the phone's Gallery / Photos picker available
// (a list of single image subtypes made Android open the Files browser and grey gallery photos out).
const COVER_IMAGE_ACCEPT = GALLERY_IMAGE_ACCEPT;
const COVER_VIDEO_ACCEPT = GALLERY_VIDEO_ACCEPT;

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const Ourplaylist3Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = ourplaylist3Settings(style);
  const set = (patch: Partial<Ourplaylist3Settings>) => onUpdateStyle({ ourplaylist3: { ...s, ...patch } });
  const palette = op3PaletteId(s);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const sl = (k: Op3NumKey, label: string, unit = '', digits?: number) => {
    const sp = OURPLAYLIST3_SPEC[k];
    return (
      <PSlider
        key={k}
        label={label}
        value={s[k] as number}
        min={sp.min}
        max={sp.max}
        step={sp.step}
        unit={unit}
        digits={digits}
        onChange={(v) => set({ [k]: v } as Partial<Ourplaylist3Settings>)}
      />
    );
  };
  const pickCover = async (file: File, kind: 'image' | 'video') => {
    if (kind === 'image' && !isImageFile(file)) {
      setCoverError('Choose a photo (JPG, PNG, WebP…).');
      return;
    }
    if (kind === 'video' && !isVideoFile(file)) {
      setCoverError('Choose a video (MP4, MOV, WebM…).');
      return;
    }
    setCoverBusy(true);
    setCoverError(null);
    try {
      const clip = await ingestClipFile(file);
      if (kind === 'image') set({ coverImageId: clip.id, coverVideoId: '' });
      else set({ coverVideoId: clip.id, coverImageId: '' });
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : 'Could not store the cover on this device.');
    } finally {
      setCoverBusy(false);
    }
  };
  const hasCover = Boolean(s.coverImageId || s.coverVideoId);
  const linesAll = Math.round((s.waveScale + s.cardBarScale) / 2);

  return (
    <div data-testid="ourplaylist3-section" className="contents">
      {/* ---------------- effects / player ---------------- */}
      <StyleFxSection adapter={OURPLAYLIST3_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ourplaylist3-fx" title="Effects & player">
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
        <button type="button" className={panelBtn} onClick={() => onUpdateStyle({ ourplaylist3: ourplaylist3ResetToReference(s) })}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </StyleFxSection>

      {/* ---------------- cover image or video ---------------- */}
      <PSection group="background" title="Cover image or video" testId="ourplaylist3-cover" keywords="cover album art image photo video upload square">
        <div className="flex items-center gap-2 min-w-0">
          <label className={`${panelBtn} shrink-0 cursor-pointer`}>
            <ImageIcon className="w-3 h-3" /> {s.coverImageId ? 'Replace photo' : 'Choose photo'}
            <input
              type="file"
              accept={COVER_IMAGE_ACCEPT}
              aria-label="Upload a cover image for ourplaylist v3"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void pickCover(f, 'image');
              }}
            />
          </label>
          <label className={`${panelBtn} shrink-0 cursor-pointer`}>
            <Film className="w-3 h-3" /> {s.coverVideoId ? 'Replace video' : 'Choose video'}
            <input
              type="file"
              accept={COVER_VIDEO_ACCEPT}
              aria-label="Upload a cover video for ourplaylist v3"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void pickCover(f, 'video');
              }}
            />
          </label>
          {hasCover && (
            <button
              type="button"
              className={`${panelBtn} shrink-0`}
              aria-label="Remove the uploaded cover"
              onClick={() => set({ coverImageId: '', coverVideoId: '' })}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
        {coverBusy && (
          <div className="text-[10.5px] text-[var(--text-secondary)]" role="status" aria-live="polite">
            Preparing cover…
          </div>
        )}
        {coverError && <p className="text-[11px] text-red-400">{coverError}</p>}
        <p className={panelHint}>
          {s.coverVideoId
            ? 'Your video loops, muted, inside the square cover with the rest of the song (preview and export).'
            : s.coverImageId
              ? 'Your photo fills the square cover (preview and export).'
              : 'No uploaded cover yet: the cover shows your background photo, or the dark vinyl placeholder.'}
        </p>
      </PSection>

      {/* ---------------- moving lines size ---------------- */}
      <PSection group="layout" title="Moving lines size" testId="ourplaylist3-lines" keywords="moving lines bars waveform size height thickness count scale cover outline">
        <PSlider
          label="All moving lines size"
          value={linesAll}
          min={OURPLAYLIST3_SPEC.waveScale.min}
          max={OURPLAYLIST3_SPEC.waveScale.max}
          step={1}
          unit="%"
          onChange={(v) => set({ waveScale: v, cardBarScale: v })}
        />
        <span className="block text-[11px] text-[var(--text-muted)]">Outer waveform lines</span>
        <Grid>
          {sl('waveScale', 'Height', '%')}
          {sl('waveWidth', 'Thickness', '%')}
          {sl('waveBars', 'Number of lines')}
        </Grid>
        <span className="block text-[11px] text-[var(--text-muted)]">Card lines</span>
        <Grid>
          {sl('cardBarScale', 'Height', '%')}
          {sl('cardBarWidth', 'Thickness', '%')}
          {sl('cardBars', 'Number of lines')}
        </Grid>
        <span className="block text-[11px] text-[var(--text-muted)]">Cover outline</span>
        <Grid>{sl('outlineWidth', 'Outline thickness', ' px', 1)}</Grid>
        <p className={panelHint}>100 % is the reference look. The outer waveform lines sit either side of the card; the card lines sit inside the grey card. Each group can also be sized separately.</p>
      </PSection>

      {/* ---------------- colour palettes ---------------- */}
      <PSection group="colours" title={`Colour palettes (${OP3_PALETTES.length})`} testId="ourplaylist3-palettes" keywords="palette colours background title artist lyric handle theme">
        <PaletteGrid
          label="ourplaylist v3 colour palettes"
          items={[...OP3_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bg, b: p.title })), { id: 'custom', label: 'Custom', a: s.bg, b: s.titleColor }]}
          value={palette}
          onPick={(id) => {
            const p = OP3_PALETTES.find((x) => x.id === id);
            if (p) onUpdateStyle({ ourplaylist3: { ...s, ...op3PalettePatch(p) } });
          }}
        />
        <p className={panelHint}>Each palette sets the page, title, artist, lyric and handle colours together. Midnight is the reference look; the individual colours are under the effects&rsquo; gears (Title colour, Artist colour, Lyric colour, Handle colour) and Page colour under Advanced.</p>
      </PSection>
    </div>
  );
};

export default Ourplaylist3Panel;
