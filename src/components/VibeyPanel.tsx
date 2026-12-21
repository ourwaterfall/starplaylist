/**
 * vibey lyrics v1 settings (Style tab). Every knob lives in `style.vibey` (one Firestore field); the
 * Fractal Warp itself is the app's shared section below this panel (vibey only picks what it warps).
 */
import React from 'react';
import { RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  VIBEY_DEFAULTS,
  VIBEY_FONTS,
  VIBEY_PALETTES,
  vibeyColors,
  vibeySettings,
  type VibeyEase,
  type VibeyFont,
  type VibeySettings,
} from '../utils/vibeyStyle';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  onUploadFont?: (file: File) => void;
}

const EASE_OPTIONS: Array<[VibeyEase, string]> = [
  ['smooth', 'Smooth (in-out)'],
  ['expo', 'Expo out (silky)'],
  ['back', 'Back (overshoot)'],
  ['sine', 'Sine (gentle)'],
  ['elastic', 'Elastic (bouncy)'],
  ['linear', 'Linear'],
];

function PSelect<T extends string>(p: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <label className="space-y-1 min-w-0 block">
      <span className="text-[11px] text-[var(--text-muted)] truncate block">{p.label}</span>
      <select aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value as T)} className={panelInput}>
        {p.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A collapsible group with an optional on/off switch in its heading. */
function Group(p: { title: string; open?: boolean; on?: boolean; onToggle?: (v: boolean) => void; children: React.ReactNode; testId?: string }) {
  return (
    <details className={`${panelBox} group`} open={p.open} data-testid={p.testId}>
      <summary className="flex items-center justify-between gap-2 cursor-pointer list-none select-none">
        <span className={panelH3}>
          <span className="inline-block w-3 text-[var(--text-muted)] group-open:rotate-90 transition-transform">›</span> {p.title}
        </span>
        {p.onToggle && (
          <input
            type="checkbox"
            aria-label={`${p.title} on/off`}
            checked={Boolean(p.on)}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => p.onToggle?.(e.target.checked)}
            className="accent-[var(--accent)] w-4 h-4 rounded"
          />
        )}
      </summary>
      <div className="space-y-3 pt-3">{p.children}</div>
    </details>
  );
}

const grid = 'grid grid-cols-2 gap-3';

