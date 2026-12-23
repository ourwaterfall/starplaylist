/// <reference lib="webworker" />
/**
 * Beat tracking off the main thread (a budget phone's UI never freezes while a song is analysed).
 * In: { id, samples: Float32Array (mono), sr }. Out: { id, beats, bpm } or { id, error }.
 */
import { trackBeats } from './beatTrack';

self.onmessage = (e: MessageEvent<{ id: number; samples: Float32Array; sr: number }>) => {
  const { id, samples, sr } = e.data;
  try {
    const r = trackBeats(samples, sr);
    (self as unknown as Worker).postMessage({ id, beats: r.beats, bpm: r.bpm });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
