/**
 * "Confetti-lite": a one-second burst of small ice stars and shards when something finishes (a
 * sync, an import, a video export). Interface only. One short-lived canvas, ≤ 64 particles, gone
 * after ~1.3 s; skipped with reduced motion, data saver, a hidden tab, or while a video renders.
 */

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  /** 0 = star, 1 = shard, 2 = dot */
  kind: 0 | 1 | 2;
  hue: 0 | 1 | 2;
}

/** The burst's particles from (x, y) (deterministic for a seed: tested). */
export function burstParticles(x: number, y: number, count: number, seed = 1): Particle[] {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    // mostly upward, fanned out
    const a = -Math.PI / 2 + (rnd() - 0.5) * Math.PI * 1.25;
    const sp = 260 + rnd() * 520;
    out.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      rot: rnd() * Math.PI * 2,
      vr: (rnd() - 0.5) * 14,
      size: 4 + rnd() * 7,
      kind: (i % 5 === 0 ? 0 : i % 3 === 0 ? 2 : 1) as Particle['kind'],
      hue: (i % 3) as Particle['hue'],
    });
  }
  return out;
}

/** Advances particles by dt seconds (gravity + air drag). */
export function stepParticles(ps: Particle[], dt: number): void {
  const drag = Math.exp(-dt * 1.6);
  for (const p of ps) {
    p.vx *= drag;
    p.vy = p.vy * drag + 900 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
  }
}

let busy = false;
let blocked: () => boolean = () => false;

/** Lets the app say when a burst would cost too much (e.g. while a video renders). */
export function setCelebrateGuard(fn: () => boolean): void {
  blocked = fn;
}

export interface CelebrateOptions {
  /** origin in CSS px (default: centre, a third down) */
  x?: number;
  y?: number;
  count?: number;
}

export function celebrate(opts: CelebrateOptions = {}): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (busy || document.visibilityState !== 'visible') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return false;
  try {
    if (blocked()) return false;
  } catch {
    /* ignore */
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  busy = true;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.className = 'celebrate-layer';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cs = getComputedStyle(document.documentElement);
  const colors = [cs.getPropertyValue('--accent-hover').trim() || '#BFE6FF', cs.getPropertyValue('--accent').trim() || '#7CC8FF', '#FFFFFF'];
  const ps = burstParticles(opts.x ?? W / 2, opts.y ?? H * 0.36, opts.count ?? (W < 640 ? 44 : 64), Date.now() & 0xffff);
  const life = 1.3;
  let t = 0;
  let last = 0;
  const star = (r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  };
  const frame = (now: number) => {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    t += dt;
    stepParticles(ps, dt);
    ctx.clearRect(0, 0, W, H);
    const fade = Math.max(0, 1 - Math.max(0, t - life * 0.45) / (life * 0.55));
    for (const p of ps) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = fade;
      ctx.fillStyle = colors[p.hue];
      if (p.kind === 0) star(p.size);
      else if (p.kind === 1) {
        // a thin shard that flickers as it turns (its width follows the spin)
        ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(p.rot * 1.7)));
        ctx.fillRect(-p.size * 0.35, -p.size, p.size * 0.7, p.size * 2);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.32, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (t < life) requestAnimationFrame(frame);
    else {
      canvas.remove();
      busy = false;
    }
  };
  requestAnimationFrame(frame);
  return true;
}
