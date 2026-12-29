import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { cloneStyle, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { styleUsesVideoBackdrop } from './ilhamStyle';
import { sanitizeProjectForCloud } from './lyrics';
import {
  RIRI3_DEFAULTS,
  RIRI3_ENTRY,
  RIRI3_EXIT,
  RIRI3_PALETTES,
  buildRiri3Plan,
  riri3BgLight,
  riri3Colors,
  riri3FlickerShade,
  riri3FontPx,
  riri3GlitchAt,
  riri3ItalicPick,
  riri3PhraseAt,
  riri3PhraseOnVideo,
  riri3Place,
  riri3Rows,
  riri3Settings,
  riri3SymbolAngle,
  riri3SymbolRise,
  riri3VideoAt,
  riri3VisibleCount,
  riri3WatermarkOn,
} from './riri3Style';
import { REF51_FRAMES, frameTime, ref51Lyrics } from '../../scripts/style-frames/riri3RefLyrics';

const ref = () => riri3Settings({ riri3: { colourLines: 2 } } as Pick<LyricStyleConfig, 'riri3'>);

test('riri v3 preset: own id, nested settings, in the riri family, 16:9, blank watermark', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'riri-v3');
  assert.ok(p);
  assert.equal(p!.patch.aspectRatio, '16:9');
  assert.deepEqual(p!.patch.riri3, { v: 1 });
  assert.equal(p!.patch.watermarkText, '');
  const fam = STYLE_FAMILIES.find((f) => f.id === 'riri')!;
  assert.deepEqual(
    fam.styles.map((s) => s.id),
    ['riri-v1', 'riri-v2', 'riri-v3', 'riri-v4']
  );
  const d = presetDefaults('riri-v3');
  assert.equal(d.animationStyle, 'riri-v3');
  assert.equal(riri3Settings(d).wmText, '');
});

test('riri v3 settings: defaults are the reference, broken values are clamped / replaced', () => {
  const s = riri3Settings(null);
  assert.deepEqual(s, RIRI3_DEFAULTS);
  assert.equal(s.symbolSpeed, 86);
  assert.equal(s.glitchFrames, 4);
  const bad = riri3Settings({ riri3: { textSize: 9999, palette: 'nope', font: 'x', dark: 'red', glitch: 'boom', videoMode: 'x', symbolSpeed: -5, wmText: 'a'.repeat(200) } } as never);
  assert.equal(bad.textSize, 200);
  assert.equal(bad.palette, RIRI3_DEFAULTS.palette);
  assert.equal(bad.font, 'narrow');
  assert.equal(bad.dark, RIRI3_DEFAULTS.dark);
  assert.equal(bad.glitch, 'sections');
  assert.equal(bad.videoMode, 'after');
  assert.equal(bad.symbolSpeed, 0);
  assert.equal(bad.wmText.length, 64);
  assert.equal(riri3Settings({ riri3: { font: 'custom:My Font' } } as never).font, 'custom:My Font');
});

test('riri v3 colours: the reference palette is navy / mint with its flicker shade', () => {
  const c = riri3Colors(riri3Settings(null));
  assert.equal(c.dark, '#00032A');
  assert.equal(c.light, '#C9E3DF');
  assert.equal(c.light2, '#D6EFEC');
  assert.ok(RIRI3_PALETTES.length >= 6);
  const custom = riri3Colors(riri3Settings({ riri3: { palette: 'custom', dark: '#112233' } } as never));
  assert.equal(custom.dark, '#112233');
  // 15 Hz flicker: 2 frames each shade at 30 fps
  const shades = Array.from({ length: 8 }, (_, f) => riri3FlickerShade(f / 30));
  assert.deepEqual(shades, [false, false, true, true, false, false, true, true]);
});

test('riri v3 plan on the reference timings: sections, glitches and video switch', () => {
  const plan = buildRiri3Plan(ref51Lyrics(), ref(), 21.9);
  assert.equal(plan.phrases.length, 5);
  assert.deepEqual(
    plan.phrases.map((p) => [p.video, p.glitchIn, p.glitchOut]),
    [
      [false, true, false], // first lyric lands with the glitch
      [false, false, true], // blows up before the video section
      [true, true, false], // first line on the video lands with the glitch
      [true, false, false],
      [true, false, false],
    ]
  );
  // the video shows from one frame after the section's first word lands
  const c = frameTime(REF51_FRAMES[2][1][0]);
  assert.equal(riri3VideoAt(plan, ref(), c), false);
  assert.equal(riri3VideoAt(plan, ref(), c + 1 / 30), true);
  assert.equal(riri3VideoAt(plan, ref(), 2), false);
});

