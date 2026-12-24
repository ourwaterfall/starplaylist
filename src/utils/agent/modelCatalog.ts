/**
 * The free on-device model catalog (2026-12-24). Two runtimes, both loaded from jsDelivr at run
 * time so nothing heavy ships in the app build:
 *
 *   WebLLM (WebGPU)        every chat model in web-llm's prebuiltAppConfig.model_list, read at run
 *                          time so the list is always current (173 models in 0.2.89).
 *   transformers.js (ONNX) a curated list: small chat models that also run without WebGPU (WASM),
 *                          the Whisper lyric listeners and an experimental image generator.
 *
 * Everything runs on the device: no key, no quota, no cost. Pure (tested in modelCatalog.test.ts).
 */

export type ModelRuntime = 'webllm' | 'transformers';
export type ModelKind = 'chat' | 'speech' | 'image' | 'embedding' | 'vision';
export type SpeedTier = 'fastest' | 'fast' | 'balanced' | 'slow' | 'heavy';
export type QualityTier = 'basic' | 'good' | 'strong' | 'best';

export interface CatalogModel {
  /** WebLLM model_id or Hugging Face repo id (transformers.js). */
  id: string;
  runtime: ModelRuntime;
  kind: ModelKind;
  family: string;
  /** Parameters in billions (from the name), when known. */
  paramsB: number | null;
  quant: string;
  /** Memory needed while running (MB). */
  vramMB: number;
  /** Download size (MB), estimated from the parameters and quantization when not exact. */
  downloadMB: number;
  contextWindow: number;
  needsF16: boolean;
  needsWebGPU: boolean;
  lowResource: boolean;
  speed: SpeedTier;
  quality: QualityTier;
  note?: string;
  /** web-llm record for models added by hand (model url + model_lib). */
  custom?: { model: string; model_lib: string };
}

/** The bits of a web-llm prebuiltAppConfig.model_list record the catalog reads. */
export interface WebLlmRecord {
  model: string;
  model_id: string;
  model_lib?: string;
  vram_required_MB?: number;
  low_resource_required?: boolean;
  required_features?: string[];
  /** 0 LLM, 1 embedding, 2 VLM */
  model_type?: number;
  overrides?: { context_window_size?: number };
}

export interface DeviceInfo {
  webgpu: boolean;
  shaderF16: boolean;
  /** navigator.deviceMemory (GB, Chrome caps it at 8); null when the browser does not say. */
  memoryGB: number | null;
  mobile: boolean;
  /** GPU adapter maxBufferSize (MB), when known. */
  maxBufferMB?: number | null;
}

const FAMILY_RULES: Array<[RegExp, string]> = [
  [/^qwen3\.5/i, 'Qwen 3.5'],
  [/^qwen3/i, 'Qwen 3'],
  [/^qwen2\.5-coder/i, 'Qwen 2.5 Coder'],
  [/^qwen2\.5-math/i, 'Qwen 2.5 Math'],
  [/^qwen2\.5/i, 'Qwen 2.5'],
  [/^qwen2/i, 'Qwen 2'],
  [/^qwen/i, 'Qwen'],
  [/hermes/i, 'Hermes'],
  [/^llama-3\.2/i, 'Llama 3.2'],
  [/^llama-3\.1/i, 'Llama 3.1'],
  [/^llama-3/i, 'Llama 3'],
  [/^llama-2/i, 'Llama 2'],
  [/llama/i, 'Llama'],
  [/^gemma-4/i, 'Gemma 4'],
  [/^gemma3|^gemma-3/i, 'Gemma 3'],
  [/^gemma-2/i, 'Gemma 2'],
  [/gemma/i, 'Gemma'],
  [/^phi-3\.5/i, 'Phi 3.5'],
  [/^phi/i, 'Phi'],
  [/^smollm3/i, 'SmolLM 3'],
  [/smollm2/i, 'SmolLM 2'],
  [/smollm/i, 'SmolLM'],
  [/mistral/i, 'Mistral'],
  [/deepseek/i, 'DeepSeek'],
  [/tinyllama/i, 'TinyLlama'],
  [/redpajama/i, 'RedPajama'],
  [/minicpm/i, 'MiniCPM'],
  [/lfm/i, 'LFM'],
  [/stablelm/i, 'StableLM'],
  [/whisper/i, 'Whisper'],
  [/janus/i, 'Janus'],
  [/snowflake|arctic-embed/i, 'Arctic Embed'],
];

