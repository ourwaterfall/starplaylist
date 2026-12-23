/**
 * Raindrops v3: the raindrop simulation of raindrop-fx by SardineFish, ported to TypeScript for
 * Cadence (https://github.com/SardineFish/raindrop-fx, src/simulator.ts + src/raindrop.ts +
 * src/spawner.ts, commit bae4081). MIT License, Copyright (c) 2021 SardineFish; see ./LICENSE.
 *
 * Same model and defaults as the original (index.ts): drops land at random, stick to the glass
 * until a random push beats their resistance, slide under gravity with a little sideways drift,
 * stretch with speed, shed small trail drops as they go, evaporate, and merge when they touch
 * (momentum kept). Changes for a video renderer:
 *  - deterministic: a seeded generator (state saved in checkpoints) replaces Math.random, and the
 *    simulation runs in fixed 1/30 s steps of video time (the original used a fixed dt of 0.03 per
 *    animation frame), see ../../utils/rain/rainCore.ts;
 *  - y points down (the original was y-up) and positions are in the virtual frame (1080 x 1920
 *    area), so the preview and the export match;
 *  - flat, pooled drop records with numeric parent ids (no objects allocated per step);
 *  - the collision grid is rebuilt every step (counting sort) instead of kept incrementally;
 *  - a drop that has evaporated (mass < 1) is removed (the original kept it with a NaN size,
 *    which eventually filled the spawn limit), and a drop that merged away stops colliding;
 *  - the tiny droplets and the mist, which the original accumulated in GPU textures every frame,
 *    are derived from a wipe grid (where drops have run, and when) so they stay deterministic.
 */
import { Rng, STEP_DT, WipeGrid, type SimCore } from '../../utils/rain/rainCore';

export interface RaindropFxSimOptions {
  /** Virtual frame size (px). */
  width: number;
  height: number;
  seed: number;
  /** Time range between two spawns (s). Original [0.1, 0.1]. Infinity = no new drops. */
  spawnInterval: [number, number];
  /** Random size of a new drop (px). Original [60, 100]. */
  spawnSize: [number, number];
  spawnLimit: number;
  gravity: number;
  slipRate: number;
  motionInterval: [number, number];
  colliderSize: number;
  trailDropDensity: number;
  trailDistance: [number, number];
  trailDropSize: [number, number];
  trailSpread: number;
  initialSpread: number;
  shrinkRate: number;
  velocitySpread: number;
  evaporate: number;
  xShifting: [number, number];
}

/** The original defaults (raindrop-fx src/index.ts), sizes in virtual px. */
export const RAINDROP_FX_DEFAULTS: Omit<RaindropFxSimOptions, 'width' | 'height' | 'seed'> = {
  spawnInterval: [0.1, 0.1],
  spawnSize: [60, 100],
  spawnLimit: 2000,
  gravity: 2400,
  slipRate: 0,
  motionInterval: [0.1, 0.4],
  colliderSize: 1,
  trailDropDensity: 0.2,
  trailDistance: [20, 30],
  trailDropSize: [0.3, 0.5],
  trailSpread: 0.6,
  initialSpread: 0.5,
  shrinkRate: 0.01,
  velocitySpread: 0.3,
  evaporate: 10,
  xShifting: [0, 0.1],
};

/** One drop (pooled). */
export interface FxDrop {
  id: number;
  parent: number;
  x: number;
  y: number;
  /** Position at the start of the last step (for interpolation and wiping). */
  px: number;
  py: number;
  density: number;
  mass: number;
  vx: number;
  vy: number;
  spreadX: number;
  spreadY: number;
  sizeX: number;
  sizeY: number;
  resistance: number;
  shifting: number;
  lastTrailX: number;
  lastTrailY: number;
  nextTrailDistance: number;
  nextRandomTime: number;
  destroyed: boolean;
}

const FIELDS = 21;

function blankDrop(): FxDrop {
  return {
    id: 0, parent: 0, x: 0, y: 0, px: 0, py: 0, density: 1, mass: 0, vx: 0, vy: 0, spreadX: 0, spreadY: 0, sizeX: 0, sizeY: 0,
    resistance: 0, shifting: 0, lastTrailX: 0, lastTrailY: 0, nextTrailDistance: 0, nextRandomTime: 0, destroyed: false,
  };
}

