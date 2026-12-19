import React, { useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Film, FileText, Loader2 } from 'lucide-react';
import type { ExportFormat, LyricProject, UserPreferences } from '../types/studio';
import {
  exportToEnhancedLRC,
  exportToJSON,
  exportToLRC,
  exportToSRT,
  exportToTXT,
  exportToVTT,
  formatTimecode,
} from '../utils/lyrics';
import { getExportDimensions, renderLyricFrame } from '../utils/canvasRenderer';
import { styleUsesVideoBackdrop } from '../utils/ilhamStyle';
import type { PreparedPhoto } from '../utils/photoBackdrop';

interface ExportViewProps {
  project: LyricProject;
  preferences: UserPreferences;
  audioElementRef: React.MutableRefObject<HTMLAudioElement | null>;
  backdropVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  backdropPhotosRef?: React.MutableRefObject<PreparedPhoto[]>;
  onPauseMainPlayback: () => void;
}

type VideoCodecChoice = 'auto' | 'vp9' | 'vp8' | 'mp4';

const FORMAT_OPTIONS: Array<{ id: ExportFormat; label: string; desc: string }> = [
  { id: 'webm', label: 'Video (WebM / MP4)', desc: 'High-bitrate GPU rendered video with audio' },
  { id: 'srt', label: 'SRT Subtitles', desc: 'YouTube, Premiere, DaVinci, CapCut' },
  { id: 'lrc', label: 'LRC Lyrics', desc: 'Standard line-synced lyric format' },
  { id: 'elrc', label: 'Enhanced LRC', desc: 'Word-level karaoke timestamps' },
  { id: 'vtt', label: 'WebVTT', desc: 'Web HTML5 caption tracks' },
  { id: 'txt', label: 'Plain Text', desc: 'Clean lyric sheet with sections' },
  { id: 'json', label: 'Project JSON', desc: 'Full structured word & line timing' },
];

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeFileSlug(title: string): string {
  return (title || 'cadence-track')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'cadence-track';
}

function pickSupportedRecorderMime(choice: VideoCodecChoice): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'webm' };
  const vp9 = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'];
  const vp8 = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm'];
  const mp4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=h264,aac', 'video/mp4'];

  const order =
    choice === 'mp4'
      ? [...mp4, ...vp9, ...vp8]
      : choice === 'vp8'
        ? [...vp8, ...vp9]
        : choice === 'vp9'
          ? [...vp9, ...vp8]
          : [...vp9, ...mp4, ...vp8];

  const found = order.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const ext = found.startsWith('video/mp4') ? 'mp4' : 'webm';
  return { mimeType: found, ext };
}

