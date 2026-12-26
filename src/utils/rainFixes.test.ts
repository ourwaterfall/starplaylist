/**
 * rain lyrics v1 fixes (2026-12-26, the user: "normal words should be all lowercase (like word type); and
 * some effects do the exact same thing twice in a row"): the lowercase rule, the no-repeat planner and its
 * in-effect variations, and the layout fixes found on the 9:16 / 16:9 frame sheets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine } from '../types/studio';
import {
  planRain,
  rainCase,
  rainClusterBox,
  rainClusterFit,
  rainClusterFitted,
  rainClusterOrigin,
  rainLayoutCluster,
  rainLyricsV1Settings,
  RAIN_EFFECTS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_LYRICS_V1_VERSION,
  rainWeightKey,
  type RainEffect,
  type RainLyricsV1Settings,
} from './rainLyricsV1Style';
import { basicWrap } from './rainBasic';

const L = (text: string, t0: number, step = 0.32): LyricLine => {
  const ws = text.split(' ');
  return { id: `l${t0}`, text, start: t0, end: t0 + ws.length * step + 0.3, words: ws.map((w, i) => ({ text: w, start: t0 + i * step, end: t0 + (i + 1) * step })) } as unknown as LyricLine;
};
const SONG: LyricLine[] = [
  L('In the sun all you took away from me', 1),
  L('These days I think are so strange', 4.6),
  L('And what the hell were we?', 7.6, 0.26),
  L('Tell me we were just friends', 9.6, 0.28),
  L("I'm good without you no no no", 11.6, 0.3),
  L('Scared of my own image IMMATURITY', 14.2, 0.36),
  L('Fear might be the death of me', 17, 0.3),
  L("Don't know what's inside of me", 19.4, 0.3),
  L('Hold me close', 21.6, 0.4),
  L('Baby the trust', 23.2, 0.35),
  L('Trust me', 24.6, 0.4),
];
const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });
const only = (...es: RainEffect[]): Partial<RainLyricsV1Settings> => Object.fromEntries(RAIN_EFFECTS.map((e) => [rainWeightKey(e), es.includes(e) ? 50 : 0]));

// ---- lowercase ---------------------------------------------------------------------------------------------

test('normal words: lowercase by default, "as written" keeps the lyric', () => {
  assert.equal(RAIN_LYRICS_V1_DEFAULTS.wordCase, 'lower');
  assert.equal(rainCase("I'm Good Without YOU", S()), "i'm good without you");
  assert.equal(rainCase("I'm Good Without YOU", S({ wordCase: 'asis' })), "I'm Good Without YOU");
  // accented capitals lower too
  assert.equal(rainCase('ÉTÉ Ñandú', S()), 'été ñandú');
});

test('saved projects: no key opens lowercase, "as written" is kept, junk falls back', () => {
  assert.equal(rainLyricsV1Settings({}).wordCase, 'lower');
  // a v6 save (before the setting) opens lowercase, the user asked for it on existing projects
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 6, bxSize: 7 } } as never).wordCase, 'lower');
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 7, wordCase: 'asis' } } as never).wordCase, 'asis');
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { wordCase: 'UPPER' } } as never).wordCase, 'lower');
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 6 } } as never).v, RAIN_LYRICS_V1_VERSION);
  // the rest of an old save is untouched by the new key
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 6, wBig: 12, seed: 77 } } as never).wBig, 12);
});

// ---- no repeats --------------------------------------------------------------------------------------------

test('planner: never the same effect on two lines in a row (default mix, many seeds)', () => {
  for (let seed = 0; seed < 300; seed++) {
    const segs = planRain(SONG, S({ seed })).segs;
    for (let i = 1; i < segs.length; i++) assert.notEqual(segs[i].effect, segs[i - 1].effect, `seed ${seed} line ${i}: ${segs[i].effect} twice`);
    for (const g of segs) assert.equal(g.variant, 0);
  }
});

test('planner: two effects alternate; long lines chunked into parts never repeat either', () => {
  for (let seed = 0; seed < 60; seed++) {
    const segs = planRain(SONG, S({ seed, ...only('big', 'build'), maxWords: 3 })).segs;
    for (let i = 1; i < segs.length; i++) assert.notEqual(segs[i].effect, segs[i - 1].effect, `seed ${seed} part ${i}`);
  }
});

test('planner: a weight-0 effect never comes back to break a repeat', () => {
  for (let seed = 0; seed < 60; seed++) for (const g of planRain(SONG, S({ seed, ...only('random', 'circle') })).segs) assert.ok(g.effect === 'random' || g.effect === 'circle');
});

test('planner: one effect on repeats it, alternating its variation', () => {
  for (const sets of [S({ ...only('random') }), S({ only: 'script' })]) {
    const segs = planRain(SONG, sets).segs;
    segs.forEach((g, i) => assert.equal(g.variant, i));
  }
});

test('planner: deterministic (preview == export), seeded by line index', () => {
  for (let seed = 0; seed < 20; seed++) assert.deepEqual(planRain(SONG, S({ seed })), planRain(JSON.parse(JSON.stringify(SONG)), S({ seed })));
  // "force" still pins effects (harnesses, previews), even twice in a row
  const f = planRain(SONG, S(), ['big', 'big', 'big']).segs;
  assert.deepEqual(
    f.slice(0, 3).map((g) => [g.effect, g.variant]),
    [
      ['big', 0],
      ['big', 1],
      ['big', 2],
    ]
  );
});

test('big words: two big lines in a row never come in the same way', () => {
  const segs = planRain(SONG, S({ only: 'big' })).segs;
  for (let i = 1; i < segs.length; i++) assert.notEqual(segs[i].entry, segs[i - 1].entry, `line ${i}`);
  // all three entries are used
  assert.equal(new Set(segs.map((g) => g.entry)).size, 3);
  // in the mix the big lines alternate too
  for (let seed = 0; seed < 200; seed++) {
    const bigs = planRain(SONG, S({ seed })).segs.filter((g) => g.effect === 'big');
    for (let i = 1; i < bigs.length; i++) assert.notEqual(bigs[i].entry, bigs[i - 1].entry, `seed ${seed}`);
  }
});

test('random words: a random line right after another one slides the other way', () => {
  const s = S({ only: 'random' });
  const segs = planRain(SONG, s).segs;
  const measure = (t: string, px: number) => t.length * 0.42 * px;
  const slide = (k: number) => {
    const g = segs[k];
    const c = rainLayoutCluster(g.words.map((w) => w.text), 1280, 720, s, g.index, measure);
    const a = rainClusterOrigin(g, c, g.start, 1280, 720, s).x;
    const b = rainClusterOrigin(g, c, g.until - 0.01, 1280, 720, s).x;
    return Math.sign(b - a);
  };
  // lines 1 / 2 (fit the frame without clamping): opposite slides
  assert.equal(slide(1) * slide(2), -1);
});

// ---- layout fixes ------------------------------------------------------------------------------------------

test('random words at 9:16: sized on the width too, two or three rows, inside 3 % of the sides', () => {
  const measure = (t: string, px: number) => t.length * 0.42 * px;
  const s = S();
  for (const text of ['these days i think are so strange', 'in the sun all you', "don't know what's inside of me"]) {
    const texts = text.split(' ');
    const c = rainClusterFitted(texts, 720, 1280, s, 1, measure).c;
    assert.ok(rainClusterFit(c, 720, 1280) >= 0.99);
    const rows = new Set(c.words.map((w) => Math.round(w.y))).size;
    assert.ok(rows <= 4, `${text}: ${rows} rows`);
    // big words are no bigger than 1.2x the width allows
    assert.ok(Math.max(...c.words.map((w) => w.px)) <= 0.21 * 1.2 * 720 * 1.13);
    const seg = planRain([L(text, 0)], { ...s, only: 'random' }).segs[0];
    const bx = rainClusterBox(c, c.words.length);
    for (let t = 0; t < seg.until; t += 0.05) {
      const o = rainClusterOrigin(seg, c, t, 720, 1280, s);
      if (bx.x1 - bx.x0 <= 0.94 * 720) assert.ok(o.x + bx.x0 >= 0.03 * 720 - 0.5 && o.x + bx.x1 <= 0.97 * 720 + 0.5, `${text} x at ${t}`);
      assert.ok(o.y + bx.y1 <= 0.88 * 1280 + 0.5, `${text} runs into the paw print at ${t}`);
    }
  }
});

test('small typography blocks stay inside 72 % of the height (clear of the paw print)', () => {
  const adv = new Array(9).fill(2.6);
  const L2 = basicWrap(adv, 0.25, 0.7, 400, 800, 120, 400, 140);
  const h = (L2.rows - 1) * L2.pitch + L2.cap;
  assert.ok(h <= 0.72 * 800 + 0.5, String(h));
});

// ---- renderer (needs @napi-rs/canvas) ------------------------------------------------------------------------

test('renderer: normal words draw lowercase, capital effects keep caps, every effect at 9:16 and 16:9', async (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts: { registerFromPath: (p: string, f: string) => void } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  // the faces the effects draw with (a missing face measures as nothing in node: no sprite at all)
  const F = new URL('../../public/fonts/', import.meta.url).pathname;
  for (const [file, fam] of [
    ['LiberationSansNarrow-Regular.ttf', 'Arial Narrow'],
    ['LiberationSans-Regular.woff2', 'Cadence Arial'],
    ['LiberationSans-Bold.woff2', 'VibeyV1 Italic'],
    ['LeagueGothic-Regular.woff2', 'League Gothic'],
    ['Onest-VF.woff2', 'Onest'],
    ['Anton-Regular.woff', 'Op2 Big'],
    ['Italianno-Regular.woff2', 'Thunder Script'],
    ['FrauncesSoft-Bold.woff2', 'VibeyV1 Fade'],
  ])
    napi.GlobalFonts.registerFromPath(F + file, fam);
  const drawn: string[] = [];
  const { setScratchCanvasFactory } = await import('./scratchCanvas');
  setScratchCanvasFactory((w: number, h: number) => napi.createCanvas(w, h) as never);
  // every word is rastered into a sprite with fillText / strokeText: recorded on the context's prototype
  const proto = Object.getPrototypeOf(napi.createCanvas(4, 4).getContext('2d')) as CanvasRenderingContext2D;
  const fill = proto.fillText;
  const stroke = proto.strokeText;
  proto.fillText = function (this: CanvasRenderingContext2D, txt: string, x: number, y: number, m?: number) {
    drawn.push(txt);
    return m === undefined ? fill.call(this, txt, x, y) : fill.call(this, txt, x, y, m);
  };
  proto.strokeText = function (this: CanvasRenderingContext2D, txt: string, x: number, y: number, m?: number) {
    drawn.push(txt);
    return m === undefined ? stroke.call(this, txt, x, y) : stroke.call(this, txt, x, y, m);
  };
  t.after(() => {
    proto.fillText = fill;
    proto.strokeText = stroke;
    setScratchCanvasFactory(null);
  });
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;
  const { renderRainLyricsV1Frame } = await import('./rainLyricsV1Renderer');
  const { clearTextSprites } = await import('./textSpriteCache');
  const lyrics = [L('Tell Me We Were JUST Friends', 0.2, 0.3)];
  const CAPS: RainEffect[] = ['big', 'oneword', 'script', 'outline'];
  for (const e of RAIN_EFFECTS) {
    for (const wordCase of ['lower', 'asis'] as const) {
      for (const [W, H] of [
        [180, 320],
        [320, 180],
      ]) {
        // every pass rasters its own sprites (a cached sprite draws no text)
        clearTextSprites();
        drawn.length = 0;
        const style = { animationStyle: 'rain-lyrics-v1', rainLyricsV1: { only: e, wordCase, wmShow: false, seed: 3 } } as never;
        for (let tt = 0.25; tt < 2.2; tt += 0.15) {
          const cv = napi.createCanvas(W, H);
          renderRainLyricsV1Frame({ ctx: cv.getContext('2d'), width: W, height: H, timeSec: tt, lyrics, style, durationSec: 4, exporting: true });
        }
        const words = drawn.filter((x) => /[a-z]/i.test(x) && !/Hamburgefonstiv|^n n$|^n$/.test(x));
        assert.ok(words.length > 0, `${e} drew no words`);
        if (CAPS.includes(e)) {
          // the capital word itself stays caps (script adds its handwritten lowercase word on top)
          assert.ok(
            words.some((x) => x === x.toUpperCase()),
            `${e} lost its caps: ${words.join(' | ')}`
          );
        } else if (wordCase === 'lower') {
          for (const x of words) if (e !== 'backdrop' || x !== x.toUpperCase()) assert.equal(x, x.toLowerCase(), `${e} ${W}x${H}: "${x}" not lowercase`);
        } else assert.ok(words.some((x) => /[A-Z]/.test(x) && x !== x.toUpperCase()), `${e} as written lost its capitals: ${words.join(' | ')}`);
      }
    }
  }
});
