/**
 * ourplaylist v2 v20 type effects (2026-12-26): Line sweep, Text spacing, Random font, Fade in text.
 * Their math is pure and time-deterministic (the same frame in the preview and the export, any seek).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings, type Op2Plan, type Ourplaylist2Settings } from './ourplaylist2Style';
import {
  OP2_ELEGANT_IDS,
  OP2_FONT_ALT_DEFAULT,
  OP2_FONT_CASES,
  OP2_FACE_CASES,
  OP2_FACE_CASE_LABELS,
  OP2_FONT_CASE_LABELS,
  op2FaceCaseOf,
  op2FaceSizeOf,
  op2FaceWordText,
  OP2_FONT_PICKS,
  OP2_TEXTFX_DEFAULTS,
  OP2_TEXTFX_RANGES,
  OP2_WORD_CASES,
  easeInOutCubic,
  op2EveryNth,
  op2FadeApplies,
  op2FadeAt,
  op2CaseText,
  op2FontAltFaces,
  op2FontCaseText,
  op2FontChoices,
  op2FontRandApplies,
  op2NormalOrdinals,
  op2SpacedOffsets,
  op2SpacingDur,
  op2SpacingEm,
  op2SpacingMaxEm,
  op2SweepAt,
  op2SweepBar,
  op2SweepColor,
  OP2_SWEEP_END_GAP,
  OP2_SWEEP_MIN_SEC,
  op2SweepProfile,
  op2SweepWindow,
  op2SweepX,
  op2TextFxPreviewPatch,
  op2WordGoneAt,
  op2WordShownAt,
  sanitizeFontList,
  sanitizeOp2TextFx,
} from './op2TextFx';
import { OP2_PREVIEW_SCOPE, op2EffectPreview, op2PreviewApplies, op2PreviewSettings } from './op2Preview';
import { presetDefaults } from './styleSettings';
import { ourplaylistFontLoads } from './ourplaylistShared';

const line = (ws: Array<[string, number, number]>, end?: number): LyricLine =>
  ({ id: `${ws[0][0]}${ws[0][1]}`, start: ws[0][1], end: end ?? ws[ws.length - 1][2], text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, e]) => ({ text, start, end: e, sungEnd: e })) }) as unknown as LyricLine;

// normal / big alternate (bigRule 'alternate', every 2nd line): 0 normal, 1 big, 2 normal, 3 big, ...
const SONG: LyricLine[] = [
  line([['feeling', 0.3, 0.7], ['like', 0.7, 1.0], ['i', 1.0, 1.2]], 2.5),
  line([['too', 2.6, 2.9], ['much', 2.9, 4.9]], 5.0),
  line([['nothing', 5.1, 5.6], ['else', 5.6, 6.0]], 7.0),
  line([['for', 7.1, 7.4], ['ever', 7.4, 9.9]], 10.0),
  line([['keep', 10.1, 10.4], ['on', 10.4, 10.7]], 12.0),
  line([['so', 12.1, 12.3], ['good', 12.3, 13.8], ['now', 13.8, 14.4]], 14.5),
  line([['last', 14.6, 15.0], ['line', 15.0, 15.4]], 16.5),
];
const settings = (patch: Partial<Ourplaylist2Settings> = {}): Ourplaylist2Settings => ({ ...ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never), reveal: 'word', ...patch });
const planOf = (s: Ourplaylist2Settings): Op2Plan => buildOp2Plan(SONG, s, 20);

// ---- settings / migration ---------------------------------------------------------------------------------

test('new projects: Line sweep and Text spacing on (Normal frequency), Font changer (Random font) and Fade off', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never);
  assert.equal(OP2_VERSION, 22);
  assert.equal(s.sweepOn, true);
  assert.equal(s.spacingOn, true);
  assert.equal(s.fontRandOn, false);
  assert.equal(s.fadeOn, false);
  assert.equal(s.sweepEvery, 3);
  // the style's preset (a new project picking the style) and an empty save read the same
  const preset = ourplaylist2Settings(presetDefaults('ourplaylist-v2') as never);
  assert.equal(preset.sweepOn, true);
  assert.equal(preset.spacingOn, true);
  assert.equal(ourplaylist2Settings({} as never).sweepOn, true);
});

test('saves made before v20 keep their look: the new effects read as off', () => {
  for (const old of [{ v: 19 }, { v: 19, palette: 'cherry', liq2On: true }, { v: 12, lineSize: 120 }]) {
    const s = ourplaylist2Settings({ ourplaylist2: old } as never);
    assert.equal(s.sweepOn, false, JSON.stringify(old));
    assert.equal(s.spacingOn, false);
    assert.equal(s.fontRandOn, false);
    assert.equal(s.fadeOn, false);
  }
  // an old save that somehow set them keeps its choice; v20 saves are not migrated again
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 19, sweepOn: true } } as never).sweepOn, true);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 20, sweepOn: false, spacingOn: true } } as never).spacingOn, true);
  const m = migrateOp2({ v: 19, palette: 'cherry' });
  assert.equal(m.v, OP2_VERSION);
  assert.equal(m.sweepOn, false);
  assert.equal(m.palette, 'cherry');
  // once saved at v20 with the switches written, it stays as saved
  assert.equal(ourplaylist2Settings({ ourplaylist2: { ...m } } as never).sweepOn, false);
});

test('sanitize: ranges clamp, unknown enums fall back, the face list keeps known ids in order and never ends empty', () => {
  const r = sanitizeOp2TextFx({ sweepEvery: 9, sweepMs: 10, fadeEvery: 0, spacingIntensity: 400, sweepTarget: 'x', fontRandList: ['parisienne', 'nope', 'italianno', 'italianno'], sweepColor: '#abcdef' });
  assert.equal(r.sweepEvery, 6);
  assert.equal(r.sweepMs, 250);
  assert.equal(r.fadeEvery, 1);
  assert.equal(r.spacingIntensity, 100);
  assert.equal(r.sweepTarget, OP2_TEXTFX_DEFAULTS.sweepTarget);
  // 2026-12-31 old 53-face ids migrate onto the shared 19-face list (scripts → Mickten)
  assert.deepEqual(r.fontRandList, ['mickten']);
  assert.deepEqual(sanitizeFontList(['greatvibes', 'playfair', 'bodonimoda'], OP2_ELEGANT_IDS), ['playfair', 'mickten']);
  assert.equal(r.sweepColor, '#ABCDEF');
  assert.deepEqual(sanitizeFontList([], OP2_ELEGANT_IDS), [...OP2_ELEGANT_IDS]);
  assert.deepEqual(sanitizeFontList('x', OP2_ELEGANT_IDS), [...OP2_ELEGANT_IDS]);
  // v22 Font changer: the pick, the two alternating faces (Mickten, Coolvetica Rg by default) and the
  // word letter cases; unknown values fall back, the new cases are kept
  const d = sanitizeOp2TextFx({});
  assert.equal(d.fontRandPick, 'random');
  assert.deepEqual([d.fontRandAltA, d.fontRandAltB], [...OP2_FONT_ALT_DEFAULT]);
  assert.equal(d.fontRandAltStart, 'a');
  assert.equal(d.fontRandCase, 'lower');
  const v = sanitizeOp2TextFx({ fontRandPick: 'alternate', fontRandAltA: 'nope', fontRandAltB: 'playfair', fontRandAltStart: 'b', fontRandCase: 'sentence' });
  assert.equal(v.fontRandPick, 'alternate');
  assert.deepEqual([v.fontRandAltA, v.fontRandAltB], ['mickten', 'playfair']);
  assert.equal(v.fontRandAltStart, 'b');
  assert.equal(v.fontRandCase, 'sentence');
  const x = sanitizeOp2TextFx({ fontRandPick: 'nope', fontRandAltStart: 'z', fontRandCase: 'nope', fontRandAltB: 'x' });
  assert.equal(x.fontRandPick, 'random');
  assert.equal(x.fontRandAltStart, 'a');
  assert.equal(x.fontRandCase, 'lower');
  assert.equal(x.fontRandAltB, 'coolvetica');
  // v22b: each alternating face has its own letter case (Face A First letter capital, Face B all lowercase)
  assert.equal(d.fontRandAltACase, 'title');
  assert.equal(d.fontRandAltBCase, 'lower');
  const c = sanitizeOp2TextFx({ fontRandPick: 'alternate', fontRandAltACase: 'upper', fontRandAltBCase: 'nope' });
  assert.equal(c.fontRandAltACase, 'upper');
  assert.equal(c.fontRandAltBCase, 'lower');
  const c2 = sanitizeOp2TextFx({ fontRandAltACase: 'title', fontRandAltBCase: 'title' });
  assert.deepEqual([c2.fontRandAltACase, c2.fontRandAltBCase], ['title', 'title']);
  // v22d: each alternating face has its own size (60 - 140 %, default 100 %), clamped like Font size
  assert.equal(d.fontRandAltASize, 100);
  assert.equal(d.fontRandAltBSize, 100);
  assert.deepEqual(OP2_TEXTFX_RANGES.fontRandAltASize, [60, 140]);
  assert.deepEqual(OP2_TEXTFX_RANGES.fontRandAltBSize, [60, 140]);
  const z = sanitizeOp2TextFx({ fontRandAltASize: 500, fontRandAltBSize: 10 });
  assert.deepEqual([z.fontRandAltASize, z.fontRandAltBSize], [140, 60]);
  const z2 = sanitizeOp2TextFx({ fontRandAltASize: 125, fontRandAltBSize: -3 });
  assert.deepEqual([z2.fontRandAltASize, z2.fontRandAltBSize], [125, 60]);
  const z3 = sanitizeOp2TextFx({ fontRandAltASize: 'big', fontRandAltBSize: Number.NaN });
  assert.deepEqual([z3.fontRandAltASize, z3.fontRandAltBSize], [100, 100]);
  assert.deepEqual([...OP2_FACE_CASES], ['title', 'upper', 'lower', 'typed', 'same']);
  assert.equal(OP2_FACE_CASE_LABELS.title, 'First letter capital');
  assert.equal(OP2_FONT_CASE_LABELS.title, 'First letter capital');
  assert.ok(OP2_FACE_CASE_LABELS.upper === 'ALL UPPERCASE' && OP2_FACE_CASE_LABELS.lower === 'all lowercase');
  assert.deepEqual(op2FontAltFaces({}), [...OP2_FONT_ALT_DEFAULT]);
  assert.deepEqual(op2FontAltFaces({ fontRandAltA: 'allura', fontRandAltB: 'bad' }), ['mickten', 'coolvetica']);
  assert.deepEqual([...OP2_FONT_PICKS], ['random', 'cycle', 'alternate']);
  assert.deepEqual([...OP2_WORD_CASES], ['upper', 'lower', 'title', 'sentence', 'typed']);
  assert.ok(OP2_FONT_CASES.includes('same') && OP2_FONT_CASES.includes('sentence') && OP2_FONT_CASES.includes('typed'));
});

// ---- every N ---------------------------------------------------------------------------------------------

test('every Nth: the 1st, then every N after it (N = 1: all)', () => {
  const pick = (n: number) => [0, 1, 2, 3, 4, 5, 6].filter((k) => op2EveryNth(k, n));
  assert.deepEqual(pick(1), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(pick(2), [0, 2, 4, 6]);
  assert.deepEqual(pick(3), [0, 3, 6]);
  assert.deepEqual(pick(6), [0, 6]);
  assert.equal(op2EveryNth(-1, 1), false);
});

test('normal ordinals count the normal lines only', () => {
  const plan = planOf(settings());
  const ords = op2NormalOrdinals(plan);
  assert.deepEqual(plan.lines.map((l) => l.big), [false, true, false, true, false, true, false]);
  assert.deepEqual(ords, [0, -1, 1, -1, 2, -1, 3]);
});

// ---- 1. Line sweep ---------------------------------------------------------------------------------------

test('sweep: which normal lines and big words take it (target + every N)', () => {
  const s = settings({ sweepOn: true, sweepTarget: 'both', sweepEvery: 2 });
  const plan = planOf(s);
  const normals = plan.lines.filter((l) => !l.big).map((l) => op2SweepWindow(plan, l, null, s) !== null);
  assert.deepEqual(normals, [true, false, true, false]);
  const bigs = plan.lines.filter((l) => l.big).flatMap((l) => l.words.map((_, w) => op2SweepWindow(plan, l, w, s) !== null));
  // big words counted over the song: 0 1 | 2 3 | 4 5 6 -> every 2nd from the first (0 2 4 6), but the
  // quick ones ("too", "for", "so": 0.2 - 0.3 s on screen) get none: a sweep could not finish 150 ms
  // before they leave
  assert.deepEqual(bigs, [false, false, false, false, false, false, true]);
  const s1 = { ...s, sweepEvery: 1 };
  const bigs1 = plan.lines.filter((l) => l.big).flatMap((l) => l.words.map((_, w) => op2SweepWindow(plan, l, w, s1) !== null));
  assert.deepEqual(bigs1, [false, true, false, true, false, true, true]);
  const onlyBig = { ...s, sweepTarget: 'big' as const };
  assert.equal(op2SweepWindow(plan, plan.lines[0], null, onlyBig), null);
  const onlyNormal = { ...s, sweepTarget: 'normal' as const };
  assert.equal(op2SweepWindow(plan, plan.lines[1], 0, onlyNormal), null);
  assert.equal(op2SweepWindow(plan, plan.lines[0], null, { ...s, sweepOn: false }), null);
});

test('sweep window: starts when the text is complete and always finishes >= 150 ms before it leaves', () => {
  const s = settings({ sweepOn: true, sweepEvery: 1, sweepMs: 900 });
  const plan = planOf(s);
  const l0 = plan.lines[0];
  const w0 = op2SweepWindow(plan, l0, null, s)!;
  assert.ok(Math.abs(w0.t0 - l0.doneAt) < 1e-9, 'starts when the line is complete');
  assert.ok(Math.abs(w0.t1 - w0.t0 - 0.9) < 1e-9, 'its own length when there is room');
  assert.ok(w0.t1 <= l0.end - OP2_SWEEP_END_GAP + 1e-9);
  // big word "too" (shown 2.6, replaced at 2.9): 0.3 s on screen, no room for a sweep that finishes in time
  const big = plan.lines[1];
  assert.equal(op2SweepWindow(plan, big, 0, s), null);
  // the held "much": its own length right after it is fully shown
  const wm = op2SweepWindow(plan, big, 1, s)!;
  assert.ok(Math.abs(wm.t1 - wm.t0 - 0.9) < 1e-9);
  // every line / word, every length setting: the window ends >= 150 ms before the text leaves and is never a flash
  for (const ms of [250, 700, 900, 2000]) {
    const sx = settings({ sweepOn: true, sweepEvery: 1, sweepMs: ms });
    const px = planOf(sx);
    for (const l of px.lines) {
      const targets = l.big ? l.words.map((_, w) => w) : [null];
      for (const w of targets) {
        const win = op2SweepWindow(px, l, w, sx);
        if (!win) continue;
        const gone = w === null ? l.end : op2WordGoneAt(l, w);
        const shown = w === null ? l.start : op2WordShownAt(l, w);
        assert.ok(win.t1 <= gone - 0.15 + 1e-9, `${ms}: ends before it leaves ${JSON.stringify(win)} ${gone}`);
        assert.ok(win.t0 >= shown - 1e-9, 'never before the text shows');
        assert.ok(win.t1 - win.t0 >= OP2_SWEEP_MIN_SEC - 1e-9, 'never a flash');
      }
    }
  }
  // a short line: the sweep starts during its reveal so it still finishes in time
  const shortSong = [line([['quick', 1.0, 1.3], ['line', 1.65, 1.9]], 1.95), line([['next', 1.96, 2.3], ['one', 2.3, 2.6]], 3)];
  const sp = buildOp2Plan(shortSong, { ...s, bigRule: 'none' }, 5);
  const ws = op2SweepWindow(sp, sp.lines[0], null, s)!;
  assert.ok(ws && ws.t1 <= sp.lines[0].end - 0.15 + 1e-9 && ws.t0 < sp.lines[0].doneAt, JSON.stringify({ ws, doneAt: sp.lines[0].doneAt }));
});

test('sweep motion: clean start and end (invisible, off the text), eased, monotonic, deterministic', () => {
  const win = { t0: 2, t1: 2.7 };
  assert.equal(op2SweepAt(1.999, win), null);
  assert.equal(op2SweepAt(2.7, win), null);
  const a0 = op2SweepAt(2, win)!;
  assert.equal(a0.p, 0);
  assert.equal(a0.a, 0);
  const end = op2SweepAt(2.7 - 1e-9, win)!;
  assert.ok(end.p > 0.999999 && end.a < 1e-6);
  let prev = -1;
  for (let i = 0; i < 100; i++) {
    const t = 2 + (0.7 * i) / 100;
    const r = op2SweepAt(t, win)!;
    assert.ok(r.p >= prev, 'never goes back');
    prev = r.p;
    assert.deepEqual(op2SweepAt(t, win), r, 'same time, same frame');
  }
  assert.equal(op2SweepAt(2.35, win)!.a, 1, 'full opacity mid-way');
  assert.ok(Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-12);
  // the bar starts and ends clear of the text box (its half-width and its tilt included)
  const x0 = op2SweepX(0, 100, 500, 80, 10, 14, false);
  const x1 = op2SweepX(1, 100, 500, 80, 10, 14, false);
  assert.ok(x0 + 10 + Math.tan((14 * Math.PI) / 180) * 40 <= 100 + 1e-9);
  assert.ok(x1 - 10 - Math.tan((14 * Math.PI) / 180) * 40 >= 500 - 1e-9);
  assert.equal(op2SweepX(0, 100, 500, 80, 10, 14, true), x1, 'right to left mirrors it');
});

test('sweep band: proportional to the text (preview == export at any size); bright core + deep, wide, monotonic glow', () => {
  const s = { sweepWidth: 100, sweepGlow: 70 };
  const a = op2SweepBar(40, s);
  const b = op2SweepBar(60, s);
  assert.ok(Math.abs(b.core / a.core - 1.5) < 1e-9 && Math.abs(b.glow / a.glow - 1.5) < 1e-9);
  assert.ok(op2SweepBar(200, s, true).core / 200 < op2SweepBar(200, s).core / 200);
  assert.equal(op2SweepBar(2, s).core, 1.2, 'never thinner than 1.2 px');
  assert.ok(a.glow > a.core * 4, 'the glow is much wider than the core (a deep light, not a thin line)');
  assert.equal(op2SweepProfile(0, 0.15, 0.7), 1);
  assert.ok(op2SweepProfile(0.2, 0.15, 0.7) > 0.55, 'a strong bloom right next to the core');
  assert.ok(op2SweepProfile(0.55, 0.15, 0.7) > 0.05, 'a wide soft tail');
  assert.ok(op2SweepProfile(0.999, 0.15, 0.7) < 0.01, 'fades to nothing at the band edge');
  assert.equal(op2SweepProfile(0.6, 0.15, 0), 0, 'no glow: just the core');
  let prev = 2;
  for (let u = 0; u <= 1; u += 0.01) {
    const v = op2SweepProfile(u, 0.15, 0.7);
    assert.ok(v <= prev + 1e-12, 'falls off monotonically from the centre');
    prev = v;
  }
});

// ---- 2. Text spacing -------------------------------------------------------------------------------------

test('spacing: animation length follows the word (quick word fast, held word slow), clamped 0.2 - 4 s', () => {
  const s = settings({ spacingOn: true, spacingPace: 100 });
  const plan = planOf(s);
  const big = plan.lines[1];
  const quick = op2SpacingDur(big, 0, 100); // "too" 0.3 s
  const held = op2SpacingDur(big, 1, 100); // "much" 2.0 s
  assert.ok(Math.abs(quick - 0.3) < 0.02, `quick ${quick}`);
  assert.ok(Math.abs(held - 2.0) < 0.02, `held ${held}`);
  assert.ok(Math.abs(op2SpacingDur(big, 1, 50) - 1.0) < 0.02, 'pace scales it');
  assert.equal(op2SpacingDur(plan.lines[3], 1, 200), 4, 'never longer than 4 s');
});

test('spacing: clean start and end values, smooth and monotonic, deterministic, off = 0', () => {
  const base = settings({ spacingOn: true, spacingIntensity: 50, spacingDir: 'out' });
  const plan = planOf(base);
  const big = plan.lines[1];
  const max = op2SpacingMaxEm(base);
  assert.ok(Math.abs(max - 0.15) < 1e-12);
  const t0 = op2WordShownAt(big, 1);
  const dur = op2SpacingDur(big, 1, 100);
  assert.equal(op2SpacingEm(big, 1, t0, base), 0, 'out: starts at the font spacing');
  assert.ok(Math.abs(op2SpacingEm(big, 1, t0 + dur, base) - max) < 1e-12, 'out: ends wide');
  assert.ok(Math.abs(op2SpacingEm(big, 1, t0 + dur + 5, base) - max) < 1e-12, 'and holds');
  const inn = { ...base, spacingDir: 'in' as const };
  assert.ok(Math.abs(op2SpacingEm(big, 1, t0, inn) - max) < 1e-12, 'in: starts wide');
  assert.ok(Math.abs(op2SpacingEm(big, 1, t0 + dur, inn)) < 1e-12, 'in: settles at the font spacing');
  let prevOut = -1;
  let prevIn = 9;
  for (let i = 0; i <= 60; i++) {
    const t = t0 + (dur * i) / 60;
    const o = op2SpacingEm(big, 1, t, base);
    const n = op2SpacingEm(big, 1, t, inn);
    assert.ok(o >= prevOut - 1e-12 && n <= prevIn + 1e-12);
    if (i > 0) assert.ok(o - prevOut < max * 0.06, 'no jump between frames');
    prevOut = o;
    prevIn = n;
    assert.equal(op2SpacingEm(big, 1, t, base), o);
  }
  assert.equal(op2SpacingEm(big, 1, t0 + 1, { ...base, spacingOn: false }), 0);
  assert.equal(op2SpacingEm(plan.lines[0], 0, 1, base), 0, 'normal lines never space');
  // 'alternate': out / in by turns over the song's big words
  const alt = { ...base, spacingDir: 'alternate' as const };
  assert.equal(op2SpacingEm(big, 0, op2WordShownAt(big, 0), alt), 0, 'big word 0 opens');
  assert.ok(op2SpacingEm(big, 1, t0, alt) > 0, 'big word 1 closes');
});

test('spaced glyph offsets keep the kerning (prefix widths) and add the spacing after each glyph', () => {
  const widths: Record<string, number> = { '': 0, M: 10, MU: 19, MUC: 27 };
  const offs = op2SpacedOffsets(['M', 'U', 'C', 'H'], (p) => widths[p], 0.8, 3);
  assert.deepEqual(offs, [0, 10 * 0.8 + 3, 19 * 0.8 + 6, 27 * 0.8 + 9]);
});

// ---- 3. Random font --------------------------------------------------------------------------------------

test('random font: which big words take a face (first / last / every N)', () => {
  const s = settings({ fontRandOn: true });
  const plan = planOf(s);
  const bigs = plan.lines.filter((l) => l.big);
  const applied = (patch: Partial<Ourplaylist2Settings>) => bigs.flatMap((l) => l.words.map((_, w) => op2FontRandApplies(l, w, { ...s, ...patch })));
  assert.deepEqual(applied({ fontRandApply: 'first' }), [true, false, true, false, true, false, false]);
  assert.deepEqual(applied({ fontRandApply: 'last' }), [false, true, false, true, false, false, true]);
  assert.deepEqual(applied({ fontRandApply: 'every', fontRandEvery: 3 }), [true, false, false, true, false, false, true]);
  assert.ok(!op2FontRandApplies(plan.lines[0], 0, s), 'normal lines never');
  assert.ok(!op2FontRandApplies(bigs[0], 0, { ...s, fontRandOn: false }));
});

test('random font: deterministic per word, only selected faces, never the same face twice in a row', () => {
  const s = settings({ fontRandOn: true, fontRandApply: 'every', fontRandEvery: 1 });
  const lines: LyricLine[] = [];
  for (let i = 0; i < 40; i++) lines.push(line([[`w${i}a`, i * 2, i * 2 + 0.5], [`w${i}b`, i * 2 + 0.5, i * 2 + 1.5]], i * 2 + 1.9));
  const plan = buildOp2Plan(lines, s, 90);
  const a = op2FontChoices(plan, s, 7);
  const again = op2FontChoices(buildOp2Plan(lines, s, 90), s, 7);
  assert.deepEqual([...a.entries()], [...again.entries()], 'same plan + seed -> same faces');
  const seq = [...a.values()];
  assert.ok(seq.length >= 40);
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `no repeat at ${i}`);
  assert.ok(new Set(seq).size >= 4, 'spreads over the faces');
  const two = { ...s, fontRandList: ['bebas-neue', 'playfair'] };
  const seq2 = [...op2FontChoices(plan, two, 7).values()];
  assert.ok(seq2.every((f) => f === 'bebas-neue' || f === 'playfair'));
  for (let i = 1; i < seq2.length; i++) assert.notEqual(seq2[i], seq2[i - 1]);
  const one = [...op2FontChoices(plan, { ...s, fontRandList: ['mickten'] }, 7).values()];
  assert.ok(one.every((f) => f === 'mickten'));
  const cycle = [...op2FontChoices(plan, { ...s, fontRandPick: 'cycle', fontRandList: ['mickten', 'berkshireswash', 'playfair'] }, 7).values()];
  assert.deepEqual(cycle.slice(0, 6), ['mickten', 'berkshireswash', 'playfair', 'mickten', 'berkshireswash', 'playfair']);
  assert.notDeepEqual(seq, [...op2FontChoices(plan, s, 8).values()], 'another seed, another pattern');
  assert.equal(op2FontChoices(plan, { ...s, fontRandOn: false }, 7).size, 0);
});

test('random font: letter case of the elegant words; the export loads the selected faces', () => {
  assert.equal(op2FontCaseText('TONIGHT', 'lower', 'TONIGHT'), 'tonight');
  assert.equal(op2FontCaseText('tonight', 'title', 'TONIGHT'), 'Tonight');
  assert.equal(op2FontCaseText('tonight', 'same', 'TONIGHT'), 'TONIGHT');
  // v22: every case is available to the changed faces too, 'same' keeps the big word's case
  assert.equal(op2FontCaseText('tonight', 'upper', 'tonight'), 'TONIGHT');
  assert.equal(op2FontCaseText('tonight', 'sentence', 'tonight'), 'Tonight');
  assert.equal(op2FontCaseText('TONIGHT', 'typed', 'tonight'), 'TONIGHT');
  assert.equal(op2FontCaseText('TONIGHT', 'same', 'tonight'), 'tonight');
  // 2026-12-31 the random faces are the shared 19 now (greatvibes → Mickten, playfair → Playfair Display)
  const loads = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 20, fontRandOn: true, fontRandList: ['greatvibes', 'playfair'] } });
  assert.ok(loads.includes('400 48px "Mickten"') && loads.includes('500 48px "Playfair Display"'));
  assert.ok(!loads.includes('400 48px "Coolvetica"'));
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 20 } }).some((f) => f.includes('Mickten')), 'off: nothing extra to load');
  // v22 Two faces: the two alternating faces are loaded first (so the preview's eager cap keeps them)
  const alt = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 22, fontRandOn: true, fontRandPick: 'alternate', fontRandList: ['cinzel'] } });
  const altAt = alt.indexOf('400 48px "Mickten"');
  assert.ok(altAt >= 0 && alt[altAt + 1] === '400 48px "Coolvetica"', 'Mickten then Coolvetica Rg, before the picked faces');
  assert.ok(alt.includes('400 48px "Coolvetica"'), 'the picked list (cinzel → Coolvetica Rg) stays loaded too');
  const custom = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 22, fontRandOn: true, fontRandPick: 'alternate', fontRandAltA: 'allura', fontRandAltB: 'playfair', fontRandList: ['cinzel'] } });
  const cAt = custom.indexOf('400 48px "Mickten"');
  assert.ok(cAt >= 0 && custom[cAt + 1] === '500 48px "Playfair Display"', 'the chosen faces take the two slots');
  assert.ok(custom.indexOf('400 48px "Coolvetica"') > cAt + 1);
  // alternate off (Random / In turn) does not add the two faces
  const rand = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 22, fontRandOn: true, fontRandPick: 'random', fontRandList: ['cinzel'] } });
  assert.ok(!rand.includes('400 48px "Mickten"'));
});

test('v22c Font changer: Two faces alternates EVERY big word itself (Mickten, Coolvetica Rg, Mickten, ...), whatever Use on / Every N say', () => {
  const s = settings({ fontRandOn: true, fontRandPick: 'alternate' });
  const plan = planOf(s);
  const bigs = plan.lines.filter((l) => l.big);
  const bigKeys = bigs.flatMap((l) => l.words.map((_, w) => `${l.index}:${w}`));
  const applied = (patch: Partial<Ourplaylist2Settings>) => bigs.flatMap((l) => l.words.map((_, w) => op2FontRandApplies(l, w, { ...s, ...patch })));
  assert.equal(bigKeys.length, 7, 'the plan has 7 big words');
  // default (Use on = First big word, Every 3): every big word still takes a face
  assert.deepEqual(applied({}), Array(7).fill(true), 'every big word by default');
  assert.deepEqual(applied({ fontRandApply: 'first' }), Array(7).fill(true), 'First big word does not skip big words in Two faces');
  assert.deepEqual(applied({ fontRandApply: 'last' }), Array(7).fill(true));
  assert.deepEqual(applied({ fontRandApply: 'every', fontRandEvery: 3 }), Array(7).fill(true));
  assert.ok(!op2FontRandApplies(plan.lines[0], 0, s), 'normal lines never');
  assert.equal(op2FontChoices(plan, { ...s, fontRandOn: false }, 7).size, 0);
  // the big words themselves alternate: 1st Mickten, 2nd Coolvetica Rg, 3rd Mickten, ...
  const map = op2FontChoices(plan, s, 7);
  assert.deepEqual([...map.keys()], bigKeys, 'every big word in plan order, no gaps');
  assert.deepEqual([...map.values()], ['mickten', 'coolvetica', 'mickten', 'coolvetica', 'mickten', 'coolvetica', 'mickten']);
  // the same for every Use on / Every N setting (Two faces ignores them)
  for (const patch of [{ fontRandApply: 'first' as const }, { fontRandApply: 'last' as const }, { fontRandApply: 'every' as const, fontRandEvery: 2 }, { fontRandApply: 'every' as const, fontRandEvery: 1 }]) {
    assert.deepEqual([...op2FontChoices(plan, { ...s, ...patch }, 7).values()], ['mickten', 'coolvetica', 'mickten', 'coolvetica', 'mickten', 'coolvetica', 'mickten'], JSON.stringify(patch));
  }
  // the seed never changes the alternation
  assert.deepEqual([...op2FontChoices(plan, s, 12345).values()].slice(0, 4), ['mickten', 'coolvetica', 'mickten', 'coolvetica']);
  // Face B first
  assert.deepEqual([...op2FontChoices(plan, { ...s, fontRandAltStart: 'b' }, 7).values()].slice(0, 4), ['coolvetica', 'mickten', 'coolvetica', 'mickten']);
  // the faces are customizable (any of the shared 19)
  assert.deepEqual([...op2FontChoices(plan, { ...s, fontRandAltA: 'bebas-neue', fontRandAltB: 'playfair' }, 7).values()].slice(0, 4), ['bebas-neue', 'playfair', 'bebas-neue', 'playfair']);
  // Random and In turn still honor First big word / Last big word / Every N
  const mickten = { ...s, fontRandPick: 'random' as const, fontRandList: ['mickten'] };
  assert.deepEqual([...op2FontChoices(plan, { ...mickten, fontRandApply: 'first' as const }, 7).values()], ['mickten', 'mickten', 'mickten']);
  assert.deepEqual([...op2FontChoices(plan, { ...mickten, fontRandApply: 'last' as const }, 7).values()], ['mickten', 'mickten', 'mickten']);
  assert.deepEqual([...op2FontChoices(plan, { ...mickten, fontRandApply: 'every' as const, fontRandEvery: 2 }, 7).values()], ['mickten', 'mickten', 'mickten', 'mickten']);
  assert.deepEqual([...op2FontChoices(plan, { ...mickten, fontRandApply: 'every' as const, fontRandEvery: 3 }, 7).values()], ['mickten', 'mickten', 'mickten']);
  assert.deepEqual([...op2FontChoices(plan, { ...mickten, fontRandApply: 'every' as const, fontRandEvery: 1 }, 7).values()], Array(7).fill('mickten'));
  // In turn with the two faces and Every 2nd: only every other big word changes, those alternate
  const cycle = { ...s, fontRandPick: 'cycle' as const, fontRandList: ['mickten', 'coolvetica'], fontRandApply: 'every' as const, fontRandEvery: 2 };
  const changedCycle = bigs.flatMap((l) => l.words.map((_, w) => op2FontRandApplies(l, w, cycle))).filter(Boolean).length;
  assert.equal(changedCycle, 4);
  assert.deepEqual([...op2FontChoices(plan, cycle, 7).values()], ['mickten', 'coolvetica', 'mickten', 'coolvetica']);
});
test('v22b Two faces: each face has its own letter case (Mickten First letter capital, Coolvetica Rg all lowercase by default)', () => {
  const s = settings({ fontRandOn: true, fontRandApply: 'every', fontRandEvery: 1, fontRandPick: 'alternate' });
  const plan = planOf(s);
  const choices = op2FontChoices(plan, s, 7);
  // the default alternation: Mickten in First letter capital, Coolvetica Rg in all lowercase
  assert.equal(op2FaceCaseOf('mickten', s), 'title');
  assert.equal(op2FaceCaseOf('coolvetica', s), 'lower');
  assert.equal(op2FaceWordText('ToNiGhT', 'mickten', s, 'TONIGHT'), 'Tonight');
  assert.equal(op2FaceWordText('WE', 'coolvetica', s, 'WE'), 'we');
  // the faces alternate, each drawing its own case: the big words "too much" / "for ever" / "so good now"
  // come out as Mickten "Too", Coolvetica Rg "much", Mickten "For", Coolvetica Rg "ever", ...
  const shownWords = [...choices.entries()].map(([k, fid]) => {
    const [li, wi] = k.split(':').map(Number);
    return op2FaceWordText(plan.lines.find((l) => l.index === li)!.words[wi], fid, s, '');
  });
  assert.deepEqual(shownWords, ['Too', 'much', 'For', 'ever', 'So', 'good', 'Now']);
  assert.deepEqual([...choices.values()].slice(0, 4), ['mickten', 'coolvetica', 'mickten', 'coolvetica']);
  // independent choices: Face A ALL UPPERCASE, Face B First letter capital
  const swapped = { ...s, fontRandAltACase: 'upper' as const, fontRandAltBCase: 'title' as const };
  assert.equal(op2FaceWordText('ToNiGhT', 'mickten', swapped, ''), 'TONIGHT');
  assert.equal(op2FaceWordText('we', 'coolvetica', swapped, ''), 'We');
  // all lowercase on both, or ALL UPPERCASE on both
  const bothLower = { ...s, fontRandAltACase: 'lower' as const, fontRandAltBCase: 'lower' as const };
  assert.equal(op2FaceWordText('ToNiGhT', 'mickten', bothLower, ''), 'tonight');
  assert.equal(op2FaceWordText('WE', 'coolvetica', bothLower, ''), 'we');
  const bothUpper = { ...s, fontRandAltACase: 'upper' as const, fontRandAltBCase: 'upper' as const };
  assert.equal(op2FaceWordText('ToNiGhT', 'mickten', bothUpper, ''), 'TONIGHT');
  assert.equal(op2FaceWordText('we', 'coolvetica', bothUpper, ''), 'WE');
  // 'same' falls back to the shared Letter case (these faces) setting, 'typed' keeps the lyric's own casing
  const same = { ...s, fontRandCase: 'sentence' as const, fontRandAltACase: 'same' as const, fontRandAltBCase: 'typed' as const };
  assert.equal(op2FaceCaseOf('mickten', same), 'sentence', 'same: follows the shared Letter case (these faces)');
  assert.equal(op2FaceWordText('ToNiGhT', 'mickten', same, 'AsBig'), 'Tonight');
  const bothSame = { ...same, fontRandCase: 'same' as const, fontRandAltBCase: 'same' as const };
  assert.equal(op2FaceWordText('ToNiGhT', 'coolvetica', bothSame, 'AsBig'), 'AsBig', 'shared case same as big words');
  assert.equal(op2FaceWordText('ToNiGhT', 'coolvetica', same, 'AsBig'), 'ToNiGhT', 'typed keeps the lyric casing');
  // custom faces: the case follows which face the word got, not the slot
  const custom = { ...s, fontRandAltA: 'bebas-neue', fontRandAltB: 'playfair', fontRandAltACase: 'upper' as const, fontRandAltBCase: 'lower' as const };
  assert.equal(op2FaceWordText('we', 'bebas-neue', custom, ''), 'WE');
  assert.equal(op2FaceWordText('WE', 'playfair', custom, ''), 'we');
  assert.equal(op2FaceWordText('we', 'mickten', custom, ''), 'we', 'a face outside the pair uses the shared case');
  // Random / In turn: the shared Letter case (these faces) setting still applies
  const rnd = { ...s, fontRandPick: 'random' as const, fontRandCase: 'upper' as const };
  assert.equal(op2FaceCaseOf('mickten', rnd), 'upper');
  assert.equal(op2FaceWordText('tonight', 'mickten', rnd, ''), 'TONIGHT');
  // no changed face: the big word's own case
  assert.equal(op2FaceCaseOf(undefined, s), s.fontRandCase);
});

test('v22d Two faces: Face A size / Face B size are independent (60 - 140 %); Random / In turn keep the shared Font size', () => {
  const s = settings({ fontRandOn: true, fontRandPick: 'alternate', fontRandAltASize: 130, fontRandAltBSize: 70, fontRandSize: 95 });
  // each face of the pair draws at its own size
  assert.equal(op2FaceSizeOf('mickten', s), 130);
  assert.equal(op2FaceSizeOf('coolvetica', s), 70);
  // a word in neither face, or no face at all, uses the shared Font size
  assert.equal(op2FaceSizeOf('playfair', s), 95);
  assert.equal(op2FaceSizeOf(undefined, s), 95);
  // Face B first only swaps the order: the faces keep their own sizes
  const bFirst = { ...s, fontRandAltStart: 'b' as const };
  assert.equal(op2FaceSizeOf('mickten', bFirst), 130);
  assert.equal(op2FaceSizeOf('coolvetica', bFirst), 70);
  // custom faces: the size follows which face the word got
  const custom = { ...s, fontRandAltA: 'playfair', fontRandAltB: 'berkshireswash' };
  assert.equal(op2FaceSizeOf('playfair', custom), 130);
  assert.equal(op2FaceSizeOf('berkshireswash', custom), 70);
  // Random / In turn: the shared Font size for every face (the per-face sizes do nothing there)
  for (const pick of ['random', 'cycle'] as const) {
    const o = { ...s, fontRandPick: pick };
    assert.equal(op2FaceSizeOf('mickten', o), 95, pick);
    assert.equal(op2FaceSizeOf('coolvetica', o), 95, pick);
  }
  // saved per style; a save from before v22d (no keys) reads 100 % for both faces
  const saved = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, fontRandAltASize: 140, fontRandAltBSize: 60 } } as never);
  assert.deepEqual([saved.fontRandAltASize, saved.fontRandAltBSize], [140, 60]);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 22, fontRandOn: true, fontRandPick: 'alternate' } } as never);
  assert.deepEqual([old.fontRandAltASize, old.fontRandAltBSize], [100, 100]);
  assert.equal(op2FaceSizeOf('mickten', old), 100);
  assert.equal(op2FaceSizeOf('coolvetica', old), 100);
});

test('v22 letter case: ALL UPPERCASE, all lowercase, Title Case, Sentence case, As typed (apostrophes kept)', () => {
  assert.equal(op2CaseText("don't stop the music", 'upper'), "DON'T STOP THE MUSIC");
  assert.equal(op2CaseText("DON'T STOP THE MUSIC", 'lower'), "don't stop the music");
  assert.equal(op2CaseText("don't stop the music", 'title'), "Don't Stop The Music");
  assert.equal(op2CaseText("don't stop the music", 'sentence'), "Don't stop the music");
  assert.equal(op2CaseText("HeLLo WoRLD", 'sentence'), 'Hello world');
  assert.equal(op2CaseText("HeLLo WoRLD", 'typed'), "HeLLo WoRLD");
  assert.equal(op2CaseText('', 'title'), '');
  assert.equal(op2CaseText('rock & roll', 'title'), 'Rock & Roll');
  assert.equal(op2CaseText('éclair au chocolat', 'sentence'), 'Éclair au chocolat');
  // every mode is a pure function (same word, same result)
  for (const m of OP2_WORD_CASES) assert.equal(op2CaseText('Tonight', m), op2CaseText('Tonight', m));
});

// ---- 4. Fade in text -------------------------------------------------------------------------------------

test('fade: every Nth normal line; each word eases in from its first step, clean start and end', () => {
  const s = settings({ fadeOn: true, fadeEvery: 2, fadeMs: 400, fadeRise: 100 });
  const plan = planOf(s);
  const normals = plan.lines.filter((l) => !l.big);
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, s)), [true, false, true, false]);
  assert.ok(!op2FadeApplies(plan, plan.lines[1], s), 'never a big screen');
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, { ...s, fadeEvery: 1 })), [true, true, true, true]);
  const l0 = normals[0];
  const t1 = op2WordShownAt(l0, 1);
  const cap = 50;
  const start = op2FadeAt(l0, 1, t1, s, cap);
  assert.equal(start.a, 0);
  assert.ok(Math.abs(start.dy - cap * 0.12) < 1e-9, 'starts lower by the rise');
  const done = op2FadeAt(l0, 1, t1 + 0.4, s, cap);
  assert.deepEqual(done, { a: 1, dy: 0 });
  let prev = -1;
  for (let i = 0; i <= 40; i++) {
    const f = op2FadeAt(l0, 1, t1 + (0.4 * i) / 40, s, cap);
    assert.ok(f.a >= prev);
    prev = f.a;
  }
  assert.equal(op2FadeAt(l0, 1, t1 + 0.2, { ...s, fadeRise: 0 }, cap).dy, 0);
});

// ---- previews --------------------------------------------------------------------------------------------

test('previews: each effect on (on every line / word), only in the live player, never in an export, saved settings untouched', () => {
  // 2027-01-02: a preview turns the Effects pattern off, so the effect shows its own pattern
  assert.deepEqual(op2TextFxPreviewPatch('sweep'), { sweepOn: true, sweepPick: 'all', sweepEvery: 1, fxOrderOn: false });
  assert.deepEqual(op2TextFxPreviewPatch('fade'), { fadeOn: true, fadeKind: 'normal', fadePick: 'all', fadeEvery: 1, fxOrderOn: false });
  assert.equal(op2PreviewApplies({ livePreview: true }), true);
  assert.equal(op2PreviewApplies({ livePreview: true, exporting: true }), false);
  assert.equal(op2PreviewApplies({}), false);
  const s = settings({ fontRandOn: false });
  const before = JSON.stringify(s);
  const shown = op2PreviewSettings(s, op2EffectPreview('font', s));
  assert.equal(shown.fontRandOn, true);
  assert.equal(shown.fontRandEvery, 1);
  assert.equal(JSON.stringify(s), before);
  // v22: the Font changer preview keeps Two faces when it is picked (Random / In turn preview as In turn)
  assert.equal(op2EffectPreview('font', settings({ fontRandPick: 'alternate' })).patch.fontRandPick, 'alternate');
  assert.equal(op2EffectPreview('font', settings({ fontRandPick: 'alternate' })).patch.fontRandEvery, 1);
  assert.equal(op2EffectPreview('font', settings({ fontRandPick: 'random' })).patch.fontRandPick, 'cycle');
  assert.equal(op2EffectPreview('big', settings({ bigRule: 'none' })).patch.bigRule, 'alternate');
  assert.equal(OP2_PREVIEW_SCOPE, 'ourplaylist-v2');
});

test('sweep colour: opposite colour of the combo by default (the style stays two colours), white, own colour; old saves map', () => {
  assert.equal(op2SweepColor({ sweepColorMode: 'opposite', sweepColor: '#123456' }, '#A6D8FA', '#00314D'), '#00314D');
  assert.equal(op2SweepColor({ sweepColorMode: 'opposite', sweepColor: '#123456' }, '#00314D', '#A6D8FA'), '#A6D8FA');
  assert.equal(op2SweepColor({ sweepColorMode: 'white', sweepColor: '#123456' }, '#A6D8FA', '#00314D'), '#FFFFFF');
  assert.equal(op2SweepColor({ sweepColorMode: 'custom', sweepColor: '#123456' }, '#A6D8FA', '#00314D'), '#123456');
  assert.equal(OP2_TEXTFX_DEFAULTS.sweepColorMode, 'opposite');
  assert.equal(sanitizeOp2TextFx({ sweepColorMode: 'auto' }).sweepColorMode, 'opposite', 'pre-v21 "the two colours" = opposite inside');
  assert.equal(sanitizeOp2TextFx({ sweepLook: 'line' }).sweepLook, 'shine', 'the old "line over the text" reads as inside the letters');
});
