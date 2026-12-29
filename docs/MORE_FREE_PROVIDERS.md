# More free providers (no key, no sign-up) — 2026-12-27

Nine speech-to-text models and seven lyric sources were added. Each one answered live from a server
on 2026-12-27, with real clips from uploads (a sung pop hook, a rap verse) and 8 real songs.
None of them needs anything from the user.

## Speech to text (server-side: `POST /api/stt/free`, `src/utils/keylessStt.ts`)

| id | Model / host | Timing | Live latency (25 s clip) |
|---|---|---|---|
| hf-cohere-transcribe | Cohere Transcribe 03-2026, HF Space (CPU) | text | ~2 s |
| nv-nemotron-karaoke | NVIDIA Nemotron 3.5 transcribe karaoke demo (Demucs vocals + CTC) | **word times** | 55–68 s, 45 s max |
| hf-onnx-parakeet-v2 | NVIDIA Parakeet TDT 0.6B v2, istupakov/onnx-asr (CPU) | text | 15–24 s |
| hf-onnx-canary-v2 | NVIDIA Canary 1B v2, same call as Parakeet | text | (shared) |
| hf-music-to-lyrics | fffiloni/Music-To-Lyrics (Demucs + Whisper, T4) | text | ~20 s |
| k2-cohere-nano | sherpa-onnx Cohere Transcribe 2.0 nano, k2-fsa Space | text | 5–16 s |
| k2-qwen3-asr | sherpa-onnx Qwen3-ASR 0.6B int8, k2-fsa Space | text | 13–15 s |
| hf-fun-asr-nano | Fun-ASR-Nano (CPU) | text | 3–12 s |
| hf-fun-asr-mlt | Fun-ASR-MLT-Nano, 31 languages (CPU) | text | ~24 s |

They run on the app's server. They are CPU or paid-GPU Spaces, so the shared server IP does not hit a
per-visitor ZeroGPU quota. Each model has a per-minute budget for the whole server, a per-IP budget
and a cool-down after a 429. `GET /api/stt/free` shows each model's last result and reason. The
failure reason reaches the transcription card's "Why?" list. Nemotron accepts only MP3, so the server
encodes the WAV window with `@breezystack/lamejs` (pure JS, ~470 KB).

## Lyrics (feed `GET /api/free-lyrics/search`, `src/server/moreLyricsSources.ts`)

| id | Source | What | Live (8 songs) |
|---|---|---|---|
| megalobiz | api.megalobiz.com public API (30/min per IP) | line LRC | 8/8 |
| lyricsplus | LyricsPlus (YouLy+) backend, lyricsplus.binimum.org | Apple Music, word-synced | 8/8 |
| lrcmux-deezer | api.lrcmux.dev, source=deezer | word-synced | 8/8 |
| music-utils | music.gru0.dev (LRCLIB-shaped aggregator) | line LRC | 8/8 |
| popcat | api.popcat.xyz | plain | 8/8 |
| amll | AMLL TTML DB on GitHub (by NetEase id) | word-synced, human-made | 3/8 |
| betterlyrics | api.betterlyrics.org (keyless only for cached songs) | Apple TTML | 6/8 |

These sources are asked only for the top-ranked song of a search. Each has a per-minute budget for
the whole server and a 429 cool-down. `GET /api/free-lyrics/sources` shows each source's last result,
and `GET /api/free-lyrics/more?title&artist&duration&neteaseId` checks one song by hand.

## Tried and not used

- **Speech to text:** uncloseai Parakeet (401: the public beta is closed). DeepInfra without a key
  ("missing API key"). Rev Reverb demo (dropped most sung words). ZeroGPU Spaces called from a server
  (parakeet-tdt-0.6b-v2, canary-1b-flash: they fail on the shared IP's quota). Spaces that are paused
  or broken: whisper-large-v3-turbo, canary-1b/-v2, canary-qwen, Voxtral, MiMo, phi-4-mm, Dolphin,
  whisperX, StepAudio-3-Music, omniASR.
- **Lyrics:**
  - lrcmux's YouTube Music source (0/8).
  - Kuwo (returns covers first).
  - JioSaavn (no English lyrics).
  - YouTube Music directly (403 from datacenter IPs).
  - Letras, AZLyrics, lyrics.com, lyricsify, songlyrics and lyricstranslate (Cloudflare challenge,
    captcha, or no lyric body).
  - textyl (gone), lyrist (429), some-random-api (removed), lewdhutao (shut down), ChartLyrics (404).
  - Genius API (403 from servers).
  - Musixmatch: left out because of its terms.
