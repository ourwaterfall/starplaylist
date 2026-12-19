import test from 'node:test';
import assert from 'node:assert/strict';
import { constrainCover, frameToSource, minCoverScale } from './coverFit';
import { computeZoomCam, computeZoomTimeline, findZoomSegment } from './zoomCuts';
import type { LyricLine } from '../types/studio';

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FRAMES: Array<[number, number]> = [
  [960, 720], // 4:3
  [1920, 1080], // 16:9
  [1080, 1920], // 9:16
  [1080, 1080], // 1:1
  [720, 960], // 3:4
];
const PHOTOS: Array<[number, number]> = [
  [3000, 4000], // tall portrait
  [6000, 1500], // panorama
  [2000, 2000], // square
  [1500, 6000], // tall strip
  [1920, 1080], // video 16:9
  [1080, 1920], // phone video
  [37, 4000], // absurd sliver
];

const corners = (w: number, h: number) => [
  [0, 0],
  [w, 0],
  [0, h],
  [w, h],
];

function assertCovered(fw: number, fh: number, sw: number, sh: number, r: { scale: number; offsetX: number; offsetY: number }, rot: number, msg: string) {
  for (const [x, y] of corners(fw, fh)) {
    const p = frameToSource(x, y, fw, fh, sw, sh, r, rot);
    const eps = 1e-6 * Math.max(sw, sh);
    assert.ok(p.x >= -eps && p.x <= sw + eps && p.y >= -eps && p.y <= sh + eps, `${msg}: corner (${x},${y}) -> (${p.x.toFixed(2)},${p.y.toFixed(2)}) outside ${sw}x${sh}`);
  }
}

test('cover: no roll, no offset → classic cover scale', () => {
  assert.ok(Math.abs(minCoverScale(960, 720, 3000, 4000) - 0.32) < 1e-9);
  assert.ok(Math.abs(minCoverScale(960, 720, 6000, 1500) - 0.48) < 1e-9);
});

test('cover: min scale is exact (corners touch the picture edge, never cross it)', () => {
  for (const [fw, fh] of FRAMES)
    for (const [sw, sh] of PHOTOS)
      for (const deg of [-3, -1.3, 0, 0.7, 3]) {
        const rot = (deg * Math.PI) / 180;
        const r = constrainCover({ frameW: fw, frameH: fh, srcW: sw, srcH: sh, scale: 0, rot, offsetX: 0, offsetY: 0, bleedPx: 0 });
        assertCovered(fw, fh, sw, sh, r, rot, `min ${fw}x${fh} on ${sw}x${sh} @${deg}°`);
        // 0.5 % smaller would leave a corner outside: the bound is tight.
        const smaller = { ...r, scale: r.scale * 0.995 };
        const outside = corners(fw, fh).some(([x, y]) => {
          const p = frameToSource(x, y, fw, fh, sw, sh, smaller, rot);
          return p.x < 0 || p.x > sw || p.y < 0 || p.y > sh;
        });
        assert.ok(outside, 'bound is tight');
      }
});

test('cover: random rolls / scales / offsets / aspects → all four corners inside the picture', () => {
  const rand = rng(12345);
  for (let i = 0; i < 20000; i++) {
    const [fw, fh] = rand() < 0.7 ? FRAMES[Math.floor(rand() * FRAMES.length)] : [Math.round(100 + rand() * 3000), Math.round(100 + rand() * 3000)];
    const [sw, sh] = rand() < 0.7 ? PHOTOS[Math.floor(rand() * PHOTOS.length)] : [Math.round(10 + rand() * 8000), Math.round(10 + rand() * 8000)];
    const rot = ((rand() * 2 - 1) * (rand() < 0.8 ? 3 : 45) * Math.PI) / 180;
    const scale = rand() * 3 * Math.max(fw / sw, fh / sh); // includes far below cover (zoom-out)
    const off = Math.min(fw, fh) * (rand() * 2 - 1) * (rand() < 0.5 ? 0.05 : 3);
    const off2 = Math.min(fw, fh) * (rand() * 2 - 1) * (rand() < 0.5 ? 0.05 : 3);
    const bleedPx = rand() < 0.5 ? 0 : 2;
    const r = constrainCover({ frameW: fw, frameH: fh, srcW: sw, srcH: sh, scale, rot, offsetX: off, offsetY: off2, bleedPx });
    assert.ok(r.scale >= r.minScale && r.scale >= scale - 1e-12, 'scale only ever raised to the cover scale');
    assertCovered(fw, fh, sw, sh, r, rot, `#${i} ${fw}x${fh} on ${sw}x${sh} rot ${rot} scale ${scale}`);
    // With bleed, a ring `bleedPx` outside the frame is covered too.
    if (bleedPx) {
      for (const [x, y] of [[-bleedPx, -bleedPx], [fw + bleedPx, fh + bleedPx], [-bleedPx, fh + bleedPx], [fw + bleedPx, -bleedPx]]) {
        const p = frameToSource(x, y, fw, fh, sw, sh, r, rot);
        assert.ok(p.x >= -1e-6 && p.x <= sw + 1e-6 && p.y >= -1e-6 && p.y <= sh + 1e-6);
      }
    }
  }
});

test('cover: offsets inside the allowed range are left alone (motion is not flattened)', () => {
  const r = constrainCover({ frameW: 960, frameH: 720, srcW: 2000, srcH: 2000, scale: 1, rot: 0.02, offsetX: 12, offsetY: -9 });
  assert.ok(Math.abs(r.offsetX - 12) < 1e-9 && Math.abs(r.offsetY + 9) < 1e-9 && r.scale === 1);
});

test('cover: the full ilham camera timeline keeps every frame covered for every shape', () => {
  const mk = (id: string, words: Array<[string, number, number]>): LyricLine => ({
    id,
    text: words.map((w) => w[0]).join(' '),
    start: words[0][1],
    end: words[words.length - 1][2],
    words: words.map(([text, start, end]) => ({ text, start, end })),
  });
  const lyrics = [
    mk('a', [["you're", 1.37, 1.53], ['my', 1.53, 1.77], ['flash', 1.77, 2.5]]),
    mk('b', [['OOOHHHHHHHH', 2.57, 4.85]]),
    mk('c', [['i', 4.97, 5.23], ['got', 5.23, 5.43], ['all', 5.43, 5.67], ['i', 5.67, 5.93], ['need', 5.93, 7.9]]),
    mk('d', [['look', 8.27, 8.67], ['around', 8.67, 9.03], ['me', 9.03, 11]]),
  ];
  const dur = 15;
  const segs = computeZoomTimeline(lyrics, 3, dur);
  for (const [fw, fh] of FRAMES)
    for (const [sw, sh] of PHOTOS)
      for (const fades of [true, false])
        for (let i = 0; i < dur * 30; i++) {
          const t = i / 30;
          const cam = computeZoomCam(segs[findZoomSegment(segs, t)], t, dur, fw / fh, fades);
          const base = Math.min(fw, fh);
          const r = constrainCover({
            frameW: fw,
            frameH: fh,
            srcW: sw,
            srcH: sh,
            scale: Math.max(fw / sw, fh / sh) * cam.zoom,
            rot: cam.rot,
            offsetX: cam.dx * base,
            offsetY: cam.dy * base,
          });
          assertCovered(fw, fh, sw, sh, r, cam.rot, `t=${t} ${fw}x${fh} on ${sw}x${sh}`);
        }
});
