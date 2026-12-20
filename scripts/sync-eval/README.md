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

---

## Audio alignment (vocalAlign.ts) — line timing from the audio itself

`finalizeSyncedLines` now re-times every line onto the vocals it finds in the decoded song
(`analyzeVocalActivity` + `alignLinesToVocals`). The AI / LRCLIB times are only a prior.

### Synthetic songs (`npx tsx scripts/sync-eval/vocalAlignEval.ts`)

Seven generated songs (formant "voice" with vibrato, centred, over kick/snare/hats/bass and a wide
pad; variants: loud, buried vocal, fast + back-to-back lines, slow ballad with a 16 s break, 32 s
intro, a centred lead synth playing in every gap, fast + buried). Line starts are known exactly.
"before" = the app pipeline without audio alignment, "after" = with it. Mean absolute line-start
error over all songs:

| AI times | before | after | after ≤ 0.3 s | word starts before → after |
|---|---|---|---|---|
| exact | 0.00 s | 0.10 s | 89 % | 0.08 → 0.32 s |
| drift +5 % / −10 % / +15 % | 2.4 / 4.9 / 4.0 s | 0.10 / 0.13 / 0.10 s | 86–89 % | → 0.32–0.35 s |
| offset +3 s / −3 s | 3.0 s | 0.10 s | 89 % | → 0.32 s |
| drift 10 % and −3 s | 2.4 s | 0.10 s | 89 % | → 0.32 s |
| 30 % of lines without a time (+8 % drift, +1.5 s) | 6.1 s | 0.34 s | 86 % | → 0.47 s |
| ±1 s jitter | 0.47 s | 0.20 s | 78 % | 0.45 → 0.38 s |
| shuffled / evenly spread / no times | 11.5 / 7.9 / 7.2 s | 1.6 s | 71 % | → 1.6 s |
| random (sorted) times | 11.1 s | 2.4 s | 65 % | → 2.4 s |

Known weak spots: with **no usable AI times**, the "lead synth" song (a centred, tonal
instrument playing in every gap) is mis-aligned (≈ 9.6 s); with AI times it is fine (0.26 s).
Word times inside a line are a syllable-weighted spread over the line's voiced segments
(≈ 0.3 s mean on these songs), not a word-level aligner.

### Real recording (public domain): U.S. Navy Band, "The Star-Spangled Banner", solo vocalist

https://commons.wikimedia.org/wiki/File:%22The_Star-Spangled_Banner%22_-_Solo_vocalist_-_U.S._Navy_Band.oga
(work of the U.S. federal government). Truth (`gt_navy_anthem_lines.json`): line starts from
torchaudio `WAV2VEC2_ASR_BASE_960H` CTC forced alignment of the known lyrics (faster-whisper
`base.en` word times were also taken; its first word of each segment snaps to the segment start, so
it was only used as a cross-check — it agreed except on those clamped words).

| AI times | before | after | lines ≤ 0.3 s | worst line |
|---|---|---|---|---|
| exact / drift 5–15 % / ±3 s / missing 30 % / ±1 s jitter | 0–5.5 s | **0.19 s** | 5/8 | 0.44 s |
| shuffled / evenly spread / none | 2.3–8.2 s | 0.22 s | 4/8 | 0.44 s |

The two 0.44 s lines are held opening vowels ("Oh", "O say") where the aligner puts the start at
the first vocal energy and CTC fires later; which one is right was not established.

A choral + concert band version (U.S. Army Field Band) is much harder: the vocal detector only
found about half the singing (brass is tonal and centred). With AI times it landed 0.7–1.5 s from
rough Whisper line starts (truth itself ±0.5 s); with no usable AI times the aligner declines
("vocals did not fit the lyrics") and leaves the lines as the repair made them.
