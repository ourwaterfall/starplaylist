import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { familyOf, libraryItem } from '../data/styleLibrary';
import { cloneStyle, presetDefaults } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { styleUsesVideoBackdrop } from './ilhamStyle';
import {
  THUNDER1_DEFAULTS,
  THUNDER1_INTRO_END,
  THUNDER1_INTRO_LEAD,
  THUNDER1_LOOKS,
  THUNDER1_LOOK_IDS,
  THUNDER1_OUTRO_SEC,
  applyThunder1Look,
  findThunder1Phrase,
  normalizeThunder1,
  thunder1CycleLen,
  thunder1DiscAngle,
  thunder1Intro,
  thunder1Layout,
  thunder1RowBaseline,
  thunder1Rows,
  thunder1Settings,
  thunder1Shake,
  thunder1Triangle,
  thunder1WordAlpha,
  thunder1Words,
  thunder1Zoom,
  thunder1ZoomPhase,
} from './thunder1Style';
import { THUNDER1_SHAKE_X, THUNDER1_SHAKE_Y } from '../data/thunder1Camera';

const line = (text: string, start: number, per = 0.3): LyricLine =>
  ({
    id: `l${start}`,
    text,
    start,
    end: start + text.split(' ').length * per,
    words: text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per })),
  }) as unknown as LyricLine;

test('thunderclouds v1 is a registered style in the thunderclouds family', () => {
  const p = ANIMATION_STYLES.find((s) => s.id === 'thunderclouds-v1');
  assert.ok(p, 'preset exists');
  assert.equal(p!.patch.animationStyle, 'thunderclouds-v1');
  assert.equal(p!.patch.watermarkText, '', 'never prefills a handle');
  assert.equal(familyOf('thunderclouds-v1')?.id, 'thunderclouds');
  assert.ok(libraryItem('thunderclouds-v1'));
  assert.ok(styleUsesVideoBackdrop({ animationStyle: 'thunderclouds-v1', backdropMode: 'solid' }), 'imported video is its background');
});

test('settings normalise: defaults, clamping, bad values, blank case colour', () => {
  const d = normalizeThunder1(undefined);
  assert.deepEqual(d, THUNDER1_DEFAULTS);
  assert.equal(THUNDER1_DEFAULTS.wmText, '', 'watermark blank by default');
  const n = normalizeThunder1({ textSize: 9999, caseLook: 'nope', caseColor: 'red', glow: -5, zoomMin: 110, zoomMax: 90, font: 'brush', wmText: 'x'.repeat(80) });
  assert.equal(n.textSize, 260);
  assert.equal(n.caseLook, 'smoke');
  assert.equal(n.caseColor, THUNDER1_DEFAULTS.caseColor);
  assert.equal(n.glow, 0);
  assert.ok(n.zoomMax >= n.zoomMin, 'zoom range stays ordered');
  assert.equal(n.font, 'brush');
  assert.equal(n.wmText.length, 40);
  assert.equal(normalizeThunder1({ caseColor: '' }).caseColor, '');
  assert.equal(normalizeThunder1({ caseColor: '#abcdef' }).caseColor, '#ABCDEF');
  assert.equal(thunder1Settings({ thunder1: { spinRpm: 3 } }).spinRpm, 3);
});

test('every look preset applies cleanly and keeps the user handle', () => {
  const base = normalizeThunder1({ wmText: '@me', stickerText: 'mine' });
  for (const id of THUNDER1_LOOK_IDS) {
    const s = applyThunder1Look(base, id);
    assert.equal(s.look, id);
    assert.equal(s.wmText, '@me');
    assert.equal(s.stickerText, 'mine');
    assert.equal(s.caseLook, THUNDER1_LOOKS[id].patch.caseLook);
  }
  const cases = new Set(THUNDER1_LOOK_IDS.map((id) => THUNDER1_LOOKS[id].patch.caseLook));
  assert.equal(cases.size, 6, 'six different case looks');
});

