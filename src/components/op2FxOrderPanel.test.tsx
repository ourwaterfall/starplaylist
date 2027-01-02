/**
 * ourplaylist v2 Style tab: the Effects pattern row (2027-01-02, v3 the same day). Off by default
 * (its settings are not even mounted until it is switched on). On: order mode, Start step chips, a
 * prominent "+ Add effect" button that opens the picker — Plain and the effects switched on in the
 * Effects list, each with its preview and its own one-tap Normal words / Big words / Both targets
 * (a one-kind effect shows the other target crossed out and names its rule) — and one compact card
 * per step: preview, effect name, inline target buttons, lasts, up / down and a clear ✕ Remove.
 * A step whose effect is switched off stays listed, is marked amber and does not run until it is
 * turned on. At most 6 steps.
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
const isDisabled = (html: string, testid: string) => /\sdisabled(=|>|\s)/.test(tagOf(html, testid));
/** One picker tile: from its outer <div> to the next tile. */
const tileOf = (picker: string, fx: string) => {
  const at = picker.indexOf(`data-testid="op2-fx-order-pick-${fx}"`);
  assert.ok(at >= 0, `tile ${fx}`);
  const s = picker.lastIndexOf('<div', at);
  const next = picker.indexOf('data-testid="op2-fx-order-pick-', at + 1);
  return picker.slice(s, next > 0 ? picker.lastIndexOf('<div', next) : undefined);
};

