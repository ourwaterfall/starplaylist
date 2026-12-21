import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_COOLVETICA_STACK, op2BigFace, op2LineFace, renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';

/** A 2D context that records what is drawn (fonts of fillText, composite ops), enough for the renderer. */
type Log = { texts: Array<{ text: string; font: string }>; comps: string[] };
function recorder(log: Log = { texts: [], comps: [] }) {
  const state: Record<string, unknown> = { font: '10px sans-serif', globalCompositeOperation: 'source-over' };
  const ctx = new Proxy(state, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (k === 'fillText') return (s: string) => log.texts.push({ text: s, font: String(t.font) });
      if (k === 'createPattern') return () => ({});
      if (k === 'getContext') return () => ctx;
      if (k === 'width' || k === 'height') return 0;
      return () => undefined;
    },
    set(t, k: string, v) {
      t[k] = v;
      if (k === 'globalCompositeOperation') log.comps.push(String(v));
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

const LINES: LyricLine[] = [
  { id: 'a', text: 'show you now', start: 0, end: 2, words: [{ text: 'show', start: 0, end: 0.6 }, { text: 'you', start: 0.6, end: 1.2 }, { text: 'now', start: 1.2, end: 2 }] },
  { id: 'b', text: 'haunt', start: 2.1, end: 4, words: [{ text: 'haunt', start: 2.1, end: 2.2 }] },
];

function frame(style: LyricStyleConfig, t: number) {
  const r = recorder();
  // scratch layers (the worn-print pass) record into the same log
  setScratchCanvasFactory(() => recorder(r.log).ctx as never);
  renderOurplaylist2Frame({ ctx: r.ctx, width: 1280, height: 720, timeSec: t, lyrics: LINES, style, durationSec: 10 });
  return r.log;
}

test('lines and big words draw in Coolvetica Rg (regular) by default', () => {
  const st = presetDefaults('ourplaylist-v2');
  const s = ourplaylist2Settings(st);
  assert.equal(op2LineFace(st, s).stack, OP2_COOLVETICA_STACK);
  assert.equal(op2LineFace(st, s).weight, 400);
  assert.equal(op2BigFace(st, s).stack, OP2_COOLVETICA_STACK);
  assert.ok(OP2_COOLVETICA_STACK.startsWith('"Coolvetica Rg", "Coolvetica"'));
  const line = frame(st, 1.5).texts.find((x) => x.text.startsWith('show'));
  assert.ok(line && /^400 [\d.]+px "Coolvetica Rg", "Coolvetica"/.test(line.font), line?.font);
  const big = frame(st, 2.5).texts.find((x) => x.text === 'HAUNT');
  assert.ok(big && /^400 [\d.]+px "Coolvetica Rg", "Coolvetica"/.test(big.font), big?.font);
});

test('an uploaded font still goes first; the condensed option keeps the v1 faces', () => {
  const st = { ...presetDefaults('ourplaylist-v2'), customFontFamily: 'Mine (ab12)' };
  assert.ok(op2LineFace(st, ourplaylist2Settings(st)).stack.startsWith('"Mine (ab12)", "Coolvetica Rg"'));
  const cond = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 2, font: 'condensed' as const, bigFont: 'condensed' as const } };
  const s = ourplaylist2Settings(cond);
  assert.ok(op2LineFace(cond, s).stack.startsWith('"Op2 Lines"'));
  assert.equal(op2LineFace(cond, s).weight, 800);
  assert.ok(op2BigFace(cond, s).stack.startsWith('"Op2 Big"'));
});

test('big words are drawn clean: no worn-print cut-outs unless turned on', () => {
  const st = presetDefaults('ourplaylist-v2');
  assert.ok(!frame(st, 2.5).comps.includes('destination-out'), 'big word frame has no grunge pass');
  assert.ok(frame(st, 1.5).comps.includes('destination-out'), 'normal lines keep their worn print');
  const worn = { ...st, ourplaylist2: { v: 2, bigGrunge: 100 } };
  assert.ok(frame(worn, 2.5).comps.includes('destination-out'));
});

test('big word size makes the word bigger (and can run past the frame when fitting is off)', () => {
  const st = presetDefaults('ourplaylist-v2');
  const px = (o: object) => Number(/^400 ([\d.]+)px/.exec(frame({ ...st, ourplaylist2: { v: 2, ...o } }, 2.5).texts.find((x) => x.text === 'HAUNT')!.font)![1]);
  assert.ok(px({ bigSize: 140 }) > px({ bigSize: 100 }));
  // the mock measures 10 px per letter, so the width limit never bites here; the height limit does
  assert.ok(px({ bigSize: 300, bigFit: false }) > px({ bigSize: 300 }));
});
