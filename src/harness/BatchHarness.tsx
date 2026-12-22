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
import { batchQueue } from '../utils/batchImport/browserBatch';
import type { BatchRunner } from '../utils/batchImport/batchQueue';
import { PermanentBatchError } from '../utils/batchImport/queueModel';
import { applyStyles, copySettings } from '../utils/settingsCopy';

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

  useEffect(() => {
    if (view !== 'queue') return;
    localStorage.removeItem('starplaylist.batchQueue.v1');
    const q = batchQueue();
    q.setSettings({ concurrency: 4 });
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
      />
    </div>
  );
};
