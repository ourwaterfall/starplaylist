import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_FH,
  CLOUD_FW,
  EVOLVE_SLICES,
  cloudGridSize,
  evolveBlend,
  fillCloudGrid,
  rainCloudField,
  rainCloudFields,
  rainWarpTable,
  sampleField,
  tableNoise,
  warpOffset,
  type CloudWarpParams,
} from './rainCloudWarp';

const P = (p: Partial<CloudWarpParams> = {}): CloudWarpParams => ({
  W: 1280,
  H: 720,
  t: 1,
  cloudScale: 100,
  cloudDrift: 100,
  cloudContrast: 100,
  warpOn: true,
  warpStrength: 100,
  warpSpeed: 100,
  warpScale: 100,
  lo: [20, 20, 20],
  hi: [230, 230, 230],
  ...p,
});

const grid = (p: CloudWarpParams, fields = rainCloudFields(7), tab = rainWarpTable(7)) => {
  const { gw, gh } = cloudGridSize(p.W, p.H);
  const out = new Uint8ClampedArray(gw * gh * 4);
  fillCloudGrid(out, gw, gh, fields, tab, p);
  return out;
};
const lum = (g: Uint8ClampedArray) => Array.from({ length: g.length / 4 }, (_, i) => g[i * 4]);
function corr(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    n += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return n / Math.sqrt(da * db);
}

test('cloud field: deterministic per seed, normalised 0..1, tileable sampling wraps', () => {
  const a = rainCloudField(3);
  assert.equal(a.length, CLOUD_FW * CLOUD_FH);
  assert.deepEqual(Array.from(a), Array.from(rainCloudField(3)));
  assert.notDeepEqual(Array.from(a.slice(0, 50)), Array.from(rainCloudField(4).slice(0, 50)));
  assert.ok(Math.min(...a) >= 0 && Math.max(...a) <= 1);
  assert.ok(Math.abs(sampleField(a, 5.3, 7.7) - sampleField(a, 5.3 + CLOUD_FW, 7.7 - CLOUD_FH)) < 1e-6);
  assert.equal(rainCloudFields(3).length, EVOLVE_SLICES);
});

test('warp noise is continuous and the offset scales with Strength (0 = none)', () => {
  const tab = rainWarpTable(1);
  for (let x = 0; x < 10; x += 0.37) assert.ok(Math.abs(tableNoise(tab, x, 2.2) - tableNoise(tab, x + 1e-4, 2.2)) < 1e-3);
  const p = { warpStrength: 100, warpSpeed: 100, warpScale: 100 };
  const [ax, ay] = warpOffset(tab, 10, 10, 2, p);
  const [bx, by] = warpOffset(tab, 10, 10, 2, { ...p, warpStrength: 200 });
  assert.ok(Math.abs(bx - 2 * ax) < 1e-9 && Math.abs(by - 2 * ay) < 1e-9);
  assert.deepEqual(warpOffset(tab, 10, 10, 2, { ...p, warpStrength: 0 }).map(Math.abs), [0, 0]);
  assert.ok(Math.hypot(ax, ay) <= 7 * Math.SQRT2 + 1e-9);
});

test('evolution blend keeps contrast and lands on each slice at its ends', () => {
  assert.equal(evolveBlend(0.2, 0.9, 0), 0.2);
  assert.ok(Math.abs(evolveBlend(0.2, 0.9, 1) - 0.9) < 1e-12);
  // two opposite deviations mid-blend: normalised spread, no dip toward grey beyond what averaging forces
  assert.ok(Math.abs(evolveBlend(1, 1, 0.5) - (0.5 + 0.5 * Math.SQRT2)) < 1e-12);
});

test('warp off: the cloud only drifts (no evolution); warp on: it folds and evolves, deterministic, no jumps', () => {
  const off0 = lum(grid(P({ warpOn: false, cloudDrift: 0, t: 0 })));
  const off2 = lum(grid(P({ warpOn: false, cloudDrift: 0, t: 2 })));
  // no drift, no warp: only the slow vertical sway moves it a little
  assert.ok(corr(off0, off2) > 0.9);
  const on = grid(P({ t: 1.5 }));
  assert.deepEqual(Array.from(on), Array.from(grid(P({ t: 1.5 }))));
  assert.ok(corr(lum(on), lum(grid(P({ warpOn: false, t: 1.5 })))) < 0.95, 'warp changes the picture');
  // frame to frame (30 fps) it stays coherent; half a second later it has evolved (reference ~0 at 0.5 s)
  const a = lum(grid(P({ t: 1 })));
  assert.ok(corr(a, lum(grid(P({ t: 1 + 1 / 30 })))) > 0.85);
  assert.ok(corr(a, lum(grid(P({ t: 1.5 })))) < 0.6);
  // Speed 0: no evolution and no warp motion (only the slow sway, as with the warp off)
  const s0 = lum(grid(P({ t: 1, warpSpeed: 0, cloudDrift: 0 })));
  assert.ok(corr(s0, lum(grid(P({ t: 1.5, warpSpeed: 0, cloudDrift: 0 })))) > 0.9);
});

test('grid size follows the frame (about W / 8, aspect kept) and colours stay between lo and hi', () => {
  assert.deepEqual(cloudGridSize(1280, 720), { gw: 160, gh: 90 });
  const v = cloudGridSize(720, 1280);
  assert.equal(v.gh, 160);
  assert.equal(v.gw, 90);
  const g = grid(P({ cloudContrast: 300 }));
  for (let i = 0; i < g.length; i += 4) {
    assert.ok(g[i] >= 20 && g[i] <= 230);
    assert.equal(g[i + 3], 255);
  }
});
