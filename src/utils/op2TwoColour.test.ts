/**
 * ourplaylist v2 v10 (2026-12-22, the user: "there should only be 2 colors inverting"): every combo
 * is exactly two colours, and no frame of a render ever paints a third one. Checked two ways:
 *  - every paint call of the real renderer, over whole songs, every pair and the strobe / fill /
 *    symbol options, uses only the pair's two colours (a recording canvas, runs everywhere);
 *  - real pixels (when @napi-rs/canvas is installed, or CANVAS_MOD points at it): no pixel is off
 *    the line between the two colours, i.e. nothing but the two colours and their anti-aliasing.
 * Plus the migrations that move every old save onto a pair.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OP2_DEFAULTS,
  OP2_LEGACY_PAIRS,
  OP2_PALETTES,
  OP2_PALETTE_ALIASES,
  OP2_PALETTE_DUPLICATE,
  OP2_VERSION,
  buildOp2Plan,
  op2Colors,
  op2Contrast,
  op2PaletteDistance,
  op2StrobeSwapped,
  op2ToneAt,
  op2ToneColors,
  ourplaylist2Settings,
  type Op2Palette,
} from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { setScratchCanvasFactory } from './scratchCanvas';
import { presetDefaults, normalizeProjectStyles } from './styleSettings';
import { op2DistanceFromPair, op2OffPairShare } from './op2TwoColourCheck';

const byId = (id: string) => OP2_PALETTES.find((p) => p.id === id);

// ---- the pairs ------------------------------------------------------------------------------------

test('v10 pairs: every combo is exactly two colours (a dark one and a light one), 30+, readable, no look-alikes', () => {
  assert.equal(OP2_VERSION, 10);
  assert.ok(OP2_PALETTES.length >= 30, `${OP2_PALETTES.length} pairs`);
  for (const p of OP2_PALETTES) {
    assert.deepEqual(Object.keys(p).sort(), ['bgDark', 'bgLight', 'id', 'label'], `${p.id}: only two colours`);
    assert.match(p.bgDark, /^#[0-9A-F]{6}$/);
    assert.match(p.bgLight, /^#[0-9A-F]{6}$/);
    const c = op2Colors({ palette: p.id, bgDark: '#000000', bgLight: '#FFFFFF' });
    assert.deepEqual(Object.values(c).sort(), [p.bgDark, p.bgLight].sort(), `${p.id}: op2Colors gives the two colours and nothing else`);
    assert.deepEqual(op2ToneColors(c, 'dark'), { bg: p.bgDark, ink: p.bgLight }, `${p.id}: light text on the dark screen`);
    assert.deepEqual(op2ToneColors(c, 'light'), { bg: p.bgLight, ink: p.bgDark }, `${p.id}: dark text on the light screen`);
    assert.ok(op2Contrast(p.bgDark, p.bgLight) >= 4.5, `${p.id} contrast ${op2Contrast(p.bgDark, p.bgLight).toFixed(2)}`);
  }
  assert.equal(new Set(OP2_PALETTES.map((p) => p.id)).size, OP2_PALETTES.length);
  assert.equal(new Set(OP2_PALETTES.map((p) => p.label)).size, OP2_PALETTES.length);
  for (let i = 0; i < OP2_PALETTES.length; i++) {
    for (let j = i + 1; j < OP2_PALETTES.length; j++) {
      const d = op2PaletteDistance(OP2_PALETTES[i], OP2_PALETTES[j]);
      assert.ok(d >= OP2_PALETTE_DUPLICATE, `${OP2_PALETTES[i].id} ~ ${OP2_PALETTES[j].id} (${d.toFixed(1)})`);
    }
  }
});

test('v10 pairs: the user\'s reference cards first, colours exact; Ink Navy / Parchment Cream is the default', () => {
  const want: Array<[string, string, string]> = [
    ['ink-parchment', '#1B2A3D', '#EDE3C8'],
    ['burgundy-parchment', '#5C1F2E', '#EDE3C8'],
    ['wine-blush', '#7A1F3D', '#F2D9DE'],
    ['plum-dusty-rose', '#2B1B26', '#C97B8B'],
    ['plum-blush', '#2B1B26', '#F2D9DE'],
    ['midnight-blush', '#201B31', '#DCB1C2'],
    ['carbon-blush', '#07060B', '#DCB1C2'],
  ];
  want.forEach(([id, d, l], i) => {
    assert.equal(OP2_PALETTES[i].id, id, `#${i + 1} is ${id}`);
    assert.deepEqual([OP2_PALETTES[i].bgDark, OP2_PALETTES[i].bgLight], [d, l], id);
  });
  // Ink Navy + Burgundy Leather is 1.2:1 - unreadable, left out
  assert.ok(op2Contrast('#1B2A3D', '#5C1F2E') < 4.5);
  assert.ok(!OP2_PALETTES.some((p) => p.bgDark === '#1B2A3D' && p.bgLight === '#5C1F2E'));
  assert.equal(OP2_DEFAULTS.palette, 'ink-parchment');
  assert.deepEqual(op2Colors(ourplaylist2Settings(null)), { bgDark: '#1B2A3D', bgLight: '#EDE3C8' });
  // the sheet's dark + light pairs, hex values unchanged
  for (const [d, l] of [['#1F2E25', '#E8E4D3'], ['#2B1D16', '#E9D8C2'], ['#232B35', '#EFEBE0'], ['#13282B', '#DCE5DA'], ['#151C28', '#D9E0E6'], ['#4A1A24', '#D9DFCC'], ['#2E1E19', '#D8DEE3']]) {
    assert.ok(OP2_PALETTES.some((p) => p.bgDark === d && p.bgLight === l), `${d} + ${l}`);
  }
});

test('v10 settings: no mid tone, no separate text colours, no mid-tone cycle, flicker off, strobe swaps the two colours', () => {
  const s = ourplaylist2Settings(null) as unknown as Record<string, unknown>;
  for (const k of ['bgMid', 'textOnDark', 'textOnLight', 'textOnMid', 'toneCycle']) assert.equal(k in s, false, `${k} is gone`);
  assert.equal(s.flicker, 0);
  assert.equal(s.blackMode, 'swap');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { blackMode: 'dim' } } as never).blackMode, 'dim');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { blackMode: 'mid' } } as never).blackMode, 'swap');
});

// ---- migrations ---------------------------------------------------------------------------------

test('migration: every old palette id moves to a pair in one hop; a save on a new pair keeps it', () => {
  for (const [old, to] of Object.entries(OP2_PALETTE_ALIASES)) {
    assert.ok(byId(to), `${old} -> ${to} exists`);
    assert.equal(byId(old), undefined, `${old} is not a live pair (it would be shadowed)`);
    for (const v of [6, 8, 9]) assert.equal(ourplaylist2Settings({ ourplaylist2: { v, palette: old } } as never).palette, to, `v${v} ${old}`);
  }
  // the v9 trios that went: the nearest pair
  assert.equal(OP2_PALETTE_ALIASES['wine-dusty-rose'], 'wine-blush');
  assert.equal(OP2_PALETTE_ALIASES['plum-mauve'], 'plum-blush');
  assert.equal(OP2_PALETTE_ALIASES['pine-parchment'], 'forest-bone');
  assert.equal(OP2_PALETTE_ALIASES['carbon-bone-oxblood'], 'carbon-bone');
  assert.equal(OP2_PALETTE_ALIASES['navy-gold'], 'midnight-champagne');
  assert.equal(OP2_PALETTE_ALIASES['purple'], 'smoke-lavender');
  for (const p of OP2_PALETTES) {
    assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 10, palette: p.id } } as never).palette, p.id);
    assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9, palette: p.id } } as never).palette, p.id, 'a v9 id that is still a pair keeps it');
  }
  // untouched old projects: their old default's pair
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9 } } as never).palette, 'ink-parchment');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8 } } as never).palette, OP2_PALETTE_ALIASES['navy-gold']);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 6 } } as never).palette, OP2_PALETTE_ALIASES.purple);
});

test('migration: a "custom" save that is an old combo (any version) moves to that combo\'s pair', () => {
  assert.ok(Object.keys(OP2_LEGACY_PAIRS).length >= 150, 'every old combo is listed');
  for (const [pair, to] of Object.entries(OP2_LEGACY_PAIRS)) {
    assert.ok(byId(to), `${pair} -> ${to}`);
    const [bgDark, bgLight] = pair.split('/');
    // the way the panel saved it: the combo's colours copied, one colour (often a text one) edited
    const s = ourplaylist2Settings({ ourplaylist2: { v: 9, palette: 'custom', bgDark, bgLight, bgMid: '#123456', textOnDark: '#FF0000', textOnLight: '#00FF00', textOnMid: '#0000FF' } } as never);
    assert.equal(s.palette, to, pair);
    assert.deepEqual(Object.values(op2Colors(s)).sort(), [byId(to)!.bgDark, byId(to)!.bgLight].sort());
  }
  // the v9 default combo edited (e.g. its "text on mid") -> Ink Navy / Parchment Cream
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9, palette: 'custom', bgDark: '#1B2A3D', bgLight: '#EDE3C8', textOnMid: '#FFFFFF' } } as never).palette, 'ink-parchment');
  // nothing saved but 'custom': the v9 defaults were on screen -> their pair
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9, palette: 'custom' } } as never).palette, 'ink-parchment');
  // lower-case hex is still the old combo
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, palette: 'custom', bgDark: '#0a1223', bgLight: '#f3c87a' } } as never).palette, OP2_LEGACY_PAIRS['#0A1223/#F3C87A']);
  // the v1 purple / navy look
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 2, palette: 'custom', bgDark: '#00001E', bgLight: '#74429C' } } as never).palette, OP2_PALETTE_ALIASES.purple);
});

test('migration: own colours keep their dark + light as the two colours (text = the other one); unreadable ones go to the nearest pair', () => {
  const own = ourplaylist2Settings({ ourplaylist2: { v: 9, palette: 'custom', bgDark: '#102030', bgLight: '#F0E0C0', textOnDark: '#FF00FF', textOnLight: '#00FFFF', bgMid: '#777777' } } as never);
  assert.equal(own.palette, 'custom');
  assert.deepEqual(op2Colors(own), { bgDark: '#102030', bgLight: '#F0E0C0' });
  assert.deepEqual(op2ToneColors(op2Colors(own), 'light'), { bg: '#F0E0C0', ink: '#102030' });
  // two near-identical own colours could not carry text on each other
  const muddy = ourplaylist2Settings({ ourplaylist2: { v: 9, palette: 'custom', bgDark: '#202020', bgLight: '#303030' } } as never);
  assert.notEqual(muddy.palette, 'custom');
  assert.ok(byId(muddy.palette));
  // a v10 custom (made after this change) is the user's own pick and is kept as is
  const now = ourplaylist2Settings({ ourplaylist2: { v: 10, palette: 'custom', bgDark: '#1B2A3D', bgLight: '#EDE3C9' } } as never);
  assert.equal(now.palette, 'custom');
  assert.equal(now.bgLight, '#EDE3C9');
});

test('migration: the old reference flicker goes off, own symbol / fill / burst colours go back to the text colour; changed values kept', () => {
  const old = ourplaylist2Settings({ ourplaylist2: { v: 9, flicker: 100, symbolColorMode: 'custom', symbolColor: '#FF0000', fillColorMode: 'custom', decoColorMode: 'custom', toneCycle: true } } as never);
  assert.equal(old.flicker, 0);
  assert.equal(old.symbolColorMode, 'ink');
  assert.equal(old.fillColorMode, 'ink');
  assert.equal(old.decoColorMode, 'ink');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 9, flicker: 40 } } as never).flicker, 40, 'a flicker the user set is kept (it only dims)');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 10, symbolColorMode: 'custom' } } as never).symbolColorMode, 'custom', 'a v10 pick is kept');
});

test('migration: saved projects (local / cloud shape, per-style settings) open on the new pairs', () => {
  // ourplaylist v2 open: a v9 'custom' that is the old Wine / Blush / Dusty Rose combo with its mid text edited
  const open = normalizeProjectStyles({
    style: { animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 9, palette: 'custom', bgDark: '#7A1F3D', bgLight: '#F2D9DE', bgMid: '#C97B8B', textOnMid: '#FFFAF8' } },
    styleSettings: {},
  } as Parameters<typeof normalizeProjectStyles>[0]);
  assert.equal(ourplaylist2Settings(open.style).palette, 'wine-blush');
  // another style open, ourplaylist v2's settings kept aside per style (switching back restores them)
  const aside = normalizeProjectStyles({
    style: { animationStyle: 'kenn-v1' },
    styleSettings: { 'ourplaylist-v2': { animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 8, palette: 'navy-gold' } } },
  } as Parameters<typeof normalizeProjectStyles>[0]);
  const saved = (aside.styleSettings as Record<string, LyricStyleConfig>)['ourplaylist-v2'];
  assert.equal(ourplaylist2Settings(saved).palette, OP2_PALETTE_ALIASES['navy-gold']);
  // the preset (style library / new project) carries no colours of its own: it takes the default pair
  const pre = presetDefaults('ourplaylist-v2');
  assert.deepEqual(Object.keys(pre.ourplaylist2 ?? {}), ['v']);
  assert.deepEqual(op2Colors(ourplaylist2Settings(pre)), { bgDark: '#1B2A3D', bgLight: '#EDE3C8' });
});

// ---- renders ------------------------------------------------------------------------------------

const mk = (id: string, text: string, t0: number, step = 0.32): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
const SONG: LyricLine[] = [
  mk('a', 'i feel you creeping i can', 0.6),
  mk('b', 'feel', 2.8),
  mk('c', 'you are my favourite kind of dream', 3.6),
  mk('d', 'stay', 6.2),
  mk('e', 'under neon skies we fall again', 7.0),
  mk('f', 'tonight', 9.6),
];
const DUR = 12;

/** A canvas 2D context that records the colour of every paint call (fills, strokes, text, images). */
function recordingCtx(used: Set<string>, scratch = false) {
  const props: Record<string | symbol, unknown> = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, font: '10px sans-serif', globalCompositeOperation: 'source-over' };
  const colour = (v: unknown) => (typeof v === 'string' ? v.toUpperCase() : `<${Object.prototype.toString.call(v)}>`);
  const paint = (kind: 'fill' | 'stroke') => () => {
    if (Number(props.globalAlpha) <= 0) return;
    // the grunge texture eats letters away (destination-out): it removes paint, it adds no colour
    if (props.globalCompositeOperation === 'destination-out') return;
    used.add(colour(kind === 'fill' ? props.fillStyle : props.strokeStyle) + (scratch ? ' (scratch)' : ''));
  };
  const noop = () => undefined;
  const api: Record<string, unknown> = {
    fill: paint('fill'),
    fillRect: paint('fill'),
    fillText: paint('fill'),
    stroke: paint('stroke'),
    strokeRect: paint('stroke'),
    strokeText: paint('stroke'),
    measureText: (t: string) => {
      const px = parseFloat(String(props.font).match(/([\d.]+)px/)?.[1] ?? '10');
      return { width: String(t).length * px * 0.5, actualBoundingBoxAscent: px * 0.7, actualBoundingBoxDescent: px * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(t).length * px * 0.5 };
    },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    createPattern: () => ({ setTransform: noop }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    isPointInPath: () => false,
  };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : noop),
    set: (_t, k, v) => {
      props[k] = v;
      return true;
    },
    has: () => true,
  });
}

