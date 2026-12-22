# Song & lyrics providers and transcription models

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
  - *Lyrics transcription model*: Gemini (default) · Gemini Transcribe 1 · Groq Whisper large-v3 ·
    WhisperX. A model whose key is missing shows "needs key" and the app uses Gemini.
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
| `REPLICATE_API_TOKEN` | WhisperX large-v3 with forced alignment (`victor-upmeet/whisperx`, `align_output: true`). |

Set them as AI Studio secrets (environment), or paste them in **Settings → API keys** (stored in
Postgres, AES-256-GCM encrypted with `API_KEY_ENCRYPTION_SECRET`, shown back only as `gsk_…1234`).
An environment value always wins.

Gemini Transcribe 1 (`gemini-transcribe-1`, Interactions API, verbatim mode with word
timestamps, custom vocabulary = song title, artist and the official lyrics' words, ≤ 1,000 terms)
uses the app's `GEMINI_API_KEY`.

## Notes

- genius.com sits behind Cloudflare and blocks some cloud servers. When the song page is blocked,
  Gemini's URL-context tool reads the same page from Google's side; when the search is blocked,
  the other providers carry on (a `GENIUS_ACCESS_TOKEN` makes Genius search work from any server).
- Shazam rate-limits quick bursts: tries are spaced ~1 s apart and a "slow down" stops the run.
- Server routes: `POST /api/providers/shazam`, `GET /api/providers/genius/search|lyrics|referents`,
  `GET /api/providers/lrclib/search|get`, `GET /api/providers/lyrics-versions`,
  `GET /api/providers/status`, `GET|PUT|DELETE /api/api-keys[/:provider]`. All have timeouts,
  retries and a small cache; no key ever reaches the browser.
