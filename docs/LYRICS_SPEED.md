# Lyric generation speed (2026-12-31)

Goal: the same lyrics and timings, sooner. Nothing here changes a model, a prompt, a pass, a vote
or the audio a model hears.

## Where the time goes (one import, Normal effort)

1. Read the audio (decode, waveform) - seconds, on the device.
2. Video only: scan frames for on-screen lyrics (up to 14 s).
3. Song search (`/api/identify-song`): Shazam, Gemini listening, web + lyric sites. Usually the
   longest single wait (the code allows ~2.5 min).
4. Free models listen (ensemble): every ~30 s window is first sent to vocal isolation (Spleeter on a
   free Hugging Face CPU Space), then heard by 3 models side by side, then merged by vote.
5. Deep sync (`/api/improve-sync`): 6-24 Gemini word passes + every Whisper-family model, then a
   close-up pass on every line, then precision sync on the device.
6. Add missing words, finish to the end, song check / pin.

Steps 3 -> 4 -> 5 -> 6 each need the result of the one before (the song's lyrics guide the models;
deep sync times the lines the models made; and so on), so they cannot simply run side by side
without changing the result.

## What changed

- **Window pipelining** (`sttRun.ts`): window N+1's audio and vocal isolation are made while the
  models hear window N (they never depended on what window N heard). Prompts still wait for the
  windows before them.
- **Made ahead during the song search** (`lyricsSpeed.ts`, `importPipeline.ts`): every window's
  audio and isolation start right after the audio is read, one at a time, and are shared with the
  transcription (and with the short-clip "listen again" pass, which used to make them twice). A
  failed isolation is not kept, so it is retried exactly as before. Stops once instant sync wins.
- **Own lane for long AI requests** (`rateGuard.ts` `longRequest` / `guardedLongFetch`): song
  search, model windows, deep sync and add-missing-words calls each hold a connection for 5 s to
  minutes, and all of them shared the 3 in-flight slots meant for short app requests (3 parts x 3
  models = 9 calls through 3 slots; a batch of songs queued behind each other's song search). They
  now have their own 6 slots. Every call still takes a pacing token (the request rate the preview
  proxy limits is unchanged) and still waits out a "Rate exceeded." pause.
- **Song-search prep before the video scan wait**: the 90 s ID clip and the Shazam fingerprints
  start right after the audio is read instead of after the video scan.
- **CPU made once**: the mix's onset analysis (was computed up to 3x) and deep sync's vocal-focus
  copy (`makeFocusAudio`, cached per decoded track and made while the network steps wait).
- **Server** (`/api/improve-sync`): the Gemini word passes start before the LRCLIB reference
  lookup (they never used it), up to 4 s sooner.

## Accuracy check

`src/utils/lyricsSpeed.test.ts` runs fixed scenarios (`__fixtures__/lyricsSpeedScenario.ts`: a
3:20 song, a found clip, a verified part of a split song, a short clip with long lyrics) whose fake
models answer only from what they are sent. `__fixtures__/lyricsSpeedSnapshot.json` was made with
the code before this change. The new code, with shuffled latencies and with the import's caches,
gives the same words, the same times (exactly, no tolerance), the same lines and sends the models
the same audio and prompts.

## Numbers

Measured on real decoded audio in this sandbox (node, 1 core): `makeFocusAudio` 0.43 s (31 s clip)
/ 0.69 s (60 s); onset analysis 72 / 121 ms per call; precision sync (Powerful) 0.84 / 1.5 s.

End-to-end timings use the real scheduling code (runPool, the ensemble window loop, the rate guard)
with MOCKED network latencies (no API keys here): isolation 7 s/window (from the provider list's
"~3 s for a 13 s clip"), Gemini 8 s, Cloudflare models 3 s, song search 40 s, deep sync 45 s +
close-up 20 s, add missing 30 s, finish 15 s, pin 10 s.

| case | transcription step | whole import |
| --- | --- | --- |
| 30 s video clip | 19.9 -> 8.9 s | 196.8 -> 181.0 s (8%) |
| 3:20 song, 4 parts / 10 windows | 63.1 -> 41.0 s | 230.9 -> 207.2 s (10%) |
| batch of 3 clips at once | song search + transcription 63.9 -> 51.8 s | |

The remaining time is mostly the dependent chain after the lyrics are made (deep sync, add missing
words, finish, pin), which this change leaves exactly as it was.
