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

## v3 engine vs the previous pipeline (Dec 2026, `compareV3.ts`)

```
npx tsx scripts/sync-eval/compareV3.ts <wav dir> [--seeds 25] [--json out.json]
```

`old` = main @ 472a0b1 (`finalizeSyncedLines`, called the way the app called it, with the speed the
AI said it heard). `v3` = `finalizeSyncV3` (src/utils/syncEngineV3.ts). Same simulated AI output for
both, 25 seeds, 40 ms reveal lead, scored on every reliable GT word. early = shown > 100 ms before
it is sung. Only the two clips with audio (1000032983, 1000032984) let v3's audio check act; the
three older clips have no WAV here, so v3 falls back to its consistency rules only.

New scenario `wrongHint`: the AI hears the words at the right times (±150 ms, 8 % dropped) but
reports the wrong playback speed (1.0 on a sped-up clip / 1.25 on a 1.0 clip). This reproduces the
post-PR-94 export (1000032987): every line placed at the original song's tempo.

| scenario (all 5 clips) | recall old → v3 | start MAE old → v3 | ≤ 50 ms | ≤ 100 ms | early |
|---|---|---|---|---|---|
| clean | 100 → 100 % | 75 → 75 ms | 81 → 81 % | 86.8 → 86.8 % | 12.4 → 12.4 % |
| jitter (±150 ms, 8 % dropped) | 99.2 → 99.2 % | 114 → 114 ms | 30.5 → 30.5 % | 59.9 → 59.9 % | 34.7 → 34.7 % |
| dropWords (15 % + a line) | 97.1 → 97.1 % | 225 → 225 ms | 26.7 → 26.7 % | 52.5 → 52.5 % | 38.3 → 38.3 % |
| **wrongHint** | 98.7 → 98.8 % | **1589 → 704 ms** | 3.1 → 21 % | 6.6 → 42.3 % | 34.7 → 46 % |
| tempo (AI at original tempo, speed right) | 98.9 → 98.9 % | 171 → 171 ms | 25.7 → 25.7 % | 50.9 → 50.9 % | 30.7 → 30.7 % |
| **tempoNoHint** (AI at original tempo, says 1.0) | 98 → 98.1 % | **1315 → 1030 ms** | 4.2 → 8.2 % | 8.3 → 14.7 % | 1.2 → 6.4 % |

The sped-up chorus clip (1000032984, the audio of the new export): wrongHint **1976 → 181 ms**
(≤ 100 ms 8 → 58 %), tempoNoHint **1842 → 462 ms**; every other scenario identical to old.
The pre-chorus clip (1000032983, dense backing vocals, 1.0x): wrongHint 2026 → 1505 ms, the rest
identical (its full-mix energy is too noisy for the audio check to overrule a claimed speed-up).
The "early" share rises where v3 fixes a late timing: words move from far too late to ±jitter.

Real app exports of the same audio (`real_exports.json`, on-screen reveals vs GT): before PR 94
16/26 words shown, 1914 ms MAE; after PR 94 (1000032987) 16/26 shown, 2558 ms MAE, 92 % of shown
words late, the last line never shown and two words flashed for under a frame at 15.5 s.

## Improve sync (Dec 22 2026, `improveSyncEval.ts`)

```
npx tsx scripts/sync-eval/improveSyncEval.ts
```

Fixture `src/utils/__fixtures__/improve-sync-sped-up-clip.json`: the user's sped-up edit (43 s), exported
after PR 104. `old` = the moment each word first appears in that export (10 fps). Candidates = word
timestamps of faster-whisper small.en and medium.en (CPU) of the same audio. GT = the mean of the two
models where both heard the word (72 of 97 words; backing chants, a duplicated line and words the
sheet spells differently from what is sung are not scored). Text is ROT13 (edit distance unchanged).

| timing | MAE | ≤150 ms | early > 150 ms | worst |
|---|---|---|---|---|
| exported (old) | 973 ms | 22 % | 50 % | 3530 ms |
| Improve sync, small.en only | 110 ms | 89 % | 6 % | 1560 ms |
| Improve sync, medium.en only | 51 ms | 93 % | 0 % | 470 ms |
| Improve sync, both | 13 ms* | 100 % | 0 % | 141 ms |
| both + the old timing as a third (wrong) source | 36 ms | 96 % | 1 % | 399 ms |

\* not independent: the GT is built from the same two models. The leave-one-out rows are the honest
measure. The old export was 1.2–3.5 s early from 0:00–0:21, right from 0:21–0:32 and 0.5–1.7 s late
from 0:32 on (a ~6 % tempo error plus rushed lines); the renderer itself shows each word at its stored
time (see the renderer test in improveSync.test.ts), so the error was in the stored timing.
