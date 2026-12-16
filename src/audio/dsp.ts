/**
 * Small offline DSP toolkit for synthesising sound effects into plain sample arrays: a seeded noise
 * source, RBJ biquad filters (with time-varying cutoff), envelopes and seamless loop cross-fading.
 */

/** Deterministic PRNG (mulberry32) so every sound is identical between sessions. */
export class Rng {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0;
  }

  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform in [-1, 1). */
  bi(): number {
    return this.next() * 2 - 1;
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

export type FilterType = 'lowpass' | 'highpass' | 'bandpass';

/** RBJ cookbook biquad, transposed direct form II. Cutoff may change per sample (cheaply, in steps). */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;
  private freq = -1;

  constructor(
    private readonly type: FilterType,
    freq: number,
    private readonly q: number,
    private readonly sr: number,
  ) {
    this.set(freq);
  }

  set(freq: number): void {
    const f = Math.min(Math.max(freq, 10), this.sr * 0.45);
    if (Math.abs(f - this.freq) < 0.5) return;
    this.freq = f;
    const w = (2 * Math.PI * f) / this.sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * this.q);
    const a0 = 1 + alpha;
    let b0: number;
    let b1: number;
    let b2: number;
    if (this.type === 'lowpass') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (this.type === 'highpass') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** Filters `data` in place; `freqAt(t)` gives the cutoff over time (seconds). */
export function filter(data: Float32Array, type: FilterType, freqAt: number | ((t: number) => number), q: number, sr: number): Float32Array {
  const fixed = typeof freqAt === 'number';
  const bq = new Biquad(type, fixed ? freqAt : freqAt(0), q, sr);
  for (let i = 0; i < data.length; i++) {
    if (!fixed && (i & 31) === 0) bq.set(freqAt(i / sr));
    data[i] = bq.process(data[i] as number);
  }
  return data;
}

export function noise(n: number, rng: Rng): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rng.bi();
  return out;
}

/** Linear attack then exponential decay with time constant `tau`. */
export function ad(t: number, attack: number, tau: number): number {
  if (t < 0) return 0;
  if (t < attack) return t / attack;
  return Math.exp(-(t - attack) / tau);
}

/** Adds `src * gain` into `dst` starting at sample `offset`. */
export function mix(dst: Float32Array, src: Float32Array, gain = 1, offset = 0): void {
  const n = Math.min(src.length, dst.length - offset);
  for (let i = 0; i < n; i++) dst[offset + i] = (dst[offset + i] as number) + (src[i] as number) * gain;
}

/** Scales so the absolute peak is `peak`. */
export function normalize(data: Float32Array, peak = 0.9): Float32Array {
  let m = 0;
  for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i] as number));
  if (m > 1e-6) {
    const k = peak / m;
    for (let i = 0; i < data.length; i++) data[i] = (data[i] as number) * k;
  }
  return data;
}

/** Short fades at both ends against clicks. */
export function fadeEdges(data: Float32Array, sr: number, inSec = 0.001, outSec = 0.01): Float32Array {
  const a = Math.floor(inSec * sr);
  const b = Math.floor(outSec * sr);
  for (let i = 0; i < a && i < data.length; i++) data[i] = (data[i] as number) * (i / a);
  for (let i = 0; i < b && i < data.length; i++) {
    const j = data.length - 1 - i;
    data[j] = (data[j] as number) * (i / b);
  }
  return data;
}

/**
 * Makes a seamless loop of `length` samples from `data` (which must be `length + fade` long) by
 * cross-fading the overhang into the start.
 */
export function loopify(data: Float32Array, length: number, fade: number): Float32Array {
  const out = data.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = (data[i] as number) * k + (data[length + i] as number) * (1 - k);
  }
  return out;
}

/** Fills an array by evaluating `fn(t, i)` for each sample. */
export function render(seconds: number, sr: number, fn: (t: number, i: number) => number): Float32Array {
  const n = Math.max(1, Math.floor(seconds * sr));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(i / sr, i);
  return out;
}