export function familyOf(id: string): string {
  const name = id.includes('/') ? id.split('/').pop()! : id;
  for (const [re, fam] of FAMILY_RULES) if (re.test(name)) return fam;
  return name.split(/[-_]/)[0] || 'Other';
}

/** Parameters (billions) from a model name: "Qwen2.5-1.5B" -> 1.5, "SmolLM2-360M" -> 0.36, "gemma-4-E2B" -> 2. */
export function paramsFromId(id: string): number | null {
  const name = id.includes('/') ? id.split('/').pop()! : id;
  const m = name.match(/(?:^|[-_.])E?(\d+(?:\.\d+)?)\s*([BbMm])(?![a-z])/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0) return null;
  return m[2].toLowerCase() === 'm' ? v / 1000 : v;
}

export function quantOf(id: string): string {
  const m = id.match(/q\d+f\d+(?:_\d)?|q0f\d+/i);
  return m ? m[0].toLowerCase() : 'unknown';
}

/** MB per billion parameters downloaded, by WebLLM quantization (q4f16 measured: 0.36 B -> 204 MB, 1.24 B -> 695 MB, 4 B -> 2263 MB). */
const MB_PER_B: Record<string, number> = { q4f16_1: 565, q4f32_1: 600, q4f16_0: 565, q4f32_0: 600, q3f16_1: 450, q0f16: 2000, q0f32: 4000 };

export function estimateDownloadMB(paramsB: number | null, quant: string, vramMB: number): number {
  const per = MB_PER_B[quant];
  if (paramsB && per) return Math.round(paramsB * per);
  return Math.round(vramMB * 0.7);
}

export function tiersFor(paramsB: number | null, vramMB: number): { speed: SpeedTier; quality: QualityTier } {
  const p = paramsB ?? vramMB / 900;
  const speed: SpeedTier = p <= 0.6 ? 'fastest' : p <= 1.3 ? 'fast' : p <= 2.2 ? 'balanced' : p <= 4.5 ? 'slow' : 'heavy';
  const quality: QualityTier = p < 0.9 ? 'basic' : p < 2.5 ? 'good' : p < 6 ? 'strong' : 'best';
  return { speed, quality };
}

export function fromWebLlmRecord(r: WebLlmRecord): CatalogModel {
  const id = r.model_id;
  const paramsB = paramsFromId(id);
  const quant = quantOf(id);
  const vramMB = Math.round(Number(r.vram_required_MB) || 0) || Math.round((paramsB ?? 1) * 1000);
  const kind: ModelKind = r.model_type === 1 ? 'embedding' : r.model_type === 2 ? 'vision' : 'chat';
  return {
    id,
    runtime: 'webllm',
    kind,
    family: familyOf(id),
    paramsB,
    quant,
    vramMB,
    downloadMB: estimateDownloadMB(paramsB, quant, vramMB),
    contextWindow: r.overrides?.context_window_size ?? 4096,
    needsF16: Array.isArray(r.required_features) && r.required_features.includes('shader-f16'),
    needsWebGPU: true,
    lowResource: Boolean(r.low_resource_required),
    ...tiersFor(paramsB, vramMB),
  };
}

