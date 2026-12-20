import { buildVideoSampleTimestamps } from './videoLyricsDetect';

export interface VideoContactSheet {
  /** Timestamp range covered by the tiles in this sheet. */
  startSec: number;
  endSec: number;
  /** Exact timestamps of each tile in reading order (left-to-right, top-to-bottom). */
  times: number[];
  /** Compact JPEG data URL (2×2 collage labeled with timestamps). */
  dataUrl: string;
}

function waitForEvent(el: HTMLVideoElement, event: string, timeoutMs = 2500): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Video ${event} timed out`));
    }, timeoutMs);
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Video failed to decode'));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      el.removeEventListener(event, onOk);
      el.removeEventListener('error', onErr);
    };
    el.addEventListener(event, onOk, { once: true });
    el.addEventListener('error', onErr, { once: true });
  });
}

function formatStamp(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

/**
 * Samples evenly spaced frames from a video file in the browser and packs them into compact
 * 2×2 JPEG contact sheets with clear timestamp badges on each tile.
 *
 * Sending ~6 contact sheets (24 frames) takes < 0.7 MB total and gives Gemini Vision sharp,
 * chronologically labeled frames to detect & read burned-in lyrics with minimal latency.
 * Never throws on unsupported video codecs — returns `[]` cleanly so audio sync continues.
 */
export async function extractVideoContactSheets(
  file: File,
  options?: { maxFrames?: number; signal?: AbortSignal; onProgress?: (pct: number) => void }
): Promise<VideoContactSheet[]> {
  if (typeof document === 'undefined' || !file) return [];

  const maxFrames = options?.maxFrames ?? 24;
  const signal = options?.signal;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;

  const sheets: VideoContactSheet[] = [];

  try {
    await waitForEvent(video, 'loadedmetadata', 5000);
    if (signal?.aborted) return [];

    const duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0.4) return [];

    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;
    if (srcW <= 0 || srcH <= 0) return [];

    const timestamps = buildVideoSampleTimestamps(duration, maxFrames);
    if (timestamps.length === 0) return [];

    // Keep each tile crisp enough for small lyric text while staying compact for upload
    const tileW = 480;
    const tileH = Math.max(200, Math.min(600, Math.round((srcH / srcW) * tileW)));
    const cols = 2;
    const rows = 2;
    const perSheet = cols * rows;

    const canvas = document.createElement('canvas');
    canvas.width = tileW * cols;
    canvas.height = tileH * rows;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return [];

    let capturedInSheet = 0;
    let sheetTimes: number[] = [];

    const flushSheet = () => {
      if (capturedInSheet === 0 || sheetTimes.length === 0) return;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      sheets.push({
        startSec: sheetTimes[0],
        endSec: sheetTimes[sheetTimes.length - 1],
        times: [...sheetTimes],
        dataUrl,
      });
      capturedInSheet = 0;
      sheetTimes = [];
    };

    for (let i = 0; i < timestamps.length; i++) {
      if (signal?.aborted) return [];
      const t = timestamps[i];

      try {
        video.currentTime = Math.max(0, Math.min(duration - 0.05, t));
        await waitForEvent(video, 'seeked', 2200);
      } catch {
        // Skip stubborn frames rather than aborting the whole scan
        continue;
      }

      if (capturedInSheet === 0) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      const col = capturedInSheet % cols;
      const row = Math.floor(capturedInSheet / cols);
      const dx = col * tileW;
      const dy = row * tileH;

      ctx.drawImage(video, dx, dy, tileW, tileH);

      // Subtle high-contrast timestamp badge in top-left corner of each tile
      const label = `${formatStamp(t)} (${t.toFixed(1)}s)`;
      ctx.font = 'bold 14px monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(dx + 6, dy + 6, tw + 12, 22);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, dx + 12, dy + 22);

      // Thin tile divider border so the vision model never blends neighboring captions
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 2;
      ctx.strokeRect(dx + 1, dy + 1, tileW - 2, tileH - 2);

      sheetTimes.push(t);
      capturedInSheet += 1;

      if (capturedInSheet >= perSheet) {
        flushSheet();
      }
      options?.onProgress?.(Math.round(((i + 1) / timestamps.length) * 100));
    }

    flushSheet();
    return sheets;
  } catch {
    return [];
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      /* ignore cleanup errors */
    }
    URL.revokeObjectURL(url);
  }
}
