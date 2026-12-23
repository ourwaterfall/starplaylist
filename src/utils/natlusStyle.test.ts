import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { withResolvedWatermark } from './watermarkCreator';
import {
  NATLUS_DEFAULTS,
  NATLUS_PALETTES,
  buildNatPlan,
  layoutCluster,
  natBgLight,
  natlusColors,
  natlusSettings,
  natPhraseAt,
  natRows,
  natWordScale,
  phraseAlpha,
  planeMotion,
  wordIn,
  natWordMotions,
  glideDistance,
  entryOffset,
  entryAlpha,
  syllableSplit,
  natSyllableDelay,
  type NatlusSettings,
} from './natlusStyle';

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};

// Reference clip 1000032785 (plum / tan), timed from its frames.
const REF: LyricLine[] = [
  mk('a', [['I', 4.45], ['lost', 4.58], ['my', 4.86], ['mind', 5.18]], 10.2),
  mk('b', [['I', 10.52], ["don't", 10.72], ['mind', 11.2]], 16.3),
  mk('c', [["Where's", 16.5], ['my', 16.78], ['mind?', 17.25]], 21.3),
];
const S = (patch: Partial<NatlusSettings> = {}): NatlusSettings => natlusSettings({ natlus: { ...NATLUS_DEFAULTS, ...patch } });
// a fake measurer: 0.42 em per character
const measure = (text: string, px: number) => Array.from(text).length * px * 0.42;

test('preset: exact name, 16:9, Arial Narrow, settings nested in one field, own handle "@natlusmd"', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'natlusmd-v1');
  assert.ok(preset);
  assert.equal(preset.label, 'natlusmd v1');
  const d = presetDefaults('natlusmd-v1');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.fontFamily, 'Arial Narrow');
  assert.equal(d.textCase, 'none', 'words as written');
  assert.equal(d.watermarkText, '', 'the shared watermark stays blank');
  const s = natlusSettings(d);
  assert.equal(s.wmText, '', 'the box is blank: the creator handle is drawn instead');
  assert.equal(withResolvedWatermark(s, d).wmText, '@natlusmd');
  assert.equal(natlusSettings({ natlus: { wmText: '@natlusmd' } }).wmText, '', 'old saved default reads as blank');
  assert.equal(s.palette, 'plum');
  assert.equal(s.echo, true);
});

test('palettes: the four measured ones first, plus custom colours', () => {
  assert.deepEqual(
    NATLUS_PALETTES.slice(0, 4).map((p) => [p.id, p.bgDark, p.bgLight]),
    [
      ['navy', '#191467', '#E6E5DC'],
      ['purple', '#100A30', '#948FBA'],
      ['lilac', '#1B122E', '#9D92A6'],
      ['plum', '#2F082F', '#D0B37E'],
    ]
  );
  assert.equal(natlusColors(S({ palette: 'navy' })).textOnLight, '#120C48');
  const c = natlusColors(S({ palette: 'custom', bgDark: '#111111', bgLight: '#eeeeee', textOnDark: '#ffffff', textOnLight: '#000000' }));
  assert.deepEqual(c, { bgDark: '#111111', bgLight: '#EEEEEE', textOnDark: '#FFFFFF', textOnLight: '#000000' });
  assert.equal(natlusSettings({ natlus: { palette: 'neon' as never } }).palette, NATLUS_DEFAULTS.palette);
});

