import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VIBEY_NAT_SLIDE_PX,
  VIBEY_NAT_SLIDE_SEC,
  VIBEY_NAT_GLIDE_MAX,
  VIBEY_V1_DEFAULTS,
  VIBEY_V1_FONT_LOADS,
  VIBEY_SWAP_EACH_WORD,
  buildVibeyPlan,
  migrateVibeyV1,
  vibeyCameraAt,
  vibeyNatDir,
  vibeyNatGlide,
  vibeyNatSlide,
  vibeyV1Settings,
  type VibeyCamPoint,
} from './vibeyV1Style';
import { vibeyEffectInfo, vibeyFit } from './vibeyDirector';
import type { LyricLine } from '../types/studio';

const line = (text: string, starts: number[], end: number): LyricLine => {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })) } as unknown as LyricLine;
};
// reference 1000033510: "never planned that one day," (the random-words part) and "we'd keep all our promises"
const LYRICS = [line('never planned that one day,', [3.5, 4.5, 4.9, 5.1, 5.37], 5.77), line("we'd keep all our promises", [15.93, 16.53, 17.2, 18.1, 18.75], 20.27), line('be us against the world', [20.3, 20.9, 21.5, 22, 22.4], 24.1)];
const S = (o: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: o } as never);

test('the two new effects are in the director with labels, weights and the 3rd-video family', () => {
  for (const id of ['natlus', 'camera']) {
    const e = vibeyEffectInfo(id);
    assert.ok(e && e.label && e.hint && e.family === 'ref3', id);
    assert.equal(typeof (VIBEY_V1_DEFAULTS as unknown as Record<string, number>)[e!.weightKey], 'number');
  }
  assert.ok(vibeyFit('natlus', 5, 0.4, 1) > 1);
  assert.ok(vibeyFit('camera', 5, 0.5, 1) > 1);
  assert.ok(vibeyFit('camera', 5, 0.1, 1) < vibeyFit('camera', 5, 0.5, 1), 'the camera needs time per word');
  // v3: random words flip once per line like natlusmd v1 (per word only with Invert by: word)
  assert.ok(!VIBEY_SWAP_EACH_WORD.has('natlus'));
  assert.ok(!VIBEY_SWAP_EACH_WORD.has('camera'));
  assert.ok(VIBEY_V1_FONT_LOADS.some((f) => f.includes('Liberation Sans Narrow')), 'the Arial Narrow fallback is loaded before drawing');
});

test('saves from before keep their mix (new effects off); new / partial saves get them', () => {
  assert.equal(S({ v: 1, wBig: 70 }).wNatlus, 0);
  assert.equal(S({ v: 1 }).wCamera, 0);
  assert.equal(S({ v: 1, wCamera: 30 }).wCamera, 30, 'a value already there is kept');
  assert.equal(S({}).wNatlus, 50);
  assert.equal(S({ wBig: 10 }).wCamera, 50);
  assert.equal(S({ v: 2 }).wCamera, 50);
  assert.deepEqual(migrateVibeyV1({}), {});
  assert.equal(S({ v: 1 }).v, 3);
});

test('pinned lines get the effects; camera zooms in after another effect and out before one', () => {
  const s = S({ v: 2, intro: false, pins: [{ i: 0, t: '', fx: 'natlus' }, { i: 1, t: '', fx: 'camera' }, { i: 2, t: '', fx: 'natlus' }] });
  const p = buildVibeyPlan(LYRICS, s, 25);
  assert.deepEqual(p.segs.map((g) => g.effect), ['natlus', 'camera', 'natlus']);
  assert.equal(p.segs[1].camIn, true);
  assert.equal(p.segs[1].camOut, true);
  // random words flip the colours once for the line (natlusmd v1); every word with Invert by: word
  assert.ok(p.steps.includes(p.segs[0].start) && !p.steps.includes(p.segs[0].words[1].start));
  const pw = buildVibeyPlan(LYRICS, S({ v: 2, intro: false, natInvertBy: 'word', pins: [{ i: 0, t: '', fx: 'natlus' }] }), 25);
  for (const w of pw.segs[0].words) assert.ok(pw.steps.includes(w.start));
  // two camera lines in a row: no zoom out / in between them
  const c2 = buildVibeyPlan(LYRICS, S({ v: 2, intro: false, pins: [{ i: 1, t: '', fx: 'camera' }, { i: 2, t: '', fx: 'camera' }] }), 25);
  assert.equal(c2.segs[1].camOut, false);
  assert.equal(c2.segs[2].camIn, false);
  assert.deepEqual(buildVibeyPlan(LYRICS, s, 25), p, 'deterministic (preview == export)');
});