export const ExportView: React.FC<ExportViewProps> = ({
  project,
  preferences,
  audioElementRef,
  backdropVideoRef,
  backdropPhotosRef,
  onPauseMainPlayback,
}) => {
  const [format, setFormat] = useState<ExportFormat>('webm');
  const [resolution, setResolution] = useState<'720p' | '1080p'>(preferences.defaultExportResolution);
  const [fps, setFps] = useState<24 | 30 | 60>(preferences.defaultExportFps);
  const [codecChoice, setCodecChoice] = useState<VideoCodecChoice>('auto');
  const [isRendering, setIsRendering] = useState(false);
  const [renderPct, setRenderPct] = useState(0);
  const [renderTime, setRenderTime] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef(false);

  const mp4Supported = useMemo(() => {
    if (typeof MediaRecorder === 'undefined') return false;
    return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'].some((m) => MediaRecorder.isTypeSupported(m));
  }, []);

  const textOutput = useMemo(() => {
    switch (format) {
      case 'srt':
        return exportToSRT(project.lyrics, project.timingOffsetMs);
      case 'vtt':
        return exportToVTT(project.lyrics, project.timingOffsetMs);
      case 'lrc':
        return exportToLRC(project);
      case 'elrc':
        return exportToEnhancedLRC(project);
      case 'txt':
        return exportToTXT(project);
      case 'json':
        return exportToJSON(project);
      default:
        return '';
    }
  }, [format, project]);

  const handleTextDownload = () => {
    const mimeMap: Record<Exclude<ExportFormat, 'webm'>, string> = {
      srt: 'text/plain;charset=utf-8',
      lrc: 'text/plain;charset=utf-8',
      elrc: 'text/plain;charset=utf-8',
      vtt: 'text/vtt;charset=utf-8',
      txt: 'text/plain;charset=utf-8',
      json: 'application/json;charset=utf-8',
    };
    if (format === 'webm') return;
    const ext = format === 'elrc' ? 'lrc' : format;
    triggerDownload(new Blob([textOutput], { type: mimeMap[format] }), `${safeFileSlug(project.title)}.${ext}`);
  };

  const handleCopy = async () => {
    if (!textOutput) return;
    await navigator.clipboard.writeText(textOutput).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleVideoExport = async () => {
    setExportError(null);
    onPauseMainPlayback();

    if (typeof MediaRecorder === 'undefined') {
      setExportError('Your browser does not support video recording export. Please use Chrome, Edge, or Firefox.');
      return;
    }

    const { width, height } = getExportDimensions(project.aspectRatio, resolution);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      setExportError('Could not initialize offscreen rendering canvas.');
      return;
    }

    setIsRendering(true);
    setRenderPct(0);
    setRenderTime(0);
    cancelRef.current = false;

    const canvasStream = canvas.captureStream(fps);
    const videoTrack = canvasStream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
    const audioEl = audioElementRef.current;

    let audioCtx: AudioContext | null = null;
    let bufferSource: AudioBufferSourceNode | null = null;
    let fallbackExportAudio: HTMLAudioElement | null = null;
    let audioClockStartCtxTime = -1;

    if (audioEl?.src) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => undefined);
        }
        const destNode = audioCtx.createMediaStreamDestination();

        try {
          // Sample-locked decoded AudioBuffer export prevents <audio> buffer stalls/crackles
          const resp = await fetch(audioEl.src);
          const rawBuf = await resp.arrayBuffer();
          const decoded = await audioCtx.decodeAudioData(rawBuf);
          bufferSource = audioCtx.createBufferSource();
          bufferSource.buffer = decoded;
          bufferSource.connect(destNode);
        } catch {
          fallbackExportAudio = new Audio(audioEl.src);
          fallbackExportAudio.preload = 'auto';
          await new Promise<void>((resolve) => {
            if (!fallbackExportAudio) return resolve();
            fallbackExportAudio.oncanplay = () => resolve();
            fallbackExportAudio.onerror = () => resolve();
            setTimeout(resolve, 1500);
          });
          const srcNode = audioCtx.createMediaElementSource(fallbackExportAudio);
          srcNode.connect(destNode);
        }

        destNode.stream.getAudioTracks().forEach((track) => canvasStream.addTrack(track));
      } catch {
        // Proceed with video-only stream if browser restricts audio capture
      }
    }

    const { mimeType: selectedMime, ext } = pickSupportedRecorderMime(codecChoice);
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(canvasStream, {
      ...(selectedMime ? { mimeType: selectedMime } : {}),
      videoBitsPerSecond: resolution === '1080p' ? 12_000_000 : 6_500_000,
      audioBitsPerSecond: 160_000,
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: selectedMime || `video/${ext}` }));
      recorder.onerror = () => reject(new Error('Video encoder encountered an error.'));
    });

    if (typeof document !== 'undefined' && document.fonts?.load) {
      // Same condensed face as the live preview, so the export matches it frame for frame
      await Promise.allSettled([
        document.fonts.load('400 48px "Liberation Sans Narrow"'),
        document.fonts.load('700 48px "Liberation Sans Narrow"'),
        ...(project.style.customFontFamily ? [document.fonts.load(`400 48px "${project.style.customFontFamily}"`)] : []),
      ]);
    }

    const totalDur = Math.max(2, project.durationSec);
    const frameIntervalMs = Math.max(10, Math.round(1000 / fps));
    const startWall = performance.now();
    recorder.start(250);

    if (bufferSource && audioCtx) {
      audioClockStartCtxTime = audioCtx.currentTime;
      bufferSource.start(audioClockStartCtxTime);
    } else if (fallbackExportAudio) {
      fallbackExportAudio.currentTime = 0;
      await fallbackExportAudio.play().catch(() => undefined);
    }

    const bgVideo = backdropVideoRef.current;
    const usesVideoBackdrop = styleUsesVideoBackdrop(project.style) && Boolean(bgVideo?.src);
    if (usesVideoBackdrop && bgVideo) {
      bgVideo.currentTime = 0;
      await bgVideo.play().catch(() => undefined);
    }

    let timerId = 0;
    const renderLoop = () => {
      if (cancelRef.current) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }

      const elapsed =
        bufferSource && audioCtx && audioClockStartCtxTime >= 0
          ? audioCtx.currentTime - audioClockStartCtxTime
          : fallbackExportAudio && !fallbackExportAudio.paused
            ? fallbackExportAudio.currentTime
            : (performance.now() - startWall) / 1000;

      const clamped = Math.min(totalDur, Math.max(0, elapsed));

      renderLyricFrame({
        ctx,
        width,
        height,
        currentTimeSec: clamped,
        durationSec: totalDur,
        title: project.title,
        artist: project.artist,
        bpm: project.bpm,
        lyrics: project.lyrics,
        style: project.style,
        timingOffsetMs: project.timingOffsetMs,
        waveformPeaks: project.waveformPeaks,
        previewScale: 1,
        fastSample: false,
        renderQuality: 'export',
        backdropVideo: usesVideoBackdrop ? bgVideo : null,
        backdropPhotos: backdropPhotosRef?.current ?? null,
      });

      videoTrack?.requestFrame?.();

      setRenderTime(clamped);
      setRenderPct(Math.round((clamped / totalDur) * 100));

      if (clamped >= totalDur) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      timerId = window.setTimeout(renderLoop, frameIntervalMs);
    };

    timerId = window.setTimeout(renderLoop, 0);

    try {
      const outputBlob = await donePromise;
      window.clearTimeout(timerId);
      if (bufferSource) {
        try {
          bufferSource.stop();
        } catch {
          // already stopped
        }
      }
      if (fallbackExportAudio) fallbackExportAudio.pause();
      if (audioCtx) await audioCtx.close().catch(() => undefined);
      if (bgVideo) bgVideo.pause();
      if (!cancelRef.current && outputBlob.size > 0) {
        triggerDownload(outputBlob, `${safeFileSlug(project.title)}-${resolution}.${ext}`);
      }
    } catch (err) {
      window.clearTimeout(timerId);
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-8">
        <div className="pb-6 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Export</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {project.title} · {project.artist} · {formatTimecode(project.durationSec)} · {project.aspectRatio}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-6 items-start">
          {/* Format list */}
          <div className="space-y-1.5" role="listbox" aria-label="Export formats">
            {FORMAT_OPTIONS.map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => setFormat(opt.id)}
                  className={`w-full text-left px-3.5 py-3 rounded-lg border transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="text-xs font-semibold flex items-center gap-2">
                    {opt.id === 'webm' ? <Film className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {/* Format detail / action panel */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-5">
            {format === 'webm' ? (
              <>
                <div>
                  <h2 className="text-base font-semibold">High-Bitrate Studio Video Render</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                    Renders your Verse &amp; Big Words lyric video with full GPU Fractal Warp, auto-invert, black flash, watermark, bottom symbol, and sample-locked audio at up to 12 Mbps.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="export-res" className="text-xs text-[var(--text-secondary)] block">
                      Resolution
                    </label>
                    <select
                      id="export-res"
                      disabled={isRendering}
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="1080p">1080p Full HD (12 Mbps)</option>
                      <option value="720p">720p HD (6.5 Mbps)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="export-fps" className="text-xs text-[var(--text-secondary)] block">
                      Frame rate
                    </label>
                    <select
                      id="export-fps"
                      disabled={isRendering}
                      value={fps}
                      onChange={(e) => setFps(Number(e.target.value) as 24 | 30 | 60)}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value={24}>24 fps</option>
                      <option value={30}>30 fps</option>
                      <option value={60}>60 fps</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="export-codec" className="text-xs text-[var(--text-secondary)] block">
                      Video format
                    </label>
                    <select
                      id="export-codec"
                      disabled={isRendering}
                      value={codecChoice}
                      onChange={(e) => setCodecChoice(e.target.value as VideoCodecChoice)}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="auto">Auto Best</option>
                      <option value="vp9">WebM (VP9 Sharp)</option>
                      <option value="vp8">WebM (VP8 Fast)</option>
                      {mp4Supported && <option value="mp4">MP4 (H.264)</option>}
                    </select>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] space-y-1 tabular-nums">
                  <div>Output dimensions: {getExportDimensions(project.aspectRatio, resolution).width} × {getExportDimensions(project.aspectRatio, resolution).height} · {fps} fps</div>
                  <div>Video bitrate: {resolution === '1080p' ? '12.0 Mbps' : '6.5 Mbps'} · Audio: 160 kbps sample-locked</div>
                </div>

                {exportError && (
                  <div role="alert" className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]">
                    {exportError}
                  </div>
                )}

                {isRendering ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                        Rendering {formatTimecode(renderTime, true)} / {formatTimecode(project.durationSec, true)}
                      </span>
                      <span className="font-mono-time text-[var(--text-primary)]">{renderPct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--bg-surface-raised)] overflow-hidden">
                      <div className="h-full bg-[var(--accent)] transition-all duration-150" style={{ width: `${renderPct}%` }} />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        cancelRef.current = true;
                      }}
                      className="px-3.5 py-1.5 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Cancel render
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleVideoExport}
                    className="px-5 py-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 inline-flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    Render &amp; download video
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">
                      {FORMAT_OPTIONS.find((f) => f.id === format)?.label}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      {project.lyrics.length} timed lines ready to copy or download.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="px-3 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={handleTextDownload}
                      className="px-4 py-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium hover:opacity-90 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  </div>
                </div>

                <pre className="p-4 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs font-mono-time text-[var(--text-secondary)] overflow-auto max-h-[380px] whitespace-pre-wrap studio-scroll">
                  {textOutput || 'No lyrics in this project yet.'}
                </pre>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
