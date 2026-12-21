import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';
import {
  DHAN_DEFAULTS,
  DHAN_FLARE_FONTS,
  DHAN_PALETTES,
  DHAN_SANS_FONTS,
  DHAN_SOFT_FONTS,
  DHAN_SPEC,
  DHAN_VERSION,
  buildDhanPlan,
  dhanColors,
  dhanFace,
  dhanIsRepeat,
  dhanLetterPlay,
  dhanScreenAt,
  dhanSettings,
  dhanStarRadius,
} from './dhanStyle';
import type { LyricLine } from '../types/studio';

const line = (text: string, start: number, per = 0.3): LyricLine =>
  ({ id: `l${start}`, text, start, end: start + text.split(' ').length * per, words: text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per })) }) as unknown as LyricLine;

/** Words at given start times (the last word ends at `end`), as the reference clip sings them. */
const timed = (text: string, starts: number[], end: number): LyricLine => {
  const parts = text.split(' ');
  return { id: `t${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })) } as unknown as LyricLine;
};
const REFERENCE: LyricLine[] = [
  timed('dishes breaking', [0.5, 1.167], 2.05),
  timed('dishes breaking', [2.1, 2.933], 3.75),
  timed('dishes', [3.8], 4.12),
  timed("I'm breaking dishes up in here", [4.167, 4.367, 4.933, 5.5, 5.767, 6.067], 6.62),
  timed('all night', [6.69, 7.167], 8.45),
  timed("I ain't gon stop until", [8.62, 8.95, 9.15, 9.37, 9.72], 10.34),
  timed('i see police lights', [10.467, 10.667, 10.933, 11.533], 12.8),
  timed("i'mma fight a man tonight", [12.867, 13.4, 13.667, 13.933, 14.633], 15.15),
  timed("i'mma fight a man tonight", [15.2, 15.633, 16.03, 16.3, 16.867], 17.4),
  timed("i'mma fight a man", [17.433, 17.967, 18.267, 18.5], 19.4),
  timed('man', [19.467], 23.0),
];

test('dhan lyrics v1 is registered with its own settings and 30+ colour combos', () => {
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'dhanlyrics-v1'));
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'dhanlyrics-v1')));
  assert.equal(presetDefaults('dhanlyrics-v1').animationStyle, 'dhanlyrics-v1');
  assert.ok(DHAN_PALETTES.length >= 30);
  assert.equal(new Set(DHAN_PALETTES.map((p) => p.id)).size, DHAN_PALETTES.length);
  assert.deepEqual(dhanColors(dhanSettings(null)), { a: '#650000', b: '#170000' }, 'the reference reds by default');
  assert.deepEqual(dhanColors(dhanSettings({ dhan: { palette: 'custom', a: '#112233', b: '#000000' } })), { a: '#112233', b: '#000000' });
});

test('every setting has a default inside its own range, and the defaults are what an empty save reads as', () => {
  for (const [k, sp] of Object.entries(DHAN_SPEC)) {
    if (sp.k === 'n') assert.ok(sp.d >= sp.min && sp.d <= sp.max, k);
    if (sp.k === 'e') assert.ok(sp.opts.includes(sp.d), k);
  }
  assert.deepEqual(dhanSettings(null), DHAN_DEFAULTS);
  assert.deepEqual(dhanSettings({ dhan: { v: DHAN_VERSION } }), DHAN_DEFAULTS);
  assert.ok(Object.keys(DHAN_DEFAULTS).length > 90, 'a control for every effect');
});

test('the default plan lays the reference lyric out like the reference clip', () => {
  const plan = buildDhanPlan(REFERENCE, dhanSettings(null), 24.8);
  const kinds = REFERENCE.map((_, i) => plan.screens.find((x) => x.line === i)?.kind);
  assert.deepEqual(kinds, ['small', 'pair', 'band', 'scatter', 'giant', 'stack', 'bold', 'small', 'small', 'small', 'giant']);
  const at = (t: number) => plan.screens[dhanScreenAt(plan, t)];
  // colours: bright, dark pair + band, scatter alternating from bright, ALL bright / NIGHT dark, ...
  const bright = [0.6, 2.5, 3.9, 4.2, 4.5, 5.0, 6.7, 7.5, 9.0, 10.8, 11.0, 12.0, 14.0, 16.0, 18.0, 20.0].map((t) => at(t).bright);
  assert.deepEqual(bright, [true, false, false, true, false, true, true, false, true, false, false, true, false, true, false, true]);
  // the long word stretches in, the sung-again line is CAPS and flashes FIGHT and MAN, the third time is lower case
  assert.ok(at(1.2).stretch);
  assert.ok(at(15.3).upper && !at(14.0).upper && !at(18.0).upper);
  assert.deepEqual(plan.screens.filter((x) => x.flash).map((x) => x.words[x.word].text), ['fight', 'man']);
  // giant entries in the reference's order; the held last word is the hero to the end
  assert.deepEqual(plan.screens.filter((x) => x.kind === 'giant').map((x) => x.entry), ['zoomIn', 'drop', 'zoomIn', 'zoomOut', 'drop']);
  assert.ok(at(22).hero && at(24.7).hero);
  // the stack wipes into the dark colour, which holds until "i see"
  assert.equal(at(10.4).kind, 'blank');
  assert.equal(at(10.4).bright, false);
  // no holes while the song runs
  for (let t = 0.5; t < 24.8; t += 0.05) assert.ok(dhanScreenAt(plan, t) >= 0);
});

test('one-word lines go giant, long lines build small, a repeated line comes back in CAPS on the other colour', () => {
  const s = { ...dhanSettings(null), stack: 0, scatter: 0 };
  const plan = buildDhanPlan([line('night', 0.5), line("i'mma fight a man tonight", 2), line("i'mma fight a man tonight", 5)], s, 10);
  assert.equal(plan.screens[0].kind, 'giant');
  const small = plan.screens.filter((x) => x.kind === 'small');
  assert.equal(small.length, 10, 'one screen per word, both lines');
  const first = small.filter((x) => x.line === 1);
  const again = small.filter((x) => x.line === 2);
  assert.ok(first.every((x) => !x.upper) && again.every((x) => x.upper));
  assert.notEqual(first[0].bright, again[0].bright);
  // turning CAPS off keeps the line as written
  const off = buildDhanPlan([line("i'mma fight a man tonight", 2), line("i'mma fight a man tonight", 5)], { ...s, repeatCaps: false }, 10);
  assert.ok(off.screens.every((x) => !x.upper));
});

test('a repeat is the same line, or (prefix mode) one that starts the same with 3+ words', () => {
  assert.ok(dhanIsRepeat('a b c', 'a b c', false));
  assert.ok(dhanIsRepeat("i'mma fight a man", "i'mma fight a man tonight", true));
  assert.ok(!dhanIsRepeat("i'mma fight a man", "i'mma fight a man tonight", false));
  assert.ok(!dhanIsRepeat('all night', 'all day', true));
});

test('a held word plays with its letters: A, MAN, A, MA, A, A, A, AN (single letters swap the colours)', () => {
  const s = dhanSettings(null);
  const seq = [0.1, 0.5, 1.12, 1.4, 1.7, 2.0, 2.3, 2.6, 4.0].map((a) => {
    const p = dhanLetterPlay('MAN', a, s);
    return `${'MAN'.slice(p.from, p.to)}${p.flip ? '*' : ''}`;
  });
  assert.deepEqual(seq, ['A', 'MAN', 'A*', 'MA', 'A*', 'A', 'A*', 'AN', 'AN']);
  assert.deepEqual(dhanLetterPlay('NIGHT', 0.8, { ...s, letterPlay: false }), { from: 0, to: 5, flip: false, step: 0, since: 0 });
  assert.equal(dhanLetterPlay('MAN', 1.12, { ...s, letterFlip: false }).flip, false);
});

test('the intro star starts at 0.138 of the height and grows ~1.4x a frame', () => {
  const s = dhanSettings(null);
  assert.ok(Math.abs(dhanStarRadius(0, s) - 0.138) < 1e-9);
  const r = dhanStarRadius(0.1, s) / dhanStarRadius(0.0667, s);
  assert.ok(r > 1.3 && r < 1.5, String(r));
});

test('settings are clamped and old / bad values fall back', () => {
  const s = dhanSettings({ dhan: { v: 2, palette: 'nope', lineSize: 9999, grain: -5, a: 'red', entry: 'spin', wmText: 'x'.repeat(200) } as never });
  assert.equal(s.palette, 'blood');
  assert.equal(s.lineSize, 250);
  assert.equal(s.grain, 0);
  assert.equal(s.a, '#650000');
  assert.equal(s.entry, 'mixed');
  assert.equal(s.wmText.length, 64);
});

test('v1 saves migrate: changed values carry over (renamed keys too), untouched v1 defaults take the new look', () => {
  const s = dhanSettings({ dhan: { v: 1, palette: 'wine', textSize: 130, blurMs: 200, push: 45, grain: 18, glow: 35, giant: 80, fadeOut: false } as never });
  assert.equal(s.v, DHAN_VERSION);
  assert.equal(s.palette, 'wine');
  assert.equal(s.lineSize, 130);
  assert.equal(s.wordInMs, 200);
  assert.equal(s.giant, 80);
  assert.equal(s.fadeOut, false);
  assert.equal(s.push, DHAN_DEFAULTS.push);
  assert.equal(s.grain, DHAN_DEFAULTS.grain);
  assert.equal(s.glow, DHAN_DEFAULTS.glow);
  assert.deepEqual(dhanSettings({ dhan: { v: 1 } as never }), DHAN_DEFAULTS);
});

test('the reference fonts: Coolvetica Rg lines and Veere giant words, with bundled stand-ins until they are uploaded', () => {
  const d = dhanSettings(null);
  assert.equal(d.sansFont, 'coolvetica');
  assert.equal(d.flareFont, 'veere');
  assert.equal(d.softFont, 'fraunces');
  assert.equal(d.condense, 100);
  for (const list of [DHAN_SANS_FONTS, DHAN_FLARE_FONTS, DHAN_SOFT_FONTS]) {
    const ids = list.map((f) => f.id);
    assert.ok(ids.includes('coolvetica') && ids.includes('veere'), 'every slot offers both reference fonts');
    assert.equal(new Set(ids).size, ids.length);
  }
  const none = () => false;
  const all = () => true;
  // nothing uploaded: the stand-ins draw with their own metrics (Elsie at half width, Space Grotesk at 1x)
  const flareMissing = dhanFace(DHAN_FLARE_FONTS, 'veere', none);
  assert.equal(flareMissing.missing, true);
  assert.match(flareMissing.stack, /^"Dhan Flare"/);
  assert.equal(flareMissing.squeeze, 0.5);
  const sansMissing = dhanFace(DHAN_SANS_FONTS, 'coolvetica', none);
  assert.match(sansMissing.stack, /^"Dhan Sans"/);
  assert.deepEqual([sansMissing.scale, sansMissing.track, sansMissing.oneWeight], [1, 0, false]);
  // uploaded: the real faces, Veere at its own width, Coolvetica single-weight and tuned to the reference
  const veere = dhanFace(DHAN_FLARE_FONTS, 'veere', (fam) => fam === 'Veere');
  assert.equal(veere.missing, false);
  assert.match(veere.stack, /^"Veere"/);
  assert.equal(veere.squeeze, 1);
  const cool = dhanFace(DHAN_SANS_FONTS, 'coolvetica', (fam) => fam === 'Coolvetica');
  assert.match(cool.stack, /^"Coolvetica Rg", "Coolvetica"/);
  assert.equal(cool.oneWeight, true);
  assert.ok(cool.scale > 1);
  // bundled fonts never need anything
  assert.equal(dhanFace(DHAN_FLARE_FONTS, 'chonburi', none).missing, false);
  // an uploaded font of the user's
  const s = dhanSettings({ dhan: { v: DHAN_VERSION, sansFont: 'custom:My Font (ab12)', flareFont: 'custom:x"y' } as never });
  assert.equal(s.sansFont, 'custom:My Font (ab12)');
  assert.equal(s.flareFont, 'veere', 'a family with a quote is rejected');
  assert.match(dhanFace(DHAN_SANS_FONTS, s.sansFont, all).stack, /^"My Font \(ab12\)", "Dhan Sans"/);
  assert.match(dhanFace(DHAN_SANS_FONTS, s.sansFont, none).stack, /^"Dhan Sans"/);
  assert.equal(dhanSettings({ dhan: { v: DHAN_VERSION, sansFont: 'comic' } as never }).sansFont, 'coolvetica');
});

test('v2 saves (PR #58) move to the real fonts; fonts and squeeze the user changed are kept', () => {
  // a v2 save holds every key (the panel saves the whole object): untouched, it reads as the v3 defaults
  const v2 = { ...DHAN_DEFAULTS, v: 2, sansFont: 'grotesk', flareFont: 'elsie', softFont: 'fraunces', condense: 50 };
  assert.deepEqual(dhanSettings({ dhan: v2 as never }), DHAN_DEFAULTS);
  const kept = dhanSettings({ dhan: { ...v2, sansFont: 'inter', flareFont: 'chonburi', softFont: 'playfair', condense: 60, lineSize: 120 } as never });
  assert.equal(kept.v, DHAN_VERSION);
  assert.equal(kept.sansFont, 'inter');
  assert.equal(kept.flareFont, 'chonburi');
  assert.equal(kept.softFont, 'playfair');
  assert.equal(kept.condense, 120, 'v2 absolute 60 % = 120 % of the font width now (every v2 face is drawn at 50 %)');
  assert.equal(kept.lineSize, 120);
  // squeeze changed but on the default font: the font moves to Veere, the relative squeeze stays
  const sq = dhanSettings({ dhan: { ...v2, condense: 40 } as never });
  assert.equal(sq.flareFont, 'veere');
  assert.equal(sq.condense, 80);
  // a v3 save is not migrated again
  assert.equal(dhanSettings({ dhan: { v: 3, sansFont: 'grotesk', condense: 50 } as never }).sansFont, 'grotesk');
  assert.equal(dhanSettings({ dhan: { v: 3, condense: 50 } as never }).condense, 50);
});

test('v1 saves on the old default layout seed (7) move to the reference seed (969); a picked seed is kept', () => {
  assert.equal(DHAN_DEFAULTS.seed, 969);
  assert.equal(dhanSettings({ dhan: { v: 1, seed: 7 } as never }).seed, 969);
  assert.equal(dhanSettings({ dhan: { seed: 7 } as never }).seed, 969, 'a v1 save with no version number');
  assert.equal(dhanSettings({ dhan: { v: 1, seed: 42 } as never }).seed, 42);
  // only v1 had 7 as its default: on a v2 / v3 save, 7 is the user's own pick
  assert.equal(dhanSettings({ dhan: { ...DHAN_DEFAULTS, v: 2, seed: 7 } as never }).seed, 7);
  assert.equal(dhanSettings({ dhan: { v: DHAN_VERSION, seed: 7 } as never }).seed, 7);
});

test('portrait / square framing: 16:9 between black bars by default, Fill the frame on request', () => {
  assert.equal(DHAN_DEFAULTS.framing, 'letterbox');
  assert.equal(dhanSettings(null).framing, 'letterbox');
  assert.equal(dhanSettings({ dhan: { v: 1 } as never }).framing, 'letterbox', 'old saves get the bars');
  assert.equal(dhanSettings({ dhan: { v: DHAN_VERSION } as never }).framing, 'letterbox');
  assert.equal(dhanSettings({ dhan: { v: DHAN_VERSION, framing: 'fill' } as never }).framing, 'fill');
  assert.equal(dhanSettings({ dhan: { v: DHAN_VERSION, framing: 'stretch' } as never }).framing, 'letterbox');
  assert.equal(dhanSettings(presetDefaults('dhanlyrics-v1')).framing, 'letterbox', 'a new project on the style');
});