/** transformers.js models (ONNX). Sizes are the real file sizes on Hugging Face (Dec 2026). */
export const CURATED_TRANSFORMERS: readonly CatalogModel[] = [
  { id: 'HuggingFaceTB/SmolLM2-135M-Instruct', runtime: 'transformers', kind: 'chat', family: 'SmolLM 2', paramsB: 0.135, quant: 'q4', vramMB: 400, downloadMB: 182, contextWindow: 2048, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'fastest', quality: 'basic', note: 'Tiny, works without WebGPU' },
  { id: 'HuggingFaceTB/SmolLM2-360M-Instruct', runtime: 'transformers', kind: 'chat', family: 'SmolLM 2', paramsB: 0.36, quant: 'q4', vramMB: 700, downloadMB: 388, contextWindow: 2048, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'fastest', quality: 'basic', note: 'Works without WebGPU' },
  { id: 'onnx-community/Qwen2.5-0.5B-Instruct', runtime: 'transformers', kind: 'chat', family: 'Qwen 2.5', paramsB: 0.5, quant: 'q4', vramMB: 1100, downloadMB: 786, contextWindow: 4096, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'fast', quality: 'basic', note: 'Best tool use without WebGPU' },
  { id: 'onnx-community/Qwen3-0.6B-ONNX', runtime: 'transformers', kind: 'chat', family: 'Qwen 3', paramsB: 0.6, quant: 'q4f16', vramMB: 1200, downloadMB: 570, contextWindow: 4096, needsF16: true, needsWebGPU: true, lowResource: true, speed: 'fast', quality: 'basic', note: 'WebGPU (ONNX)' },
  { id: 'onnx-community/gemma-3-1b-it-ONNX', runtime: 'transformers', kind: 'chat', family: 'Gemma 3', paramsB: 1, quant: 'q4f16', vramMB: 1500, downloadMB: 763, contextWindow: 4096, needsF16: true, needsWebGPU: true, lowResource: true, speed: 'fast', quality: 'good', note: 'WebGPU (ONNX)' },
  { id: 'onnx-community/whisper-tiny_timestamped', runtime: 'transformers', kind: 'speech', family: 'Whisper', paramsB: 0.039, quant: 'q8', vramMB: 250, downloadMB: 41, contextWindow: 0, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'fastest', quality: 'basic', note: 'Lyrics listener, quickest' },
  { id: 'onnx-community/whisper-base_timestamped', runtime: 'transformers', kind: 'speech', family: 'Whisper', paramsB: 0.074, quant: 'q8', vramMB: 400, downloadMB: 77, contextWindow: 0, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'fast', quality: 'good', note: 'Lyrics listener (app default)' },
  { id: 'onnx-community/whisper-small_timestamped', runtime: 'transformers', kind: 'speech', family: 'Whisper', paramsB: 0.244, quant: 'q8', vramMB: 900, downloadMB: 249, contextWindow: 0, needsF16: false, needsWebGPU: false, lowResource: true, speed: 'balanced', quality: 'strong', note: 'More accurate lyrics, slower' },
  { id: 'onnx-community/whisper-large-v3-turbo_timestamped', runtime: 'transformers', kind: 'speech', family: 'Whisper', paramsB: 0.809, quant: 'q4', vramMB: 2000, downloadMB: 759, contextWindow: 0, needsF16: false, needsWebGPU: true, lowResource: false, speed: 'slow', quality: 'best', note: 'Most accurate lyrics, WebGPU' },
  { id: 'onnx-community/Janus-Pro-1B-ONNX', runtime: 'transformers', kind: 'image', family: 'Janus', paramsB: 1, quant: 'mixed', vramMB: 3500, downloadMB: 1895, contextWindow: 0, needsF16: true, needsWebGPU: true, lowResource: false, speed: 'slow', quality: 'basic', note: 'Experimental text-to-image (384×384)' },
];

export const DEFAULT_WHISPER_MODEL = 'onnx-community/whisper-base_timestamped';
export const IMAGE_MODEL_ID = 'onnx-community/Janus-Pro-1B-ONNX';