function coloursUsed(palette: string, extra: Record<string, unknown> = {}, times: number[] = []): Set<string> {
  const used = new Set<string>();
  setScratchCanvasFactory((w, h) => ({ width: w, height: h, getContext: () => recordingCtx(used, true) }) as never);
  try {
    const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, palette, wmText: '@ourwaterfall', wmEvery: 1, ...extra } } as LyricStyleConfig;
    const ts = times.length ? times : Array.from({ length: Math.round((DUR - 0.6) * 30) }, (_, i) => i / 30);
    for (const t of ts) renderOurplaylist2Frame({ ctx: recordingCtx(used) as never, width: 640, height: 360, timeSec: t, lyrics: SONG, style, durationSec: DUR } as never);
  } finally {
    setScratchCanvasFactory(null);
  }
  return used;
}

function assertTwoColours(used: Set<string>, p: Pick<Op2Palette, 'bgDark' | 'bgLight'>, what: string) {
  const ok = new Set([p.bgDark, p.bgLight].map((c) => c.toUpperCase()));
  const bad = [...used].map((c) => c.replace(' (scratch)', '')).filter((c) => !ok.has(c));
  assert.deepEqual(bad, [], `${what}: only ${p.bgDark} and ${p.bgLight} are painted (got ${[...used].join(', ')})`);
}

