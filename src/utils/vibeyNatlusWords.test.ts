/**
 * vibey v1 "Random words (natlusmd)": the line plays like natlusmd v1. Every word of the line stays
 * until the line ends, each at its own spread-out random spot and size (no overlaps, inside the safe
 * area, readable), sliding in from its own side; the director picks it; the renderer draws every sung
 * word (also right after a Camera focus line) the same way for the same time (preview == export).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VIBEY_NAT_SLIDE_PX,
  VIBEY_V1_VERSION,
  buildVibeyPlan,
  migrateVibeyV1,
  vibeyMinTextPx,
  vibeyNatFrame,
  vibeyNatLayout,
  vibeyNatOverlap,
  vibeyNatUnit,
  vibeyNatSlide,
  vibeyV1Settings,
  type VibeyNatLayout,
} from './vibeyV1Style';
import { natSyllableDelay, syllableSplit } from './natlusStyle';
import { renderVibeyV1Frame } from './vibeyV1Renderer';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

const line = (text: string, starts: number[], end: number): LyricLine => {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })) } as unknown as LyricLine;
};
const S = (o: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: o } as never);
/** Arial Narrow-ish widths: ~0.42 em a letter. */
const measure = (text: string, px: number) => Array.from(text).length * 0.42 * px;

const PHRASES = [
  'late night drive with the windows down',
  'never planned that one day,',
  "you're my favourite kind of dream",
  'i keep on falling in and out of love',
  'stay',
  'under neon skies we fall',
  'hold me SLOWLY in the glow tonight',
];
const FRAMES = [
  [1280, 720],
  [1920, 1080],
  [960, 720],
  [1080, 1920],
  [720, 1280],
  [1080, 1080],
];

function lay(text: string, W: number, H: number, seed: number, seg: number, o: Partial<{ size: number; spread: number; drift: number }> = {}): VibeyNatLayout {
  return vibeyNatLayout(text.split(' ').slice(0, 8), { W, H, seed, seg, size: o.size ?? 100, spread: o.spread ?? 100, drift: o.drift ?? 100, minPx: vibeyMinTextPx(W, H) / 0.7, measure });
}

test('random words: every word gets its own spot, never overlapping, inside the safe area, readable', () => {
  for (const [W, H] of FRAMES) {
    for (let seed = 1; seed <= 6; seed++) {
      PHRASES.forEach((ph, seg) => {
        for (const size of [100, 200]) {
          const L = lay(ph, W, H, seed, seg, { size });
          const tag = `${W}x${H} seed ${seed} "${ph}" size ${size}`;
          assert.equal(L.boxes.length, Math.min(8, ph.split(' ').length), tag);
          const minPx = vibeyMinTextPx(W, H) / 0.7;
          for (const b of L.boxes) {
            assert.ok(b.px >= minPx - 1e-6, `${tag}: "${b.text}" readable`);
            assert.ok(b.x >= L.safe.x0 - 1e-6 && b.x + b.w <= L.safe.x1 + 1e-6, `${tag}: "${b.text}" inside (x)`);
            assert.ok(b.y - b.asc >= L.safe.y0 - 1e-6 && b.y + b.desc <= L.safe.y1 + 1e-6, `${tag}: "${b.text}" inside (y)`);
            assert.ok(L.safe.x0 >= 0 && L.safe.x1 <= W && L.safe.y0 >= 0 && L.safe.y1 <= H);
          }
          for (let i = 0; i < L.boxes.length; i++)
            for (let j = i + 1; j < L.boxes.length; j++) assert.ok(!vibeyNatOverlap(L.boxes[i], L.boxes[j], 0), `${tag}: "${L.boxes[i].text}" / "${L.boxes[j].text}" overlap`);
        }
      });
    }
  }
});

