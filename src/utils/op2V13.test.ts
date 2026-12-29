/**
 * ourplaylist v2 v13 (2026-12-23, the user's asks from reference 1000033386 + bugs):
 *  - normal screens show at most `normalMaxWords` (4) words, the rest of the lyric line goes big;
 *  - Watermark v2 (the handle over a big word) on every Nth big word, with the word's complete step;
 *  - the first-word stretch (5.28x tall, 1.83x wide, 2 frames at 30 fps);
 *  - the fill-in follows the reveal steps: plain words never fill part way, the fill only grows,
 *    every finished word is full.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OP2_STRETCH_REF,
  OP2_VERSION,
  OP2_WM2,
  buildOp2Plan,
  op2FillProgress,
  op2LineAt,
  op2StretchAt,
  op2Visible,
  op2Wm2Layout,
  op2Wm2On,
  op2WordComplete,
  ourplaylist2Settings,
} from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';

const mk = (id: string, text: string, t0: number, step: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
const S = (o: Record<string, unknown> = {}) => ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, ...o } } as never);

// ---- 4-word split + overflow into big words ---------------------------------------------------------

test('split: a normal screen takes at most 4 words; the rest of that lyric line goes big, one word at a time; then normal again', () => {
  const lines = [mk('a', 'i am the one who knocks tonight', 0, 0.4), mk('b', 'say my name', 4, 0.4), mk('c', 'you are goddamn right', 6, 0.4)];
  const plan = buildOp2Plan(lines, S(), 10);
  assert.deepEqual(
    plan.lines.map((l) => [l.big ? 'BIG' : 'normal', l.words.join(' ')]),
    [
      ['normal', 'i am the one'],
      ['BIG', 'who knocks tonight'],
      ['normal', 'say my name'],
      ['BIG', 'you are goddamn right'],
    ]
  );
  // the big screen shows one word at a time
  const big = plan.lines[1];
  assert.equal(op2Visible(big, 2.05).text, 'knocks');
  assert.equal(op2LineAt(plan, 1.7)?.index, 1, 'the overflow follows the normal screen straight away');
});

test('split: normalMaxWords 1-6 (default 4), deterministic, every word kept in order, no normal screen over the max', () => {
  assert.equal(S().normalMaxWords, 4);
  assert.equal(S({ normalMaxWords: 9 }).normalMaxWords, 6);
  assert.equal(S({ normalMaxWords: 0 }).normalMaxWords, 1);
  const words = 'one two three four five six seven eight nine ten eleven'.split(' ');
  const lines = Array.from({ length: 6 }, (_, i) => mk(`l${i}`, words.slice(0, 2 + i * 2).join(' '), i * 6, 0.25));
  for (let max = 1; max <= 6; max++) {
    const a = buildOp2Plan(lines, S({ normalMaxWords: max }), 40);
    const b = buildOp2Plan(lines.map((l) => ({ ...l })), S({ normalMaxWords: max }), 40);
    assert.deepEqual(a.lines.map((l) => l.words), b.lines.map((l) => l.words), 'same split every time (preview = export)');
    for (const l of a.lines) if (!l.big) assert.ok(l.words.length <= max, `max ${max}: normal screen "${l.words.join(' ')}"`);
    assert.deepEqual(a.lines.flatMap((l) => l.words), lines.flatMap((l) => l.words!.map((w) => w.text)), 'every word, in order');
    // a screen that overflowed is followed by its big screen
    a.lines.forEach((l, i) => {
      if (!l.big && l.words.length === max && a.lines[i + 1] && a.lines[i + 1].start < l.start + 6 - 1e-6) assert.equal(a.lines[i + 1].big, true);
    });
  }
  // with big words off the rest stays normal, in screens of at most the max
  const none = buildOp2Plan(lines, S({ bigRule: 'none' }), 40);
  assert.ok(none.lines.every((l) => !l.big && l.words.length <= 4));
});

// ---- Watermark v2 cadence --------------------------------------------------------------------------

test('Watermark v2: on every Nth big word (1-4, default 4, Watermark v1 stays the default mode), with its complete step only', () => {
  assert.equal(S().wmMode, 'v1');
  assert.equal(S().wmBigEvery, 4);
  assert.equal(S().wmText, '', 'blank by default');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 12, wmText: '@me' } } as never).wmMode, 'v1', 'old saves keep v1');
  for (const n of [1, 2, 3, 4]) {
    const on = Array.from({ length: 12 }, (_, i) => op2Wm2On(i, n));
    assert.deepEqual(on, Array.from({ length: 12 }, (_, i) => i % n === n - 1), `every ${n}`);
  }
  // big words are counted across screens
  const lines = [mk('a', 'one two', 0, 0.5), mk('b', 'cannibal criminal animal', 2, 0.6), mk('c', 'three four', 5, 0.5), mk('d', 'eat you up', 7, 0.5)];
  const plan = buildOp2Plan(lines, S({ wmMode: 'v2' }), 10);
  const bigs = plan.lines.filter((l) => l.big);
  assert.deepEqual(bigs.map((l) => l.bigWordBase), [0, 3]);
  // the complete step: "canni" is not complete, "cannibal" is
  const b0 = bigs[0];
  const steps0 = b0.steps.filter((x) => x.w === 0);
  assert.ok(steps0.length >= 2);
  assert.equal(op2WordComplete(b0, steps0[0].t + 0.01), false);
  assert.equal(op2WordComplete(b0, steps0[steps0.length - 1].t + 0.01), true);
  // layout from the measurements: band 1.43 caps above the baseline to 0.62 below, handle 0.16 word widths left of centre
  const at = op2Wm2Layout({ x0: 72, x1: 1206, top: 189, baseline: 568 }, 488, 65, 1280);
  assert.ok(Math.abs(at.y - 397) < 1.5, `baseline ${at.y}`);
  assert.ok(Math.abs(at.x + 244 - 455) < 4, `centre ${at.x + 244}`);
  assert.ok(Math.abs(at.band.y0 - 304) < 2 && Math.abs(at.band.y1 - 437) < 2, `band ${at.band.y0}-${at.band.y1}`);
  assert.equal(OP2_WM2.cap, 0.171);
});

/** Text drawn in one frame (with the fill colour) plus rectangles. */
function frame(style: LyricStyleConfig, lyrics: LyricLine[], t: number) {
  const texts: Array<{ text: string; fill: string; a: number; d: number }> = [];
  const rects: Array<{ fill: string; w: number; h: number }> = [];
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  let tf = [1, 0, 0, 1, 0, 0];
  const api: Record<string, unknown> = {
    fillRect: (_x: number, _y: number, w: number, h: number) => rects.push({ fill: String(props.fillStyle).toUpperCase(), w, h }),
    fillText: (text: string) => texts.push({ text, fill: String(props.fillStyle).toUpperCase(), a: tf[0], d: tf[3] }),
    setTransform: (...m: number[]) => (tf = m.length === 6 ? m : [1, 0, 0, 1, 0, 0]),
    measureText: (s: string) => ({ width: s.length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: 1280, height: 720, timeSec: t, lyrics, style, durationSec: 12 } as never);
  return { texts, rects };
}

test('Watermark v2 renders over every Nth big word only, once complete, and Watermark v1 then stays off', () => {
  const lines = [mk('a', 'one two', 0, 0.5), mk('b', 'cannibal criminal animal', 2, 0.6), mk('c', 'three four', 5, 0.5), mk('d', 'eat you up now', 7, 0.5)];
  for (const n of [1, 2, 3, 4]) {
    const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: OP2_VERSION, wmMode: 'v2', wmBigEvery: n, wmText: '@willlyricsss', wmEvery: 1, stretchOn: false } } as LyricStyleConfig;
    const plan = buildOp2Plan(lines, ourplaylist2Settings(style), 12);
    const seen: number[] = [];
    let g = 0;
    for (const l of plan.lines.filter((x) => x.big)) {
      l.words.forEach((_, w) => {
        const st = l.steps.filter((x) => x.w === w);
        const done = st[st.length - 1].t + 0.02;
        const has = frame(style, lines, done).texts.some((x) => x.text === '@willlyricsss');
        if (has) seen.push(g);
        if (st.length > 1) assert.equal(frame(style, lines, st[0].t + 0.02).texts.some((x) => x.text === '@willlyricsss'), false, 'not on a syllable step');
        g++;
      });
    }
    assert.deepEqual(seen, Array.from({ length: g }, (_, i) => i).filter((i) => i % n === n - 1), `every ${n}`);
    // no v1 handle under the normal lines in v2 mode
    assert.equal(frame(style, lines, 1.2).texts.some((x) => x.text.includes('willlyricsss')), false);
  }
});

