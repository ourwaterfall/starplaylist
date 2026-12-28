import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { patchActiveStyle, presetDefaults } from './styleSettings';
import { effectIsOn, effectPatch, effectsFor, readPath, resetStyleLook, resetStyleLookPatch, setEffect, writePath, type EffectMemory } from './styleEffects';
import { sanitizeProjectForCloud } from './lyrics';

const ids = ANIMATION_STYLES.map((p) => p.id as LyricAnimationStyle);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every value a renderer reads for the parts of every switch (nested fields filled in). */
function effectValues(style: LyricStyleConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const e of effectsFor(style.animationStyle)) for (const p of e.parts) out[p.path] = readPath(style, p.path);
  return out;
}

test('every style has an Effects list, every switch reads a real setting', () => {
  for (const id of ids) {
    const list = effectsFor(id);
    assert.ok(list.length >= 5, `${id} has ${list.length} switches`);
    assert.equal(new Set(list.map((e) => e.id)).size, list.length, `${id} switch ids unique`);
    const d = presetDefaults(id);
    for (const e of list) {
      assert.ok(e.label && e.hint && e.hint.length < 80, `${id}/${e.id} label + short hint`);
      for (const p of e.parts) {
        const ref = readPath(d, p.path);
        assert.notEqual(ref, undefined, `${id}/${p.path} exists`);
        assert.equal(typeof ref, typeof p.off, `${id}/${p.path} off value has the setting's type`);
        if (same(ref, p.off)) assert.ok(p.on !== undefined && !same(p.on, p.off), `${id}/${p.path} needs an on value`);
      }
    }
  }
});

test('defaults are unchanged: off then on (no memory) gives back the reference look exactly', () => {
  for (const id of ids) {
    const d = presetDefaults(id);
    for (const e of effectsFor(id)) {
      const mem: EffectMemory = new Map();
      const off = setEffect(d, e, false, mem);
      assert.equal(effectIsOn(off, e), false, `${id}/${e.id} off`);
      const on = setEffect(off, e, true, mem);
      assert.equal(effectIsOn(on, e), true, `${id}/${e.id} on`);
      if (effectIsOn(d, e)) {
        assert.deepEqual(effectValues(on), effectValues(d), `${id}/${e.id} round trip = reference`);
        // nothing else moved
        for (const k of Object.keys(d) as Array<keyof LyricStyleConfig>) {
          if (typeof d[k] !== 'object') assert.equal(on[k], d[k], `${id}/${e.id} top-level ${String(k)}`);
        }
      }
      // a fresh switch with no memory on a style where it is off in the reference uses its "on" value
      if (!effectIsOn(d, e)) for (const p of e.parts) assert.ok(same(readPath(on, p.path), p.on), `${id}/${e.id} on value`);
    }
  }
});

test("off then on restores the user's last value", () => {
  for (const id of ids) {
    const d = presetDefaults(id);
    for (const e of effectsFor(id)) {
      const p = e.parts[0];
      const ref = readPath(d, p.path);
      if (typeof ref !== 'number') continue;
      const base = same(ref, p.off) ? (p.on as number) : ref;
      const custom = Math.round(base * 0.5 * 100) / 100 || 1;
      if (custom === base) continue;
      const mem: EffectMemory = new Map();
      const edited = writePath(d, p.path, custom);
      const back = setEffect(setEffect(edited, e, false, mem), e, true, mem);
      assert.equal(readPath(back, p.path), custom, `${id}/${e.id}`);
    }
  }
});

test('effect patches go through patchActiveStyle and only touch the active style', () => {
  const project = { style: presetDefaults('evxlyrics-v1'), styleSettings: { 'kenn-v1': presetDefaults('kenn-v1') } } as Pick<LyricProject, 'style' | 'styleSettings'>;
  const tilt = effectsFor('evxlyrics-v1').find((e) => e.id === 'tilt')!;
  const next = patchActiveStyle(project, effectPatch(project.style, tilt, false, new Map()));
  assert.equal(readPath(next.style, 'evx.tilt'), 0);
  assert.equal(next.styleSettings, project.styleSettings);
  assert.deepEqual(Object.keys(effectPatch(project.style, tilt, false, new Map())), ['evx']);
});

/** Turn every switch to the opposite of its reference and add the user's own content. */
function messUp(id: LyricAnimationStyle): LyricStyleConfig {
  let s = presetDefaults(id);
  for (const e of effectsFor(id)) s = setEffect(s, e, !effectIsOn(s, e), new Map());
  s = { ...s, activeColor: '#123456', solidColor: '#654321', fontFamily: 'Syne', normalTextSize: 99, watermarkText: '@me', backgroundPhotoIds: ['p1', 'p2'], customFontFamily: 'MyUpload', blurProfanity: false };
  const nested: Record<string, Record<string, unknown>> = {
    evx: { wmText: '@evx', seed: 77, palette: 'custom' },
    natlus: { wmText: '@nat', textSize: 150 },
    kenn: { wmText: '@k', giantWords: 'love', scriptWords: 'baby', textSize: 140 },
    primo: { wmText: '@p', stickerTop: 'TOP', cdImageId: 'cd1', textSize: 120 },
    thunder1: { wmText: '@t', stickerText: 'hi', cdImageId: 'cd2', clips: [{ id: 'c1', kind: 'video', name: 'a', dur: 3 }], textSize: 100 },
    thunder2: { wmText: '@t2', customFont: 'Up', clips: [{ id: 'c2', kind: 'video', name: 'b', dur: 4 }], textSize: 130 },
    riri3: { wmText: '@r3', bgMediaId: 'm1', bgMediaKind: 'video', bgMediaName: 'v.mp4', font: 'custom:Up', textSize: 120 },
    ourplaylist2: { wmText: '@o2', lineSize: 130 },
    ourplaylist: { clips: [{ id: 'c3', kind: 'video', name: 'c', dur: 5 }], cutPoints: [1, 2], textSize: 140 },
    riri: { cdImageId: 'cd3', spinRpm: 9 },
    ilhamFx: { bgMediaId: 'm2', bgMediaKind: 'gif', bgMediaName: 'x.gif', glow: 12 },
  };
  for (const [k, v] of Object.entries(nested)) {
    const cur = (s as unknown as Record<string, unknown>)[k];
    if (cur && typeof cur === 'object') (s as unknown as Record<string, unknown>)[k] = { ...(cur as object), ...v };
  }
  return s;
}