/** Sets mass and the size that follows from it (the original's `mass` setter). */
function setMass(d: FxDrop, m: number): void {
  d.mass = m;
  const sqrtM = Math.sqrt(Math.max(0, m)) / d.density;
  d.sizeX = (d.spreadX + 1) * sqrtM;
  d.sizeY = (d.spreadY + 1) * sqrtM;
}

/** Radius (px) around a drop that wipes droplets and mist: where its sprite alpha passes ~0.93. */
export function eraserRadius(d: FxDrop): number {
  return 0.12 * Math.max(d.sizeX, d.sizeY * 0.8);
}

export class RaindropFxSim implements SimCore {
  readonly o: RaindropFxSimOptions;
  step = 0;
  drops: FxDrop[] = [];
  count = 0;
  readonly wipe: WipeGrid;
  private rng: Rng;
  private nextId = 1;
  private spawnTime = 0;
  private nextSpawn = 0;
  // collision grid (rebuilt every step)
  private readonly gridSize: number;
  private readonly gw: number;
  private readonly gh: number;
  private cellStart: Int32Array;
  private cellItems: Int32Array = new Int32Array(256);
  private dropCell: Int32Array = new Int32Array(256);

  constructor(o: RaindropFxSimOptions) {
    this.o = o;
    this.rng = new Rng(o.seed * 7919 + 17);
    this.wipe = new WipeGrid(o.width, o.height, 8);
    this.gridSize = Math.max(8, o.spawnSize[1] * 0.3); // max collide distance (original)
    this.gw = Math.ceil(o.width / this.gridSize) + 2;
    this.gh = Math.ceil(o.height / this.gridSize) + 2;
    this.cellStart = new Int32Array(this.gw * this.gh + 1);
  }

  reset(): void {
    this.step = 0;
    this.count = 0;
    this.nextId = 1;
    this.rng = new Rng(this.o.seed * 7919 + 17);
    this.spawnTime = 0;
    this.nextSpawn = 0;
    this.wipe.reset();
  }

  private alloc(): FxDrop {
    if (this.count >= this.drops.length) this.drops.push(blankDrop());
    const d = this.drops[this.count++];
    return d;
  }

  /** new RainDrop(simulator, pos, size, density) */
  private spawnDrop(x: number, y: number, size: number, density: number): FxDrop {
    const o = this.o;
    const d = this.alloc();
    d.id = this.nextId++;
    d.parent = 0;
    d.x = d.px = x;
    d.y = d.py = y;
    d.density = density;
    d.vx = 0;
    d.vy = 0;
    d.resistance = 0;
    d.shifting = 0;
    d.nextRandomTime = 0;
    d.destroyed = false;
    d.lastTrailX = x;
    d.lastTrailY = y;
    d.nextTrailDistance = this.rng.range(o.trailDistance[0], o.trailDistance[1]);
    d.spreadX = o.initialSpread;
    d.spreadY = o.initialSpread;
    setMass(d, (size * density) ** 2);
    return d;
  }

  advance(): void {
    const o = this.o;
    const dt = STEP_DT;
    const total = this.step * dt;
    // spawner (only while under the limit, like the original)
    this.spawnTime += dt;
    if (this.count <= o.spawnLimit && Number.isFinite(o.spawnInterval[0])) {
      while (this.spawnTime >= this.nextSpawn) {
        const size = this.rng.range(o.spawnSize[0], o.spawnSize[1]);
        const x = this.rng.next() * o.width;
        const y = this.rng.next() * o.height;
        this.nextSpawn += this.rng.range(o.spawnInterval[0], o.spawnInterval[1]);
        this.spawnDrop(x, y, size, 1);
      }
    } else if (!Number.isFinite(o.spawnInterval[0])) this.nextSpawn = this.spawnTime + 1;

    // raindropUpdate (drops spawned during the loop, the trail drops, update next step)
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      if (d.destroyed) continue;
      d.px = d.x;
      d.py = d.y;
      this.updateDrop(d, dt, total);
      if (d.y > o.height + 100 || d.mass < 1) d.destroyed = true;
    }
    for (let i = n; i < this.count; i++) {
      const d = this.drops[i];
      d.px = d.x;
      d.py = d.y;
    }

    this.collisionUpdate();

