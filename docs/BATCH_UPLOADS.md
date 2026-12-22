# Batch uploads, Recent / History, audio + timing files

## Using it

- **Batch uploads** (layers icon in the header, or Projects → *Upload many*, or pick several files
  in the Import window): choose or drop any number of audio / video files. Each becomes its own
  queue item and, when finished, its own project in Projects → Recent. Videos are turned into audio
  exactly like a single import.
- Before adding: sync effort (Fastest / Most powerful), style and language for the new files.
- Each item: thumbnail (videos), status (Queued, Extracting, Transcribing, Syncing, Saving, Done,
  Failed, Retrying, Paused, Cancelled), progress, what the AI is doing, the last error.
  Pause / Resume, Retry now, Cancel, Remove, move to top / up / down, *Edit* (song / artist hints,
  language, pasted lyrics, effort), style dropdown. Done items: *Open & edit* (the Studio, every
  setting), *Publish audio + timing*.
- Whole queue: Pause all, Resume all, Retry failed, Cancel all, Clear finished, and *At once*
  (1-4 songs worked on side by side, default 3).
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
| Tests | `src/utils/batchImport.test.ts`, `src/utils/batchStyles.test.ts`, `src/components/batchRender.test.tsx` |

- **Retries**: a failed try waits 4 s, then 8 s (x3 for a rate limit, +-15 % jitter) and tries again,
  3 tries in all; then the item is *Failed* with its error until *Retry*. A rate limit also holds back
  new starts for that wait. Unsupported / missing files are not retried. Other items never wait on a
  failed one.
- **Memory**: reading the audio of a song / video is the heavy step, so only 1 (phones) or 2
  (computers) decode at once; everything after (song search, transcription, sync) runs fully side by
  side.
- **Reload**: the queue (localStorage `starplaylist.batchQueue.v1`) and the picked files (IndexedDB
  `starplaylist_batch_v1`) are kept until an item is done; after a reload unfinished items start
  again from the beginning once the app has signed in. Pausing an item the AI is working on stops
  that work; resuming starts it again.
- Finished songs are saved like a normal import (audio on this device, project in the cloud, audio
  shared) but are not opened, so the Studio is never interrupted.
- Harness: `vite --mode harness`, `/?harness=batch&view=queue` or `&view=recent` (mocked AI).
