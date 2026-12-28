/**
 * ourplaylist v2 Star border / Electric settings (the gear of each effect row): the elements it goes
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
} from '../utils/op2EdgeFx';

const capCls = 'text-[11px] text-[var(--text-muted)]';

export function Advanced(p: { children: React.ReactNode; testId: string }) {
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

export const TRIGGERS: Array<[EdgeFxTrigger, string]> = [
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
export function ColorModePick(p: { label: string; value: EdgeFxColors; onChange: (v: EdgeFxColors) => void }) {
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
      <PToggle label="Speed bursts" checked={v.bursts} onChange={(bursts) => set({ bursts })} />
      <PToggle label="Pulse sparks" checked={v.pulse} onChange={(pulse) => set({ pulse })} />
      <p className={panelHint}>
        {v.bursts ? 'Speed bursts: the star races one extra lap on each trigger, easing up and back down.' : 'Speed bursts off: the star runs round at one steady speed.'} Pulse sparks: two sparks shoot both ways round the border with a ring flash on each trigger.
      </p>
      {(v.bursts || v.pulse || v.anim !== 'none') && (
        <>
          <span className={capCls}>Trigger</span>
          <PSeg<EdgeFxTrigger> label="Star border trigger" value={v.trigger} options={TRIGGERS} onChange={(trigger) => set({ trigger })} />
          {v.trigger === 'interval' && <PSlider label="Timer every" value={v.every} min={SR.every[0]} max={SR.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
        </>
      )}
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
        <span className={capCls}>Glow on each trigger</span>
        <PSeg<StarBorderAnim>
          label="Star border glow on trigger"
          value={v.anim === 'lap' ? 'none' : v.anim}
          options={[
            ['none', 'Nothing'],
            ['brighten', 'Brighten'],
            ['reveal', 'Reveal'],
          ]}
          onChange={(anim) => set({ anim })}
        />
        {(v.anim === 'brighten' || v.anim === 'reveal') && <PSlider label="Trigger lasts" value={v.engageSec} min={SR.engageSec[0]} max={SR.engageSec[1]} step={0.1} digits={1} unit=" s" onChange={(engageSec) => set({ engageSec })} />}
        <PToggle label="Faint border track" checked={v.track} onChange={(track) => set({ track })} />
        {v.track && <PSlider label="Track opacity" value={v.trackOpacity} min={SR.trackOpacity[0]} max={SR.trackOpacity[1]} unit="%" onChange={(trackOpacity) => set({ trackOpacity })} />}
        <PToggle label="Still star (no lap, glows both ways)" checked={v.still} onChange={(still) => set({ still })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...STAR_BORDER_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Star border settings
        </button>
        <p className={panelHint}>
          Speed bursts = the star races once round when it triggers; Brighten = the glow swells; Reveal = the light only shows after a trigger. With all of them off the star never changes speed. Triggers: each new line (or big screen), every word step, or a timer. A colour lighter than the screen adds light; a darker one paints over it as ink. Sizes are px at 360 px frame width.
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
      <PToggle label="Hot spot surges" checked={v.react !== 'off'} onChange={(on) => set({ react: on ? 'change' : 'off' })} />
      {v.react !== 'off' && <PToggle label="Ripple ring with it" checked={v.pulses} onChange={(pulses) => set({ pulses })} />}
      <p className={panelHint}>{v.react !== 'off' ? 'A spot of the outline heats up with a burst of arcs on each trigger (Advanced: new line, word or timer).' : 'Surges off: the strands keep one steady look.'}</p>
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
        <span className={capCls}>Hot spot</span>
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
