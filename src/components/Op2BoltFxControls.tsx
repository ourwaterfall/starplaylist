/**
 * ourplaylist v2 Electric border / Lightning settings (the gear of each effect row, 2026-12-27): the
 * elements it runs along (multi-select), the essentials and the burst switches (off by default), then
 * a closed Advanced group with every other setting of the source component. Saved in
 * `style.ourplaylist2.electricBorder` / `.lightning`.
 */
import React from 'react';
import { PColor, PSeg, PSlider, PToggle, panelHint } from './styleControls';
import { Advanced, ColorModePick, DistanceSlider, EdgeTargetPicker, TRIGGERS } from './Op2EdgeFxControls';
import type { EdgeFxTrigger } from '../utils/op2EdgeFx';
import {
  ELECTRIC_BORDER_DEFAULTS,
  ELECTRIC_BORDER_RANGES as BR,
  LIGHTNING_DEFAULTS,
  LIGHTNING_RANGES as LR,
  type BoltQuality,
  type ElectricBorderSettings,
  type LightningSettings,
} from '../utils/op2BoltFx';

const capCls = 'text-[11px] text-[var(--text-muted)]';
const QUALITY: Array<[BoltQuality, string]> = [
  ['low', 'Low (fast)'],
  ['medium', 'Medium'],
  ['high', 'High'],
];

function TriggerPick(p: { label: string; value: EdgeFxTrigger; every: number; onChange: (v: EdgeFxTrigger) => void; onEvery: (v: number) => void }) {
  return (
    <>
      <span className={capCls}>Trigger</span>
      <PSeg<EdgeFxTrigger> label={p.label} value={p.value} options={TRIGGERS} onChange={p.onChange} />
      {p.value === 'interval' && <PSlider label={`${p.label} timer`} value={p.every} min={0.5} max={20} step={0.5} digits={1} unit=" s" onChange={p.onEvery} />}
    </>
  );
}

