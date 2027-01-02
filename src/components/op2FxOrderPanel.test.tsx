/**
 * ourplaylist v2 Style tab: the Effects pattern row (2027-01-02, reworked). Off by default (its settings
 * are not even mounted until it is switched on). On: order mode, Start step chips, one card per step with
 * a live preview, the effect name, its target and length, move / delete; tapping a card opens the effect
 * picker, which only offers Plain and the effects switched on in the Effects list (each with its preview).
 * A step whose effect is switched off stays listed, is marked amber and does not run until it is turned on.
 * At most 6 steps. Add step picks the next switched-on effect not yet used.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FxOrderSteps, Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import type { LyricStyleConfig } from '../types/studio';
import { OP2_FX_ORDER_DEFAULTS, OP2_FX_ORDER_EFFECT_LABELS, OP2_FX_ORDER_RANGES, OP2_TEXTFX_DEFAULTS, sanitizeOp2TextFx } from '../utils/op2TextFx';
import { op2FxOrderChoices, type Op2FxOrderEffect, type Op2FxOrderStep } from '../utils/op2FxOrder';
import { op2EffectPreview, type Op2EffectId } from '../utils/op2Preview';
import { op2ThumbRenderer, type Op2ThumbRender } from '../utils/op2PreviewThumb';
import { ourplaylist2Settings } from '../utils/ourplaylist2Style';

const ALL_ON = { sweepOn: true, spacingOn: true, fontRandOn: true, fadeOn: true, ghostOn: true, irisOn: true, zoomOn: true, bandOn: true };

const render = (op2: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SettingsHost scope="ourplaylist-v2">
      <Ourplaylist2Panel style={{ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: op2 } as unknown as LyricStyleConfig} onUpdateStyle={() => undefined} aspectRatio="9:16" />
    </SettingsHost>
  );
const sectionOf = (html: string) => {
  const at = html.indexOf('data-testid="op2-fx-order"');
  assert.ok(at >= 0, 'the Effects pattern section is in the Style tab');
  return html.slice(at, html.indexOf('data-testid="op2-effects"', at));
};
const cardOf = (sec: string, i: number) => {
  const at = sec.indexOf(`data-testid="op2-fx-order-step-${i}"`);
  assert.ok(at >= 0, `step ${i} card`);
  const next = sec.indexOf(`data-testid="op2-fx-order-step-${i + 1}"`, at);
  return sec.slice(at, next > 0 ? next : undefined);
};
const fxIds = Object.keys(OP2_FX_ORDER_EFFECT_LABELS).filter((k) => k !== 'none') as Array<Exclude<Op2FxOrderEffect, 'none'>>;
/** The opening tag of the element carrying this data-testid. */
const tagOf = (html: string, testid: string) => {
  const at = html.indexOf(`data-testid="${testid}"`);
  assert.ok(at >= 0, testid);
  return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
};
/** One picker tile: from its <button> to the next one. */
const tileOf = (picker: string, testid: string) => {
  const at = picker.indexOf(`data-testid="${testid}"`);
  assert.ok(at >= 0, testid);
  const s = picker.lastIndexOf('<button', at);
  const next = picker.indexOf('<button', at + 1);
  return picker.slice(s, next > 0 ? next : undefined);
};