function lum(hex: string): number {
  const c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('palettes: 35 named muted-dark / soft-light pairs, readable text both ways, selectable by id', () => {
  assert.ok(NATLUS_PALETTES.length >= 35, `${NATLUS_PALETTES.length}`);
  assert.equal(new Set(NATLUS_PALETTES.map((p) => p.id)).size, NATLUS_PALETTES.length);
  assert.equal(new Set(NATLUS_PALETTES.map((p) => p.label)).size, NATLUS_PALETTES.length);
  for (const p of NATLUS_PALETTES) {
    assert.ok(contrast(p.textOnDark, p.bgDark) >= 4.5, `${p.label} text on dark ${contrast(p.textOnDark, p.bgDark).toFixed(1)}`);
    assert.ok(contrast(p.textOnLight, p.bgLight) >= 4.5, `${p.label} text on light ${contrast(p.textOnLight, p.bgLight).toFixed(1)}`);
    assert.ok(lum(p.bgDark) < lum(p.bgLight));
  }
  assert.equal(natlusColors(S({ palette: 'forest-sage' })).bgDark, '#1B2A1F');
  assert.equal(natlusSettings({ natlus: { palette: 'nope' } }).palette, NATLUS_DEFAULTS.palette);
});

test('timeline: "..." in the intro gap, phrases until the next one, background alternates every phrase', () => {
  const plan = buildNatPlan(REF, S(), 30);
  assert.equal(plan.phrases[0].kind, 'dots');
  assert.equal(plan.phrases[0].end, 4.45);
  const words = plan.phrases.filter((p) => p.kind === 'words');
  assert.equal(words.length, 3);
  assert.equal(words[0].end, 10.52, 'holds until the next phrase');
  assert.equal(natBgLight(plan, 5), true, 'first phrase on the light colour');
  assert.equal(natBgLight(plan, 12), false);
  assert.equal(natBgLight(plan, 18), true);
  // during the intro the background flips every 1.25 s, landing dark just before the first phrase
  const intro = [0.5, 1.5, 2.8, 4.0].map((t) => natBgLight(plan, t));
  assert.deepEqual(intro, [true, false, true, false]);
  assert.equal(plan.phrases[plan.phrases.length - 1].kind, 'dots', 'the outro gap shows the dots too');
  assert.equal(natPhraseAt(plan, 6), plan.phrases.indexOf(words[0]));
  const noDots = buildNatPlan(REF, S({ dots: false }), 30);
  assert.ok(noDots.phrases.every((p) => p.kind === 'words'));
  assert.equal(natPhraseAt(noDots, 2), -1);
});

test('words fade in over fadeMs; the phrase fades out over outMs before the next one', () => {
  const w = { start: 5 };
  assert.equal(wordIn(w, 4.99, 220), 0);
  assert.ok(wordIn(w, 5.05, 220) > 0.4 && wordIn(w, 5.05, 220) < 1);
  assert.equal(wordIn(w, 5.3, 220), 1);
  const p = { start: 4.45, end: 10.52 };
  assert.equal(phraseAlpha(p, 8, 250), 1);
  assert.ok(phraseAlpha(p, 10.4, 250) < 0.6);
  assert.equal(phraseAlpha(p, 10.52, 250), 0);
});

test('word sizes: function words small, "I" mid, content words big', () => {
  const my = natWordScale('my', 1, 0, 2, false);
  const i = natWordScale('I', 1, 0, 0, false);
  const mind = natWordScale('mind', 1, 0, 3, true);
  assert.ok(my < 0.55, `my ${my}`);
  assert.ok(i > my && i < mind);
  assert.ok(mind > 0.8);
  assert.deepEqual(natRows(4, 1, 0).reduce((a, b) => a + b, 0), 4);
});

test('cluster layout: deterministic, no two words on top of each other, fits the frame, handle on some phrases', () => {
  const s = withResolvedWatermark(S(), { animationStyle: 'natlusmd-v1' });
  const opts = { W: 1280, H: 720, u: 720, s, line: 0, measure };
  const a = layoutCluster(['I', 'lost', 'my', 'mind'], opts);
  const b = layoutCluster(['I', 'lost', 'my', 'mind'], opts);
  assert.deepEqual(a, b);
  const words = a.boxes.filter((x) => x.word >= 0);
  assert.equal(words.length, 4);
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const p = words[i];
      const q = words[j];
      const ix = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
      const iy = Math.min(p.y + p.desc, q.y + q.desc) - Math.max(p.y - p.asc, q.y - q.asc);
      assert.ok(!(ix > 0.1 * Math.min(p.px, q.px) && iy > 0.1 * Math.min(p.px, q.px)), `${p.text} / ${q.text} overlap`);
    }
  }
  assert.ok(a.fit > 0 && a.fit <= 1);
  assert.ok(Math.abs(a.cx - 640) < 70 && Math.abs(a.cy - 360) < 40, 'near the centre');
  let withMark = 0;
  for (let line = 0; line < 40; line++) if (layoutCluster(['we', 'could', 'be'], { ...opts, line }).wmWith >= 0) withMark++;
  assert.ok(withMark > 8 && withMark < 32, `handle on about half the phrases (${withMark}/40)`);
  assert.equal(layoutCluster(['we', 'could'], { ...opts, s: S({ wmText: '' }) }).wmWith, -1);
});

test('plane motion: only a lean, on some phrases, building over a long phrase; none when off', () => {
  const s = S();
  let leaning = 0;
  for (let line = 0; line < 60; line++) {
    const m0 = planeMotion(s, line, 0);
    assert.ok(Math.abs(m0.shear) < 1e-9 && m0.dx === 0 && m0.scale === 1);
    if (Math.abs(planeMotion(s, line, 5).shear) > 0.05) leaning++;
  }
  assert.ok(leaning > 8 && leaning < 35, `about a third of the phrases lean (${leaning}/60)`);
  for (let line = 0; line < 20; line++) assert.ok(Math.abs(planeMotion(S({ lean: 0 }), line, 5).shear) < 1e-9);
});

