/**
 * primo v1 (CD case) settings (Style tab). Every knob lives in `style.primo` (one Firestore field);
 * the disc picture is the style's first background photo. Laid out for a 360 px phone.
 */
import React from 'react';
import { RefreshCw, Trash2, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { PRIMO_DEFAULTS, primoSettings, type PrimoCaseLook, type PrimoReveal, type PrimoSettings, type PrimoSpinDir, type PrimoWmFont } from '../utils/primoStyle';
import { CD_SIZE_MAX, CD_SIZE_MIN } from '../utils/cdLayout';
import { PColor, PSeg, PSlider, PToggle, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Disc picture: id of the first background photo, its thumbnail, upload / remove. */
  photoId?: string;
  thumb?: React.ReactNode;
  photosPreparing?: number;
  onAddPhotos: (files: File[]) => void;
  onRemovePhoto: (id: string) => void;
}

const Row: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="text-[11px] text-[var(--text-muted)] block">{children}</span>;

export const PrimoPanel: React.FC<Props> = ({ style, onUpdateStyle, photoId, thumb, photosPreparing = 0, onAddPhotos, onRemovePhoto }) => {
  const s = primoSettings(style);
  const set = (patch: Partial<PrimoSettings>) => onUpdateStyle({ primo: { ...s, ...patch } });
  const resetGroup = (keys: Array<keyof PrimoSettings>) => {
    const patch: Partial<PrimoSettings> = {};
    for (const k of keys) (patch as Record<string, unknown>)[k] = PRIMO_DEFAULTS[k];
    set(patch);
  };
  const ResetBtn: React.FC<{ keys: Array<keyof PrimoSettings>; label: string }> = ({ keys, label }) => (
    <button type="button" className={panelBtn} onClick={() => resetGroup(keys)} aria-label={`Reset ${label}`}>
      <RefreshCw className="w-3 h-3" /> Reset
    </button>
  );
  const Head: React.FC<{ title: string; keys: Array<keyof PrimoSettings> }> = ({ title, keys }) => (
    <div className="flex items-center justify-between gap-2">
      <h3 className={panelH3}>{title}</h3>
      <ResetBtn keys={keys} label={title} />
    </div>
  );

  return (
    <div data-testid="primo-section">
      {/* ---- Disc picture ---- */}
      <div className={panelBox}>
        <h3 className={panelH3}>CD picture</h3>
        <div className="flex items-center gap-2.5" data-testid="primo-disc-picture">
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
        <Head title="Lyrics" keys={['textColor', 'textSize', 'textWidth', 'weight', 'lineSpacing', 'maxChars', 'maxRows', 'textX', 'textY', 'reveal', 'revealMs', 'recentre', 'vSmear', 'hSmear', 'holdSec']} />
        <p className={panelHint}>Arial Narrow (the free Liberation Sans Narrow on phones without it), white, left aligned, word by word.</p>
        <Row>
          <PColor label="Text colour" value={s.textColor} onChange={(v) => set({ textColor: v })} />
          <PColor label="Background" value={s.bgColor} onChange={(v) => set({ bgColor: v })} />
        </Row>
        <Row>
          <PSlider label="Size" value={s.textSize} min={60} max={260} onChange={(v) => set({ textSize: v })} />
          <PSlider label="Width" value={s.textWidth} min={60} max={140} unit="%" onChange={(v) => set({ textWidth: v })} />
        </Row>
        <PSlider label="Boldness" value={s.weight} min={0} max={8} step={0.5} digits={1} onChange={(v) => set({ weight: v })} />
        <Row>
          <PSlider label="Line spacing" value={s.lineSpacing} min={0.85} max={1.8} step={0.01} digits={2} onChange={(v) => set({ lineSpacing: v })} />
          <PSlider label="Rows at once" value={s.maxRows} min={1} max={6} onChange={(v) => set({ maxRows: v })} />
        </Row>
        <Row>
          <PSlider label="Letters per row" value={s.maxChars} min={0} max={40} onChange={(v) => set({ maxChars: v })} />
          <PSlider label="Hold after line" value={s.holdSec} min={0.2} max={6} step={0.1} digits={1} unit="s" onChange={(v) => set({ holdSec: v })} />
        </Row>
        <Row>
          <PSlider label="Left edge" value={s.textX} min={0} max={900} onChange={(v) => set({ textX: v })} />
          <PSlider label="Up / down" value={s.textY} min={-400} max={400} onChange={(v) => set({ textY: v })} />
        </Row>
        <div className="space-y-1">
          <Label>Word appears</Label>
          <PSeg<PrimoReveal>
            label="Word appears"
            value={s.reveal}
            options={[
              ['smear', 'Smear in'],
              ['fade', 'Fade in'],
              ['type', 'Instant'],
            ]}
            onChange={(v) => set({ reveal: v })}
          />
        </div>
        <Row>
          <PSlider label="Word in time" value={s.revealMs} min={0} max={600} unit="ms" onChange={(v) => set({ revealMs: v })} />
          <PSlider label="Side smear" value={s.hSmear} min={0} max={100} onChange={(v) => set({ hSmear: v })} />
        </Row>
        <PToggle label="Block slides to stay centred on a new row" checked={s.recentre} onChange={(v) => set({ recentre: v })} />
        <PSlider label="Slide motion blur" value={s.vSmear} min={0} max={100} onChange={(v) => set({ vSmear: v })} />
      </div>

      {/* ---- CD + case ---- */}
      <div className={panelBox}>
        <Head title="CD case" keys={['caseLook', 'cdSize', 'caseX', 'caseY', 'caseTone', 'screws', 'spinRpm', 'spinDir', 'sticker', 'stickerTop', 'stickerMid', 'stickerBottom']} />
        <div className="space-y-1">
          <Label>Case</Label>
          <PSeg<PrimoCaseLook>
            label="Case look"
            value={s.caseLook}
            options={[
              ['dark', 'Dark smoke'],
              ['clear', 'Clear'],
            ]}
            onChange={(v) => set({ caseLook: v })}
          />
        </div>
        <Row>
          <PSlider label="CD size" value={s.cdSize} min={CD_SIZE_MIN} max={CD_SIZE_MAX} step={0.5} digits={1} unit="%" onChange={(v) => set({ cdSize: v })} />
          <PSlider label="Case shade" value={s.caseTone} min={30} max={300} unit="%" onChange={(v) => set({ caseTone: v })} />
        </Row>
        <Row>
          <PSlider label="Case left / right" value={s.caseX} min={-600} max={600} onChange={(v) => set({ caseX: v })} />
          <PSlider label="Case up / down" value={s.caseY} min={-400} max={400} onChange={(v) => set({ caseY: v })} />
        </Row>
        <PToggle label="Screws" checked={s.screws} onChange={(v) => set({ screws: v })} />
        <Row>
          <PSlider label="Disc spin" value={s.spinRpm} min={0} max={40} step={0.1} digits={1} unit=" rpm" onChange={(v) => set({ spinRpm: v })} />
          <div className="space-y-1">
            <Label>Direction</Label>
            <PSeg<PrimoSpinDir>
              label="Spin direction"
              value={s.spinDir}
              options={[
                ['cw', 'Clockwise'],
                ['ccw', 'Counter'],
              ]}
              onChange={(v) => set({ spinDir: v })}
            />
          </div>
        </Row>
        <PToggle label="Warning sticker" checked={s.sticker} onChange={(v) => set({ sticker: v })} />
        {s.sticker && (
          <div className="grid grid-cols-1 gap-1.5">
            <input className={panelInput} aria-label="Sticker top line" value={s.stickerTop} maxLength={24} onChange={(e) => set({ stickerTop: e.target.value })} placeholder="Top line" />
            <input className={panelInput} aria-label="Sticker big word" value={s.stickerMid} maxLength={16} onChange={(e) => set({ stickerMid: e.target.value })} placeholder="Big word" />
            <input className={panelInput} aria-label="Sticker bottom line" value={s.stickerBottom} maxLength={28} onChange={(e) => set({ stickerBottom: e.target.value })} placeholder="Bottom line" />
          </div>
        )}
      </div>

      {/* ---- Camera ---- */}
      <div className={panelBox}>
        <Head title="Camera" keys={['camera', 'camAmount', 'camSpeed', 'motionBlur', 'camGlow', 'textGlow']} />
        <PToggle label="Camera movement" checked={s.camera} onChange={(v) => set({ camera: v })} />
        {s.camera && (
          <>
            <p className={panelHint}>The slow zoom, tilt and drift measured from the reference (one loop every 4.6 s). 100 = reference.</p>
            <Row>
              <PSlider label="Amount" value={s.camAmount} min={0} max={300} unit="%" onChange={(v) => set({ camAmount: v })} />
              <PSlider label="Speed" value={s.camSpeed} min={25} max={300} unit="%" onChange={(v) => set({ camSpeed: v })} />
            </Row>
            <PSlider label="Motion blur" value={s.motionBlur} min={0} max={100} onChange={(v) => set({ motionBlur: v })} />
            <Row>
              <PSlider label="Move glow" value={s.camGlow} min={0} max={100} onChange={(v) => set({ camGlow: v })} />
              <PSlider label="Lyric glow" value={s.textGlow} min={0} max={100} onChange={(v) => set({ textGlow: v })} />
            </Row>
            <p className={panelHint}>The CD and the lyrics bloom on every camera move, like riri v1 (50 = its reference strength).</p>
          </>
        )}
      </div>

      {/* ---- Watermark ---- */}
      <div className={panelBox}>
        <Head title="Watermark" keys={['wmFont', 'wmSize', 'wmOpacity', 'wmColor']} />
        <p className={panelHint}>Your handle, handwritten under the CD case. Empty = no watermark.</p>
        <input
          className={panelInput}
          aria-label="primo watermark text"
          value={s.wmText}
          maxLength={40}
          placeholder="@yourname"
          onChange={(e) => set({ wmText: e.target.value })}
        />
        <div className="space-y-1">
          <Label>Lettering</Label>
          <PSeg<PrimoWmFont>
            label="Watermark lettering"
            value={s.wmFont}
            options={[
              ['hand', 'Handwritten'],
              ['narrow', 'Plain'],
            ]}
            onChange={(v) => set({ wmFont: v })}
          />
        </div>
        <Row>
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
          <PSlider label="Opacity" value={s.wmOpacity} min={10} max={100} unit="%" onChange={(v) => set({ wmOpacity: v })} />
        </Row>
        <PColor label="Colour" value={s.wmColor} onChange={(v) => set({ wmColor: v })} />
      </div>

      {/* ---- Intro ---- */}
      <div className={panelBox}>
        <h3 className={panelH3}>Intro and ending</h3>
        <PToggle label="Ring and flash at the start, reversed at the end" checked={s.intro} onChange={(v) => set({ intro: v })} />
        <p className={panelHint}>Shows in the export and while the preview plays from the start.</p>
      </div>
    </div>
  );
};