/** The real previews the panel draws (the same thumbnails as the Effects list). */
const style = { ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2' } as unknown as LyricStyleConfig;
const cur = ourplaylist2Settings(style);
const thumbs = Object.fromEntries(fxIds.map((id) => [id, op2ThumbRenderer(style, op2EffectPreview(id as Op2EffectId, cur), id as Op2EffectId, cur.lineSize)])) as Record<Exclude<Op2FxOrderEffect, 'none'>, Op2ThumbRender>;
const stepsHtml = (p: { steps: Op2FxOrderStep[]; choices: Op2FxOrderEffect[]; openStep?: number }) =>
  renderToStaticMarkup(<FxOrderSteps steps={p.steps} onChange={() => undefined} choices={p.choices} thumbs={thumbs} thumb={{ w: 36, h: 64 }} onEnable={() => undefined} openStep={p.openStep} />);

test('a new project: Effects pattern is off and its steps are not shown; a saved style keeps its steps', () => {
  const fresh = presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>;
  const sec = sectionOf(render(fresh));
  assert.ok(sec.includes('Effects pattern'));
  assert.ok(/aria-label="Effects pattern"[^>]*aria-checked="false"/.test(sec) || /aria-checked="false"[^>]*aria-label="Effects pattern"/.test(sec), 'switch off');
  assert.ok(!sec.includes('data-testid="op2-fx-order-step-0"'), 'no steps while off');
  assert.ok(!sec.includes('data-testid="op2-fx-order-add"'), 'no Add step while off');
  // the defaults the panel resets to are the module's defaults
  assert.equal(OP2_TEXTFX_DEFAULTS.fxOrderOn, false);
  assert.deepEqual(OP2_TEXTFX_DEFAULTS.fxOrderSteps, OP2_FX_ORDER_DEFAULTS.fxOrderSteps);
  // a saved style with the pattern on shows its own steps
  const saved = sanitizeOp2TextFx({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: [{ effect: 'fade', target: 'normal', count: 2 }, { effect: 'zoom', target: 'big', count: 1 }] }) as unknown as Record<string, unknown>;
  const on = sectionOf(render(saved));
  assert.ok(/aria-checked="true"/.test(on));
  assert.ok(on.includes('data-testid="op2-fx-order-step-0"') && on.includes('data-testid="op2-fx-order-step-1"'));
  assert.ok(!on.includes('data-testid="op2-fx-order-step-2"'));
});

test('on: order mode, Start step chips, one card per step with preview / name / target / lasts / move / delete, Add step', () => {
  const sec = sectionOf(render({ fxOrderOn: true, ...ALL_ON }));
  // order mode: In order / Random order
  assert.ok(sec.includes('aria-label="Effects pattern order"'));
  for (const l of ['In order', 'Random order']) assert.ok(sec.includes(l), l);
  // Start step: one chip per step, the first pressed
  assert.ok(sec.includes('data-testid="op2-fx-order-start"') && sec.includes('aria-label="Start step"'));
  for (let n = 1; n <= 3; n++) assert.ok(sec.includes(`data-testid="op2-fx-order-start-${n}"`) && sec.includes(`aria-label="Start at step ${n}"`), `start chip ${n}`);
  assert.ok(!sec.includes('data-testid="op2-fx-order-start-4"'));
  assert.ok(/data-testid="op2-fx-order-start-1"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="op2-fx-order-start-1"/.test(sec), 'starts at step 1');
  // three cards, each with its preview, name, target, length and buttons
  const defs = OP2_FX_ORDER_DEFAULTS.fxOrderSteps;
  for (let i = 0; i < 3; i++) {
    const card = cardOf(sec, i);
    for (const id of [`effect-${i}`, `target-${i}`, `count-${i}`, `up-${i}`, `down-${i}`, `del-${i}`]) assert.ok(card.includes(`data-testid="op2-fx-order-${id}"`), `step ${i}: ${id}`);
    assert.ok(card.includes(`Step ${i + 1}`));
    assert.ok(card.includes('Applies to') && card.includes('Lasts'));
    assert.ok(card.includes(OP2_FX_ORDER_EFFECT_LABELS[defs[i].effect]), `step ${i} name`);
    // the live preview: a canvas labelled with the effect, drawn by the same thumbnail as the Effects list
    assert.ok(card.includes(`<canvas`) && card.includes(`data-label="${OP2_FX_ORDER_EFFECT_LABELS[defs[i].effect]}"`), `step ${i} preview`);
    assert.ok(!card.includes('Switched off in Effects'), `step ${i} runs (its effect is on)`);
  }
  // all effects on: every card offers 1 - 8 lines, Add step and the count
  assert.ok(sec.includes('1 line') && sec.includes(`${OP2_FX_ORDER_RANGES.count[1]} lines`));
  assert.ok(sec.includes('data-testid="op2-fx-order-add"') && sec.includes('Add step'));
  assert.ok(sec.includes('data-testid="op2-fx-order-total"') && sec.includes(`3 of ${OP2_FX_ORDER_RANGES.stepsMax} steps`));
  assert.ok(!sec.includes('data-testid="op2-fx-order-max"'), 'not at the limit yet');
  // the first / last step's move buttons are disabled; every step can be deleted
  assert.ok(/\sdisabled(=|>|\s)/.test(tagOf(sec, 'op2-fx-order-up-0')), 'up disabled on step 1');
  assert.ok(!/\sdisabled(=|>|\s)/.test(tagOf(sec, 'op2-fx-order-up-1')));
  assert.ok(/\sdisabled(=|>|\s)/.test(tagOf(sec, 'op2-fx-order-down-2')), 'down disabled on the last step');
  assert.ok(!/\sdisabled(=|>|\s)/.test(tagOf(sec, 'op2-fx-order-del-0')), 'every step can be deleted');
  // Also keep the effects' own patterns, off by default
  assert.ok(/Also keep the effects(&#x27;|') own patterns/.test(sec));
  // Random order only offers the shuffle when it is picked
  assert.ok(!sec.includes('data-testid="op2-fx-order-reroll"'));
  const rnd = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderMode: 'random', fxOrderSeed: 4 }));
  assert.ok(rnd.includes('data-testid="op2-fx-order-reroll"'));
});

