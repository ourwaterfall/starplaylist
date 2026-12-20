/**
 * Deterministic "shuffle bag" order: step `g` of an endless sequence over `n` items where every
 * round of `n` steps uses each item exactly once in a freshly shuffled order, and no item ever
 * shows twice in a row (also across a round boundary). Pure function of (g, n, salt), so the live
 * preview and the export always agree. Used for background photos (ilham v1, ilham v1 glow) and
 * ilham v2's random text-colour mode.
 */

function hashU(a: number, b: number, c: number): number {
  let h = Math.imul((a | 0) ^ 0x51ed27f3, 0x9e3779b1);
  h = Math.imul(h ^ ((b | 0) + 0x2c1b3c6d), 0x85ebca77);
  h = Math.imul(h ^ ((c | 0) + 0x165667b1), 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 13;
  return (h >>> 0) / 0x100000000;
}

function roundPerm(round: number, n: number, salt: number): number[] {
  const p = Array.from({ length: n }, (_, k) => k);
  for (let k = n - 1; k > 0; k--) {
    const j = Math.floor(hashU(round, k, salt) * (k + 1));
    [p[k], p[j]] = [p[j], p[k]];
  }
  return p;
}

const PERMS = new Map<string, number[]>();
function perm(round: number, n: number, salt: number): number[] {
  const key = `${round}|${n}|${salt}`;
  let p = PERMS.get(key);
  if (!p) {
    p = roundPerm(round, n, salt);
    if (round > 0) {
      const prevLast = perm(round - 1, n, salt)[n - 1];
      // never the same item twice in a row across rounds: rotate the new round when it would repeat
      if (p[0] === prevLast) p = [...p.slice(1), p[0]];
    }
    if (PERMS.size > 512) PERMS.clear();
    PERMS.set(key, p);
  }
  return p;
}

export function shuffledIndex(g: number, n: number, salt = 0): number {
  const N = Math.max(1, Math.floor(Number.isFinite(n) ? n : 1));
  const G = Math.max(0, Math.floor(Number.isFinite(g) ? g : 0));
  if (N === 1) return 0;
  if (N === 2) return G % 2; // two items: alternating is the only order without repeats
  const round = Math.floor(G / N);
  return perm(round, N, salt)[G % N];
}
