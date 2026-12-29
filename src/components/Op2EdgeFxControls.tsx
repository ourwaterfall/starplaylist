/**
 * ourplaylist v2 edge effect settings (Star border, Electric, Fire, and the React Bits Electric border,
 * Fluid glass, Lightning and Metallic paint) (the gear of each effect row): the elements it goes
 * round (multi-select), the essentials, then a closed Advanced group with every other setting of the
 * source components. Values are saved in `style.ourplaylist2.starBorder` / `.electric`.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PColor, PSeg, PSlider, PToggle, PickItem, panelHint } from './styleControls';
import {
  EDGE_FX_COLORS,
  EDGE_FX_COLOR_LABELS,
  EDGE_FX_TARGETS,
  EDGE_FX_TARGET_LABELS,
  ELECTRIC_DEFAULTS,
  ELECTRIC_RANGES as ER,
  FIRE_DEFAULTS,
  FIRE_RANGES as FR,
  type FireQuality,
  type FireSettings,
  STAR_BORDER_DEFAULTS,
  STAR_BORDER_RANGES as SR,
  type EdgeFxColors,
  type EdgeFxTarget,
  type EdgeFxTrigger,
  type ElectricQuality,
  type ElectricReact,
  type ElectricSettings,
  type StarBorderAnim,
  type StarBorderOutline,
  type StarBorderSettings,
  ELECTRIC_BORDER_DEFAULTS,
  ELECTRIC_BORDER_RANGES as EBR,
  FLUID_GLASS_DEFAULTS,
  FLUID_GLASS_RANGES as GR,
  FLUID_GLASS_SHAPES,
  FLUID_GLASS_SHAPE_LABELS,
  LIGHTNING_DEFAULTS,
  LIGHTNING_RANGES as LR,
  METALLIC_DEFAULTS,
  METALLIC_RANGES as MR,
  type EdgeFxQuality,
  type ElectricBorderSettings,
  type FluidGlassSettings,
  type FluidGlassShape,
  type LightningAim,
  type LightningSettings,
  type MetallicSettings,
} from '../utils/op2EdgeFx';
import {
  ML_APPLY_LABELS,
  ML_ENTRIES,
  ML_ENTRY_LABELS,
  ML_EXIT_LABELS,
  ML_EXITS,
  ML_MATERIALS,
  ML_MATERIAL_LABELS,
  ML_PATTERNS,
  ML_PATTERN_LABELS,
  MOVING_LINE_DEFAULTS,
  MOVING_LINE_RANGES as MLR,
  type MovingLineApply,
  type MovingLineEntry,
  type MovingLineExit,
  type MovingLineMaterial,
  type MovingLinePattern,
  type MovingLineQuality,
  type MovingLineSettings,
  type MovingLineTiming,
} from '../utils/movingLineFx';

const capCls = 'text-[11px] text-[var(--text-muted)]';

function Advanced(p: { children: React.ReactNode; testId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={p.testId} className="rounded-md border border-[var(--border-subtle)]/70">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full min-h-9 px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] text-[var(--text-secondary)]">
        <span>Advanced</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
      </button>
      <div hidden={!open} className="px-2.5 pb-2.5 space-y-3">
        {p.children}
      </div>
    </div>
  );
}

/** Apply to: text / watermark / bottom symbol / corner symbols, any mix (thumb-sized chips). */
export function EdgeTargetPicker(p: { label: string; value: EdgeFxTarget[]; onChange: (v: EdgeFxTarget[]) => void; testId: string }) {
  const toggle = (t: EdgeFxTarget) => p.onChange(EDGE_FX_TARGETS.filter((x) => (x === t ? !p.value.includes(t) : p.value.includes(x))));
  return (
    <PickItem label={p.label}>
      <div className="space-y-1">
        <span className={capCls}>{p.label}</span>
        <div role="group" aria-label={p.label} data-testid={p.testId} className="grid grid-cols-2 gap-1.5">
          {EDGE_FX_TARGETS.map((t) => {
            const on = p.value.includes(t);
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                data-testid={`${p.testId}-${t}`}
                onClick={() => toggle(t)}
                className={`min-h-9 px-2 rounded-md border text-[11.5px] text-left truncate ${on ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'}`}
              >
                {on ? '✓ ' : ''}
                {EDGE_FX_TARGET_LABELS[t]}
              </button>
            );
          })}
        </div>
        {!p.value.length && <p className={panelHint}>Pick at least one element, or the effect has nothing to go round.</p>}
      </div>
    </PickItem>
  );
}

/**
 * "Speed-ups & bursts" (2026-12-27): one clear switch near the top of each effect's settings. Off (the
 * default) = steady, constant motion only; on = the effect also reacts on its triggers (fast laps,
 * pulse sparks, surges, hot spots, strikes...), with the trigger settings shown under it.
 */