test('render: every frame of a whole song paints only the pair\'s two colours, for every pair (defaults: strobe on, swap)', () => {
  for (const p of OP2_PALETTES) assertTwoColours(coloursUsed(p.id), p, p.id);
});

test('render: strobe (every trigger, continuous), fill options, symbols and own colours stay two-colour', () => {
  const p = byId('wine-blush')!;
  for (const blackWhere of ['lines', 'big', 'both', 'continuous']) assertTwoColours(coloursUsed(p.id, { blackWhere, blackRate: 30, blackMs: 3000 }), p, `strobe ${blackWhere}`);
  assertTwoColours(coloursUsed(p.id, { fillUnfilled: 'dim', fillStyle: 'v2' }), p, 'dim fill (a blend of the two)');
  assertTwoColours(coloursUsed(p.id, { symbolShape: 'heart', symbolFill: 'both', decoOn: true, decoShape: 'sparkle', decoPlacement: 'bleed' }), p, 'other symbols');
  assertTwoColours(coloursUsed(p.id, { endFade: true }, [DUR - 0.3, DUR - 0.1, DUR]), p, 'the end fades into the dark colour');
  const own = { bgDark: '#102030', bgLight: '#F0E0C0' };
  assertTwoColours(coloursUsed('custom', { ...own }), own, 'own colours');
  // the strobe really fires and really swaps: some frames are inverted against their screen
  const s = ourplaylist2Settings({ ourplaylist2: { blackWhere: 'lines' } } as never);
  const plan = buildOp2Plan(SONG, s, DUR);
  const flips = Array.from({ length: 300 }, (_, i) => i / 25).filter((t) => op2StrobeSwapped(plan, t, s));
  assert.ok(flips.length > 0, 'the strobe swaps on new lines');
  assert.ok(flips.every((t) => op2ToneAt(plan, t, false, true) !== op2ToneAt(plan, t, false)));
  // dim mode is the one opt-in that darkens (it is a dim, never a new hue)
  assert.ok(coloursUsed(p.id, { blackMode: 'dim', blackWhere: 'continuous' }).has('#000'), 'dim mode overlays black');
});

