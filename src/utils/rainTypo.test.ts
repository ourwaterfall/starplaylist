import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RAIN_TYPO_EFFECTS,
  RAIN_TYPO_HINTS,
  RAIN_TYPO_LABELS,
  SLASH_BAND,
  TUNNEL_RINGS,
  isRainTypo,
  rainTypoActive,
  rainTypoCellFill,
  rainTypoCellPx,
  rainTypoEase,
  rainTypoExit,
  rainTypoGlide,
  rainTypoGrid,
  rainTypoIris,
  rainTypoLine,
  rainTypoRings,
  rainTypoSlash,
  rainTypoStack,
  rainTypoWipe,
  rainTypoWrap,
  slashExtent,
} from './rainTypo';
import { RAIN_EFFECTS, RAIN_EFFECT_LABELS, RAIN_LYRICS_V1_DEFAULTS, RAIN_TYPO_WEIGHT, planRain, rainLyricsV1Settings, rainResetToReference, type RainLyricsV1Settings } from './rainLyricsV1Style';
import { presetDefaults } from './styleSettings';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
const REF: LyricLine[] = [
  L([["that's", 0], ['the', 0.333], ['best', 0.6], ['part', 1.033]], 1.8),
  L([['baby,', 1.8], ['the', 2.033], ['trust', 2.3]], 2.967),
  L([['TRUST', 2.967], ['ME', 3.5]], 3.9),
  L([['I', 3.9], ['got', 4.167], ["nothin'", 4.433], ['for', 4.9], ['you', 5.167]], 5.433),
  L([['OTHER', 5.433], ['THAN', 5.8], ['LOVE', 6.067]], 6.6),
  L([['I', 6.933], ['can', 7.167], ['see', 7.333], ['it', 7.533]], 7.83),
];
const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });
const FRAMES: Array<[number, number]> = [
  [1080, 1920],
  [1920, 1080],
  [360, 640],
  [640, 360],
];
// advances (em) of short to very long words in a narrow caps face, a 0.72 em cap, a 0.25 em space
const ADV = [0.9, 3.1, 1.6, 2.2, 4.8, 0.35, 2.7];
const CAP = 0.72;
const SPACE = 0.25;
const inside = (x0: number, y0: number, x1: number, y1: number, W: number, H: number) => x0 >= -0.5 && y0 >= -0.5 && x1 <= W + 0.5 && y1 <= H + 0.5;

test('typography: six effects, labelled and explained, recognised as line effects', () => {
  assert.equal(RAIN_TYPO_EFFECTS.length, 6);
  for (const e of RAIN_TYPO_EFFECTS) {
    assert.ok(isRainTypo(e) && RAIN_EFFECTS.includes(e) && RAIN_TYPO_LABELS[e] && RAIN_TYPO_HINTS[e] && RAIN_EFFECT_LABELS[e] === RAIN_TYPO_LABELS[e]);
    assert.ok(RAIN_TYPO_WEIGHT[e]);
  }
  for (const gone of ['drop', 'mist', 'ripple', 'puddle', 'rise', 'glass']) assert.ok(!RAIN_EFFECTS.includes(gone as never), gone);
});

test('events: nothing before a word starts, exactly at rest once the motion time is over', () => {
  for (const sec of [0.1, 0.32, 1.2]) {
    assert.equal(rainTypoEase(-0.01, sec), 0);
    assert.equal(rainTypoEase(0, sec), 0);
    assert.equal(rainTypoEase(sec, sec), 1);
    assert.equal(rainTypoEase(sec * 5, sec), 1);
    assert.equal(rainTypoWipe(0, sec), 0);
    assert.equal(rainTypoWipe(sec, sec), 1);
    assert.equal(rainTypoCellFill(sec, sec), 1);
    assert.equal(rainTypoIris(0, sec, 1080, 1920, 540, 960), 0);
    const R = rainTypoIris(sec * 1.3, sec, 1080, 1920, 540, 960);
    assert.ok(R >= Math.hypot(540, 960), 'the iris covers the whole frame at rest');
    assert.equal(rainTypoIris(sec * 9, sec, 1080, 1920, 540, 960), R);
    // tunnel rings: none before the word, gone (out of the frame) once done
    assert.equal(rainTypoRings(0, sec, 1).length, 0);
    assert.equal(rainTypoRings(5, sec, 1).length, 0);
    assert.ok(rainTypoRings(0.05, sec, 1).length >= 1 && rainTypoRings(0.05 + 0.1 * TUNNEL_RINGS, sec, 1).length <= TUNNEL_RINGS);
  }
});

