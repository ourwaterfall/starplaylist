// Clip 1000040070 ("La Seine (and I)", ourplaylist v2 preview, 21.504 s): the synced LRC of the song
// (lrclib 38625670) and the word times the transcription gave for the clip.
//
// The clip starts mid-song at "I feel alive when I'm beside" and ends in the middle of "I don't know,
// don't know, so don't ask me why": the LRC's next three lines ("...so don't ask me why" and two
// "That's how we are, the Seine and I") are sung after the cut. The export played all eight of those
// LRC lines: from 19.3 s to the end it showed two full repeats (about 38 words) in 2.2 s, screens of
// 0.03-0.15 s, while only "I don't know," is really sung at the end.
export const CLIP_1000040070_DURATION = 21.504;

export const CLIP_1000040070_LRC = `[00:09.95]She's resplendent, so confident
[00:13.55]La Seine, La Seine, La Seine
[00:18.90]I realize I'm hypnotized
[00:21.66]La Seine, La Seine, La Seine
[00:27.00]I hear the moon singing a tune
[00:30.79]La Seine, La Seine, La Seine
[00:35.26]Is she devine? Is it the wine?
[00:38.88]La Seine, La Seine, La Seine
[00:43.37]I don't know, don't know, so don't ask me why
[00:46.92]That's how we are, the Seine and I
[00:51.52]I don't know, don't know, so don't ask me why
[00:55.17]That's how we are, the Seine and I
[01:02.36]I feel alive when I'm beside
[01:06.84]La Seine, La Seine, La Seine
[01:10.56]From this angle like an angel
[01:15.01]La Seine, La Seine, La Seine
[01:18.66]I don't know, don't know, so don't ask me why
[01:23.18]That's how we are, the Seine and I
[01:27.66]I don't know, don't know, so don't ask me why
[01:31.25]That's how we are, the Seine and I
[01:39.43]Upon the bridge
[01:41.24]Between the waves
[01:43.00]The air we breathe
[01:50.08]Learn to forgive upon the bridge
[02:01.84]That's how we are, the Seine and I
[02:09.99]That's how we are, the Seine and I
[02:18.03]That's how we are, the Seine and I
[02:27.18]That's how we are, the Seine and I
[02:30.71]`;

/** Words the transcription heard in the clip (it mishears the "La Seine" hooks as "nothing"). */
export const CLIP_1000040070_HEARD: Array<[string, number, number]> = [
  ['I', 4.62, 4.74],
  ['feel', 4.92, 5.2],
  ['alive', 5.24, 6.26],
  ['when', 6.66, 6.86],
  ["I'm", 6.94, 7.16],
  ['beside', 7.22, 8.22],
  ['nothing,', 8.58, 9.46],
  ['nothing,', 9.62, 10.5],
  ['nothing.', 10.68, 11.46],
  ['From', 13.04, 13.32],
  ['this', 13.38, 13.58],
  ['angle,', 13.68, 14.38],
  ['like', 15.26, 15.52],
  ['an', 15.56, 15.68],
  ['angel.', 15.8, 16.26],
  ['Nothing,', 17.04, 17.92],
  ['nothing,', 18.12, 18.9],
  ['nothing.', 19.16, 20.1],
  ['I', 20.8, 21.0],
  ["don't", 21.06, 21.28],
  ['know-', 21.32, 21.38],
];
