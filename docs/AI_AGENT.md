# On-device AI agent (AI tab)

A chat + agent that runs on the user's device: no key, no quota, no cost. Lazy-loaded; nothing
heavy is in the app build (AI Studio's 250 MB publish limit).

## Runtimes (loaded from jsDelivr at run time, cached by the browser)

| Runtime | URL | Used for |
| --- | --- | --- |
| WebLLM 0.2.89 (WebGPU) | `cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js` | every chat model in `prebuiltAppConfig.model_list` (read live) + models added by id |
| transformers.js 3.8.1 (WebGPU / WASM) | `cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js` | small ONNX chat models (work without WebGPU), Whisper, Janus-Pro image (beta) |

Weights download once into Cache Storage; the Models tab shows size / RAM / fit and deletes them.

## Files

- `src/components/agent/AiAgentPanel.tsx` — the tab (Chat / Models / Settings), agent loop, tool runners.
- `src/workers/localLlm.worker.ts`, `src/workers/localImage.worker.ts` — model workers.
- `src/utils/agent/` — pure, tested pieces: `toolProtocol` (JSON tool protocol + forgiving parser),
  `modelCatalog` (catalog, device fit, recommendation), `lyricsDiff` (diff + apply), `lyricsAgent`
  (alignment to heard words, missing lines, safe lyric edits), `captions`, `styleTools`
  (validated style patches), `webLookup` (LRCLIB / Wikipedia / MusicBrainz), `thumbnail`.
- `server.ts` `/api/agent-chat` — only used when the user turns on "Use Gemini when available" (off by default).

## Tool protocol

The model replies with ONE JSON object: `{"tool": "<name>", "args": {...}}` or `{"final": "..."}`;
prose counts as a final answer; an unreadable reply gets one correction retry. Every project change
is a proposal card with **Apply** (lyrics: one app undo step; style: the card's own Undo).
