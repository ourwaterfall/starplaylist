/**
 * ourplaylist v2 Metallic paint / Fluid glass settings (the gear of each effect row): the elements it
 * goes on (multi-select), the essentials, then a closed Advanced group with every other setting of the
 * source components. Values are saved in `style.ourplaylist2.metal` / `.glass`.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PColor, PSeg, PSlider, PToggle, panelHint } from './styleControls';
import { EdgeTargetPicker } from './Op2EdgeFxControls';
import { EDGE_FX_COLORS, EDGE_FX_COLOR_LABELS, type EdgeFxColors, type EdgeFxTrigger } from '../utils/op2EdgeFx';
import {
  GLASS_DEFAULTS,
  GLASS_RANGES as GR,
  GLASS_SHAPES,
  GLASS_SHAPE_LABELS,
  METAL_DEFAULTS,
  METAL_RANGES as MR,
  type GlassMotion,
  type GlassSettings,
  type GlassShape,
  type MetalGlassQuality,
  type MetalLight,
  type MetalSettings,
  type MetalTilt,
  type MgIntroOn,
} from '../utils/op2MetalGlass';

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

const TRIGGERS: Array<[EdgeFxTrigger, string]> = [
  ['line', 'New line'],
  ['step', 'Every word'],
  ['interval', 'Timer'],
];
const INTRO_ON: Array<[MgIntroOn, string]> = [
  ['line', 'Each new line'],
  ['start', 'Once at the start'],
];
const QUALITY: Array<[MetalGlassQuality, string]> = [
  ['low', 'Low (fast)'],
  ['medium', 'Medium'],
  ['high', 'High'],
];
const COLOR_MODES: Array<[EdgeFxColors, string]> = EDGE_FX_COLORS.map((c) => [c, EDGE_FX_COLOR_LABELS[c]]);
const COLOR_HINT: Record<EdgeFxColors, string> = {
  match: "Uses the style's text colour and flips the moment the screen inverts.",
  custom: 'Your own colour, kept the same on every screen (never inverted).',
  customInvert: 'Your own colour on the normal screens, swapped to its opposite on the inverted ones.',
};

function ColorModePick(p: { label: string; value: EdgeFxColors; onChange: (v: EdgeFxColors) => void }) {
  return (
    <>
      <span className={capCls}>Colour</span>
      <PSeg<EdgeFxColors> label={p.label} value={p.value} options={COLOR_MODES} onChange={p.onChange} />
      <p className={panelHint}>{COLOR_HINT[p.value]}</p>
    </>
  );
}

export function MetallicPaintControls(p: { value: MetalSettings; onChange: (v: MetalSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<MetalSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Metallic paint on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-metal-targets" />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Band density" value={v.density} min={MR.density[0]} max={MR.density[1]} step={0.1} digits={1} onChange={(density) => set({ density })} />
        <PSlider label="Metal speed" value={v.speed} min={MR.speed[0]} max={MR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        <PSlider label="Edge bend" value={v.edgeBend} min={MR.edgeBend[0]} max={MR.edgeBend[1]} step={0.01} digits={2} onChange={(edgeBend) => set({ edgeBend })} />
        <PSlider label="Colour split" value={v.dispersion} min={MR.dispersion[0]} max={MR.dispersion[1]} step={0.01} digits={2} onChange={(dispersion) => set({ dispersion })} />
      </div>
      <ColorModePick label="Metal tint colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Tint colour" value={v.color} onChange={(color) => set({ color })} />}
      <PToggle label="Pour in" checked={v.intro} onChange={(intro) => set({ intro })} hint="The metal pours into the shape from its edges (the source's intro)." />
      <Advanced testId="op2-metal-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Tint strength" value={v.tintAmount} min={0} max={100} unit="%" onChange={(tintAmount) => set({ tintAmount })} />
          <PSlider label="Softness" value={v.softness} min={MR.softness[0]} max={MR.softness[1]} step={0.01} digits={2} onChange={(softness) => set({ softness })} />
          <PSlider label="Distortion" value={v.distortion} min={MR.distortion[0]} max={MR.distortion[1]} step={0.01} digits={2} onChange={(distortion) => set({ distortion })} />
          <PSlider label="Band angle" value={v.angle} min={MR.angle[0]} max={MR.angle[1]} step={1} unit="°" onChange={(angle) => set({ angle })} />
          <PSlider label="Canvas scale" value={v.scale} min={MR.scale[0]} max={MR.scale[1]} step={0.05} digits={2} onChange={(scale) => set({ scale })} />
          <PSlider label="Rotation" value={v.rotation} min={MR.rotation[0]} max={MR.rotation[1]} step={1} unit="°" onChange={(rotation) => set({ rotation })} />
        </div>
        <span className={capCls}>Light mode</span>
        <PSeg<MetalLight>
          label="Metal light mode"
          value={v.lightMode}
          options={[
            ['off', 'Off'],
            ['on', 'On'],
            ['screen', 'Light screens'],
          ]}
          onChange={(lightMode) => set({ lightMode })}
        />
        <span className={capCls}>Tilt (the source's mouse tilt)</span>
        <PSeg<MetalTilt>
          label="Metal tilt"
          value={v.tilt}
          options={[
            ['off', 'Off'],
            ['sway', 'Slow sway'],
            ['trigger', 'Kick on trigger'],
          ]}
          onChange={(tilt) => set({ tilt })}
        />
        {v.tilt !== 'off' && (
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Tilt amount" value={v.mouseTilt} min={MR.mouseTilt[0]} max={MR.mouseTilt[1]} step={0.05} digits={2} onChange={(mouseTilt) => set({ mouseTilt })} />
            {v.tilt === 'sway' && <PSlider label="Sway loop" value={v.swaySec} min={MR.swaySec[0]} max={MR.swaySec[1]} step={0.5} digits={1} unit=" s" onChange={(swaySec) => set({ swaySec })} />}
          </div>
        )}
        {v.tilt === 'trigger' && (
          <>
            <PSeg<EdgeFxTrigger> label="Metal tilt trigger" value={v.tiltOn} options={TRIGGERS} onChange={(tiltOn) => set({ tiltOn })} />
            {v.tiltOn === 'interval' && <PSlider label="Tilt timer" value={v.every} min={MR.every[0]} max={MR.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
          </>
        )}
        {v.intro && (
          <>
            <span className={capCls}>Pour in on</span>
            <PSeg<MgIntroOn> label="Metal pour on" value={v.introOn} options={INTRO_ON} onChange={(introOn) => set({ introOn })} />
            <PSlider label="Pour time" value={v.introSec} min={MR.introSec[0]} max={MR.introSec[1]} step={0.1} digits={1} unit=" s" onChange={(introSec) => set({ introSec })} />
            <PToggle label="Speed up the bands while it pours" checked={v.introBoost} onChange={(introBoost) => set({ introBoost })} />
          </>
        )}
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Back colour" value={v.backColor} onChange={(backColor) => set({ backColor })} />
          <PSlider label="Back opacity" value={v.backOpacity} min={0} max={100} unit="%" onChange={(backOpacity) => set({ backOpacity })} />
        </div>
        <PToggle label="Freeze the metal" checked={v.paused} onChange={(paused) => set({ paused })} />
        <span className={capCls}>Preview quality</span>
        <PSeg<MetalGlassQuality> label="Metal preview quality" value={v.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...METAL_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Metallic paint settings
        </button>
        <p className={panelHint}>
          Each picked element becomes liquid chrome: its shape is relaxed into a smooth depth (deep in the middle, raised at the edges) and bands of light run over it, bending round the edges. Canvas scale = how big the element sits in the source's canvas (smaller = crisper bands on small elements). Drawn on the GPU (a softer version without it); the export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}

const SHAPES: Array<[GlassShape, string]> = (['element', ...GLASS_SHAPES] as GlassShape[]).map((s) => [s, GLASS_SHAPE_LABELS[s]]);

export function FluidGlassControls(p: { value: GlassSettings; onChange: (v: GlassSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<GlassSettings>) => p.onChange({ ...v, ...patch });
  const element = v.shape === 'element';
  return (
    <>
      <EdgeTargetPicker label="Fluid glass on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-glass-targets" />
      <span className={capCls}>Shape</span>
      <div role="group" aria-label="Glass shape" data-testid="op2-glass-shape" className="grid grid-cols-4 gap-1.5">
        {SHAPES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={v.shape === id}
            onClick={() => set({ shape: id })}
            className={`min-h-9 px-1.5 rounded-md border text-[11px] truncate ${v.shape === id ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {!element && <PSlider label="Glass size" value={v.size} min={GR.size[0]} max={GR.size[1]} step={1} unit="%" onChange={(size) => set({ size })} />}
        {element && <PSlider label="Glass thickness" value={v.depth} min={GR.depth[0]} max={GR.depth[1]} step={0.05} digits={2} onChange={(depth) => set({ depth })} />}
        <PSlider label="Refraction" value={v.refraction} min={GR.refraction[0]} max={GR.refraction[1]} step={0.05} digits={2} onChange={(refraction) => set({ refraction })} />
        <PSlider label="Rainbow edges" value={v.dispersion} min={GR.dispersion[0]} max={GR.dispersion[1]} step={0.01} digits={2} onChange={(dispersion) => set({ dispersion })} />
        <PSlider label="Shadow" value={v.shadow} min={GR.shadow[0]} max={GR.shadow[1]} step={0.01} digits={2} onChange={(shadow) => set({ shadow })} />
      </div>
      {!element && (
        <>
          <span className={capCls}>Motion</span>
          <PSeg<GlassMotion>
            label="Glass motion"
            value={v.motion}
            options={[
              ['glide', 'Glide along'],
              ['idle', 'Drift'],
              ['still', 'Still'],
            ]}
            onChange={(motion) => set({ motion })}
          />
        </>
      )}
      {element && <PToggle label="Glass replaces the element" checked={v.hideElement} onChange={(hideElement) => set({ hideElement })} hint="Off = the element's own ink stays under its glass." />}
      <Advanced testId="op2-glass-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Reflection" value={v.reflection} min={GR.reflection[0]} max={GR.reflection[1]} step={0.05} digits={2} onChange={(reflection) => set({ reflection })} />
          <PSlider label="Frost" value={v.frost} min={GR.frost[0]} max={GR.frost[1]} step={0.01} digits={2} onChange={(frost) => set({ frost })} />
          <PSlider label="Elevation" value={v.elevation} min={GR.elevation[0]} max={GR.elevation[1]} step={0.05} digits={2} onChange={(elevation) => set({ elevation })} />
          <PSlider label="Tint" value={v.tint} min={GR.tint[0]} max={GR.tint[1]} step={0.01} digits={2} onChange={(tint) => set({ tint })} />
          {!element && <PSlider label="Spin" value={v.spin} min={GR.spin[0]} max={GR.spin[1]} step={0.05} digits={2} onChange={(spin) => set({ spin })} />}
          {!element && <PSlider label="Wobble" value={v.wobble} min={GR.wobble[0]} max={GR.wobble[1]} step={0.01} digits={2} onChange={(wobble) => set({ wobble })} />}
          {!element && <PSlider label="Smoothness" value={v.smoothness} min={GR.smoothness[0]} max={GR.smoothness[1]} step={0.01} digits={2} onChange={(smoothness) => set({ smoothness })} />}
          {!element && v.motion === 'glide' && <PSlider label="Glide loop" value={v.glideSec} min={GR.glideSec[0]} max={GR.glideSec[1]} step={0.5} digits={1} unit=" s" onChange={(glideSec) => set({ glideSec })} />}
          {!element && <PSlider label="Across" value={Math.round(v.posX * 100)} min={0} max={100} unit="%" onChange={(x) => set({ posX: x / 100 })} />}
          {!element && <PSlider label="Down" value={Math.round(v.posY * 100)} min={0} max={100} unit="%" onChange={(x) => set({ posY: x / 100 })} />}
        </div>
        <ColorModePick label="Glass tint colour" value={v.colors} onChange={(colors) => set({ colors })} />
        {v.colors !== 'match' && <PColor label="Glass tint colour" value={v.color} onChange={(color) => set({ color })} />}
        {!element && v.motion !== 'still' && <PToggle label="Idle drift" checked={v.idle} onChange={(idle) => set({ idle })} />}
        {!element && (
          <>
            <PToggle label="Morph to the next shape on each trigger" checked={v.morph} onChange={(morph) => set({ morph })} hint="The source morphs on a click; here on each new line, word or timer." />
            <PToggle label="Squash on each trigger" checked={v.squash} onChange={(squash) => set({ squash })} />
            {(v.morph || v.squash) && (
              <>
                <PSeg<EdgeFxTrigger> label="Glass trigger" value={v.morphOn} options={TRIGGERS} onChange={(morphOn) => set({ morphOn })} />
                {v.morphOn === 'interval' && <PSlider label="Glass timer" value={v.every} min={GR.every[0]} max={GR.every[1]} step={0.5} digits={1} unit=" s" onChange={(every) => set({ every })} />}
              </>
            )}
            {v.morph && (
              <>
                <span className={capCls}>Morph through</span>
                <div role="group" aria-label="Morph cycle" className="grid grid-cols-4 gap-1.5">
                  {GLASS_SHAPES.map((id) => {
                    const on = v.cycle.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          const cycle = GLASS_SHAPES.filter((x) => (x === id ? !on : v.cycle.includes(x)));
                          if (cycle.length) set({ cycle });
                        }}
                        className={`min-h-9 px-1.5 rounded-md border text-[11px] truncate ${on ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'}`}
                      >
                        {on ? '✓ ' : ''}
                        {GLASS_SHAPE_LABELS[id]}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}
        <PToggle label="Grow in" checked={v.intro} onChange={(intro) => set({ intro })} />
        {v.intro && <PSeg<MgIntroOn> label="Glass grow in on" value={v.introOn} options={INTRO_ON} onChange={(introOn) => set({ introOn })} />}
        <PToggle label="Smooth glass edges" checked={v.smoothEdges} onChange={(smoothEdges) => set({ smoothEdges })} hint="Extra samples on the rim at low resolutions (the source's supersampling). Off = faster." />
        <span className={capCls}>Preview quality</span>
        <PSeg<MetalGlassQuality> label="Glass preview quality" value={v.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...GLASS_DEFAULTS, cycle: [...GLASS_DEFAULTS.cycle], on: v.on, targets: v.targets })}>
          Reset Fluid glass settings
        </button>
        <p className={panelHint}>
          A ray-traced glass body floats over each picked element and refracts the video under it, with a rainbow split at the edges, studio reflections, a shadow and a caustic glow. Glide along = it slides across the element (the source follows your pointer). Element shape = the letters / symbols themselves become glass. Drawn on the GPU (a simpler version without it); the export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}