/** The real previews the panel draws (the same thumbnails as the Effects list). */
const style = { ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2' } as unknown as LyricStyleConfig;
const cur = ourplaylist2Settings(style);
const thumbs = Object.fromEntries(fxIds.map((id) => [id, op2ThumbRenderer(style, op2EffectPreview(id as Op2EffectId, cur), id as Op2EffectId, cur.lineSize)])) as Record<Exclude<Op2FxOrderEffect, 'none'>, Op2ThumbRender>;
const stepsHtml = (p: { steps: Op2FxOrderStep[]; choices: Op2FxOrderEffect[]; openAdd?: boolean }) =>
  renderToStaticMarkup(<FxOrderSteps steps={p.steps} onChange={() => undefined} choices={p.choices} thumbs={thumbs} thumb={{ w: 36, h: 64 }} onEnable={() => undefined} openAdd={p.openAdd} />);
/** The add-effect picker's markup. */
const pickerOf = (html: string) => {
  const at = html.indexOf('data-testid="op2-fx-order-picker"');
  assert.ok(at >= 0, 'the add-effect picker is open');
  return html.slice(at, html.indexOf('data-testid="op2-fx-order-step-0"', at) > 0 ? html.indexOf('data-testid="op2-fx-order-step-0"', at) : undefined);
};

test('a new project: Effects pattern is off and its steps are not shown; a saved style keeps its steps', () => {
  const fresh = presetDefaults('ourplaylist-v2').ourplaylist2 as Record<string, unknown>;
  const sec = sectionOf(render(fresh));
  assert.ok(sec.includes('Effects pattern'));
  assert.ok(/aria-label="Effects pattern"[^>]*aria-checked="false"/.test(sec) || /aria-checked="false"[^>]*aria-label="Effects pattern"/.test(sec), 'switch off');
  assert.ok(!sec.includes('data-testid="op2-fx-order-step-0"'), 'no steps while off');
  assert.ok(!sec.includes('data-testid="op2-fx-order-add"'), 'no Add effect while off');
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

test('on: order mode, Start step chips, a prominent Add effect button, one compact card per step with preview / name / inline target / lasts / move / ✕ Remove', () => {
  const sec = sectionOf(render({ fxOrderOn: true, ...ALL_ON }));
  // order mode: In order / Random order
  assert.ok(sec.includes('aria-label="Effects pattern order"'));
  for (const l of ['In order', 'Random order']) assert.ok(sec.includes(l), l);
  // Start step: one chip per step, the first pressed
  assert.ok(sec.includes('data-testid="op2-fx-order-start"') && sec.includes('aria-label="Start step"'));
  for (let n = 1; n <= 3; n++) assert.ok(sec.includes(`data-testid="op2-fx-order-start-${n}"`) && sec.includes(`aria-label="Start at step ${n}"`), `start chip ${n}`);
  assert.ok(!sec.includes('data-testid="op2-fx-order-start-4"'));
  assert.ok(/data-testid="op2-fx-order-start-1"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="op2-fx-order-start-1"/.test(sec), 'starts at step 1');
  // Add effect button at the top of the steps, the picker closed until it is tapped
  assert.ok(sec.includes('data-testid="op2-fx-order-add"') && sec.includes('Add effect'));
  assert.ok(/aria-expanded="false"/.test(tagOf(sec, 'op2-fx-order-add')), 'picker closed');
  assert.ok(!isDisabled(sec, 'op2-fx-order-add'));
  assert.ok(!sec.includes('data-testid="op2-fx-order-picker"'), 'no picker until Add effect is tapped');
  // three cards, each with its preview, name, target buttons, length and buttons
  const defs = OP2_FX_ORDER_DEFAULTS.fxOrderSteps;
  for (let i = 0; i < 3; i++) {
    const card = cardOf(sec, i);
    const targetId = `target-${i}-${defs[i].target}`;
    for (const id of [targetId, `count-${i}`, `up-${i}`, `down-${i}`, `del-${i}`]) assert.ok(card.includes(`data-testid="op2-fx-order-${id}"`), `step ${i}: ${id}`);
    assert.ok(card.includes(`Step ${i + 1}`));
    assert.ok(card.includes(`aria-label="Step ${i + 1} applies to"`), 'target buttons grouped on the card');
    assert.ok(card.includes('Lasts'));
    assert.ok(card.includes(OP2_FX_ORDER_EFFECT_LABELS[defs[i].effect]), `step ${i} name`);
    // the live preview: a canvas labelled with the effect, drawn by the same thumbnail as the Effects list
    assert.ok(card.includes(`<canvas`) && card.includes(`data-label="${OP2_FX_ORDER_EFFECT_LABELS[defs[i].effect]}"`), `step ${i} preview`);
    // the clear remove button says Remove and carries the ✕ icon
    const del = tagOf(card, `op2-fx-order-del-${i}`);
    assert.ok(/aria-label="Remove step \d"/.test(del), 'remove is labelled');
    assert.ok(card.includes('>Remove<'), 'the Remove text shows');
    assert.ok(!card.includes('Switched off in Effects'), `step ${i} runs (its effect is on)`);
  }
  // default targets are pressed inline: step 1 sweep -> Normal words, step 2 zoom -> Big words, step 3 ghost -> Normal words
  assert.ok(/aria-pressed="true"/.test(tagOf(cardOf(sec, 0), 'op2-fx-order-target-0-normal')));
  assert.ok(/aria-pressed="true"/.test(tagOf(cardOf(sec, 1), 'op2-fx-order-target-1-big')));
  assert.ok(/aria-pressed="true"/.test(tagOf(cardOf(sec, 2), 'op2-fx-order-target-2-normal')));
  // all effects on: every card offers 1 - 8 lines, the count reads 3 of 6
  assert.ok(sec.includes('1 line') && sec.includes(`${OP2_FX_ORDER_RANGES.count[1]} lines`));
  assert.ok(sec.includes('data-testid="op2-fx-order-total"') && sec.includes(`3 of ${OP2_FX_ORDER_RANGES.stepsMax} steps`));
  assert.ok(!sec.includes('data-testid="op2-fx-order-max"'), 'not at the limit yet');
  // the first / last step's move buttons are disabled; every step can be removed
  assert.ok(isDisabled(sec, 'op2-fx-order-up-0'), 'up disabled on step 1');
  assert.ok(!isDisabled(sec, 'op2-fx-order-up-1'));
  assert.ok(isDisabled(sec, 'op2-fx-order-down-2'), 'down disabled on the last step');
  assert.ok(!isDisabled(sec, 'op2-fx-order-del-0'), 'every step can be removed');
  // Also keep the effects' own patterns, off by default
  assert.ok(/Also keep the effects(&#x27;|') own patterns/.test(sec));
  // Random order only offers the shuffle when it is picked
  assert.ok(!sec.includes('data-testid="op2-fx-order-reroll"'));
  const rnd = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderMode: 'random', fxOrderSeed: 4 }));
  assert.ok(rnd.includes('data-testid="op2-fx-order-reroll"'));
});

test('the picker offers only Plain and the effects switched on in Effects, each with its preview and one-tap Normal words / Big words / Both targets', () => {
  // only Line sweep and Big-word zoom burst are on
  const s = { sweepOn: true, spacingOn: false, fontRandOn: false, fadeOn: false, ghostOn: false, irisOn: false, zoomOn: true, bandOn: false };
  const choices = op2FxOrderChoices(s);
  assert.deepEqual(choices, ['none', 'sweep', 'zoom']);
  const steps: Op2FxOrderStep[] = [{ effect: 'sweep', target: 'normal', count: 1 }, { effect: 'ghost', target: 'normal', count: 1 }];
  const html = stepsHtml({ steps, choices, openAdd: true });
  assert.ok(/aria-expanded="true"/.test(tagOf(html, 'op2-fx-order-add')), 'the button shows the picker is open');
  const picker = pickerOf(html);
  assert.ok(picker.includes('Add an effect') && picker.includes('Normal words or Big words'));
  assert.ok(picker.includes('data-testid="op2-fx-order-add-done"') && picker.includes('Done'), 'Done closes the picker');
  for (const fx of ['none', 'sweep', 'zoom']) assert.ok(picker.includes(`data-testid="op2-fx-order-pick-${fx}"`), `tile ${fx}`);
  for (const fx of ['spacing', 'font', 'fade', 'ghost', 'iris', 'band']) assert.ok(!picker.includes(`data-testid="op2-fx-order-pick-${fx}"`), `no tile ${fx}`);
  // Plain: no preview; one-tap targets Normal words, Big words, Both
  const plain = tileOf(picker, 'none');
  assert.ok(plain.includes('Plain') && !plain.includes('<canvas'), 'Plain tile, no preview');
  for (const k of ['normal', 'big', 'both']) {
    assert.ok(plain.includes(`data-testid="op2-fx-order-add-none-${k}"`), `Plain target ${k}`);
    assert.ok(!isDisabled(plain, `op2-fx-order-add-none-${k}`), `Plain target ${k} tappable`);
  }
  // Line sweep: its preview, and all three targets tappable
  const sweep = tileOf(picker, 'sweep');
  assert.ok(sweep.includes('Line sweep') && sweep.includes('data-label="Line sweep"'), 'sweep tile with its preview');
  for (const k of ['normal', 'big', 'both']) assert.ok(sweep.includes(`data-testid="op2-fx-order-add-sweep-${k}"`) && !isDisabled(sweep, `op2-fx-order-add-sweep-${k}`), `sweep target ${k}`);
  // Big-word zoom burst: only big words; Normal words is shown crossed out with the rule, and no Both
  const zoom = tileOf(picker, 'zoom');
  assert.ok(zoom.includes('Big-word zoom burst') && zoom.includes('data-label="Big-word zoom burst"'), 'zoom tile with its preview');
  assert.ok(zoom.includes('data-testid="op2-fx-order-add-zoom-big"') && !isDisabled(zoom, 'op2-fx-order-add-zoom-big'));
  assert.ok(zoom.includes('data-testid="op2-fx-order-add-zoom-normal"') && isDisabled(zoom, 'op2-fx-order-add-zoom-normal'), 'Normal words shown, disabled');
  assert.ok(zoom.includes('Big words only'), 'the one-kind rule is visible');
  assert.ok(!zoom.includes('data-testid="op2-fx-order-add-zoom-both"'), 'no Both for a big-only effect');
  // with every effect on, all 9 tiles are there and every effect offers each kind it can run on
  const all = stepsHtml({ steps, choices: op2FxOrderChoices(ALL_ON), openAdd: true });
  const allPicker = pickerOf(all);
  for (const fx of ['none', ...fxIds]) assert.ok(allPicker.includes(`data-testid="op2-fx-order-pick-${fx}"`), `all-on tile ${fx}`);
  for (const fx of fxIds) assert.ok(tileOf(allPicker, fx).includes(`data-label="${OP2_FX_ORDER_EFFECT_LABELS[fx]}"`), `all-on preview ${fx}`);
  const rules: Array<[Exclude<Op2FxOrderEffect, 'none'>, boolean, boolean, boolean]> = [
    // effect, normal, big, both
    ['sweep', true, true, true],
    ['spacing', true, true, true],
    ['font', false, true, false],
    ['fade', true, false, false],
    ['ghost', true, false, false],
    ['iris', true, true, true],
    ['zoom', false, true, false],
    ['band', true, true, true],
  ];
  for (const [fx, normal, big, both] of rules) {
    const tile = tileOf(allPicker, fx);
    assert.equal(tile.includes(`data-testid="op2-fx-order-add-${fx}-normal"`), true, `${fx} normal shown`);
    assert.equal(isDisabled(tile, `op2-fx-order-add-${fx}-normal`), !normal, `${fx} normal tappable`);
    assert.equal(tile.includes(`data-testid="op2-fx-order-add-${fx}-big"`), true, `${fx} big shown`);
    assert.equal(isDisabled(tile, `op2-fx-order-add-${fx}-big`), !big, `${fx} big tappable`);
    assert.equal(tile.includes(`data-testid="op2-fx-order-add-${fx}-both"`), both, `${fx} Both shown only where valid`);
    if (!both) assert.ok(tile.includes(big ? 'Big words only' : 'Normal words only'), `${fx} rule visible`);
  }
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

test('at most 6 steps: Add effect stops at 6 (and its picker stays closed), and a saved style with more is cut to 6', () => {
  assert.equal(OP2_FX_ORDER_RANGES.stepsMax, 6);
  const six: Op2FxOrderStep[] = Array.from({ length: 6 }, (_, i) => ({ effect: i % 2 ? 'zoom' : 'sweep', target: i % 2 ? 'big' : 'normal', count: 1 }) as Op2FxOrderStep);
  const full = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: six }));
  assert.ok(full.includes(`6 of 6 steps`));
  assert.ok(isDisabled(full, 'op2-fx-order-add'), 'Add effect disabled at 6');
  assert.ok(full.includes('data-testid="op2-fx-order-max"'), 'the limit is explained');
  assert.ok(full.includes('data-testid="op2-fx-order-step-5"') && !full.includes('data-testid="op2-fx-order-step-6"'));
  // even with the picker state open, a full list shows no picker to tap
  assert.ok(!stepsHtml({ steps: six, choices: op2FxOrderChoices(ALL_ON), openAdd: true }).includes('data-testid="op2-fx-order-picker"'));
  const five = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: six.slice(0, 5) }));
  assert.ok(five.includes('5 of 6 steps') && !five.includes('data-testid="op2-fx-order-max"'));
  assert.ok(!isDisabled(five, 'op2-fx-order-add'), 'Add effect still open at 5');
  // an older saved style with 8 steps still loads, cut to 6
  const eight: Op2FxOrderStep[] = Array.from({ length: 8 }, (_, i) => ({ effect: 'sweep', target: 'normal', count: 1 }) as Op2FxOrderStep);
  const cut = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: eight }));
  assert.ok(cut.includes('data-testid="op2-fx-order-step-5"') && !cut.includes('data-testid="op2-fx-order-step-6"'), 'clamped to 6 cards');
  assert.ok(cut.includes('6 of 6 steps'));
});

