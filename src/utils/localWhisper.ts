/**
 * Client for the on-device Whisper worker: free, unlimited, no key (2026-12-23). One model, one
 * job at a time (phones have little memory), shared by every song.
 */
import { transcriptToParsed, type ModelTranscript } from './transcriptionModels';
import { dropHallucinatedWords, isHallucinationText } from './whisperHallucination';
import type { LocalWhisperSize } from './songProviders';

export const LOCAL_WHISPER_MODEL = 'onnx-community/whisper-base_timestamped';

type Dtype = string | Record<string, string>;

/**
 * On-device sizes (2026-12-25, the user: "let me choose the local model"). All are onnx-community
 * *_timestamped builds (word timestamps through cross-attention). Sizes are the download for this
 * device's path: WebGPU (fp16 encoder + q4 decoder for the big ones) or WASM (8-bit), from the
 * Hugging Face file list; the browser caches it after the first download.
 */
export const LOCAL_WHISPER_OPTIONS: Record<LocalWhisperSize, { repo: string; label: string; webgpuMB: number; wasmMB: number; webgpu: Dtype; wasm: Dtype; heavy: boolean }> = {
  tiny: { repo: 'onnx-community/whisper-tiny_timestamped', label: 'Whisper tiny (fastest, least accurate)', webgpuMB: 152, wasmMB: 41, webgpu: 'fp32', wasm: 'q8', heavy: false },
  base: { repo: 'onnx-community/whisper-base_timestamped', label: 'Whisper base (default)', webgpuMB: 290, wasmMB: 77, webgpu: 'fp32', wasm: 'q8', heavy: false },
  small: { repo: 'onnx-community/whisper-small_timestamped', label: 'Whisper small (better words)', webgpuMB: 410, wasmMB: 250, webgpu: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, wasm: 'q8', heavy: false },
  medium: { repo: 'onnx-community/whisper-medium_timestamped', label: 'Whisper medium (computers only)', webgpuMB: 1085, wasmMB: 990, webgpu: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, wasm: 'q8', heavy: true },
  'large-v3-turbo': { repo: 'onnx-community/whisper-large-v3-turbo_timestamped', label: 'Whisper large-v3-turbo (best, computers with WebGPU)', webgpuMB: 1610, wasmMB: 1085, webgpu: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, wasm: 'q8', heavy: true },
};

/** A phone / low-memory device (the big models can crash its tab). */
export function isLowMemoryDevice(nav: { deviceMemory?: number; userAgent?: string } | undefined = typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number; userAgent?: string }) : undefined): boolean {
  if (!nav) return false;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 6) return true;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '');
}

