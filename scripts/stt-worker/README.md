# ourstarplaylist-stt (Cloudflare Worker)

Lyric transcription for the app's Whisper ladder: Workers AI `@cf/openai/whisper-large-v3-turbo`
(segments + word timestamps; `?model=whisper` for `@cf/openai/whisper`). Free plan: 10,000 neurons a day.

Deploy: `npx wrangler deploy` in this folder, or in the dashboard create a Worker named
`ourstarplaylist-stt`, paste `worker-stt.js`, and add a **Workers AI** binding named **`AI`**.

Then set the URL in the app: `VITE_STT_WORKER_URL=https://ourstarplaylist-stt.<subdomain>.workers.dev`
at build time, or fill `DEFAULT_STT_WORKER_URL` in `src/utils/sttLadder.ts`. On ourstarplaylist.us a
route `ourstarplaylist.us/__/stt*` to this Worker is used automatically when no URL is set.

Request: `POST` raw audio (WAV/MP3…), optional headers `X-STT-Prompt` (URI-encoded), `X-STT-Language`,
or JSON `{ audio: base64, language, initial_prompt, model }`. Answer: `{ ok, model, result }`.
CORS: ourstarplaylist.us, ourstarplaylist.ai.studio, aistudio.google.com, `*.goog`, `*.ai.studio`, localhost.
