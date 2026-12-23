/**
 * Raindrops v2: big, round, lens-like drops that stick, then run down the glass leaving a trail of
 * small drops, over a fine drizzle; the look of KiraKiraAyu/RainEffect (itself inspired by
 * codrops/RainEffect). That repository has no licence, so nothing is copied from it: this is an
 * original simulation written for Cadence to match the look (see docs/RAINDROPS.md).
 *
 * Deterministic: fixed 1/30 s steps of rain time, a seeded generator saved in checkpoints, virtual
 * pixels (rainCore.ts). Drops are pooled records; nothing is allocated per step.
 */
import { Rng, STEP_DT, WipeGrid, type SimCore } from './rainCore';

export interface RainV2Options {
  width: number;
  height: number;
  seed: number;
  /** New drops per second. */
  rate: number;
  minR: number;
  maxR: number;
  maxDrops: number;
}

export interface V2Drop {
  id: number;
  parent: number;
  x: number;
  y: number;
  px: number;
  py: number;
  r: number;
  vx: number;
  vy: number;
  /** Squash on landing / stretch with speed (0 = round). */
  spreadX: number;
  spreadY: number;
  /** Distance run since the last trail drop, and the distance to the next one. */
  run: number;
  nextTrail: number;
  /** Seconds until it may break loose (sticking drops). */
  hold: number;
  dead: boolean;
}

const FIELDS = 16;

function blank(): V2Drop {
  return { id: 0, parent: 0, x: 0, y: 0, px: 0, py: 0, r: 0, vx: 0, vy: 0, spreadX: 0, spreadY: 0, run: 0, nextTrail: 0, hold: 0, dead: false };
}

export class RainV2Sim implements SimCore {
  readonly o: RainV2Options;
  step = 0;
  drops: V2Drop[] = [];
  count = 0;
  readonly wipe: WipeGrid;
  private rng: Rng;
  private nextId = 1;
  private spawnAcc = 0;
  private readonly cellSize: number;
  private readonly gw: number;
  private readonly gh: number;
  private cellStart: Int32Array;
  private cursorBuf: Int32Array;
  private items: Int32Array = new Int32Array(512);
  private cellOfDrop: Int32Array = new Int32Array(512);

  constructor(o: RainV2Options) {
    this.o = o;
    this.rng = new Rng(o.seed * 104729 + 3);
    this.wipe = new WipeGrid(o.width, o.height, 8);
    this.cellSize = Math.max(16, o.maxR * 1.7); // >= the largest merge reach (2 x 1.3 maxR x 0.62)
    this.gw = Math.ceil(o.width / this.cellSize) + 2;
    this.gh = Math.ceil(o.height / this.cellSize) + 4;
    this.cellStart = new Int32Array(this.gw * this.gh + 1);
    this.cursorBuf = new Int32Array(this.gw * this.gh + 1);
  }

  reset(): void {
    this.step = 0;
    this.count = 0;
    this.nextId = 1;
    this.spawnAcc = 0;
    this.rng = new Rng(this.o.seed * 104729 + 3);
    this.wipe.reset();
  }

  private add(x: number, y: number, r: number, parent: number): V2Drop {
    if (this.count >= this.drops.length) this.drops.push(blank());
    const d = this.drops[this.count++];
    d.id = this.nextId++;
    d.parent = parent;
    d.x = d.px = x;
    d.y = d.py = y;
    d.r = r;
    d.vx = 0;
    d.vy = 0;
    d.spreadX = 0;
    d.spreadY = 0;
    d.run = 0;
    d.nextTrail = r * this.rng.range(1.2, 2.6);
    d.hold = 0;
    d.dead = false;
    return d;
  }

  advance(): void {
    const o = this.o;
    const rng = this.rng;
    const dt = STEP_DT;
    const span = Math.max(1, o.maxR - o.minR);

    // new drops land anywhere from just above the frame to near the bottom
    this.spawnAcc += o.rate * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const u = rng.next();
      const r = o.minR + span * u * u * u;
      const x = rng.next() * o.width;
      const y = rng.range(-0.1, 0.95) * o.height;
      if (this.count < o.maxDrops) {
        const d = this.add(x, y, r, 0);
        d.spreadX = 0.45; // a fresh drop lands squashed, then rounds up
        d.spreadY = 0.15;
        d.hold = rng.range(0.2, 3) * (1.4 - (r - o.minR) / span);
      }
    }

    const n = this.count;
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      if (d.dead) continue;
      d.px = d.x;
      d.py = d.y;
      const big = Math.max(0, (d.r - o.minR * 0.75) / span); // 0 small .. ~1.3 big
      // sticking drops break loose now and then (big ones much more readily)
      if (d.vy < 8) {
        d.hold -= dt;
        if (d.hold <= 0 && big > 0.12) {
          if (rng.next() < 0.03 + 0.45 * big * big) d.vy = 40 + rng.next() * 160 * big;
          else d.hold = rng.range(0.15, 1.2);
        }
      } else {
        // running: heavier drops run faster; small ones slow down and stick again
        const acc = 520 * big * big - 140;
        d.vy += (acc + rng.signed() * 220) * dt;
        const vmax = 120 + 1100 * big;
        if (d.vy > vmax) d.vy = vmax;
        if (d.vy < 8) {
          d.vy = 0;
          d.vx = 0;
          d.hold = rng.range(0.3, 2.5);
        }
        // meander a little
        d.vx += rng.signed() * d.vy * 0.25 * dt * 30 * 0.1;
        d.vx *= 0.86;
        d.run += d.vy * dt;
        if (d.run > d.nextTrail && d.r > o.minR * 0.5) this.trail(d);
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      // stretch with speed, relax the landing squash
      d.spreadY = Math.max(d.spreadY * Math.pow(0.05, dt), Math.min(0.45, d.vy / 1800));
      d.spreadX *= Math.pow(0.02, dt);
      // tiny drops slowly evaporate
      if (d.r < o.minR * 0.6) d.r -= 0.06 * dt;
      if (d.y - d.r > o.height + 40 || d.r < 1.2) d.dead = true;
    }
    for (let i = n; i < this.count; i++) {
      const d = this.drops[i];
      d.px = d.x;
      d.py = d.y;
    }

