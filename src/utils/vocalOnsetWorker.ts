/// <reference lib="webworker" />
/**
 * Vocal onset analysis off the main thread (a budget phone's UI never freezes while a song is analysed).
 * In: { id, samples: Float32Array (mono), sr }. Out: { id, env, fps, t0 } or { id, error }.
 */
import { vocalOnsetEnvelope } from './vocalOnsets';

self.onmessage = (e: MessageEvent<{ id: number; samples: Float32Array; sr: number }>) => {
  const { id, samples, sr } = e.data;
  try {
    const r = vocalOnsetEnvelope(samples, sr);
    (self as unknown as Worker).postMessage({ id, env: r.env, fps: r.fps, t0: r.t0 }, [r.env.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
