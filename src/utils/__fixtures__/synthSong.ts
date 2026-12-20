/**
 * Synthetic test songs for the vocal aligner: a vowel-like singing voice (harmonics of a
 * vibrato f0 shaped by formants, centred) over a drum / bass / wide pad bed, with known line
 * and word start times. Deterministic for a given seed.
 */
import { estimateSyllables } from '../syncCore.ts';

export interface SynthLine {
  text: string;
  start: number;
  end: number;
  words: Array<{ text: string; start: number; end: number }>;
}

export interface SynthSong {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
  durationSec: number;
  lines: SynthLine[];
}

export interface SynthOptions {
  seed?: number;
  sampleRate?: number;
  lineCount?: number;
  introSec?: number;
  /** Add one long instrumental break (seconds) after the middle line. */
  breakSec?: number;
  bpm?: number;
  /** Vocal level relative to the bed (1 = loud vocal mix, 0.5 = buried). */
  vocalGain?: number;
  /** Seconds-per-syllable range. */
  syllableSec?: [number, number];
  /** Fraction of line gaps that are (almost) zero – lines sung back to back. */
  tightGapRate?: number;
  /** Make the whole song at least this long (fills with more lines). */
  minDurationSec?: number;
  /** A centred, tonal lead synth (sawtooth-like) playing a melody in the intro and between lines. */
  leadInstrument?: boolean;
}

const VOCAB = [
  'love', 'baby', 'tonight', 'forever', 'night', 'fire', 'heart', 'beautiful', 'dancing', 'alone',
  'remember', 'city', 'lights', 'falling', 'hold', 'me', 'closer', 'never', 'let', 'go', 'running',
  'away', 'together', 'golden', 'river', 'sky', 'dream', 'yeah', 'oh', 'stay', 'with', 'you', 'all',
  'the', 'time', 'I', 'feel', 'it', 'coming', 'home', 'again', 'tomorrow', 'shadow', 'summer',
];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const VOWELS: Array<[number, number, number]> = [
  [730, 1090, 2440], // a
  [530, 1840, 2480], // e
  [270, 2290, 3010], // i
  [570, 840, 2410], // o
  [300, 870, 2240], // u
];

