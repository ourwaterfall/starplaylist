/**
 * On-device chat models for the AI agent (2026-12-24, the user: "completely free, no usage/quota
 * limits"). Two runtimes, both loaded from jsDelivr at run time (NOT npm), like the Whisper worker:
 * the app build stays small (AI Studio's 250 MB publish limit) and the browser caches the files.
 *
 *   webllm        @mlc-ai/web-llm on WebGPU: every prebuilt MLC model (fast, needs WebGPU)
 *   transformers  @huggingface/transformers (ONNX) on WebGPU or WASM: works on any browser
 *
 * Model weights download once into the browser's Cache Storage and stay until deleted.
 * Protocol: see src/utils/agent/localLlmClient.ts.
 */
const WEBLLM_URL = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js';
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type WebLlmLib = any;
type TransformersLib = any;

let webllmPromise: Promise<WebLlmLib> | null = null;
function webllmLib(): Promise<WebLlmLib> {
  if (!webllmPromise) {
    webllmPromise = import(/* @vite-ignore */ WEBLLM_URL) as Promise<WebLlmLib>;
    webllmPromise.catch(() => {
      webllmPromise = null;
    });
  }
  return webllmPromise;
}

let tfPromise: Promise<TransformersLib> | null = null;
function tfLib(): Promise<TransformersLib> {
  if (!tfPromise) {
    tfPromise = (import(/* @vite-ignore */ TRANSFORMERS_URL) as Promise<TransformersLib>).then((m) => {
      m.env.allowLocalModels = false;
      return m;
    });
    tfPromise.catch(() => {
      tfPromise = null;
    });
  }
  return tfPromise;
}

type CustomRecord = { model: string; model_id: string; model_lib: string; vram_required_MB?: number };

let engine: any = null;
let engineId = '';
let engineRuntime: 'webllm' | 'transformers' | '' = '';
let tfGen: any = null;
let tfStop: any = null;
let customRecords: CustomRecord[] = [];

const post = (m: Record<string, unknown>) => (self as unknown as Worker).postMessage(m);

async function appConfig() {
  const lib = await webllmLib();
  const base = lib.prebuiltAppConfig;
  return { ...base, model_list: [...base.model_list, ...customRecords.filter((c) => !base.model_list.some((m: { model_id: string }) => m.model_id === c.model_id))] };
}

async function hasF16(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<{ features: Set<string> } | null> } }).gpu;
    const a = await gpu?.requestAdapter();
    return Boolean(a?.features?.has('shader-f16'));
  } catch {
    return false;
  }
}

async function unload() {
  try {
    if (engine) await engine.unload();
  } catch {
    /* already gone */
  }
  try {
    if (tfGen?.dispose) await tfGen.dispose();
  } catch {
    /* already gone */
  }
  engine = null;
  tfGen = null;
  engineId = '';
  engineRuntime = '';
}

async function load(id: number, runtime: 'webllm' | 'transformers', modelId: string, contextWindow?: number) {
  if (engineId === modelId && engineRuntime === runtime && (engine || tfGen)) {
    post({ id, type: 'loaded', modelId, runtime });
    return;
  }
  await unload();
  if (runtime === 'webllm') {
    const lib = await webllmLib();
    const cfg = await appConfig();
    engine = await lib.CreateMLCEngine(
      modelId,
      {
        appConfig: cfg,
        initProgressCallback: (r: { progress?: number; text?: string }) => post({ id, type: 'progress', pct: Math.round((r.progress ?? 0) * 100), text: r.text || '' }),
      },
      contextWindow ? { context_window_size: contextWindow } : undefined
    );
  } else {
    const lib = await tfLib();
    const gpu = 'gpu' in navigator;
    const f16 = gpu && (await hasF16());
    let lastPct = -1;
    const progress = (p: { status?: string; progress?: number; file?: string }) => {
      if (p.status !== 'progress' || typeof p.progress !== 'number') return;
      const pct = Math.round(p.progress);
      if (pct === lastPct) return;
      lastPct = pct;
      post({ id, type: 'progress', pct, text: `Downloading ${p.file || 'model'}… ${pct}%` });
    };
    const make = (device: 'webgpu' | 'wasm') => lib.pipeline('text-generation', modelId, { device, dtype: device === 'webgpu' && f16 ? 'q4f16' : 'q4', progress_callback: progress });
    try {
      tfGen = await make(gpu ? 'webgpu' : 'wasm');
    } catch (err) {
      if (!gpu) throw err;
      tfGen = await make('wasm');
    }
  }
  engineId = modelId;
  engineRuntime = runtime;
  post({ id, type: 'loaded', modelId, runtime });
}

type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

