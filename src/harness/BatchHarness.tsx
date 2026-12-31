/**
 * DEV-ONLY harness (`vite --mode harness`, /?harness=batch&view=queue|recent): the batch upload
 * queue and Recent / History with local demo data and a mocked AI runner (no keys, no network), so
 * they can be screenshotted on a phone-sized screen. Never in production builds.
 */
import React, { useEffect, useState } from 'react';
import type { LyricAnimationStyle, LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { switchProjectStyle } from '../utils/styleSettings';
import { BatchUploadView } from '../components/batch/BatchUploadView';
import { RecentHistorySection } from '../components/RecentHistorySection';
import { ImportModal } from '../components/ImportModal';
import { attachBatchApp, batchQueue } from '../utils/batchImport/browserBatch';
import { DEFAULT_SONG_PROVIDER_PREFS } from '../utils/songProviders';
import type { BatchRunner } from '../utils/batchImport/batchQueue';
import { PermanentBatchError } from '../utils/batchImport/queueModel';
import { applyStyles, copySettings } from '../utils/settingsCopy';
import { audioKey } from '../utils/audioKey';
import { clearAudioHistory, rememberAudioUpload } from '../utils/audioHistory';

const DAY = 86_400_000;

function demo(id: string, title: string, artist: string, style: LyricAnimationStyle, ageDays: number): LyricProject {
  const base = switchProjectStyle({ ...createDemoProject('harness'), id, title, artist, sourceType: 'audio' as const }, style);
  const t = Date.now() - ageDays * DAY;
  return { ...base, durationSec: 30 + ((id.length * 13) % 40), createdAt: t, updatedAt: t + 3_600_000 };
}

function thumb(hue: number): string {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 120;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 120, 120);
  gr.addColorStop(0, `hsl(${hue} 70% 45%)`);
  gr.addColorStop(1, `hsl(${(hue + 60) % 360} 70% 18%)`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 120, 120);
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.font = 'bold 20px sans-serif';
  g.fillText('♪', 50, 68);
  return c.toDataURL('image/jpeg', 0.7);
}

const FILES: Array<[string, string]> = [
  ['midnight rain (sped up).mp3', 'done'],
  ['cruel summer nightcore.mp4', 'done'],
  ['about you - slowed.mp3', 'transcribing'],
  ['espresso sped up.mp4', 'retry'],
  ['die with a smile.m4a', 'syncing'],
  ['notes.txt', 'fail'],
  ['apt. (sped up).mp4', 'extracting'],
  ['birds of a feather.wav', 'extracting'],
  ['good luck babe.mp3', 'queued'],
  ['taste (sped up).mp3', 'queued'],
];

