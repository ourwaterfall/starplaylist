/**
 * The app-wide export queue: one instance for the whole page, created on first use and never tied
 * to a screen, so leaving Export, switching projects or opening Settings never stops a render.
 *
 * What it adds around the engine (queueManager.ts):
 *  - the real executor (exportLyricVideo on the job's frozen snapshot, never the live preview),
 *  - IndexedDB persistence + resume on the next open,
 *  - one runner across tabs (Web Locks) with the other tabs mirroring it (BroadcastChannel),
 *  - "ready" toasts + system notifications, screen wake lock, leave-page warning,
 *  - pacing: while you touch the editor the render steps back a little so the app stays smooth.
 */
import { getExportDimensions, renderLyricFrame } from '../canvasRenderer';
import { ExportQueueManager, type EnqueueItem, type QueueCommand } from './queueManager';
import { indexedDbQueueStorage, refusingQueueStorage, resilientQueueStorage, type StorageTrouble } from './queueStore';
import { stashFetch, stashUpload } from './mediaStash';
import { getJob, isPendingStatus, summarize, type ExportJob, type ProgressUpdate, type QueueState } from './queueModel';
import { loadJobInputs, recoverSongBlob } from './jobInputs';
import { listenForOpenQueue, notificationPermission, registerQueueServiceWorker, requestNotificationPermission, showSystemNotification } from './notify';
import type { LyricProject } from '../../types/studio';
import type { PreparedPhoto } from '../photoBackdrop';
import { autoSavePlan, downloadCountsAsSaved, downloadFile, downloadUrl, isEmbeddedFrame } from './saveSupport';
import { uploadForDownloadLink } from './downloadLink';
// Loaded with the app, never on demand: an on-demand load failed in the AI Studio preview with
// "Failed to fetch dynamically imported module .../videoExport.ts".
import { exportLyricVideo } from '../videoExport';
import { isModuleLoadError, reloadForFreshCode } from '../moduleLoad';

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export interface QueueSettings {
  /** Keep the screen on while rendering (a sleeping screen pauses the tab). */
  keepAwake: boolean;
  /** Save each video to Downloads as soon as it is ready (when ourstarplaylist is on screen). */
  autoDownload: boolean;
  /** System notification when a video is ready / fails. */
  notify: boolean;
}

const SETTINGS_KEY = 'cadence_export_queue_settings_v1';
const DEFAULT_SETTINGS: QueueSettings = { keepAwake: true, autoDownload: true, notify: true };

function readSettings(): QueueSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<QueueSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// ---------------------------------------------------------------------------------------------
// Small UI state shared with the components (panel open, toasts)
// ---------------------------------------------------------------------------------------------

export interface QueueToast {
  id: string;
  jobId: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  body: string;
}

export interface QueueUiState {
  panelOpen: boolean;
  /** Job to scroll to / highlight when the panel opens. */
  focusJobId: string | null;
  toasts: QueueToast[];
  settings: QueueSettings;
  permission: ReturnType<typeof notificationPermission>;
  /** False while another tab runs the queue. */
  isRunnerTab: boolean;
  /** Some queue files are kept in memory (and on the server) for this visit only. */
  memoryOnly: boolean;
  /** Why (null = storage is fine): refused (blocked in this frame / private mode), full, or slow. */
  storageTrouble: StorageTrouble | null;
  /** Running inside another site's frame (AI Studio's preview). */
  embedded: boolean;
  /** Download links made for finished videos (by job id). */
  links: Record<string, DownloadLinkState>;
  /** Finished videos waiting for one tap on the "Save video" bar (the browser blocked the auto save). */
  saveReady: string[];
}

/** A finished video's https download link (made on the app's server; see src/server/exportFiles.ts). */
export type DownloadLinkState =
  | { state: 'uploading'; pct: number }
  | { state: 'ready'; url: string; expiresAt: number }
  | { state: 'error'; error: string };

type Listener = () => void;

class BrowserExportQueue {
  readonly manager: ExportQueueManager;
  private ui: QueueUiState;
  private uiListeners = new Set<Listener>();
  private started = false;
  private bc: BroadcastChannel | null = null;
  private lastInteraction = 0;
  private wakeLock: { release: () => Promise<void> } | null = null;
  private busy = false;
  private pendingDownloads = new Set<string>();
  private progressPostAt = new Map<string, number>();