test('word motion (tracked on the references): every word keeps gliding ~11 px/s, sideways mostly, rows pull apart', () => {
  let sideways = 0;
  let total = 0;
  let mixed = 0;
  for (let line = 0; line < 80; line++) {
    const m = natWordMotions(1, line, [2, 2], 100);
    assert.equal(m.length, 4);
    for (const w of m) {
      assert.equal(Math.abs(w.ux) + Math.abs(w.uy), 1, 'unit axis direction');
      assert.ok(w.speed > 6 && w.speed < 30, `speed ${w.speed}`);
      total++;
      if (w.ux !== 0) sideways++;
    }
    if (new Set(m.map((w) => `${w.ux},${w.uy}`)).size > 1) mixed++;
  }
  assert.ok(sideways / total > 0.6 && sideways / total < 0.9, `sideways ${sideways}/${total}`);
  assert.ok(mixed > 20 && mixed < 70, `some phrases glide as one block, others pull apart (${mixed}/80)`);
  const speeds = natWordMotions(1, 3, [3], 100).map((w) => w.speed);
  assert.deepEqual(natWordMotions(1, 3, [3], 100), natWordMotions(1, 3, [3], 100), 'deterministic');
  assert.deepEqual(natWordMotions(1, 3, [3], 200).map((w) => w.speed), speeds.map((v) => v * 2), 'Movement scales the speed');
  assert.ok(natWordMotions(1, 3, [3], 0).every((w) => w.speed === 0), 'Movement 0 = still');
  // linear glide (constant speed) for the first seconds, never running away on a very long phrase
  assert.equal(glideDistance(10, 2), 20);
  assert.ok(glideDistance(10, 60) < 10 * 9.01);
  assert.ok(glideDistance(10, 6) > glideDistance(10, 5));
});

test('word entry: a strobing slide out from behind an edge (measured 30 fps patterns), or a smooth one', () => {
  // slide: starts 14 px + 10 % of the word behind, ~0.07 s time constant
  assert.ok(Math.abs(entryOffset(100, 0, 1) + 24) < 1e-9);
  assert.ok(entryOffset(100, 0.07, 1) > -9 && entryOffset(100, 0.07, 1) < -8);
  assert.ok(Math.abs(entryOffset(100, 0.5, 1)) < 0.02);
  assert.equal(entryOffset(100, -0.1, 1), 0);
  // strobe: half / full / off / half / full for pattern 0, then solid
  const pat = [0.01, 0.045, 0.08, 0.11, 0.15, 0.5].map((a) => entryAlpha('strobe', 0, a, 180));
  assert.deepEqual(pat, [0.55, 1, 0, 0.55, 1, 1]);
  assert.equal(entryAlpha('strobe', 0, -0.01, 180), 0);
  assert.ok(entryAlpha('fade', 0, 0.05, 180) > 0.3 && entryAlpha('fade', 0, 0.05, 180) < 1);
  assert.equal(entryAlpha('slide', 0, 0.2, 180), 1);
  // long words by syllables
  assert.equal(syllableSplit('courtney', 1), 4);
  assert.equal(syllableSplit('sensitive', 1), 5);
  assert.equal(syllableSplit('mind', 1), 0);
  assert.equal(syllableSplit('courtney', 0.3), 0, 'too quick to split');
  // second chunk from the shared syllable timing: inside the word, the first chunk up >= 0.2 s
  const d = natSyllableDelay('courtney', 5, 6);
  assert.ok(d >= 0.2 && d <= 0.8, String(d));
  assert.equal(natSyllableDelay('courtney', 5, 5.3), -1, 'too quick to split');
  assert.equal(natSyllableDelay('mind', 5, 6), -1);
});

test('v1 saves move to the measured motion; flips land just before a phrase', () => {
  const v1 = natlusSettings({ natlus: { v: 1, fadeMs: 220, outMs: 250, lean: 70, palette: 'navy' } });
  assert.equal(v1.fadeMs, NATLUS_DEFAULTS.fadeMs);
  assert.equal(v1.outMs, 0, 'hard cut between phrases like the reference');
  assert.equal(v1.entry, 'slide', 'v3: the strobe flash is gone from untouched saves');
  assert.equal(v1.palette, 'navy');
  const custom = natlusSettings({ natlus: { v: 1, fadeMs: 600 } });
  assert.equal(custom.fadeMs, 600, 'a value the user changed is kept');
  const plan = buildNatPlan(REF, S(), 30);
  assert.equal(natBgLight(plan, 10.52 - 0.03), false, 'flipped 50 ms ahead of "I don\'t mind"');
  assert.equal(natBgLight(plan, 10.52 - 0.06), true);
});

