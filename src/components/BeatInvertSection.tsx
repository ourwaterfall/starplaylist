/**
 * "Instrumental beat invert" (Style tab > Effects, every style that has an auto invert): in the
 * instrumental gaps (no lyric on screen) the colours flip on the song's beats and a centred symbol
 * (music notes ♪♪♪, three dots ... or one of 18) enters with the picked animation. Saved in ONE
 * nested field, `style.beatInvert` (src/utils/beatInvert.ts).
 */
import React, { useEffect, useRef } from 'react';
import type { LyricStyleConfig } from '../types/studio';
import {
  BEAT_INVERT_DEFAULTS,
  BEAT_INVERT_MAX_GAP,
  BEAT_INVERT_MIN_GAP,
  BEAT_INVERT_VERSION,
  INSTR_ANIMS,
  INSTR_BEATS_EVERY,
  INSTR_SYMBOLS,
  beatInvertSettings,
  drawInstrSymbol,
  instrEntrance,
  styleHasBeatInvert,
  type BeatInvertSettings,
  type InstrAnim,
} from '../utils/beatInvert';
import { PSection, PSeg, PSlider, PToggle, ToggleSection, panelBtn, panelHint } from './styleControls';

/** A small live preview of one symbol, drawn with the same vector paths as the frame. */
function SymbolThumb(p: { symbol: string; color: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const w = 44;
    const h = 44;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawInstrSymbol(ctx, p.symbol, w / 2, h / 2, p.size ?? 30, p.color, { alpha: 1, scale: 1, dx: 0, dy: 0, rot: 0, flipX: 1, reveal: 1 });
  }, [p.symbol, p.color, p.size]);
  return <canvas ref={ref} style={{ width: 44, height: 44 }} aria-hidden="true" />;
}

export function BeatInvertSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const { style } = p;
  if (!styleHasBeatInvert(style)) return null;
  const b = beatInvertSettings(style);
  const set = <K extends keyof BeatInvertSettings>(key: K, value: BeatInvertSettings[K]) => p.onUpdateStyle({ beatInvert: { ...b, [key]: value } });
  const ink = style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F8DB9B';
  const bg = style.solidColor && style.solidColor.startsWith('#') ? style.solidColor : '#330704';
  const everyOpts = INSTR_BEATS_EVERY.map((n) => [String(n), n === 1 ? 'Every beat' : `Every ${n} beats`] as [string, string]);
  return (
    <PSection group="effects" title="Instrumental beat invert" order={92} testId="beat-invert-section" keywords="instrumental beat invert smart ai music notes dots symbol gap pause intro outro animation fade type size pulse every beat offset">
      <ToggleSection
        label="Instrumental beat invert"
        hint="When no lyric is on screen (intro, breaks, outro) the colours flip on the song's beat and a symbol shows."
        ariaLabel="Enable instrumental beat invert"
        checked={b.enabled}
        onChange={(on) => set('enabled', on)}
        testId="beat-invert-toggle"
      >
        <div className="space-y-3">
          <PToggle label="Show the symbol in the gaps" checked={b.symOn} onChange={(on) => set('symOn', on)} />
          {b.symOn && (
            <>
              <span className="block text-[11px] text-[var(--text-muted)]">Symbol (18)</span>
              <div className="grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="Gap symbol" data-testid="beat-invert-symbols">
                {INSTR_SYMBOLS.map((s) => {
                  const on = b.symbol === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={s.label}
                      title={s.label}
                      data-symbol={s.id}
                      onClick={() => set('symbol', s.id)}
                      className={`flex items-center justify-center rounded-md border aspect-square ${on ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]' : 'border-[var(--border-subtle)]'}`}
                      style={{ background: bg }}
                    >
                      <SymbolThumb symbol={s.id} color={ink} />
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <PSlider label="Symbol size" value={b.size} min={30} max={300} step={5} unit=" %" onChange={(v) => set('size', v)} />
                <PSlider label="Beat pulse" value={b.pulse} min={0} max={100} step={5} unit=" %" onChange={(v) => set('pulse', v)} />
              </div>
              <PSeg<string>
                label="Entrance animation"
                value={b.anim}
                options={INSTR_ANIMS.map(([id, label]) => [id as string, label] as [string, string])}
                onChange={(v) => set('anim', v as InstrAnim)}
              />
              {b.anim !== 'none' && (
                <PSlider label="Animation time" value={b.animSec} min={0.05} max={2} step={0.05} digits={2} unit=" s" onChange={(v) => set('animSec', v)} />
              )}
              <p className={panelHint}>
                Beat-driven animations (Pop, Bounce, Flip in, Zoom in, Blink) play again on every beat; Fade in, Word type and Slide up enter once when the gap starts (Word type spells the symbol glyph by glyph).
              </p>
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1 min-w-0">
              <span className="block text-[11px] text-[var(--text-muted)]">Flip on</span>
              <PSeg<string> label="Flip on" value={String(b.every)} options={everyOpts} onChange={(v) => set('every', Number(v))} />
            </div>
            <PSlider label="Beat offset" value={b.offsetMs} min={-100} max={100} step={5} unit=" ms" onChange={(v) => set('offsetMs', v)} />
            <PSlider label="Shortest gap" value={b.minGap} min={BEAT_INVERT_MIN_GAP} max={BEAT_INVERT_MAX_GAP} step={0.1} digits={1} unit=" s" onChange={(v) => set('minGap', v)} />
          </div>
          <p className={panelHint}>
            Smart beats: the beats are marked from the song's audio for the instrumental parts and the colours flip on them (never at random). Beat offset nudges every flip earlier or later if the beat feels a little off; shortest gap sets how long a pause must be to count as instrumental.
          </p>
          <button
            type="button"
            className={panelBtn}
            data-testid="beat-invert-reset"
            onClick={() => p.onUpdateStyle({ beatInvert: { ...BEAT_INVERT_DEFAULTS, enabled: b.enabled, v: BEAT_INVERT_VERSION } })}
          >
            Reset instrumental beat invert
          </button>
        </div>
      </ToggleSection>
    </PSection>
  );
}

export default BeatInvertSection;