/** The memory a model may use on this device (MB), from what the browser reports. */
export function memoryBudgetMB(d: DeviceInfo): number {
  const gb = d.memoryGB ?? (d.mobile ? 4 : 8);
  // phones share RAM with the OS and Chrome kills big tabs: about a third; computers: half
  const share = d.mobile ? 0.35 : 0.5;
  let budget = gb * 1024 * share;
  if (!d.mobile && gb >= 8) budget = Math.max(budget, 6000); // deviceMemory is capped at 8 GB
  if (d.maxBufferMB && d.maxBufferMB > 0) budget = Math.min(budget, d.maxBufferMB * 4);
  return Math.round(budget);
}

export type FitVerdict = 'fits' | 'tight' | 'too-big' | 'unsupported';

export function deviceFit(m: CatalogModel, d: DeviceInfo): FitVerdict {
  if (m.needsWebGPU && !d.webgpu) return 'unsupported';
  if (m.needsF16 && m.needsWebGPU && !d.shaderF16) return 'unsupported';
  const budget = d.webgpu || !m.needsWebGPU ? memoryBudgetMB(d) : 0;
  if (m.vramMB <= budget * 0.85) return 'fits';
  if (m.vramMB <= budget * 1.15) return 'tight';
  return 'too-big';
}

/** The order the agent prefers chat models in: good JSON tool use per MB first. */
const PREFERRED_CHAT = [
  'Qwen3-4B-q4f16_1-MLC',
  'Qwen2.5-3B-Instruct-q4f16_1-MLC',
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  'Llama-3.2-1B-Instruct-q4f16_1-MLC',
  'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
  'SmolLM2-360M-Instruct-q4f16_1-MLC',
];

/**
 * The recommended chat model for this device: the strongest preferred model that fits comfortably
 * (a phone never gets more than a ~2 GB model, so first replies stay quick); q4f32 builds when the
 * GPU has no shader-f16; the WASM transformers.js models without WebGPU.
 */
export function recommendChatModel(models: readonly CatalogModel[], d: DeviceInfo): CatalogModel | null {
  const byId = new Map(models.map((m) => [m.id, m]));
  if (d.webgpu) {
    const cap = d.mobile ? 2100 : Infinity;
    for (const id0 of PREFERRED_CHAT) {
      const id = d.shaderF16 ? id0 : id0.replace('q4f16_1', 'q4f32_1');
      const m = byId.get(id);
      if (!m || m.vramMB > cap) continue;
      if (deviceFit(m, d) === 'fits') return m;
    }
    const fitting = models.filter((m) => m.kind === 'chat' && m.runtime === 'webllm' && deviceFit(m, d) === 'fits').sort((a, b) => a.vramMB - b.vramMB);
    if (fitting.length) return fitting[0];
  }
  const budget = memoryBudgetMB(d);
  const wasm = ['onnx-community/Qwen2.5-0.5B-Instruct', 'HuggingFaceTB/SmolLM2-360M-Instruct', 'HuggingFaceTB/SmolLM2-135M-Instruct'];
  for (const id of wasm) {
    const m = byId.get(id);
    if (m && m.vramMB <= budget) return m;
  }
  return byId.get('HuggingFaceTB/SmolLM2-135M-Instruct') ?? null;
}

export interface CatalogFilter {
  query?: string;
  kind?: ModelKind | 'all';
  runtime?: ModelRuntime | 'all';
  fitsOnly?: boolean;
  family?: string;
}

const SPEED_RANK: Record<SpeedTier, number> = { fastest: 0, fast: 1, balanced: 2, slow: 3, heavy: 4 };

