/**
 * The words Gemini is given for lyric transcription and alignment (server.ts sends them).
 *
 * Kept here, pure, so the anti-hallucination rules are tested: "random lyrics that do not match"
 * comes from a model writing a plausible song instead of what is sung (from memory of a song it
 * guesses, from an unverified web note, or to fill a line it could not hear). Every prompt says:
 * write only what is audible, never fill in from memory, and a reference that does not match the
 * vocals loses to the vocals.
 */

/** Rules shared by every prompt that writes lyric words. */
export const HEARD_ONLY_RULES =
  'Write only words you actually hear sung in THIS audio. Never fill in, complete or "correct" lines from memory of a song you think this is. ' +
  'If a passage is unclear, write your closest hearing of it (or leave it out); never invent a plausible-sounding line. ' +
  'The audio may be sped up, slowed, pitch-shifted (nightcore / sped-up edits) or a short clip that starts mid-song: transcribe it as heard.';

/** Stage 1: plain verbatim transcription (no timing). */
export function verbatimTranscribePrompt(languageHint?: string): string {
  return (
    'Transcribe the sung lyrics in this audio VERBATIM, word for word, one sung phrase per line. ' +
    HEARD_ONLY_RULES +
    ' Write repeated lines every time they are sung. Do not add titles, section labels or commentary. Ignore purely instrumental sections.' +
    (languageHint ? ` Primary language hint: ${languageHint}.` : '')
  );
}

export interface AlignmentPromptParams {
  durationSec: number;
  fileName: string;
  titleHint: string;
  artistHint: string;
  languageHint: string;
  energySummaryText: string;
  verbatimTranscript: string;
  /** Free-text notes from a quick web search. */
  webVerifiedNotes?: string;
  /**
   * The notes come from a source that was checked against this audio. When false (default) they are
   * only spelling hints: an unverified search can name the wrong song, and its "corrections" then
   * replace what is sung with another song's lines.
   */
  webNotesVerified?: boolean;
  officialLyrics?: string;
  videoReferenceUsed?: boolean;
  /** Where `verbatimTranscript` came from (see LyricsReferenceKind); default: this audio's transcript. */
  referenceKind?: LyricsReferenceKind;
}