  constructor() {
    const idb = indexedDbQueueStorage();
    // IndexedDB with bounded waits and a memory safety net: a store that refuses or hangs must never
    // stop a video from being added, rendered or saved. Songs it refuses also get a short-lived copy
    // on the app's server, so a reload or a Retry can still find them.
    const backup = { put: (key: string, blob: Blob) => stashUpload(key, blob), get: (key: string) => stashFetch(key) };
    const storage = resilientQueueStorage(
      idb ?? refusingQueueStorage(),
      (reason, kind) => {
        console.warn(`[export queue] storage ${kind}, keeping files in memory for this visit:`, reason);
        // "full" beats "slow"; "refused" beats both (it is the one the user can do something about)
        const rank = { slow: 0, full: 1, refused: 2 } as const;
        const cur = this.ui.storageTrouble;
        this.setUi({ memoryOnly: true, storageTrouble: cur && rank[cur] >= rank[kind] ? cur : kind });
      },
      { backup }
    );
    this.ui = {
      panelOpen: false,
      focusJobId: null,
      toasts: [],
      settings: readSettings(),
      permission: notificationPermission(),
      isRunnerTab: true,
      memoryOnly: !idb,
      storageTrouble: idb ? null : 'refused',
      embedded: isEmbeddedFrame(),
      links: {},
      saveReady: [],
    };
    this.manager = new ExportQueueManager(storage, (job, ctx) => this.execute(job, ctx), {
      onJobFinished: (job) => this.onJobFinished(job),
      onPersisted: (kind) => this.postChannel({ type: 'persisted', kind }),
      onProgress: (id, p) => this.postProgress(id, p),
      onBusyChange: (b) => this.onBusyChange(b),
      forward: (cmd) => this.postChannel({ type: 'cmd', cmd }),
      log: (msg, err) => console.warn(`[export queue] ${msg}`, err ?? ''),
    });
  }

  private postChannel(msg: unknown): void {
    try {
      this.bc?.postMessage(msg);
    } catch {
      /* channel closed or restricted in this frame */
    }
  }

  // ----- startup -----

