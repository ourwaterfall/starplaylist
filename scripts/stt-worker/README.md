# ourstarplaylist-stt (Cloudflare Worker)

Lyric transcription for the app's free-models ensemble: Workers AI `@cf/openai/whisper-large-v3-turbo`
(segments + word timestamps, default), `?model=whisper` (`@cf/openai/whisper`) and, since 2026-12-26,
`?model=nova-3` (`@cf/deepgram/nova-3`, word timestamps + confidence; ~473 neurons per audio minute).
`?vad=0` turns Whisper's voice-activity filter off (the app sends it for songs: with it on, turbo heard
only "Oh" in a 13 s rap clip). Free plan: 10,000 neurons a day shared by all models. `@cf/deepgram/flux`
is WebSocket-only and `@cf/openai/whisper-tiny-en` is gone from the catalog, so neither is offered.

Updating: paste the new `worker-stt.js` over the old one in the dashboard (Edit code → Deploy). Nothing
beyond the **AI** binding is needed. The app's Models list shows Nova-3 as "needs Worker update" until
`GET` on the Worker lists `nova-3`.

Deploy: `npx wrangler deploy` in this folder, or in the dashboard create a Worker named
`ourstarplaylist-stt`, paste `worker-stt.js`, and add a **Workers AI** binding named **`AI`**.

Then set the URL in the app: `VITE_STT_WORKER_URL=https://ourstarplaylist-stt.<subdomain>.workers.dev`
at build time, or fill `DEFAULT_STT_WORKER_URL` in `src/utils/sttLadder.ts`. On ourstarplaylist.us a
route `ourstarplaylist.us/__/stt*` to this Worker is used automatically when no URL is set.

Request: `POST` raw audio (WAV/MP3…), optional headers `X-STT-Prompt` (URI-encoded), `X-STT-Language`,
or JSON `{ audio: base64, language, initial_prompt, model }`. Answer: `{ ok, model, result }`.
CORS: ourstarplaylist.us, ourstarplaylist.ai.studio, aistudio.google.com, `*.goog`, `*.ai.studio`, the AI Studio previews `ais-dev-*.run.app` / `ais-pre-*.run.app`, localhost. The app itself calls the Worker through its server (`/api/stt/cf`, same origin, no CORS), so the list only matters for direct calls.
