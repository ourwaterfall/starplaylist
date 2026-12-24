# AI tab: free cloud AI agent

A chat + agent that uses free cloud models: no key, no setup, no cost for the user, and nothing is
downloaded to the device (the user, 2026-12-24: "don't do local models; use models from the web that
are completely free, no setup needed, no cost"). Lazy-loaded; no new npm dependencies.

## Providers ("Auto" tries them in this order; the user can reorder or pin one in Models)

| Provider | How | Limits (checked 2026-12-24) |
| --- | --- | --- |
| Gemini (default) | the app's own `GEMINI_API_KEY` via `/api/agent-chat`; models read live with `models.list` (`/api/agent-models`), default = newest stable Flash-Lite | Google free tier per key (per-minute + daily). Server adds a per-user limit: 20 chats/min, 400/day; 3 pictures/min, 30/day. Signed-in users only (Firebase ID token). |
| Pollinations Classic | from the browser: `POST https://text.pollinations.ai/openai` (`openai-fast`), `GET https://image.pollinations.ai/prompt/…` (`sana`) | anonymous, per network: 1 reply / 45 s (402 `FREE_LIMIT`, `Retry-After: 45`), ~100/day, 16,000-char prompt incl. tools, pictures 1 / 45 s up to 768×768. |
| AI Horde | from the browser: `https://aihorde.net/api/v2`, apikey `0000000000`, `Client-Agent: ourstarplaylist:1.0:ourstarplaylist@gmail.com`; async submit + poll | free community GPUs; anonymous requests queue (text: seconds to a minute; pictures: often minutes). Live model list with workers / wait. |

Fallback rules (`src/utils/agent/cloudFallback.ts`): a 429 / 402 / 503 puts that provider on a
cooldown (Retry-After, or the wait in the message) and Auto moves to the next one with a one-line
note in the chat; any other error moves on too; a sign-in / missing-key error turns Gemini off for
the session. When every provider is cooling down it waits for the soonest (countdown, up to 75 s).
After a Pollinations reply its 45 s window is pre-set, so no request is wasted on a certain 402.
When a tool made a card and the next answer would come from Pollinations / Horde, the turn ends with
a short line instead of waiting for a summary. Prompts are trimmed per provider (`trimMessages`).

## Files

- `src/components/agent/AiAgentPanel.tsx`: the tab (Chat / Models / Settings), agent loop, tool runners.
- `src/utils/agent/cloudCatalog.ts`: catalog types, Gemini ranking, Horde list parsing, default picks.
- `src/utils/agent/cloudProviders.ts`: Gemini (server), Pollinations, AI Horde clients (fetch injected).
- `src/utils/agent/cloudFallback.ts`: Retry-After, prompt trimming, cooldowns, `runWithFallback`.
- `src/utils/agent/cloudAgent.ts`: one agent per panel (provider order, cooldowns for the session).
- `src/server/agentRoutes.ts`: `/api/agent-models`, `/api/agent-chat`, `/api/agent-image` (sign-in + rate limit).
- Pure tool pieces (unchanged): `toolProtocol`, `lyricsDiff`, `lyricsAgent`, `captions`, `styleTools`, `webLookup`, `thumbnail`.

Listening (transcribe / improve lyrics / timing / song guess) uses the app's Gemini transcription
(`/api/transcribe`, passed in by App as `transcribe`). The app's own on-device Whisper elsewhere is unchanged.

Thumbnails: the canvas thumbnail stays; "AI background" asks Gemini's image model when the key lists
one (`gemini-*-image` via generateContent), else Pollinations, then AI Horde.

## Tool protocol

One shared JSON protocol for every provider: `{"tool": "<name>", "args": {...}}` or `{"final": "..."}`;
prose counts as a final answer; a reply with missing / wrong closing braces is repaired; an unreadable
reply gets one correction retry. Every project change is a proposal card with **Apply** (lyrics: one
app undo step; style: the card's own Undo).