async function chat(id: number, messages: ChatMsg[], temperature: number, maxTokens: number) {
  if (engineRuntime === 'webllm' && engine) {
    const extra = /qwen3/i.test(engineId) ? { extra_body: { enable_thinking: false } } : {};
    const stream = await engine.chat.completions.create({ messages, temperature, max_tokens: maxTokens, stream: true, ...extra });
    let text = '';
    for await (const chunk of stream) {
      const delta = chunk?.choices?.[0]?.delta?.content || '';
      if (delta) {
        text += delta;
        post({ id, type: 'token', delta });
      }
    }
    post({ id, type: 'done', text });
    return;
  }
  if (engineRuntime === 'transformers' && tfGen) {
    const lib = await tfLib();
    tfStop = new lib.InterruptableStoppingCriteria();
    let text = '';
    const streamer = new lib.TextStreamer(tfGen.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (t: string) => {
        if (!t) return;
        text += t;
        post({ id, type: 'token', delta: t });
      },
    });
    const out = await tfGen(messages, {
      max_new_tokens: maxTokens,
      do_sample: temperature > 0.01,
      temperature: Math.max(0.01, temperature),
      streamer,
      stopping_criteria: tfStop,
    });
    tfStop = null;
    const g = out?.[0]?.generated_text;
    const final = Array.isArray(g) ? String(g[g.length - 1]?.content ?? text) : text;
    post({ id, type: 'done', text: final || text });
    return;
  }
  throw new Error('No model is loaded yet.');
}

async function catalog(id: number) {
  const lib = await webllmLib();
  const list = (lib.prebuiltAppConfig?.model_list || []).map((m: Record<string, unknown>) => ({
    model: m.model,
    model_id: m.model_id,
    model_lib: m.model_lib,
    vram_required_MB: m.vram_required_MB,
    low_resource_required: m.low_resource_required,
    required_features: m.required_features,
    model_type: m.model_type,
    overrides: m.overrides ? { context_window_size: (m.overrides as { context_window_size?: number }).context_window_size } : undefined,
  }));
  post({ id, type: 'catalog', list });
}

async function transformersCached(modelId: string): Promise<boolean> {
  try {
    const c = await caches.open('transformers-cache');
    const keys = await c.keys();
    return keys.some((k) => k.url.includes(`/${modelId}/`));
  } catch {
    return false;
  }
}

async function cached(id: number, items: Array<{ runtime: string; modelId: string }>) {
  const out: Record<string, boolean> = {};
  let lib: WebLlmLib | null = null;
  let cfg: unknown = null;
  for (const it of items) {
    if (it.runtime === 'webllm') {
      try {
        lib = lib || (await webllmLib());
        cfg = cfg || (await appConfig());
        out[it.modelId] = Boolean(await lib.hasModelInCache(it.modelId, cfg));
      } catch {
        out[it.modelId] = false;
      }
    } else out[it.modelId] = await transformersCached(it.modelId);
  }
  post({ id, type: 'cached', cached: out });
}

async function remove(id: number, runtime: string, modelId: string) {
  if (engineId === modelId) await unload();
  if (runtime === 'webllm') {
    const lib = await webllmLib();
    await lib.deleteModelAllInfoInCache(modelId, await appConfig());
  } else {
    const c = await caches.open('transformers-cache');
    for (const k of await c.keys()) if (k.url.includes(`/${modelId}/`)) await c.delete(k);
  }
  post({ id, type: 'deleted', modelId });
}

self.onmessage = async (e: MessageEvent) => {
  const d = e.data as { id: number; type: string; [k: string]: unknown };
  try {
    switch (d.type) {
      case 'catalog':
        await catalog(d.id);
        break;
      case 'custom':
        customRecords = (d.records as CustomRecord[]) || [];
        post({ id: d.id, type: 'ok' });
        break;
      case 'load':
        await load(d.id, d.runtime as 'webllm' | 'transformers', String(d.modelId), d.contextWindow as number | undefined);
        break;
      case 'chat':
        await chat(d.id, d.messages as ChatMsg[], Number(d.temperature ?? 0.4), Number(d.maxTokens ?? 512));
        break;
      case 'abort':
        try {
          if (engine) await engine.interruptGenerate();
          tfStop?.interrupt?.();
        } catch {
          /* nothing running */
        }
        post({ id: d.id, type: 'ok' });
        break;
      case 'cached':
        await cached(d.id, d.items as Array<{ runtime: string; modelId: string }>);
        break;
      case 'delete':
        await remove(d.id, String(d.runtime), String(d.modelId));
        break;
      case 'unload':
        await unload();
        post({ id: d.id, type: 'ok' });
        break;
      default:
        post({ id: d.id, type: 'error', error: `unknown request ${d.type}` });
    }
  } catch (err) {
    post({ id: d.id, type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
