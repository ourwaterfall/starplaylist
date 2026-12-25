/**
 * Watermark v3 (TikTok stamp): the light sweep plays on EVERY appearance (landing, a new line, a move
 * to a new word, after a seek), Follow Smooth / Instant, settings migration, never on the lyrics at
 * 9:16 and 16:9, and the same result from the same video time (preview vs export frame rates).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_REPLACES_OLD,
  TIKTOK_WM_SPOTS,
  tiktokFollowStep,
  tiktokHidesOldMarks,
  tiktokKeepClear,
  tiktokPlace,
  tiktokSweepAt,
  tiktokWmSettings,
  type TikTokBox,
  type TikTokFollowTrack,
  type TikTokWmFollow,
} from './tiktokWatermark';

const style = (patch: Record<string, unknown> = {}, id = 'kenn-v1') => ({ ...presetDefaults(id as never), ...patch }) as LyricStyleConfig;

// ---- settings migration -------------------------------------------------------------------------

test('old saves (no follow / glide / hideOld) open with Smooth, 0.35 s glide and the old marks hidden', () => {
  const s = tiktokWmSettings(style({ tiktokWm: { size: 120, sweepDelay: 0.2 } }));
  assert.equal(s.follow, 'smooth');
  assert.equal(s.glide, 0.35);
  assert.equal(s.hideOld, true);
  assert.equal(s.size, 120);
  assert.equal(s.sweepDelay, 0.2);
  assert.equal(TIKTOK_WM_DEFAULTS.follow, 'smooth');
});

test('Instant is kept, anything unknown falls back to Smooth, glide is clamped', () => {
  assert.equal(tiktokWmSettings(style({ tiktokWm: { follow: 'instant' } })).follow, 'instant');
  assert.equal(tiktokWmSettings(style({ tiktokWm: { follow: 'teleport' as never } })).follow, 'smooth');
  assert.equal(tiktokWmSettings(style({ tiktokWm: { glide: 99 } })).glide, 1.5);
  assert.equal(tiktokWmSettings(style({ tiktokWm: { glide: -1 } })).glide, 0.1);
  assert.equal(tiktokWmSettings(style({ tiktokWm: { hideOld: false } })).hideOld, false);
});

test('Primo v1 / v2 and riri v1 / v2 leave out their old handle + bottom symbol while v3 is on (and only then)', () => {
  for (const id of TIKTOK_WM_REPLACES_OLD) {
    assert.equal(tiktokHidesOldMarks(style({}, id)), true, id);
    assert.equal(tiktokHidesOldMarks(style({ tiktokWm: { enabled: false } }, id)), false, id);
    assert.equal(tiktokHidesOldMarks(style({ tiktokWm: { hideOld: false } }, id)), false, id);
  }
  assert.equal(tiktokHidesOldMarks(style({}, 'kenn-v1')), false);
  assert.equal(tiktokHidesOldMarks(style({}, 'thunderclouds-v2')), false);
});

// ---- following + sweep, frame by frame ------------------------------------------------------------

interface Seg {
  /** The stamp's spot over [t0, t1) on screen `key` (shows from `shownAt`). */
  t0: number;
  t1: number;
  key: number;
  shownAt: number;
  x: number;
  y: number;
  side?: string;
}

/** A line with 3 words: the stamp (below-right) jumps right as each word lands, then a new line. */
const TIMELINE: Seg[] = [
  { t0: 1.0, t1: 1.6, key: 0, shownAt: 1.0, x: 200, y: 500 },
  { t0: 1.6, t1: 2.3, key: 0, shownAt: 1.0, x: 290, y: 500 },
  { t0: 2.3, t1: 3.4, key: 0, shownAt: 1.0, x: 380, y: 500 },
  // hidden 3.4 - 3.6 (between lines), then line 1 lands somewhere else
  { t0: 3.6, t1: 4.8, key: 1, shownAt: 3.6, x: 120, y: 300 },
  // next line while it shows ('always'): another spot, same side
  { t0: 4.8, t1: 6.0, key: 2, shownAt: 4.8, x: 260, y: 340 },
];

function segAt(t: number): Seg | null {
  return TIMELINE.find((s) => t >= s.t0 - 1e-9 && t < s.t1 - 1e-9) ?? null;
}

const S = { ...TIKTOK_WM_DEFAULTS };