test('Reset all effects: reference look back, user content kept', () => {
  for (const id of ids) {
    const d = presetDefaults(id);
    // default look: reset is a no-op (render input identical)
    assert.deepEqual(resetStyleLook(d), d, `${id} reset of defaults`);
    const messy = messUp(id);
    const r = resetStyleLook(messy);
    // every switch is back at the reference
    assert.deepEqual(effectValues(r), effectValues(d), `${id} switches back to reference`);
    // look reset
    assert.equal(r.activeColor, d.activeColor, `${id} colour`);
    assert.equal(r.fontFamily, d.fontFamily, `${id} font`);
    assert.equal(r.normalTextSize, d.normalTextSize, `${id} size`);
    // user content kept
    assert.equal(r.watermarkText, '@me');
    assert.deepEqual(r.backgroundPhotoIds, ['p1', 'p2']);
    assert.equal(r.customFontFamily, 'MyUpload');
    assert.equal(r.blurProfanity, false);
    const m = messy as unknown as Record<string, Record<string, unknown> | undefined>;
    const rr = r as unknown as Record<string, Record<string, unknown> | undefined>;
    if (m.evx) assert.equal(rr.evx?.wmText, '@evx');
    if (id === 'evxlyrics-v1') assert.deepEqual(rr.evx, { ...d.evx, wmText: '@evx' });
    if (id === 'kenn-v1') assert.deepEqual(rr.kenn, { ...d.kenn, wmText: '@k', giantWords: 'love', scriptWords: 'baby' });
    if (id === 'primo-v1') assert.deepEqual(rr.primo, { ...d.primo, wmText: '@p', stickerTop: 'TOP', cdImageId: 'cd1' });
    if (id === 'thunderclouds-v1') assert.equal((rr.thunder1?.clips as unknown[]).length, 1);
    if (id === 'thunderclouds-v2') assert.deepEqual([rr.thunder2?.customFont, (rr.thunder2?.clips as unknown[]).length], ['Up', 1]);
    if (id === 'riri-v3') assert.deepEqual([rr.riri3?.font, rr.riri3?.bgMediaId, rr.riri3?.textSize], ['custom:Up', 'm1', undefined]);
    if (id === 'ourplaylist-v1') assert.deepEqual([(rr.ourplaylist?.clips as unknown[]).length, rr.ourplaylist?.cutPoints], [1, [1, 2]]);
    if (id === 'riri-v1') assert.deepEqual([rr.riri?.cdImageId, rr.riri?.spinRpm], ['cd3', d.riri?.spinRpm]);
    if (m.ilhamFx) assert.equal(rr.ilhamFx?.bgMediaId, 'm2');

    // through the app's patch path: same result once keys cleared to undefined are dropped
    const project = { style: messy, styleSettings: {} } as Pick<LyricProject, 'style' | 'styleSettings'>;
    const applied = patchActiveStyle(project, resetStyleLookPatch(messy)).style;
    const clean = JSON.parse(JSON.stringify(applied));
    assert.deepEqual(clean, JSON.parse(JSON.stringify(r)), `${id} patch path`);

    // Firestore: nothing new at the top level, cap kept
    const full = { id: 'p1', ownerId: 'u', title: 't', artist: 'a', language: 'en', durationSec: 10, sourceType: 'demo', aspectRatio: '16:9', timingOffsetMs: 0, lyrics: [], waveformPeaks: [], createdAt: 1, updatedAt: 1, style: applied, styleSettings: {} } as unknown as LyricProject;
    const cloud = sanitizeProjectForCloud(full, 'u') as { style: Record<string, unknown> };
    assert.ok(Object.keys(cloud.style).length <= 80, `${id} ${Object.keys(cloud.style).length} keys`);
  }
});

test('switches add no top-level keys beyond the style defaults + shared deepGlow / finisher / raindrops / galaxy / ilhamFx (ilham v1 panel already writes it)', () => {
  for (const id of ids) {
    const d = presetDefaults(id);
    let s = d;
    for (const e of effectsFor(id)) s = setEffect(s, e, !effectIsOn(s, e), new Map());
    const extra = Object.keys(s).filter((k) => !(k in d));
    assert.ok(extra.every((k) => k === 'deepGlow' || k === 'finisher' || k === 'raindrops' || k === 'galaxy' || k === 'ilhamFx'), `${id}: ${extra.join(',')}`);
  }
});
