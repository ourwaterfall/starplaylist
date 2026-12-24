/**
 * Main-thread client for the on-device model workers (2026-12-24). The workers (and the model
 * runtimes they load from jsDelivr) only start when the AI tab is used.
 */
import type { DeviceInfo, ModelRuntime, WebLlmRecord } from './modelCatalog';

type Ev = { id: number; type: string; [k: string]: unknown };
const TERMINAL = new Set(['loaded', 'done', 'catalog', 'cached', 'deleted', 'ok', 'error']);

function makeChannel(factory: () => Worker) {
  let worker: Worker | null = null;
  let seq = 0;
  const get = () => (worker ||= factory());
  function request(msg: Record<string, unknown>, onEvent?: (e: Ev) => void): Promise<Ev> {
    const w = get();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const onMsg = (e: MessageEvent) => {
        const d = e.data as Ev;
        if (d.id !== id) return;
        if (!TERMINAL.has(d.type)) {
          onEvent?.(d);
          return;
        }
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        if (d.type === 'error') reject(new Error(String(d.error || 'failed')));
        else resolve(d);
      };
      const onErr = (e: ErrorEvent) => {
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        reject(new Error(e.message || 'The on-device AI worker crashed (the device may be out of memory).'));
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      w.postMessage({ ...msg, id });
    });
  }
  function terminate() {
    worker?.terminate();
    worker = null;
  }
  return { request, terminate };
}

const llm = makeChannel(() => new Worker(new URL('../../workers/localLlm.worker.ts', import.meta.url), { type: 'module' }));
const image = makeChannel(() => new Worker(new URL('../../workers/localImage.worker.ts', import.meta.url), { type: 'module' }));

export type LoadProgress = { pct: number; text: string };
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export async function fetchWebLlmCatalog(): Promise<WebLlmRecord[]> {
  const r = await llm.request({ type: 'catalog' });
  return (r.list as WebLlmRecord[]) || [];
}

export async function setCustomWebLlmModels(records: Array<{ model: string; model_id: string; model_lib: string; vram_required_MB?: number }>): Promise<void> {
  await llm.request({ type: 'custom', records });
}

export async function loadModel(runtime: ModelRuntime, modelId: string, onProgress?: (p: LoadProgress) => void, contextWindow?: number): Promise<void> {
  await llm.request({ type: 'load', runtime, modelId, contextWindow }, (e) => {
    if (e.type === 'progress') onProgress?.({ pct: Number(e.pct) || 0, text: String(e.text || '') });
  });
}

export async function chatStream(messages: ChatMessage[], opts: { temperature: number; maxTokens: number; onToken?: (delta: string) => void }): Promise<string> {
  const r = await llm.request({ type: 'chat', messages, temperature: opts.temperature, maxTokens: opts.maxTokens }, (e) => {
    if (e.type === 'token') opts.onToken?.(String(e.delta || ''));
  });
  return String(r.text || '');
}

export async function abortChat(): Promise<void> {
  await llm.request({ type: 'abort' }).catch(() => undefined);
}

export async function cachedModels(items: Array<{ runtime: ModelRuntime; modelId: string }>): Promise<Record<string, boolean>> {
  if (!items.length) return {};
  const r = await llm.request({ type: 'cached', items });
  return (r.cached as Record<string, boolean>) || {};
}

export async function deleteModel(runtime: ModelRuntime, modelId: string): Promise<void> {
  await llm.request({ type: 'delete', runtime, modelId });
}

export async function unloadModel(): Promise<void> {
  await llm.request({ type: 'unload' }).catch(() => undefined);
}

/** Restarts the worker (frees all GPU memory, e.g. after an out-of-memory crash). */
export function resetLlmWorker(): void {
  llm.terminate();
}

export async function generateImage(prompt: string, onProgress?: (p: LoadProgress) => void): Promise<Blob> {
  const r = await image.request({ type: 'generate', prompt }, (e) => {
    if (e.type === 'progress') onProgress?.({ pct: Number(e.pct) || 0, text: String(e.text || '') });
  });
  image.terminate(); // frees the ~3 GB the image model holds on the GPU
  return r.blob as Blob;
}

export async function deleteImageModel(): Promise<void> {
  await image.request({ type: 'delete' });
  image.terminate();
}

/** What this browser offers the local models. */
export async function detectDevice(): Promise<DeviceInfo> {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    gpu?: { requestAdapter: (o?: unknown) => Promise<{ features: Set<string>; limits?: { maxBufferSize?: number } } | null> };
    userAgentData?: { mobile?: boolean };
  };
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(nav.userAgent || '');
  let webgpu = false;
  let shaderF16 = false;
  let maxBufferMB: number | null = null;
  try {
    const a = await nav.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (a) {
      webgpu = true;
      shaderF16 = a.features.has('shader-f16');
      maxBufferMB = a.limits?.maxBufferSize ? Math.round(a.limits.maxBufferSize / (1024 * 1024)) : null;
    }
  } catch {
    webgpu = false;
  }
  return { webgpu, shaderF16, memoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null, mobile, maxBufferMB };
}

/** Browser storage used / available (MB), for the catalog header. */
export async function storageEstimate(): Promise<{ usedMB: number; quotaMB: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e) return null;
    return { usedMB: Math.round((e.usage || 0) / 1048576), quotaMB: Math.round((e.quota || 0) / 1048576) };
  } catch {
    return null;
  }
}