test('events: deterministic by time and continuous (no jumps between 60 fps frames)', () => {
  const starts = [0, 0.4, 0.7, 0.95];
  const targets = [100, 300, 180, 420];
  assert.equal(rainTypoGlide(targets, starts, 1.2345, 0.32, 0), rainTypoGlide(targets.slice(), starts.slice(), 1.2345, 0.32, 0));
  let prev = rainTypoGlide(targets, starts, 0, 0.32, 0);
  let prevIris = 0;
  for (let t = 1 / 60; t < 3; t += 1 / 60) {
    const v = rainTypoGlide(targets, starts, t, 0.32, 0);
    assert.ok(Math.abs(v - prev) < 60, `glide jumps at ${t}: ${prev} -> ${v}`);
    prev = v;
    const r = rainTypoIris(t, 0.32, 1080, 1920, 540, 960);
    assert.ok(r >= prevIris - 1e-9, 'the iris only opens');
    prevIris = r;
  }
  // rests exactly on the last target
  assert.equal(rainTypoGlide(targets, starts, 5, 0.32, 0), 420);
  // the active word follows the timings
  assert.deepEqual(rainTypoActive(starts, -0.1), { i: -1, dt: 0 });
  assert.equal(rainTypoActive(starts, 0.5).i, 1);
  assert.equal(rainTypoActive(starts, 9).i, 3);
});

test('exit: solid into the next line, a short fade into a gap', () => {
  assert.equal(rainTypoExit(1.0, 2, true), 1);
  assert.equal(rainTypoExit(1.999, 2, true), 1);
  assert.equal(rainTypoExit(2, 2, true), 0);
  assert.equal(rainTypoExit(1.5, 2, false), 1);
  assert.ok(rainTypoExit(1.9, 2, false) < 1 && rainTypoExit(1.9, 2, false) > 0);
  assert.equal(rainTypoExit(2, 2, false), 0);
});

test('layouts fit 9:16 and 16:9: lines, rows, blocks, grid cells and the slash stay inside the frame', () => {
  for (const [W, H] of FRAMES) {
    for (const n of [1, 2, 4, 7]) {
      const adv = ADV.slice(0, n);
      const line = rainTypoLine(adv, SPACE, CAP, W, H, 0.12, H / 2);
      for (const w of line.words) assert.ok(inside(w.x - w.w / 2, line.cy - line.cap / 2, w.x + w.w / 2, line.cy + line.cap / 2, W, H));
      for (const per of [1, 99]) {
        const wr = rainTypoWrap(adv, SPACE, CAP, W, H, 0.14, H / 2, 0.86, per);
        for (const w of wr.words) assert.ok(inside(w.x - w.w / 2, w.y - wr.cap / 2, w.x + w.w / 2, w.y + wr.cap / 2, W, H), `wrap ${W}x${H} n${n} per${per}`);
        // words of a row never overlap
        for (let i = 1; i < n; i++) if (wr.words[i].row === wr.words[i - 1].row) assert.ok(wr.words[i].x - wr.words[i].w / 2 >= wr.words[i - 1].x + wr.words[i - 1].w / 2 - 1e-6);
        if (per === 1) assert.equal(wr.rows, n);
        // clear of the paw print at the bottom
        for (const w of wr.words) assert.ok(w.y + wr.cap / 2 <= 0.86 * H + 1e-6);
      }
      const st = rainTypoStack(adv, CAP, W, H, 0.1, H / 2);
      for (let i = 0; i < n; i++) {
        const b = st.rows[i].block;
        assert.ok(inside(b.x0, b.y0, b.x1, b.y1, W, H), `stack ${W}x${H} n${n}`);
        assert.ok(b.y1 <= 0.86 * H, 'blocks clear the paw');
        if (i) assert.ok(b.y0 >= st.rows[i - 1].block.y1 - 1e-6, 'blocks do not overlap');
        assert.equal(st.rows[i].fromLeft, i % 2 === 0, 'wipes alternate sides');
      }
      const g = rainTypoGrid(n, W, H);
      assert.equal(g.cells.length, n);
      for (const [i, c] of g.cells.entries()) {
        assert.ok(inside(c.x0, c.y0, c.x1, c.y1, W, H) && c.y1 <= 0.86 * H + 1e-6);
        const px = rainTypoCellPx(adv[i], CAP, c, 0.2 * H);
        assert.ok(adv[i] * px <= 0.8 * (c.x1 - c.x0) + 1e-6 && px * CAP <= 0.3 * (c.y1 - c.y0) + 1e-6);
      }
      // the last word spans the rest of its row: the cells tile the area's rows
      assert.ok(Math.abs(g.cells[n - 1].x1 - g.area.x1) < 1e-6);
      for (const deg of [-35, -14, 0, 20]) {
        const sl = rainTypoSlash(adv, SPACE, CAP, W, H, 0.12, deg);
        const e = slashExtent(sl, deg);
        assert.ok(e.w <= 0.9 * W + 1 && e.h <= 0.76 * H + 1, `slash ${W}x${H} n${n} ${deg}: ${e.w}x${e.h}`);
        assert.ok(sl.pitch >= sl.cap * SLASH_BAND * 0.99, 'band never covers two rows');
      }
    }
  }
});

