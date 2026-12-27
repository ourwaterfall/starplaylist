# Export queue

Render many videos in the background (several projects, several versions of one project) while
you keep using Cadence.

## Using it

- **Export → Export now**: renders next (after the job already rendering), downloads when ready.
- **Export → Add to queue**: lines the video up behind the others.
- **Export → Add variants…**: tick aspect ratios (16:9, 9:16, 1:1, 4:3), resolutions, frame rates
  and any of the project's styles; one job is queued per combination (max 24 per add).
- The **queue button** in the header (list icon) opens the queue from any screen. The ring shows the
  running export's progress, the badge how many are in progress (or ready and not downloaded yet).
- Each job: thumbnail, status, progress bar with %, time left and speed; Cancel, Retry / Render
  again, Move up / down (waiting jobs), Remove, Download, Share. "Download all" and "Clear finished".
- Settings in the queue: download each video when ready, keep the screen on while exporting,
  "video ready" notifications.

## How it works

| Piece | File |
| --- | --- |
| Pure rules: statuses, order, variants, resume, (de)serialisation | `src/utils/exportQueue/queueModel.ts` |
| Engine: one job at a time, persistence, cancel / retry / remove, file clean-up | `src/utils/exportQueue/queueManager.ts` |
| IndexedDB store (`cadence_export_queue_v1`: `jobs` + `blobs`) | `src/utils/exportQueue/queueStore.ts` |
| Collecting inputs when queued / rebuilding them when rendering | `src/utils/exportQueue/jobInputs.ts` |
| App-wide instance: real renderer, tabs, toasts, notifications, wake lock | `src/utils/exportQueue/browserQueue.ts` |
| Notifications + worker | `src/utils/exportQueue/notify.ts`, `public/export-sw.js` |
| UI | `src/components/exportQueue/*`, `src/components/ExportView.tsx` |
| Tests | `src/utils/exportQueue.test.ts` |

- **Snapshot**: adding a job deep-copies the project (lyrics, timing, active style with every nested
  setting, aspect ratio). The song file, the preview's background video, the style panel's moving
  background video and the background photos / CD art are copied into the queue store, de-duplicated
  by content (ten variants of one song store it once). Later edits, project switches or deleted
  photos do not change queued jobs. (ourplaylist / thunderclouds clip libraries and GIF backgrounds
  are still read from the asset store by id when the job renders.)
- **Song files stay reachable until the export finishes** (fix, Dec 27 2026): the queue's store keeps
  every input file in memory for the session as well as in IndexedDB, so a store that is refused,
  full or slow (AI Studio's cross-site preview frame, private mode, a busy phone) never loses a song
  mid-session. A save that hangs makes the store sit out for 60 s instead of for the rest of the
  session (before, one slow save made every later read of an already-saved song come back empty:
  "The song file for this export is missing", and Retry failed the same way). Songs the store refuses
  also get a short-lived server copy (`/api/export-media`, `src/server/exportMediaStash.ts`, 6 h,
  checked against the file's fingerprint) that a reloaded page reads back. If the queue's copy is gone
  anyway, rendering and Retry look the song up again: this visit's copy (`src/utils/sessionMedia.ts`,
  filled by every `saveLocalMediaBlob`, so batch songs whose upload was deleted are covered), the
  project's local copy, then its cloud copy. The queue's note says which case it is (refused / full /
  slow) and, inside a frame, offers "Open in its own tab". Settings and the queue show the app build
  (short commit + build time). Reproduce with `vite --mode harness` and `?harness=export-missing&storage=stall`.
- **Rendering**: the same `exportLyricVideo` pipeline as before (renderLyricFrame → WebCodecs H.264
  → mediabunny MP4, realtime MediaRecorder fallback) on its own offscreen canvas, never the visible
  preview, so preview == export. One job at a time (phones have one or two hardware encoder sessions
  and little memory). Frames yield through a MessageChannel (not timer-throttled in a background tab);
  while you touch the screen each frame gives the UI ~20 ms so editing stays smooth.
- **Memory**: finished videos go straight to IndexedDB (disk-backed) and are read back only to
  download / share; decoded photos are freed after each job. If storage is full the video is kept for
  the session only and the job says so after a reload.
- **Resume**: jobs, settings and files persist. When Cadence opens again, a job that was mid-render
  starts again from frame 0; waiting jobs follow; finished files stay downloadable until removed.
- **Several tabs**: a Web Lock makes exactly one tab render; the others show its progress
  (BroadcastChannel), can add jobs, and take over automatically when that tab closes.
- **Leaving**: closing the Export screen or switching projects never stops anything. A leave-page
  warning shows while jobs are pending. Browsers pause JavaScript when the app is fully closed or the
  phone sleeps the tab, so the UI says: keep Cadence open for fastest exports; unfinished exports
  resume when you come back.
- **Notifications**: permission is asked on the first add (it needs a tap). A system notification is
  shown when a video is ready or fails while Cadence is not on screen; on Android it goes through the
  tiny worker (no fetch handler, no caching). Tapping it focuses Cadence and opens the queue. Inside an
  embedding iframe the browser may refuse notifications; the in-app toast always shows.
