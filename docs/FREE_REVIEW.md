# The lyric timing doctor

Added 2026-12-25 after the user's vibey v1 recordings showed words flashing for one or two frames,
lines cut off and skipped to the next line, and single words sitting on screen seconds early.

## What was wrong (root causes)

| Seen in the recordings | Cause | Fix |
|---|---|---|
| "you don't need no papers" showed "you don't need", "no" for one frame, then jumped to "HEY" | A backing line ("hey, hey, oh") overlapped the sung line. `orderLyricsForDisplay` cut the sung line at the backing line's start, so its later words got zero length and were never drawn. | The timing doctor resolves overlaps by moving whichever side needs the smaller shift (a backing / interjection line always yields; display drops one that has no room of its own). No sung word is hidden. |
| "EVERYBODY", "GET", "UP", "KNOW", "WANT", "IT'S", "YOUR", "NEW", "A" flashed for 1–2 frames | Words squeezed into tiny gaps (often official-lyric words filled into a slot with too little room). Display only guaranteed 0.05 s (3 frames) per word. | Every word gets at least 0.12 s on screen (display) / 0.14 s (saved fixes) where the line has room; a run that cannot fit is spread evenly instead of flashing its last words. |
| "I'M" alone on screen for 4 s, "SÉ" 2.5 s early, while the rest of the line waited | The line's first word was stamped long before the rest (on an ad-lib). | A first word ≥ 2.5 s before the second with ≥ 1.5 s of silence after it is moved next to the word that follows. (Held first notes with a breath, ~1.6 s, are real singing and stay.) |
| Lines ending before their last word / covering the next line | Line ends not tied to the words. | A line ends after its last word (+ tail in saved fixes) and never inside the next line. |

All of this lives in `src/utils/lyricTimingDoctor.ts` and runs for **every style** inside
`holdLyricsForDisplay` (cached), so preview and export both get it. Saved lyrics are not changed by
the display pass.

## Measuring

* `npx tsx --test src/utils/displayFlashCutoff.test.ts` – the three recording defects through the real
  display pipeline (fail on main, pass now).

## Round 2 (2026-12-25): crammed hooks, pinned first words, held long words

From the user's recordings 1000033805 (ourplaylist v2, "Angel") and 1000033806 (ilham v5, "Gabriela"):

- **Crammed runs** (`lyricTimingDoctor.ts`, `CRAM_*`): 4+ words under 0.1 s apart with no room ahead
  (stacked against the clip end or the next line) are spread back into the empty time before them, at
  most 0.3 s a word, ending where they ended. The first words of a song never move earlier.
- **Pinned at the clip start**: a first word at 0.00 s with 1.2 s+ to the next word and a 0.6 s+ pause is
  a clamped time (it fell before the clip start) and is moved next to the next word.
- **Held long first words stay**: a first word with a long sung time of its own (1.2 s or 0.35 s a
  syllable, e.g. "Neutralize" for 2.4 s before an instrumental break) is no longer moved as "stray".
- **Import** (`excerptAlign.ts`): words that map past the clip end are spread between the word before
  them and the clip end (≥ 0.12 s apart when there is room) instead of being stacked 0.08 s apart.

Regression tests: `src/utils/syncRound2.test.ts`.