export const VibeyPanel: React.FC<Props> = ({ style, onUpdateStyle, onUploadFont }) => {
  const s = vibeySettings(style);
  const set = (patch: Partial<VibeySettings>) => onUpdateStyle({ vibey: { ...s, ...patch } });
  const col = vibeyColors(s);
  const custom = { cBase: col.base, cAura: col.aura, cAura2: col.aura2, cText: col.text, cAccent: col.accent };
  const setColor = (patch: Partial<VibeySettings>) => set({ ...custom, ...patch, palette: 'custom' });
  const fontPicker = (label: string, value: VibeyFont, onChange: (v: VibeyFont) => void) => <PSelect label={label} value={value} options={VIBEY_FONTS} onChange={onChange} />;
  const usesCustom = s.font === 'custom' || s.heroFont === 'custom';

  return (
    <div data-testid="vibey-section">
      <Group title={`Colours (${VIBEY_PALETTES.length} combos)`} open testId="vibey-colours">
        <PaletteGrid
          label="vibey lyrics colours"
          items={[...VIBEY_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.aura, b: p.accent })), { id: 'custom', label: 'Custom', a: col.aura, b: col.accent }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className={grid}>
          <PColor label="Base" value={col.base} onChange={(v) => setColor({ cBase: v })} />
          <PColor label="Aura light" value={col.aura} onChange={(v) => setColor({ cAura: v })} />
          <PColor label="Second light" value={col.aura2} onChange={(v) => setColor({ cAura2: v })} />
          <PColor label="Lyrics" value={col.text} onChange={(v) => setColor({ cText: v })} />
          <PColor label="Accent / hero" value={col.accent} onChange={(v) => setColor({ cAccent: v })} />
        </div>
        <p className={panelHint}>Changing a colour switches to Custom, starting from the combo you had.</p>
      </Group>

      <Group title="Lyrics" open testId="vibey-lyrics">
        <div className={grid}>
          {fontPicker('Font', s.font, (v) => set({ font: v }))}
          <PSelect
            label="Weight"
            value={String(s.weight) as '300' | '500' | '700'}
            options={[
              ['300', 'Light'],
              ['500', 'Medium'],
              ['700', 'Bold'],
            ]}
            onChange={(v) => set({ weight: Number(v) })}
          />
        </div>
        {usesCustom && onUploadFont && (
          <label className={`${panelBtn} cursor-pointer w-full`}>
            <Upload className="w-3 h-3" /> Upload a font (.ttf / .otf / .woff)
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              aria-label="Upload a font"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onUploadFont(f);
              }}
            />
          </label>
        )}
        <PSeg
          label="Letter case"
          value={s.textCase}
          options={[
            ['none', 'As typed'],
            ['lower', 'lower'],
            ['upper', 'UPPER'],
            ['title', 'Title'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <div className={grid}>
          <PSlider label="Size" value={s.textSize} min={40} max={220} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Letter spacing" value={s.tracking} min={-10} max={40} onChange={(v) => set({ tracking: v })} />
          <PSlider label="Line spacing" value={s.lineSpacing} min={80} max={200} unit="%" onChange={(v) => set({ lineSpacing: v })} />
          <PSlider label="Max width" value={s.maxWidth} min={40} max={96} unit="%" onChange={(v) => set({ maxWidth: v })} />
          <PSlider label="Position X" value={s.posX} min={-40} max={40} unit="%" onChange={(v) => set({ posX: v })} />
          <PSlider label="Position Y" value={s.posY} min={-40} max={40} unit="%" onChange={(v) => set({ posY: v })} />
          <PSlider label="Soft shadow" value={s.textShadow} min={0} max={100} unit="%" onChange={(v) => set({ textShadow: v })} />
        </div>
        <PSeg
          label="Alignment"
          value={s.align}
          options={[
            ['left', 'Left'],
            ['center', 'Centre'],
            ['right', 'Right'],
          ]}
          onChange={(v) => set({ align: v })}
        />
        <PSeg
          label="Line layout"
          value={s.layout}
          options={[
            ['balanced', 'Balanced rows'],
            ['cascade', 'Cascade'],
            ['single', 'One row'],
          ]}
          onChange={(v) => set({ layout: v })}
        />
      </Group>

      <Group title="Word reveal (line builds)" on={s.revealOn} onToggle={(v) => set({ revealOn: v })} testId="vibey-reveal">
        <PSeg
          label="Reveal"
          value={s.reveal}
          options={[
            ['rise', 'Rise'],
            ['bloom', 'Bloom'],
            ['blur', 'Blur'],
            ['type', 'Type'],
            ['slide', 'Slide'],
            ['fade', 'Fade'],
          ]}
          onChange={(v) => set({ reveal: v })}
        />
        <div className={grid}>
          <PSlider label="Duration" value={s.revealMs} min={60} max={2000} step={10} unit=" ms" onChange={(v) => set({ revealMs: v })} />
          <PSelect label="Easing" value={s.revealEase} options={EASE_OPTIONS} onChange={(v) => set({ revealEase: v })} />
          <PSlider label="Blur" value={s.revealBlur} min={0} max={100} unit="%" onChange={(v) => set({ revealBlur: v })} />
          <PSlider label="Distance" value={s.revealDist} min={0} max={100} unit="%" onChange={(v) => set({ revealDist: v })} />
          <PSlider label="Scale" value={s.revealScale} min={0} max={100} unit="%" onChange={(v) => set({ revealScale: v })} />
          <PSlider label="Lead (early)" value={s.revealLead} min={0} max={400} step={10} unit=" ms" onChange={(v) => set({ revealLead: v })} />
        </div>
        <PSeg
          label="Words not sung yet"
          value={s.upcoming}
          options={[
            ['hidden', 'Hidden (build)'],
            ['ghost', 'Ghosted'],
          ]}
          onChange={(v) => set({ upcoming: v })}
        />
        {s.upcoming === 'ghost' && <PSlider label="Ghost opacity" value={s.upcomingAlpha} min={0} max={60} unit="%" onChange={(v) => set({ upcomingAlpha: v })} />}
      </Group>

      <Group title="Sung word glow" on={s.activeOn} onToggle={(v) => set({ activeOn: v })} testId="vibey-active">
        <div className={grid}>
          <PSlider label="Accent tint" value={s.activeTint} min={0} max={100} unit="%" onChange={(v) => set({ activeTint: v })} />
          <PSlider label="Glow" value={s.activeGlow} min={0} max={100} unit="%" onChange={(v) => set({ activeGlow: v })} />
          <PSlider label="Lift" value={s.activeLift} min={0} max={100} unit="%" onChange={(v) => set({ activeLift: v })} />
          <PSlider label="Scale" value={s.activeScale} min={0} max={100} unit="%" onChange={(v) => set({ activeScale: v })} />
          <PSlider label="Relax time" value={s.activeDecayMs} min={0} max={2000} step={10} unit=" ms" onChange={(v) => set({ activeDecayMs: v })} />
          <PSlider label="Sung words opacity" value={s.sungAlpha} min={30} max={100} unit="%" onChange={(v) => set({ sungAlpha: v })} />
        </div>
      </Group>

      <Group title="Hero words" on={s.heroOn} onToggle={(v) => set({ heroOn: v })} testId="vibey-hero">
        <p className={panelHint}>
          One word per line can land big: a held word or a shouted one (CAPS, “!”, “~”) always does, otherwise the strongest word by chance. One-word lines are always heroes.
        </p>
        <div className={grid}>
          <PSlider label="Chance per line" value={s.heroChance} min={0} max={100} unit="%" onChange={(v) => set({ heroChance: v })} />
          <PSlider label="Held word (s)" value={s.heroHold} min={0.2} max={3} step={0.05} digits={2} unit=" s" onChange={(v) => set({ heroHold: v })} />
          {fontPicker('Hero font', s.heroFont, (v) => set({ heroFont: v }))}
          <PSlider label="Size" value={s.heroScale} min={100} max={320} unit="%" onChange={(v) => set({ heroScale: v })} />
          <PSlider label="Glow" value={s.heroGlow} min={0} max={100} unit="%" onChange={(v) => set({ heroGlow: v })} />
          <PSlider label="Tracking breath" value={s.heroTrack} min={0} max={100} unit="%" onChange={(v) => set({ heroTrack: v })} />
          <PSlider label="Depth echoes" value={s.heroEcho} min={0} max={100} unit="%" onChange={(v) => set({ heroEcho: v })} />
          <PSlider label="Prism edge" value={s.heroChroma} min={0} max={100} unit="%" onChange={(v) => set({ heroChroma: v })} />
          <PSlider label="Entrance time" value={s.heroMs} min={100} max={2500} step={10} unit=" ms" onChange={(v) => set({ heroMs: v })} />
          <PSelect label="Entrance easing" value={s.heroEase} options={EASE_OPTIONS} onChange={(v) => set({ heroEase: v })} />
        </div>
        <PSeg
          label="Hero entrance"
          value={s.heroIn}
          options={[
            ['bloom', 'Bloom'],
            ['expand', 'Expand'],
            ['rise', 'Rise'],
            ['drop', 'Drop'],
          ]}
          onChange={(v) => set({ heroIn: v })}
        />
        <PSeg
          label="Hero colour"
          value={s.heroColor}
          options={[
            ['gradient', 'Gradient'],
            ['accent', 'Accent'],
            ['text', 'Lyric colour'],
          ]}
          onChange={(v) => set({ heroColor: v })}
        />
        <PToggle label="Italic" checked={s.heroItalic} onChange={(v) => set({ heroItalic: v })} />
        <PToggle label="Hero gets its own row" checked={s.heroOwnRow} onChange={(v) => set({ heroOwnRow: v })} />
      </Group>

      <Group title="Line transitions" on={s.outOn} onToggle={(v) => set({ outOn: v })} testId="vibey-out">
        <PSeg
          label="Lines leave by"
          value={s.out}
          options={[
            ['float', 'Float'],
            ['dissolve', 'Dissolve'],
            ['sweep', 'Sweep'],
            ['zoom', 'Zoom'],
            ['fade', 'Fade'],
          ]}
          onChange={(v) => set({ out: v })}
        />
        <div className={grid}>
          <PSlider label="Duration" value={s.outMs} min={80} max={2000} step={10} unit=" ms" onChange={(v) => set({ outMs: v })} />
          <PSelect label="Easing" value={s.outEase} options={EASE_OPTIONS} onChange={(v) => set({ outEase: v })} />
          <PSlider label="Blur" value={s.outBlur} min={0} max={100} unit="%" onChange={(v) => set({ outBlur: v })} />
          <PSlider label="Distance" value={s.outDist} min={0} max={100} unit="%" onChange={(v) => set({ outDist: v })} />
          <PSlider label="Word stagger" value={s.outStagger} min={0} max={100} unit="%" onChange={(v) => set({ outStagger: v })} />
          <PSlider label="Hold in gaps" value={s.holdSec} min={0.3} max={8} step={0.1} digits={1} unit=" s" onChange={(v) => set({ holdSec: v })} />
        </div>
      </Group>

      <Group title="Repeated lines" testId="vibey-repeat">
        <PSeg
          label="A line sung again"
          value={s.repeat}
          options={[
            ['echo', 'Echo behind'],
            ['accent', 'In accent'],
            ['caps', 'In CAPS'],
            ['off', 'Same'],
          ]}
          onChange={(v) => set({ repeat: v })}
        />
        {s.repeat === 'echo' && <PSlider label="Echo strength" value={s.repeatEcho} min={0} max={100} unit="%" onChange={(v) => set({ repeatEcho: v })} />}
      </Group>

      <Group title="Backdrop" testId="vibey-backdrop">
        <PToggle label="Aura lights" checked={s.auraOn} onChange={(v) => set({ auraOn: v })} />
        {s.auraOn && (
          <div className={grid}>
            <PSlider label="Intensity" value={s.auraIntensity} min={0} max={100} unit="%" onChange={(v) => set({ auraIntensity: v })} />
            <PSlider label="Speed" value={s.auraSpeed} min={0} max={100} unit="%" onChange={(v) => set({ auraSpeed: v })} />
            <PSlider label="Size" value={s.auraSize} min={0} max={100} unit="%" onChange={(v) => set({ auraSize: v })} />
          </div>
        )}
        <PToggle label="Bokeh" checked={s.bokehOn} onChange={(v) => set({ bokehOn: v })} />
        {s.bokehOn && (
          <div className={grid}>
            <PSlider label="Count" value={s.bokehCount} min={0} max={80} onChange={(v) => set({ bokehCount: v })} />
            <PSlider label="Size" value={s.bokehSize} min={0} max={100} unit="%" onChange={(v) => set({ bokehSize: v })} />
            <PSlider label="Speed" value={s.bokehSpeed} min={0} max={100} unit="%" onChange={(v) => set({ bokehSpeed: v })} />
            <PSlider label="Opacity" value={s.bokehAlpha} min={0} max={100} unit="%" onChange={(v) => set({ bokehAlpha: v })} />
          </div>
        )}
        <PToggle label="Light leaks" checked={s.leakOn} onChange={(v) => set({ leakOn: v })} />
        {s.leakOn && (
          <div className={grid}>
            <PSlider label="Intensity" value={s.leakIntensity} min={0} max={100} unit="%" onChange={(v) => set({ leakIntensity: v })} />
            <PSlider label="Speed" value={s.leakSpeed} min={0} max={100} unit="%" onChange={(v) => set({ leakSpeed: v })} />
          </div>
        )}
        <PSeg
          label="Fractal warp bends"
          value={s.warpTarget}
          options={[
            ['backdrop', 'Backdrop only'],
            ['all', 'Whole frame'],
          ]}
          onChange={(v) => set({ warpTarget: v })}
        />
        <p className={panelHint}>The Fractal warp section below sets the warp itself (on by default here as a slow liquid drift).</p>
      </Group>

      <Group title="Finish" testId="vibey-finish">
        <PToggle label="Bloom" checked={s.bloomOn} onChange={(v) => set({ bloomOn: v })} />
        {s.bloomOn && (
          <div className={grid}>
            <PSlider label="Amount" value={s.bloom} min={0} max={100} unit="%" onChange={(v) => set({ bloom: v })} />
            <PSlider label="Radius" value={s.bloomRadius} min={0} max={100} unit="%" onChange={(v) => set({ bloomRadius: v })} />
          </div>
        )}
        <PToggle label="Film grain" checked={s.grainOn} onChange={(v) => set({ grainOn: v })} />
        {s.grainOn && (
          <div className={grid}>
            <PSlider label="Amount" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
            <PSlider label="Size" value={s.grainSize} min={1} max={3} step={0.1} digits={1} unit="×" onChange={(v) => set({ grainSize: v })} />
          </div>
        )}
        <PToggle label="Vignette" checked={s.vignetteOn} onChange={(v) => set({ vignetteOn: v })} />
        {s.vignetteOn && (
          <div className={grid}>
            <PSlider label="Amount" value={s.vignette} min={0} max={100} unit="%" onChange={(v) => set({ vignette: v })} />
            <PSlider label="Softness" value={s.vignetteSoft} min={0} max={100} unit="%" onChange={(v) => set({ vignetteSoft: v })} />
          </div>
        )}
      </Group>

      <Group title="Camera" on={s.cameraOn} onToggle={(v) => set({ cameraOn: v })} testId="vibey-camera">
        <div className={grid}>
          <PSlider label="Drift" value={s.camDrift} min={0} max={100} unit="%" onChange={(v) => set({ camDrift: v })} />
          <PSlider label="Speed" value={s.camSpeed} min={0} max={100} unit="%" onChange={(v) => set({ camSpeed: v })} />
          <PSlider label="Zoom breathing" value={s.camZoom} min={0} max={100} unit="%" onChange={(v) => set({ camZoom: v })} />
          <PSlider label="Rotation" value={s.camRotate} min={0} max={100} unit="%" onChange={(v) => set({ camRotate: v })} />
          <PSlider label="Parallax depth" value={s.parallax} min={0} max={100} unit="%" onChange={(v) => set({ parallax: v })} />
          <PSlider label="Push on new line" value={s.lineKick} min={0} max={100} unit="%" onChange={(v) => set({ lineKick: v })} />
        </div>
      </Group>

      <Group title="Intro and outro" testId="vibey-intro">
        <div className={grid}>
          <PSelect
            label="Intro"
            value={s.intro}
            options={[
              ['bloom', 'Bloom up from black'],
              ['fade', 'Fade from black'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ intro: v })}
          />
          <PSlider label="Intro time" value={s.introSec} min={0.2} max={5} step={0.1} digits={1} unit=" s" onChange={(v) => set({ introSec: v })} />
          <PSelect
            label="Outro"
            value={s.outro}
            options={[
              ['black', 'Fade to black'],
              ['white', 'Fade to white'],
              ['none', 'None'],
            ]}
            onChange={(v) => set({ outro: v })}
          />
          <PSlider label="Outro time" value={s.outroSec} min={0.2} max={5} step={0.1} digits={1} unit=" s" onChange={(v) => set({ outroSec: v })} />
        </div>
        <p className={panelHint}>The intro and outro play in the exported video (the paused preview never sits on black).</p>
      </Group>

      <div className={panelBox}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={panelH3}>Picks</h3>
          <div className="flex gap-2">
            <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
              <Shuffle className="w-3.5 h-3.5" /> Shuffle
            </button>
            <button type="button" className={panelBtn} onClick={() => onUpdateStyle({ vibey: { ...VIBEY_DEFAULTS } })}>
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </div>
        <p className={panelHint}>Shuffle re-picks the hero words and moves the lights and bokeh. Reset puts every vibey setting back to its default.</p>
      </div>
    </div>
  );
};
