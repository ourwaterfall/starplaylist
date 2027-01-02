/**
 * Liquid text v2 + Word explode (the user, v23): "fix the liquid drops it keeps going when words are
 * exploded". When Word explode takes a word off the line, the word is clipped out of the text layer,
 * but the liquid pass was still reading it: its drips kept hanging from (and falling out of) a word
 * that is no longer there. Now the exploding words' runs are dropped before any liquid / pop / extend
 * pass runs (op2FxRunSet), so their letters cast no drip, echo or trail.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OP2_LIQUID_DEFAULTS, type Op2DripSite } from './op2LiquidFx';
import { liq2Drips, op2FxRunSet, placedSites, type FxRun } from './op2LiquidFxRender';

const CAP = 107;
const FONT = '800 150px Onest';
function canonStub(r: FxRun): Op2DripSite[] {
  const out: Op2DripSite[] = [];
  Array.from(r.text).forEach((ch, i) => {
    if (ch === "'") return;
    const cap = r.cap;
    const stroke = (ch === 'm' ? 0.203 : ch === 'e' ? 0.25 : 0.188) * cap;
    out.push({ x: (i + 0.5) * cap * 0.5, stroke, bottom: 0, counter: ch === 'e', funnel: ch === 'e' ? 0.198 * cap : stroke, cap, gapL: Infinity, gapR: i < r.text.length - 1 ? 4 : Infinity, band: 0 });
  });
  return out;
}
function lineRuns(words: string[], W: number): FxRun[] {
  const ws = words.map((w) => w.length * CAP * 0.5);
  const space = CAP * 0.3;
  const total = ws.reduce((a, b) => a + b, 0) + space * (words.length - 1);
  let x = W / 2 - total / 2;
  const baseline = 593.5;
  return words.map((text, i) => {
    const r: FxRun = { text, x, w: ws[i], baseline, cap: CAP, font: FONT, sq: 1, ls: 0, word: i };
    x += ws[i] + space;
    return r;
  });
}

test('explode fix: op2FxRunSet drops the exploding words and reports the boxes they covered', () => {
  const runs = lineRuns(['feeling', 'like', 'this'], 1920);
  // nothing hidden: the very same runs, no boxes
  const none = op2FxRunSet(runs, []);
  assert.equal(none.runs.length, 3);
  assert.equal(none.hidden.length, 0);
  assert.equal(none.runs[0], runs[0]);
  assert.deepEqual(op2FxRunSet(runs, undefined).runs, runs);
  // the middle word explodes
  const one = op2FxRunSet(runs, [1]);
  assert.deepEqual(one.runs.map((r) => r.word), [0, 2]);
  assert.equal(one.hidden.length, 1);
  const b = one.hidden[0];
  assert.equal(b.x0, runs[1].x);
  assert.equal(b.x1, runs[1].x + runs[1].w);
  assert.equal(b.top, runs[1].baseline - CAP * 1.15);
  assert.equal(b.bottom, runs[1].baseline + CAP * 0.4);
  // two words go together, listed twice / out of order
  const two = op2FxRunSet(runs, [2, 0, 2]);
  assert.deepEqual(two.runs.map((r) => r.word), [1]);
  assert.equal(two.hidden.length, 2);
  // a word index not on this line changes nothing
  assert.deepEqual(op2FxRunSet(runs, [9]).runs, runs);
  // every word exploding: nothing is left for the liquid pass
  assert.equal(op2FxRunSet(runs, [0, 1, 2]).runs.length, 0);
});

test('explode fix: an exploding word casts no drip site, so no drop can hang or fall where it was', () => {
  const W = 1920;
  const runs = lineRuns(['feeling', 'like', 'this'], W);
  const all = placedSites(runs, canonStub);
  // the whole line does drip from the first word (the bug's frame)
  const box = { x0: runs[0].x, x1: runs[0].x + runs[0].w };
  const inFirst = (x: number) => x >= box.x0 - 1 && x <= box.x1 + 1;
  // owner is the run index in the list the sites were placed from
  const wordXs = (p: ReturnType<typeof placedSites>, from: FxRun[], word: number) => p.sites.filter((_, i) => from[p.owner[i]].word === word).map((s) => s.x);
  assert.ok(wordXs(all, runs, 0).length > 0, 'the first word has sites when it is on the line');
  assert.ok(wordXs(all, runs, 0).some(inFirst));
  // with word 0 exploding: its sites are gone, every remaining site belongs to the words still up
  const cut = op2FxRunSet(runs, [0]);
  const rest = placedSites(cut.runs, canonStub);
  assert.equal(wordXs(rest, cut.runs, 0).length, 0);
  assert.ok(rest.owner.every((o) => cut.runs[o].word === 1 || cut.runs[o].word === 2));
  for (let i = 0; i < rest.sites.length; i++) assert.ok(!inFirst(rest.sites[i].x), `site ${i} at ${rest.sites[i].x}`);
  // and across the life of the line no drip falls inside the exploded word's box
  let dripsInBox = 0;
  let dripsElsewhere = 0;
  for (let f = 0; f <= 180; f++) {
    for (const d of liq2Drips(rest.sites, f / 30, 0, OP2_LIQUID_DEFAULTS, 1080, 7, 2)) {
      if (inFirst(d.x)) dripsInBox++;
      else dripsElsewhere++;
    }
  }
  assert.equal(dripsInBox, 0, 'no drip starts from or falls through the exploded word');
  // the same line with nothing exploding does drip inside that box (the test can see the bug)
  let dripsInBoxBefore = 0;
  for (let f = 0; f <= 180; f++) for (const d of liq2Drips(all.sites, f / 30, 0, OP2_LIQUID_DEFAULTS, 1080, 7, 2)) if (inFirst(d.x)) dripsInBoxBefore++;
  assert.ok(dripsInBoxBefore > 0, 'the unfixed line drips from the first word');
  // the words that stay keep their own drips (hiding one word does not silence the whole line)
  assert.ok(dripsElsewhere > 0, 'the words still on the line keep dripping');
});

test('explode fix: every word exploding leaves the liquid pass with nothing to draw', () => {
  const runs = lineRuns(['all', 'gone'], 1280);
  const cut = op2FxRunSet(runs, [0, 1]);
  assert.equal(cut.runs.length, 0);
  assert.equal(placedSites(cut.runs, canonStub).sites.length, 0);
  assert.equal(liq2Drips(placedSites(cut.runs, canonStub).sites, 0.5, 0, OP2_LIQUID_DEFAULTS, 1080, 1, 2).length, 0);
});

test('explode fix: the ourplaylist v2 renderer feeds Word explode\'s hidden words to the liquid pass', () => {
  const here = fileURLToPath(new URL('./ourplaylist2Renderer.ts', import.meta.url));
  const src = readFileSync(here, 'utf8');
  // the words hidden by Word explode are collected next to the clip-out rects
  assert.match(src, /explodeWords\.push\(h\.word\)/);
  // both drawLine calls (plain and inverted / cut-out frame) hand them over
  // (2027-01-02: the settings handed over are the line's own, `lineS`, when the Effects pattern is on)
  const calls = src.match(/drawLine\(c, W, H, u, k, t, line, (?:s|lineS), style, [^;]+\);/g) ?? [];
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.ok(/explodeWords\);$/.test(c.trim()), `drawLine call misses the explode words: ${c}`);
  // drawLine → drawLineFx → composeOp2Fx: hideWords is carried all the way
  assert.match(src, /composeOp2Fx\(\{[^}]*hideWords\s*\}\)/);
  const liq = readFileSync(fileURLToPath(new URL('./op2LiquidFxRender.ts', import.meta.url)), 'utf8');
  assert.match(liq, /const \{ runs, hidden \} = op2FxRunSet\(inp\.runs, inp\.hideWords\);/);
});
