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
