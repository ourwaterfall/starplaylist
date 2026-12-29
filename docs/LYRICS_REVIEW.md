# AI Review & Fix (Lyrics Review agent)

An agent that reviews the selected edit's whole lyrics against its audio and the official lyrics,
adds every missing word, fixes wrong words and timing, and verifies the lyrics are complete. You
watch it work: every step, finding and fix streams into a live panel and the preview jumps to each fix.

## Use it

- Lyrics tab → **AI Review & Fix** (under *AI: find song + sync*). Needs the project's audio in this
  browser and some lyrics.
- **Review & fix automatically after every lyrics generation** (checkbox under the button, on by
  default): runs after an import and after *Find song + sync*.
- The panel: *Live* (steps + log; click a fix to jump to it), *Changes* (word diff: added green, fixed
  amber with the old word struck through; undo per fix), report card (completeness before → after,
  timing confidence, counts, what is still not right) with **Undo all** / **Keep changes**.
- The whole review is one undo step (Ctrl/Cmd+Z) as well. Cancel or an error puts the lyrics back.
- Locked lines are never changed.

## How it works

`POST /api/lyrics-review` (multipart: clip WAV, `linesJson`, `durationSec`, `vocalPhrasesJson`,
`titleHint`, `artistHint`, `lrclibId`, `officialLyrics`, `maxRounds`, `includeLocked`, `finalCheck`)
answers with Server-Sent Events: `step`, `log`, `progress`, `window`, `fix`, `lines`, `verify`,
`report`, `error` (+ `: ping` every 10 s).

1. **Reference** – official lyrics: client-provided → LRCLIB synced (repeats written out) → LRCLIB
   plain → Genius. Free, no key. Repeat marks (`(x2)`, `[Chorus x2]`, an empty `[Chorus]`) are written
   out (`src/utils/lyricRepeats.ts`).
2. **Compare** – word-level fuzzy / sound-alike alignment of the current words to the reference
   (`diffWithReference`): missing words grouped by the slot they belong in, collapsed repeats (the slot
   with the most room wins between identical copies), misspelled / wrong words, coverage.
3. **Gaps** – vocal activity (the app's energy analysis) with no word on it.
4. **Re-listen** – only those windows (padded, ≤ 24 s, 2 at a time) go to Gemini with the surrounding
   lyrics and the expected official words; it returns every sung word with ms timing.
   `applyHeardWords` adds heard words the lyrics lack (official spelling when they are official
   words) and respells a word only when the re-listen heard the official word at that moment.
5. **Re-time** – structural repair on the server (order, overlaps, zero-length, past the end); then the
   browser runs the in-browser precision alignment on the changed lines (`runPrecisionOnBuffer`).
6. **Verify** – coverage, uncovered singing, lyrics ending early, timing structure; failures loop back
   to 4 (default 3 rounds; a window heard twice with nothing new is not asked again). Then official
   words nobody heard go in only into an anchored slot with room and singing (marked "official lyrics;
   sung too softly"), never a whole line. A final whole-clip Gemini check (2-minute pieces for long
   songs) can flag spots, which are re-heard once.

Safety: no word is added that was not heard, except an official word in an anchored slot with singing;
a heard word that is not in the official lyrics is only added as a 2+ word run in a stretch where no
official word is expected (ad-libs, a repeat the sheet writes once); every change is a fix with
before/after, undoable on its own.

Free: Gemini through the server's `GEMINI_API_KEY` with the app's model fallback chain; rate limits are
waited out (Retry-After honoured, up to 3 tries per window) and shown in the log. No key: the review
still runs on the official lyrics + audio analysis and says re-listening needs the key. A bad key,
billing or permission error stops with a clear message.

## Manual lyrics (paste the full lyrics)

For a project whose song is already loaded: Lyrics tab → **Paste lyrics** (toolbar, or the empty
state). Paste the song's full plain-text lyrics and press **Verify & sync lyrics**. The pasted words
and line breaks are the lyrics — the agent only adds the timing and completes the edit:

1. **Your pasted lyrics** – repeat marks written out (`(x2)`, `[Chorus x2]`), section headers
   (`[Verse 1]`, `Bridge:`) become line labels, LRC `[mm:ss.xx]` / `<mm:ss.xx>` timestamps and
   non-lyric lines are dropped; every word, spelling, casing and line break is kept exactly.
2. **Timing** – lines are placed on the singing (energy analysis), the AI word-timing pass
   (`/api/refine-timing`, `quality: precise`) times the pasted words against the heard vocals (the
   heard timing is mapped onto the exact pasted words; lines the sheet lacks are dropped, heard
   mis-spellings never replace the pasted spelling), then the in-browser precision alignment
   re-times every word on this device. No server key: timed on this device only.
3. **Verification** – the Lyrics Review agent above runs with the pasted text as the official lyrics
   (missing words in gaps of singing, stray/wrong words, re-listens, re-times, final check). If the
   server AI is unavailable, the panel says plainly that AI verification needs the AI Review
   available and keeps the timing done on this device. Every fix streams into the same panel.
4. **Complete & accurate check** – completeness against the pasted words, timing health and a
   0–100 quality score (before → after); the report card shows `PASTED LYRICS · AI VERIFIED`.

The whole run is one undo step; **Undo all** (or Cancel / an error) puts the project's lyrics from
before the paste back. The result is saved in the project like any other lyrics edit.

## Files

- `src/utils/lyricsReview.ts` – pure decisions (diff, windows, apply, fill, sanitize, verify, undo, diff view)
- `src/server/lyricsReview.ts` – the agent loop (deps injected); `lyricsReviewRoute.ts` – SSE route;
  `lyricsReviewPrompts.ts` – Gemini prompts / schemas / answer parsing
- `src/utils/lyricsReviewClient.ts` – browser client (stream, precise re-time, verify);
  `lyricsReviewState.ts` – panel reducer; `src/components/LyricsReviewPanel.tsx` – the panel
- Manual lyrics: `src/utils/manualLyrics.ts` (parse, seed, exact-word mapping), `manualLyricsClient.ts`
  (AI word timing → precision → review → report), `src/components/ManualLyricsModal.tsx`;
  `src/utils/manualLyrics.test.ts` (parser, seed, mapping, orchestration, real review loop over SSE)
- Harness: `vite --mode harness`, `/?harness=lyrics-review` (mocked Gemini);
  `scripts/lyrics-review/screens.mjs` for screenshots + a recording