test('random words: each word slides in from a side and settles; the cluster glides as one', () => {
  const dirs = [0, 1, 2, 3, 4, 5, 6].map((w) => vibeyNatDir(11, 2, w));
  for (let i = 1; i < dirs.length; i++) assert.notEqual(dirs[i], dirs[i - 1], 'never the same side twice in a row');
  assert.ok(new Set(dirs).size >= 3, 'left / right / up / down all used');
  const d0 = vibeyNatSlide(0, 0, 100);
  assert.equal(d0.dx, -VIBEY_NAT_SLIDE_PX);
  assert.equal(vibeyNatSlide(3, 0, 100).dy, VIBEY_NAT_SLIDE_PX);
  assert.deepEqual(vibeyNatSlide(1, VIBEY_NAT_SLIDE_SEC + 0.01, 100), { dx: 0, dy: 0 }, 'settled, no bounce');
  // monotone settle (smooth, never overshoots)
  let prev = Infinity;
  for (let a = 0; a <= VIBEY_NAT_SLIDE_SEC; a += 0.02) {
    const v = Math.abs(vibeyNatSlide(1, a, 100).dx);
    assert.ok(v <= prev + 1e-9);
    prev = v;
  }
  // the glide is shared by the whole line (one direction), slow (~11 px/s at first) and bounded
  const g = vibeyNatGlide(11, 2, 0.1, 100);
  assert.ok(Math.abs(Math.hypot(g.dx, g.dy) - 1.1) < 0.01);
  const far = vibeyNatGlide(11, 2, 60, 100);
  assert.ok(Math.hypot(far.dx, far.dy) <= VIBEY_NAT_GLIDE_MAX + 1e-9);
  assert.deepEqual(vibeyNatGlide(11, 2, 1, 0), { dx: 0, dy: 0 });
});

test('camera focus: arrives on each word as it is sung, glides smoothly, zooms in and back out', () => {
  const W = 960;
  const H = 720;
  const pts: VibeyCamPoint[] = [
    { x: 300, y: 300, start: 1, maxZoom: 2.3 },
    { x: 600, y: 300, start: 2, maxZoom: 2.3 },
    { x: 400, y: 420, start: 3, maxZoom: 1.5 },
  ];
  const seg = { start: 1, until: 5, camIn: true, camOut: true };
  const o = { zoom: 2.3, panSec: 0.32, outSec: 0.45, W, H };
  // at rest before it zooms in: the plain layout
  const r0 = vibeyCameraAt(pts, 0.85, seg, o);
  assert.ok(r0.zoom < 1.01 && Math.abs(r0.x - W / 2) < 2);
  // focused on word 1 by its start + a little, word 2 when it is sung
  const a = vibeyCameraAt(pts, 1.6, seg, o);
  assert.ok(Math.abs(a.x - 300) < 1 && Math.abs(a.zoom - 2.3) < 1e-6);
  const b = vibeyCameraAt(pts, 2 + 0.6 * 0.32, seg, o);
  assert.ok(Math.abs(b.x - 600) < 1e-6, 'arrives as the word is sung (40 % of the glide before)');
  // the glide is smooth: no jump between frames at 60 fps
  let last = vibeyCameraAt(pts, 1.5, seg, o);
  for (let t = 1.5; t <= 4.9; t += 1 / 60) {
    const c = vibeyCameraAt(pts, t, seg, o);
    assert.ok(Math.abs(c.x - last.x) < 40 && Math.abs(c.zoom - last.zoom) < 0.15, `t=${t}`);
    last = c;
  }
  // a word that can't take the full zoom gets less
  assert.ok(Math.abs(vibeyCameraAt(pts, 3.6, seg, o).zoom - 1.5) < 1e-6);
  // unfocus before the next line (another effect): back to the plain layout at the end
  const end = vibeyCameraAt(pts, 4.999, seg, o);
  assert.ok(end.zoom < 1.01 && Math.abs(end.x - W / 2) < 3 && end.focus < 0.01);
  // the next line is also a camera line: it stays focused to the end
  assert.ok(vibeyCameraAt(pts, 4.999, { ...seg, camOut: false }, o).zoom > 1.4);
  // pure in time
  assert.deepEqual(vibeyCameraAt(pts, 2.1, seg, o), vibeyCameraAt(pts, 2.1, seg, o));
});