test('a step shows only the targets its effect can take inline (Font changer: Big words only; sweep: Normal words / Big words / Both)', () => {
  const sec = sectionOf(render({ fxOrderOn: true, ...ALL_ON, fxOrderSteps: [{ effect: 'font', target: 'big', count: 1 }, { effect: 'sweep', target: 'both', count: 2 }, { effect: 'ghost', target: 'normal', count: 1 }] }));
  const s0 = cardOf(sec, 0);
  assert.ok(s0.includes('data-testid="op2-fx-order-target-0-big"'), 'Font changer: Big words');
  assert.ok(!s0.includes('data-testid="op2-fx-order-target-0-normal"') && !s0.includes('data-testid="op2-fx-order-target-0-both"'), 'no other targets for Font changer');
  const s1 = cardOf(sec, 1);
  for (const k of ['normal', 'big', 'both']) assert.ok(s1.includes(`data-testid="op2-fx-order-target-1-${k}"`), `sweep: ${k}`);
  assert.ok(/aria-pressed="true"/.test(tagOf(s1, 'op2-fx-order-target-1-both')), 'Both is the current target');
  const s2 = cardOf(sec, 2);
  assert.ok(s2.includes('data-testid="op2-fx-order-target-2-normal"') && !s2.includes('data-testid="op2-fx-order-target-2-big"'), 'Ghost big word: Normal words only');
  assert.ok(s1.includes('2 lines'));
});

test('the reset button appears when anything differs from the defaults (and resets the whole feature)', () => {
  const off = sectionOf(render({ fxOrderOn: false }));
  assert.ok(!off.includes('data-testid="op2-fx-order-reset"'), 'defaults: no reset');
  const on = sectionOf(render({ fxOrderOn: true }));
  assert.ok(on.includes('data-testid="op2-fx-order-reset"'), 'on: reset shows');
  const tweaked = sectionOf(render({ fxOrderOn: false, fxOrderMode: 'random' }));
  assert.ok(tweaked.includes('data-testid="op2-fx-order-reset"'), 'a changed mode: reset shows');
});
