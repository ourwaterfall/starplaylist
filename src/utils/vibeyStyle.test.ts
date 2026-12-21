import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { presetDefaults, cloneStyle } from './styleSettings';
import { cleanStyleForCloudMap } from './lyrics';
import {
  VIBEY_DEFAULTS,
  VIBEY_PALETTES,
  buildVibeyPlan,
  vibeyActive,
  vibeyColors,
  vibeyDuplicateCombos,
  vibeyEase,
  vibeyLinesAt,
  vibeyPickHero,
  vibeyRevealRaw,
  vibeyRows,
  vibeySettings,
} from './vibeyStyle';
import type { LyricLine } from '../types/studio';

const line = (text: string, start: number, per = 0.3): LyricLine =>
  ({
    id: `l${start}`,
    text,
    start,
    end: start + text.split(' ').length * per,
    words: text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per })),
  }) as unknown as LyricLine;

test('vibey lyrics v1 is registered with its own settings, the fractal warp on, and 30+ distinct colour combos', () => {
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'vibeylyrics-v1'));
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'vibeylyrics-v1')));
  const d = presetDefaults('vibeylyrics-v1');
  assert.equal(d.animationStyle, 'vibeylyrics-v1');
  assert.equal(d.fractalWarpEnabled, true, 'the shared Fractal Warp is on by default');
  assert.ok((d.fractalWarpMagnitude ?? 0) > 0);
  assert.ok(VIBEY_PALETTES.length >= 30);
  assert.equal(new Set(VIBEY_PALETTES.map((p) => p.id)).size, VIBEY_PALETTES.length);
  assert.deepEqual(vibeyDuplicateCombos(), [], 'no look-alike combos (colorDedupe)');
  for (const p of VIBEY_PALETTES) for (const k of ['base', 'aura', 'aura2', 'text', 'accent'] as const) assert.match(p[k], /^#[0-9A-F]{6}$/, `${p.id}.${k}`);
  assert.equal(vibeyColors(vibeySettings(null)).base, VIBEY_PALETTES[0].base);
  const c = vibeyColors(vibeySettings({ vibey: { palette: 'custom', cBase: '#112233', cAccent: '#ff00aa' } }));
  assert.equal(c.base, '#112233');
  assert.equal(c.accent, '#FF00AA');
  assert.equal(vibeyColors(vibeySettings({ vibey: { palette: 'daydream' } })).light, true);
  assert.equal(vibeyColors(vibeySettings({ vibey: { palette: 'neon-tokyo' } })).light, false);
});

test('settings are clamped, old / bad values fall back, and they survive cloning and the cloud map', () => {
  const s = vibeySettings({ vibey: { palette: 'nope', textSize: 9999, grain: -5, reveal: 'zap', weight: 650, cText: 'red', heroHold: 0 } as never });
  assert.equal(s.palette, VIBEY_DEFAULTS.palette);
  assert.equal(s.textSize, 220);
  assert.equal(s.grain, 0);
  assert.equal(s.reveal, VIBEY_DEFAULTS.reveal);
  assert.equal(s.weight, 700);
  assert.equal(s.cText, VIBEY_DEFAULTS.cText);
  assert.equal(s.heroHold, 0.2);
  // a save from before any vibey knob existed reads as the defaults
  assert.deepEqual(vibeySettings({}), VIBEY_DEFAULTS);
  const style = { ...presetDefaults('vibeylyrics-v1'), vibey: { palette: 'aurora', heroScale: 240 } };
  const copy = cloneStyle(style);
  assert.notEqual(copy.vibey, style.vibey, 'deep-copied');
  assert.equal(vibeySettings(copy).palette, 'aurora');
  const cloud = cleanStyleForCloudMap(style) as typeof style;
  assert.equal(vibeySettings(cloud).heroScale, 240);
  assert.ok(Object.keys(cloud).length <= 80);
});

test('easings run 0 -> 1 and reveal / active timing follow the word timings', () => {
  for (const e of ['smooth', 'expo', 'back', 'sine', 'elastic', 'linear'] as const) {
    assert.ok(Math.abs(vibeyEase(e, 0)) < 1e-9, e);
    assert.ok(Math.abs(vibeyEase(e, 1) - 1) < 1e-9, e);
  }
  const s = { revealOn: true, revealMs: 500, revealLead: 100 };
  assert.equal(vibeyRevealRaw(2, 1.85, s), 0);
  assert.ok(vibeyRevealRaw(2, 1.95, s) > 0, 'starts a little before the word');
  assert.equal(vibeyRevealRaw(2, 2.5, s), 1);
  assert.equal(vibeyRevealRaw(2, 1.95, { ...s, revealOn: false }), 1, 'reveal off: words just appear');
  const w = { start: 1, end: 1.5 };
  assert.equal(vibeyActive(w, 0.5, 600), 0);
  assert.equal(vibeyActive(w, 1.3, 600), 1);
  assert.ok(vibeyActive(w, 1.8, 600) > 0 && vibeyActive(w, 1.8, 600) < 1, 'relaxes after');
  assert.equal(vibeyActive(w, 2.2, 600), 0);
});

