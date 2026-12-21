/**
 * thunderclouds v1 settings (Style tab). Every knob lives in `style.thunder1` (one Firestore field);
 * the CD picture is the style's first background photo, the background is the user's own upload
 * (or the imported video; black until there is one). Laid out for a 360 px phone. Loaded on demand (React.lazy) with the style.
 */
import React from 'react';
import { RefreshCw, Trash2, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  THUNDER1_DEFAULTS,
  THUNDER1_LOOKS,
  THUNDER1_LOOK_IDS,
  applyThunder1Look,
  thunder1Settings,
  type Thunder1Align,
  type Thunder1Bg,
  type Thunder1Case,
  type Thunder1Font,
  type Thunder1Settings,
  type Thunder1SpinDir,
  type Thunder1Sticker,
} from '../utils/thunder1Style';
import { deleteClipAsset, ingestClipFile, registry } from '../utils/ourplaylistMedia';
import { CD_SIZE_MAX, CD_SIZE_MIN } from '../utils/cdLayout';
import { PColor, PSeg, PSlider, PToggle, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** CD picture: id of the first background photo, its thumbnail, upload / remove. */
  photoId?: string;
  thumb?: React.ReactNode;
  photosPreparing?: number;
  onAddPhotos: (files: File[]) => void;
  onRemovePhoto: (id: string) => void;
}

const Row: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="text-[11px] text-[var(--text-muted)] block">{children}</span>;

