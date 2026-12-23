/**
 * Cache key for an audio file: its size + a hash of its first and last 512 KB.
 * Kept in its own module with no style imports: beatStore imports ourplaylist2Style, and
 * vocalOnsetStore (imported via syllableTiming by ourplaylistShared) needs the key too, which made
 * an import cycle (ReferenceError: Cannot access 'OP_DECO_DEFAULTS' before initialization).
 */

const keyOf = new WeakMap<Blob, Promise<string>>();

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const c = globalThis.crypto?.subtle;
  if (c) {
    const d = await c.digest('SHA-256', buf);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // tiny FNV-1a fallback
  const u = new Uint8Array(buf);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 0x01000193);
  return (h >>> 0).toString(16);
}

/** Hash of the file (size + its first and last 512 KB): the cache key. */
export function audioKey(blob: Blob): Promise<string> {
  let p = keyOf.get(blob);
  if (!p) {
    p = (async () => {
      const cut = 512 * 1024;
      const parts = blob.size <= cut * 2 ? [blob] : [blob.slice(0, cut), blob.slice(blob.size - cut)];
      const bufs = await Promise.all(parts.map((b) => b.arrayBuffer()));
      const all = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
      let o = 0;
      for (const b of bufs) {
        all.set(new Uint8Array(b), o);
        o += b.byteLength;
      }
      return `${blob.size}-${await sha256Hex(all.buffer)}`;
    })();
    keyOf.set(blob, p);
  }
  return p;
}
