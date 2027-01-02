/**
 * ourplaylist v2 v23 (2027-01-01): the effect patterns (which lines / words an effect takes) and the
 * four effects of reference clips 1000043260 / 1000043261 (Ghost big word, Circle iris, Big-word zoom
 * burst, Band backdrop). Settings / sanitize, pattern targeting on the v20 effects (their defaults
 * keep the old look) and the pure timing of the new ones.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OP2_VERSION, buildOp2Plan, ourplaylist2Settings, type Op2Plan, type Ourplaylist2Settings } from './ourplaylist2Style';
import {
  OP2_TEXTFX_DEFAULTS,
  OP2_TEXTFX_RANGES,
  op2BandAt,
  op2EveryNth,
  op2FadeApplies,
  op2FadePattern,
  op2GhostApplies,
  op2IrisAt,
  op2NormalOrdinal,
  op2SpacingApplies,
  op2SpacingEm,
  op2SpacingPattern,
  op2SweepWindow,
  op2TextFxPreviewPatch,
  op2WordShownAt,
  op2ZoomAt,
  sanitizeOp2TextFx,
} from './op2TextFx';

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

// ---- settings / sanitize -----------------------------------------------------------------------------------

test('v23 defaults: the four new effects off, the patterns keep the old look', () => {
  const d = OP2_TEXTFX_DEFAULTS;
  assert.equal(d.ghostOn, false);
  assert.equal(d.irisOn, false);
  assert.equal(d.zoomOn, false);
  assert.equal(d.bandOn, false);
  assert.deepEqual(d.ghostPattern, { kind: 'normal', pick: 'all', every: 2, picked: [] });
  assert.deepEqual(d.irisPattern, { kind: 'both', pick: 'all', every: 2, picked: [] });
  // the reference clip 1000043261: the first word of each big screen comes in huge
  assert.deepEqual(d.zoomPattern, { kind: 'big', pick: 'first', every: 2, picked: [] });
  assert.deepEqual(d.bandPattern, { kind: 'normal', pick: 'all', every: 2, picked: [] });
  // old behaviour: sweep counted every sweepEvery-th line / word, spacing the big words, fade every fadeEvery-th normal line
  assert.equal(d.sweepPick, 'every');
  assert.deepEqual(d.sweepPicked, []);
  assert.equal(d.spacingKind, 'big');
  assert.equal(d.spacingPick, 'all');
  assert.equal(d.fadeKind, 'normal');
  assert.equal(d.fadePick, 'every');
  assert.equal(d.fadeEvery, 1);
  // a fresh style carries them
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never);
  assert.equal(s.ghostOn, false);
  assert.equal(s.irisOn, false);
  assert.equal(s.zoomOn, false);
  assert.equal(s.bandOn, false);
  assert.equal(s.ghostSize, 44);
  assert.equal(s.ghostOpacity, 22);
  assert.equal(s.ghostCase, 'upper');
  assert.equal(s.irisFrom, 0);
  assert.equal(s.irisTo, 100);
  assert.equal(s.irisPace, 100);
  assert.equal(s.zoomFrom, 300);
  assert.equal(s.zoomMs, 100);
  assert.equal(s.zoomEase, 'out');
  assert.equal(s.bandHeight, 62);
  assert.equal(s.bandY, 0);
  assert.equal(s.bandWave, 35);
  assert.equal(s.bandIn, 'cut');
  assert.equal(s.bandOut, 'wipeLeft');
  assert.equal(s.bandMs, 240);
  // a saved style keeps what it has, and an old save reads the defaults
  const kept = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, ghostOn: true, ghostSize: 70, bandOn: true, bandOut: 'close', zoomFrom: 420, zoomPattern: { kind: 'big', pick: 'picked', every: 3, picked: [1, 3] }, sweepPick: 'picked', sweepPicked: [2] } } as never);
  assert.equal(kept.ghostOn, true);
  assert.equal(kept.ghostSize, 70);
  assert.equal(kept.bandOut, 'close');
  assert.equal(kept.zoomFrom, 420);
  assert.deepEqual(kept.zoomPattern, { kind: 'big', pick: 'picked', every: 3, picked: [1, 3] });
  assert.equal(kept.sweepPick, 'picked');
  assert.deepEqual(kept.sweepPicked, [2]);
});

test('v23 sanitize: new fields clamp, unknown choices fall back, patterns and picked lists cleaned', () => {
  const r = sanitizeOp2TextFx({
    ghostOn: 'yes',
    ghostOpacity: 500,
    ghostSize: 1,
    ghostCase: 'sideways',
    ghostPattern: { kind: 'nope', pick: 'nope', every: 99, picked: '1, 3-4' },
    irisOn: 1,
    irisFrom: -50,
    irisTo: 999,
    irisPace: 1,
    irisSoft: 999,
    irisReverse: 'x',
    zoomOn: true,
    zoomFrom: 10,
    zoomMs: 9999,
    zoomEase: 'boing',
    zoomPattern: { kind: 'big', pick: 'picked', picked: [2, 2, 0] },
    bandOn: true,
    bandHeight: 0,
    bandY: 999,
    bandWave: -5,
    bandIn: 'x',
    bandOut: 'y',
    bandMs: 1,
    bandPattern: 'nope',
    sweepPick: 'x',
    sweepPicked: '2, 4-5',
    spacingKind: 'x',
    spacingPick: 'last',
    spacingEvery: 0,
    spacingPicked: [3],
    fadeKind: 'big',
    fadePick: 'x',
    fadePicked: '7',
  });
  assert.equal(r.ghostOn, false);
  assert.equal(r.ghostOpacity, OP2_TEXTFX_RANGES.ghostOpacity[1]);
  assert.equal(r.ghostSize, OP2_TEXTFX_RANGES.ghostSize[0]);
  assert.equal(r.ghostCase, 'upper');
  assert.deepEqual(r.ghostPattern, { kind: 'normal', pick: 'all', every: 12, picked: [1, 3, 4] });
  assert.equal(r.irisOn, false);
  assert.equal(r.irisFrom, 0);
  assert.equal(r.irisTo, 150);
  assert.equal(r.irisPace, 30);
  assert.equal(r.irisSoft, 40);
  assert.equal(r.irisReverse, false);
  assert.equal(r.zoomOn, true);
  assert.equal(r.zoomFrom, 100);
  assert.equal(r.zoomMs, 600);
  assert.equal(r.zoomEase, 'out');
  assert.deepEqual(r.zoomPattern, { kind: 'big', pick: 'picked', every: 2, picked: [2] });
  assert.equal(r.bandOn, true);
  assert.equal(r.bandHeight, 20);
  assert.equal(r.bandY, 40);
  assert.equal(r.bandWave, 0);
  assert.equal(r.bandIn, 'cut');
  assert.equal(r.bandOut, 'wipeLeft');
  assert.equal(r.bandMs, 60);
  assert.deepEqual(r.bandPattern, { kind: 'normal', pick: 'all', every: 2, picked: [] });
  assert.equal(r.sweepPick, 'every');
  assert.deepEqual(r.sweepPicked, [2, 4, 5]);
  assert.equal(r.spacingKind, 'big');
  assert.equal(r.spacingPick, 'last');
  assert.equal(r.spacingEvery, 1);
  assert.deepEqual(r.spacingPicked, [3]);
  assert.equal(r.fadeKind, 'big');
  assert.equal(r.fadePick, 'every');
  assert.deepEqual(r.fadePicked, [7]);
  // an empty save is the defaults
  assert.deepEqual(sanitizeOp2TextFx({}), OP2_TEXTFX_DEFAULTS);
  // valid choices pass through untouched
  const ok = sanitizeOp2TextFx({ ghostOn: true, ghostCase: 'lower', ghostPattern: { kind: 'normal', pick: 'first', every: 3, picked: [] }, irisOn: true, irisReverse: true, zoomEase: 'snap', bandIn: 'open', bandOut: 'wipeRight' });
  assert.equal(ok.ghostOn, true);
  assert.equal(ok.ghostCase, 'lower');
  assert.deepEqual(ok.ghostPattern, { kind: 'normal', pick: 'first', every: 3, picked: [] });
  assert.equal(ok.irisReverse, true);
  assert.equal(ok.zoomEase, 'snap');
  assert.equal(ok.bandIn, 'open');
  assert.equal(ok.bandOut, 'wipeRight');
});

// ---- patterns on the v20 effects ---------------------------------------------------------------------------

test('v23 sweep pattern: kind + pick honoured; the old sweepEvery behaviour is unchanged', () => {
  const s0 = settings({ sweepOn: true, sweepTarget: 'both', sweepEvery: 2 });
  const plan = planOf(s0);
  const normals = plan.lines.filter((l) => !l.big);
  const bigs = plan.lines.filter((l) => l.big);
  assert.ok(normals.length >= 3 && bigs.length >= 2);
  const win = (s: Ourplaylist2Settings, l: Op2Plan['lines'][number], w: number | null) => op2SweepWindow(plan, l, w, s) !== null;
  const all = { ...s0, sweepPick: 'all' as const };
  // normal lines: a sweep exactly when the pattern takes the line (and the time on screen fits the shortest sweep)
  normals.forEach((l, i) => {
    assert.equal(win(s0, l, null), win(all, l, null) && op2EveryNth(op2NormalOrdinal(plan, l), s0.sweepEvery));
    assert.equal(win({ ...s0, sweepPick: 'first' }, l, null), win(all, l, null) && i === 0);
    assert.equal(win({ ...s0, sweepPick: 'last' }, l, null), win(all, l, null) && i === normals.length - 1);
    assert.equal(win({ ...s0, sweepPick: 'picked', sweepPicked: [2] }, l, null), win(all, l, null) && i === 1);
  });
  // big words: counted over all the big words of the song
  const words = bigs.flatMap((l) => l.words.map((_, w) => ({ l, w })));
  words.forEach(({ l, w }, i) => {
    assert.equal(win(s0, l, w), win(all, l, w) && i % s0.sweepEvery === 0);
    assert.equal(win({ ...s0, sweepPick: 'first' }, l, w), win(all, l, w) && i === 0);
    assert.equal(win({ ...s0, sweepPick: 'last' }, l, w), win(all, l, w) && i === words.length - 1);
    assert.equal(win({ ...s0, sweepPick: 'picked', sweepPicked: [2, 4] }, l, w), win(all, l, w) && (i === 1 || i === 3));
  });
  // the sweep's kind still comes from sweepTarget
  assert.equal(normals.some((l) => win({ ...s0, sweepTarget: 'big', sweepPick: 'all' }, l, null)), false);
  assert.equal(bigs.some((l) => win({ ...s0, sweepTarget: 'normal', sweepPick: 'all' }, l, 0)), false);
});

test('v23 spacing pattern: normal words open too; the default is the big words only', () => {
  const s0 = settings({ spacingOn: true, spacingIntensity: 100, spacingDir: 'out', spacingPace: 100 });
  const plan = planOf(s0);
  const normal = plan.lines.find((l) => !l.big)!;
  const big = plan.lines.find((l) => l.big)!;
  const tN = op2WordShownAt(normal, 0) + 10; // well after the word's animation: at its widest
  const tB = op2WordShownAt(big, 0) + 10;
  // default: big words only (as before)
  assert.equal(op2SpacingEm(normal, 0, tN, s0), 0);
  assert.equal(op2SpacingApplies(normal, 0, s0), false);
  assert.ok(op2SpacingEm(big, 0, tB, s0) > 0);
  // kind Normal words: the normal line's words open, the big word gets none
  const sn = { ...s0, spacingKind: 'normal' as const };
  assert.ok(op2SpacingEm(normal, 0, tN, sn) > 0);
  assert.equal(op2SpacingEm(big, 0, tB, sn), 0);
  assert.equal(op2SpacingApplies(normal, 0, sn), true);
  // both: both kinds
  const sb = { ...s0, spacingKind: 'both' as const };
  assert.ok(op2SpacingEm(normal, 0, tN, sb) > 0 && op2SpacingEm(big, 0, tB, sb) > 0);
  // pick: first / last / every Nth / picked words of the line
  const n = normal.words.length;
  const row = (p: Partial<Ourplaylist2Settings>) => normal.words.map((_, w) => op2SpacingApplies(normal, w, { ...sn, ...p }));
  assert.deepEqual(row({ spacingPick: 'all' }), normal.words.map(() => true));
  assert.deepEqual(row({ spacingPick: 'first' }), normal.words.map((_, w) => w === 0));
  assert.deepEqual(row({ spacingPick: 'last' }), normal.words.map((_, w) => w === n - 1));
  assert.deepEqual(row({ spacingPick: 'every', spacingEvery: 2 }), normal.words.map((_, w) => w % 2 === 0));
  assert.deepEqual(row({ spacingPick: 'picked', spacingPicked: [2] }), normal.words.map((_, w) => w === 1));
  // off: nothing; the pattern helper reads the saved fields
  assert.equal(op2SpacingApplies(normal, 0, { ...sn, spacingOn: false }), false);
  assert.equal(op2SpacingEm(normal, 0, tN, { ...sn, spacingOn: false }), 0);
  assert.deepEqual(op2SpacingPattern(s0), { kind: 'big', pick: 'all', every: 2, picked: [] });
  // a word the pattern skips stays at the font's own spacing all the way through
  assert.equal(op2SpacingEm(normal, 1, op2WordShownAt(normal, 1) + 0.1, { ...sn, spacingPick: 'first' }), 0);
});

test('v23 fade pattern: the default is every normal line (as before); first / last / every Nth / picked', () => {
  const s0 = settings({ fadeOn: true, fadeEvery: 1 });
  const plan = planOf(s0);
  const normals = plan.lines.filter((l) => !l.big);
  const big = plan.lines.find((l) => l.big)!;
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, s0)), normals.map(() => true));
  assert.equal(op2FadeApplies(plan, big, s0), false);
  assert.equal(op2FadeApplies(plan, big, { ...s0, fadeKind: 'both' as const }), true);
  // every Nth normal line (fadeEvery) as before
  const s2 = { ...s0, fadeEvery: 2 };
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, s2)), normals.map((_, i) => i % 2 === 0));
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, { ...s0, fadePick: 'first' as const })), normals.map((_, i) => i === 0));
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, { ...s0, fadePick: 'last' as const })), normals.map((_, i) => i === normals.length - 1));
  assert.deepEqual(normals.map((l) => op2FadeApplies(plan, l, { ...s0, fadePick: 'picked' as const, fadePicked: [2, 3] })), normals.map((_, i) => i === 1 || i === 2));
  assert.deepEqual(op2FadePattern(s0), { kind: 'normal', pick: 'every', every: 1, picked: [] });
  assert.equal(normals.some((l) => op2FadeApplies(plan, l, { ...s0, fadeOn: false })), false);
});

// ---- the four v23 effects ----------------------------------------------------------------------------------

test('v23 ghost big word: off by default; its pattern picks the normal words', () => {
  const s0 = settings({ ghostOn: true });
  const plan = planOf(s0);
  const normal = plan.lines.find((l) => !l.big)!;
  const big = plan.lines.find((l) => l.big)!;
  assert.equal(op2GhostApplies(normal, 0, s0), true);
  assert.equal(op2GhostApplies(normal, 1, s0), true);
  assert.equal(op2GhostApplies(big, 0, s0), false);
  assert.equal(op2GhostApplies(normal, 0, { ...s0, ghostOn: false }), false);
  const last = { kind: 'normal' as const, pick: 'last' as const, every: 2, picked: [] };
  assert.deepEqual(normal.words.map((_, w) => op2GhostApplies(normal, w, { ...s0, ghostPattern: last })), normal.words.map((_, w) => w === normal.words.length - 1));
  const picked = { kind: 'normal' as const, pick: 'picked' as const, every: 2, picked: [2] };
  assert.deepEqual(normal.words.map((_, w) => op2GhostApplies(normal, w, { ...s0, ghostPattern: picked })), normal.words.map((_, w) => w === 1));
  assert.equal(op2GhostApplies(normal, 0, settings({})), false);
});

test('v23 circle iris: grows linearly from irisFrom to irisTo over the pace of the line, centre of the frame', () => {
  const s0 = settings({ irisOn: true, irisPattern: { kind: 'both', pick: 'all', every: 2, picked: [] }, irisFrom: 0, irisTo: 100, irisPace: 100, irisSoft: 0, irisReverse: false });
  const plan = planOf(s0);
  const l = plan.lines[0];
  const W = 1280;
  const H = 720;
  const rMax = Math.hypot(W / 2, H / 2);
  const mid = (l.start + l.end) / 2;
  assert.equal(op2IrisAt(plan, l, l.start - 0.01, s0, W, H), null);
  assert.equal(op2IrisAt(plan, l, l.end, s0, W, H), null);
  assert.equal(op2IrisAt(plan, l, mid, { ...s0, irisOn: false }, W, H), null);
  const a = op2IrisAt(plan, l, l.start, s0, W, H)!;
  assert.equal(a.cx, W / 2);
  assert.equal(a.cy, H / 2);
  assert.equal(a.r, 0);
  assert.equal(a.cover, false);
  const m = op2IrisAt(plan, l, mid, s0, W, H)!;
  assert.ok(Math.abs(m.r - rMax / 2) < 1e-6);
  assert.equal(m.cover, false);
  // by the last moment on screen it is (just about) the frame's corner; with irisTo over 100 % it covers the frame
  const e = op2IrisAt(plan, l, l.end - 1e-6, s0, W, H)!;
  assert.ok(Math.abs(e.r - rMax) < 1e-2);
  assert.equal(e.cover, false);
  const big2 = op2IrisAt(plan, l, l.end - 1e-3, { ...s0, irisTo: 150 }, W, H)!;
  assert.ok(big2.r > rMax && big2.cover);
  // half pace: by the middle of the line it is already at the frame's corner
  const hp = op2IrisAt(plan, l, mid, { ...s0, irisPace: 50 }, W, H)!;
  assert.ok(Math.abs(hp.r - rMax) < 1e-6);
  // reversed: starts wide (150 % covers the frame) and shrinks
  const rv = op2IrisAt(plan, l, l.start, { ...s0, irisTo: 150, irisReverse: true }, W, H)!;
  assert.ok(Math.abs(rv.r - rMax * 1.5) < 1e-6 && rv.cover);
  // soft edge: soft % of the radius
  const sf = op2IrisAt(plan, l, mid, { ...s0, irisSoft: 20 }, W, H)!;
  assert.ok(Math.abs(sf.soft - m.r * 0.2) < 1e-6);
  // from / to: a smaller start and end radius
  const small = op2IrisAt(plan, l, l.start, { ...s0, irisFrom: 30, irisTo: 60 }, W, H)!;
  assert.ok(Math.abs(small.r - rMax * 0.3) < 1e-6);
  assert.ok(Math.abs(op2IrisAt(plan, l, mid, { ...s0, irisFrom: 30, irisTo: 60 }, W, H)!.r - rMax * 0.45) < 1e-6);
  // pattern: big screens only → a normal line takes none
  assert.equal(op2IrisAt(plan, l, mid, { ...s0, irisPattern: { kind: 'big', pick: 'all', every: 2, picked: [] } }, W, H), null);
  // default: off
  assert.equal(op2IrisAt(plan, l, mid, settings({}), W, H), null);
});

test('v23 big-word zoom burst: comes in at zoomFrom %, settles to 100 % over zoomMs; the pattern picks the big words', () => {
  const s0 = settings({ zoomOn: true, zoomPattern: { kind: 'big', pick: 'all', every: 2, picked: [] }, zoomFrom: 300, zoomMs: 100, zoomEase: 'out' });
  const plan = planOf(s0);
  const big = plan.lines.find((l) => l.big)!;
  const normal = plan.lines.find((l) => !l.big)!;
  assert.ok(big.words.length >= 2);
  const t0 = op2WordShownAt(big, 0);
  assert.equal(op2ZoomAt(big, 0, t0, s0), 3);
  assert.equal(op2ZoomAt(big, 0, t0 - 0.01, s0), 1);
  assert.equal(op2ZoomAt(big, 0, t0 + 0.1, s0), 1);
  // fast settle: ease-out cubic, 1.25 at the half-way point
  assert.ok(Math.abs(op2ZoomAt(big, 0, t0 + 0.05, s0) - 1.25) < 1e-9);
  // smooth: eased both ends, so it is still bigger early on
  assert.ok(op2ZoomAt(big, 0, t0 + 0.02, { ...s0, zoomEase: 'smooth' }) > op2ZoomAt(big, 0, t0 + 0.02, s0));
  // snap: holds the full size, then its own
  assert.equal(op2ZoomAt(big, 0, t0 + 0.04, { ...s0, zoomEase: 'snap' }), 3);
  assert.equal(op2ZoomAt(big, 0, t0 + 0.06, { ...s0, zoomEase: 'snap' }), 1);
  // normal lines never zoom; off never zooms; 100 % is no zoom at all
  assert.equal(op2ZoomAt(normal, 0, t0, s0), 1);
  assert.equal(op2ZoomAt(big, 0, t0, { ...s0, zoomOn: false }), 1);
  assert.equal(op2ZoomAt(big, 0, t0, { ...s0, zoomFrom: 100 }), 1);
  // pattern: the first word of each big screen only (the default)
  const sDef = settings({ zoomOn: true });
  assert.deepEqual(sDef.zoomPattern, { kind: 'big', pick: 'first', every: 2, picked: [] });
  assert.equal(op2ZoomAt(big, 0, op2WordShownAt(big, 0), sDef), 3);
  assert.equal(op2ZoomAt(big, 1, op2WordShownAt(big, 1), sDef), 1);
  // picked words / last word
  assert.equal(op2ZoomAt(big, 1, op2WordShownAt(big, 1), { ...sDef, zoomPattern: { kind: 'big', pick: 'picked', every: 2, picked: [2] } }), 3);
  assert.equal(op2ZoomAt(big, big.words.length - 1, op2WordShownAt(big, big.words.length - 1), { ...sDef, zoomPattern: { kind: 'big', pick: 'last', every: 2, picked: [] } }), 3);
  // kind Normal words: no big word zooms
  assert.equal(op2ZoomAt(big, 0, t0, { ...s0, zoomPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] } }), 1);
});

test('v23 band backdrop: a full-width band of the text colour, its height / position / wave, in and out', () => {
  const s0 = settings({ bandOn: true, bandPattern: { kind: 'both', pick: 'all', every: 2, picked: [] }, bandHeight: 60, bandY: 0, bandWave: 50, bandIn: 'cut', bandOut: 'cut', bandMs: 200 });
  const plan = planOf(s0);
  const l = plan.lines[0];
  const W = 1280;
  const H = 720;
  const mid = (l.start + l.end) / 2;
  const b = op2BandAt(plan, l, mid, s0, W, H)!;
  assert.equal(b.x0, 0);
  assert.equal(b.x1, W);
  assert.ok(Math.abs(b.y1 - b.y0 - H * 0.6) < 1e-6);
  assert.ok(Math.abs((b.y0 + b.y1) / 2 - H / 2) < 1e-6);
  assert.ok(Math.abs(b.wave - H * 0.03 * 0.5) < 1e-9);
  // position: bandY % of the frame height from the middle (negative = higher)
  const hi = op2BandAt(plan, l, mid, { ...s0, bandY: -20 }, W, H)!;
  assert.ok(Math.abs((hi.y0 + hi.y1) / 2 - (H / 2 - H * 0.2)) < 1e-6);
  // outside the line: none; off: none; pattern: big only → none on a normal line
  assert.equal(op2BandAt(plan, l, l.start - 0.01, s0, W, H), null);
  assert.equal(op2BandAt(plan, l, l.end, s0, W, H), null);
  assert.equal(op2BandAt(plan, l, mid, { ...s0, bandOn: false }, W, H), null);
  assert.equal(op2BandAt(plan, l, mid, { ...s0, bandPattern: { kind: 'big', pick: 'all', every: 2, picked: [] } }, W, H), null);
  // comes in: cut = full at once
  const cut = op2BandAt(plan, l, l.start, s0, W, H)!;
  assert.ok(Math.abs(cut.y1 - cut.y0 - H * 0.6) < 1e-6);
  // open: grows from the middle (nothing at the very start, 87.5 % of the height at the half)
  assert.equal(op2BandAt(plan, l, l.start, { ...s0, bandIn: 'open' }, W, H), null);
  const openHalf = op2BandAt(plan, l, l.start + 0.1, { ...s0, bandIn: 'open' }, W, H)!;
  assert.ok(Math.abs(openHalf.y1 - openHalf.y0 - H * 0.6 * 0.875) < 1e-6);
  // wipe: left to right (x1 at 87.5 % of the width at the half)
  assert.equal(op2BandAt(plan, l, l.start, { ...s0, bandIn: 'wipe' }, W, H), null);
  assert.ok(Math.abs(op2BandAt(plan, l, l.start + 0.1, { ...s0, bandIn: 'wipe' }, W, H)!.x1 - W * 0.875) < 1e-6);
  // goes out over the last bandMs: retracts to the left / right, or closes to the middle
  assert.ok(Math.abs(op2BandAt(plan, l, l.end - 0.1, { ...s0, bandOut: 'wipeLeft' }, W, H)!.x1 - W * 0.5) < 1e-6);
  assert.ok(Math.abs(op2BandAt(plan, l, l.end - 0.1, { ...s0, bandOut: 'wipeRight' }, W, H)!.x0 - W * 0.5) < 1e-6);
  const close = op2BandAt(plan, l, l.end - 0.1, { ...s0, bandOut: 'close' }, W, H)!;
  assert.ok(Math.abs(close.y1 - close.y0 - H * 0.6 * 0.5) < 1e-6);
  // gone by the very end (retracted / closed to nothing)
  assert.equal(op2BandAt(plan, l, l.end - 1e-6, { ...s0, bandOut: 'wipeLeft' }, W, H), null);
  assert.equal(op2BandAt(plan, l, l.end - 1e-6, { ...s0, bandOut: 'close' }, W, H), null);
  // default: off
  assert.equal(op2BandAt(plan, l, mid, settings({}), W, H), null);
});

// ---- previews ----------------------------------------------------------------------------------------------

test('v23 previews: each new effect on, on every line / word', () => {
  // 2027-01-02: a preview turns the Effects pattern off, so the effect shows its own pattern (not its step in the order)
  assert.deepEqual(op2TextFxPreviewPatch('ghost'), { ghostOn: true, ghostPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] }, fxOrderOn: false });
  assert.deepEqual(op2TextFxPreviewPatch('iris'), { irisOn: true, irisPattern: { kind: 'both', pick: 'all', every: 2, picked: [] }, fxOrderOn: false });
  assert.deepEqual(op2TextFxPreviewPatch('zoom'), { zoomOn: true, zoomPattern: { kind: 'big', pick: 'all', every: 1, picked: [] }, fxOrderOn: false });
  assert.deepEqual(op2TextFxPreviewPatch('band'), { bandOn: true, bandPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] }, fxOrderOn: false });
  // the v20 previews now lay their pattern over the saved one (every line / word, as before)
  assert.deepEqual(op2TextFxPreviewPatch('spacing'), { spacingOn: true, spacingKind: 'big', spacingPick: 'all', fxOrderOn: false });
  assert.deepEqual(op2TextFxPreviewPatch('sweep'), { sweepOn: true, sweepPick: 'all', sweepEvery: 1, fxOrderOn: false });
});