  /** Loads the saved queue and starts (or waits to start) running it. Safe to call many times. */
  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    const markInteraction = () => {
      this.lastInteraction = performance.now();
    };
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const) window.addEventListener(ev, markInteraction, { passive: true, capture: true });
    window.addEventListener('pointermove', (e) => e.buttons && markInteraction(), { passive: true, capture: true });
    window.addEventListener('scroll', markInteraction, { passive: true, capture: true });

    window.addEventListener('beforeunload', (e) => {
      if (!this.manager.isOwner()) return;
      if (!this.manager.getState().jobs.some((j) => isPendingStatus(j.status))) return;
      e.preventDefault();
      e.returnValue = '';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (this.busy) void this.acquireWakeLock();
      void this.flushPendingDownloads();
    });

    listenForOpenQueue(() => this.openPanel());
    if (notificationPermission() === 'granted') void registerQueueServiceWorker();

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel('cadence-export-queue');
        this.bc.onmessage = (e: MessageEvent) => {
          const m = e.data as { type?: string; kind?: 'changed' | 'added'; id?: string; p?: ProgressUpdate; cmd?: QueueCommand } | null;
          if (!m || typeof m !== 'object') return;
          if (m.type === 'heartbeat' || m.type === 'progress') this.lastRunnerSignal = performance.now();
          if (m.type === 'persisted' && m.kind) void this.manager.onRemoteChange(m.kind);
          else if (m.type === 'progress' && m.id && m.p) this.manager.onRemoteProgress(m.id, m.p);
          else if (m.type === 'cmd' && m.cmd && this.manager.isOwner()) this.manager.run(m.cmd);
        };
      }
    } catch {
      // Restricted iframes / privacy WebViews throw SecurityError on BroadcastChannel
      this.bc = null;
    }

    let locks: LockManager | undefined;
    try {
      locks = (navigator as Navigator & { locks?: LockManager }).locks;
    } catch {
      locks = undefined;
    }
    void this.manager.load().then(() => {
      if (locks?.request && this.bc) {
        const LOCK = 'cadence-export-queue-runner';
        let holding = false;
        const hold = () => {
          holding = true;
          this.setUi({ isRunnerTab: true });
          void this.becomeRunner();
          // Held until this tab closes; the next tab in line then takes over automatically.
          return new Promise<void>(() => undefined);
        };
        const waitInLine = () => void locks.request(LOCK, hold).catch(lost);
        // The lock was taken from this tab (it looked frozen to another tab) or the API failed.
        const lost = (err: unknown) => {
          if (holding) {
            holding = false;
            this.manager.resign();
            this.setUi({ isRunnerTab: false });
            void this.manager.load();
            waitInLine();
            return;
          }
          if ((err as Error)?.name === 'AbortError') return;
          // no working lock manager: run here (single-tab behaviour)
          this.setUi({ isRunnerTab: true });
          void this.becomeRunner();
        };
        this.stealLock = () => {
          if (holding) return;
          console.warn('[export queue] the tab running exports is not responding: taking over here');
          void locks.request(LOCK, { steal: true }, hold).catch(lost);
        };
        void locks
          .request(LOCK, { ifAvailable: true }, (lock) => {
            if (lock) return hold();
            // another tab runs the queue: show its progress, and wait in line to take over
            this.setUi({ isRunnerTab: false });
            waitInLine();
            return undefined;
          })
          .catch(lost);
      } else {
        void this.becomeRunner();
      }
    });
    this.lastRunnerSignal = performance.now();
    // Runner: tell the other tabs it is alive. Viewer: if pending exports sit while the runner tab
    // has gone silent (an Android tab frozen in the background keeps its lock), take over.
    window.setInterval(() => this.watchRunner(), 2500);
  }

  private stealLock: (() => void) | null = null;
  private lastRunnerSignal = 0;

  private watchRunner() {
    if (this.manager.isOwner()) {
      this.postChannel({ type: 'heartbeat' });
      return;
    }
    if (!this.stealLock || document.visibilityState !== 'visible') return;
    const pending = this.manager.getState().jobs.some((j) => isPendingStatus(j.status));
    if (!pending) {
      this.lastRunnerSignal = performance.now();
      return;
    }
    if (performance.now() - this.lastRunnerSignal > 12_000) {
      this.lastRunnerSignal = performance.now();
      this.stealLock();
    }
  }

  private async becomeRunner() {
    const resumed = await this.manager.becomeOwner();
    if (resumed.length) {
      this.toast({
        jobId: resumed[0],
        tone: 'info',
        title: resumed.length === 1 ? 'Resuming 1 export' : `Resuming ${resumed.length} exports`,
        body: 'They were interrupted when ourstarplaylist closed, so they start again from the beginning.',
      });
    }
  }

  // ----- the render -----

  private async execute(job: ExportJob, ctx: Parameters<ConstructorParameters<typeof ExportQueueManager>[1]>[1]) {
    const inputs = await loadJobInputs(job, ctx.getBlob, ctx.signal, async (j) => {
      const key = j.inputs.mediaKey;
      if (!key) return null;
      const blob = await recoverSongBlob(j.snapshot, key);
      if (blob) {
        console.info(`[export queue] found the song for "${j.projectTitle}" again (the queue's copy was gone)`);
        // keep it under the job's key so the other variants of this song find it straight away
        await this.manager.restoreInput(key, blob);
      }
      return blob;
    });
    try {
      if (ctx.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const { width, height } = getExportDimensions(job.settings.aspectRatio, job.settings.resolution);
      const result = await exportLyricVideo({
        project: job.snapshot,
        width,
        height,
        resolution: job.settings.resolution,
        fps: job.settings.fps,
        qualityPct: job.settings.qualityPct,
        videoBitrate: job.settings.videoBitrateBps,
        mediaBlob: inputs.mediaBlob,
        backdropVideoBlob: inputs.backdropVideoBlob,
        backdropPhotos: inputs.photos,
        signal: ctx.signal,
        onProgress: (p) => ctx.onProgress(p),
        pace: () => this.pace(),
      }).catch((err: unknown) => {
        // The page's code went stale (preview server restarted). Reload once with fresh code; the
        // job is still marked as running, so the queue resumes it from the start after the reload.
        if (isModuleLoadError(err) && reloadForFreshCode()) return new Promise<never>(() => undefined);
        throw err;
      });
      const { blob, ...meta } = result;
      return {
        blob,
        meta: {
          sizeBytes: blob.size,
          mimeType: meta.mimeType,
          ext: meta.ext,
          durationSec: meta.durationSec,
          elapsedSec: meta.elapsedSec,
          speed: meta.speed,
          videoEncoder: meta.videoEncoder,
          path: meta.path,
          frameErrors: meta.frameErrors,
          ...(meta.fallbackNotes?.length ? { fallbackNotes: meta.fallbackNotes.slice(0, 4).map((n) => n.slice(0, 200)) } : {}),
        },
      };
    } finally {
      // free the decoded photos right away (they can be tens of MB on a phone)
      inputs.dispose();
    }
  }

  /** While the user is touching the editor, give each frame a short breather so the UI stays smooth. */
  private pace(): Promise<void> | void {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (performance.now() - this.lastInteraction > 1200) return;
    return new Promise((r) => setTimeout(r, 20));
  }

  private postProgress(id: string, p: ProgressUpdate) {
    if (!this.bc) return;
    const now = performance.now();
    if (now - (this.progressPostAt.get(id) ?? 0) < 700 && p.phase === 'rendering') return;
    this.progressPostAt.set(id, now);
    this.postChannel({ type: 'progress', id, p });
  }

  // ----- finishing -----

  private onJobFinished(job: ExportJob) {
    this.progressPostAt.delete(job.id);
    if (job.status === 'cancelled') return;
    const ok = job.status === 'done';
    const sizeMb = job.result ? `${(job.result.sizeBytes / 1_048_576).toFixed(1)} MB` : '';
    const title = ok ? 'Video ready' : 'Export failed';
    const body = ok ? `${job.projectTitle} · ${job.label}${sizeMb ? ` · ${sizeMb}` : ''}` : `${job.projectTitle} · ${job.label}: ${job.error ?? 'Something went wrong.'}`;
    this.toast({ jobId: job.id, tone: ok ? 'success' : 'error', title, body });

    const onScreen = document.visibilityState === 'visible' && document.hasFocus();
    if (this.ui.settings.notify && !onScreen) {
      const left = summarize(this.manager.getState()).pending;
      void showSystemNotification(
        {
          title: ok ? `🎬 ${title}: ${job.projectTitle}` : `${title}: ${job.projectTitle}`,
          body: `${body}${left ? ` · ${left} more in the queue` : ''}`,
          tag: `cadence-export-${job.id}`,
        },
        () => this.openPanel(job.id)
      );
    }
    if (ok) {
      // 2026-12-24: the finished video downloads in THIS page (blob: URL on an <a download>, no
      // window.open / new tab: the old embedded path opened the upload link in a tab the user could
      // not reach). Inside a frame the "Save video" bar (Download / Share, same page) stays up too,
      // since a sandbox drops downloads without telling the page.
      const plan = autoSavePlan({ embedded: this.isEmbedded(), autoDownload: this.ui.settings.autoDownload, visible: document.visibilityState === 'visible' });
      if (plan.showBar) this.setUi({ saveReady: Array.from(new Set([...this.ui.saveReady, job.id])) });
      if (this.ui.settings.autoDownload) {
        this.pendingDownloads.add(job.id);
        void this.flushPendingDownloads();
      }
    }
  }

  private async flushPendingDownloads() {
    if (document.visibilityState !== 'visible') return;
    for (const id of Array.from(this.pendingDownloads)) {
      this.pendingDownloads.delete(id);
      const j = getJob(this.manager.getState(), id);
      if (j?.status === 'done' && !j.downloaded) await this.download(id);
    }
  }

  private onBusyChange(b: boolean) {
    this.busy = b;
    if (b && this.ui.settings.keepAwake) void this.acquireWakeLock();
    if (!b) this.releaseWakeLock();
  }

  private async acquireWakeLock() {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    if (!nav.wakeLock || this.wakeLock || !this.ui.settings.keepAwake || document.visibilityState !== 'visible') return;
    try {
      const lock = await nav.wakeLock.request('screen');
      this.wakeLock = lock;
      (lock as unknown as EventTarget).addEventListener?.('release', () => {
        if (this.wakeLock === lock) this.wakeLock = null;
      });
    } catch {
      // battery saver / not allowed: the export still runs
    }
  }

  private releaseWakeLock() {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  // ----- public API for the UI -----

  /**
   * Adds jobs (frozen now). Call from a tap: it also asks for notification permission the first
   * time, which browsers only allow during a tap.
   */
  async add(items: EnqueueItem[], opts: { front?: boolean } = {}): Promise<ExportJob[]> {
    this.start();
    void this.askNotificationsOnce();
    void (navigator.storage as StorageManager | undefined)?.persist?.().catch(() => false);
    const added = await this.manager.enqueue(items, opts);
    return added;
  }

  /** Call at the very start of a tap handler (before any await): asks for notification permission once. */
  primeNotifications() {
    this.start();
    void this.askNotificationsOnce();
  }

  private askedThisSession = false;
  private async askNotificationsOnce() {
    if (this.askedThisSession || !this.ui.settings.notify) return;
    this.askedThisSession = true;
    if (notificationPermission() === 'default') {
      const p = await requestNotificationPermission();
      this.setUi({ permission: p });
    }
    if (notificationPermission() === 'granted') void registerQueueServiceWorker();
  }

  async enableNotifications() {
    const p = await requestNotificationPermission();
    this.setUi({ permission: p, settings: this.saveSettings({ notify: p === 'granted' ? true : this.ui.settings.notify }) });
    if (p === 'granted') void registerQueueServiceWorker();
  }

  run(cmd: QueueCommand) {
    if (cmd.name === 'remove' || cmd.name === 'clearFinished') this.pendingDownloads.clear();
    this.manager.run(cmd);
  }

  async getFile(id: string): Promise<File | null> {
    const j = getJob(this.manager.getState(), id);
    const blob = await this.manager.getOutput(id);
    if (!j || !blob) return null;
    return new File([blob], j.fileName, { type: j.result?.mimeType || blob.type || 'video/mp4' });
  }

  async download(id: string): Promise<boolean> {
    const file = await this.getFile(id);
    if (!file) {
      this.toast({ jobId: id, tone: 'error', title: 'File not found', body: 'This video is no longer stored. Tap Retry to render it again.' });
      return false;
    }
    downloadFile(file, file.name);
    if (!downloadCountsAsSaved({ embedded: this.isEmbedded() })) {
      // The browser gives no signal when a sandboxed frame's download is dropped: never claim "saved";
      // the "Save video" bar (Download / Share) stays in this page
      this.setUi({ saveReady: Array.from(new Set([...this.ui.saveReady, id])) });
      return false;
    }
    this.manager.run({ name: 'markDownloaded', id });
    return true;
  }

  /**
   * Uploads the finished video to ourstarplaylist's server and keeps an https download link for it (works
   * where in-page downloads are blocked: open it in a new tab, or paste it into Chrome).
   */
  private linkJobs = new Map<string, Promise<DownloadLinkState>>();

  makeDownloadLink(id: string): Promise<DownloadLinkState> {
    const cur = this.ui.links[id];
    if (cur?.state === 'ready' && cur.expiresAt > Date.now() + 60_000) return Promise.resolve(cur);
    const running = this.linkJobs.get(id);
    if (running) return running;
    const p = this.uploadLink(id).finally(() => this.linkJobs.delete(id));
    this.linkJobs.set(id, p);
    return p;
  }

  private async uploadLink(id: string): Promise<DownloadLinkState> {
    const setLink = (l: DownloadLinkState) => {
      this.setUi({ links: { ...this.ui.links, [id]: l } });
      return l;
    };
    const file = await this.getFile(id);
    if (!file) return setLink({ state: 'error', error: 'This video is no longer stored. Tap Retry to render it again.' });
    setLink({ state: 'uploading', pct: 0 });
    try {
      const { url, expiresAt } = await uploadForDownloadLink(file, (pct) => setLink({ state: 'uploading', pct }));
      return setLink({ state: 'ready', url: new URL(url, window.location.href).href, expiresAt });
    } catch (err) {
      return setLink({ state: 'error', error: err instanceof Error && err.message ? err.message : 'Could not make a download link.' });
    }
  }

  /** Downloads the https link in this page (an <a download>, same frame: never a new tab). */
  openSaveLink(id: string, url: string): boolean {
    const j = getJob(this.manager.getState(), id);
    if (!downloadUrl(url, j?.fileName || 'cadence-video.mp4')) return false;
    if (downloadCountsAsSaved({ embedded: this.isEmbedded() })) this.manager.run({ name: 'markDownloaded', id });
    return true;
  }

  /** The "Save video" bar's Download tap: the file again, in this page (a tap counts as a user gesture). */
  async saveNow(id: string): Promise<void> {
    if (await this.download(id)) this.setUi({ saveReady: this.ui.saveReady.filter((x) => x !== id) });
  }

  /** Can this browser hand the finished video to the share sheet (Android: Save to Files / Gallery)? */
  canShareFiles(): boolean {
    if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean; share?: unknown };
    try {
      return typeof nav.share === 'function' && Boolean(nav.canShare?.({ files: [new File([new Uint8Array(1)], 'x.mp4', { type: 'video/mp4' })] }));
    } catch {
      return false;
    }
  }

  dismissSave(id: string) {
    this.setUi({ saveReady: this.ui.saveReady.filter((x) => x !== id) });
  }

  /** ourstarplaylist runs inside another page (the AI Studio preview), where downloads are blocked. */
  isEmbedded(): boolean {
    return isEmbeddedFrame();
  }

  /** Opens the phone's share sheet (save to gallery, send to an app). Returns an error message or null. */
  async share(id: string): Promise<string | null> {
    const file = await this.getFile(id);
    if (!file) return 'This video is no longer stored. Tap Retry to render it again.';
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    const fallback = this.isEmbedded()
      ? 'Sharing is blocked inside this preview. Tap Download link and paste the link into Chrome.'
      : 'Sharing files is not supported here. Use Download, then share from your gallery.';
    if (!nav.share || !nav.canShare?.({ files: [file] })) return fallback;
    try {
      await nav.share({ files: [file], title: file.name });
      this.manager.run({ name: 'markDownloaded', id });
      this.setUi({ saveReady: this.ui.saveReady.filter((x) => x !== id) });
      return null;
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'AbortError') return null;
      return name === 'NotAllowedError' ? fallback : 'Could not open the share sheet.';
    }
  }

  // ----- UI state -----

  getUi(): QueueUiState {
    return this.ui;
  }

  subscribeUi(fn: Listener): () => void {
    this.uiListeners.add(fn);
    return () => this.uiListeners.delete(fn);
  }

  private setUi(patch: Partial<QueueUiState>) {
    this.ui = { ...this.ui, ...patch };
    for (const l of this.uiListeners) l();
  }

  openPanel(focusJobId: string | null = null) {
    this.start();
    this.setUi({ panelOpen: true, focusJobId });
  }

  closePanel() {
    this.setUi({ panelOpen: false, focusJobId: null });
  }

  togglePanel() {
    if (this.ui.panelOpen) this.closePanel();
    else this.openPanel();
  }

  private toastSeq = 0;
  toast(t: Omit<QueueToast, 'id'>) {
    const id = `t${++this.toastSeq}`;
    this.setUi({ toasts: [...this.ui.toasts.slice(-2), { ...t, id }] });
    setTimeout(() => this.dismissToast(id), t.tone === 'error' ? 9000 : 6500);
  }

  dismissToast(id: string) {
    if (!this.ui.toasts.some((t) => t.id === id)) return;
    this.setUi({ toasts: this.ui.toasts.filter((t) => t.id !== id) });
  }

  private saveSettings(patch: Partial<QueueSettings>): QueueSettings {
    const next = { ...this.ui.settings, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // private mode
    }
    return next;
  }

  updateSettings(patch: Partial<QueueSettings>) {
    const settings = this.saveSettings(patch);
    this.setUi({ settings });
    if (patch.keepAwake === false) this.releaseWakeLock();
    if (patch.keepAwake && this.busy) void this.acquireWakeLock();
    if (patch.notify) void this.askNotificationsOnce();
  }
}