test('the effect picker offers only Plain and the effects switched on in Effects, each with its preview', () => {
  // only Line sweep and Big-word zoom burst are on
  const s = { sweepOn: true, spacingOn: false, fontRandOn: false, fadeOn: false, ghostOn: false, irisOn: false, zoomOn: true, bandOn: false };
  const choices = op2FxOrderChoices(s);
  assert.deepEqual(choices, ['none', 'sweep', 'zoom']);
  const steps: Op2FxOrderStep[] = [{ effect: 'sweep', target: 'normal', count: 1 }, { effect: 'ghost', target: 'normal', count: 1 }];
  const html = stepsHtml({ steps, choices, openStep: 0 });
  const picker = html.slice(html.indexOf('data-testid="op2-fx-order-picker-0"'), html.indexOf('data-testid="op2-fx-order-step-1"'));
  assert.ok(picker.includes('Switched on in Effects'));
  for (const fx of ['none', 'sweep', 'zoom']) assert.ok(picker.includes(`data-testid="op2-fx-order-pick-0-${fx}"`), `tile ${fx}`);
  for (const fx of ['spacing', 'font', 'fade', 'ghost', 'iris', 'band']) assert.ok(!picker.includes(`data-testid="op2-fx-order-pick-0-${fx}"`), `no tile ${fx}`);
  // tiles: Plain has no preview; the switched-on effects show their thumbnail and name
  const plain = tileOf(picker, 'op2-fx-order-pick-0-none');
  assert.ok(plain.includes('Plain') && !plain.includes('<canvas'), 'Plain tile, no preview');
  const sweep = tileOf(picker, 'op2-fx-order-pick-0-sweep');
  assert.ok(sweep.includes('Line sweep') && sweep.includes('data-label="Line sweep"'), 'sweep tile with its preview');
  assert.ok(/aria-pressed="true"/.test(sweep), 'the current effect is pressed');
  const zoom = tileOf(picker, 'op2-fx-order-pick-0-zoom');
  assert.ok(zoom.includes('Big-word zoom burst') && zoom.includes('data-label="Big-word zoom burst"'), 'zoom tile with its preview');
  assert.ok(/aria-pressed="false"/.test(zoom));
  // the other card's picker offers the same choices (not the switched-off Ghost big word it currently uses)
  const at1 = stepsHtml({ steps, choices, openStep: 1 });
  const picker1 = at1.slice(at1.indexOf('data-testid="op2-fx-order-picker-1"'));
  for (const fx of ['none', 'sweep', 'zoom']) assert.ok(picker1.includes(`data-testid="op2-fx-order-pick-1-${fx}"`), `tile ${fx}`);
  assert.ok(!picker1.includes('data-testid="op2-fx-order-pick-1-ghost"'), 'a switched-off effect cannot be picked');
  assert.ok(!picker1.includes('data-testid="op2-fx-order-pick-1-spacing"'));
  // with every effect on, all 9 tiles are there
  const all = stepsHtml({ steps, choices: op2FxOrderChoices(ALL_ON), openStep: 0 });
  for (const fx of ['none', ...fxIds]) assert.ok(all.includes(`data-testid="op2-fx-order-pick-0-${fx}"`), `all-on tile ${fx}`);
  for (const fx of fxIds) assert.ok(tileOf(all, `op2-fx-order-pick-0-${fx}`).includes(`data-label="${OP2_FX_ORDER_EFFECT_LABELS[fx]}"`), `all-on preview ${fx}`);
});