/** One line for Settings: how big the download is here and whether it suits this device. */
export function describeLocalModel(size: LocalWhisperSize, opts: { webgpu: boolean; lowMemory: boolean }): string {
  const o = LOCAL_WHISPER_OPTIONS[size] || LOCAL_WHISPER_OPTIONS.base;
  const mb = opts.webgpu ? o.webgpuMB : o.wasmMB;
  const dl = mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`;
  const warn = o.heavy && opts.lowMemory ? ' Too big for most phones: it can run out of memory and reload the page.' : o.heavy && !opts.webgpu ? ' Without WebGPU this one is slow (minutes per song).' : '';
  return `Downloads about ${dl} once (${opts.webgpu ? 'WebGPU' : 'WASM'}), then works offline.${warn}`;
}

/** The size picked on this device (Settings), base when none. */
function pickedLocalSize(): LocalWhisperSize {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('starplaylist_song_providers_v1') : null;
    const v = raw ? (JSON.parse(raw) as { localModel?: string }).localModel : '';
    return v && v in LOCAL_WHISPER_OPTIONS ? (v as LocalWhisperSize) : 'base';
  } catch {
    return 'base';
  }
}

/** Word chunks from transformers.js → the app's common transcript. Pure (tested). */
export function chunksToTranscript(chunks: ReadonlyArray<{ text: string; timestamp: [number, number | null] }>, offsetSec = 0, text = ''): ModelTranscript {
  const words = [] as ModelTranscript['words'];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const w = String(c.text || '').trim();
    if (!w) continue;
    const s = Number(c.timestamp?.[0]);
    if (!Number.isFinite(s)) continue;
    let en = Number(c.timestamp?.[1]);
    if (!Number.isFinite(en) || en <= s) {
      const next = chunks.slice(i + 1).find((x) => String(x.text || '').trim());
      en = Number(next?.timestamp?.[0]);
    }
    if (!Number.isFinite(en) || en <= s) en = s + 0.35;
    words.push({ text: w, start: s + offsetSec, end: en + offsetSec });
  }
  const kept = dropHallucinatedWords(words);
  return { model: 'local-whisper', text: kept.map((w) => w.text).join(' ') || (isHallucinationText(text) ? '' : text.trim()), words: kept, segments: [] };
}

/** 16 kHz mono samples of [startSec, endSec) of a decoded song. */
export async function to16kMono(buf: AudioBuffer, startSec: number, endSec: number): Promise<Float32Array> {
  const len = Math.max(1, Math.round((endSec - startSec) * 16000));
  const Ctx = (globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext }).OfflineAudioContext;
  const ctx = new Ctx(1, len, 16000);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(0, Math.max(0, startSec), Math.max(0.01, endSec - startSec));
  const out = await ctx.startRendering();
  return out.getChannelData(0).slice();
}

let worker: Worker | null = null;
let seq = 0;
let chain: Promise<unknown> = Promise.resolve();

function getWorker(): Worker {
  if (!worker) worker = new Worker(new URL('../workers/localWhisper.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

export function localWhisperSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OfflineAudioContext !== 'undefined' && typeof WebAssembly !== 'undefined';
}

/** Transcribes one stretch of the song on this device; times are seconds from `startSec` (like a server part). */
export function transcribeLocally(params: {
  audioBuffer: AudioBuffer;
  startSec: number;
  endSec: number;
  language?: string;
  officialLyrics?: string;
  title?: string;
  artist?: string;
  signal?: AbortSignal;
  onProgress?: (label: string) => void;
  /** On-device size; default the one picked in Settings (base when none). */
  size?: LocalWhisperSize;
}): Promise<ReturnType<typeof transcriptToParsed>> {
  const job = chain.then(async () => {
    if (params.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const audio = await to16kMono(params.audioBuffer, params.startSec, params.endSec);
    const opt = LOCAL_WHISPER_OPTIONS[params.size || pickedLocalSize()] || LOCAL_WHISPER_OPTIONS.base;
    const w = getWorker();
    const id = ++seq;
    const res = await new Promise<{ text: string; chunks: Array<{ text: string; timestamp: [number, number | null] }> }>((resolve, reject) => {
      const onAbort = () => {
        w.removeEventListener('message', onMsg);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      let lastLabel = '';
      let lastEmitAt = 0;
      const onMsg = (e: MessageEvent) => {
        const d = e.data as { id: number; type: string; stage?: string; pct?: number; error?: string; text?: string; chunks?: [] };
        if (d.id !== id) return;
        if (d.type === 'progress') {
          const pct = Math.max(0, Math.min(100, Math.round(d.pct ?? 0)));
          const label = d.stage === 'download' ? `Downloading the on-device model (${opt.label.replace(/ \(.*$/, '')})… ${pct}%` : 'Listening on this device…';
          const now = Date.now();
          if (label === lastLabel) return;
          if (d.stage === 'download' && pct < 100 && now - lastEmitAt < 150) return;
          lastLabel = label;
          lastEmitAt = now;
          params.onProgress?.(label);
          return;
        }
        w.removeEventListener('message', onMsg);
        params.signal?.removeEventListener('abort', onAbort);
        if (d.type === 'done') resolve({ text: d.text || '', chunks: d.chunks || [] });
        else reject(new Error(`On-device Whisper failed: ${d.error || 'unknown error'}`));
      };
      w.addEventListener('message', onMsg);
      params.signal?.addEventListener('abort', onAbort, { once: true });
      const lang = (params.language || '').trim().slice(0, 2).toLowerCase();
      w.postMessage({ id, audio, language: /^[a-z]{2}$/.test(lang) ? lang : undefined, model: opt.repo, dtype: { webgpu: opt.webgpu, wasm: opt.wasm } }, [audio.buffer]);
    });
    const t = chunksToTranscript(res.chunks, 0, res.text);
    if (!t.words.length) throw new Error('On-device Whisper heard no sung words.');
    return transcriptToParsed(t, { officialLyrics: params.officialLyrics, title: params.title, artist: params.artist });
  });
  chain = job.catch(() => undefined);
  return job;
}
