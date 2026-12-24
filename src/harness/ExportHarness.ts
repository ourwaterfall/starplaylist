/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=export&style=kenn-v1&sec=4): renders a
 * short demo project through the real export paths (WebCodecs, the realtime MediaRecorder fallback,
 * and the background queue with its download step), with a generated tone as the song, and puts
 * the outcome on window.exportHarness so a headless browser can check that a real video comes out.
 * Never in production builds.
 */
import type { LyricAnimationStyle, LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { normalizeProjectStyles, switchProjectStyle } from '../utils/styleSettings';
import { lyricSet } from '../../scripts/style-frames/lyrics';
import { getExportDimensions } from '../utils/canvasRenderer';

declare global {
  interface Window {
    exportHarness?: Record<string, unknown>;
  }
}

/** 16-bit stereo WAV with a 440 Hz tone. */
function toneWav(sec: number, rate = 44_100): Blob {
  const n = Math.round(sec * rate);
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 4, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000);
    v.setInt16(44 + i * 4, s, true);
    v.setInt16(46 + i * 4, s, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

const q = new URLSearchParams(location.search);
const sec = Number(q.get('sec') || 4);
const style = (q.get('style') || 'kenn-v1') as LyricAnimationStyle;
let project: LyricProject = switchProjectStyle(createDemoProject(), style);
project = { ...project, aspectRatio: '9:16', durationSec: sec, lyrics: lyricSet(undefined) };
project = normalizeProjectStyles(JSON.parse(JSON.stringify(project))) as LyricProject;
const song = toneWav(sec);
// fault=die: the first video encoder dies at frame 10 (checks the fallback to the next encoder)
if (q.get('fault')) (globalThis as { __cadenceExportFault?: string }).__cadenceExportFault = q.get('fault') ?? undefined;
const out: Record<string, unknown> = { done: false, log: [] as string[] };
window.exportHarness = out;
const log = (m: string) => (out.log as string[]).push(m);

async function direct(forceRealtime: boolean) {
  const { exportLyricVideo } = await import('../utils/videoExport');
  const { width, height } = getExportDimensions(project.aspectRatio, '720p');
  const r = await exportLyricVideo({ project, width, height, resolution: '720p', fps: 30, mediaBlob: song, forceRealtime });
  return { size: r.blob.size, mime: r.mimeType, path: r.path, encoder: r.videoEncoder, audio: r.audioCodec, dur: r.durationSec, frameErrors: r.frameErrors, fallbackNotes: r.fallbackNotes ?? [] };
}

async function queued() {
  const { exportQueue } = await import('../utils/exportQueue/browserQueue');
  const qq = exportQueue();
  if (q.get('race') !== '1') {
    qq.start();
    await new Promise((r) => setTimeout(r, 3000));
  }
  const clicks: string[] = [];
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    clicks.push(`${this.download}|${this.href.slice(0, 5)}`);
    return orig.call(this);
  };
  const added = await qq.add([
    {
      snapshot: project,
      settings: { aspectRatio: '9:16', resolution: '720p', fps: 30, qualityPct: 75, videoBitrateBps: 6_000_000 },
      styleLabel: style,
      nameWithStyle: false,
      thumbnail: '',
      blobs: { media: song, backdropVideo: null, photos: {}, bgMedia: {} },
    },
  ]);
  const id = added[0]?.id;
  log(`added=${added.length} id=${id} owner=${qq.manager.isOwner()} runnerTab=${qq.getUi().isRunnerTab} memoryOnly=${qq.getUi().memoryOnly} jobs=${qq.manager.getState().jobs.map((j) => j.id + ':' + j.status).join(',')}`);
  const t0 = performance.now();
  for (;;) {
    const j = qq.manager.getState().jobs.find((x) => x.id === id);
    if (j && (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled')) {
      await new Promise((r) => setTimeout(r, 300));
      const jj = qq.manager.getState().jobs.find((x) => x.id === id);
      // open=1 used to try "Open video" (a new tab); removed 2026-12-24: every save stays in the page
      const openVideoError = 'removed';
      // link=1: make the https download link (needs the app server: scripts/export-check/server.ts)
      let link: unknown = 'skipped';
      if (q.get('link') === '1') {
        const l = await qq.makeDownloadLink(id);
        link = l;
        if (l.state === 'ready') {
          const r = await fetch(l.url);
          const b = await r.blob();
          link = { ...l, status: r.status, bytes: b.size, disposition: r.headers.get('content-disposition'), type: r.headers.get('content-type') };
        }
      }
      if (q.get('ui') === '1' && jj) {
        // the finished job's card, as the export screen shows it (for screenshots)
        const [{ createElement }, { createRoot }, { ExportJobCard }] = await Promise.all([
          import('react'),
          import('react-dom/client'),
          import('../components/exportQueue/ExportJobCard'),
        ]);
        document.documentElement.classList.add('dark');
        const host = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'));
        createRoot(host).render(createElement('ul', { style: { padding: 12, listStyle: 'none', background: 'var(--bg-app, #111)', minHeight: '100vh' } }, createElement(ExportJobCard, { job: jj })));
        await new Promise((r) => setTimeout(r, 500));
      }
      return {
        embedded: qq.isEmbedded(),
        openVideoError, link, status: jj?.status, error: jj?.error, result: jj?.result, downloaded: jj?.downloaded, clicks, ui: qq.getUi().toasts.map((t) => t.title + ': ' + t.body) };
    }
    if (performance.now() - t0 > 60_000) return { status: j?.status ?? 'missing', timeout: true, clicks, owner: qq.manager.isOwner(), runnerTab: qq.getUi().isRunnerTab, jobs: qq.manager.getState().jobs.map((x) => x.id + ':' + x.status + ':' + x.error) };
    await new Promise((r) => setTimeout(r, 250));
  }
}

void (async () => {
  log(`VideoEncoder=${typeof VideoEncoder} MediaRecorder=${typeof MediaRecorder} sandbox-iframe=${window.self !== window.top}`);
  for (const [name, fn] of [
    ['webcodecs', () => direct(false)],
    ['realtime', () => direct(true)],
    ['queue', () => queued()],
  ] as const) {
    if (q.get('only') && q.get('only') !== name) continue;
    try {
      out[name] = await fn();
    } catch (err) {
      out[name] = { error: String((err as Error)?.stack || err) };
    }
  }
  out.done = true;
})();