test('grid shape: portrait in two columns, landscape in two rows, one cell for one word', () => {
  const p = rainTypoGrid(5, 1080, 1920);
  assert.deepEqual([p.cols, p.rows], [2, 3]);
  const l = rainTypoGrid(5, 1920, 1080);
  assert.deepEqual([l.cols, l.rows], [3, 2]);
  assert.deepEqual([rainTypoGrid(1, 1080, 1920).cols, rainTypoGrid(1, 1080, 1920).rows], [1, 1]);
});

test('settings v4: new projects get the typography; older saves keep their exact mix', () => {
  const fresh = rainLyricsV1Settings(presetDefaults('rain-lyrics-v1'));
  for (const e of RAIN_TYPO_EFFECTS) assert.ok(fresh[RAIN_TYPO_WEIGHT[e]] > 0, e);
  assert.equal(fresh.v, 4);
  assert.equal(fresh.typoFont, 'narrow');
  assert.equal(fresh.typoUpper, true);
  for (const v of [1, 2, 3]) {
    const old = rainLyricsV1Settings({ rainLyricsV1: { v, seed: 7 } as never });
    for (const e of RAIN_TYPO_EFFECTS) assert.equal(old[RAIN_TYPO_WEIGHT[e]], 0, `v${v} ${e}`);
    // the old plan is unchanged: same effect on every line as the four-effect planner
    const plan = planRain(REF, old).segs.map((x) => x.effect);
    for (const e of plan) assert.ok(['random', 'big', 'circle', 'bars'].includes(e), e);
    // and once saved again (v 4, weights 0) it stays that way
    const again = rainLyricsV1Settings({ rainLyricsV1: old as never });
    for (const e of RAIN_TYPO_EFFECTS) assert.equal(again[RAIN_TYPO_WEIGHT[e]], 0);
    assert.deepEqual(planRain(REF, again), planRain(REF, old));
  }
  // a user who set one on an old save keeps it
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 3, wGrid: 40 } as never }).wGrid, 40);
  // the rejected word animations of the first v4 are gone: their keys are dropped, "only" falls back
  const first = rainLyricsV1Settings({ rainLyricsV1: { v: 4, wDrop: 35, fxSize: 14, only: 'mist' } as never }) as unknown as Record<string, unknown>;
  assert.ok(!('wDrop' in first) && !('fxSize' in first));
  assert.equal(first.only, 'auto');
  // bad values fall back / clamp
  const bad = rainLyricsV1Settings({ rainLyricsV1: { v: 4, typoFont: 'comic', slashAngle: 300, typoSec: -1 } as never });
  assert.equal(bad.typoFont, 'narrow');
  assert.equal(bad.slashAngle, 40);
  assert.ok(bad.typoSec > 0);
  // "Reset to reference" leaves the typography switches as they were
  assert.equal(rainResetToReference(S({ wSplit: 0, wTunnel: 77 })).wSplit, 0);
  assert.equal(rainResetToReference(S({ wSplit: 0, wTunnel: 77 })).wTunnel, 77);
});

test('plan: every typography effect can be forced, shows whole words, and the mix picks them', () => {
  for (const e of RAIN_TYPO_EFFECTS) {
    const segs = planRain(REF, S({ only: e })).segs;
    assert.equal(segs.length, REF.length);
    for (const sg of segs) {
      assert.equal(sg.effect, e);
      for (const w of sg.words) assert.deepEqual(w.parts, [w.text]);
    }
  }
  const seen = new Set<string>();
  for (let seed = 0; seed < 80; seed++) for (const sg of planRain(REF, S({ seed })).segs) seen.add(sg.effect);
  for (const e of RAIN_TYPO_EFFECTS) assert.ok(seen.has(e), `${e} never picked by the mix`);
  for (const e of ['random', 'big', 'circle', 'bars']) assert.ok(seen.has(e), `${e} still picked`);
  // switching one off hands its lines to the others
  const off = S({ wIris: 0 });
  for (let seed = 0; seed < 40; seed++) for (const sg of planRain(REF, { ...off, seed }).segs) assert.notEqual(sg.effect, 'iris');
});