test('a step whose effect is switched off is marked and does not run until turned on (the pattern never turns an effect on itself)', () => {
  // only sweep and zoom on; the default steps use sweep, zoom and ghost
  const sec = sectionOf(render({ fxOrderOn: true, sweepOn: true, spacingOn: false, zoomOn: true, ghostOn: false, fontRandOn: false, fadeOn: false, irisOn: false, bandOn: false }));
  const c2 = cardOf(sec, 2);
  assert.ok(c2.includes('Switched off in Effects'), 'card 2 is marked');
  assert.ok(c2.includes(`data-testid="op2-fx-order-enable-2"`) && c2.includes('Turn on'));
  assert.ok(!cardOf(sec, 0).includes('Switched off in Effects') && !cardOf(sec, 1).includes('Switched off in Effects'));
  // the section notice names it and offers one tap to turn it on
  const note = sec.slice(sec.indexOf('data-testid="op2-fx-order-off-note"'));
  assert.ok(note.includes('data-testid="op2-fx-order-enable-all"') && note.includes('Turn it on'));
  assert.ok(note.includes(OP2_FX_ORDER_EFFECT_LABELS.ghost));
  // a step with Plain is never marked off
  const plain = stepsHtml({ steps: [{ effect: 'none', target: 'normal', count: 1 }], choices: op2FxOrderChoices({ sweepOn: true }) });
  assert.ok(!plain.includes('Switched off in Effects') && !plain.includes('<canvas'), 'Plain: no preview, no off note');
  // with every stepped effect on there is no notice at all
  const on = sectionOf(render({ fxOrderOn: true, ...ALL_ON }));
  assert.ok(!on.includes('data-testid="op2-fx-order-off-note"'));
});

test('at most 6 steps: Add step stops at 6, and a saved style with more is cut to 6', () => {
  assert.equal(OP2_FX_ORDER_RANGES.stepsMax, 6);
  const six: Op2FxOrderStep[] = Array.from({ length: 6 }, (_, i) => ({ effect: i % 2 ? 'zoom' : 'sweep', target: i % 2 ? 'big' : 'normal', count: 1 }) as Op2FxOrderStep);
  const full = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: six }));
  assert.ok(full.includes(`6 of 6 steps`));
  assert.ok(/\sdisabled(=|>|\s)/.test(tagOf(full, 'op2-fx-order-add')), 'Add step disabled at 6');
  assert.ok(full.includes('data-testid="op2-fx-order-max"'), 'the limit is explained');
  assert.ok(full.includes('data-testid="op2-fx-order-step-5"') && !full.includes('data-testid="op2-fx-order-step-6"'));
  const five = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: six.slice(0, 5) }));
  assert.ok(five.includes('5 of 6 steps') && !five.includes('data-testid="op2-fx-order-max"'));
  assert.ok(!/\sdisabled(=|>|\s)/.test(tagOf(five, 'op2-fx-order-add')), 'Add step still open at 5');
  // an older saved style with 8 steps still loads, cut to 6
  const eight: Op2FxOrderStep[] = Array.from({ length: 8 }, (_, i) => ({ effect: 'sweep', target: 'normal', count: 1 }) as Op2FxOrderStep);
  const cut = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: eight }));
  assert.ok(cut.includes('data-testid="op2-fx-order-step-5"') && !cut.includes('data-testid="op2-fx-order-step-6"'), 'clamped to 6 cards');
  assert.ok(cut.includes('6 of 6 steps'));
});

test('a step shows only the targets its effect can take (Font changer and zoom burst: Big words only)', () => {
  const sec = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: [{ effect: 'font', target: 'big', count: 1 }, { effect: 'sweep', target: 'both', count: 2 }] }));
  const s0 = cardOf(sec, 0);
  assert.ok(s0.includes('>Big words<'), 'Font changer: Big words');
  assert.ok(!s0.includes('>Normal words<') && !s0.includes('>Both<'), 'no other targets for Font changer');
  const s1 = cardOf(sec, 1);
  for (const l of ['Normal words', 'Big words', 'Both']) assert.ok(s1.includes(`>${l}<`), `sweep: ${l}`);
  assert.ok(/data-testid="op2-fx-order-count-1"[^>]*>[\s\S]*?<option value="2" selected="">2 lines/.test(s1) || s1.includes('2 lines'));
});

test('the reset button appears when anything differs from the defaults (and resets the whole feature)', () => {
  const off = sectionOf(render({ fxOrderOn: false }));
  assert.ok(!off.includes('data-testid="op2-fx-order-reset"'), 'defaults: no reset');
  const on = sectionOf(render({ fxOrderOn: true }));
  assert.ok(on.includes('data-testid="op2-fx-order-reset"'), 'on: reset shows');
  const tweaked = sectionOf(render({ fxOrderOn: false, fxOrderMode: 'random' }));
  assert.ok(tweaked.includes('data-testid="op2-fx-order-reset"'), 'a changed mode: reset shows');
});
