/**
 * Reading a song's audio holds the whole file (and its decoded samples) in memory, so the songs
 * being read at once share a memory budget instead of a fixed count: three normal songs (MP3 / M4A,
 * a few MB each) read side by side even on a phone, while big videos take turns. One file always
 * gets to run, however big.
 */
export class ByteBudget {
  private used = 0;
  private running = 0;
  private waiters: Array<{ bytes: number; go: () => void }> = [];
  constructor(public budget: number, public maxAtOnce: number) {}
  private fits(bytes: number): boolean {
    return this.running === 0 || (this.running < this.maxAtOnce && this.used + bytes <= this.budget);
  }
  async acquire(bytes: number, signal?: AbortSignal): Promise<() => void> {
    const b = Math.max(1, bytes);
    if (!this.fits(b) || this.waiters.length) {
      await new Promise<void>((resolve, reject) => {
        const w = {
          bytes: b,
          go: () => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          },
        };
        const onAbort = () => {
          this.waiters = this.waiters.filter((x) => x !== w);
          reject(new DOMException('Aborted', 'AbortError'));
          this.wake();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.waiters.push(w);
      });
    }
    this.used += b;
    this.running++;
    this.wake(); // the next one in line may fit beside this one
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.used -= b;
      this.running--;
      this.wake();
    };
  }
  private wake(): void {
    while (this.waiters.length && this.fits(this.waiters[0].bytes)) {
      const w = this.waiters.shift()!;
      // reserve now so two wakes don't both squeeze in
      w.go();
      break;
    }
  }
}

