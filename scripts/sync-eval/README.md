# Lyric sync evaluation (offline)

Measures word-start timing error without a Gemini key.

```
# 16 kHz mono WAVs named <clip>.wav (ffmpeg -i clip.mp4 -vn -ac 1 -ar 16000 clip.wav)
npx tsx scripts/sync-eval/evaluate.ts <wav dir> [--json results.json] [--tuning '{"lineMatch":true}']
```

## Ground truth

| file | clip | how it was made |
|---|---|---|
| `gt_1000032475.json` | rap clip ("Btchs ain't sht …") | torchaudio `MMS_FA` forced alignment on CPU (words with score < 0.05 not scored). Cross-checked against the reference video's on-screen word reveals: 20/27 words have a reveal within 150 ms, mean difference 43 ms. |
| `gt_1000032461.json` | "you're my flash … OOOHHHH … i got all i need when i got you and i" | Human-made: the moment each word first appears on screen in the reference video, read from frames at 10 fps (±50 ms). Forced alignment failed on this sung, edited clip. |
| `gt_1000032462.json` | "BRING ME TO LIFE [wake me up] … I CAN'T WAKE UP …" | Same on-screen method. |
| `gt_1000032984.json` | chorus of a pop song, app export, **sped up ~1.27× vs the original** (26 words, 16 scored) | LRCLIB line text aligned with torchaudio `MMS_FA` on a Demucs (htdemucs) vocal stem, each line constrained to its vocal phrase. Words with align score < 0.05 / squeezed are not scored. Carries the real LRCLIB line times (`lrc`). |
| `gt_1000032983.json` | pre-chorus + chorus of a pop song, app export, original speed (66 words, 42 scored) | Same, each line constrained to its LRC window (offset fitted from 4 confident lines). Dense backing chant: lowest-confidence clip. Carries real LRCLIB line times. |

The two newest files store **placeholder words** (syllable-matched pseudo-words, one per real word, so
syllable-based timing behaves the same) plus a sha1 hash of each real word (`hash`) instead of the
lyrics: lyrics are copyrighted and are not committed. Recall and timing are scored on the
placeholders; the hash lets a real app output be checked against the GT without the text.

## Realistic pipeline scenarios (added Dec 2026, 25 seeds each, whole `finalizeSyncedLines`)

* `dropWords` – the AI skips ~15 % of words and one whole line (what the app exports showed), ±150 ms jitter
* `tempo` – the AI times a sped-up upload at the ORIGINAL song's tempo (the chorus export: its words
  drift later and later); it reports the speed it hears (`playbackSpeed`)

`old` = the pipeline before this change (repair + hard LRCLIB anchors). `new` = + lyric reconciliation
(lyricReconcile.ts), soft anchors (0.3 s), heard-speed fit and in-line rhythm rescale.

| scenario (all 5 clips) | AI output | old pipeline | new pipeline | new, only words the AI gave |
|---|---|---|---|---|
| dropWords: word recall | 72.6 % | 72.6 % | **97.3 %** | – |
| dropWords: start MAE / ≤100 ms | 95 ms / 67 % | 131 ms / 58 % | 200 ms / 56 % (incl. restored words) | **101 ms / 64 %** |
| tempo: start MAE / ≤100 ms | 1355 ms / 6 % | 1354 ms / 7 % | **140 ms / 53 %** | – |
| tempo, sped-up chorus clip only | 1874 ms | 1899 ms | **278 ms** | – |

Restored words are placed from the real lyrics + LRC line times (not heard), so they carry more
error than heard words; without the reconciler they are simply missing. Soft anchoring stops
LRCLIB's own few-hundred-ms stamp errors from pulling good AI lines off (old 131 ms → new 101 ms on
the same words).

Real app exports (the user's two videos, on-screen word reveals read at 10 fps, scored against the
new GT): chorus clip – 16/26 words ever shown (61.5 % recall), shown words 1914 ms MAE, 0 % ≤100 ms;
pre-chorus clip – 17/66 words shown (25.8 %), 490 ms MAE, 11 % ≤100 ms.

## Simulated AI errors (25 seeds each)

* `jitter300` – each word ±300 ms uniform
* `drift` – +50 ms, growing 40 ms per second, ±100 ms jitter
* `even` – correct-ish line bounds (±150 ms), words evenly spaced
* `combined` – drift 25 ms/s + ±200 ms jitter, a third of lines evenly spaced
* `lrcAnchors` – ±300 ms jitter, plus an LRC file for the full song with human line starts (±50 ms), the clip starting 47.3 s in

## Results (mean absolute word-start error, all three clips)

| scenario | raw AI timing | old app pipeline | new default | new + experimental audio snap |
|---|---|---|---|---|
| clean (AI exactly right) | 0 ms | 13 ms | 0 ms | 22 ms |
| jitter ±300 ms | 139 | 137 | 138 | 137 |
| drift | 268 | 270 | 270 | 273 |
| even spacing | 179 | 180 | 180 | 179 |
| combined | 173 | 174 | 179 | 181 |

| scenario | AI words only | + LRCLIB line anchors | + anchors + audio snap |
|---|---|---|---|
| lrcAnchors (all clips) | 138 ms, 40 % ≤ 100 ms | 133 ms, 47 % ≤ 100 ms | 134 ms, 46 % |
| lrcAnchors (flashlight clip) | 141 ms, 39 % | 117 ms, 51 % | 121 ms, 45 % |

Real LRCLIB check (not committed, lyrics are copyrighted): the "Flashlight" LRC located the
flashlight clip (offset −36.75 s, scale 1.000) with 4 of 5 lines anchored, 109 ms RMS from the
human on-screen times. "Bring Me To Life" (a re-edited clip) was correctly rejected (fit too
loose); the censored rap clip found no match.

### What this says

* Onset snapping on **full mixes** does not beat the AI's own timing on these clips: vocal-band
  spectral-flux onsets come ~6 per second (drums, chords, ad-libs), so a ±120 ms window usually
  holds a wrong onset. Even oracle tests (snap to the best onset near a jittered word) gave no
  gain. Harmonic/percussive separation and high-band percussion suppression did not change that.
  On isolated vocals (unit tests with synthetic voice) the same pass halves ±80 ms errors.
  It ships **off** ("Snap words to vocal onsets (experimental)").
* The old pipeline's onset snap moved correct timings by 13–27 ms; the new default does not.
* Human line timing from LRCLIB is the one offline-measurable win.
* Everything Gemini-side (ms schema, indexed per-word pass, chunking, temperature 0, repair)
  could not be measured here: no key in the sandbox.
