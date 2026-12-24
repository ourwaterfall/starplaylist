/**
 * thunderclouds v2 settings (Style tab). Every knob lives in `style.thunder2` (one Firestore field);
 * text case uses the shared top-level key. Laid out for a 360 px phone: two sliders per row at most.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Dices, Film, ImageIcon, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { addClips, moveClip, removeClip, type OurClip } from '../utils/ourplaylistStyle';
import { deleteClipAsset, ingestClipFile, registry } from '../utils/ourplaylistMedia';
import { onMovingBackdropUpdate } from '../utils/movingBackdrop';
import {
  THUNDER2_DEFAULTS,
  thunder2Settings,
  type T2ColorMode,
  type T2Font,
  type T2Reveal,
  type T2Sections,
  type T2WmSpot,
  type T2WmWhen,
  type Thunder2Settings,
} from '../utils/thunder2Style';
import { PSeg, PSlider, PToggle, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField, PAdvanced, PSection, CensorToggle } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts: UserFont[];
  onUploadFont: (file: File) => void;
}

const T2_MAX_CLIPS = 12;
const select = 'w-full min-w-0 h-9 px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]';

function ClipThumb({ clip }: { clip: OurClip }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [, bump] = useState(0);
  useEffect(() => onMovingBackdropUpdate(() => bump((x) => x + 1)), []);
  const src = clip.kind === 'photo' ? (registry.photo(clip.id)?.sharp ?? null) : registry.poster(clip.id);
  useEffect(() => {
    const c = ref.current;
    if (!c || !src) return;
    const w = (src as { width: number }).width;
    const h = (src as { height: number }).height;
    c.width = 96;
    c.height = 54;
    const ctx = c.getContext('2d');
    if (!ctx || !w || !h) return;
    const k = Math.max(96 / w, 54 / h);
    ctx.filter = 'grayscale(1) brightness(0.7)';
    ctx.drawImage(src as CanvasImageSource, (96 - w * k) / 2, (54 - h * k) / 2, w * k, h * k);
  });
  const status = registry.status(clip.id);
  return (
    <div className="relative w-16 h-9 shrink-0 rounded overflow-hidden bg-black border border-white/10">
      {src ? <canvas ref={ref} className="w-full h-full block" aria-hidden="true" /> : null}
      {!src && <span className="absolute inset-0 flex items-center justify-center text-[9px] text-white/50">{status === 'missing' ? 'missing' : 'loading…'}</span>}
      <span className="absolute left-0.5 bottom-0.5 text-white/80">{clip.kind === 'video' ? <Film className="w-2.5 h-2.5" /> : <ImageIcon className="w-2.5 h-2.5" />}</span>
    </div>
  );
}

export const Thunder2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = thunder2Settings(style);
  const set = (patch: Partial<Thunder2Settings>) => onUpdateStyle({ thunder2: { ...s, ...patch } });
  // uploads finish later: always patch the LATEST settings
  const styleRef = useRef(style);
  styleRef.current = style;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    registry.sync(s.clips);
  }, [s.clips]);

  const onFiles = async (files: File[]) => {
    setError('');
    const room = T2_MAX_CLIPS - thunder2Settings(styleRef.current).clips.length;
    const list = files.slice(0, Math.max(0, room));
    if (files.length > list.length) setError(`Up to ${T2_MAX_CLIPS} backgrounds.`);
    for (let k = 0; k < list.length; k++) {
      const f = list[k];
      setBusy(`Adding ${k + 1}/${list.length}: ${f.name}`);
      try {
        const clip = await ingestClipFile(f, (p) => setBusy(`Shrinking ${f.name} for phones… ${Math.round(p * 100)}%`));
        const cur = thunder2Settings(styleRef.current);
        const next = { ...cur, clips: addClips(cur.clips, [clip]).slice(0, T2_MAX_CLIPS) };
        styleRef.current = { ...styleRef.current, thunder2: next };
        onUpdateStyle({ thunder2: next });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That file could not be added.');
      }
    }
    setBusy('');
  };

  const fontValue = s.font === 'custom' ? `custom:${s.customFont}` : s.font;

  return (
    <div data-testid="thunder2-section" className="contents">
      <PSection group="background" title="Night video" testId="t2-video" action={
          <span className="text-[10.5px] text-[var(--text-muted)]">
            {s.clips.length}/{T2_MAX_CLIPS}
          </span>
        }
      >
        <p className={panelHint}>
          Shown dark and black & white in the video parts (one clip per part, in order). Stored on this device only; big videos are shrunk to 1280 px so phones play them smoothly.
          
        </p>
        {s.clips.length === 0 && (
          <p className="text-[11.5px] font-medium text-[var(--text-primary)]" role="note" data-testid="thunder2-bg-prompt">
            Upload your background: night videos or photos. There is no built-in one: until you add one, the video parts stay black (a video imported with the song, or your photos, are used if you have them).
          </p>
        )}
        <label className={`${panelBtn} w-full h-9 cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
          <Upload className="w-3.5 h-3.5" /> {s.clips.length === 0 ? 'Upload your background' : 'Add videos or photos'}
          <input
            type="file"
            multiple
            accept="video/*,image/jpeg,image/png,image/webp,image/avif"
            className="sr-only"
            aria-label="Add night videos or photos"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void onFiles(files);
            }}
          />
        </label>
        {busy && <p className="text-[10.5px] text-[var(--accent)]">{busy}</p>}
        {error && <p className="text-[10.5px] text-red-400">{error}</p>}
        {s.clips.length > 0 && (
          <ul className="space-y-1.5" aria-label="Night clips in order">
            {s.clips.map((c, idx) => (
              <li key={c.id} className="flex items-center gap-2 min-w-0">
                <span className="w-4 text-[10px] text-[var(--text-muted)] text-right shrink-0">{idx + 1}</span>
                <ClipThumb clip={c} />
                <span className="flex-1 min-w-0 text-[11px] text-[var(--text-secondary)] truncate">
                  {c.name || (c.kind === 'video' ? 'video' : 'photo')}
                  {c.kind === 'video' && c.dur > 0 ? <span className="text-[var(--text-muted)]"> · {c.dur.toFixed(1)}s</span> : null}
                </span>
                <button type="button" className={`${panelBtn} w-8 px-0`} aria-label="Move up" disabled={idx === 0} onClick={() => set({ clips: moveClip(s.clips, c.id, -1) })}>
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button type="button" className={`${panelBtn} w-8 px-0`} aria-label="Move down" disabled={idx === s.clips.length - 1} onClick={() => set({ clips: moveClip(s.clips, c.id, 1) })}>
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  className={`${panelBtn} w-8 px-0 hover:text-red-400`}
                  aria-label="Remove"
                  onClick={() => {
                    set({ clips: removeClip(s.clips, c.id) });
                    void deleteClipAsset(c.id);
                  }}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Black point" value={s.videoCrush} min={0} max={70} unit="%" onChange={(v) => set({ videoCrush: v })} />
          <PSlider label="Brightness" value={s.videoBright} min={20} max={200} unit="%" onChange={(v) => set({ videoBright: v })} />
          <PSlider label="Fade in" value={s.videoFadeSec} min={0} max={3} step={0.05} digits={2} unit=" s" onChange={(v) => set({ videoFadeSec: v })} />
        </div>
        <PToggle label="Black & white video" checked={s.videoMono} onChange={(v) => set({ videoMono: v })} />
      </PSection>

      <PSection group="colours" title="White / black flips" testId="t2-flips">
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">Which lines flip, which show the video</span>
          <select className={select} value={s.sections} onChange={(e) => set({ sections: e.target.value as T2Sections })} aria-label="Flip and video parts">
            <option value="alternate">Take turns (reference)</option>
            <option value="random">Random per line</option>
            <option value="flip">Always flip</option>
            <option value="video">Always video</option>
          </select>
        </div>
        {s.sections === 'alternate' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Flip lines" value={s.flipLines} min={1} max={16} onChange={(v) => set({ flipLines: v })} />
              <PSlider label="Video lines" value={s.videoLines} min={1} max={16} onChange={(v) => set({ videoLines: v })} />
            </div>
            <PToggle label="Open with the flips" checked={s.startWithFlip} onChange={(v) => set({ startWithFlip: v })} />
          </>
        )}
        {s.sections === 'random' && <PSlider label="Chance a line flips" value={s.flipChance} min={0} max={100} unit="%" onChange={(v) => set({ flipChance: v })} />}
        <PToggle label="Flip on every new syllable / word" checked={s.flipOnText} onChange={(v) => set({ flipOnText: v })} />
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Flip again after" value={s.holdFlipSec} min={0} max={3} step={0.05} digits={2} unit=" s" onChange={(v) => set({ holdFlipSec: v })} />
            <PSlider label="Fastest flip" value={s.minFlipSec} min={0.03} max={1} step={0.01} digits={2} unit=" s" onChange={(v) => set({ minFlipSec: v })} />
            <PSlider label="White level" value={s.lightLevel} min={120} max={255} onChange={(v) => set({ lightLevel: v })} />
            <PSlider label="Shimmer" value={s.shimmer} min={0} max={200} unit="%" onChange={(v) => set({ shimmer: v })} />
            <PSlider label="Black level" value={s.darkLevel} min={0} max={120} onChange={(v) => set({ darkLevel: v })} />
          </div>
        </PAdvanced>
        <p className={panelHint}>"Flip again after" cuts a held word into more flips (0 = never). The text always takes the opposite colour.</p>
      </PSection>

      <PSection group="text" testId="t2-text">
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">Font</span>
          <select
            className={select}
            aria-label="thunderclouds v2 font"
            value={fontValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('custom:')) set({ font: 'custom' as T2Font, customFont: v.slice(7) });
              else set({ font: v as T2Font });
            }}
          >
            <option value="script">Italianno script (reference)</option>
            <option value="serif-italic">Instrument Serif italic</option>
            <option value="signature">Allison signature</option>
            {userFonts.map((f) => (
              <option key={f.id} value={`custom:${f.family}`}>
                {f.label} (uploaded)
              </option>
            ))}
          </select>
          <label className={`${panelBtn} cursor-pointer`}>
            <Upload className="w-3 h-3" /> Upload a font
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              className="sr-only"
              aria-label="Upload a font file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onUploadFont(f);
              }}
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.textSize} min={40} max={220} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Letter width" value={s.widthPct} min={70} max={130} unit="%" onChange={(v) => set({ widthPct: v })} />
          <PSlider label="Max width" value={s.maxWidth} min={50} max={100} unit="%" onChange={(v) => set({ maxWidth: v })} />
          <PSlider label="Height" value={s.posY} min={15} max={85} unit="%" onChange={(v) => set({ posY: v })} />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">Words come in</span>
          <PSeg<T2Reveal>
            label="How the line builds"
            value={s.reveal}
            options={[
              ['syllable', 'By syllable'],
              ['word', 'By word'],
              ['line', 'Whole line'],
            ]}
            onChange={(v) => set({ reveal: v })}
          />
        </div>
        <PToggle label="First word slams in big" checked={s.slam} onChange={(v) => set({ slam: v })}>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Slam size" value={s.slamScale} min={100} max={500} unit="%" onChange={(v) => set({ slamScale: v })} />
            <PSlider label="Slam time" value={s.slamMs} min={0} max={800} step={5} unit=" ms" onChange={(v) => set({ slamMs: v })} />
          </div>
        </PToggle>
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">Text colour</span>
          <PSeg<T2ColorMode>
            label="Text colour"
            value={s.colorMode}
            options={[
              ['auto', 'Auto invert'],
              ['difference', 'Per pixel'],
              ['white', 'White'],
              ['black', 'Black'],
            ]}
            onChange={(v) => set({ colorMode: v })}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="t2-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select id="t2-case" value={style.textCase ?? 'none'} onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })} className={select}>
            <option value="none">As written</option>
            <option value="lower">lower case</option>
            <option value="upper">UPPER CASE</option>
            <option value="title">Title Case</option>
          </select>
        </div>
      </PSection>

      <PSection group="motion" testId="t2-motion">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Sway" value={s.sway} min={0} max={300} unit="%" onChange={(v) => set({ sway: v })} />
          <PSlider label="Depth zoom" value={s.swayZoom} min={0} max={300} unit="%" onChange={(v) => set({ swayZoom: v })} />
          <PSlider label="Word drift" value={s.drift} min={0} max={300} unit="%" onChange={(v) => set({ drift: v })} />
        </div>
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="One loop" value={s.swayPeriod} min={0.4} max={6} step={0.01} digits={2} unit=" s" onChange={(v) => set({ swayPeriod: v })} />
            <PSlider label="Sway start offset" value={Math.max(-3, Math.min(3, s.swayPhase))} min={-3} max={3} step={0.01} digits={2} unit=" s" onChange={(v) => set({ swayPhase: v })} />
          </div>
        </PAdvanced>
        <p className={panelHint}>The line drifts right-and-down, then left-and-up, growing a little as it passes the middle (measured: 1.53 s a loop). Word drift: a held line also floats slowly sideways and in.</p>
      </PSection>

      <PSection group="watermark" testId="t2-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="thunderclouds v2 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">Where by the words</span>
          <PSeg<T2WmSpot>
            label="Watermark side"
            value={s.wmSpot}
            options={[
              ['both', 'Random side'],
              ['right', 'Under the end'],
              ['left', 'Under the start'],
            ]}
            onChange={(v) => set({ wmSpot: v })}
          />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)] block">When</span>
          <PSeg<T2WmWhen>
            label="When the watermark shows"
            value={s.wmWhen}
            options={[
              ['complete', 'Once the line is sung'],
              ['line', 'Whole line'],
            ]}
            onChange={(v) => set({ wmWhen: v })}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.wmSize} min={40} max={300} unit="%" onChange={(v) => set({ wmSize: v })} />
          <PSlider label="On the background" value={s.wmBgChance} min={0} max={100} unit="%" onChange={(v) => set({ wmBgChance: v })} />
        </div>
        <PToggle label="Also on the black flips" checked={s.wmOnDark} onChange={(v) => set({ wmOnDark: v })} />
        <p className={panelHint}>A random side (or a random spot on the background) for each line; it moves with the words and takes their colour.</p>
        </PToggle>
      </PSection>

      <PSection group="advanced" title="Random choices" testId="t2-random" action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Dices className="w-3 h-3" /> Re-roll
          </button>
        }
      >
        <p className={panelHint}>Watermark spots, random flip lines and the white shimmer are random but fixed: the preview and the export match. Re-roll for new ones.</p>
        <button type="button" className={`${panelBtn} w-full`} onClick={() => onUpdateStyle({ thunder2: { ...THUNDER2_DEFAULTS, clips: s.clips, wmText: s.wmText } })}>
          <RefreshCw className="w-3 h-3" /> Reset thunderclouds v2 settings (keeps clips + handle)
        </button>
      </PSection>
    </div>
  );
};
