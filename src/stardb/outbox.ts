/**
 * StarDB outbox: every cloud save that could not finish (offline, timeout, the cloud busy) is kept
 * on the device and tried again until it lands, across reloads, so nothing a user saves is lost.
 *
 * Jobs are small JSON (a preset, a community upload, "back up this project's audio"); a later job
 * with the same key replaces an earlier one (the newest save wins). An error that can never pass
 * (no permission, bad data) drops a job and the caller is told, except for jobs enqueued with
 * `keep` (the user's own presets and preferences): those stay on the device and are tried again
 * slowly (every few minutes), because a refusal there usually means the deployed database rules
 * are out of date, and the save must land once they are fixed instead of being lost.
 */
import { backoffMs, isTransientError } from './retry';

export type OutboxKind = 'preset' | 'community' | 'audio' | 'project' | 'prefs';

export interface OutboxJob {
  id: string;
  kind: OutboxKind;
  /** Jobs with the same key replace each other (e.g. preset:<id>). */
  key: string;
  payload: unknown;
  tries: number;
  nextAt: number;
  createdAt: number;
  lastError?: string;
  /** Keep (and retry slowly) on an error that would otherwise drop the job. */
  keep?: boolean;
  /** How many refusals in a row (kept jobs only). */
  refusals?: number;
}

export interface OutboxStorage {
  load(): OutboxJob[];
  save(jobs: OutboxJob[]): void;
}

export type OutboxHandler = (job: OutboxJob) => Promise<void>;

export interface FlushResult {
  done: OutboxJob[];
  dropped: Array<{ job: OutboxJob; error: unknown }>;
  /** Kept jobs the cloud refused this time (still on the device, tried again later). */
  blocked: Array<{ job: OutboxJob; error: unknown }>;
  waiting: number;
}

export function localStorageOutbox(key = 'starplaylist.stardb.outbox.v1'): OutboxStorage {
  let mem: OutboxJob[] = [];
  return {
    load() {
      try {
        const raw = globalThis.localStorage?.getItem(key);
        const list = raw ? (JSON.parse(raw) as OutboxJob[]) : mem;
        return Array.isArray(list) ? list.filter((j) => j && typeof j.key === 'string') : [];
      } catch {
        return mem;
      }
    },
    save(jobs) {
      mem = jobs;
      try {
        globalThis.localStorage?.setItem(key, JSON.stringify(jobs));
      } catch {
        /* storage full / private mode: the jobs live for this page */
      }
    },
  };
}

export function memoryOutbox(): OutboxStorage {
  let jobs: OutboxJob[] = [];
  return { load: () => jobs.map((j) => ({ ...j })), save: (j) => (jobs = j.map((x) => ({ ...x }))) };
}

export class Outbox {
  private busy = false;
  private listeners = new Set<(n: number) => void>();

  constructor(private store: OutboxStorage, private handlers: Partial<Record<OutboxKind, OutboxHandler>> = {}) {}

  setHandler(kind: OutboxKind, h: OutboxHandler): void {
    this.handlers[kind] = h;
  }

  pending(): OutboxJob[] {
    return this.store.load();
  }

  count(): number {
    return this.store.load().length;
  }

  onChange(fn: (n: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const n = this.count();
    for (const fn of this.listeners) fn(n);
  }

  enqueue(kind: OutboxKind, key: string, payload: unknown, now = Date.now(), opts: { keep?: boolean } = {}): OutboxJob {
    const jobs = this.store.load().filter((j) => j.key !== key);
    const job: OutboxJob = {
      id: `${key}@${now}`,
      kind,
      key,
      payload,
      tries: 0,
      nextAt: now,
      createdAt: now,
      ...(opts.keep ? { keep: true } : {}),
    };
    jobs.push(job);
    this.store.save(jobs);
    this.emit();
    return job;
  }

  remove(key: string): void {
    this.store.save(this.store.load().filter((j) => j.key !== key));
    this.emit();
  }

  /** Runs every job that is due. Safe to call often; only one flush runs at a time. */
  async flush(now = Date.now()): Promise<FlushResult> {
    const out: FlushResult = { done: [], dropped: [], blocked: [], waiting: 0 };
    if (this.busy) return { ...out, waiting: this.count() };
    this.busy = true;
    try {
      const due = this.store.load().filter((j) => j.nextAt <= now && this.handlers[j.kind]);
      for (const job of due) {
        try {
          await this.handlers[job.kind]!(job);
          // a newer save with the same key may have arrived while this one ran: keep that one
          this.store.save(this.store.load().filter((j) => j.id !== job.id));
          out.done.push(job);
        } catch (err) {
          const jobs = this.store.load();
          const cur = jobs.find((j) => j.id === job.id);
          if (!cur) continue;
          if (!isTransientError(err) && cur.keep) {
            cur.tries += 1;
            cur.refusals = (cur.refusals || 0) + 1;
            cur.nextAt = now + backoffMs(cur.refusals - 1, 60_000, 30 * 60_000);
            cur.lastError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
            this.store.save(jobs);
            out.blocked.push({ job: { ...cur }, error: err });
          } else if (!isTransientError(err)) {
            this.store.save(jobs.filter((j) => j.id !== job.id));
            out.dropped.push({ job, error: err });
          } else {
            cur.tries += 1;
            cur.nextAt = now + backoffMs(cur.tries, 4000, 10 * 60_000);
            cur.lastError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
            this.store.save(jobs);
          }
        }
      }
      out.waiting = this.count();
      return out;
    } finally {
      this.busy = false;
      this.emit();
    }
  }
}