test('render pixels: no pixel is a third colour, only the two and their anti-aliasing (needs @napi-rs/canvas)', (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  // the checker itself: a blend counts, a third colour does not
  assert.ok(op2DistanceFromPair([132, 134, 131], '#1B2A3D', '#EDE3C8') < 6, 'the midpoint blend');
  assert.ok(op2DistanceFromPair([0x5c, 0x1f, 0x2e], '#1B2A3D', '#EDE3C8') > 6, 'burgundy (the old third colour) is off the pair');
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  try {
    for (const p of OP2_PALETTES) {
      const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, palette: p.id, wmText: '@ourwaterfall', wmEvery: 1 } } as LyricStyleConfig;
      for (let i = 0; i < 24; i++) {
        const time = 0.3 + i * 0.47;
        const cv = napi.createCanvas(320, 180);
        const ctx = cv.getContext('2d');
        renderOurplaylist2Frame({ ctx, width: 320, height: 180, timeSec: time, lyrics: SONG, style, durationSec: DUR } as never);
        const share = op2OffPairShare(ctx.getImageData(0, 0, 320, 180).data, p.bgDark, p.bgLight);
        assert.equal(share, 0, `${p.id} at ${time.toFixed(2)} s: ${(share * 100).toFixed(3)} % third-colour pixels`);
      }
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});