// ---- stretch ---------------------------------------------------------------------------------------

test('stretch: the first word of a normal line is 5.28x tall / 1.83x wide for 2 frames (100 %), off at 0 % or switched off', () => {
  const s = S();
  assert.equal(s.stretchOn, true);
  assert.equal(s.stretchIntensity, 100);
  assert.deepEqual(op2StretchAt(s, 1, 1), { sx: OP2_STRETCH_REF.sx, sy: OP2_STRETCH_REF.sy });
  assert.deepEqual(op2StretchAt(s, 1, 1 + 1.5 / 30), { sx: OP2_STRETCH_REF.sx, sy: OP2_STRETCH_REF.sy }, 'frame 2 still stretched (no easing)');
  assert.deepEqual(op2StretchAt(s, 1, 1 + 2 / 30), { sx: 1, sy: 1 }, 'frame 3 back to normal');
  assert.deepEqual(op2StretchAt(S({ stretchIntensity: 0 }), 1, 1), { sx: 1, sy: 1 });
  assert.deepEqual(op2StretchAt(S({ stretchOn: false }), 1, 1), { sx: 1, sy: 1 });
  const half = op2StretchAt(S({ stretchIntensity: 50 }), 1, 1);
  assert.ok(Math.abs(half.sy - 3.14) < 1e-9 && Math.abs(half.sx - 1.415) < 1e-9);
  // in the renderer: the first word's transform carries the stretch, the next frame it does not
  const lines = [mk('a', 'i am cannibal', 1, 0.5), mk('b', 'cannibal', 3, 0.6)];
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: OP2_VERSION } } as LyricStyleConfig;
  const f1 = frame(style, lines, 1.01).texts.find((x) => x.text === 'i')!;
  assert.ok(Math.abs(f1.d - OP2_STRETCH_REF.sy) < 1e-6, `vertical ${f1.d}`);
  const f3 = frame(style, lines, 1.01 + 2 / 30).texts.find((x) => x.text === 'i')!;
  assert.equal(f3.d, 1);
  // big screens only with "Also on the first big word"
  const bigOff = frame(style, lines, 3.01).texts.filter((x) => /cann/i.test(x.text));
  assert.ok(bigOff.every((x) => x.d === 1));
  const styleBig = { ...style, ourplaylist2: { v: OP2_VERSION, stretchBig: true, fillOn: false } } as LyricStyleConfig;
  assert.ok(frame(styleBig, lines, 3.01).texts.some((x) => x.d > 2), 'big first word stretched when asked');
});

