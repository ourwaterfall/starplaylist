/**
 * ourplaylist v1 settings (Style tab). Every knob lives in `style.ourplaylist` (one Firestore field);
 * font, case, position and watermark use the shared top-level keys. Laid out for a 360 px phone:
 * two sliders per row at most, no fixed widths.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Film, ImageIcon, Plus, Trash2, Upload } from 'lucide-react';
import type { LyricFontFamily, LyricStyleConfig, TextCaseMode } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { FONT_OPTIONS } from '../data/presets';
import {
  OURPLAYLIST_DEFAULTS,
  OUR_BIG_FONT_REFERENCE,
  OUR_COLOUR_PRESETS,
  OUR_MAX_CLIPS,
  OUR_BLACK_RATE_MAX,
  OUR_BLACK_RATE_MIN,
  addClips,
  moveClip,
  ourplaylistSettings,
  removeClip,
  type OurBlackFlashWhen,
  type OurLineFont,
  type OurClip,
  type OurRevealMode,
  type OurLineLayout,
  type OurSwitchMode,
  type OurplaylistSettings,
} from '../utils/ourplaylistStyle';
import { deleteClipAsset, ingestClipFile, registry } from '../utils/ourplaylistMedia';
import { onMovingBackdropUpdate } from '../utils/movingBackdrop';
import { PAdvanced, ToggleSection, PSection, CensorToggle, StyleFontPicker, PSlider, PToggle, PColor, PSeg, PaletteGrid, panelBtn, panelInput } from './styleControls';
import { BigFontPicker, DecoControls, LineFontPicker } from './ourplaylistControls';
import { TextShadowControls } from './textShadowControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  getCurrentTime: () => number;
  userFonts: UserFont[];
  onUploadFont: (file: File) => void;
}

const box = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
const h3 = 'text-xs font-medium text-[var(--text-secondary)]';
const hint = 'text-xs leading-snug text-[var(--text-muted)]';
const select = panelInput;
const smallBtn = panelBtn;

const Slider = PSlider;

function Toggle(p: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <PToggle {...p} />;
}

const Color = PColor;
const Seg = PSeg;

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
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(src as CanvasImageSource, (96 - w * k) / 2, (54 - h * k) / 2, w * k, h * k);
  });
  const status = registry.status(clip.id);
  return (
    <div className="relative w-16 h-9 shrink-0 rounded overflow-hidden bg-black border border-white/10">
      {src ? <canvas ref={ref} className="w-full h-full block" aria-hidden="true" /> : null}
      {!src && (
        <span className="absolute inset-0 flex items-center justify-center text-[11px] text-white/50">{status === 'missing' ? 'missing' : 'loading…'}</span>
      )}
      <span className="absolute left-0.5 bottom-0.5 text-white/80">{clip.kind === 'video' ? <Film className="w-2.5 h-2.5" /> : <ImageIcon className="w-2.5 h-2.5" />}</span>
    </div>
  );
}

export const OurplaylistPanel: React.FC<Props> = ({ style, onUpdateStyle, getCurrentTime, userFonts, onUploadFont }) => {
  const s = ourplaylistSettings(style);
  const set = (patch: Partial<OurplaylistSettings>) => onUpdateStyle({ ourplaylist: { ...s, ...patch } });
  // uploads finish later: always patch the LATEST clip list
  const latest = useRef(s);
  latest.current = s;
  const styleRef = useRef(style);
  styleRef.current = style;
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    registry.sync(s.clips);
  }, [s.clips]);

  const onFiles = async (files: File[]) => {
    setError('');
    const room = OUR_MAX_CLIPS - latest.current.clips.length;
    const list = files.slice(0, Math.max(0, room));
    if (files.length > list.length) setError(`Up to ${OUR_MAX_CLIPS} backgrounds.`);
    for (let k = 0; k < list.length; k++) {
      const f = list[k];
      setBusy(`Adding ${k + 1}/${list.length}: ${f.name}`);
      try {
        const clip = await ingestClipFile(f, (p) => setBusy(`Shrinking ${f.name} for phones… ${Math.round(p * 100)}%`));
        const cur = latest.current;
        onUpdateStyle({ ourplaylist: { ...ourplaylistSettings(styleRef.current), clips: addClips(cur.clips, [clip]) } });
        latest.current = { ...cur, clips: addClips(cur.clips, [clip]) };
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That file could not be added.');
      }
    }
    setBusy('');
  };

  const fontValue = style.customFontFamily ? `custom:${style.customFontFamily}` : style.fontFamily;
  const now = () => Math.round(getCurrentTime() * 100) / 100;

  return (
    <div data-testid="ourplaylist-section" className="contents">
      {/* Backgrounds */}
      <PSection group="background" title="Background videos & photos" testId="op1-background" action={
          <span className="text-xs text-[var(--text-muted)]">
            {s.clips.length}/{OUR_MAX_CLIPS}
          </span>
        }
      >
        <p className={hint}>
          Add several clips: they cut from one to the next automatically. Stored on this device only; big videos are shrunk to 1280 px so phones play them smoothly.
          {s.clips.length === 0 ? ' Without clips, the imported video is used.' : ''}
        </p>
        <label className={`${smallBtn} w-full h-9 cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
          <Upload className="w-3.5 h-3.5" /> Add videos or photos
          <input
            type="file"
            multiple
            accept="video/*,image/jpeg,image/png,image/webp,image/avif"
            className="sr-only"
            aria-label="Add background videos or photos"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void onFiles(files);
            }}
          />
        </label>
        {busy && <p className="text-xs text-[var(--accent)]">{busy}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
        {s.clips.length > 0 && (
          <ul className="space-y-1.5" aria-label="Background clips in order">
            {s.clips.map((c, idx) => (
              <li key={c.id} className="flex items-center gap-2 min-w-0">
                <span className="w-4 text-[11px] text-[var(--text-muted)] text-right shrink-0">{idx + 1}</span>
                <ClipThumb clip={c} />
                <span className="flex-1 min-w-0 text-[11px] text-[var(--text-secondary)] truncate">
                  {c.name || (c.kind === 'video' ? 'video' : 'photo')}
                  {c.kind === 'video' && c.dur > 0 ? <span className="text-[var(--text-muted)]"> · {c.dur.toFixed(1)}s</span> : null}
                </span>
                <button type="button" className={`${smallBtn} w-8 px-0`} aria-label="Move up" disabled={idx === 0} onClick={() => set({ clips: moveClip(s.clips, c.id, -1) })}>
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button type="button" className={`${smallBtn} w-8 px-0`} aria-label="Move down" disabled={idx === s.clips.length - 1} onClick={() => set({ clips: moveClip(s.clips, c.id, 1) })}>
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  className={`${smallBtn} w-8 px-0 hover:text-red-400`}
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

        <div className="space-y-1.5">
          <span className="text-[11px] text-[var(--text-muted)] block">Switch background</span>
          <select className={select} value={s.switchMode} onChange={(e) => set({ switchMode: e.target.value as OurSwitchMode })} aria-label="When the background switches">
            <option value="line">Every line (reference)</option>
            <option value="lines">Every N lines</option>
            <option value="interval">Every N seconds</option>
            <option value="beat">On the beat</option>
            <option value="manual">Manual cut points</option>
          </select>
          {s.switchMode === 'lines' && <Slider label="Lines per clip" value={s.switchEvery} min={1} max={8} onChange={(v) => set({ switchEvery: v })} />}
          {s.switchMode === 'interval' && <Slider label="Seconds per clip" value={s.switchInterval} min={0.25} max={10} step={0.25} digits={2} unit="s" onChange={(v) => set({ switchInterval: v })} />}
          {s.switchMode === 'beat' && (
            <div className="grid grid-cols-2 gap-2.5">
              <Slider label={s.switchBpm > 0 ? 'BPM' : 'BPM (song)'} value={s.switchBpm} min={0} max={200} onChange={(v) => set({ switchBpm: v })} />
              <Slider label="Beats per clip" value={s.switchBeats} min={1} max={16} onChange={(v) => set({ switchBeats: v })} />
            </div>
          )}
          {s.switchMode === 'manual' && (
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <button type="button" className={`${smallBtn} flex-1`} onClick={() => set({ cutPoints: [...s.cutPoints, now()] })}>
                  <Plus className="w-3 h-3" /> Cut at playhead
                </button>
                <button type="button" className={smallBtn} onClick={() => set({ cutPoints: [] })} disabled={!s.cutPoints.length}>
                  Clear
                </button>
              </div>
              {s.cutPoints.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {s.cutPoints.map((c) => (
                    <button key={c} type="button" className="h-6 px-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] font-mono-time text-[var(--text-secondary)]" onClick={() => set({ cutPoints: s.cutPoints.filter((x) => x !== c) })} aria-label={`Remove cut at ${c} seconds`}>
                      {c.toFixed(2)}s ×
                    </button>
                  ))}
                </div>
              ) : (
                <p className={hint}>Play or scrub to a moment and tap “Cut at playhead”.</p>
              )}
            </div>
          )}
          <Seg label="Clip order" value={s.clipOrder} options={[['order', 'In order'], ['shuffle', 'Shuffle']]} onChange={(v) => set({ clipOrder: v })} />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Saturation" value={s.saturation} min={0} max={100} unit="%" onChange={(v) => set({ saturation: v })} />
          <Slider label="Contrast" value={s.contrast} min={50} max={160} unit="%" onChange={(v) => set({ contrast: v })} />
          <Slider label="Brightness" value={s.brightness} min={30} max={150} unit="%" onChange={(v) => set({ brightness: v })} />
          <Slider label="Blur" value={s.bgBlur} min={0} max={10} step={0.5} digits={1} onChange={(v) => set({ bgBlur: v })} />
          <Slider label="Vignette" value={s.vignette} min={0} max={100} onChange={(v) => set({ vignette: v })} />
        </div>
        <p className={hint}>Saturation 0 = black & white (the reference look).</p>
      </PSection>

      {/* Text */}
      <PSection group="text" testId="op1-text">
        <LineFontPicker<OurLineFont> value={s.lineFont} coolvetica="coolvetica" other="style" otherLabel="Font below" onChange={(v) => set({ lineFont: v })} onUploadFont={onUploadFont} />
        <span className="text-[11px] text-[var(--text-muted)]">{s.lineFont === 'coolvetica' ? 'Font (the reference huge first word; an uploaded font also sets the lines)' : 'Font'}</span>
        <div className="flex gap-1.5 min-w-0">
          <select
            aria-label="Font"
            value={fontValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('custom:')) onUpdateStyle({ customFontFamily: v.slice(7) });
              else onUpdateStyle({ fontFamily: v as LyricFontFamily, customFontFamily: '' });
            }}
            className={`${select} flex-1`}
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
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
          </select>
          <label className={`${smallBtn} h-9 shrink-0 cursor-pointer`}>
            <Upload className="w-3 h-3" /> Font
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              aria-label="Upload a font file"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onUploadFont(f);
              }}
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] text-[var(--text-muted)] block">Weight</span>
            <select className={select} aria-label="Font weight" value={style.fontWeight} onChange={(e) => onUpdateStyle({ fontWeight: Number(e.target.value) as LyricStyleConfig['fontWeight'] })}>
              <option value={400}>Regular</option>
              <option value={500}>Medium</option>
              <option value={600}>Semibold</option>
              <option value={700}>Bold</option>
              <option value={800}>Extra bold</option>
            </select>
          </div>
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] text-[var(--text-muted)] block">Case</span>
            <select className={select} aria-label="Text case" data-testid="op1-case" value={s.textCase} onChange={(e) => set({ textCase: e.target.value as TextCaseMode, flashFollowsCase: true })}>
              <option value="none">As written</option>
              <option value="lower">lower case</option>
              <option value="upper">UPPER CASE</option>
              <option value="title">Title Case</option>
            </select>
          </div>
          <Slider label="Size" value={s.textSize} min={30} max={250} unit="%" onChange={(v) => set({ textSize: v })} />
          <Slider label="Letter width" value={s.letterWidth} min={35} max={120} unit="%" onChange={(v) => set({ letterWidth: v })} />
          <Slider label="Position" value={style.verticalPosition ?? 50} min={15} max={88} unit="%" onChange={(v) => onUpdateStyle({ verticalPosition: v })} />
          <Slider label="Last-word grow" value={s.lastWordGrow} min={0} max={100} unit="%" onChange={(v) => set({ lastWordGrow: v })} />
        </div>
        {s.flashOn && (
          <Toggle label="Flash word follows case" checked={s.flashFollowsCase} onChange={(v) => set({ flashFollowsCase: v })} />
        )}
        <PAdvanced>
          <div className="grid grid-cols-2 gap-2.5">
            <Slider label="Words per line" value={s.maxWords} min={2} max={12} onChange={(v) => set({ maxWords: v })} />
            <Slider label="Max line width" value={s.maxLineWidth} min={40} max={98} unit="%" onChange={(v) => set({ maxLineWidth: v })} />
            <Slider label="Brightness" value={s.restOpacity} min={40} max={100} unit="%" onChange={(v) => set({ restOpacity: v })} />
            <Slider label="Invert vs background" value={s.invert} min={0} max={100} unit="%" onChange={(v) => set({ invert: v })} />
          </div>
        </PAdvanced>
        <p className={hint}>Lyrics use the same font as the watermark. Letter width 100 % = the font as it is; Invert 0 = fully white text (raise it to flip the picture behind the letters). Last-word grow is an instant switch; 0 = every word stays the same size. Case sets every lyric word: the lines, the last-word grow and the huge flash word (switch Flash word follows case off to keep only the flash word in CAPITALS, the reference).</p>
        <PaletteGrid
          label="ourplaylist v1 colours"
          items={OUR_COLOUR_PRESETS.map((c) => ({ id: c.id, label: c.label, a: '#111111', b: c.textColor }))}
          value={OUR_COLOUR_PRESETS.find((c) => c.textColor === s.textColor && c.decoColor === s.decoColor)?.id ?? ''}
          onPick={(id) => {
            const c = OUR_COLOUR_PRESETS.find((x) => x.id === id);
            if (c) set({ textColor: c.textColor, flashColor: c.flashColor, flashWordColor: c.flashWordColor, decoColor: c.decoColor, glowColor: c.glowColor });
          }}
        />
        <Color label="Text colour" value={s.textColor} onChange={(v) => set({ textColor: v })} />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* Reveal */}
      <PSection group="motion" title="Word reveal" testId="op1-reveal">
        <Seg<OurRevealMode> label="Reveal type" value={s.reveal} options={[['type', 'Word type'], ['fade', 'Fade in']]} onChange={(v) => set({ reveal: v })} />
        <Seg<OurLineLayout> label="Line layout" value={s.lineLayout} options={[['recentre', 'Centre each word'], ['fixed', 'Words stay put']]} onChange={(v) => set({ lineLayout: v })} />
        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Pop size" value={s.popAmount} min={0} max={40} unit="%" onChange={(v) => set({ popAmount: v })} />
          {s.popAmount > 0 && <Slider label="Pop settle" value={s.popMs} min={30} max={600} step={10} unit="ms" onChange={(v) => set({ popMs: v })} />}
          {s.reveal === 'type' && <Slider label="Overlap frame" value={s.ghostMs} min={0} max={150} unit="ms" onChange={(v) => set({ ghostMs: v })} />}
        </div>
        <p className={hint}>Pop 0 = no bounce: each word appears instantly at its final size. Centre each word = the line re-centres as words come in (reference); Words stay put = every word lands where the full line puts it, nothing slides.</p>
      </PSection>

      <PSection group="effects" testId="op1-effects">
      {/* First-word overlay */}
      <div className="space-y-3">
        <ToggleSection label="White flash on the first word" checked={s.flashOn} onChange={(v) => set({ flashOn: v })}>
          <>
            <PAdvanced label="Flash fine-tuning">
            <div className="grid grid-cols-2 gap-2.5">
              <Slider label="Flash opacity" value={s.flashOpacity} min={0} max={100} unit="%" onChange={(v) => set({ flashOpacity: v })} />
              <Slider label="Word opacity" value={s.flashWordOpacity} min={0} max={100} unit="%" onChange={(v) => set({ flashWordOpacity: v })} />
              <Slider label="Length" value={s.flashMs} min={17} max={600} step={0.1} digits={1} unit="ms" onChange={(v) => set({ flashMs: v })} />
              <Slider label="Big word after" value={s.flashTailMs} min={0} max={300} step={0.1} digits={1} unit="ms" onChange={(v) => set({ flashTailMs: v })} />
              <Slider label="Big word size" value={s.flashWordSize} min={30} max={150} unit="%" onChange={(v) => set({ flashWordSize: v })} />
              <Slider label="Big letter spacing" value={s.flashTracking} min={0} max={60} unit="%" onChange={(v) => set({ flashTracking: v })} />
            </div>
            </PAdvanced>
            <BigFontPicker
              id="op1-big-font"
              label="Big first word font"
              value={s.bigFont}
              onChange={(v) => set({ bigFont: v })}
              userFonts={userFonts}
              onUploadFont={onUploadFont}
              extra={[[OUR_BIG_FONT_REFERENCE, 'Reference (Font above, stretched)']]}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <Color label="Flash colour" value={s.flashColor} onChange={(v) => set({ flashColor: v })} />
              <Color label="Word colour" value={s.flashWordColor} onChange={(v) => set({ flashWordColor: v })} />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={s.firstLinePlain} onChange={(e) => set({ firstLinePlain: e.target.checked })} />
              First line: plain white big word (no flash)
            </label>
            <p className={hint}>Reference: 66 ms (2 frames) near-white wash at 63 % with the big spaced-out word inverted (dark grey); the big word stays 17 ms longer, so at 30 fps it shows a third frame over the new clip only when the word starts in the first half of a frame (about half the lines, as the reference).</p>
          </>
        </ToggleSection>
      </div>

      {/* Corner decorations */}
      <div className={box}>
        <DecoControls s={s} set={set} inkLabel="Text colour" />
        {s.decoOn && (
          <PToggle
            label="Mirror symbols on each step"
            checked={s.mirrorOnSteps}
            onChange={(v) => set({ mirrorOnSteps: v })}
            hint="The corner symbols flip on every word and every word-finisher step (per- → perfect~ → perfection); symmetric stars jump half a point so the flip always shows."
          />
        )}
      </div>

      {/* Black flash */}
      <div className={box}>
        <ToggleSection label="Black flash" checked={s.blackOn} onChange={(v) => set({ blackOn: v })}>
          <>
            <Seg<OurBlackFlashWhen>
              label="When"
              cols={3}
              value={s.blackWhen}
              options={[
                ['continuous', 'Continuous'],
                ['lines', 'Between lines'],
                ['words', 'Each word'],
                ['white', 'On white flash'],
                ['beat', 'On beat'],
              ]}
              onChange={(v) => set({ blackWhen: v })}
            />
            {s.blackWhen === 'continuous' && (
              <>
                <Slider label="Speed" value={s.blackRate} min={OUR_BLACK_RATE_MIN} max={OUR_BLACK_RATE_MAX} step={0.5} digits={1} unit="/s" onChange={(v) => set({ blackRate: v })} />
                <Toggle label="Sync to beat" checked={s.blackSync} onChange={(v) => set({ blackSync: v })} />
              </>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <Slider label="Flash length" value={s.blackFrames} min={1} max={6} step={1} unit={s.blackFrames === 1 ? ' frame' : ' frames'} onChange={(v) => set({ blackFrames: v })} />
              <Slider label="Intensity" value={s.blackIntensity} min={0} max={100} unit="%" onChange={(v) => set({ blackIntensity: v })} />
            </div>
            <Toggle label="Keep lyrics visible over flash" checked={s.blackKeepText} onChange={(v) => set({ blackKeepText: v })} />
            <p className={hint}>
              {s.blackWhen === 'continuous'
                ? s.blackSync
                  ? `Hard black strobe locked to the beat, about ${s.blackRate} per second (each beat split evenly).`
                  : `Hard black strobe the whole time: a flash every ${(1 / s.blackRate).toFixed(2)} s.`
                : s.blackWhen === 'beat'
                  ? 'A hard black flash on every beat of the song.'
                  : s.blackWhen === 'white'
                    ? 'A hard black flash straight after each white flash (a white-black strobe).'
                    : `A hard black flash right before each ${s.blackWhen === 'lines' ? 'line' : 'word'} lands.`}{' '}
              Each flash is a cut to black for {s.blackFrames} {s.blackFrames === 1 ? 'frame' : 'frames'} (no fade). Keep lyrics visible: the words stay white on the black.
            </p>
          </>
        </ToggleSection>
        <Slider label="End fade to black" value={s.endFadeSec} min={0} max={3} step={0.05} digits={2} unit="s" onChange={(v) => set({ endFadeSec: v })} />
        <p className={hint}>End fade is separate from the black flash. Reference: no black between lines, only the end fade (0.52 s). 0 = off.</p>
      </div>

      {/* Glow */}
      <div className={box}>
        <ToggleSection label="Text glow" checked={s.glowOn} onChange={(v) => set({ glowOn: v })}>
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <Slider label="Radius" value={s.glowRadius} min={0} max={80} onChange={(v) => set({ glowRadius: v })} />
              <Slider label="Intensity" value={s.glowIntensity} min={0} max={100} unit="%" onChange={(v) => set({ glowIntensity: v })} />
            </div>
            <Color label="Glow colour" value={s.glowColor} onChange={(v) => set({ glowColor: v })} />
          </>
        </ToggleSection>
        <button
          type="button"
          className={`${smallBtn} w-full`}
          onClick={() => onUpdateStyle({ ourplaylist: { ...OURPLAYLIST_DEFAULTS, clips: s.clips, cutPoints: s.cutPoints } })}
        >
          Reset effects (keeps your clips)
        </button>
      </div>
      </PSection>

      <PSection group="effects" title="Text shadow" order={60} testId="op1-shadow-section" keywords="drop shadow glow long shadow watermark">
        <TextShadowControls value={s.textShadow} onChange={(v) => set({ textShadow: v })} testId="op1-shadow" />
      </PSection>
    </div>
  );
};
