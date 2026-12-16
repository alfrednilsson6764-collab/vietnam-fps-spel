import { Random } from './Random';

/**
 * Seeded 2D gradient (Perlin-style) noise with optional periodicity, plus fBm helpers.
 * Periodic variants are used for tileable procedural textures.
 */
export class Noise2D {
  private readonly perm = new Uint8Array(512);
  private readonly gradX = new Float32Array(256);
  private readonly gradY = new Float32Array(256);

  constructor(seed: number) {
    const rng = new Random(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = p[i] as number;
      p[i] = p[j] as number;
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255] as number;
    for (let i = 0; i < 256; i++) {
      const a = rng.next() * Math.PI * 2;
      this.gradX[i] = Math.cos(a);
      this.gradY[i] = Math.sin(a);
    }
  }

  private hash(ix: number, iy: number): number {
    return this.perm[(this.perm[ix & 255] as number) + (iy & 255)] as number;
  }

  private dotGrad(ix: number, iy: number, dx: number, dy: number): number {
    const h = this.hash(ix, iy);
    return (this.gradX[h] as number) * dx + (this.gradY[h] as number) * dy;
  }

  /**
   * Gradient noise in roughly [-1, 1]. When `period` > 0 the lattice wraps every `period` units,
   * which makes the noise tile seamlessly.
   */
  noise(x: number, y: number, period = 0): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    let ix0 = x0;
    let iy0 = y0;
    let ix1 = x0 + 1;
    let iy1 = y0 + 1;
    if (period > 0) {
      ix0 = ((ix0 % period) + period) % period;
      iy0 = ((iy0 % period) + period) % period;
      ix1 = ((ix1 % period) + period) % period;
      iy1 = ((iy1 % period) + period) % period;
    }
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const n00 = this.dotGrad(ix0, iy0, fx, fy);
    const n10 = this.dotGrad(ix1, iy0, fx - 1, fy);
    const n01 = this.dotGrad(ix0, iy1, fx, fy - 1);
    const n11 = this.dotGrad(ix1, iy1, fx - 1, fy - 1);
    const nx0 = n00 + u * (n10 - n00);
    const nx1 = n01 + u * (n11 - n01);
    return (nx0 + v * (nx1 - nx0)) * 1.41421356;
  }

  /** Fractal Brownian motion. Returns roughly [-1, 1]. */
  fbm(x: number, y: number, octaves: number, lacunarity = 2, gain = 0.5, period = 0): number {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const p = period > 0 ? period * freq : 0;
      sum += amp * this.noise(x * freq, y * freq, p);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  /** Ridged multifractal, returns [0, 1]. */
  ridged(x: number, y: number, octaves: number, period = 0): number {
    let amp = 0.5;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const p = period > 0 ? period * freq : 0;
      const n = 1 - Math.abs(this.noise(x * freq, y * freq, p));
      sum += amp * n * n;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  /** Cellular (Worley) noise distance to the nearest feature point, tileable with `period` cells. */
  worley(x: number, y: number, period: number, seedOffset = 0): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let best = 8;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = xi + ox;
        const cy = yi + oy;
        const wx = period > 0 ? ((cx % period) + period) % period : cx;
        const wy = period > 0 ? ((cy % period) + period) % period : cy;
        const h = this.hash(wx + seedOffset, wy);
        const h2 = this.hash(wy + 17 + seedOffset, wx + 91);
        const px = cx + h / 255;
        const py = cy + h2 / 255;
        const dx = px - x;
        const dy = py - y;
        const d = dx * dx + dy * dy;
        if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  }
}
