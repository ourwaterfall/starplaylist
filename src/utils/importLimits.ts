/** Caps for each slow import step (2026-12-23). Optional steps are skipped past their cap. */
export const STEP_LIMITS = {
  /** decoding the file (required: past this the try fails and the queue retries) */
  extractMs: 180_000,
  /** on-screen lyric scan of a video (optional) */
  videoScanMs: 35_000,
  /** Shazam fingerprints (optional) */
  shazamMs: 20_000,
  /** find-song agent (optional: lyrics then come from the audio) */
  identifyMs: 90_000,
  /** deep sync after the lyrics are made (optional: the synced lyrics are kept) */
  deepSyncMs: 150_000,
} as const;
