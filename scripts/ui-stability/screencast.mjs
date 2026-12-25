// CDP screencast recorder: frames come with the browser's own timestamps, so the movie keeps real
// timing even when a slow (software-GPU) machine delivers frames late. Writes an mp4 via ffmpeg.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function startScreencast(page, { maxWidth = 1280, maxHeight = 1280 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ data: f.data, t: f.metadata.timestamp });
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId });
    } catch {
      /* closed */
    }
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth, maxHeight, everyNthFrame: 1 });
  return {
    async stop(outMp4, { fps = 30 } = {}) {
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      const dir = fs.mkdtempSync('/tmp/screencast-');
      const lines = [];
      frames.forEach((f, i) => {
        const p = path.join(dir, `${String(i).padStart(5, '0')}.jpg`);
        fs.writeFileSync(p, Buffer.from(f.data, 'base64'));
        const next = frames[i + 1];
        const dur = next ? Math.max(0.001, next.t - f.t) : 0.5;
        lines.push(`file '${p}'`, `duration ${dur.toFixed(4)}`);
      });
      if (frames.length) lines.push(`file '${path.join(dir, `${String(frames.length - 1).padStart(5, '0')}.jpg`)}'`);
      fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'));
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`, '-c:v', 'libx264', '-crf', '23', outMp4]);
      fs.rmSync(dir, { recursive: true, force: true });
      return frames.length;
    },
  };
}

/**
 * Screenshot-loop recorder: back-to-back page screenshots with wall-clock timestamps. Slower (a few
 * frames a second) but each frame is what the compositor actually shows, dropped tiles included,
 * which the CDP screencast can paper over.
 */
export function startShotLoop(page, { scale = 'css' } = {}) {
  const frames = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      try {
        const buf = await page.screenshot({ scale, type: 'jpeg', quality: 80 });
        frames.push({ data: buf, t: Date.now() / 1000 });
      } catch {
        break;
      }
    }
  })();
  return {
    async stop(outMp4, { fps = 30 } = {}) {
      running = false;
      await loop;
      const dir = fs.mkdtempSync('/tmp/shots-');
      const lines = [];
      frames.forEach((f, i) => {
        const p = path.join(dir, `${String(i).padStart(5, '0')}.jpg`);
        fs.writeFileSync(p, f.data);
        const next = frames[i + 1];
        lines.push(`file '${p}'`, `duration ${(next ? Math.max(0.001, next.t - f.t) : 0.3).toFixed(4)}`);
      });
      if (frames.length) lines.push(`file '${path.join(dir, `${String(frames.length - 1).padStart(5, '0')}.jpg`)}'`);
      fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'));
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`, '-c:v', 'libx264', '-crf', '23', outMp4]);
      fs.rmSync(dir, { recursive: true, force: true });
      return frames.length;
    },
  };
}