test('riri v3 colours swap on every word and the first word lands on mint', () => {
  const s = ref();
  const plan = buildRiri3Plan(ref51Lyrics(), s, 21.9);
  // measured backgrounds right after each word of the first two lines (ref 1000032851)
  const want = [
    [178, false],
    [187, true],
    [196, false],
    [208, true],
    [214, false],
    [224, true],
    [240, false],
    [258, true],
    [265, false],
    [276, true],
    [286, false],
    [294, true],
    [305, false],
  ] as const;
  for (const [f, light] of want) assert.equal(riri3BgLight(plan, s, frameTime(f) + 0.001), light, `frame ${f}`);
  // the first word's own swap lands a frame late (after the stretched entry frame)
  assert.equal(riri3BgLight(plan, s, frameTime(161) + 0.001), false);
  assert.equal(riri3BgLight(plan, s, frameTime(162) + 0.001), true);
  // idle swaps before the first lyric, every 0.65 s
  const intro = plan.flips.filter((t) => t < 5);
  assert.ok(intro.length >= 6);
  for (let i = 1; i < intro.length; i++) assert.ok(Math.abs(intro[i] - intro[i - 1] - 0.65) < 1e-6);
  // with word swaps off, a line keeps its colour
  const still = riri3Settings({ riri3: { colourLines: 2, flipOnWords: false, idleFlipSec: 0 } } as never);
  const p2 = buildRiri3Plan(ref51Lyrics(), still, 21.9);
  assert.equal(p2.flips.length, 0);
  assert.equal(riri3BgLight(p2, still, 6), true);
});

test('riri v3 glitch: measured entry and exit frames', () => {
  const s = ref();
  const plan = buildRiri3Plan(ref51Lyrics(), s, 21.9);
  const start = plan.phrases[0].start;
  for (let k = 0; k < 4; k++) {
    const g = riri3GlitchAt(plan, s, 0, start + k / 30 + 0.001);
    assert.equal(g.sx, RIRI3_ENTRY.sx[k]);
    assert.equal(g.sy, RIRI3_ENTRY.sy[k]);
  }
  assert.equal(riri3GlitchAt(plan, s, 0, start + 4 / 30 + 0.001).active, false);
  const next = plan.phrases[2].start;
  for (let k = 0; k < 4; k++) {
    const g = riri3GlitchAt(plan, s, 1, next - (4 - k) / 30 + 0.001);
    assert.equal(g.sx, RIRI3_EXIT.sx[k]);
    assert.equal(g.sy, RIRI3_EXIT.sy[k]);
    assert.equal(g.ghost, k === 0);
  }
  assert.equal(riri3GlitchAt(plan, s, 1, next - 5 / 30 + 0.001).active, false);
  // strength 0 = no glitch, strength 50 = half way
  assert.equal(riri3GlitchAt(plan, riri3Settings({ riri3: { glitchAmount: 0 } } as never), 0, start).active, false);
  const half = riri3GlitchAt(plan, riri3Settings({ riri3: { glitchAmount: 50 } } as never), 0, start + 0.001);
  assert.ok(Math.abs(half.sy - (1 + (RIRI3_ENTRY.sy[0] - 1) / 2)) < 1e-9);
  // off / every line
  assert.ok(buildRiri3Plan(ref51Lyrics(), riri3Settings({ riri3: { glitch: 'off' } } as never)).phrases.every((p) => !p.glitchIn));
  assert.ok(buildRiri3Plan(ref51Lyrics(), riri3Settings({ riri3: { glitch: 'lines' } } as never)).phrases.every((p) => p.glitchIn));
});

test('riri v3 words: pop in one by one, phrase lookup, long lines split', () => {
  const plan = buildRiri3Plan(ref51Lyrics(), ref(), 21.9);
  const p = plan.phrases[0];
  assert.equal(riri3VisibleCount(p, frameTime(161)), 1);
  assert.equal(riri3VisibleCount(p, frameTime(196) + 0.001), 4);
  assert.equal(riri3PhraseAt(plan, 1), -1);
  assert.equal(riri3PhraseAt(plan, 6), 0);
  assert.equal(riri3PhraseAt(plan, 9), 1);
  const long: LyricLine[] = [{ id: 'a', text: '', start: 0, end: 6, words: Array.from({ length: 12 }, (_, i) => ({ text: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4 })) }];
  const lp = buildRiri3Plan(long, riri3Settings(null));
  assert.deepEqual(lp.phrases.map((x) => x.words.length), [6, 6]);
  // lines without word timings still show
  const plain = buildRiri3Plan([{ id: 'b', text: 'hello there you', start: 1, end: 4, words: [] }], riri3Settings(null));
  assert.equal(plain.phrases[0].words.length, 3);
});

test('riri v3 italics: about one word in a 7-word line, never the first, stable per seed', () => {
  assert.deepEqual(riri3ItalicPick(7, 15, 7, 0).length, 1);
  assert.ok(!riri3ItalicPick(7, 100, 7, 0).includes(0));
  assert.equal(riri3ItalicPick(3, 15, 7, 0).length, 0);
  assert.deepEqual(riri3ItalicPick(7, 15, 7, 3), riri3ItalicPick(7, 15, 7, 3));
  assert.equal(riri3ItalicPick(7, 0, 7, 0).length, 0);
});