export function buildAlignmentPromptLines(params: AlignmentPromptParams): string[] {
  const {
    durationSec,
    fileName,
    titleHint,
    artistHint,
    languageHint,
    energySummaryText,
    verbatimTranscript,
    webVerifiedNotes,
    webNotesVerified,
    officialLyrics,
    videoReferenceUsed,
    referenceKind,
  } = params;
  const kind: LyricsReferenceKind = videoReferenceUsed ? 'video' : referenceKind ?? 'transcript';

  const transcriptBlock = !verbatimTranscript
    ? `\nNo transcript is available: listen closely and transcribe every sung lyric line, including repeated choruses, ad-libs and contractions. ${HEARD_ONLY_RULES}`
    : kind === 'video'
      ? `\nOn-screen lyrics automatically read from the imported video (high-accuracy wording reference):\n"""\n${verbatimTranscript}\n"""\nUse these on-screen video lyrics as your primary wording and spelling reference, while listening closely to the vocals to fix any minor OCR typos, restore any repeated/skipped/ad-lib lines actually sung in the audio, and lock EVERY word precisely to the sung audio timestamps.`
      : kind === 'user' || kind === 'verified'
        ? `\n${kind === 'user' ? 'Lyrics the user provided for this audio' : "The song's real lyrics, confirmed against this audio"} (authoritative wording):\n"""\n${verbatimTranscript}\n"""\nKeep these words and their spelling; write each line in the order and as many times as it is sung here, skip lines that are not sung in this audio (it may be a clip), and time EVERY word to the vocals.`
        : kind === 'draft'
          ? `\nA quick draft transcript (may be PARTIAL — e.g. only the first lines — or misheard):\n"""\n${verbatimTranscript}\n"""\nUse it only as a spelling hint. Listen to the WHOLE audio and transcribe every sung line, including all the lines the draft is missing. ${HEARD_ONLY_RULES}`
          : `\nVerbatim vocal transcript from this exact audio:\n"""\n${verbatimTranscript}\n"""\nThis is what is sung. Fix only clear mishearings (using the official lyrics if provided); never replace a heard line with a different line from a reference. Honour every sung word, ad-lib, repeated hook and skipped verse.`;

  return [
    `Analyze the attached audio carefully. Exact audio duration is ${durationSec.toFixed(2)} seconds.`,
    `Original file name: "${fileName}".`,
    titleHint ? `User title hint: "${titleHint}".` : '',
    artistHint ? `User artist hint: "${artistHint}".` : '',
    languageHint ? `Language hint: "${languageHint}".` : '',
    energySummaryText,
    webVerifiedNotes
      ? webNotesVerified
        ? `\nVerified song identity & lyric reference:\n"""\n${webVerifiedNotes.slice(0, 6500)}\n"""\nUse this reference to confirm exact spelling, slang, song title, artist, album, and BPM — ONLY include lines actually sung in THIS audio clip in the exact order heard.`
        : `\nUnverified web notes (may be about a DIFFERENT song):\n"""\n${webVerifiedNotes.slice(0, 3000)}\n"""\nUse them only to spell a word you clearly hear. Never copy a line from them that is not sung in this audio.`
      : '',
    officialLyrics
      ? `\nOfficial lyrics from LRCLIB (human-made; spellings to prefer, but only lines actually sung in THIS clip, in the order heard; a line sung twice in the clip is written twice; its timestamps, if any, are for the ORIGINAL recording and must not be copied). The clip can be ANY part of the song (a later verse, a bridge, the last chorus): find the part from the words you hear, never assume it is the song's beginning or its first chorus:\n"""\n${officialLyrics.slice(0, 6000)}\n"""`
      : '',
    transcriptBlock,
    '\nTiming rules (karaoke grade — every number is checked against the waveform):',
    `1. All times are SECONDS measured from the first sample of THIS audio file (not the original full song), with millisecond precision (3 decimals, e.g. 12.345), strictly between 0.000 and ${durationSec.toFixed(3)}.`,
    '2. Detect real instrumental intros, drops and outros — never start lyrics at 0.000 unless singing literally begins at 0.000.',
    '3. Line `start` = the moment the first consonant/vowel of the line is heard (use the vocal-band phrase windows and onset markers as hints). Line `end` = when its last syllable stops sounding.',
    '4. Lines never overlap: line[i].start >= line[i-1].end. Times always increase.',
    '5. Break long sung lines into natural rhythmic phrases (2–7 words).',
    '6. `words` must list every whitespace-separated token of `text`, same order and spelling, one entry each. Time each word where it is actually sung: fast rap syllables, breaths, pauses, syncopation and held notes must show. NEVER space words evenly or derive them from the tempo.',
    '7. Held / sustained notes ("OOOHHH", "MEEE"): the word ends when the note stops, not when the next word starts.',
    '8. Backing vocals / ad-libs go in [brackets] inside the line where they are heard; repeated hooks are written out each time they are sung.',
    '9. Re-anchor on every phrase: no drift later or earlier across verses and choruses.',
    '10. Identify the actual song title and artist if confidently recognized (`isIdentified: true` only when certain).',
    '11. COMPLETENESS: every sung word appears exactly once in order, including short words (a, I, to, the, so, and), contractions, repeated lines and repeated choruses (write each repeat out again, never merge or skip a repeat because it was already written above), and lines that start or end at the clip edges. Before answering, listen through once more and add anything you left out.',
    '12. TEMPO: this upload may be sped up, slowed, pitched or edited and may start mid-song. NEVER use timings you remember from the original recording or from any lyrics site; measure every time from THIS audio. Report the speed you hear in `playbackSpeed`.',
    `13. ONLY WHAT IS SUNG: ${HEARD_ONLY_RULES} When a reference above disagrees with the vocals, the vocals win; output no line for a stretch where nobody sings.`,
  ].filter(Boolean);
}

/**
 * What the `existingLyrics` sent with a sync request are:
 *  - user: pasted by the user (authoritative wording),
 *  - video: read from the video's on-screen lyrics,
 *  - verified: the real song's lyrics, confirmed against the audio (LRCLIB / lyrics.ovh),
 *  - draft: the find-song agent's own quick transcript (can be partial or misheard), so the audio
 *    is still transcribed; before, a draft of the first lines was treated as the full lyrics,
 *  - transcript: this audio's own verbatim transcription (server Stage 1).
 */
export type LyricsReferenceKind = 'user' | 'video' | 'verified' | 'draft' | 'transcript';

export function readLyricsKind(raw: unknown, hasLyrics: boolean, videoReferenceUsed: boolean): LyricsReferenceKind {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'user' || v === 'video' || v === 'verified' || v === 'draft') return v;
  if (!hasLyrics) return 'transcript';
  // Older clients sent lyrics only when pasted by the user or read from the video.
  return videoReferenceUsed ? 'video' : 'user';
}