export function ElectricBorderControls(p: { value: ElectricBorderSettings; onChange: (v: ElectricBorderSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<ElectricBorderSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Electric border on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-eb-targets" />
      <span className={capCls}>Border follows</span>
      <PSeg<'shape' | 'box'>
        label="Electric border follows"
        value={v.outline}
        options={[
          ['shape', 'Its own shape'],
          ['box', 'A rounded box'],
        ]}
        onChange={(outline) => set({ outline })}
      />
      <DistanceSlider label="Electric border distance" value={v.distance} max={BR.distance[1]} onChange={(distance) => set({ distance })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Border intensity" value={v.intensity} min={BR.intensity[0]} max={BR.intensity[1]} step={0.05} digits={2} onChange={(intensity) => set({ intensity })} />
        <PSlider label="Border glow" value={v.glow} min={BR.glow[0]} max={BR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
        <PSlider label="Border speed" value={v.speed} min={BR.speed[0]} max={BR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        <PSlider label="Border strands" value={v.strands} min={BR.strands[0]} max={BR.strands[1]} onChange={(strands) => set({ strands })} />
      </div>
      <ColorModePick label="Electric border colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Border colour" value={v.color} onChange={(color) => set({ color })} />}
      <PToggle label="Hot spot on each trigger" checked={v.hotSpot} onChange={(hotSpot) => set({ hotSpot })} />
      <PToggle label="Surges on each trigger" checked={v.surges} onChange={(surges) => set({ surges })} />
      <p className={panelHint}>Both off by default: the strands keep one steady pace. Hot spot = a spot of the border heats up; Surges = a pulse runs both ways round the border with an arc.</p>
      {(v.hotSpot || v.surges) && <TriggerPick label="Electric border trigger" value={v.trigger} every={v.every} onChange={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <Advanced testId="op2-eb-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Chaos" value={v.chaos} min={BR.chaos[0]} max={BR.chaos[1]} step={0.05} digits={2} onChange={(chaos) => set({ chaos })} />
          <PSlider label="Spread" value={v.spread} min={BR.spread[0]} max={BR.spread[1]} step={0.05} digits={2} onChange={(spread) => set({ spread })} />
          <PSlider label="Strand width" value={v.thickness} min={BR.thickness[0]} max={BR.thickness[1]} step={0.05} digits={2} unit=" px" onChange={(thickness) => set({ thickness })} />
          <PSlider label="Border arcs" value={v.arcs} min={BR.arcs[0]} max={BR.arcs[1]} step={0.1} digits={1} onChange={(arcs) => set({ arcs })} />
          <PSlider label="Border flicker" value={v.flicker} min={BR.flicker[0]} max={BR.flicker[1]} step={0.05} digits={2} onChange={(flicker) => set({ flicker })} />
          {v.outline === 'box' && <PSlider label="Box corner radius" value={v.radius} min={BR.radius[0]} max={BR.radius[1]} unit=" px" onChange={(radius) => set({ radius })} />}
          {v.hotSpot && <PSlider label="Hot spot radius" value={v.cursorRadius} min={BR.cursorRadius[0]} max={BR.cursorRadius[1]} step={5} unit=" px" onChange={(cursorRadius) => set({ cursorRadius })} />}
        </div>
        {v.colors !== 'match' && <PToggle label="Own glow colour" checked={v.glowOwn} onChange={(glowOwn) => set({ glowOwn })} />}
        {v.colors !== 'match' && v.glowOwn && <PColor label="Border glow colour" value={v.glowColor} onChange={(glowColor) => set({ glowColor })} />}
        <PToggle label="Run in when it appears" checked={v.intro} onChange={(intro) => set({ intro })} />
        <span className={capCls}>Preview quality</span>
        <PSeg<BoltQuality> label="Electric border preview quality" value={v.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...ELECTRIC_BORDER_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Electric border settings
        </button>
        <p className={panelHint}>
          Strands of electricity run along the outline of each picked element (the letters themselves for text, or a rounded box round it), with arcs jumping off it. Arcs 0 = no arcs. Sizes are px at 360 px frame width. Drawn on the GPU (a simpler version without GPU support); the export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}

export function LightningControls(p: { value: LightningSettings; onChange: (v: LightningSettings) => void }) {
  const v = p.value;
  const set = (patch: Partial<LightningSettings>) => p.onChange({ ...v, ...patch });
  return (
    <>
      <EdgeTargetPicker label="Lightning on" value={v.targets} onChange={(targets) => set({ targets })} testId="op2-lt-targets" />
      <DistanceSlider label="Lightning distance" value={v.distance} max={LR.distance[1]} onChange={(distance) => set({ distance })} />
      <div className="grid grid-cols-2 gap-3">
        <PSlider label="Lightning intensity" value={v.intensity} min={LR.intensity[0]} max={LR.intensity[1]} step={0.05} digits={2} onChange={(intensity) => set({ intensity })} />
        <PSlider label="Lightning glow" value={v.glow} min={LR.glow[0]} max={LR.glow[1]} step={0.05} digits={2} onChange={(glow) => set({ glow })} />
        <PSlider label="Lightning speed" value={v.speed} min={LR.speed[0]} max={LR.speed[1]} step={0.05} digits={2} onChange={(speed) => set({ speed })} />
        <PSlider label="Bolts" value={v.bolts} min={LR.bolts[0]} max={LR.bolts[1]} onChange={(bolts) => set({ bolts })} />
        <PSlider label="Branches" value={v.branches} min={LR.branches[0]} max={LR.branches[1]} step={0.05} digits={2} onChange={(branches) => set({ branches })} />
        <PSlider label="Flicker" value={v.flicker} min={LR.flicker[0]} max={LR.flicker[1]} step={0.05} digits={2} onChange={(flicker) => set({ flicker })} />
      </div>
      <ColorModePick label="Lightning colour" value={v.colors} onChange={(colors) => set({ colors })} />
      {v.colors !== 'match' && <PColor label="Bolt colour" value={v.color} onChange={(color) => set({ color })} />}
      <PToggle label="Strikes on each trigger" checked={v.strikes} onChange={(strikes) => set({ strikes })} />
      <PToggle label="Hot spot on each trigger" checked={v.hotSpot} onChange={(hotSpot) => set({ hotSpot })} />
      <p className={panelHint}>Both off by default. Strikes = a bolt comes down onto the outline with a flash; Hot spot = a part of the bolt heats up, wider and with more branches.</p>
      {(v.strikes || v.hotSpot) && <TriggerPick label="Lightning trigger" value={v.trigger} every={v.every} onChange={(trigger) => set({ trigger })} onEvery={(every) => set({ every })} />}
      <Advanced testId="op2-lt-advanced">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Bolt width" value={v.thickness} min={LR.thickness[0]} max={LR.thickness[1]} step={0.05} digits={2} onChange={(thickness) => set({ thickness })} />
          <PSlider label="Noise size" value={v.size} min={LR.size[0]} max={LR.size[1]} step={0.05} digits={2} onChange={(size) => set({ size })} />
          <PSlider label="Bolt scale" value={v.scale} min={LR.scale[0]} max={LR.scale[1]} step={5} unit="%" onChange={(scale) => set({ scale })} />
          <PSlider label="Bolt spread" value={v.spread} min={LR.spread[0]} max={LR.spread[1]} step={0.05} digits={2} onChange={(spread) => set({ spread })} />
          <PSlider label="Offset out / in" value={v.xOffset} min={LR.xOffset[0]} max={LR.xOffset[1]} step={0.05} digits={2} onChange={(xOffset) => set({ xOffset })} />
          <PSlider label="Turn round" value={v.angle} min={LR.angle[0]} max={LR.angle[1]} step={5} unit="°" onChange={(angle) => set({ angle })} />
          <PSlider label="Fade" value={v.fade} min={LR.fade[0]} max={LR.fade[1]} step={0.05} digits={2} onChange={(fade) => set({ fade })} />
          <PSlider label="Lightning opacity" value={v.opacity} min={LR.opacity[0]} max={LR.opacity[1]} step={0.05} digits={2} onChange={(opacity) => set({ opacity })} />
          {v.hotSpot && <PSlider label="Hot spot strength" value={v.hotStrength} min={LR.hotStrength[0]} max={LR.hotStrength[1]} step={0.05} digits={2} onChange={(hotStrength) => set({ hotStrength })} />}
        </div>
        <PToggle label="Sweep in when it appears" checked={v.intro} onChange={(intro) => set({ intro })} />
        <PToggle label="Freeze the bolts" checked={v.paused} onChange={(paused) => set({ paused })} />
        <span className={capCls}>Preview quality</span>
        <PSeg<BoltQuality> label="Lightning preview quality" value={v.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange({ ...LIGHTNING_DEFAULTS, on: v.on, targets: v.targets })}>
          Reset Lightning settings
        </button>
        <p className={panelHint}>
          Flickering bolts crawl along the outline of each picked element, with branches forking outward. Bolt scale sets how big the bolts' zig-zags are (100 % = a quarter of the element); Distance keeps their big swings close. Offset moves them out (+) or in (−); Turn moves the pattern round the outline. Drawn on the GPU (a simpler version without GPU support); the export always renders at full quality.
        </p>
      </Advanced>
    </>
  );
}