test('riri v3 layout: rows wrap on the whole line, each row centred on the words shown', () => {
  // "Levanta las manos / para que te vean" at the reference size (83.6 px, row 7.2 em)
  const px = 83.6;
  const widths = [232, 83, 178, 120, 104, 56, 146];
  const rows = riri3Rows(widths, 18, 7.2 * px);
  assert.deepEqual(rows, [0, 0, 0, 1, 1, 1, 1]);
  const capH = px * 0.688;
  const one = riri3Place(widths, rows, 1, 18, px * 1.065, capH, 640, 360);
  assert.ok(Math.abs(one[0].x + widths[0] / 2 - 640) < 1e-9);
  assert.ok(Math.abs(one[0].y - capH / 2 - 360) < 1e-9); // cap middle on the centre
  const four = riri3Place(widths, rows, 4, 18, px * 1.065, capH, 640, 360);
  assert.ok(four[3].y > four[0].y);
  assert.ok(Math.abs(four[3].x + widths[3] / 2 - 640) < 1e-9); // the new row re-centres on its one word
  // block of 2 rows still centred: first cap top and last baseline symmetric around 360
  const top = four[0].y - capH;
  assert.ok(Math.abs((top + four[3].y) / 2 - 360) < 1e-9);
  assert.ok(Math.abs(riri3FontPx(riri3Settings(null), 1280, 720) - 83.6) < 0.1);
});

test('riri v3 symbol: 86 deg/s counter-clockwise, rises in at the start', () => {
  const s = riri3Settings(null);
  const a0 = riri3SymbolAngle(s, 1);
  const a1 = riri3SymbolAngle(s, 2);
  assert.ok(Math.abs(((a0 - a1) * 180) / Math.PI - 86) < 1e-9); // canvas angle decreases = CCW
  const cw = riri3Settings({ riri3: { symbolClockwise: true } } as never);
  assert.ok(riri3SymbolAngle(cw, 2) > riri3SymbolAngle(cw, 1));
  assert.ok(riri3SymbolRise(s, 0) > 0.1);
  assert.equal(riri3SymbolRise(s, 0.6), 0);
  assert.equal(riri3SymbolRise(riri3Settings({ riri3: { symbolRise: false } } as never), 0), 0);
});

test('riri v3 watermark: blank by default; shows ~0.5 s into every Nth line', () => {
  const plan = buildRiri3Plan(ref51Lyrics(), ref(), 21.9);
  const p = plan.phrases[2];
  assert.equal(p.watermark, true); // every 3rd line
  assert.equal(riri3WatermarkOn(p, ref(), p.start + 0.6), false); // no handle typed
  const s = riri3Settings({ riri3: { wmText: '@me' } } as never);
  assert.equal(riri3WatermarkOn(p, s, p.start + 0.6), true);
  assert.equal(riri3WatermarkOn(p, s, p.start + 0.2), false);
  assert.equal(riri3WatermarkOn(p, s, p.start + 1.3), false);
});

test('riri v3 video sections', () => {
  const s = (videoMode: string, colourLines = 4, videoLines = 8) => riri3Settings({ riri3: { videoMode, colourLines, videoLines } } as never);
  assert.deepEqual([0, 3, 4, 9].map((n) => riri3PhraseOnVideo(n, s('after'))), [false, false, true, true]);
  assert.deepEqual([0, 4, 11, 12, 16].map((n) => riri3PhraseOnVideo(n, s('alternate', 4, 8))), [false, true, true, false, true]);
  assert.equal(riri3PhraseOnVideo(0, s('always')), true);
  assert.equal(riri3PhraseOnVideo(50, s('never')), false);
});

test('riri v3 keeps its own settings: cloned, reset, switched, saved to the cloud', () => {
  const st = { ...presetDefaults('riri-v3'), riri3: { v: 1, textSize: 140 } } as LyricStyleConfig;
  const c = cloneStyle(st);
  assert.notEqual(c.riri3, st.riri3);
  assert.deepEqual(c.riri3, st.riri3);
  const project = { style: st, styleSettings: {}, aspectRatio: '16:9' as const };
  const reset = resetActiveStyle(project as never) as { style: LyricStyleConfig };
  assert.deepEqual(reset.style.riri3, { v: 1 });
  const away = switchProjectStyle(project as never, 'riri-v2') as { style: LyricStyleConfig; styleSettings: Record<string, LyricStyleConfig> };
  const back = switchProjectStyle(away as never, 'riri-v3') as { style: LyricStyleConfig };
  assert.equal(back.style.riri3?.textSize, 140);
  assert.equal(styleUsesVideoBackdrop(st), true);
  const saved = sanitizeProjectForCloud(
    { id: 'p1', title: 't', artist: 'a', lyrics: [], style: st, aspectRatio: '16:9', durationSec: 10, timingOffsetMs: 0, createdAt: 1, updatedAt: 1 } as never,
    'u1'
  ) as unknown as { style: Record<string, unknown> };
  assert.deepEqual((saved.style.riri3 as { textSize: number }).textSize, 140);
});