export function synthSong(opts: SynthOptions = {}): SynthSong {
  const rand = rng(opts.seed ?? 1);
  const sr = opts.sampleRate ?? 22050;
  const intro = opts.introSec ?? 12;
  const bpm = opts.bpm ?? 100;
  const vg = opts.vocalGain ?? 1;
  const [sylMin, sylMax] = opts.syllableSec ?? [0.18, 0.42];
  const tight = opts.tightGapRate ?? 0.2;
  const lineCount = opts.lineCount ?? 16;

  // Plan lines.
  const lines: SynthLine[] = [];
  const syllables: Array<{ t: number; d: number; f0: number; vowel: number }> = [];
  let t = intro;
  let li = 0;
  while (li < lineCount || (opts.minDurationSec && t < opts.minDurationSec - 8)) {
    const nWords = 3 + Math.floor(rand() * 5);
    const words: SynthLine['words'] = [];
    const lineStart = t;
    const baseF0 = 150 + rand() * 120;
    for (let w = 0; w < nWords; w++) {
      const text = VOCAB[Math.floor(rand() * VOCAB.length)];
      const ns = estimateSyllables(text);
      const ws = t;
      for (let k = 0; k < ns; k++) {
        const d = sylMin + rand() * (sylMax - sylMin) * (w === nWords - 1 && k === ns - 1 ? 2.2 : 1);
        syllables.push({ t, d, f0: baseF0 * (1 + (rand() - 0.5) * 0.25), vowel: Math.floor(rand() * VOWELS.length) });
        t += d + 0.03 + rand() * 0.04;
      }
      words.push({ text, start: ws, end: t - 0.03 });
    }
    lines.push({ text: words.map((w) => w.text).join(' '), start: lineStart, end: t - 0.03, words });
    li++;
    const gap = rand() < tight ? 0.06 + rand() * 0.06 : 0.35 + rand() * 1.4;
    t += gap;
    if (opts.breakSec && li === Math.floor(lineCount / 2)) t += opts.breakSec;
  }
  const durationSec = Math.max(t + 6, opts.minDurationSec ?? 0);
  const n = Math.ceil(durationSec * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  // --- Voice (centred) ---
  for (const s of syllables) {
    const [F1, F2, F3] = VOWELS[s.vowel];
    const i0 = Math.floor(s.t * sr);
    const len = Math.floor(s.d * sr);
    const maxH = Math.floor(4500 / s.f0);
    const amps: number[] = [];
    for (let h = 1; h <= maxH; h++) {
      const f = h * s.f0;
      const g = (fc: number, bw: number) => 1 / (1 + ((f - fc) / bw) ** 2);
      amps.push((g(F1, 90) + 0.7 * g(F2, 110) + 0.4 * g(F3, 150) + 0.04) / Math.sqrt(h));
    }
    let phase = 0;
    for (let i = 0; i < len && i0 + i < n; i++) {
      const tt = i / sr;
      const env = Math.min(1, tt / 0.02) * Math.min(1, (s.d - tt) / 0.04);
      const f0 = s.f0 * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * tt));
      phase += (2 * Math.PI * f0) / sr;
      let v = 0;
      for (let h = 0; h < amps.length; h++) v += amps[h] * Math.sin((h + 1) * phase);
      const x = 0.11 * vg * env * v;
      left[i0 + i] += x;
      right[i0 + i] += x;
    }
  }

  // --- Bed: kick, snare, hats, bass (centred), pad (wide) ---
  const beat = 60 / bpm;
  const nr = rng((opts.seed ?? 1) * 7 + 3);
  for (let bt = 0; bt * beat < durationSec - 0.5; bt++) {
    const bi = Math.floor(bt * beat * sr);
    // kick
    for (let i = 0; i < 0.16 * sr && bi + i < n; i++) {
      const tt = i / sr;
      const x = 0.5 * Math.exp(-tt / 0.05) * Math.sin(2 * Math.PI * (55 + 70 * Math.exp(-tt / 0.02)) * tt);
      left[bi + i] += x;
      right[bi + i] += x;
    }
    // snare on 2 and 4
    if (bt % 2 === 1) {
      for (let i = 0; i < 0.14 * sr && bi + i < n; i++) {
        const tt = i / sr;
        const x = 0.22 * Math.exp(-tt / 0.04) * (nr() * 2 - 1) + 0.12 * Math.exp(-tt / 0.03) * Math.sin(2 * Math.PI * 190 * tt);
        left[bi + i] += x;
        right[bi + i] += x;
      }
    }
    // hats on 8ths (high-ish noise; crude first-difference high-pass)
    for (let h = 0; h < 2; h++) {
      const hi = bi + Math.floor(h * beat * 0.5 * sr);
      let prev = 0;
      for (let i = 0; i < 0.05 * sr && hi + i < n; i++) {
        const w = nr() * 2 - 1;
        const x = 0.08 * Math.exp(-(i / sr) / 0.015) * (w - prev);
        prev = w;
        left[hi + i] += x * 1.2;
        right[hi + i] += x * 0.8;
      }
    }
  }
  // bass: one note per bar
  const bassNotes = [55, 65.4, 73.4, 49];
  for (let bar = 0; bar * 4 * beat < durationSec; bar++) {
    const f = bassNotes[bar % 4];
    const b0 = Math.floor(bar * 4 * beat * sr);
    const len = Math.floor(4 * beat * sr);
    for (let i = 0; i < len && b0 + i < n; i++) {
      const tt = i / sr;
      const x = 0.2 * Math.min(1, tt / 0.01) * Math.exp(-tt / 2) * (Math.sin(2 * Math.PI * f * tt) + 0.3 * Math.sin(4 * Math.PI * f * tt));
      left[b0 + i] += x;
      right[b0 + i] += x;
    }
  }
  // pad: wide chord (decorrelated left/right), always on
  const chords = [
    [220, 277, 330],
    [196, 247, 294],
    [174.6, 220, 262],
    [196, 247, 330],
  ];
  for (let bar = 0; bar * 4 * beat < durationSec; bar++) {
    const ch = chords[bar % 4];
    const b0 = Math.floor(bar * 4 * beat * sr);
    const len = Math.floor(4 * beat * sr);
    for (let i = 0; i < len && b0 + i < n; i++) {
      const tt = (b0 + i) / sr;
      let l = 0;
      let r = 0;
      for (const f of ch) {
        l += Math.sin(2 * Math.PI * f * 1.003 * tt) + 0.3 * Math.sin(4 * Math.PI * f * 1.003 * tt);
        r += Math.sin(2 * Math.PI * f * 0.997 * tt + 1.3) + 0.3 * Math.sin(4 * Math.PI * f * 0.997 * tt + 0.4);
      }
      left[b0 + i] += 0.02 * l;
      right[b0 + i] += 0.02 * r;
    }
  }
  if (opts.leadInstrument) {
    // Melody notes wherever nobody sings (intro, gaps >= 1 s, outro): the hardest decoy.
    const sung: Array<[number, number]> = lines.map((l) => [l.start - 0.3, l.end + 0.3]);
    const notes = [392, 440, 494, 523, 587, 659];
    let nt = 0.5;
    const lr = rng((opts.seed ?? 1) * 13 + 5);
    while (nt < durationSec - 1) {
      const d = 0.25 + lr() * 0.5;
      const busy = sung.some(([a, b]) => nt < b && nt + d > a);
      if (!busy) {
        const f = notes[Math.floor(lr() * notes.length)];
        const i0 = Math.floor(nt * sr);
        for (let i = 0; i < d * sr && i0 + i < n; i++) {
          const tt = i / sr;
          const env = Math.min(1, tt / 0.01) * Math.min(1, (d - tt) / 0.05);
          let v = 0;
          for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * f * h * tt) / h;
          left[i0 + i] += 0.06 * env * v;
          right[i0 + i] += 0.06 * env * v;
        }
      }
      nt += d + 0.05;
    }
  }
  return { sampleRate: sr, left, right, durationSec, lines };
}

