/**
 * Experimental on-device text-to-image for thumbnails (2026-12-24): Janus-Pro-1B (ONNX) with
 * transformers.js on WebGPU, loaded from jsDelivr at run time like the other local-model workers.
 * Free and unlimited, but heavy (~1.9 GB download, a desktop-class GPU or a flagship phone) and the
 * pictures are 384×384 and simple. Thumbnails never depend on it: without it the agent draws the
 * thumbnail from the video frame / style colours on a canvas.
 */
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
const MODEL_ID = 'onnx-community/Janus-Pro-1B-ONNX';

/* eslint-disable @typescript-eslint/no-explicit-any */
let libPromise: Promise<any> | null = null;
function lib(): Promise<any> {
  if (!libPromise) {
    libPromise = (import(/* @vite-ignore */ TRANSFORMERS_URL) as Promise<any>).then((m) => {
      m.env.allowLocalModels = false;
      return m;
    });
    libPromise.catch(() => {
      libPromise = null;
    });
  }
  return libPromise;
}

let processor: any = null;
let model: any = null;

self.onmessage = async (e: MessageEvent) => {
  const { id, type, prompt } = e.data as { id: number; type: string; prompt?: string };
  const post = (m: Record<string, unknown>) => (self as unknown as Worker).postMessage({ id, ...m });
  try {
    if (type === 'delete') {
      processor = null;
      model = null;
      const c = await caches.open('transformers-cache');
      for (const k of await c.keys()) if (k.url.includes(`/${MODEL_ID}/`)) await c.delete(k);
      post({ type: 'deleted' });
      return;
    }
    if (!('gpu' in navigator)) throw new Error('Image generation needs WebGPU (Chrome on a recent phone or computer).');
    const t = await lib();
    if (!model) {
      let last = -1;
      const progress_callback = (p: { status?: string; progress?: number; file?: string }) => {
        if (p.status !== 'progress' || typeof p.progress !== 'number') return;
        const pct = Math.round(p.progress);
        if (pct === last) return;
        last = pct;
        post({ type: 'progress', pct, text: `Downloading ${p.file || 'image model'}… ${pct}%` });
      };
      processor = await t.AutoProcessor.from_pretrained(MODEL_ID, { progress_callback });
      model = await t.MultiModalityCausalLM.from_pretrained(MODEL_ID, {
        dtype: { prepare_inputs_embeds: 'quantized', language_model: 'q4f16', lm_head: 'fp16', gen_head: 'fp16', gen_img_embeds: 'fp16', image_decode: 'fp32' },
        device: { prepare_inputs_embeds: 'wasm', language_model: 'webgpu', lm_head: 'webgpu', gen_head: 'webgpu', gen_img_embeds: 'webgpu', image_decode: 'webgpu' },
        progress_callback,
      });
    }
    post({ type: 'progress', pct: 0, text: 'Drawing the picture…' });
    const conversation = [{ role: '<|User|>', content: String(prompt || 'abstract album cover art') }];
    const inputs = await processor(conversation, { chat_template: 'text_to_image' });
    const n = processor.num_image_tokens;
    let step = 0;
    const streamer = {
      put: () => {
        step++;
        if (step % 24 === 0) post({ type: 'progress', pct: Math.min(99, Math.round((step / n) * 100)), text: 'Drawing the picture…' });
      },
      end: () => undefined,
    };
    const outputs = await model.generate_images({ ...inputs, min_new_tokens: n, max_new_tokens: n, do_sample: true, streamer });
    const blob: Blob = await outputs[0].toBlob();
    post({ type: 'done', blob });
  } catch (err) {
    post({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