    // remove destroyed (swap with last, like the original)
    for (let i = 0; i < this.count; i++) {
      if (this.drops[i].destroyed) {
        const last = this.count - 1;
        const tmp = this.drops[i];
        this.drops[i] = this.drops[last];
        this.drops[last] = tmp;
        this.count--;
        i--;
      }
    }
    this.step++;
    // wipe droplets / mist along each drop's path this step
    for (let i = 0; i < this.count; i++) {
      const d = this.drops[i];
      this.wipe.stamp(d.px, d.py, d.x, d.y, eraserRadius(d), this.step);
    }
  }

  private updateDrop(d: FxDrop, dt: number, total: number): void {
    const o = this.o;
    if (d.nextRandomTime <= total) {
      d.nextRandomTime = total + this.rng.range(o.motionInterval[0], o.motionInterval[1]);
      // randomMotion()
      const l = o.spawnSize[0] + (o.spawnSize[1] - o.spawnSize[0]) * (1 - o.slipRate);
      const maxResistance = l * l * 4;
      d.resistance = this.rng.next() * o.gravity * maxResistance;
      d.shifting = this.rng.signed() * this.rng.range(o.xShifting[0], o.xShifting[1]);
    }
    setMass(d, d.mass - o.evaporate * dt);
    if (d.mass < 1) return;
    const force = o.gravity * d.mass - d.resistance;
    const acceleration = force / d.mass;
    // y down: gravity pulls +y; the original clamps the (y-up) velocity at 0 from above
    d.vy += acceleration * dt;
    if (d.vy < 0) d.vy = 0;
    d.vx = Math.abs(d.vy) * d.shifting;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    const spreadByVelocity = (o.velocitySpread * 2 * Math.atan(Math.abs(d.vy * 0.005))) / Math.PI;
    d.spreadY = Math.max(d.spreadY, spreadByVelocity);
    const shrink = Math.pow(o.shrinkRate, dt);
    d.spreadX *= shrink;
    d.spreadY *= shrink;
    const tx = d.x - d.lastTrailX;
    const ty = d.y - d.lastTrailY;
    if (tx * tx + ty * ty > d.nextTrailDistance * d.nextTrailDistance) this.split(d);
  }

  /** Leaves a small trail drop behind (above) a sliding drop. */
  private split(d: FxDrop): void {
    const o = this.o;
    if (d.mass < 1000) return;
    const size = d.sizeX * this.rng.range(o.trailDropSize[0], o.trailDropSize[1]);
    const x = d.x + this.rng.range(-5, 5);
    const y = d.y - d.sizeY / 4;
    const vy = d.vy;
    const parentId = d.id;
    const t = this.spawnDrop(x, y, size, o.trailDropDensity);
    // (the pool may have grown: `d` is still valid, objects are never replaced)
    t.spreadX = 0.1;
    t.spreadY = Math.abs(vy) * 0.01 * o.trailSpread;
    t.parent = parentId;
    setMass(d, d.mass - t.mass);
    d.lastTrailX = d.x;
    d.lastTrailY = d.y;
    d.nextTrailDistance = this.rng.range(o.trailDistance[0], o.trailDistance[1]);
  }

  private cellOf(d: FxDrop): number {
    const gx = Math.min(this.gw - 1, Math.max(0, Math.floor(d.x / this.gridSize) + 1));
    const gy = Math.min(this.gh - 1, Math.max(0, Math.floor(d.y / this.gridSize) + 1));
    return gy * this.gw + gx;
  }

  private collisionUpdate(): void {
    const n = this.count;
    if (this.cellItems.length < n) {
      this.cellItems = new Int32Array(n * 2);
      this.dropCell = new Int32Array(n * 2);
    }
    const start = this.cellStart;
    start.fill(0);
    for (let i = 0; i < n; i++) {
      const c = this.cellOf(this.drops[i]);
      this.dropCell[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < start.length - 1; c++) start[c + 1] += start[c];
    // fill (stable: drops keep their order inside a cell)
    const cursor = this.cursor(start.length);
    cursor.set(start);
    for (let i = 0; i < n; i++) this.cellItems[cursor[this.dropCell[i]]++] = i;

    const o = this.o;
    for (let i = 0; i < n; i++) {
      const a = this.drops[i];
      if (a.destroyed) continue;
      const c = this.dropCell[i];
      const cx = c % this.gw;
      const cy = (c - cx) / this.gw;
      outer: for (let y = -1; y <= 1; y++) {
        const yy = cy + y;
        if (yy < 0 || yy >= this.gh) continue;
        for (let x = -1; x <= 1; x++) {
          const xx = cx + x;
          if (xx < 0 || xx >= this.gw) continue;
          const cc = yy * this.gw + xx;
          for (let k = start[cc]; k < start[cc + 1]; k++) {
            const j = this.cellItems[k];
            if (j === i) continue;
            const b = this.drops[j];
            if (b.destroyed) continue;
            if (b.parent === a.id || a.parent === b.id) continue;
            if (a.parent !== 0 && a.parent === b.parent) continue;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            const ma = a.sizeX * (1 + a.spreadX) * 0.16 * o.colliderSize;
            const mb = b.sizeX * (1 + b.spreadX) * 0.16 * o.colliderSize;
            if (distance - ma - mb < 0) {
              if (a.mass >= b.mass) {
                merge(a, b);
                b.destroyed = true;
              } else {
                merge(b, a);
                a.destroyed = true;
                break outer;
              }
            }
          }
        }
      }
    }
  }

  private cursorBuf: Int32Array = new Int32Array(0);
  private cursor(n: number): Int32Array {
    if (this.cursorBuf.length !== n) this.cursorBuf = new Int32Array(n);
    return this.cursorBuf;
  }

  // ---- checkpoints ---------------------------------------------------------------------------------

  save(): unknown {
    const f = new Float64Array(6 + this.count * FIELDS);
    f[0] = this.step;
    f[1] = this.count;
    f[2] = this.nextId;
    f[3] = this.spawnTime;
    f[4] = this.nextSpawn;
    f[5] = this.rng.s;
    let o = 6;
    for (let i = 0; i < this.count; i++) {
      const d = this.drops[i];
      f[o++] = d.id; f[o++] = d.parent; f[o++] = d.x; f[o++] = d.y; f[o++] = d.px; f[o++] = d.py; f[o++] = d.density;
      f[o++] = d.mass; f[o++] = d.vx; f[o++] = d.vy; f[o++] = d.spreadX; f[o++] = d.spreadY; f[o++] = d.sizeX; f[o++] = d.sizeY;
      f[o++] = d.resistance; f[o++] = d.shifting; f[o++] = d.lastTrailX; f[o++] = d.lastTrailY; f[o++] = d.nextTrailDistance;
      f[o++] = d.nextRandomTime; f[o++] = d.destroyed ? 1 : 0;
    }
    return { f, wipe: this.wipe.last.slice() };
  }

  load(state: unknown): void {
    const { f, wipe } = state as { f: Float64Array; wipe: Uint16Array };
    this.step = f[0];
    this.count = 0;
    const n = f[1];
    this.nextId = f[2];
    this.spawnTime = f[3];
    this.nextSpawn = f[4];
    this.rng.s = f[5] >>> 0;
    let o = 6;
    for (let i = 0; i < n; i++) {
      const d = this.alloc();
      d.id = f[o++]; d.parent = f[o++]; d.x = f[o++]; d.y = f[o++]; d.px = f[o++]; d.py = f[o++]; d.density = f[o++];
      d.mass = f[o++]; d.vx = f[o++]; d.vy = f[o++]; d.spreadX = f[o++]; d.spreadY = f[o++]; d.sizeX = f[o++]; d.sizeY = f[o++];
      d.resistance = f[o++]; d.shifting = f[o++]; d.lastTrailX = f[o++]; d.lastTrailY = f[o++]; d.nextTrailDistance = f[o++];
      d.nextRandomTime = f[o++]; d.destroyed = f[o++] === 1;
    }
    this.wipe.last.set(wipe);
  }
}

/** RainDrop.merge: the bigger drop takes the other's mass and keeps the momentum. */
function merge(a: FxDrop, b: FxDrop): void {
  const mx = a.vx * a.mass + b.vx * b.mass;
  const my = a.vy * a.mass + b.vy * b.mass;
  setMass(a, a.mass + b.mass);
  a.vx = mx / a.mass;
  a.vy = my / a.mass;
}