test('zoom: triangle between the measured 87.5 % and 103 %, cycles speed up to a floor', () => {
  let lo = 9;
  let hi = 0;
  for (let t = 0; t < 60; t += 1 / 30) {
    const z = thunder1Zoom(t);
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  assert.ok(Math.abs(lo - 0.875) < 0.004, `min ${lo}`);
  assert.ok(Math.abs(hi - 1.03) < 0.004, `max ${hi}`);
  const l0 = thunder1CycleLen(0, THUNDER1_DEFAULTS);
  const l1 = thunder1CycleLen(1, THUNDER1_DEFAULTS);
  const l9 = thunder1CycleLen(9, THUNDER1_DEFAULTS);
  assert.ok(l0 > l1 && l1 > l9 && l9 > 2, `${l0} ${l1} ${l9}`);
  assert.equal(thunder1CycleLen(5, { zoomPeriod: 4, zoomSpeedUp: 0 }), 4, 'no speed-up = steady');
  // measured from clip 1000032840: largest at ~1.8 s, smallest again at ~4.2 s
  assert.ok(thunder1Zoom(1.85) > 1.02);
  assert.ok(thunder1Zoom(4.25) < 0.9);
  // long songs: cheap, finite and continuous
  for (const t of [300, 300 + 1 / 30, 900]) {
    const ph = thunder1ZoomPhase(t, THUNDER1_DEFAULTS);
    assert.ok(ph.u >= 0 && ph.u < 1 && Number.isFinite(ph.k));
  }
  assert.ok(Math.abs(thunder1Zoom(300) - thunder1Zoom(300 + 1 / 30)) < 0.02);
  assert.equal(thunder1Zoom(5, { ...THUNDER1_DEFAULTS, zoom: false }), 1);
  assert.equal(thunder1Triangle(0), 0);
  assert.ok(Math.abs(thunder1Triangle(0.5) - 1) < 1e-9);
});

test('shake: measured table loops seamlessly, scales with the setting', () => {
  assert.equal(THUNDER1_SHAKE_X.length, THUNDER1_SHAKE_Y.length);
  const n = THUNDER1_SHAKE_X.length;
  assert.ok(Math.abs(THUNDER1_SHAKE_X[0] - THUNDER1_SHAKE_X[n - 1]) < 1.5 && Math.abs(THUNDER1_SHAKE_Y[0] - THUNDER1_SHAKE_Y[n - 1]) < 1.5);
  for (let t = 0; t < 20; t += 0.1) {
    const s = thunder1Shake(t);
    assert.ok(Math.abs(s.dx) < 17 && Math.abs(s.dy) < 17);
  }
  assert.deepEqual(thunder1Shake(3, { ...THUNDER1_DEFAULTS, shake: 0 }), { dx: 0, dy: 0 });
  const a = thunder1Shake(2.5);
  const b = thunder1Shake(2.5, { ...THUNDER1_DEFAULTS, shake: 200 });
  assert.ok(Math.abs(b.dx - 2 * a.dx) < 1e-9);
});

test('disc spins clockwise at the set rpm', () => {
  assert.ok(Math.abs(thunder1DiscAngle(60 / 19.4) - Math.PI * 2) < 1e-9);
  assert.ok(thunder1DiscAngle(1, { ...THUNDER1_DEFAULTS, spinDir: 'ccw' }) < 0);
});

test('rows: greedy by letters and width; rows centred on the phrase, never moving', () => {
  const words = 'Ten- ten- ten- tengo su criptonita'.split(' ');
  const rows = thunder1Rows(words, words.map((w) => w.length * 40), 15, 15, 760);
  assert.deepEqual(rows, [[0, 1, 2], [3, 4], [5]]);
  assert.deepEqual(thunder1Rows(['supercalifragilistic'], [2000], 10, 15, 760), [[0]]);
  assert.equal(thunder1RowBaseline(1, 3, 166, 600), 600);
  assert.equal(thunder1RowBaseline(0, 2, 166, 600), 517);
});

test('words fade in over the measured 0.17 s; phrases cut on the next line', () => {
  assert.equal(thunder1WordAlpha(-0.1), 0);
  assert.ok(Math.abs(thunder1WordAlpha(0.085) - 0.5) < 1e-9);
  assert.equal(thunder1WordAlpha(1), 1);
  const lines = [line('one two three', 1), line('four five', 3)];
  assert.equal(findThunder1Phrase(lines, 0.5), -1);
  assert.equal(findThunder1Phrase(lines, 1.2), 0);
  assert.equal(findThunder1Phrase(lines, 2.99), 0);
  assert.equal(findThunder1Phrase(lines, 3.01), 1);
  assert.equal(findThunder1Phrase(lines, 3.6 + 1.3), -1, 'gone after the hold');
  assert.deepEqual(thunder1Words({ id: 'x', text: 'a b', start: 0, end: 1 } as LyricLine).map((w) => w.text), ['a', 'b']);
});

test('intro: black lead, ring, flash, then the frame; fade out at the end', () => {
  const ps = THUNDER1_DEFAULTS;
  assert.equal(thunder1Intro(0.05, 30, ps, true).content, 0);
  assert.equal(thunder1Intro(0.05, 30, ps, true).ringR, 0);
  assert.ok(thunder1Intro(THUNDER1_INTRO_LEAD + 0.1, 30, ps, true).ringR > 0);
  assert.equal(thunder1Intro(THUNDER1_INTRO_END + 0.5, 30, ps, true).content, 1);
  assert.ok(thunder1Intro(30 - THUNDER1_OUTRO_SEC / 2, 30, ps, true).content < 0.6);
  assert.equal(thunder1Intro(0.05, 30, ps, false).content, 1, 'paused preview never shows the intro');
  assert.equal(thunder1Intro(0.05, 30, { intro: false, outro: true }, true).content, 1);
});

test('layout: 16:9 is the design 1:1; portrait stacks the case above the lyrics', () => {
  const wide = thunder1Layout(1920, 1080);
  assert.equal(wide.s, 1);
  assert.equal(wide.ox, 0);
  assert.ok(wide.maxRowW > 600 && wide.maxRowW <= THUNDER1_DEFAULTS.maxWidth);
  const tall = thunder1Layout(1080, 1920);
  assert.ok(tall.portrait);
  assert.ok(tall.textY > 1000);
  const sq = thunder1Layout(1080, 1080);
  assert.ok(sq.s < 1 && !sq.portrait);
});

test('settings survive cloud save and style clone', () => {
  const project = createDemoProject() as LyricProject;
  project.style = { ...presetDefaults('thunderclouds-v1'), thunder1: { ...THUNDER1_DEFAULTS, wmText: '@me', caseLook: 'gold' } };
  const clean = sanitizeProjectForCloud(project, 'user_1') as unknown as { style: { thunder1?: { wmText?: string; caseLook?: string } } };
  assert.equal(clean.style.thunder1?.wmText, '@me');
  assert.equal(clean.style.thunder1?.caseLook, 'gold');
  const c = cloneStyle(project.style);
  assert.notEqual(c.thunder1, project.style.thunder1);
  assert.deepEqual(c.thunder1, project.style.thunder1);
});

test('renderer draws every look without throwing (mock canvas)', async () => {
  const { renderThunder1Frame } = await import('./thunder1Renderer');
  const noop = () => undefined;
  const grad = { addColorStop: noop };
  const ctx = new Proxy(
    {},
    {
      get(_t, key) {
        if (key === 'measureText') return (s: string) => ({ width: String(s).length * 10, actualBoundingBoxAscent: 30, actualBoundingBoxDescent: 8 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => grad;
        if (key === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
        if (key === 'canvas') return { width: 640, height: 360 };
        return noop;
      },
      set() {
        return true;
      },
    }
  ) as unknown as CanvasRenderingContext2D;
  const lyrics = [line('Ten- ten- ten- tengo su criptonita', 1), line('les tengo una vitamina', 4)];
  for (const id of THUNDER1_LOOK_IDS) {
    const style = { ...presetDefaults('thunderclouds-v1'), thunder1: applyThunder1Look(THUNDER1_DEFAULTS, id) };
    for (const t of [0, 0.3, 1.5, 4.5]) {
      for (const [w, h] of [
        [640, 360],
        [360, 640],
      ]) {
        renderThunder1Frame({ ctx, width: w, height: h, timeSec: t, lyrics, style, durationSec: 8, introOutro: true });
      }
    }
  }
});
