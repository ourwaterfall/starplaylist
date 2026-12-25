/** Caps for each slow import step (2026-12-23). Optional steps are skipped past their cap. */
export const STEP_LIMITS = {
  /** decoding the file (required: past this the try fails and the queue retries) */
  extractMs: 180_000,
  /** on-screen lyric scan of a video (optional) */
  videoScanMs: 35_000,
  /** Shazam fingerprints (optional) */
  shazamMs: 20_000,
  /** find-song agent, which normally takes up to ~2.5 min (optional: lyrics then come from the audio) */
  identifyMs: 200_000,
  /**
   * deep sync after the lyrics are made (optional: the synced lyrics are kept). 6 min since the 5x
   * effort (2026-12-24): one server gather is capped below its 5 min request limit, plus the close-up.
   */
  deepSyncMs: 360_000,
  /** add missing words after the sync (optional: the lyrics are kept as they are) */
  fillMissingMs: 360_000,
} as const;
