# Batch uploads, Recent / History, audio + timing files

## Using it

- **Batch uploads** (layers icon in the header, or Projects → *Upload many*, or pick several files
  in the Import window): choose or drop up to **50 audio / video files per upload** (more than 50:
  the first 50 are added and a note says how many to add next; non-media files are left out with a
  note). Add another 50 whenever you like; everything waits its turn. Each becomes its own
  queue item and, when finished, its own project in Projects → Recent. Videos are turned into audio
  exactly like a single import.
- Before adding: sync effort (Fastest / Most powerful), style and language for the new files.
- Each item: thumbnail (videos), status (Queued, Extracting, Transcribing, Syncing, Saving, Done,
  Failed, Retrying, Paused, Cancelled), progress, what the AI is doing, the last error.
  Pause / Resume, Retry now, Cancel, Remove, move to top / up / down, *Edit* (song / artist hints,
  language, pasted lyrics, effort), style dropdown. Done items: *Open & edit* (the Studio, every
  setting), *Publish audio + timing*.
- Whole queue: Pause all, Resume all, Retry failed, Cancel all, Clear finished, and *At once*
  (**1-3 songs worked on side by side**, default 3; the rest wait for a free slot).
- Select items (or Select all): *Style* (all the same, or each different: per-video picks or a quick
  mix spread over them), *Copy settings* (from any video, ticking which groups: video style, the
  style's own settings, text & font, colours & glow, background, watermark, effects & symbols,
  frame shape, timing offset), *Export* (finished ones go to the export queue), *Effort*. Songs still
  syncing get the style / settings when they finish.
- **Projects**: *Recent · 7 days* (uploaded in the last week, with the days left) and *History*
  (older, grouped by month, searchable, sortable). Existing projects land on the right side by their
  own upload date; nothing is moved in storage.
- **Publish audio + timing** (package icon on any project): one `*.starsync.json` file with the song
  details, every line / word time, the timing offset, the look (every style's own settings) and the
  audio. *Import audio + timing* makes a new project from it (same timing; opens in any style).

## How it works

| Piece | File |
| --- | --- |
| Import pipeline shared by the Import window and the queue | `src/utils/importPipeline.ts` |
| Queue rules (statuses, backoff, order, restore) | `src/utils/batchImport/queueModel.ts` |
| Queue engine (concurrency, retries, pause / cancel / remove / reorder, persistence) | `src/utils/batchImport/batchQueue.ts` |
| Browser wiring (IndexedDB files, localStorage queue, decode slots, runner) | `src/utils/batchImport/browserBatch.ts` |
| Style per video / copy settings | `src/utils/settingsCopy.ts` |
| Recent / History | `src/utils/projectHistory.ts` |
| Audio + timing file | `src/utils/timingBundle.ts` |
| UI | `src/components/batch/*`, `src/components/RecentHistorySection.tsx` |
| Readable AI errors / model JSON repair | `src/utils/aiErrors.ts`, `src/utils/modelJson.ts` |
| Tests | `src/utils/batchImport.test.ts`, `src/utils/aiFixes.test.ts`, `src/utils/batchStyles.test.ts`, `src/components/batchRender.test.tsx` |

- **Retries**: a failed try waits 4 s, then 8 s (+-15 % jitter; a rate limit: see below) and tries again,
  3 tries in all; then the item is *Failed* with its error until *Retry*. A rate limit also holds back
  new starts for that wait. Unsupported / missing / undecodable files, a missing or refused Gemini
  key and content refusals are not retried (the server marks them `retryable: false`). Other items
  never wait on a failed one. Errors are shown in plain words (`aiErrors.ts`), never raw provider JSON.
- **Why a song failed (2026-12-25)**: the item shows the real reason, never "The AI could not
  transcribe this song": depleted Gemini credits (the exact AI Studio sentence; not retried, Retry
  once credits are added), a missing / refused key, a rate limit (with the wait the provider asked
  for), the connection, a busy service, audio that could not be read, a silent sound track, or
  **no singing detected** (only when every listener answered and the audio analysis found no
  vocals either). Every listener's failure is kept (`src/utils/transcribeFailure.ts`) and the most
  useful one is shown, so a backup failing last no longer hides the cause.
  - A part's lyrics come from one ordered list of listeners (`src/utils/transcribeChain.ts`:
    the server - Gemini plus its own key backups - then on-device Whisper); another provider chain
    only changes that list. After depleted credits / a missing key the Gemini-only steps (instant
    sync) are skipped for 10 min ("Gemini gate"); a manual Retry asks Gemini again.
  - A partial answer with real words (e.g. 3 words on a short TikTok clip) is kept and flagged on
    the item ("Only part of the lyrics could be heard") instead of failing the song.
  - Retries change strategy (`batchImport/retryPlan.ts`): try 2 one effort lower (Ultra Max ->
    Powerful -> Normal), try 3 Normal and one part at a time; after a rate limit, one part at a time.
  - A rate limit is not a try: the item waits what the provider said (or a backoff), up to 4 times,
    and the queue runs one song at a time for 2 min after it. A transient failure (rate limit,
    connection, busy) that used all its tries starts again by itself after 5 min (then 10 min);
    Retry still starts it at once.
  - Regression tests: `src/utils/batchTranscribeFix.test.ts`; real pipeline with mocked AI:
    `scripts/batch-fix/e2e.mjs`.
- **Long songs**: parts are transcribed side by side; a part that still fails after its retries no
  longer fails the song (the gap repair covers its stretch). Only when every part fails does the
  song fall back to the official synced lyrics, or fail with a plain message.
- **Memory**: reading the audio of a song / video is the heavy step, so only 1 (phones) or 2
  (computers) decode at once; everything after (song search, transcription, sync) runs fully side by
  side.
- **Reload**: the queue (localStorage `starplaylist.batchQueue.v1`) and the picked files (IndexedDB
  `starplaylist_batch_v1`) are kept until an item is done; after a reload unfinished items start
  again from the beginning once the app has signed in. Progress ticks are saved at most every 2 s
  (and on page hide). An item the app closed on 3 times while working on it (usually a file too big
  for the phone's memory) is set aside as *Failed* instead of restarting forever. Each item always
  saves to the same project id (`proj_b_…`), so a retry or a restart never makes a duplicate. Pausing an item the AI is working on stops
  that work; resuming starts it again.
- Finished songs are saved like a normal import (audio on this device, project in the cloud when
  `DATABASE_URL` is set on the server, otherwise *Saved on this device*) but are not opened, so the Studio is never interrupted.
- Harness: `vite --mode harness`, `/?harness=batch&view=queue` or `&view=recent` (mocked AI).