test('Firestore: the style map stays within 80 keys with the nested natlus field kept; switching / reset keep settings apart', () => {
  const keys = Object.keys(presetDefaults('natlusmd-v1')).length + 1;
  assert.ok(keys <= 80, `${keys} style fields`);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  p = switchProjectStyle(p, 'natlusmd-v1');
  p = { ...p, style: { ...p.style, natlus: { ...natlusSettings(p.style), palette: 'navy', lean: 5 } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.equal((cloud.style.natlus as { palette: string }).palette, 'navy');
  p = switchProjectStyle(p, 'kenn-v1');
  p = switchProjectStyle(p, 'natlusmd-v1');
  assert.equal(natlusSettings(p.style).lean, 5);
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(natlusSettings(n.style).palette, 'navy', 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(natlusSettings(p.style).palette, NATLUS_DEFAULTS.palette);
});

test('v3: words of a cluster never touch, rows never collide while they glide, v2 saves lose the strobe', () => {
  const measure = (text: string, px: number) => text.length * px * 0.42;
  const s = S();
  for (let line = 0; line < 60; line++) {
    const words = ['all', 'you', 'took', 'away', 'from', 'me', 'tonight'].slice(0, 2 + (line % 6));
    const lay = layoutCluster(words, { W: 1280, H: 720, u: 720, s: { ...s, seed: line * 7 + 3 }, line, measure });
    const boxes = lay.boxes;
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const sep = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.desc <= b.y - b.asc || b.y + b.desc <= a.y - a.asc;
        assert.ok(sep, `"${a.text}" touches "${b.text}" (line ${line})`);
      }
    // rows are separate horizontal bands, so rows gliding in opposite directions cannot meet
    const rows = new Map<number, { top: number; bottom: number }>();
    for (const b of boxes.filter((x) => x.word >= 0)) {
      const r = rows.get(b.row) ?? { top: Infinity, bottom: -Infinity };
      r.top = Math.min(r.top, b.y - b.asc);
      r.bottom = Math.max(r.bottom, b.y + b.desc);
      rows.set(b.row, r);
    }
    const bands = [...rows.entries()].sort((x, y) => x[0] - y[0]).map(([, v]) => v);
    for (let i = 1; i < bands.length; i++) assert.ok(bands[i].top > bands[i - 1].bottom, `rows overlap (line ${line})`);
  }
  const v2 = natlusSettings({ natlus: { v: 2, entry: 'strobe', flicker: 25 } });
  assert.equal(v2.entry, 'slide');
  assert.equal(v2.flicker, 0);
  const kept = natlusSettings({ natlus: { v: 3, entry: 'strobe' } });
  assert.equal(kept.entry, 'strobe', 'a v3 choice is kept');
});

test('v4 converge: every word its own direction, mostly inward, settling smoothly while the phrase is up', async () => {
  const { natConverge, natConvergeLeft, natlusSettings } = await import('./natlusStyle');
  assert.equal(natlusSettings(null).motion, 'converge');
  assert.equal(natlusSettings({ natlus: { v: 3, drift: 250 } } as never).motion, 'converge', 'old saves move to v4');
  assert.equal(natlusSettings({ natlus: { v: 4, motion: 'glide' } } as never).motion, 'glide');
  const angles = new Set<number>();
  let inward = 0;
  const pts: Array<[number, number]> = [[-100, 0], [100, 0], [0, -60], [0, 60], [80, 50], [-80, -50], [-60, 40], [60, -40]];
  for (let line = 0; line < 20; line++)
    pts.forEach(([rx, ry], i) => {
      const c = natConverge(1, line, i, rx, ry, 100);
      angles.add(Math.round((Math.atan2(c.uy, c.ux) * 180) / Math.PI / 45));
      if (c.ux * -rx + c.uy * -ry > 0) inward++;
      assert.ok(c.dist > 0 && c.dist < 60);
    });
  assert.ok(angles.size >= 6, 'many directions, not one');
  assert.ok(inward / 160 > 0.65, 'mostly towards the middle');
  let prev = natConvergeLeft(0, 3);
  assert.equal(prev, 1);
  for (let t = 1 / 60; t < 3; t += 1 / 60) {
    const v = natConvergeLeft(t, 3);
    assert.ok(v <= prev && prev - v < 0.03, 'smooth, never jumps');
    assert.ok(t > 2.9 || v > 0, 'still moving while the phrase is up');
    prev = v;
  }
  assert.ok(natConvergeLeft(3, 3) === 0);
});