/* ---------------------------- prior corruption scenarios ---------------------------------- */

export type PriorScenario = 'exact' | 'drift5' | 'drift10' | 'drift15' | 'offset+3' | 'offset-3' | 'drift10_offset-3' | 'missing30' | 'shuffled' | 'none' | 'jitter1s' | 'even' | 'random';

export function corruptPriors(truth: number[], scenario: PriorScenario, seed = 7): number[] {
  const r = rng(seed);
  switch (scenario) {
    case 'exact':
      return truth.slice();
    case 'drift5':
      return truth.map((t) => t * 1.05);
    case 'drift10':
      return truth.map((t) => t * 0.9);
    case 'drift15':
      return truth.map((t) => t * 1.15);
    case 'offset+3':
      return truth.map((t) => t + 3);
    case 'offset-3':
      return truth.map((t) => Math.max(0, t - 3));
    case 'drift10_offset-3':
      return truth.map((t) => Math.max(0, t * 1.1 - 3));
    case 'missing30':
      return truth.map((t) => (r() < 0.3 ? NaN : t * 1.08 + 1.5));
    case 'shuffled': {
      const a = truth.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }
    case 'jitter1s':
      return truth.map((t) => t + (r() * 2 - 1));
    case 'none':
      return truth.map(() => NaN);
    case 'even': {
      // The model spread the lines evenly over the song (a common hallucination).
      const end = truth[truth.length - 1] + 6;
      return truth.map((_, i) => (i * end) / truth.length);
    }
    case 'random': {
      const end = truth[truth.length - 1] + 6;
      return truth.map(() => r() * end).sort((a, b) => a - b);
    }
  }
}