// ---- fill-in -----------------------------------------------------------------------------------------

test('fill-in: plain words never fill part way, the fill only grows, every finished word is full (all modes, with and without a finisher)', () => {
  const lines = [mk('a', 'go', 0, 0.4), mk('b', 'cannibal I am extraordinary up', 1, 0.7), mk('c', 'yes', 6, 0.4), mk('d', 'remember tomorrow everybody', 7, 0.5)];
  const fins = [
    { mode: 'none', sym: '', keepMark: false },
    { mode: 'typing', sym: '-', keepMark: false },
    { mode: 'line-end', sym: '~', keepMark: false },
  ] as const;
  for (const fin of fins) {
    for (const reveal of ['syllable', 'word'] as const) {
      for (const fillMode of ['syllable', 'smooth'] as const) {
        for (const flip of [false, true]) {
          const plan = buildOp2Plan(lines, S({ reveal, fillMode, flipOnWords: flip }), 12, { ...fin });
          for (const l of plan.lines.filter((x) => x.big)) {
            l.words.forEach((word, w) => {
              const st = l.steps.filter((x) => x.w === w);
              const plain = st.length <= 1;
              let prev = -1;
              const end = w + 1 < l.words.length ? l.steps.find((x) => x.w === w + 1)!.t : l.end;
              for (let t = st[0].t; t < end; t += 1 / 60) {
                const f = op2FillProgress(l, w, t, fillMode);
                const frac = f.prefix === null ? 1 : (f.prefix.length + (f.next !== null ? (f.next.length - f.prefix.length) * f.p : 0)) / word.length;
                const tag = `${fin.mode}/${reveal}/${fillMode}/${flip} "${word}" @${t.toFixed(3)}`;
                if (plain) assert.equal(frac, 1, `${tag}: a plain word is full at once`);
                assert.ok(frac >= prev - 1e-9, `${tag}: never un-fills (${prev} -> ${frac})`);
                prev = frac;
              }
              assert.equal(op2FillProgress(l, w, st[st.length - 1].t, fillMode).prefix, null, `${word}: full from its last step`);
              assert.equal(op2FillProgress(l, w, l.end - 1e-3, fillMode).prefix, null, `${word}: full at the line end`);
            });
          }
        }
      }
    }
  }
});