test('random words: sizes vary like natlusmd (big and small words) and the words spread out', () => {
  let varied = 0;
  let lines = 0;
  for (let seed = 1; seed <= 8; seed++) {
    PHRASES.forEach((ph, seg) => {
      if (ph.split(' ').length < 4) return;
      const L = lay(ph, 1280, 720, seed, seg);
      const px = L.boxes.map((b) => b.px);
      lines++;
      if (Math.max(...px) / Math.min(...px) >= 1.6) varied++;
      // spread: the words cover a good part of the frame, not one tight row
      const x0 = Math.min(...L.boxes.map((b) => b.x));
      const x1 = Math.max(...L.boxes.map((b) => b.x + b.w));
      const y0 = Math.min(...L.boxes.map((b) => b.y - b.asc));
      const y1 = Math.max(...L.boxes.map((b) => b.y + b.desc));
      assert.ok(x1 - x0 > 0.4 * 1280 && y1 - y0 > 0.35 * 720, `spread seed ${seed} "${ph}"`);
      // a different seed puts the words somewhere else (random spots, not a fixed template)
      const L2 = lay(ph, 1280, 720, seed + 100, seg);
      assert.ok(L.boxes.some((b, i) => Math.abs(b.x - L2.boxes[i].x) > 20 || Math.abs(b.y - L2.boxes[i].y) > 20));
    });
  }
  assert.ok(varied / lines >= 0.8, `size contrast on ${varied}/${lines} lines`);
  // a small function word is smaller than a content word of the same line
  const L = lay('late night drive with the windows down', 1280, 720, 1, 0);
  const px = (w: string) => L.boxes.find((b) => b.text === w)!.px;
  assert.ok(px('the') < px('windows') && px('with') < px('drive'));
});

