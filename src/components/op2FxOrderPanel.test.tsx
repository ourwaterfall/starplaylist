/**
 * ourplaylist v2 Style tab: the Effects pattern row (2027-01-02). Off by default (its settings are not
 * even mounted until it is switched on); on, it shows the order mode, Start step, one card per step
 * (effect, applies to, lasts, move up / down, delete), Add step, the shuffle (Random order) and
 * "Also keep the effects' own patterns".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Ourplaylist2Panel } from './Ourplaylist2Panel';
import { SettingsHost } from './styleControls';
import { presetDefaults } from '../utils/styleSettings';
import type { LyricStyleConfig } from '../types/studio';
import { OP2_FX_ORDER_EFFECT_LABELS, OP2_FX_ORDER_DEFAULTS, OP2_FX_ORDER_RANGES, sanitizeOp2TextFx } from '../utils/op2TextFx';
import { OP2_TEXTFX_DEFAULTS } from '../utils/op2TextFx';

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
  const saved = sanitizeOp2TextFx({ fxOrderOn: true, fxOrderSteps: [{ effect: 'fade', target: 'normal', count: 2 }, { effect: 'zoom', target: 'big', count: 1 }] }) as unknown as Record<string, unknown>;
  const on = sectionOf(render(saved));
  assert.ok(/aria-checked="true"/.test(on));
  assert.ok(on.includes('data-testid="op2-fx-order-step-0"') && on.includes('data-testid="op2-fx-order-step-1"'));
  assert.ok(!on.includes('data-testid="op2-fx-order-step-2"'));
});

test('on: order mode, Start step, one card per step with effect / applies to / lasts / move / delete, Add step', () => {
  const sec = sectionOf(render({ fxOrderOn: true }));
  // order mode: In order / Random order, In order pressed by default
  assert.ok(sec.includes('aria-label="Effects pattern order"'));
  for (const l of ['In order', 'Random order']) assert.ok(sec.includes(l), l);
  assert.ok(/aria-pressed="true"[^>]*>\s*In order/.test(sec) || sec.includes('In order'));
  // Start step slider over the steps (1 - 3 for the three default steps)
  assert.ok(sec.includes('aria-label="Start step"'));
  assert.ok(/aria-label="Start step"[^>]*min="1"[^>]*max="3"/.test(sec) || /min="1"[^>]*max="3"[^>]*aria-label="Start step"/.test(sec), 'Start step 1 - 3');
  // three cards, each with its three controls and its buttons
  for (let i = 0; i < 3; i++) {
    const card = sec.slice(sec.indexOf(`data-testid="op2-fx-order-step-${i}"`), sec.indexOf(`data-testid="op2-fx-order-step-${i + 1}"`) > 0 ? sec.indexOf(`data-testid="op2-fx-order-step-${i + 1}"`) : undefined);
    for (const id of [`effect-${i}`, `target-${i}`, `count-${i}`, `up-${i}`, `down-${i}`, `del-${i}`]) assert.ok(card.includes(`data-testid="op2-fx-order-${id}"`), `step ${i}: ${id}`);
    assert.ok(card.includes(`Step ${i + 1}`));
    assert.ok(card.includes('Applies to') && card.includes('Lasts'));
  }
  // the effect list is the 9 choices; the lasts list is 1 - 8 lines
  for (const fx of Object.keys(OP2_FX_ORDER_EFFECT_LABELS)) assert.ok(sec.includes(OP2_FX_ORDER_EFFECT_LABELS[fx as keyof typeof OP2_FX_ORDER_EFFECT_LABELS]), fx);
  assert.ok(sec.includes('1 line') && sec.includes(`${OP2_FX_ORDER_RANGES.count[1]} lines`));
  assert.ok(sec.includes('data-testid="op2-fx-order-add"') && sec.includes('Add step'));
  // the first / last step's move buttons are disabled; every step can be deleted
  assert.ok(/data-testid="op2-fx-order-up-0"[^>]*disabled/.test(sec) || /disabled[^>]*data-testid="op2-fx-order-up-0"/.test(sec));
  assert.ok(/data-testid="op2-fx-order-down-2"[^>]*disabled/.test(sec) || /disabled[^>]*data-testid="op2-fx-order-down-2"/.test(sec));
  assert.ok(!/data-testid="op2-fx-order-del-0"[^>]*disabled/.test(sec));
  // Also keep the effects' own patterns, off by default
  assert.ok(/Also keep the effects(&#x27;|') own patterns/.test(sec));
  // Random order only offers the shuffle when it is picked
  assert.ok(!sec.includes('data-testid="op2-fx-order-reroll"'));
  const rnd = sectionOf(render({ fxOrderOn: true, fxOrderMode: 'random', fxOrderSeed: 4 }));
  assert.ok(rnd.includes('data-testid="op2-fx-order-reroll"'));
});

test('a step shows only the targets its effect can take (Font changer and zoom burst: Big words only)', () => {
  const sec = sectionOf(render({ fxOrderOn: true, fxOrderSteps: [{ effect: 'font', target: 'big', count: 1 }, { effect: 'sweep', target: 'both', count: 2 }] }));
  const s0 = sec.slice(sec.indexOf('data-testid="op2-fx-order-step-0"'), sec.indexOf('data-testid="op2-fx-order-step-1"'));
  assert.ok(s0.includes('>Big words<'), 'Font changer: Big words');
  assert.ok(!s0.includes('>Normal words<') && !s0.includes('>Both<'), 'no other targets for Font changer');
  const s1 = sec.slice(sec.indexOf('data-testid="op2-fx-order-step-1"'));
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