/** A wrapping grid of choice buttons (6 choices do not fit one segmented row at 360 px). */
function ChoiceGrid<T extends string>(p: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={p.label} data-testid={p.testId}>
      {p.options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={p.value === id}
          onClick={() => p.onChange(id)}
          className={`h-8 min-w-0 px-1.5 rounded-md border text-[11px] truncate ${
            p.value === id
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export const Thunder1Panel: React.FC<Props> = ({ style, onUpdateStyle, photoId, thumb, photosPreparing = 0, onAddPhotos, onRemovePhoto }) => {
  const s = thunder1Settings(style);
  const set = (patch: Partial<Thunder1Settings>) => onUpdateStyle({ thunder1: { ...s, ...patch } });
  // the upload finishes later: patch the LATEST settings
  const styleRef = React.useRef(style);
  styleRef.current = style;
  const [bgBusy, setBgBusy] = React.useState('');
  const [bgError, setBgError] = React.useState('');
  React.useEffect(() => {
    registry.sync(s.clips);
  }, [s.clips]);
  const onBgFile = async (f: File) => {
    setBgError('');
    setBgBusy(`Adding ${f.name}`);
    try {
      const clip = await ingestClipFile(f, (p) => setBgBusy(`Shrinking ${f.name} for phones… ${Math.round(p * 100)}%`));
      const cur = thunder1Settings(styleRef.current);
      const old = cur.clips[0];
      onUpdateStyle({ thunder1: { ...cur, bgMode: 'video', clips: [clip] } });
      if (old && old.id !== clip.id) void deleteClipAsset(old.id).catch(() => undefined);
    } catch (e) {
      setBgError(e instanceof Error ? e.message : 'That file could not be added.');
    }
    setBgBusy('');
  };
  const resetGroup = (keys: Array<keyof Thunder1Settings>) => {
    const patch: Partial<Thunder1Settings> = {};
    const base = applyThunder1Look(THUNDER1_DEFAULTS, s.look);
    for (const k of keys) (patch as Record<string, unknown>)[k] = base[k];
    set(patch);
  };
  const Head: React.FC<{ title: string; keys: Array<keyof Thunder1Settings> }> = ({ title, keys }) => (
    <div className="flex items-center justify-between gap-2">
      <h3 className={panelH3}>{title}</h3>
      <button type="button" className={panelBtn} onClick={() => resetGroup(keys)} aria-label={`Reset ${title}`}>
        <RefreshCw className="w-3 h-3" /> Reset
      </button>
    </div>
  );

  return (
    <div data-testid="thunder1-section">
      {/* ---- Look presets (one per reference clip) ---- */}
      <div className={panelBox}>
        <h3 className={panelH3}>Look</h3>
        <p className={panelHint}>Each look copies one of the reference edits: case, lyric font, layout, spin and zoom. Everything below stays editable.</p>
        <ChoiceGrid
          label="Look"
          testId="thunder1-looks"
          value={s.look}
          options={THUNDER1_LOOK_IDS.map((id) => [id, THUNDER1_LOOKS[id].label] as [typeof id, string])}
          onChange={(v) => onUpdateStyle({ thunder1: applyThunder1Look(s, v) })}
        />
      </div>

      {/* ---- CD picture ---- */}
      <div className={panelBox}>
        <h3 className={panelH3}>CD picture</h3>
        <div className="flex items-center gap-2.5" data-testid="thunder1-disc-picture">
          <div className="relative w-16 h-16 shrink-0 rounded-full overflow-hidden border border-[var(--border-subtle)] bg-black">
            {photoId ? thumb : <span className="absolute inset-0 flex items-center justify-center text-[9px] text-[var(--text-muted)]">plain</span>}
            <span className="absolute left-1/2 top-1/2 w-5 h-5 -ml-2.5 -mt-2.5 rounded-full bg-black border-2 border-white/70" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className={panelHint}>Your picture is printed on the CD and spins in the case. A new one replaces the old one.</p>
            <div className="flex gap-1.5">
              <label className="flex-1 h-9 rounded-md border border-dashed border-[var(--accent)]/70 bg-[var(--accent-soft)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {photoId ? 'Replace picture' : 'Add CD picture'}
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Upload CD picture"
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files.length) onAddPhotos(files.slice(0, 1));
                  }}
                />
              </label>
              {photoId && (
                <button
                  type="button"
                  aria-label="Remove CD picture"
                  onClick={() => onRemovePhoto(photoId)}
                  className="w-9 h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {photosPreparing > 0 && (
              <div className="text-[10.5px] text-[var(--text-secondary)]" role="status" aria-live="polite">
                Preparing picture…
              </div>
            )}
          </div>
        </div>
        <PToggle label="Black and white picture" checked={s.mono} onChange={(v) => set({ mono: v })} />
        <Row>
          <PSlider label="Contrast" value={s.contrast} min={50} max={250} unit="%" onChange={(v) => set({ contrast: v })} />
          <PSlider label="Brightness" value={s.brightness} min={40} max={180} unit="%" onChange={(v) => set({ brightness: v })} />
        </Row>
        <PSlider label="Picture zoom" value={s.picZoom} min={100} max={250} unit="%" onChange={(v) => set({ picZoom: v })} />
      </div>

      {/* ---- Lyrics ---- */}
      <div className={panelBox}>
        <Head title="Lyrics" keys={['font', 'textColor', 'textSize', 'lineSpacing', 'maxChars', 'maxWidth', 'maxRows', 'align', 'textX', 'textY', 'glow', 'glowColor', 'revealMs', 'holdSec']} />
        <div className="space-y-1">
          <Label>Font</Label>
          <PSeg<Thunder1Font>
            label="Lyric font"
            value={s.font}
            options={[
              ['cond', 'Italic'],
              ['brush', 'Bold italic'],
              ['round', 'Bold'],
            ]}
            onChange={(v) => set({ font: v })}
          />
          <p className={panelHint}>Arial Narrow (the free look-alike Liberation Sans Narrow on devices without it).</p>
        </div>
        <Row>
          <PColor label="Text colour" value={s.textColor} onChange={(v) => set({ textColor: v })} />
          <PColor label="Glow colour" value={s.glowColor} onChange={(v) => set({ glowColor: v })} />
        </Row>
        <Row>
          <PSlider label="Size" value={s.textSize} min={40} max={260} onChange={(v) => set({ textSize: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={250} unit="%" onChange={(v) => set({ glow: v })} />
        </Row>
        <Row>
          <PSlider label="Line spacing" value={s.lineSpacing} min={0.85} max={2} step={0.01} digits={2} onChange={(v) => set({ lineSpacing: v })} />
          <PSlider label="Rows at once" value={s.maxRows} min={1} max={6} onChange={(v) => set({ maxRows: v })} />
        </Row>
        <Row>
          <PSlider label="Letters per row" value={s.maxChars} min={0} max={40} onChange={(v) => set({ maxChars: v })} />
          <PSlider label="Row width" value={s.maxWidth} min={240} max={1500} onChange={(v) => set({ maxWidth: v })} />
        </Row>
        <div className="space-y-1">
          <Label>Align</Label>
          <PSeg<Thunder1Align>
            label="Lyric alignment"
            value={s.align}
            options={[
              ['left', 'Left'],
              ['center', 'Centred'],
            ]}
            onChange={(v) => set({ align: v })}
          />
        </div>
        <Row>
          <PSlider label={s.align === 'center' ? 'Centre' : 'Left edge'} value={s.textX} min={0} max={1800} onChange={(v) => set({ textX: v })} />
          <PSlider label="Up / down" value={s.textY} min={100} max={1000} onChange={(v) => set({ textY: v })} />
        </Row>
        <Row>
          <PSlider label="Word fade in" value={s.revealMs} min={0} max={800} unit="ms" onChange={(v) => set({ revealMs: v })} />
          <PSlider label="Hold after line" value={s.holdSec} min={0.2} max={6} step={0.1} digits={1} unit="s" onChange={(v) => set({ holdSec: v })} />
        </Row>
      </div>

      {/* ---- CD case ---- */}
      <div className={panelBox}>
        <Head title="CD case" keys={['caseLook', 'caseColor', 'cdSize', 'caseX', 'caseY', 'sticker', 'stickerText', 'spinRpm', 'spinDir']} />
        <div className="space-y-1">
          <Label>Case</Label>
          <ChoiceGrid<Thunder1Case>
            label="Case look"
            testId="thunder1-cases"
            value={s.caseLook}
            options={[
              ['smoke', 'Smoke'],
              ['frost', 'Frost'],
              ['gold', 'Gold'],
              ['amethyst', 'Amethyst'],
              ['chrome', 'Chrome'],
              ['outline', 'Outline'],
            ]}
            onChange={(v) => set({ caseLook: v, caseColor: '' })}
          />
        </div>
        <div className="flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <PColor label="Case colour" value={s.caseColor || '#808080'} onChange={(v) => set({ caseColor: v })} />
          </div>
          {s.caseColor && (
            <button type="button" className={panelBtn} onClick={() => set({ caseColor: '' })}>
              Look colour
            </button>
          )}
        </div>
        <Row>
          <PSlider label="CD size" value={s.cdSize} min={CD_SIZE_MIN} max={CD_SIZE_MAX} step={0.5} digits={1} unit="%" onChange={(v) => set({ cdSize: v })} />
          <PSlider label="Disc spin" value={s.spinRpm} min={0} max={60} step={0.1} digits={1} unit=" rpm" onChange={(v) => set({ spinRpm: v })} />
        </Row>
        <Row>
          <PSlider label="Case left / right" value={s.caseX} min={-900} max={600} onChange={(v) => set({ caseX: v })} />
          <PSlider label="Case up / down" value={s.caseY} min={-400} max={400} onChange={(v) => set({ caseY: v })} />
        </Row>
        <div className="space-y-1">
          <Label>Spin direction</Label>
          <PSeg<Thunder1SpinDir>
            label="Spin direction"
            value={s.spinDir}
            options={[
              ['cw', 'Clockwise'],
              ['ccw', 'Counter'],
            ]}
            onChange={(v) => set({ spinDir: v })}
          />
        </div>
        <div className="space-y-1">
          <Label>Sticker</Label>
          <PSeg<Thunder1Sticker>
            label="Sticker"
            value={s.sticker}
            options={[
              ['label', 'Label'],
              ['advisory', 'Warning'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ sticker: v })}
          />
        </div>
        <input
          className={panelInput}
          aria-label="Case label text"
          value={s.stickerText}
          maxLength={24}
          placeholder="Label text (sticker, spine, strip)"
          onChange={(e) => set({ stickerText: e.target.value })}
        />
      </div>

      {/* ---- Motion ---- */}
      <div className={panelBox}>
        <Head title="Motion" keys={['zoom', 'zoomMin', 'zoomMax', 'zoomPeriod', 'zoomSpeedUp', 'shake', 'shakeSpeed', 'textMotion']} />
        <PToggle label="Case zooms in and out" checked={s.zoom} onChange={(v) => set({ zoom: v })} />
        {s.zoom && (
          <>
            <p className={panelHint}>Measured: 87.5 % to 103 %, the first cycle about 5 s, each one a bit faster.</p>
            <Row>
              <PSlider label="Smallest" value={s.zoomMin} min={50} max={120} step={0.5} digits={1} unit="%" onChange={(v) => set({ zoomMin: v, zoomMax: Math.max(v, s.zoomMax) })} />
              <PSlider label="Largest" value={s.zoomMax} min={50} max={150} step={0.5} digits={1} unit="%" onChange={(v) => set({ zoomMax: v, zoomMin: Math.min(v, s.zoomMin) })} />
            </Row>
            <Row>
              <PSlider label="First cycle" value={s.zoomPeriod} min={1} max={12} step={0.1} digits={1} unit="s" onChange={(v) => set({ zoomPeriod: v })} />
              <PSlider label="Speed-up" value={s.zoomSpeedUp} min={0} max={100} unit="%" onChange={(v) => set({ zoomSpeedUp: v })} />
            </Row>
          </>
        )}
        <PSlider label="Lyric motion" value={s.textMotion} min={0} max={300} unit="%" onChange={(v) => set({ textMotion: v })} />
        <Row>
          <PSlider label="Hand shake" value={s.shake} min={0} max={300} unit="%" onChange={(v) => set({ shake: v })} />
          <PSlider label="Shake speed" value={s.shakeSpeed} min={25} max={300} unit="%" onChange={(v) => set({ shakeSpeed: v })} />
        </Row>
      </div>

      {/* ---- Background (the user's own; there is no built-in one) ---- */}
      <div className={panelBox}>
        <Head title="Background" keys={['bgMode', 'bgBrightness', 'bgSaturation', 'bgTint', 'bgColor']} />
        <div className="space-y-1">
          <Label>Background</Label>
          <PSeg<Thunder1Bg>
            label="Background"
            value={s.bgMode}
            options={[
              ['video', 'My background'],
              ['solid', 'Colour'],
            ]}
            onChange={(v) => set({ bgMode: v })}
          />
        </div>
        {s.bgMode === 'video' && (
          <div className="space-y-1.5" data-testid="thunder1-bg-upload">
            {s.clips.length === 0 && (
              <p className="text-[11.5px] font-medium text-[var(--text-primary)]" role="note">
                Upload your background: a night video or a photo. Until you add one the frame stays black.
              </p>
            )}
            <p className={panelHint}>Graded dark navy like the reference. Stored on this device only; big videos are shrunk to 1280 px so phones play them smoothly. A video imported with the song is used when nothing is uploaded here.</p>
            <div className="flex gap-1.5">
              <label className={`flex-1 h-9 rounded-md border border-dashed border-[var(--accent)]/70 bg-[var(--accent-soft)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 cursor-pointer ${bgBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                <Upload className="w-3.5 h-3.5" />
                {s.clips.length ? 'Replace background' : 'Upload your background'}
                <input
                  type="file"
                  accept="video/*,image/jpeg,image/png,image/webp,image/avif"
                  aria-label="Upload your background"
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files[0]) void onBgFile(files[0]);
                  }}
                />
              </label>
              {s.clips.length > 0 && (
                <button
                  type="button"
                  aria-label="Remove background"
                  onClick={() => {
                    const old = s.clips[0];
                    set({ clips: [] });
                    if (old) void deleteClipAsset(old.id).catch(() => undefined);
                  }}
                  className="w-9 h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {s.clips[0] && <p className="text-[10.5px] text-[var(--text-secondary)] truncate">{s.clips[0].kind === 'video' ? 'Video' : 'Photo'}: {s.clips[0].name || 'background'}</p>}
            {bgBusy && <p className="text-[10.5px] text-[var(--accent)]" role="status">{bgBusy}</p>}
            {bgError && <p className="text-[10.5px] text-red-400">{bgError}</p>}
          </div>
        )}
        {s.bgMode === 'solid' ? (
          <PColor label="Colour" value={s.bgColor} onChange={(v) => set({ bgColor: v })} />
        ) : (
          <>
            <Row>
              <PSlider label="Brightness" value={s.bgBrightness} min={20} max={300} unit="%" onChange={(v) => set({ bgBrightness: v })} />
              <PSlider label="Colour" value={s.bgSaturation} min={0} max={150} unit="%" onChange={(v) => set({ bgSaturation: v })} />
            </Row>
            <PColor label="Tint" value={s.bgTint} onChange={(v) => set({ bgTint: v })} />
          </>
        )}
      </div>

      {/* ---- Watermark ---- */}
      <div className={panelBox}>
        <Head title="Watermark" keys={['wmSize', 'wmOpacity', 'wmColor', 'wmGlow']} />
        <p className={panelHint}>Your handle, handwritten under the CD case. Empty = no watermark.</p>
        <input
          className={panelInput}
          aria-label="thunderclouds watermark text"
          value={s.wmText}
          maxLength={40}
          placeholder="@yourname"
          onChange={(e) => set({ wmText: e.target.value })}
        />
        <Row>
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
          <PSlider label="Opacity" value={s.wmOpacity} min={10} max={100} unit="%" onChange={(v) => set({ wmOpacity: v })} />
        </Row>
        <Row>
          <PColor label="Colour" value={s.wmColor} onChange={(v) => set({ wmColor: v })} />
          <PSlider label="Glow" value={s.wmGlow} min={0} max={250} unit="%" onChange={(v) => set({ wmGlow: v })} />
        </Row>
      </div>

      {/* ---- Intro ---- */}
      <div className={panelBox}>
        <h3 className={panelH3}>Intro and ending</h3>
        <PToggle label="Ring and flash at the start" checked={s.intro} onChange={(v) => set({ intro: v })} />
        <PToggle label="Fade to black at the end" checked={s.outro} onChange={(v) => set({ outro: v })} />
        <p className={panelHint}>Shows in the export and while the preview plays from the start.</p>
      </div>
    </div>
  );
};

export default Thunder1Panel;