let instance: BrowserExportQueue | null = null;

export function exportQueue(): BrowserExportQueue {
  if (!instance) instance = new BrowserExportQueue();
  return instance;
}

export type { BrowserExportQueue, QueueState };

// ---------------------------------------------------------------------------------------------
// Thumbnail (one small frame, drawn once when queued)
// ---------------------------------------------------------------------------------------------

/** A ~180 px JPEG of the moment the first lyric shows, or '' if anything goes wrong. */
export function makeThumbnail(project: LyricProject, photos: PreparedPhoto[] | null): string {
  try {
    const { width, height } = getExportDimensions(project.aspectRatio, '720p');
    const k = 180 / Math.max(width, height);
    const w = Math.max(2, Math.round(width * k));
    const h = Math.max(2, Math.round(height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return '';
    const first = project.lyrics.find((l) => (l.text ?? '').trim());
    const t = Math.min(Math.max(0, project.durationSec - 0.1), (first?.start ?? 0) + 0.8 + (project.timingOffsetMs || 0) / 1000);
    renderLyricFrame({
      ctx,
      width: w,
      height: h,
      currentTimeSec: Math.max(0, t),
      durationSec: project.durationSec,
      title: project.title,
      artist: project.artist,
      bpm: project.bpm,
      lyrics: project.lyrics,
      style: project.style,
      timingOffsetMs: project.timingOffsetMs,
      waveformPeaks: project.waveformPeaks,
      previewScale: k,
      fastSample: true,
      renderQuality: 'preview',
      backdropVideo: null,
      backdropPhotos: photos,
    } as Parameters<typeof renderLyricFrame>[0]);
    return canvas.toDataURL('image/jpeg', 0.6);
  } catch {
    return '';
  }
}