test('hero words: held or shouted words always, one-word lines always, chance otherwise, none when off', () => {
  const base = { heroOn: true, heroChance: 0, heroHold: 0.7, seed: 1 };
  const held = [
    { text: 'hold', start: 0, end: 0.3 },
    { text: 'me', start: 0.3, end: 0.6 },
    { text: 'forever', start: 0.6, end: 1.6 },
  ];
  assert.equal(vibeyPickHero(held, base, 0), 2);
  const caps = [
    { text: 'hold', start: 0, end: 0.3 },
    { text: 'me', start: 0.3, end: 0.6 },
    { text: 'SLOWLY', start: 0.6, end: 0.9 },
    { text: 'tonight', start: 0.9, end: 1.2 },
  ];
  assert.equal(vibeyPickHero(caps, base, 0), 2);
  assert.equal(vibeyPickHero([{ text: 'stay', start: 0, end: 0.2 }], base, 0), 0);
  const plain = [
    { text: 'under', start: 0, end: 0.3 },
    { text: 'neon', start: 0.3, end: 0.6 },
    { text: 'skies', start: 0.6, end: 0.9 },
  ];
  assert.equal(vibeyPickHero(plain, base, 0), -1, 'chance 0');
  assert.ok(vibeyPickHero(plain, { ...base, heroChance: 100 }, 0) >= 0, 'chance 100');
  assert.equal(vibeyPickHero(held, { ...base, heroOn: false }, 0), -1);
});

test('plan: lines overlap only while one leaves, gaps hold then leave, repeats are counted', () => {
  const s = vibeySettings(null);
  const plan = buildVibeyPlan([line('under neon skies we fall', 1), line('under neon skies we fall', 3), line('far away', 12)], s, 20);
  assert.equal(plan.lines.length, 3);
  assert.equal(plan.lines[0].repeat, 0);
  assert.equal(plan.lines[1].repeat, 1);
  assert.equal(plan.lines[1].repeatOf, 0);
  assert.equal(plan.lines[2].repeat, 0);
  for (const l of plan.lines) {
    assert.ok(l.end > l.sungEnd && l.outStart >= l.sungEnd && l.outStart < l.end);
  }
  // the second line holds through the long gap for holdSec, then leaves well before the third
  assert.ok(plan.lines[1].end <= plan.lines[1].sungEnd + s.holdSec + s.outMs / 1000 + 1e-9);
  assert.ok(plan.lines[1].end < plan.lines[2].start);
  // at most two lines at once (outgoing + incoming); never more
  for (let t = 0; t < 20; t += 0.05) assert.ok(vibeyLinesAt(plan, t, 0.06).length <= 2, `t=${t}`);
  // something is on screen while a line is being sung
  for (let t = 1.05; t < 4.4; t += 0.05) assert.ok(vibeyLinesAt(plan, t, 0.06).length >= 1, `t=${t}`);
});

test('rows: the hero gets its own row, the rest wrap balanced within the width', () => {
  const widths = [100, 60, 80, 120, 90, 70];
  const rows = vibeyRows(widths, 3, true, 300, 10, 'balanced');
  const heroRow = rows.find((r) => r.some((it) => it.hero));
  assert.ok(heroRow && heroRow.length === 1 && heroRow[0].word === 3);
  assert.deepEqual(rows.flat().map((it) => it.word), [0, 1, 2, 3, 4, 5], 'word order kept');
  for (const r of rows) {
    const w = r.reduce((a, it, i) => a + widths[it.word] + (i ? 10 : 0), 0);
    assert.ok(w <= 300 || r.length === 1);
  }
  assert.equal(vibeyRows(widths, -1, true, 300, 10, 'single').length, 1, 'one-row layout');
  const wrapped = vibeyRows([80, 80, 80, 80, 80, 80], -1, true, 300, 10, 'balanced');
  assert.deepEqual(wrapped.map((r) => r.length), [3, 3], 'balanced, not 3 + 3 by accident of greed');
});