    this.collide();

    for (let i = 0; i < this.count; i++) {
      if (this.drops[i].dead) {
        const last = this.count - 1;
        const tmp = this.drops[i];
        this.drops[i] = this.drops[last];
        this.drops[last] = tmp;
        this.count--;
        i--;
      }
    }
    this.step++;
    for (let i = 0; i < this.count; i++) {
      const d = this.drops[i];
      this.wipe.stamp(d.px, d.py, d.x, d.y, d.r * 0.85, this.step);
    }
  }

  /** A running drop leaves a small drop behind and loses a little water. */
  private trail(d: V2Drop): void {
    const rng = this.rng;
    d.run = 0;
    d.nextTrail = d.r * rng.range(1.1, 2.6);
    const tr = d.r * rng.range(0.18, 0.42);
    const parent = d.id;
    const x = d.x + rng.signed() * d.r * 0.12;
    const y = d.y - d.r * (0.55 + d.spreadY);
    if (this.count < this.o.maxDrops * 1.5) {
      const t = this.add(x, y, tr, parent);
      t.hold = 1e9; // trail drops stay put until something runs into them
    }
    d.r = Math.sqrt(Math.max(1, d.r * d.r - tr * tr * 0.6));
  }

  private collide(): void {
    const n = this.count;
    if (this.items.length < n) {
      this.items = new Int32Array(n * 2);
      this.cellOfDrop = new Int32Array(n * 2);
    }
    const cs = this.cellSize;
    const start = this.cellStart;
    start.fill(0);
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      const gx = Math.min(this.gw - 1, Math.max(0, Math.floor(d.x / cs) + 1));
      const gy = Math.min(this.gh - 1, Math.max(0, Math.floor(d.y / cs) + 2));
      const c = gy * this.gw + gx;
      this.cellOfDrop[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < start.length - 1; c++) start[c + 1] += start[c];
    const cur = this.cursorBuf;
    cur.set(start);
    for (let i = 0; i < n; i++) this.items[cur[this.cellOfDrop[i]]++] = i;

    for (let i = 0; i < n; i++) {
      const a = this.drops[i];
      if (a.dead) continue;
      const c = this.cellOfDrop[i];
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
            const j = this.items[k];
            if (j === i) continue;
            const b = this.drops[j];
            if (b.dead) continue;
            // a drop never swallows its own fresh trail (or a sibling)
            if (b.parent === a.id || a.parent === b.id) continue;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const reach = (a.r + b.r) * 0.62;
            if (dx * dx + dy * dy < reach * reach) {
              const aWins = a.r > b.r || (a.r === b.r && a.id < b.id);
              const big = aWins ? a : b;
              const small = aWins ? b : a;
              big.r = Math.min(this.o.maxR * 1.3, Math.sqrt(big.r * big.r + small.r * small.r * 0.85));
              // a hit sets it running (codrops' "collision boost")
              big.vy = Math.max(big.vy, small.vy) + (big.r > this.o.minR ? 30 + 40 * this.rng.next() : 0);
              big.hold = Math.min(big.hold, 0.3);
              big.x = (big.x * big.r + small.x * small.r * 0.3) / (big.r + small.r * 0.3);
              small.dead = true;
              if (small === a) break outer;
            }
          }
        }
      }
    }
  }

  save(): unknown {
    const f = new Float64Array(5 + this.count * FIELDS);
    f[0] = this.step;
    f[1] = this.count;
    f[2] = this.nextId;
    f[3] = this.spawnAcc;
    f[4] = this.rng.s;
    let o = 5;
    for (let i = 0; i < this.count; i++) {
      const d = this.drops[i];
      f[o++] = d.id; f[o++] = d.parent; f[o++] = d.x; f[o++] = d.y; f[o++] = d.px; f[o++] = d.py; f[o++] = d.r; f[o++] = d.vx;
      f[o++] = d.vy; f[o++] = d.spreadX; f[o++] = d.spreadY; f[o++] = d.run; f[o++] = d.nextTrail; f[o++] = d.hold; f[o++] = d.dead ? 1 : 0;
      o++;
    }
    return { f, wipe: this.wipe.last.slice() };
  }

  load(state: unknown): void {
    const { f, wipe } = state as { f: Float64Array; wipe: Uint16Array };
    this.step = f[0];
    const n = f[1];
    this.nextId = f[2];
    this.spawnAcc = f[3];
    this.rng.s = f[4] >>> 0;
    this.count = 0;
    let o = 5;
    for (let i = 0; i < n; i++) {
      if (this.count >= this.drops.length) this.drops.push(blank());
      const d = this.drops[this.count++];
      d.id = f[o++]; d.parent = f[o++]; d.x = f[o++]; d.y = f[o++]; d.px = f[o++]; d.py = f[o++]; d.r = f[o++]; d.vx = f[o++];
      d.vy = f[o++]; d.spreadX = f[o++]; d.spreadY = f[o++]; d.run = f[o++]; d.nextTrail = f[o++]; d.hold = f[o++]; d.dead = f[o++] === 1;
      o++;
    }
    this.wipe.last.set(wipe);
  }
}