export const BatchHarness: React.FC = () => {
  const view = new URLSearchParams(location.search).get('view') || 'queue';
  const [projects, setProjects] = useState<LyricProject[]>(() => [
    demo('p_a', 'Midnight Rain (Sped Up)', 'Taylor Swift', 'ourplaylist-v2', 0.1),
    demo('p_b', 'Cruel Summer (Nightcore)', 'Taylor Swift', 'riri-v1', 0.2),
    demo('p_c', 'Espresso', 'Sabrina Carpenter', 'kinetic-flip', 2),
    demo('p_d', 'Die With A Smile', 'Lady Gaga, Bruno Mars', 'evxlyrics-v1', 5.5),
    demo('p_e', 'About You', 'The 1975', 'primo-v1', 9),
    demo('p_f', 'Good Luck, Babe!', 'Chappell Roan', 'ourplaylist-v1', 15),
    demo('p_g', 'Apple', 'Charli xcx', 'thunderclouds-v2', 41),
    demo('p_h', 'Pink Pony Club', 'Chappell Roan', 'riri-v3', 47),
  ]);

  // view=stress: an empty queue with a mocked AI (each song ~1.2 s of progress ticks, every 7th
  // fails once then works); the test picks up to 55 files. window.__batchStats counts how many
  // ran at once and how many times each item was started / saved.
  useEffect(() => {
    if (view !== 'stress') return;
    localStorage.removeItem('starplaylist.batchQueue.v1');
    const q = batchQueue();
    const stats = { maxRunning: 0, running: 0, starts: {} as Record<string, number>, saved: {} as Record<string, number> };
    (window as unknown as { __batchStats: typeof stats }).__batchStats = stats;
    const runner: BatchRunner = (item, _file, ctx) =>
      new Promise((resolve, reject) => {
        stats.starts[item.id] = (stats.starts[item.id] || 0) + 1;
        stats.running++;
        stats.maxRunning = Math.max(stats.maxRunning, stats.running);
        let p = 0;
        const n = Number(item.id.replace(/\D+/g, '').slice(-3)) || 0;
        const failOnce = n % 7 === 0 && stats.starts[item.id] === 1;
        const timer = setInterval(() => {
          p += 8;
          ctx.report({ status: p < 30 ? 'extracting' : p < 70 ? 'transcribing' : 'syncing', progress: p, stage: `Working ${p}%` });
          if (p >= 96 || ctx.signal.aborted) {
            clearInterval(timer);
            stats.running--;
            if (ctx.signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
            if (failOnce) return reject(new Error('The AI is busy right now. It will try again in a moment.'));
            stats.saved[item.id] = (stats.saved[item.id] || 0) + 1;
            resolve({ projectId: `proj_b_${item.id}`, title: item.fileName, artist: 'Test', lineCount: 12, wordCount: 60, durationSec: 30 });
          }
        }, 100);
      });
    q.setSettings({ concurrency: 3, baseDelayMs: 300, maxDelayMs: 1000 });
    q.attach(runner);
  }, [view]);

  // view=e2e: the REAL pipeline (audio / video decode, chunking, retries) with the app's save
  // handler replaced; the test answers /api/* with mocked AI. window.__saved lists saved projects.
  useEffect(() => {
    if (view !== 'e2e') return;
    localStorage.removeItem('starplaylist.batchQueue.v1');
    const saved: Array<{ id: string; title: string; lines: number; firstStart: number; media: number }> = [];
    (window as unknown as { __saved: typeof saved }).__saved = saved;
    const demoStyle = createDemoProject('harness');
    attachBatchApp({
      ownerId: 'harness',
      defaults: () => ({ style: demoStyle.style, aspectRatio: demoStyle.aspectRatio, timingOffsetMs: 0 }),
      providerPrefs: () => DEFAULT_SONG_PROVIDER_PREFS,
      apiKeyStatus: () => null,
      findProject: () => undefined,
      saveProject: async (project, media) => {
        saved.push({ id: project.id, title: project.title, lines: project.lyrics.length, firstStart: project.lyrics[0]?.start ?? -1, media: media.size });
      },
    });
    batchQueue().setSettings({ concurrency: 3, baseDelayMs: 500, maxDelayMs: 2000 });
  }, [view]);

  // view=dup-batch / view=dup-import: the audio history already holds "midnight rain (sped up).mp3"
  // (2,400,000 zero bytes), so picking those same bytes again is rejected with a clear-history action.
  useEffect(() => {
    if (view !== 'dup-batch' && view !== 'dup-import') return;
    const owner = view === 'dup-batch' ? 'local' : 'harness';
    localStorage.removeItem('starplaylist.batchQueue.v1');
    clearAudioHistory(owner, undefined, 0);
    const seed = new File([new Uint8Array(2_400_000)], 'midnight rain (sped up).mp3', { type: 'audio/mpeg' });
    void audioKey(seed).then((key) => {
      rememberAudioUpload(owner, {
        key,
        name: seed.name,
        title: 'Midnight Rain (Sped Up)',
        projectId: 'p_a',
      });
      (window as unknown as { __audioDupSeed: { owner: string; key: string; size: number } }).__audioDupSeed = {
        owner,
        key,
        size: seed.size,
      };
    });
  }, [view]);

  useEffect(() => {
    if (view !== 'queue') return;
    localStorage.removeItem('starplaylist.batchQueue.v1');
    const q = batchQueue();
    q.setSettings({ concurrency: 3 });
    const plan = new Map<string, string>();
    const runner: BatchRunner = (item, _file, ctx) =>
      new Promise((resolve, reject) => {
        const kind = plan.get(item.fileName) || 'queued';
        if (kind === 'done') {
          ctx.report({ status: 'syncing', progress: 90 });
          setTimeout(() => resolve({ projectId: item.fileName.startsWith('midnight') ? 'p_a' : 'p_b', title: item.fileName.startsWith('midnight') ? 'Midnight Rain (Sped Up)' : 'Cruel Summer (Nightcore)', artist: 'Taylor Swift', lineCount: 14, wordCount: 61, durationSec: 41 }), 50);
        } else if (kind === 'retry') {
          ctx.report({ status: 'transcribing', progress: 30 });
          setTimeout(() => reject(new Error('AI transcription failed (HTTP 503): the model is overloaded. Please try again.')), 80);
        } else if (kind === 'fail') {
          setTimeout(() => reject(new PermanentBatchError('Unsupported file format: notes.txt is not an audio or video file.')), 60);
        } else if (kind === 'transcribing') {
          ctx.report({ status: 'transcribing', progress: 46, stage: 'Verified: The 1975 – About You. Transcribing vocals…' });
        } else if (kind === 'syncing') {
          ctx.report({ status: 'syncing', progress: 78, stage: 'Deep sync: listening with every model…' });
        } else {
          ctx.report({ status: 'extracting', progress: 12, stage: 'Extracting audio & vocal-band onsets' });
        }
      });
    const files = FILES.map(([name, kind]) => {
      plan.set(name, kind);
      return new File([new Uint8Array(2_400_000 + name.length * 91_000)], name, { type: name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg' });
    });
    void q.add(files, { syncEffort: 'powerful' }).then((items) => {
      items.forEach((it, k) => {
        if (it.kind === 'video') q.patchDisplay(it.id, { thumb: thumb(k * 47) });
      });
      q.updateOptions(items[9].id, { styleId: 'ourplaylist-v2', existingLyrics: 'i can taste it\n…' });
      q.pause(items[8].id);
      q.attach(runner);
    });
  }, [view]);

  if (view === 'recent' || view === 'history') {
    return (
      <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)] p-3">
        <RecentHistorySection
          projects={projects}
          activeProjectId="p_a"
          storedMediaIds={new Set(['p_a', 'p_b', 'p_c'])}
          publishingProjectId={null}
          nowMs={Date.now()}
          batchLine="Batch upload: 2 of 10 done · 4 working"
          onOpenProject={() => undefined}
          onDuplicateProject={() => undefined}
          onDeleteProject={(id) => setProjects((l) => l.filter((p) => p.id !== id))}
          onPublishProjectToPublic={() => undefined}
          onPublishBundle={() => undefined}
          onImportBundle={() => undefined}
          onNewImport={() => undefined}
          onOpenBatch={() => undefined}
          onClearAudioHistory={() => clearAudioHistory('harness')}
        />
      </div>
    );
  }
  if (view === 'dup-import') {
    return (
      <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <ImportModal
          open
          onClose={() => undefined}
          defaultStyle={projects[0].style}
          defaultAspectRatio={projects[0].aspectRatio}
          defaultTimingOffsetMs={0}
          ownerId="harness"
          onProjectCreated={async () => undefined}
          onBatchFiles={() => undefined}
          onClearAudioHistory={() => clearAudioHistory('harness')}
        />
      </div>
    );
  }
  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <BatchUploadView
        projects={projects}
        defaultSyncEffort="powerful"
        onOpenProject={() => undefined}
        onApplyStyles={(choice) => setProjects((l) => applyStyles(l, choice, Date.now()))}
        onCopySettings={(from, to, groups) =>
          setProjects((l) => {
            const src = l.find((p) => p.id === from);
            return src ? l.map((p) => (to.includes(p.id) ? copySettings(src, p, groups) : p)) : l;
          })
        }
        onExportProjects={() => undefined}
        onPublishBundle={() => undefined}
        onGoToProjects={() => undefined}
        onClearAudioHistory={() => clearAudioHistory('local')}
      />
    </div>
  );
};