test('fill-in in the renderer: "cannibal" fills by its syllables and stays full; one-syllable "up" is full at once', () => {
  const lines = [mk('a', 'go on', 0, 0.4), mk('b', 'cannibal up', 1, 0.9)];
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: OP2_VERSION, fillUnfilled: 'outline', stretchOn: false, spacingOn: false } } as LyricStyleConfig;
  const plan = buildOp2Plan(lines, ourplaylist2Settings(style), 12);
  const big = plan.lines.find((l) => l.big)!;
  const fillAt = (t: number) => frame(style, lines, t).texts.filter((x) => x.text.length > 1 && x.text !== '@').length;
  // while "cannibal" is part way the word is drawn as an outline + a filled clip of the same text
  const st = big.steps.filter((x) => x.w === 0);
  assert.ok(st.length >= 2);
  const upStep = big.steps.find((x) => x.w === 1)!;
  assert.ok(fillAt(st[st.length - 1].t + 0.01) >= 1);
  assert.equal(op2FillProgress(big, 1, upStep.t + 1e-3).prefix, null);
  assert.equal(op2FillProgress(big, 0, upStep.t - 1e-3).prefix, null, 'cannibal full before up comes');
});

test('fill-in / syllable steps follow the voice: a word held on screen past its sung end is full by its sung end', () => {
  // the display hold stretches "tonight" to 4.0 s; it is sung 3.2-3.63 s
  const l = { id: 'h', text: 'who knocks tonight', start: 2.3, end: 4, words: [
    { text: 'who', start: 2.3, end: 2.75, sungEnd: 2.73 },
    { text: 'knocks', start: 2.75, end: 3.2, sungEnd: 3.18 },
    { text: 'tonight', start: 3.2, end: 4.0, sungEnd: 3.63 },
  ] } as LyricLine;
  const plan = buildOp2Plan([l], S({ bigRule: 'all' }), 6, { mode: 'typing', sym: '-', keepMark: false });
  const big = plan.lines[0];
  const st = big.steps.filter((x) => x.w === 2);
  assert.ok(st[st.length - 1].t <= 3.63, `last step at ${st[st.length - 1].t}`);
  assert.equal(op2FillProgress(big, 2, 3.63).prefix, null, 'full once sung');
});
