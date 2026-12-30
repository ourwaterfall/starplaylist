/**
 * Liquid text v2 (ourplaylist v2), the 2026-12-26 fix for the user's @sp3d_up export: on the small
 * lower-case typed lines a hairline hung from the first word's letter, grew towards the bottom of the
 * frame "as more words appear" and jumped about when the line re-centred. Two causes, both pinned here:
 *  1. the drip's length was in caps only (the heavy reference capitals' 4.2-6.7 caps), so a thin stem
 *     got a thread ~50x longer than wide; now a drip is never more slender than the reference's I;
 *  2. the plan (which letter drips, how long it hangs) was rebuilt every frame from sites read off the
 *     frame's text, which read differently each time the line moved (re-centring, the first word's
 *     stretched entrance), so a hanging drip changed length or letter mid-drip. Now each word's sites
 *     are read once from the word alone and only placed under it (placedSites).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OP2_LIQ2_LEN_MAX,
  OP2_LIQ2_LEN_MIN,
  OP2_LIQ2_MAX_SLENDER,
  OP2_LIQUID_DEFAULTS,
  op2DripSites,
  op2Liq2BodyCaps,
  op2Liq2Length,
  op2Liq2Plan,
  type Op2DripSite,
} from './op2LiquidFx';
import { liq2Drips, placedSites, type FxRun } from './op2LiquidFxRender';

// probe readings (probeSites / canonSites) of the real faces, in caps
const ARCHIVO_I = { stroke: 0.313, funnel: 0.313 }; // the reference letter (Archivo Black I)
const ARCHIVO_D = { stroke: 0.42, funnel: 0.656 };
const ARCHIVO_U = { stroke: 0.42, funnel: 0.95 };
const ONEST_STEM = { stroke: 0.203, funnel: 0.203 }; // Onest heavy "m" stem, the normal line face
const THIN_STEM = { stroke: 0.12, funnel: 0.12 }; // the probe's floor (a light lower-case stem)

test('drip fix: a drip is never more slender than the reference I, and the reference letters keep their lengths', () => {
  const body = (l: { stroke: number; funnel: number }) => op2Liq2BodyCaps(l.stroke, l.funnel);
  // the reference I sets the limit (4.17 caps from a 0.194-cap body = 21.5x), with a little slack
  assert.ok(OP2_LIQ2_LEN_MIN / body(ARCHIVO_I) < OP2_LIQ2_MAX_SLENDER);
  assert.ok(OP2_LIQ2_MAX_SLENDER < 25);
  // the reference letters are untouched by the limit (every vary)
  for (const l of [ARCHIVO_I, ARCHIVO_D, ARCHIVO_U]) {
    for (const v of [0, 0.5, 1]) assert.equal(op2Liq2Length(l.funnel, v, body(l)), op2Liq2Length(l.funnel, v), `reference ${JSON.stringify(l)} at vary ${v}`);
  }
  assert.ok(Math.abs(op2Liq2Length(0.75) - OP2_LIQ2_LEN_MAX) < 1e-9, 'a wide round letter still hangs the full 6.74 caps');
  // thin stems: capped by their body, so a thin stem drips a short drop
  for (const l of [ONEST_STEM, THIN_STEM]) {
    const b = body(l);
    for (let v = 0; v <= 1; v += 0.25) {
      const len = op2Liq2Length(l.funnel, v, b);
      assert.ok(len / b <= OP2_LIQ2_MAX_SLENDER * 1.06 + 1e-9, `${JSON.stringify(l)}: ${len.toFixed(2)} caps from a ${b.toFixed(3)}-cap body`);
    }
  }
  assert.ok(op2Liq2Length(THIN_STEM.funnel, 0.5, body(THIN_STEM)) < 1.9, 'a hairline stem: under 2 caps, was 4.17');
  assert.ok(op2Liq2Length(ONEST_STEM.funnel, 0.5, body(ONEST_STEM)) < 3.0, 'the normal line face: under 3 caps, was 4.17');
  // the plan uses it
  const plan = op2Liq2Plan([{ funnelCaps: THIN_STEM.funnel, bodyCaps: body(THIN_STEM) }], 0, 20, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: 3 });
  assert.ok(plan.length > 3);
  for (const p of plan) assert.ok(p.len <= OP2_LIQ2_MAX_SLENDER * body(THIN_STEM) * 1.06 + 1e-9, `planned ${p.len}`);
});

test('drip fix: the body of a drip is a share of its funnel - a foot thins most, a hollow bowl least', () => {
  // measured on the reference: a stem ~0.62 of itself, a foot's bar ~0.46 of its mouth, a bowl (S, G)
  // ~0.62, a hollow bowl (D) ~0.67 so its walls stay solid around the bore
  const foot = op2Liq2BodyCaps(0.25, 0.4, 'foot');
  const bowl = op2Liq2BodyCaps(0.25, 0.4, 'bowl');
  const hollow = op2Liq2BodyCaps(0.25, 0.4, 'bowl', true);
  const stem = op2Liq2BodyCaps(0.25, 0.4, 'stem');
  assert.ok(Math.abs(foot - 0.46 * 0.4) < 1e-9);
  assert.ok(Math.abs(bowl - 0.62 * 0.4) < 1e-9);
  assert.ok(Math.abs(hollow - 0.67 * 0.4) < 1e-9);
  assert.ok(Math.abs(stem - 0.62 * 0.4) < 1e-9);
  // the body never exceeds the funnel (a narrow mouth keeps its own width)
  assert.ok(op2Liq2BodyCaps(0.3, 0.2, 'bowl', true) <= 0.2 + 1e-12);
});

test('drip fix: a hanging drip never reaches further below its letter than its own length allows', () => {
  // the frame-level check: liq2Drips on a thin-stem site, every frame of 6 s at 30 fps, the hanging
  // drip's tip stays within the slenderness limit (the old code let it hang 4.4 caps)
  const cap = 107;
  const site: Op2DripSite = { x: 500, stroke: THIN_STEM.stroke * cap, bottom: 593, counter: false, funnel: THIN_STEM.funnel * cap, cap, gapL: 20, gapR: 20, band: 0 };
  const lim = OP2_LIQ2_MAX_SLENDER * op2Liq2BodyCaps(THIN_STEM.stroke, THIN_STEM.funnel) * 1.06 * cap;
  let maxDepth = 0;
  for (let f = 0; f < 180; f++) {
    for (const d of liq2Drips([site], f / 30, 0, OP2_LIQUID_DEFAULTS, 1080, 7, 2)) if (!d.fall) maxDepth = Math.max(maxDepth, d.depth);
  }
  assert.ok(maxDepth > 0.5 * cap, 'it does drip');
  assert.ok(maxDepth <= lim + 1e-6, `tip ${maxDepth.toFixed(1)} px <= ${lim.toFixed(1)} px`);
});

// a word's sites as canonSites reads them (relative to the run: x from run.x, bottom from the baseline)
function canonStub(r: FxRun): Op2DripSite[] {
  const out: Op2DripSite[] = [];
  Array.from(r.text).forEach((ch, i) => {
    if (ch === "'") return;
    const cap = r.cap;
    // the shared letters of "feel" and "feeling" read the same (one grid per word)
    const stroke = (ch === 'm' ? 0.203 : ch === 'e' ? 0.25 : 0.188) * cap;
    out.push({ x: (i + 0.5) * cap * 0.5, stroke, bottom: 0, counter: ch === 'e', funnel: ch === 'e' ? 0.198 * cap : stroke, cap, gapL: Infinity, gapR: i < r.text.length - 1 ? 4 : Infinity, band: 0 });
  });
  return out;
}

function lineRuns(words: string[], W: number, stretch?: { sx: number; sy: number }): FxRun[] {
  const cap = 107;
  const font = '800 150px Onest';
  const ws = words.map((w) => w.length * cap * 0.5);
  const space = cap * 0.3;
  const total = ws.reduce((a, b) => a + b, 0) + space * (words.length - 1);
  let x = W / 2 - total / 2; // re-centred as the line grows, like drawNormalLine
  const baseline = 593.5;
  return words.map((text, i) => {
    const r: FxRun = { text, x, w: ws[i], baseline, cap, font, sq: 1, ls: 0, word: i };
    if (stretch && i === 0) r.st = { sx: stretch.sx, sy: stretch.sy, cx: x + ws[i] / 2, cy: baseline - cap / 2 };
    x += ws[i] + space;
    return r;
  });
}

test('drip fix: the drip plan reads each letter once, so re-centring, new words and the stretched entrance never re-roll a hanging drip', () => {
  const W = 1920;
  const steps = [lineRuns(["i'm"], W, { sx: 1.8, sy: 2.6 }), lineRuns(["i'm"], W), lineRuns(["i'm", 'feel'], W), lineRuns(["i'm", 'feeling'], W), lineRuns(["i'm", 'feeling', 'like'], W)];
  const placed = steps.map((runs) => placedSites(runs, canonStub));
  // the letters already up keep their order and exactly the same plan metrics at every step
  for (let k = 1; k < placed.length; k++) {
    const a = placed[k - 1];
    const b = placed[k];
    for (let i = 0; i < a.metrics.length; i++) assert.deepEqual(b.metrics[i], a.metrics[i], `step ${k}, site ${i}`);
    assert.ok(b.sites.length >= a.sites.length);
  }
  // the stretched entrance moves and widens the drawn drip, never the plan's reading of the letter
  assert.notEqual(placed[0].sites[1].stroke, placed[1].sites[1].stroke);
  assert.notEqual(placed[0].sites[1].bottom, placed[1].sites[1].bottom);
  // re-centring moves the drawn drip with its letter
  assert.ok(Math.abs(placed[2].sites[1].x - placed[1].sites[1].x - (steps[2][0].x - steps[1][0].x)) < 1e-9);
  // the gap to the next word is the real space, not "nothing beside it"
  assert.ok(Number.isFinite(placed[2].sites[placed[2].owner.indexOf(0) + 1].gapR));
  // so the planned drips of the line never change once started, whichever step draws the frame
  const avail = (start: number) => (start < 0.62 ? 2 : start < 0.98 ? 6 : 99);
  const plans = placed.map((p) =>
    op2Liq2Plan(p.metrics, 0.3, 1.8, { count: 3, timing: 'overlap', pace: 1, lengthPct: 100, seed: 11, avail: (st) => Math.min(avail(st), p.metrics.length) })
  );
  const first = plans[plans.length - 1];
  for (const pl of plans) {
    // each step's plan agrees with the final one on every drip that step could already show
    for (let i = 0; i < pl.length; i++) {
      if (first[i].site >= placed[0].metrics.length) break;
      assert.deepEqual(pl[i], first[i], `drip ${i}`);
    }
  }
});

test('drip fix: drip sites from a probe profile still find every stem of a lower-case m', () => {
  // three stems of an "m" (columns 0-2, 6-8, 12-14) on the baseline: three sites, each a stem
  const n = 15;
  const bottoms = Array.from({ length: n }, (_, i) => (i % 6 < 3 ? 100 : NaN));
  const sites = op2DripSites(bottoms, new Array(n).fill(0), 0, 1, 100, 16, bottoms.map((b) => (Number.isFinite(b) ? 1 : 0)), bottoms.map((b) => (Number.isFinite(b) ? 12 : 0)));
  assert.equal(sites.length, 3);
});
