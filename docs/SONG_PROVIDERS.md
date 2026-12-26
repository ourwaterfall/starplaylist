# Song & lyrics providers and transcription models

## Free models together (default since 2026-12-26)

Each ~30 s window is heard by the first **3** available models of the **Models** list side by side
(Settings → Transcription → Models; order and on/off per model), the answers are cleaned of Whisper's
music hallucinations and merged ROVER-style (`src/utils/sttEnsemble.ts`: words aligned into one
network, weighted vote per slot, a word only one model heard is kept but flagged low-confidence,
times averaged over the models that give word timestamps). A model that is rate-limited / down hands
its place to the next one; the run fails only when every model fails (then the existing rescue).
Before listening, a free Spleeter Space separates the voice from the beat for the Whisper-family models
(Gemini gets the full mix). When the song is recognised after the first listen of a short clip, the
models listen once more guided by the part of the lyrics the clip sings (`focusOfficialLines`).

Default order: **Gemini (free models, rotating)** → Whisper large-v3-turbo (Cloudflare Worker) →
Deepgram Nova-3 (Worker, after its update) → OVH Whisper turbo / large-v3 (keyless) → Hugging Face
Spaces (Qwen3-ASR demo, CrisperWhisper 2, Whisper large-v3, Qwen3-ASR + timestamps, Whisper turbo,
OpenAI Whisper, Parakeet v3, Granite Speech, SenseVoice, Moonshine) → Whisper (Cloudflare, original) →
on-device Whisper → keyed free tiers (Groq, ElevenLabs, Deepgram, AssemblyAI, Cohere, Mistral Voxtral,
Gladia, Speechmatics — "needs free key" until the key is saved).

