/**
 * On-device Whisper (2026-12-23, the user: "add some local models that's unlimited"). Runs in a
 * Web Worker with transformers.js: no key, no quota, nothing leaves the device. The model (about
 * 80 MB) downloads once and the browser keeps it cached.
 */
// Loaded from the jsDelivr CDN at run time instead of npm: the npm package drags in onnxruntime-node
// (~380 MB with its native binaries), which pushed the AI Studio production build past its 250 MB
// publishing limit. The browser only ever needed the web build, and it caches the file after first use.
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
type TransformersLib = { pipeline: (...args: any[]) => Promise<any>; env: { allowLocalModels: boolean } };
let libPromise: Promise<TransformersLib> | null = null;
function lib(): Promise<TransformersLib> {
  if (!libPromise) {
    libPromise = (import(/* @vite-ignore */ TRANSFORMERS_URL) as Promise<TransformersLib>).then((m) => {
      m.env.allowLocalModels = false;
      return m;
    });
    libPromise.catch(() => { libPromise = null; });
  }
  return libPromise;
}

type Msg = { id: number; audio: Float32Array; language?: string; model?: string };

let asr: ((audio: Float32Array, opts: Record<string, unknown>) => Promise<unknown>) | null = null;
let loadedModel = '';

async function load(model: string, post: (m: unknown) => void) {
  if (asr && loadedModel === model) return asr;
  const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  let lastPct = -1;
  let lastProgressAt = 0;
  const { pipeline } = await lib();
  const make = (device: 'webgpu' | 'wasm') =>
    pipeline('automatic-speech-recognition', model, {
      device,
      // the big Whispers (picked in the AI tab) are too heavy at fp32: 4-bit weights
      dtype: /large|medium/.test(model) ? 'q4' : device === 'webgpu' ? 'fp32' : 'q8',
      progress_callback: (p: { status?: string; progress?: number; file?: string }) => {
        if (p.status !== 'progress' || typeof p.progress !== 'number') return;
        const pct = Math.max(0, Math.min(100, Math.round(p.progress)));
        const now = Date.now();
        if (pct === lastPct) return;
        if (pct < 100 && now - lastProgressAt < 150) return;
        lastPct = pct;
        lastProgressAt = now;
        post({ type: 'progress', stage: 'download', pct });
      },
    });
  let p: unknown;
  try {
    p = await make(hasGpu ? 'webgpu' : 'wasm');
  } catch {
    p = await make('wasm');
  }
  asr = p as typeof asr;
  loadedModel = model;
  return asr!;
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { id, audio, language, model } = e.data;
  const post = (m: unknown) => (self as unknown as Worker).postMessage({ id, ...(m as object) });
  try {
    const run = await load(model || 'onnx-community/whisper-base_timestamped', post);
    post({ type: 'progress', stage: 'listening', pct: 0 });
    const out = (await run(audio, {
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
      ...(language ? { language } : {}),
      task: 'transcribe',
    })) as { text?: string; chunks?: Array<{ text: string; timestamp: [number, number | null] }> };
    post({ type: 'done', text: out.text || '', chunks: out.chunks || [] });
  } catch (err) {
    post({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