function run(fps: number, follow: TikTokWmFollow, from = 0, to = 6) {
  let track: TikTokFollowTrack | null = null;
  const frames: Array<{ t: number; x: number; y: number; appStart: number; sweep: number | null; visible: boolean }> = [];
  for (let i = Math.round(from * fps); i < Math.round(to * fps); i++) {
    const t = i / fps;
    const sg = segAt(t);
    const busy = track && track.visible ? tiktokSweepAt(S, t, track.appStart) : null;
    const r = tiktokFollowStep(track, {
      t,
      visible: !!sg,
      key: sg?.key ?? -1,
      side: sg?.side ?? 'below-right',
      x: sg?.x ?? 0,
      y: sg?.y ?? 0,
      r: 10,
      minWH: 720,
      shownAt: sg?.shownAt ?? 0,
      follow,
      glide: 0.35,
      keepGlint: !!track && track.visible && ((busy !== null && busy < 0.5) || (busy === null && t >= track.appStart && t < track.appStart + S.sweepDelay)),
      ...(busy !== null && busy >= 0.5 ? { queueAt: t + (1 - busy) * S.sweepSpeed - S.sweepDelay } : {}),
    });
    track = r.track;
    frames.push({ t, x: r.x, y: r.y, appStart: r.appStart, sweep: sg ? tiktokSweepAt(S, t, r.appStart, sg.t1) : null, visible: !!sg });
  }
  return frames;
}

test('the sweep plays on every appearance: landing, each move to a new word, each new line', () => {
  for (const follow of ['smooth', 'instant'] as const) {
    for (const fps of [24, 30, 60]) {
      const frames = run(fps, follow);
      for (const sg of TIMELINE) {
        const lit = frames.some((f) => f.visible && f.t >= sg.t0 - 1e-9 && f.t < sg.t1 && f.sweep !== null);
        assert.ok(lit, `${follow} @${fps}fps: no glint on the appearance at ${sg.t0}s`);
      }
    }
  }
});

test('each move starts its glint at once, or straight after the glint still crossing (never the next line)', () => {
  const frames = run(30, 'smooth');
  for (const sg of TIMELINE) {
    const first = frames.find((f) => f.visible && f.t >= sg.t0 - 1e-9);
    assert.ok(first);
    // its glint: a new one now, the one already crossing (it carries on through the move), or the next
    // one queued straight after it; and some glint is crossing within delay + crossing of the move
    assert.ok(first.appStart <= sg.t0 + 1 / 30 + S.sweepSpeed + 1e-9, `appearance at ${sg.t0}s starts its glint at ${first.appStart}`);
    assert.ok(frames.some((f) => f.t >= sg.t0 - 1e-9 && f.t <= sg.t0 + S.sweepDelay + S.sweepSpeed + 1 / 30 && f.sweep !== null), `no glint right after ${sg.t0}s`);
  }
});

test('a move while a glint is in its second half never cuts it off: the next one follows straight after', () => {
  // words landing 0.7 s apart: each move comes while the previous glint is past half way
  const frames = run(60, 'smooth');
  let cut = 0;
  for (let k = 1; k < frames.length; k++) {
    const a = frames[k - 1];
    const b = frames[k];
    if (a.visible && b.visible && a.sweep !== null && a.sweep < 0.9 && b.sweep === null) cut++;
  }
  assert.equal(cut, 0, 'a glint vanished mid-crossing');
});

test('Smooth glides with an ease and lands on the spot; Instant jumps', () => {
  const sm = run(60, 'smooth');
  const inst = run(60, 'instant');
  const at = (fr: typeof sm, t: number) => fr.find((f) => Math.abs(f.t - t) < 1e-6)!;
  // mid-glide (0.1 s after the word lands at 1.6 s): between the two spots, not yet there
  const mid = at(sm, 1.7);
  assert.ok(mid.x > 200 && mid.x < 290, `mid-glide x ${mid.x}`);
  assert.equal(at(inst, 1.7).x, 290);
  // eased: slow start, slow end
  const e1 = at(sm, 1.6 + 1 / 60).x - 200;
  const e2 = at(sm, 1.6 + 10 / 60).x - at(sm, 1.6 + 9 / 60).x;
  assert.ok(e1 < e2, 'eases in');
  // after the glide time: exactly on the spot
  assert.equal(at(sm, 2.0).x, 290);
  // a landing (after the gap between lines) never glides from the old line
  assert.equal(at(sm, 3.6).x, 120);
});

test('the same video time gives the same stamp at 30 and 60 fps (preview vs export), within one frame', () => {
  const a = run(30, 'smooth');
  const b = run(60, 'smooth');
  for (const f of a) {
    const g = b.find((x) => Math.abs(x.t - f.t) < 1e-6)!;
    assert.equal(g.visible, f.visible);
    if (!f.visible) continue;
    // a move is seen at the first frame after it: one 30 fps frame of glide (~10 % of 0.35 s) apart at most
    assert.ok(Math.abs(g.x - f.x) <= 90 * 0.3, `t=${f.t}: ${f.x} vs ${g.x}`);
    assert.ok(Math.abs(g.appStart - f.appStart) <= 1 / 30 + 1e-9, `t=${f.t}: glint start ${f.appStart} vs ${g.appStart}`);
  }
  // twice the same render = the same frames
  assert.deepEqual(run(30, 'smooth'), run(30, 'smooth'));
});

