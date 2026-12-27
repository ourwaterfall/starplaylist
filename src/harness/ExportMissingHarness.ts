/**
 * DEV-ONLY harness (`vite --mode harness`, /?harness=export-missing&storage=stall&clips=2&variants=2):
 * reproduces "The song file for this export is missing" from the AI Studio preview.
 *
 * Mirrors what the app does after a batch import: each finished song is saved as a project with its
 * media (saveLocalMediaBlob, as saveProjectQuietly does) and the batch drops its own copy of the
 * upload; then "Export" on the finished songs captures the song (captureMedia, as
 * handleExportProjects does) and queues jobs. Clips come from /__clips/<n>.mp4 (the test serves them).
 *
 * storage=ok      IndexedDB works.
 * storage=blocked indexedDB.open throws SecurityError (set up by the test's init script, like a
 *                 cross-site iframe with storage access denied).
 * storage=stall   IndexedDB works, then after the first video is done saves to the queue's `jobs`
 *                 store commit slowly for ~60 s (a busy phone: a big video write, a compaction), so
 *                 one small save takes longer than the queue's 8 s limit.
 *
 * Result on window.exportMissing.
 */
import type { LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { normalizeProjectStyles, switchProjectStyle } from '../utils/styleSettings';
import { lyricSet } from '../../scripts/style-frames/lyrics';
import { saveLocalMediaBlob } from '../utils/audioStore';
import { blobsForSnapshot, captureMedia, styleLabelOf, variantSnapshot } from '../utils/exportQueue/jobInputs';
import type { EnqueueItem } from '../utils/exportQueue/queueManager';

declare global {
  interface Window {
    exportMissing?: Record<string, unknown>;
  }
}

const q = new URLSearchParams(location.search);
const mode = q.get('storage') || 'ok';
const clips = Number(q.get('clips') || 2);
const variants = Number(q.get('variants') || 2);
const sec = Number(q.get('sec') || 2);
const out: Record<string, unknown> = { done: false, log: [] as string[] };
window.exportMissing = out;
const log = (m: string) => (out.log as string[]).push(`${(performance.now() / 1000).toFixed(1)}s ${m}`);

/**
 * For `ms` from now, every save to the queue's `jobs` store commits slowly: its transaction is kept
 * busy for the rest of the window (what a phone does while it writes a big video or compacts its
 * database), so a small save takes longer than the queue's 8 s limit.
 */
let slowUntil = 0;
function slowJobSaves(ms: number): Promise<void> {
  slowUntil = performance.now() + ms;
  return new Promise((r) => setTimeout(r, ms));
}
const origTx = IDBDatabase.prototype.transaction;
IDBDatabase.prototype.transaction = function (this: IDBDatabase, names: string | string[], mode?: IDBTransactionMode, o?: IDBTransactionOptions) {
  const tx = origTx.call(this, names, mode, o);
  const list = Array.isArray(names) ? names : [names];
  if (mode === 'readwrite' && this.name === 'cadence_export_queue_v1' && list.includes('jobs') && performance.now() < slowUntil) {
    const store = tx.objectStore('jobs');
    const spin = () => {
      if (performance.now() < slowUntil) store.count().onsuccess = spin;
    };
    spin();
  }
  return tx;
} as typeof IDBDatabase.prototype.transaction;

async function run() {
  log(`mode=${mode} iframe=${window.self !== window.top} clips=${clips} variants=${variants}`);
  const { exportQueue } = await import('../utils/exportQueue/browserQueue');
  const qq = exportQueue();
  (window as unknown as { __q: unknown }).__q = qq;
  qq.start();
  await new Promise((r) => setTimeout(r, 1500));

  // 1) batch import finished: projects saved with their media, the batch's own copy dropped
  const projects: LyricProject[] = [];
  for (let i = 0; i < clips; i++) {
    let clip: Blob | null = await (await fetch(`/__clips/${i}.mp4`)).blob();
    let p: LyricProject = switchProjectStyle(createDemoProject('harness'), 'kenn-v1');
    p = { ...p, id: `proj_b_clip${i}`, title: `Clip ${i}`, aspectRatio: '16:9', durationSec: sec, lyrics: lyricSet(undefined) };
    p = normalizeProjectStyles(JSON.parse(JSON.stringify(p))) as LyricProject;
    const saved = await saveLocalMediaBlob(p.id, clip, clip.type || 'video/mp4');
    log(`batch saved ${p.id} (${clip.size} bytes) locally=${saved}`);
    clip = null; // the batch deletes its uploaded file once the song is done
    projects.push(p);
  }

  // 2) "Export" on the finished songs (App.handleExportProjects)
  const items: EnqueueItem[] = [];
  let silent = 0;
  for (const p of projects) {
    const media = await captureMedia(p, null, null, false);
    if (!media.song) silent++;
    for (let v = 0; v < variants; v++) {
      const snap = variantSnapshot(p, { style: null, aspectRatio: v % 2 ? '9:16' : '16:9' });
      items.push({
        snapshot: snap,
        settings: { aspectRatio: snap.aspectRatio, resolution: '720p', fps: 30, qualityPct: 70, videoBitrateBps: 3_000_000 },
        styleLabel: styleLabelOf(snap.style.animationStyle),
        nameWithStyle: false,
        thumbnail: '',
        blobs: await blobsForSnapshot(snap, media, new Map()),
      });
    }
  }
  out.silentProjects = silent;
  const added = await qq.add(items);
  log(`queued ${added.length} jobs (song missing at queue time for ${silent} projects); memoryOnly=${qq.getUi().memoryOnly}`);
  const ids = added.map((j) => j.id);

  let stalled = false;
  const t0 = performance.now();
  for (;;) {
    const jobs = qq.manager.getState().jobs.filter((j) => ids.includes(j.id));
    if (mode === 'stall' && !stalled && jobs.some((j) => j.status === 'done')) {
      stalled = true;
      log('first video done: saves to the jobs store now commit slowly for 60 s');
      void slowJobSaves(60_000).then(() => log('jobs store fast again'));
    }
    if (jobs.every((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled')) break;
    if (performance.now() - t0 > 240_000) {
      log('timeout');
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const snap = () =>
    qq.manager
      .getState()
      .jobs.filter((j) => ids.includes(j.id))
      .map((j) => ({ title: j.projectTitle, label: j.label, status: j.status, error: j.error ?? null, audio: j.result ? (j.result as { audioCodec?: string }).audioCodec ?? null : null, bytes: j.result?.sizeBytes ?? 0 }));
  out.first = snap();
  out.memoryOnly = qq.getUi().memoryOnly;
  out.storageNote = (qq.getUi() as unknown as { storageNote?: unknown }).storageNote ?? null;

  // 3) Retry every failed job (after the hiccup is over)
  const failed = qq.manager.getState().jobs.filter((j) => ids.includes(j.id) && j.status === 'failed');
  if (failed.length) {
    await new Promise((r) => setTimeout(r, 3000));
    log(`retrying ${failed.length} failed`);
    for (const j of failed) qq.run({ name: 'retry', id: j.id });
    const t1 = performance.now();
    for (;;) {
      const jobs = qq.manager.getState().jobs.filter((j) => failed.some((f) => f.id === j.id));
      if (jobs.every((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled')) break;
      if (performance.now() - t1 > 180_000) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    out.afterRetry = snap();
  }

  // 4) the queue panel as the user sees it (screenshot)
  if (q.get('ui') !== '0') {
    const [{ createElement }, { createRoot }, { ExportQueueHost }] = await Promise.all([import('react'), import('react-dom/client'), import('../components/exportQueue/ExportQueueHost')]);
    document.documentElement.classList.add('dark');
    const host = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'));
    createRoot(host).render(createElement(ExportQueueHost));
    qq.openPanel();
    await new Promise((r) => setTimeout(r, 800));
  }
}

void run()
  .catch((err) => {
    out.error = String((err as Error)?.stack || err);
  })
  .finally(() => {
    out.done = true;
  });