/** Filters and sorts the catalog: models that fit first, then by size (smaller = faster first). */
export function filterCatalog(models: readonly CatalogModel[], f: CatalogFilter, d: DeviceInfo): CatalogModel[] {
  const q = (f.query || '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const rank: Record<FitVerdict, number> = { fits: 0, tight: 1, 'too-big': 2, unsupported: 3 };
  return models
    .filter((m) => (f.kind && f.kind !== 'all' ? m.kind === f.kind : true))
    .filter((m) => (f.runtime && f.runtime !== 'all' ? m.runtime === f.runtime : true))
    .filter((m) => (f.family ? m.family === f.family : true))
    .filter((m) => (words.length ? words.every((w) => `${m.id} ${m.family} ${m.note || ''} ${m.kind}`.toLowerCase().includes(w)) : true))
    .filter((m) => (f.fitsOnly ? deviceFit(m, d) === 'fits' || deviceFit(m, d) === 'tight' : true))
    .sort((a, b) => rank[deviceFit(a, d)] - rank[deviceFit(b, d)] || SPEED_RANK[a.speed] - SPEED_RANK[b.speed] || a.vramMB - b.vramMB || a.id.localeCompare(b.id));
}

/** All catalog entries: the live web-llm list plus the curated transformers.js ones (de-duplicated). */
export function buildCatalog(webllm: readonly WebLlmRecord[], custom: readonly CatalogModel[] = []): CatalogModel[] {
  const out = new Map<string, CatalogModel>();
  for (const r of webllm) if (r && typeof r.model_id === 'string') out.set(r.model_id, fromWebLlmRecord(r));
  for (const m of CURATED_TRANSFORMERS) out.set(m.id, m);
  for (const m of custom) if (!out.has(m.id)) out.set(m.id, m);
  return [...out.values()];
}

/**
 * A model the user adds by its Hugging Face id. An MLC repo ("mlc-ai/…-MLC" or any "*-MLC") runs
 * on WebLLM and needs its compiled model_lib (.wasm) URL; without one we reuse the lib of a
 * prebuilt model with the same architecture name when there is one. Anything else is tried with
 * transformers.js (ONNX). Returns null for an id that is not "owner/name".
 */
export function customModelFromId(input: string, webllm: readonly WebLlmRecord[], modelLib?: string): CatalogModel | null {
  const raw = String(input || '').trim().replace(/^https?:\/\/huggingface\.co\//, '').replace(/\/+$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(raw)) return null;
  const name = raw.split('/')[1];
  const paramsB = paramsFromId(name);
  if (/-MLC$/i.test(name) || /^mlc-ai\//i.test(raw)) {
    const quant = quantOf(name);
    const base = name.replace(/-MLC$/i, '').replace(new RegExp(`-${quant}$`, 'i'), '');
    const sibling = webllm.find((r) => r.model_id.toLowerCase().startsWith(base.toLowerCase()) && r.model_lib && quantOf(r.model_id) === quant) || webllm.find((r) => r.model_id.toLowerCase() === name.toLowerCase());
    const lib = modelLib || sibling?.model_lib;
    if (!lib) return null;
    const vramMB = Math.round(sibling?.vram_required_MB || (paramsB ?? 1) * 1200);
    return {
      ...fromWebLlmRecord({ model: `https://huggingface.co/${raw}`, model_id: name, model_lib: lib, vram_required_MB: vramMB }),
      note: 'Added by you',
      custom: { model: `https://huggingface.co/${raw}`, model_lib: lib },
    };
  }
  const vramMB = Math.round((paramsB ?? 0.5) * 1600);
  return {
    id: raw,
    runtime: 'transformers',
    kind: 'chat',
    family: familyOf(raw),
    paramsB,
    quant: 'q4',
    vramMB,
    downloadMB: Math.round((paramsB ?? 0.5) * 800),
    contextWindow: 2048,
    needsF16: false,
    needsWebGPU: false,
    lowResource: vramMB < 1500,
    ...tiersFor(paramsB, vramMB),
    note: 'Added by you (ONNX)',
  };
}

export function formatMB(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '—';
  return mb >= 1000 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`;
}