export function BurstsToggle(p: { effect: string; checked: boolean; onChange: (v: boolean) => void; testId: string; what: string }) {
  const label = `${p.effect} speed-ups & bursts`;
  return (
    <PickItem label={label}>
      <div className={`rounded-md border px-2.5 py-2 ${p.checked ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'}`}>
        <div className="flex items-center justify-between gap-2 min-h-9">
          <span className="text-xs font-medium text-[var(--text-primary)]">Speed-ups &amp; bursts</span>
          <button
            type="button"
            role="switch"
            aria-checked={p.checked}
            aria-label={label}
            data-testid={p.testId}
            onClick={() => p.onChange(!p.checked)}
            className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${p.checked ? 'bg-[var(--accent)]' : 'bg-[var(--border-subtle)]'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${p.checked ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </div>
        <p className={panelHint}>{p.checked ? `On: ${p.what}` : 'Off: steady, constant motion only. Nothing speeds up, bursts or flashes on new lines or words.'}</p>
      </div>
    </PickItem>
  );
}

const QUALITY_OPTIONS: Array<[EdgeFxQuality, string]> = [
  ['low', 'Low (fast)'],
  ['medium', 'Medium'],
  ['high', 'High'],
];

const TRIGGERS: Array<[EdgeFxTrigger, string]> = [
  ['line', 'New line'],
  ['step', 'Every word'],
  ['interval', 'Timer'],
];
const COLOR_MODES: Array<[EdgeFxColors, string]> = EDGE_FX_COLORS.map((c) => [c, EDGE_FX_COLOR_LABELS[c]]);
const COLOR_HINT: Record<EdgeFxColors, string> = {
  match: "Uses the style's two colours and flips the moment the screen inverts: light on the dark screens, dark on the light ones.",
  custom: 'Your own colours, kept the same on every screen (never inverted).',
  customInvert: 'Your own colours on the normal screens, swapped to their opposite on the inverted ones.',
};

/** Colour: Match invert colours (default) / Custom colours / Custom, inverted with screen. */
function ColorModePick(p: { label: string; value: EdgeFxColors; onChange: (v: EdgeFxColors) => void }) {
  return (
    <>
      <span className={capCls}>Colour</span>
      <PSeg<EdgeFxColors> label={p.label} value={p.value} options={COLOR_MODES} onChange={p.onChange} />
      <p className={panelHint}>{COLOR_HINT[p.value]}</p>
    </>
  );
}

/** Distance from the outline: 0 = hugging the glyph / symbol edge (the default is 0.5, as close as it looks clean). */
export function DistanceSlider(p: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  return (
    <>
      <PSlider label={p.label} value={p.value} min={0} max={p.max} step={0.5} digits={1} unit=" px" onChange={p.onChange} />
      <p className={panelHint}>Distance from the outline: 0 hugs the letters / symbols, higher spreads it out. px at 360 px frame width (×3 on a 1080 px export).</p>
    </>
  );
}

export function StarBorderControls(p: { value: StarBorderSettings; onChange: (v: StarBorderSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<StarBorderSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Star border on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-sb-targets" />
      <BurstsToggle effect="Star border" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-sb-bursts" what="the star races a fast lap, brightens or reveals and sends pulse sparks on each trigger (set them under Advanced)." />
      <span className={capCls}>Border follows</span>
      <PSeg<StarBorderOutline>
        label="Star border follows"
        value={v.outline}
        options={[
          ['shape', 'Its own shape'],
          ['box', 'A box'],
        ]}
        onChange={(outline) => set({ outline })}
      />
      <DistanceSlider label="Star border distance" value={v.distance} max={SR.distance[1]} onChange={(distance) => set({ distance })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Lap time" value={v.duration} min={SR.duration[0]} max={SR.duration[1]} step={0.1} digits={1} unit=" s" onChange={(duration) => set({ duration })} />
        <PSlider label="Trail length" value={Math.round(v.trailLength * 100)} min={0} max={100} unit="%" onChange={(x) => set({ trailLength: x / 100 })} />
        <PSlider label="Stars" value={v.stars} min={SR.stars[0]} max={SR.stars[1]} onChange={(stars) => set({ stars })} />
        <PSlider label="Star glow" value={Math.round(v.glow * 100)} min={0} max={100} unit="%" onChange={(x) => set({ glow: x / 100 })} />
      </div>
      <ColorModePick label="Star colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Own star colour" value={v.color} onChange={(color) => set({ color })} />}
      <PToggle label="Sparkle (star point + dust)" checked={v.sparkle} onChange={(sparkle) => set({ sparkle })} />
      <Advanced testId="op2-sb-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Star line width" value={v.thickness} min={SR.thickness[0]} max={SR.thickness[1]} step={0.1} digits={1} unit=" px" onChange={(thickness) => set({ thickness })} />
          {v.outline === 'box' && <PSlider label="Corner radius" value={v.radius} min={SR.radius[0]} max={SR.radius[1]} unit=" px" onChange={(radius) => set({ radius })} />}
        </div>
        <PSeg<'clockwise' | 'counterclockwise'>
          label="Direction"
          value={v.direction}
          options={[
            ['clockwise', 'Clockwise'],
            ['counterclockwise', 'Anticlockwise'],
          ]}
          onChange={(direction) => set({ direction })}
        />
        {v.colors !== 'match' && <PToggle label="Own trail colour" checked={v.trailOwn} onChange={(trailOwn) => set({ trailOwn })} />}
        {v.colors !== 'match' && v.trailOwn && <PColor label="Trail colour" value={v.trailColor} onChange={(trailColor) => set({ trailColor })} />}
        {v.bursts && (
        <>
        <span className={capCls}>On each trigger</span>
        <PSeg<StarBorderAnim>
          label="Star border animation"
          value={v.anim}
          options={[
            ['lap', 'Fast lap'],
            ['brighten', 'Brighten'],
            ['reveal', 'Reveal'],
            ['none', 'Nothing'],
          ]}
          onChange={(anim) => set({ anim })}
        />
        <span className={capCls}>Trigger</span>
        <PSeg<EdgeFxTrigger> label="Star border trigger" value={v.trigger} options={TRIGGERS} onChange={(trigger) => set({ trigger })} />
        <div className="grid grid-cols-2 gap-3">
          {v.trigger === 'interval' && <PSlider label="Timer every" value={v.every} min={SR.every[0]} max={SR.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
          {(v.anim === 'brighten' || v.anim === 'reveal') && <PSlider label="Trigger lasts" value={v.engageSec} min={SR.engageSec[0]} max={SR.engageSec[1]} step={0.1} digits={1} unit=" s" onChange={(engageSec) => set({ engageSec })} />}
        </div>
        <PToggle label="Pulse on each trigger (sparks both ways + ring flash)" checked={v.pulse} onChange={(pulse) => set({ pulse })} />
        </>
        )}
        <PToggle label="Faint border track" checked={v.track} onChange={(track) => set({ track })} />
        {v.track && <PSlider label="Track opacity" value={v.trackOpacity} min={SR.trackOpacity[0]} max={SR.trackOpacity[1]} unit="%" onChange={(trackOpacity) => set({ trackOpacity })} />}
        <PToggle label="Still star (no lap, glows both ways)" checked={v.still} onChange={(still) => set({ still })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...STAR_BORDER_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Star border settings
        </button>
        <p className={panelHint}>
          The stars run at one steady speed along every letter (Lap time = about one lap of a lyric letter), so new words never make them speed up. With Speed-ups &amp; bursts on: Fast lap = the star races once round when it triggers; Brighten = the glow swells; Reveal = the light only shows after a trigger. Triggers: each new line (or big screen), every word step, or a timer. A colour lighter than the screen adds light; a darker one paints over it as ink. Sizes are px at 360 px frame width.
        </p>
      </Advanced>
    </>
  );
}

export function ElectricControls(p: { value: ElectricSettings; onChange: (v: ElectricSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<ElectricSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Electric on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-el-targets" />
      <BurstsToggle effect="Electric" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-el-bursts" what="a hot spot, a ripple and a burst of arcs on each trigger (set them under Advanced)." />
      <DistanceSlider label="Electric distance" value={v.distance} max={ER.distance[1]} onChange={(distance) => set({ distance })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Electric intensity" value={v.intensity} min={ER.intensity[0]} max={ER.intensity[1]} step={0.05} digits={2} onChange={(intensity) => set({ intensity })} />
        <PSlider label="Electric glow" value={v.glow} min={ER.glow[0]} max={ER.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
        <PSlider label="Electric speed" value={v.speed} min={ER.speed[0]} max={ER.speed[1]} step={0.1} digits={1} onChange={(speed) => set({ speed })} />
        <PSlider label="Strands" value={v.strands} min={ER.strands[0]} max={ER.strands[1]} onChange={(strands) => set({ strands })} />
      </div>
      <ColorModePick label="Electric colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && (
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Core colour" value={v.color} onChange={(color) => set({ color })} />
          <PColor label="Glow colour" value={v.glowColor} onChange={(glowColor) => set({ glowColor })} />
        </div>
      )}
      <Advanced testId="op2-el-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Strand width" value={v.thickness} min={ER.thickness[0]} max={ER.thickness[1]} step={0.1} digits={1} unit=" px" onChange={(thickness) => set({ thickness })} />
          <PSlider label="Bend" value={v.bend} min={ER.bend[0]} max={ER.bend[1]} step={0.05} digits={2} onChange={(bend) => set({ bend })} />
          <PSlider label="Crackle" value={v.crackle} min={ER.crackle[0]} max={ER.crackle[1]} step={0.1} digits={1} onChange={(crackle) => set({ crackle })} />
          <PSlider label="Arcs" value={v.arcs} min={ER.arcs[0]} max={ER.arcs[1]} step={0.1} digits={1} onChange={(arcs) => set({ arcs })} />
          <PSlider label="Flicker" value={v.flicker} min={ER.flicker[0]} max={ER.flicker[1]} step={0.05} digits={2} onChange={(flicker) => set({ flicker })} />
          <PSlider label="Inside fill" value={v.fill} min={ER.fill[0]} max={ER.fill[1]} step={0.05} digits={2} onChange={(fill) => set({ fill })} />
          <PSlider label="Arc scale" value={v.arcScale} min={ER.arcScale[0]} max={ER.arcScale[1]} step={5} unit="%" onChange={(arcScale) => set({ arcScale })} />
          <PSlider label="Grow in" value={v.growSec} min={ER.growSec[0]} max={ER.growSec[1]} step={0.1} digits={1} unit=" s" onChange={(growSec) => set({ growSec })} />
          <PSlider label="Morph" value={v.morphSec} min={ER.morphSec[0]} max={ER.morphSec[1]} step={0.05} digits={2} unit=" s" onChange={(morphSec) => set({ morphSec })} />
        </div>
        {v.bursts && (
        <>
        <span className={capCls}>Reacts (hot spot + burst of arcs)</span>
        <PSeg<ElectricReact>
          label="Electric reacts"
          value={v.react}
          options={[
            ['change', 'On trigger'],
            ['roam', 'Roaming'],
            ['off', 'Off'],
          ]}
          onChange={(react) => set({ react })}
        />
        {v.react !== 'off' && (
          <>
            <PSeg<EdgeFxTrigger> label="Electric trigger" value={v.reactOn} options={TRIGGERS} onChange={(reactOn) => set({ reactOn })} />
            <div className="grid grid-cols-2 gap-3">
              {v.reactOn === 'interval' && <PSlider label="Electric timer" value={v.every} min={ER.every[0]} max={ER.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
              <PSlider label="Hot spot" value={v.cursorIntensity} min={ER.cursorIntensity[0]} max={ER.cursorIntensity[1]} step={0.05} digits={2} onChange={(cursorIntensity) => set({ cursorIntensity })} />
              <PSlider label="Spot radius" value={v.cursorRadius} min={ER.cursorRadius[0]} max={ER.cursorRadius[1]} step={5} unit=" px" onChange={(cursorRadius) => set({ cursorRadius })} />
            </div>
            <PToggle label="Ripple ring on each trigger" checked={v.pulses} onChange={(pulses) => set({ pulses })} />
          </>
        )}
        </>
        )}
        <PToggle label="Thinner strands on small elements" checked={v.fitSmall} onChange={(fitSmall) => set({ fitSmall })} hint="Off = the same px sizes on a small watermark or symbol as on big text." />
        <span className={capCls}>Preview quality</span>
        <PSeg<ElectricQuality>
          label="Electric preview quality"
          value={v.quality}
          options={[
            ['low', 'Low (fast)'],
            ['medium', 'Medium'],
            ['high', 'High'],
          ]}
          onChange={(quality) => set({ quality })}
        />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...ELECTRIC_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Electric settings
        </button>
        <p className={panelHint}>
          Electric strands follow the outline of each picked element (the letters themselves for text), with arcs jumping between edges. On trigger = each new line, word step or timer heats a spot on the outline, sends a ripple and a burst of arcs there; Roaming = a hot spot keeps travelling round. Drawn on the GPU (a simpler version without GPU support). The export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}

/** Fire (Wensity SVG Fire, rebuilt from its description): the source's props first, the rest under Advanced. */
export function FireControls(p: { value: FireSettings; onChange: (v: FireSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<FireSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Fire on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-fire-targets" />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Fire intensity" value={v.intensity} min={FR.intensity[0]} max={FR.intensity[1]} step={0.01} digits={2} onChange={(intensity) => set({ intensity })} />
        <PSlider label="Flame height" value={v.rise} min={FR.rise[0]} max={FR.rise[1]} step={0.05} digits={2} onChange={(rise) => set({ rise })} />
        <PSlider label="Distortion" value={v.distortion} min={FR.distortion[0]} max={FR.distortion[1]} step={0.01} digits={2} onChange={(distortion) => set({ distortion })} />
        <PSlider label="Fire speed" value={v.speed} min={FR.speed[0]} max={FR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
      </div>
      <ColorModePick label="Fire colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && (
        <div className="grid grid-cols-3 gap-3">
          <PColor label="Tip" value={v.tip} onChange={(tip) => set({ tip })} />
          <PColor label="Body" value={v.body} onChange={(body) => set({ body })} />
          <PColor label="Core" value={v.core} onChange={(core) => set({ core })} />
        </div>
      )}
      <DistanceSlider label="Fire distance" value={v.distance} max={FR.distance[1]} onChange={(distance) => set({ distance })} />
      <Advanced testId="op2-fire-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Embers" value={v.embers} min={FR.embers[0]} max={FR.embers[1]} step={0.1} digits={1} onChange={(embers) => set({ embers })} />
          <PSlider label="Fire glow" value={v.glow} min={FR.glow[0]} max={FR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
          <PSlider label="Side flames" value={Math.round(v.sides * 100)} min={0} max={100} unit="%" onChange={(x) => set({ sides: x / 100 })} />
        </div>
        <PToggle label="Heat shimmer over the element" checked={v.shimmer} onChange={(shimmer) => set({ shimmer })} />
        <PToggle label="Freeze the flames" checked={v.paused} onChange={(paused) => set({ paused })} hint="Holds one still frame of fire (the source's paused)." />
        <span className={capCls}>Preview quality</span>
        <PSeg<FireQuality>
          label="Fire preview quality"
          value={v.quality}
          options={[
            ['low', 'Low (fast)'],
            ['medium', 'Medium'],
            ['high', 'High'],
          ]}
          onChange={(quality) => set({ quality })}
        />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...FIRE_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Fire settings
        </button>
        <p className={panelHint}>
          The top edges of each picked element are the fuel: heat rises from them, swirls and cools unevenly into flames, coloured from the tip through the body to the hot core. Flame height 0.5 = about as tall as the element. Intensity 0 leaves it untouched. Drawn on the GPU (a simpler version without the shimmer on devices without it); the export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}


/** The trigger picker shown under a Speed-ups & bursts switch that is on (new line / every word / timer). */
function TriggerPick(p: { effect: string; trigger: EdgeFxTrigger; every: number; range: readonly [number, number]; onTrigger: (v: EdgeFxTrigger) => void; onEvery: (v: number) => void }) {
  return (
    <>
      <span className={capCls}>Trigger</span>
      <PSeg<EdgeFxTrigger> label={`${p.effect} trigger`} value={p.trigger} options={TRIGGERS} onChange={p.onTrigger} />
      {p.trigger === 'interval' && <PSlider label={`${p.effect} timer`} value={p.every} min={p.range[0]} max={p.range[1]} step={0.5} digits={1} unit=" s" onChange={p.onEvery} />}
    </>
  );
}

/** Electric border (React Bits ElectricBorder): the source props first, the rest under Advanced. */
export function ElectricBorderControls(p: { value: ElectricBorderSettings; onChange: (v: ElectricBorderSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<ElectricBorderSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Electric border on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-eb-targets" />
      <BurstsToggle effect="Electric border" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-eb-bursts" what="a surge races round the border both ways, with a hot spot and a burst of arcs, on each trigger." />
      {v.bursts && <TriggerPick effect="Electric border" trigger={v.trigger} every={v.every} range={EBR.every} onTrigger={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <span className={capCls}>Border follows</span>
      <PSeg<StarBorderOutline>
        label="Electric border follows"
        value={v.outline}
        options={[
          ['shape', 'Its own shape'],
          ['box', 'A box'],
        ]}
        onChange={(outline) => set({ outline })}
      />
      <DistanceSlider label="Electric border distance" value={v.distance} max={EBR.distance[1]} onChange={(distance) => set({ distance })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Border speed" value={v.speed} min={EBR.speed[0]} max={EBR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        <PSlider label="Chaos" value={v.chaos} min={EBR.chaos[0]} max={EBR.chaos[1]} step={0.05} digits={2} onChange={(chaos) => set({ chaos })} />
        <PSlider label="Border glow" value={v.glow} min={EBR.glow[0]} max={EBR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
        <PSlider label="Border intensity" value={v.intensity} min={EBR.intensity[0]} max={EBR.intensity[1]} step={0.05} digits={2} onChange={(intensity) => set({ intensity })} />
      </div>
      <ColorModePick label="Electric border colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Border colour" value={v.color} onChange={(color) => set({ color })} />}
      <Advanced testId="op2-eb-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Spread" value={v.spread} min={EBR.spread[0]} max={EBR.spread[1]} step={0.05} digits={2} onChange={(spread) => set({ spread })} />
          <PSlider label="Border thickness" value={v.thickness} min={EBR.thickness[0]} max={EBR.thickness[1]} step={0.05} digits={2} unit=" px" onChange={(thickness) => set({ thickness })} />
          <PSlider label="Border strands" value={v.strands} min={EBR.strands[0]} max={EBR.strands[1]} onChange={(strands) => set({ strands })} />
          <PSlider label="Border arcs" value={v.arcs} min={EBR.arcs[0]} max={EBR.arcs[1]} step={0.1} digits={1} onChange={(arcs) => set({ arcs })} />
          <PSlider label="Border flicker" value={v.flicker} min={EBR.flicker[0]} max={EBR.flicker[1]} step={0.05} digits={2} onChange={(flicker) => set({ flicker })} />
          {v.outline === 'box' && <PSlider label="Border radius" value={v.radius} min={EBR.radius[0]} max={EBR.radius[1]} unit=" px" onChange={(radius) => set({ radius })} />}
          {v.bursts && <PSlider label="Hot spot radius" value={v.cursorRadius} min={EBR.cursorRadius[0]} max={EBR.cursorRadius[1]} step={5} unit=" px" onChange={(cursorRadius) => set({ cursorRadius })} />}
        </div>
        {v.colors !== 'match' && <PToggle label="Own border glow colour" checked={v.glowOwn} onChange={(glowOwn) => set({ glowOwn })} />}
        {v.colors !== 'match' && v.glowOwn && <PColor label="Border glow colour" value={v.glowColor} onChange={(glowColor) => set({ glowColor })} />}
        <PToggle label="Draw in when it appears" checked={v.intro} onChange={(intro) => set({ intro })} hint="The border sweeps in from the top when an element appears (the source's intro)." />
        <span className={capCls}>Preview quality</span>
        <PSeg<EdgeFxQuality> label="Electric border preview quality" value={v.quality} options={QUALITY_OPTIONS} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...ELECTRIC_BORDER_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Electric border settings
        </button>
        <p className={panelHint}>React Bits Electric border: electric strands run along the border of each picked element (round its letters / symbol, or a rounded box), with arcs jumping along it. Sizes are px at 360 px frame width; the export always renders at full quality.</p>
      </Advanced>
    </>
  );
}

/** Fluid glass (React Bits FluidGlass): shape and the glass props first, the rest under Advanced. */
export function FluidGlassControls(p: { value: FluidGlassSettings; onChange: (v: FluidGlassSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<FluidGlassSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Fluid glass on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-fg-targets" />
      <BurstsToggle effect="Fluid glass" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-fg-bursts" what="the glass morphs to the next shape with a wobble on each trigger." />
      {v.bursts && <TriggerPick effect="Fluid glass" trigger={v.trigger} every={v.every} range={GR.every} onTrigger={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <PickItem label="Glass shape">
        <label className="block min-w-0 space-y-1">
          <span className={capCls}>Glass shape</span>
          <select aria-label="Glass shape" data-testid="op2-fg-shape" className="w-full min-h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-[12px]" value={v.shape} onChange={(e) => set({ shape: e.target.value as FluidGlassShape })}>
            {FLUID_GLASS_SHAPES.map((x) => (
              <option key={x} value={x}>
                {FLUID_GLASS_SHAPE_LABELS[x]}
              </option>
            ))}
          </select>
        </label>
      </PickItem>
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Refraction" value={v.refraction} min={GR.refraction[0]} max={GR.refraction[1]} step={0.05} digits={2} onChange={(refraction) => set({ refraction })} />
        <PSlider label="Dispersion" value={v.dispersion} min={GR.dispersion[0]} max={GR.dispersion[1]} step={0.05} digits={2} onChange={(dispersion) => set({ dispersion })} />
        <PSlider label="Reflection" value={v.reflection} min={GR.reflection[0]} max={GR.reflection[1]} step={0.05} digits={2} onChange={(reflection) => set({ reflection })} />
        {v.shape === 'element' ? (
          <PSlider label="Glass depth" value={v.depth} min={GR.depth[0]} max={GR.depth[1]} step={0.5} digits={1} unit=" px" onChange={(depth) => set({ depth })} />
        ) : (
          <PSlider label="Glass size" value={v.size} min={GR.size[0]} max={GR.size[1]} step={5} unit="%" onChange={(size) => set({ size })} />
        )}
      </div>
      <ColorModePick label="Glass colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Glass tint colour" value={v.color} onChange={(color) => set({ color })} />}
      <Advanced testId="op2-fg-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Tint" value={v.tint} min={GR.tint[0]} max={GR.tint[1]} step={0.05} digits={2} onChange={(tint) => set({ tint })} />
          <PSlider label="Frost" value={v.frost} min={GR.frost[0]} max={GR.frost[1]} step={0.05} digits={2} onChange={(frost) => set({ frost })} />
          <PSlider label="Glass shadow" value={v.shadow} min={GR.shadow[0]} max={GR.shadow[1]} step={0.05} digits={2} onChange={(shadow) => set({ shadow })} />
          <PSlider label="Elevation" value={v.elevation} min={GR.elevation[0]} max={GR.elevation[1]} step={0.05} digits={2} onChange={(elevation) => set({ elevation })} />
          <PSlider label="Spin" value={v.spin} min={GR.spin[0]} max={GR.spin[1]} step={0.05} digits={2} onChange={(spin) => set({ spin })} />
          <PSlider label="Wobble" value={v.wobble} min={GR.wobble[0]} max={GR.wobble[1]} step={0.05} digits={2} onChange={(wobble) => set({ wobble })} />
          {v.shape === 'element' && <PSlider label="Glass size" value={v.size} min={GR.size[0]} max={GR.size[1]} step={5} unit="%" onChange={(size) => set({ size })} />}
          {v.shape !== 'element' && <PSlider label="Glass depth" value={v.depth} min={GR.depth[0]} max={GR.depth[1]} step={0.5} digits={1} unit=" px" onChange={(depth) => set({ depth })} />}
        </div>
        <PToggle label="Idle drift" checked={v.idle} onChange={(idle) => set({ idle })} hint="The glass body drifts gently round the element (source idle)." />
        <PToggle label="Grow in when it appears" checked={v.intro} onChange={(intro) => set({ intro })} />
        <span className={capCls}>Preview quality</span>
        <PSeg<EdgeFxQuality> label="Fluid glass preview quality" value={v.quality} options={QUALITY_OPTIONS} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...FLUID_GLASS_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Fluid glass settings
        </button>
        <p className={panelHint}>React Bits Fluid glass: Its own shape turns the picked element into thick glass that bends the frame behind it; the other shapes set the source's glass body (lens, blob, cube...) on the element. Drawn on the GPU (a simple highlight without it); the export always renders at full quality.</p>
      </Advanced>
    </>
  );
}

/** Lightning (React Bits Lightning): bolts from the element's outline; the source props first. */
export function LightningControls(p: { value: LightningSettings; onChange: (v: LightningSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<LightningSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Lightning on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-lt-targets" />
      <BurstsToggle effect="Lightning" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-lt-bursts" what="a strike races in with a flash, and the bolts lean towards a hot spot, on each trigger." />
      {v.bursts && <TriggerPick effect="Lightning" trigger={v.trigger} every={v.every} range={LR.every} onTrigger={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Bolts" value={v.bolts} min={LR.bolts[0]} max={LR.bolts[1]} onChange={(bolts) => set({ bolts })} />
        <PSlider label="Branches" value={v.branches} min={LR.branches[0]} max={LR.branches[1]} step={0.05} digits={2} onChange={(branches) => set({ branches })} />
        <PSlider label="Bolt reach" value={v.reach} min={LR.reach[0]} max={LR.reach[1]} step={0.05} digits={2} onChange={(reach) => set({ reach })} />
        <PSlider label="Lightning speed" value={v.speed} min={LR.speed[0]} max={LR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
      </div>
      <ColorModePick label="Lightning colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Bolt colour" value={v.color} onChange={(color) => set({ color })} />}
      <DistanceSlider label="Lightning distance" value={v.distance} max={LR.distance[1]} onChange={(distance) => set({ distance })} />
      <Advanced testId="op2-lt-advanced">
        <span className={capCls}>Bolts point</span>
        <PSeg<LightningAim>
          label="Bolts point"
          value={v.aim}
          options={[
            ['out', 'Out from the edge'],
            ['up', 'Up'],
          ]}
          onChange={(aim) => set({ aim })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Bolt angle" value={v.angle} min={LR.angle[0]} max={LR.angle[1]} step={5} unit="°" onChange={(angle) => set({ angle })} />
          <PSlider label="Bolt spread" value={v.spread} min={LR.spread[0]} max={LR.spread[1]} step={0.05} digits={2} onChange={(spread) => set({ spread })} />
          <PSlider label="Bolt size" value={v.size} min={LR.size[0]} max={LR.size[1]} step={0.05} digits={2} onChange={(size) => set({ size })} />
          <PSlider label="Bolt thickness" value={v.thickness} min={LR.thickness[0]} max={LR.thickness[1]} step={0.05} digits={2} onChange={(thickness) => set({ thickness })} />
          <PSlider label="Bolt glow" value={v.glow} min={LR.glow[0]} max={LR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
          <PSlider label="Lightning intensity" value={v.intensity} min={LR.intensity[0]} max={LR.intensity[1]} step={0.05} digits={2} onChange={(intensity) => set({ intensity })} />
          <PSlider label="Lightning flicker" value={v.flicker} min={LR.flicker[0]} max={LR.flicker[1]} step={0.05} digits={2} onChange={(flicker) => set({ flicker })} />
          <PSlider label="Lightning opacity" value={v.opacity} min={LR.opacity[0]} max={LR.opacity[1]} step={0.05} digits={2} onChange={(opacity) => set({ opacity })} />
          {v.bursts && <PSlider label="Hot spot pull" value={v.strength} min={LR.strength[0]} max={LR.strength[1]} step={0.05} digits={2} onChange={(strength) => set({ strength })} />}
        </div>
        <PToggle label="Freeze the bolts" checked={v.paused} onChange={(paused) => set({ paused })} hint="Holds one still frame (the source's paused)." />
        <span className={capCls}>Preview quality</span>
        <PSeg<EdgeFxQuality> label="Lightning preview quality" value={v.quality} options={QUALITY_OPTIONS} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...LIGHTNING_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Lightning settings
        </button>
        <p className={panelHint}>React Bits Lightning: flickering bolts with branches leave the outline of each picked element. Bolt reach is a share of the element's size; sizes are px at 360 px frame width. The export always renders at full quality.</p>
      </Advanced>
    </>
  );
}

/** Metallic paint (React Bits MetallicPaint): the element becomes flowing liquid metal; the source props first. */
export function MetallicControls(p: { value: MetallicSettings; onChange: (v: MetallicSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<MetallicSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Metallic paint on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-mp-targets" />
      <BurstsToggle effect="Metallic paint" checked={v.bursts} onChange={(bursts) => set({ bursts })} testId="op2-mp-bursts" what="the metal tilts and catches the light on each trigger." />
      {v.bursts && <TriggerPick effect="Metallic paint" trigger={v.trigger} every={v.every} range={MR.every} onTrigger={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Density" value={v.density} min={MR.density[0]} max={MR.density[1]} step={0.1} digits={1} onChange={(density) => set({ density })} />
        <PSlider label="Metal speed" value={v.speed} min={MR.speed[0]} max={MR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        <PSlider label="Edge bend" value={v.edgeBend} min={MR.edgeBend[0]} max={MR.edgeBend[1]} step={0.05} digits={2} onChange={(edgeBend) => set({ edgeBend })} />
        <PSlider label="Metal dispersion" value={v.dispersion} min={MR.dispersion[0]} max={MR.dispersion[1]} step={0.05} digits={2} onChange={(dispersion) => set({ dispersion })} />
      </div>
      <ColorModePick label="Metal colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Metal tint" value={v.color} onChange={(color) => set({ color })} />}
      <Advanced testId="op2-mp-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Softness" value={v.softness} min={MR.softness[0]} max={MR.softness[1]} step={0.05} digits={2} onChange={(softness) => set({ softness })} />
          <PSlider label="Metal distortion" value={v.distortion} min={MR.distortion[0]} max={MR.distortion[1]} step={0.01} digits={2} onChange={(distortion) => set({ distortion })} />
          <PSlider label="Stripe angle" value={v.angle} min={MR.angle[0]} max={MR.angle[1]} step={5} unit="°" onChange={(angle) => set({ angle })} />
          <PSlider label="Pattern scale" value={v.scale} min={MR.scale[0]} max={MR.scale[1]} step={0.05} digits={2} onChange={(scale) => set({ scale })} />
          <PSlider label="Pattern rotation" value={v.rotation} min={MR.rotation[0]} max={MR.rotation[1]} step={5} unit="°" onChange={(rotation) => set({ rotation })} />
          <PSlider label="Metal amount" value={Math.round(v.amount * 100)} min={0} max={100} unit="%" onChange={(x) => set({ amount: x / 100 })} />
          {v.bursts && <PSlider label="Tilt" value={v.tilt} min={MR.tilt[0]} max={MR.tilt[1]} step={0.05} digits={2} onChange={(tilt) => set({ tilt })} />}
        </div>
        <span className={capCls}>Light look</span>
        <PSeg<'auto' | 'on' | 'off'>
          label="Metal light look"
          value={v.light}
          options={[
            ['auto', 'Auto'],
            ['on', 'Light'],
            ['off', 'Dark'],
          ]}
          onChange={(light) => set({ light })}
        />
        <PToggle label="Pour in when it appears" checked={v.intro} onChange={(intro) => set({ intro })} hint="The metal pours in from the edges when an element appears (the source's intro)." />
        <PToggle label="Freeze the metal" checked={v.paused} onChange={(paused) => set({ paused })} />
        <span className={capCls}>Preview quality</span>
        <PSeg<EdgeFxQuality> label="Metallic paint preview quality" value={v.quality} options={QUALITY_OPTIONS} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...METALLIC_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Metallic paint settings
        </button>
        <p className={panelHint}>React Bits Metallic paint: each picked element's own shape is the mask, so the letters / symbols turn into flowing liquid metal (stripes bend round its depth). Drawn on the GPU (simple metal stripes without it); the export always renders at full quality.</p>
      </Advanced>
    </>
  );
}

/** A thumb-sized chip grid (one choice) for lists too long for a segmented row on a phone. */
function ChipPick<T extends string>(p: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void; testId: string; cols?: 2 | 3 }) {
  return (
    <PickItem label={p.label}>
      <div className="space-y-1">
        <span className={capCls}>{p.label}</span>
        <div role="radiogroup" aria-label={p.label} data-testid={p.testId} className={`grid gap-1.5 ${p.cols === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {p.options.map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={p.value === v}
              data-testid={`${p.testId}-${v}`}
              onClick={() => p.onChange(v)}
              className={`min-h-9 px-2 rounded-md border text-[11.5px] text-left truncate ${p.value === v ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    </PickItem>
  );
}

const ML_MATERIAL_HINT: Record<MovingLineMaterial, string> = {
  plain: 'A clean solid line, no glow.',
  glow: 'A neon line: white-hot core, inner bloom and a wide soft halo.',
  forcefield: 'Shimmering energy: a bright flickering rim with flowing light bands inside.',
  fluid: 'Liquid metal / glass: a shaded tube with reflections and a glint flowing along it.',
};

/**
 * Moving line (2026-12-28): one smooth line crosses the video at a time, in a new pattern and
 * direction each pass (from the song, so every video differs; Shuffle picks another set).
 */
export function MovingLineControls(p: { value: MovingLineSettings; onChange: (v: MovingLineSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<MovingLineSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <ChipPick<MovingLineMaterial> label="Line material" value={v.material} options={ML_MATERIALS.map((m) => [m, ML_MATERIAL_LABELS[m]])} onChange={(material) => set({ material })} testId="op2-ml-material" cols={2} />
      <p className={panelHint}>{ML_MATERIAL_HINT[v.material]}</p>
      <ChipPick<MovingLinePattern | 'random'>
        label="Line pattern"
        value={v.pattern}
        options={(['random', ...ML_PATTERNS] as const).map((x) => [x, x === 'random' ? 'Random' : ML_PATTERN_LABELS[x]])}
        onChange={(pattern) => set({ pattern })}
        testId="op2-ml-pattern"
      />
      <PickItem label="Shuffle line patterns">
        <div className="flex items-center justify-between gap-2">
          <p className={panelHint}>Each video gets its own patterns and directions from the song. Shuffle picks a new set (preview = export).</p>
          <button
            type="button"
            data-testid="op2-ml-shuffle"
            onClick={() => set({ seed: (v.seed + 1 + Math.floor(Math.random() * 9998)) % 99999 })}
            className="shrink-0 min-h-9 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11.5px] text-[var(--text-primary)]"
          >
            Shuffle
          </button>
        </div>
      </PickItem>
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Line thickness" value={v.thickness} min={MLR.thickness[0]} max={MLR.thickness[1]} step={0.5} digits={1} unit=" px" onChange={(thickness) => set({ thickness })} />
        <PSlider label="Line length" value={v.length} min={MLR.length[0]} max={MLR.length[1]} step={0.05} digits={2} onChange={(length) => set({ length })} />
        <PSlider label="Line speed" value={v.speed} min={MLR.speed[0]} max={MLR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        {v.material !== 'plain' && <PSlider label="Line glow" value={v.glow} min={MLR.glow[0]} max={MLR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />}
      </div>
      <ColorModePick label="Line colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Line colour" value={v.color} onChange={(color) => set({ color })} />}
      <span className={capCls}>A new line</span>
      <PSeg<MovingLineTiming>
        label="A new line"
        value={v.timing}
        options={[
          ['interval', 'Every few seconds'],
          ['line', 'Each lyric line'],
        ]}
        onChange={(timing) => set({ timing })}
      />
      <PSeg<MovingLineApply>
        label="Show line on"
        value={v.apply}
        options={(['normal', 'big', 'both'] as const).map((x): [MovingLineApply, string] => [x, ML_APPLY_LABELS[x]])}
        onChange={(apply) => set({ apply })}
      />
      {v.timing === 'interval' && <PSlider label="Every" value={v.every} min={MLR.every[0]} max={MLR.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
      <Advanced testId="op2-ml-advanced">
        <span className={capCls}>Layer</span>
        <PSeg<'behind' | 'over'>
          label="Line layer"
          value={v.layer}
          options={[
            ['over', 'Over everything'],
            ['behind', 'Behind lyrics'],
          ]}
          onChange={(layer) => set({ layer })}
        />
        <ChipPick<MovingLineEntry> label="Comes on by" value={v.entry} options={ML_ENTRIES.map((x) => [x, ML_ENTRY_LABELS[x]])} onChange={(entry) => set({ entry })} testId="op2-ml-entry" cols={2} />
        <ChipPick<MovingLineExit> label="Leaves by" value={v.exit} options={ML_EXITS.map((x) => [x, ML_EXIT_LABELS[x]])} onChange={(exit) => set({ exit })} testId="op2-ml-exit" />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Smoothness" value={Math.round(v.smoothness * 100)} min={0} max={100} unit="%" onChange={(x) => set({ smoothness: x / 100 })} />
          <PSlider label="Line opacity" value={v.opacity} min={0} max={100} unit="%" onChange={(opacity) => set({ opacity })} />
        </div>
        <span className={capCls}>Preview quality</span>
        <PSeg<MovingLineQuality>
          label="Line preview quality"
          value={v.quality}
          options={[
            ['low', 'Low (fast)'],
            ['medium', 'Medium'],
            ['high', 'High'],
          ]}
          onChange={(quality) => set({ quality })}
        />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...MOVING_LINE_DEFAULTS, on: v.on, seed: v.seed })}>
          Reset Moving line settings
        </button>
        <p className={panelHint}>
          Only one line is on screen at a time. Random pattern uses every shape once per 8 passes, mirrored or reversed differently each pass. Length is × the frame's short side; thickness is px at 360 px frame width (×3 on a 1080 px export). Drawn on the GPU (a simpler version without it); the export always renders sharp.
        </p>
      </Advanced>
    </>
  );
}