test('random words: slide directions vary (left / right / top / bottom), never the same twice in a row', () => {
  const seen = new Set<number>();
  for (let seed = 1; seed <= 5; seed++) {
    PHRASES.forEach((ph, seg) => {
      const L = lay(ph, 1280, 720, seed, seg);
      L.boxes.forEach((b, i) => {
        seen.add(b.dir);
        if (i) assert.notEqual(b.dir, L.boxes[i - 1].dir);
      });
    });
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
  // the slide starts on its side and settles on the spot
  assert.deepEqual(vibeyNatSlide(0, 0, 100), { dx: -VIBEY_NAT_SLIDE_PX, dy: 0 });
  assert.deepEqual(vibeyNatSlide(1, 0, 100), { dx: VIBEY_NAT_SLIDE_PX, dy: 0 });
  assert.deepEqual(vibeyNatSlide(2, 0, 100), { dx: 0, dy: -VIBEY_NAT_SLIDE_PX });
  assert.deepEqual(vibeyNatSlide(3, 0, 100), { dx: 0, dy: VIBEY_NAT_SLIDE_PX });
});

test('random words: the words accumulate (each appears when sung) and ALL stay until the line ends', () => {
  const lyr = [line('late night drive with the windows down', [1, 1.3, 1.6, 1.9, 2.2, 2.5, 2.8], 3.6), line('stay with me', [5, 5.4, 5.8], 6.6)];
  const s = S({ v: VIBEY_V1_VERSION, intro: false, pins: [{ i: 0, t: '', fx: 'natlus' }, { i: 1, t: '', fx: 'natlus' }] });
  const plan = buildVibeyPlan(lyr, s, 8);
  const seg = plan.segs[0];
  assert.equal(seg.effect, 'natlus');
  const L = lay(seg.words.map((w) => w.text).join(' '), 1280, 720, s.seed, seg.index);
  const opts = { seed: s.seed, seg: seg.index, segStart: seg.start, until: seg.until, drift: 100, k720: 1, syllables: true, splitAt: (t: string, a: number, b: number) => ({ delay: natSyllableDelay(t, a, b), split: syllableSplit(t, b - a) }) };
  let prev = 0;
  let max = 0;
  for (let t = seg.start - 0.2; t < seg.until; t += 1 / 30) {
    const st = vibeyNatFrame(L, seg.words, t, opts);
    const shown = st.filter((x) => x.visible).length;
    const sung = seg.words.filter((w) => w.start <= t).length;
    assert.equal(shown, sung, `t=${t.toFixed(3)}: every sung word shows`);
    assert.ok(shown >= prev, `t=${t.toFixed(3)}: never fewer words than the frame before`);
    // landed words are fully there
    for (const x of st) if (x.visible && t - seg.words[x.word].start > 0.3) assert.equal(x.alpha, 1);
    prev = shown;
    max = Math.max(max, shown);
  }
  assert.equal(max, 7);
  // all 7 hold on screen to the end of the line, then the line is gone (hard cut, natlusmd v1)
  assert.equal(vibeyNatFrame(L, seg.words, seg.until - 0.01, opts).filter((x) => x.visible).length, 7);
  assert.equal(vibeyNatFrame(L, seg.words, seg.until + 0.01, opts).filter((x) => x.visible).length, 0);
  // the glide moves the whole cluster together: spacing between two words never changes once landed
  const a = vibeyNatFrame(L, seg.words, 3.0, opts);
  const b = vibeyNatFrame(L, seg.words, 3.5, opts);
  assert.ok(Math.abs(a[0].x - a[1].x - (b[0].x - b[1].x)) < 1e-6 && Math.abs(a[0].y - a[1].y - (b[0].y - b[1].y)) < 1e-6);
  // deterministic (preview == export)
  assert.deepEqual(vibeyNatFrame(L, seg.words, 2.31, opts), vibeyNatFrame(L, seg.words, 2.31, opts));
  assert.deepEqual(lay('late night drive with the windows down', 1280, 720, 3, 2), lay('late night drive with the windows down', 1280, 720, 3, 2));
});

test('random words: long words come in by syllables like natlusmd v1', () => {
  const words = [{ start: 0, end: 1.2 }];
  const L = lay('courtney', 1280, 720, 1, 0);
  const opts = { seed: 1, seg: 0, segStart: 0, until: 3, drift: 100, k720: 1, syllables: true, splitAt: (t: string, a: number, b: number) => ({ delay: natSyllableDelay(t, a, b), split: syllableSplit(t, b - a) }) };
  const d = natSyllableDelay('courtney', 0, 1.2);
  assert.ok(d > 0);
  const early = vibeyNatFrame(L, words, d / 2, opts)[0];
  assert.ok(early.head > 0 && early.head < 8 && early.tailAlpha === 0, 'first chunk only');
  const late = vibeyNatFrame(L, words, d + 0.5, opts)[0];
  assert.equal(late.head, 8);
});

test('random words: the background flips once per line like natlusmd v1 (or per word when chosen)', () => {
  const lyr = [line('late night drive with the windows down', [1, 1.3, 1.6, 1.9, 2.2, 2.5, 2.8], 3.6)];
  const pins = [{ i: 0, t: '', fx: 'natlus' }];
  const p = buildVibeyPlan(lyr, S({ v: VIBEY_V1_VERSION, intro: false, pins }), 5);
  assert.deepEqual(p.steps, [p.segs[0].start]);
  const pw = buildVibeyPlan(lyr, S({ v: VIBEY_V1_VERSION, intro: false, pins, natInvertBy: 'word' }), 5);
  assert.equal(pw.steps.length, 7);
});

test('settings v3+: defaults + migration (v2 saves take the natlusmd v1 look, v1 saves keep their mix)', () => {
  assert.equal(VIBEY_V1_VERSION, 4);
  const d = S({});
  assert.equal(d.natInvertBy, 'line');
  assert.equal(d.natEcho, true);
  const v2 = S({ v: 2, wNatlus: 70 });
  assert.equal(v2.v, VIBEY_V1_VERSION);
  assert.equal(v2.wNatlus, 70);
  assert.equal(v2.natInvertBy, 'line');
  assert.equal(S({ v: 1 }).wNatlus, 0, 'pre-natlus saves still start with it off');
  assert.equal(migrateVibeyV1({ v: 2 }).v, VIBEY_V1_VERSION);
  assert.equal(S({ natInvertBy: 'nope' }).natInvertBy, 'line');
  assert.equal(S({ natInvertBy: 'word', natEcho: false }).natEcho, false);
});

test('the director picks random words on its own (default weights) for lines that suit it', () => {
  const lyr: LyricLine[] = [];
  let t = 1;
  const texts = ['late night drive with the windows down', "you're my favourite kind of dream", 'under neon skies we fall', 'hold me slowly in the glow', "and I don't wanna wake up", 'never planned that one day', 'be us against the world', 'we keep all our promises'];
  for (let r = 0; r < 4; r++)
    for (const tx of texts) {
      const n = tx.split(' ').length;
      lyr.push(line(tx, Array.from({ length: n }, (_, i) => t + i * 0.38), t + n * 0.38 + 0.4));
      t += n * 0.38 + 1;
    }
  let hits = 0;
  for (let seed = 1; seed <= 6; seed++) hits += buildVibeyPlan(lyr, S({ v: VIBEY_V1_VERSION, intro: false, seed }), t + 1).segs.filter((g) => g.effect === 'natlus').length;
  assert.ok(hits >= 3, `natlus chosen ${hits} times`);
});

// ---- the renderer, with a recording 2D context ------------------------------------------------------

interface Rec {
  text: string;
  x: number;
  y: number;
  alpha: number;
  /** Device transform (scale, translate) at the call. */
  m: number[];
}
function fakeCtx(W: number, H: number, rec: Rec[]) {
  let m = [1, 0, 0, 1, 0, 0];
  const stack: { m: number[]; a: number; font: string }[] = [];
  const state = { globalAlpha: 1, font: '10px sans-serif' };
  const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const grad = { addColorStop() {} };
  const target: Record<string, unknown> = {
    canvas: { width: W, height: H },
    save: () => stack.push({ m: m.slice(), a: state.globalAlpha, font: state.font }),
    restore: () => {
      const s = stack.pop();
      if (s) {
        m = s.m;
        state.globalAlpha = s.a;
        state.font = s.font;
      }
    },
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = [a, b, c, d, e, f]),
    resetTransform: () => (m = [1, 0, 0, 1, 0, 0]),
    translate: (x: number, y: number) => (m = mul(m, [1, 0, 0, 1, x, y])),
    scale: (x: number, y: number) => (m = mul(m, [x, 0, 0, y, 0, 0])),
    rotate: (r: number) => (m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0])),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = mul(m, [a, b, c, d, e, f])),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    measureText: (t: string) => {
      const px = Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 10);
      return { width: measure(t, px), actualBoundingBoxAscent: px * 0.73, actualBoundingBoxDescent: px * 0.2 };
    },
    fillText: (text: string, x: number, y: number) => rec.push({ text, x, y, alpha: state.globalAlpha, m: m.slice() }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    isPointInPath: () => false,
  };
  return new Proxy(target, {
    get(o, k) {
      if (k === 'globalAlpha') return state.globalAlpha;
      if (k === 'font') return state.font;
      if (k in o) return o[k as string];
      return () => undefined;
    },
    set(o, k, v) {
      if (k === 'globalAlpha') state.globalAlpha = v;
      else if (k === 'font') state.font = v;
      else o[k as string] = v;
      return true;
    },
    has(o, k) {
      return k !== 'letterSpacing' ? k in o || true : true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function wordsAt(lyrics: LyricLine[], style: LyricStyleConfig, t: number, W = 1280, H = 720): Rec[] {
  const rec: Rec[] = [];
  renderVibeyV1Frame({ ctx: fakeCtx(W, H, rec), width: W, height: H, timeSec: t, lyrics, style, durationSec: 12, exporting: true } as never);
  return rec.filter((r) => r.alpha > 0.01);
}

test('renderer: a random-words line draws every sung word and keeps them all, also right after a camera line', () => {
  const lyr = [line("we'd keep all our promises", [1, 1.5, 2, 2.5, 3], 4), line('late night drive with the windows down', [4.2, 4.5, 4.8, 5.1, 5.4, 5.7, 6.0], 7)];
  const style = { animationStyle: 'vibey-v1', vibeyV1: { v: VIBEY_V1_VERSION, intro: false, wmShow: false, natEcho: false, pins: [{ i: 0, t: '', fx: 'camera' }, { i: 1, t: '', fx: 'natlus' }] } } as unknown as LyricStyleConfig;
  for (const [W, H] of [
    [1280, 720],
    [1080, 1920],
  ]) {
    let prev = 0;
    const want = ['late', 'night', 'drive', 'with', 'the', 'windows', 'down'];
    for (let t = 4.2; t < 6.95; t += 1 / 30) {
      const r = wordsAt(lyr, style, t, W, H);
      const texts = r.map((x) => x.text);
      const sung = want.filter((_, i) => 4.2 + i * 0.3 <= t - 0.02);
      for (const w of sung) assert.ok(texts.some((x) => x === w || w.startsWith(x)), `${W}x${H} t=${t.toFixed(2)}: "${w}" shows (${texts.join(',')})`);
      assert.ok(r.length >= prev, `${W}x${H} t=${t.toFixed(2)}: no word disappears`);
      prev = r.length;
      assert.ok(r.length >= sung.length);
      // the camera's zoom is gone: words are drawn with the plain transform, on the frame
      for (const x of r) {
        assert.deepEqual(x.m, [1, 0, 0, 1, 0, 0], 'no camera transform left over');
        assert.ok(x.x >= 0 && x.x < W && x.y > 0 && x.y <= H, `${x.text} on the frame`);
      }
    }
    assert.equal(prev, 7);
  }
  // same time, same frame (preview == export)
  assert.deepEqual(wordsAt(lyr, style, 5.33), wordsAt(lyr, style, 5.33));
});