**Gemini is back on by default** ("Let Gemini transcribe", migrated ON for every save made before
`defaultsVersion` 3). The server reads `models.list`, keeps the free text models
(`src/utils/geminiFreeModels.ts`: gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-2.5-flash-lite,
gemini-3.8-flash, gemini-3.6-flash, gemini-3-flash-preview, gemini-helium, gemini-hydrogen, plus any
newer Flash-Lite / Flash the list shows) and rotates them: a 429 rests that model until its limit
resets (per-minute: ~1 min; per-day: Pacific midnight) and the next one answers. A RECITATION / empty
answer gets the phonetic ask once (the #220 rescue), then the next model.

Song finding without Gemini too: Shazam, NetEase lyric-text search, LRCLIB, iTunes, Deezer,
MusicBrainz, Genius (and Gemini when on). Lyrics: LRCLIB, NetEase, QQ Music, Kugou (all synced LRC),
lyrics.ovh, Genius — fetched by the server (`/api/free-lyrics/search`, cached 6 h, 20 searches a minute
per IP); an edit's (remix / sped up) lyrics fall back to the original song's.


"AI: find song + sync" and the import flow run in this order:

1. **Stage 1 — find the song and its actual lyrics** (before anything else)
   - **Shazam** listens first. The browser turns a few 12-second points of the decoded song into
     Shazam fingerprints (pure TypeScript port of ShazamIO / SongRec's signature algorithm,
     `src/utils/shazamSignature.ts`) and the server sends only those fingerprints to Shazam — the
     same request ShazamIO's `recognize()` makes. Sped-up and slowed edits are handled: if the
     upload as-is does not match, fingerprints corrected for 1.08–1.35× speed-ups and 0.85×
     slow-downs are tried, and Shazam's time/frequency skew gives the exact speed. A match whose
     skew does not fit the audio (a wrong song) is rejected.
   - **Gemini** listens and writes down the sung lines; LRCLIB / Google Search verify them (the
     existing agent, `src/utils/songIdentify.ts`). Shazam's answer is passed to it as a hint.
   - **Genius** is searched with the heard lines and the found name.
   - **Cross-check**: the song is *verified* when two providers agree on title + artist, or when
     one provider names it and its lyrics match the sung lines. A Shazam match alone is *likely*.
   - **Lyrics**, in order (Auto): **LRCLIB** (synced LRC first, then plain) → **Genius** (the
     song page's lyrics, section headers removed) → **Shazam**'s lyrics → **Gemini web search**.
     Lyrics are used only when their words match what is sung (when enough was heard to compare).
2. **Stage 2 — the other processing steps** (unchanged).
3. **Stage 3 — word timing and sync, last.** The chosen transcription model writes down the sung
   words with timestamps; they are cut into the official lyrics' lines (lines nobody sang are left
   out — only what is sung), the official words replace misheard ones while every word keeps its
   heard time (`mergeOfficialIntoTimedLines`), and sync engine v3 finishes the timing.

## In the app

- Studio → Lyrics → under **AI: find song + sync** → **Providers**, the import window
  (**Song & lyrics providers**), and **Settings → Song & lyrics providers**:
  - *Find the song with*: Auto (recommended) · Shazam · Genius · LRCLIB · Gemini web search
  - *Get lyrics from*: Auto (recommended) · Shazam · Genius · LRCLIB · Gemini web search
  - *Auto uses*: tick or untick each provider
  - *Lyrics transcription model*: **Free models first (default since 2026-12-25)** · On-device
    Whisper · Groq Whisper large-v3 / large-v3-turbo · Cohere Transcribe 2 · ElevenLabs Scribe ·
    Deepgram · AssemblyAI · Hugging Face (Whisper large-v3 / turbo, Qwen3-ASR, Parakeet) · OVH
    Whisper · My GPU server (Whisper large-v3, Cohere Transcribe 2, VibeVoice-ASR, VocalParse,
    forced alignment) · OpenRouter · WhisperX · Gemini (old default) · Gemini Transcribe 1 (opt-in).
    A model whose key is missing shows "needs key" and the app uses "Free models first".
  - *Free models first*: every free model with a key, in `FREE_TRANSCRIPTION_ORDER`
    (`src/utils/songProviders.ts`); a model that answers 429 / quota / rate limit is skipped for
    15 min (1 h for 402) and the next one runs; the no-key OVH Whisper is last; the Gemini
    pipeline only runs when none of them produced timed words. With the official lyrics in hand,
    the GPU server's aligner goes first. A picked model that fails also falls to the free models
    before Gemini. Prefs saved while Gemini was the default move to "Free models first" once
    (`defaultsVersion` 2); a later deliberate Gemini pick is kept.
  - *On-device model*: Whisper tiny · base (default) · small · medium · large-v3-turbo
    (`onnx-community/*_timestamped`, transformers.js, WebGPU with WASM fallback, cached after the
    first download; the big ones warn on phones).
  - *Gemini Transcribe 1 also votes*: off by default; when on, it joins deep sync and "Add missing
    words" again.
- After a run the card shows **Found by …**, **Lyrics from …** (synced or not), the cover art,
  how sure it is, **what each provider found** (tap one to use it), and **Show other lyrics
  versions** (LRCLIB and Genius versions; tap one to re-sync with it).
- The choice is saved in your preferences (the database when signed in) and on this device.

## Keys

Nothing is required. Optional:

| Key | What it turns on |
| --- | --- |
| `GENIUS_ACCESS_TOKEN` | Official Genius API search + annotations (`/api/providers/genius/referents`). Without it the public genius.com search is used. |
| `GROQ_API_KEY` | Groq Whisper large-v3 (`verbose_json`, word + segment timestamps, prompt = song name + first official lines). |
| `GROQ_API_KEY` (same key) | Groq Whisper large-v3-turbo - its own free limit per model (free tier: 10 requests a minute, 100 a day, 2 h of audio a day per model). |
| `COHERE_API_KEY` | Cohere Transcribe 2 (`cohere-transcribe-2.0`, `/v2/audio/transcriptions`, `verbose_json` + word timestamps). Trial key: 20 requests a minute, 1,000 a month, not for commercial use. FLAC / MP3 / OGG / WAV only. |
| `HF_TOKEN` | Hugging Face Inference Providers router (`router.huggingface.co/v1/audio/transcriptions`): openai/whisper-large-v3-turbo, openai/whisper-large-v3, Qwen/Qwen3-ASR-1.7B, nvidia/parakeet-tdt-0.6b-v3. PRO accounts get $2 of credits a month; free accounts pay per use. Word times only when the serving provider returns them. |
| `STT_SERVER` | The user's own GPU server: `"https://<you>--cadence-stt-web.modal.run <token>"`. See `scripts/stt-server/README.md` (one-command Modal deploy). |
| `ELEVENLABS_API_KEY`, `DEEPGRAM_API_KEY`, `ASSEMBLYAI_API_KEY`, `OPENROUTER_API_KEY` | ElevenLabs Scribe, Deepgram Nova-3, AssemblyAI, OpenRouter Whisper. |
| `REPLICATE_API_TOKEN` | WhisperX large-v3 with forced alignment (`victor-upmeet/whisperx`, `align_output: true`). |

Set them as AI Studio secrets (environment), or paste them in **Settings → API keys** (stored in
Postgres, AES-256-GCM encrypted with `API_KEY_ENCRYPTION_SECRET`, shown back only as `gsk_…1234`).
An environment value always wins.

Gemini Transcribe 1 (`gemini-transcribe-1`, Interactions API, verbatim mode with word
timestamps, custom vocabulary = song title, artist and the official lyrics' words, ≤ 1,000 terms)
uses the app's `GEMINI_API_KEY`. Since 2026-12-25 it runs only when picked or when "Gemini
Transcribe 1 also votes" is on (form field `geminiTranscribe1=1`).

## Notes

- genius.com sits behind Cloudflare and blocks some cloud servers. When the song page is blocked,
  Gemini's URL-context tool reads the same page from Google's side; when the search is blocked,
  the other providers carry on (a `GENIUS_ACCESS_TOKEN` makes Genius search work from any server).
- Shazam rate-limits quick bursts: tries are spaced ~1 s apart and a "slow down" stops the run.
- Server routes: `POST /api/providers/shazam`, `GET /api/providers/genius/search|lyrics|referents`,
  `GET /api/providers/lrclib/search|get`, `GET /api/providers/lyrics-versions`,
  `GET /api/providers/status`, `GET|PUT|DELETE /api/api-keys[/:provider]`. All have timeouts,
  retries and a small cache; no key ever reaches the browser.