test('after a seek it lands on its spot, and the glint counts from the screen start (like the export there)', () => {
  const seek = run(30, 'smooth', 2.5, 3.4);
  assert.equal(seek[0].x, 380);
  assert.equal(seek[0].appStart, 1.0);
  const seekIntoLine = run(30, 'smooth', 3.7, 4.8);
  assert.equal(seekIntoLine[0].appStart, 3.6);
  assert.ok(seekIntoLine.some((f) => f.sweep !== null), 'seeking just after a line lands still shows its glint');
});

test('a move to another side of the text (above <-> below) jumps rather than gliding across the words', () => {
  let track: TikTokFollowTrack | null = null;
  const base = { visible: true, key: 0, r: 10, minWH: 720, shownAt: 0, follow: 'smooth' as const, glide: 0.35 };
  track = tiktokFollowStep(track, { ...base, t: 1, side: 'below-left', x: 100, y: 600 }).track;
  const r = tiktokFollowStep(track, { ...base, t: 1 + 1 / 30, side: 'above-left', x: 100, y: 200 });
  assert.equal(r.y, 200);
  assert.equal(r.arrived, true);
});

test('a very short showing still gets a glint before it leaves', () => {
  const s = { ...TIKTOK_WM_DEFAULTS };
  for (const len of [0.12, 0.25, 0.4, 0.8]) {
    let lit = false;
    for (let t = 0; t < len; t += 1 / 60) if (tiktokSweepAt(s, t, 0, len) !== null) lit = true;
    assert.ok(lit, `no glint on a ${len}s showing`);
  }
});

// ---- never on the lyrics (9:16 and 16:9) --------------------------------------------------------

const inter = (a: TikTokBox, b: TikTokBox) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

for (const [W, H, label] of [
  [1080, 1920, '9:16'],
  [1920, 1080, '16:9'],
] as const) {
  test(`${label}: every spot, and every glide between spots on one side, stays off the lyrics`, () => {
    const cap = Math.min(W, H) * 0.06;
    const r = cap * 0.26 * 1.8 * 0.5;
    const sw = r * 2 + cap * 1.6;
    const gap = 0.14 * cap;
    const margin = 0.025 * Math.min(W, H);
    // a line typing in word by word, then wrapping to a second row
    const boxes: TikTokBox[] = [];
    for (let w = 1; w <= 6; w++) {
      const width = Math.min(W * 0.8, w * cap * 2.4);
      const rows = width >= W * 0.8 && w > 4 ? 2 : 1;
      boxes.push({ x0: W / 2 - width / 2, x1: W / 2 + width / 2, y0: H * 0.45 - cap * 1.05, y1: H * 0.45 + cap * 0.25 + (rows - 1) * cap * 1.3 });
    }
    for (const place of ['smart', ...TIKTOK_WM_SPOTS] as const) {
      for (let screen = 0; screen < 12; screen++) {
        let track: TikTokFollowTrack | null = null;
        let t = 1;
        for (const box of boxes) {
          for (let f = 0; f < 12; f++, t += 1 / 30) {
            const pl = tiktokPlace({ W, H, box, lineY: box.y0 + cap * 1.05, lineCap: cap, sw, r, gap, margin, place, screen });
            const fo = tiktokFollowStep(track, { t, visible: true, key: screen, side: pl.spot, x: pl.x0, y: pl.cy, r, minWH: Math.min(W, H), shownAt: 1, follow: 'smooth', glide: 0.35 });
            track = fo.track;
            let x0 = fo.x;
            let cy = fo.y;
            if (fo.track.from && pl.fits) ({ x0, cy } = tiktokKeepClear(pl.spot, x0, cy, box, sw, r, gap));
            const stamp = { x0, x1: x0 + sw, y0: cy - r, y1: cy + r };
            assert.ok(!inter(stamp, box), `${label} ${place} screen ${screen} t=${t.toFixed(2)}: on the lyrics`);
            assert.ok(x0 >= 0 && x0 + sw <= W && cy - r >= 0 && cy + r <= H, `${label} ${place} s${screen} t=${t.toFixed(2)} fits=${pl.fits} ${pl.spot} pl=${pl.x0.toFixed(0)},${pl.cy.toFixed(0)} got=${x0.toFixed(0)},${cy.toFixed(0)} from=${JSON.stringify(fo.track.from)}: off the frame`);
          }
        }
      }
    }
  });
}
