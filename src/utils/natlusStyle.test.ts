import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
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
  assert.equal(s.wmText, '@natlusmd');
  assert.equal(s.palette, 'plum');
  assert.equal(s.echo, true);
});

test('palettes: the four measured ones, plus custom colours', () => {
  assert.deepEqual(
    NATLUS_PALETTES.map((p) => [p.id, p.bgDark, p.bgLight]),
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
  const s = S();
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

test('plane motion: still at the start, drifts / tightens / leans over a long phrase; none when off', () => {
  const s = S();
  const m0 = planeMotion(s, 0, 0);
  assert.ok(Math.abs(m0.dx) < 1e-9);
  assert.equal(m0.scale, 1);
  assert.ok(Math.abs(m0.shear) < 1e-9);
  const m5 = planeMotion(s, 0, 5);
  assert.ok(Math.hypot(m5.dx, m5.dy) > 10);
  assert.ok(m5.scale < 1);
  assert.ok(Math.abs(m5.shear) > 0.05);
  const still = planeMotion(S({ drift: 0, lean: 0 }), 0, 5);
  assert.ok(Math.abs(still.dx) < 1e-9);
  assert.ok(Math.abs(still.shear) < 1e-9);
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
