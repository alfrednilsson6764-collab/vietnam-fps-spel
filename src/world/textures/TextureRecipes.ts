import { Noise2D } from '../../core/Noise';
import { clamp, lerp, smoothstep } from '../../core/math';

/**
 * Procedural, tileable PBR texture recipes. Every recipe maps a (u, v) in [0,1) to height, albedo,
 * roughness and ambient occlusion. A normal map is derived from the height field afterwards.
 * All content here is generated from code – no external image assets are used.
 */
export interface TexelSample {
  h: number;
  r: number;
  g: number;
  b: number;
  rough: number;
  ao: number;
}

export type RecipeName =
  | 'jungleFloor'
  | 'mud'
  | 'grass'
  | 'dirtPath'
  | 'rock'
  | 'bark'
  | 'palmBark'
  | 'bamboo'
  | 'planks'
  | 'thatch'
  | 'weave'
  | 'sandbag'
  | 'metal'
  | 'gunWood'
  | 'fabric'
  | 'water'
  | 'logs'
  | 'skin';

export type Recipe = (u: number, v: number, out: TexelSample) => void;

const mix3 = (out: TexelSample, a: readonly number[], b: readonly number[], t: number): void => {
  out.r = lerp(a[0] as number, b[0] as number, t);
  out.g = lerp(a[1] as number, b[1] as number, t);
  out.b = lerp(a[2] as number, b[2] as number, t);
};

/** Linear albedo of dead leaves: browns, ochre, grey and a few still yellow-green. */
const LITTER_COLORS: readonly (readonly number[])[] = [
  [0.17, 0.1, 0.045],
  [0.23, 0.14, 0.06],
  [0.1, 0.065, 0.035],
  [0.14, 0.115, 0.085],
  [0.2, 0.13, 0.055],
  [0.24, 0.18, 0.075],
  [0.13, 0.085, 0.045],
  [0.13, 0.12, 0.06],
];

interface LeafHit {
  cover: number;
  /** 0..1 random tone used to pick a colour. */
  tone: number;
  /** 0 at the leaf outline, 1 on the midrib. */
  edge: number;
  /** Signed distance across the leaf relative to its half width (midrib at 0). */
  across: number;
  /** Stacking order of the leaf (top-most wins). */
  layer: number;
}

/** Scatters pointed, rotated leaf shapes on a tileable grid (each cell holds two leaves). */
class LeafLitter {
  private readonly hit: LeafHit = { cover: 0, tone: 0, edge: 0, across: 0, layer: 0 };

  constructor(private readonly seed: number) {}

  private hash(ix: number, iy: number, k: number): number {
    let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(k + 1, 1274126177) + Math.imul(this.seed, 1013904223)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /** `skip` is the fraction of leaves left out (lets the soil show through). */
  sample(u: number, v: number, cells: number, salt: number, skip: number): LeafHit {
    const x = u * cells;
    const y = v * cells;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const out = this.hit;
    out.cover = 0;
    out.layer = -1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ix = cx + dx;
        const iy = cy + dy;
        const wx = ((ix % cells) + cells) % cells;
        const wy = ((iy % cells) + cells) % cells;
        for (let k = 0; k < 2; k++) {
          const base = salt * 31 + k * 8;
          if (this.hash(wx, wy, base + 7) < skip) continue;
          const px = ix + this.hash(wx, wy, base);
          const py = iy + this.hash(wx, wy, base + 1);
          const ang = this.hash(wx, wy, base + 2) * Math.PI * 2;
          const len = 0.35 + this.hash(wx, wy, base + 3) * 0.35;
          const wid = len * (0.22 + this.hash(wx, wy, base + 4) * 0.2);
          const lx = x - px;
          const ly = y - py;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const t = (lx * ca + ly * sa) / len;
          if (t < -1 || t > 1) continue;
          const b = -lx * sa + ly * ca;
          // Pointed tip, rounder base.
          const half = wid * Math.sqrt(Math.max(0, 1 - t * t)) * (t > 0 ? 1 - t * 0.45 : 1);
          if (Math.abs(b) >= half) continue;
          const layer = this.hash(wx, wy, base + 5);
          if (layer <= out.layer) continue;
          out.cover = 1;
          out.layer = layer;
          out.tone = this.hash(wx, wy, base + 6);
          out.across = b / half;
          out.edge = 1 - Math.abs(out.across);
        }
      }
    }
    return out;
  }
}

/** Creates the recipe function. `normalStrength` is returned alongside to scale the derived normals. */
export function createRecipe(name: RecipeName, seed: number): { fn: Recipe; normalStrength: number } {
  const n = new Noise2D(seed);
  const n2 = new Noise2D(seed + 101);
  const litter = new LeafLitter(seed);
  switch (name) {
    case 'jungleFloor':
      return {
        normalStrength: 1.6,
        fn: (u, v, o) => {
          const soil = n.fbm(u * 8, v * 8, 5, 2, 0.5, 8) * 0.5 + 0.5;
          // Two layers of individual fallen leaves (big and small) over dark humus.
          // `sample` reuses one result object, so the small layer is only sampled when needed.
          let leaf = litter.sample(u, v, 16, 0, 0.12);
          if (leaf.cover === 0) leaf = litter.sample(u, v, 30, 1, 0.18);
          const twig = smoothstep(0.97, 1.0, 1 - Math.abs(n.noise(u * 14, v * 3, 14) * 4)) * (leaf.cover > 0 ? 0 : 1);
          mix3(o, [0.055, 0.035, 0.02], [0.1, 0.065, 0.035], soil);
          o.h = soil * 0.25;
          o.rough = 0.86 + soil * 0.08;
          if (leaf.cover > 0) {
            const c = LITTER_COLORS[Math.floor(leaf.tone * LITTER_COLORS.length) % LITTER_COLORS.length] as readonly number[];
            const vein = smoothstep(0.08, 0.0, Math.abs(leaf.across)) * 0.25;
            const grime = n2.fbm(u * 24, v * 24, 3, 2, 0.5, 24) * 0.5 + 0.5;
            const k = (0.7 + leaf.edge * 0.2 - vein) * (0.65 + grime * 0.5) * (0.8 + leaf.layer * 0.3);
            o.r = (c[0] as number) * k;
            o.g = (c[1] as number) * k;
            o.b = (c[2] as number) * k;
            o.h = 0.35 + leaf.layer * 0.35 + leaf.edge * 0.2 - vein * 0.3;
            o.rough = 0.72 + leaf.tone * 0.15;
          }
          o.r = lerp(o.r, 0.2, twig * 0.6);
          o.g = lerp(o.g, 0.14, twig * 0.6);
          o.b = lerp(o.b, 0.08, twig * 0.6);
          o.h += twig * 0.25;
          o.ao = 0.5 + clamp(o.h, 0, 1) * 0.5;
        },
      };
    case 'mud':
      return {
        normalStrength: 1.6,
        fn: (u, v, o) => {
          const base = n.fbm(u * 6, v * 6, 5, 2, 0.55, 6) * 0.5 + 0.5;
          const ripples = n2.fbm(u * 18, v * 18, 3, 2, 0.5, 18) * 0.5 + 0.5;
          const puddle = smoothstep(0.42, 0.36, base);
          const tracks = smoothstep(0.75, 0.95, n.ridged(u * 5, v * 5, 3, 5)) * 0.4;
          o.h = base * 0.7 + ripples * 0.2 * (1 - puddle) - tracks * 0.2;
          mix3(o, [0.13, 0.09, 0.06], [0.22, 0.16, 0.1], base);
          o.r *= 1 - puddle * 0.35;
          o.g *= 1 - puddle * 0.3;
          o.b *= 1 - puddle * 0.2;
          o.rough = lerp(0.62, 0.12, puddle) - ripples * 0.08;
          o.ao = 0.7 + base * 0.3;
        },
      };
    case 'grass':
      return {
        normalStrength: 2.5,
        fn: (u, v, o) => {
          const patch = n.fbm(u * 4, v * 4, 4, 2, 0.5, 4) * 0.5 + 0.5;
          // Many thin blades from stretched high-frequency noise.
          const blades = n2.noise(u * 160, v * 40, 160) * 0.5 + 0.5;
          const blades2 = n2.noise(u * 50 + 9, v * 170, 50) * 0.5 + 0.5;
          const b = Math.max(blades, blades2);
          o.h = b * 0.7 + patch * 0.3;
          mix3(o, [0.07, 0.085, 0.03], [0.17, 0.2, 0.07], b * 0.6 + patch * 0.4);
          const dry = smoothstep(0.55, 0.8, patch);
          o.r = lerp(o.r, 0.24, dry * 0.4);
          o.g = lerp(o.g, 0.21, dry * 0.3);
          o.rough = 0.78;
          o.ao = 0.45 + b * 0.55;
        },
      };
    case 'dirtPath':
      return {
        normalStrength: 1.8,
        fn: (u, v, o) => {
          const base = n.fbm(u * 7, v * 7, 5, 2, 0.5, 7) * 0.5 + 0.5;
          const pebbles = smoothstep(0.18, 0.05, n2.worley(u * 30, v * 30, 30));
          const cracks = smoothstep(0.04, 0.0, n.worley(u * 9, v * 9, 9, 13) - 0.02) * 0;
          o.h = base * 0.5 + pebbles * 0.5 - cracks;
          // Red laterite soil typical for the region.
          mix3(o, [0.27, 0.14, 0.075], [0.4, 0.23, 0.13], base);
          o.r = lerp(o.r, 0.45, pebbles * 0.5);
          o.g = lerp(o.g, 0.4, pebbles * 0.5);
          o.b = lerp(o.b, 0.33, pebbles * 0.5);
          o.rough = 0.9 - pebbles * 0.2;
          o.ao = 0.6 + o.h * 0.4;
        },
      };
    case 'rock':
      return {
        normalStrength: 3,
        fn: (u, v, o) => {
          const r = n.ridged(u * 4, v * 4, 5, 4);
          const cells = n2.worley(u * 6, v * 6, 6);
          const moss = smoothstep(0.45, 0.7, n.fbm(u * 5 + 3, v * 5, 4, 2, 0.5, 5) * 0.5 + 0.5);
          o.h = r * 0.6 + cells * 0.4;
          mix3(o, [0.26, 0.26, 0.24], [0.45, 0.44, 0.4], r);
          o.r = lerp(o.r, 0.16, moss * 0.8);
          o.g = lerp(o.g, 0.24, moss * 0.8);
          o.b = lerp(o.b, 0.08, moss * 0.8);
          o.rough = 0.75 + moss * 0.15;
          o.ao = 0.5 + o.h * 0.5;
        },
      };
    case 'bark':
      return {
        normalStrength: 3.5,
        fn: (u, v, o) => {
          // Vertical fissures: noise stretched along v.
          const f = n.ridged(u * 10, v * 2, 4, 10);
          const detail = n2.fbm(u * 30, v * 12, 3, 2, 0.5, 30) * 0.5 + 0.5;
          const moss = smoothstep(0.5, 0.75, n.fbm(u * 3, v * 3, 3, 2, 0.5, 3) * 0.5 + 0.5);
          o.h = f * 0.7 + detail * 0.3;
          mix3(o, [0.1, 0.075, 0.055], [0.29, 0.23, 0.165], f * 0.7 + detail * 0.3);
          o.r = lerp(o.r, 0.17, moss * 0.7);
          o.g = lerp(o.g, 0.22, moss * 0.7);
          o.b = lerp(o.b, 0.08, moss * 0.7);
          o.rough = 0.9;
          o.ao = 0.35 + f * 0.65;
        },
      };
    case 'palmBark':
      return {
        normalStrength: 1.2,
        fn: (u, v, o) => {
          const ringPos = (v * 12) % 1;
          const wobble = n.noise(u * 4, v * 12, 4) * 0.08;
          const ring = smoothstep(0.0, 0.2, ringPos + wobble) * smoothstep(1.0, 0.6, ringPos + wobble);
          const fib = n.noise(u * 60, v * 6, 60) * 0.5 + 0.5;
          const stain = n2.fbm(u * 3, v * 2, 3, 2, 0.5, 3) * 0.5 + 0.5;
          o.h = ring * 0.6 + fib * 0.4;
          mix3(o, [0.12, 0.1, 0.07], [0.25, 0.2, 0.15], ring * 0.25 + fib * 0.45 + stain * 0.3);
          o.rough = 0.88;
          o.ao = 0.82 + ring * 0.18;
        },
      };
    case 'bamboo':
      return {
        normalStrength: 1.5,
        fn: (u, v, o) => {
          const nodePos = (v * 3) % 1;
          const node = smoothstep(0.03, 0.0, Math.abs(nodePos - 0.5));
          const streak = n.noise(u * 50, v * 3, 50) * 0.5 + 0.5;
          o.h = 0.6 + node * 0.4 - streak * 0.1;
          mix3(o, [0.34, 0.42, 0.14], [0.55, 0.55, 0.26], streak);
          o.r = lerp(o.r, 0.3, node);
          o.g = lerp(o.g, 0.28, node);
          o.rough = 0.4 + node * 0.4;
          o.ao = 1 - node * 0.4;
        },
      };
    case 'planks':
      return {
        normalStrength: 2.5,
        fn: (u, v, o) => {
          const boards = 5;
          const bu = u * boards;
          const bi = Math.floor(bu);
          const bf = bu - bi;
          const gap = smoothstep(0.0, 0.04, bf) * smoothstep(1.0, 0.96, bf);
          const grain = n.noise(bu * 1.5 + bi * 7.3, v * 30, 0) * 0.5 + 0.5;
          const grain2 = n2.fbm(bu * 3 + bi, v * 4, 3) * 0.5 + 0.5;
          const shade = (((bi * 37) % 11) / 11) * 0.25;
          o.h = gap * (0.6 + grain * 0.4);
          mix3(o, [0.2, 0.15, 0.1], [0.42, 0.34, 0.24], grain * 0.5 + grain2 * 0.5 - shade);
          o.r *= gap * 0.6 + 0.4;
          o.g *= gap * 0.6 + 0.4;
          o.b *= gap * 0.6 + 0.4;
          o.rough = 0.85;
          o.ao = 0.4 + gap * 0.6;
        },
      };
    case 'logs':
      return {
        normalStrength: 3,
        fn: (u, v, o) => {
          const logs = 4;
          const lv = v * logs;
          const lf = lv - Math.floor(lv);
          const round = Math.sin(lf * Math.PI);
          const bark = n.ridged(u * 20, lv * 3, 3, 20);
          o.h = round * 0.7 + bark * 0.3;
          mix3(o, [0.14, 0.11, 0.08], [0.34, 0.28, 0.2], bark * 0.6 + round * 0.4);
          o.rough = 0.9;
          o.ao = 0.3 + round * 0.7;
        },
      };
    case 'thatch':
      return {
        normalStrength: 3,
        fn: (u, v, o) => {
          // Overlapping rows of straw.
          const rows = 8;
          const rv = v * rows;
          const rf = rv - Math.floor(rv);
          const strands = n.noise(u * 140, rv * 1.2, 140) * 0.5 + 0.5;
          const strands2 = n2.noise(u * 90 + 5, rv * 2.5, 90) * 0.5 + 0.5;
          const s = strands * 0.6 + strands2 * 0.4;
          const layer = smoothstep(0, 0.85, rf);
          o.h = layer * 0.6 + s * 0.4;
          const age = n.fbm(u * 3, v * 3, 3, 2, 0.5, 3) * 0.5 + 0.5;
          mix3(o, [0.15, 0.12, 0.07], [0.36, 0.29, 0.17], s);
          o.r = lerp(o.r, 0.19, age * 0.5);
          o.g = lerp(o.g, 0.18, age * 0.5);
          o.b = lerp(o.b, 0.15, age * 0.5);
          o.rough = 0.95;
          o.ao = 0.3 + layer * 0.7;
        },
      };
    case 'weave':
      return {
        normalStrength: 2.2,
        fn: (u, v, o) => {
          const k = 16;
          const cu = u * k;
          const cv = v * k;
          const iu = Math.floor(cu);
          const iv = Math.floor(cv);
          const over = (iu + iv) % 2 === 0;
          const fu = cu - iu;
          const fv = cv - iv;
          const strip = over ? Math.sin(fv * Math.PI) : Math.sin(fu * Math.PI);
          const fiber = n.noise(over ? u * 200 : u * 20, over ? v * 20 : v * 200, over ? 200 : 20) * 0.5 + 0.5;
          o.h = strip * 0.8 + fiber * 0.2;
          mix3(o, [0.17, 0.13, 0.08], [0.34, 0.27, 0.16], strip * 0.5 + fiber * 0.5);
          o.rough = 0.85;
          o.ao = 0.55 + strip * 0.45;
        },
      };
    case 'sandbag':
      return {
        normalStrength: 2,
        fn: (u, v, o) => {
          const weaveA = Math.sin(u * Math.PI * 2 * 90) * 0.5 + 0.5;
          const weaveB = Math.sin(v * Math.PI * 2 * 90) * 0.5 + 0.5;
          const dirt = n.fbm(u * 5, v * 5, 4, 2, 0.5, 5) * 0.5 + 0.5;
          o.h = weaveA * 0.3 + weaveB * 0.3 + dirt * 0.4;
          mix3(o, [0.28, 0.24, 0.15], [0.48, 0.42, 0.28], dirt * 0.7 + weaveA * 0.15 + weaveB * 0.15);
          o.rough = 0.95;
          o.ao = 0.6 + dirt * 0.4;
        },
      };
    case 'metal':
      return {
        normalStrength: 0.6,
        fn: (u, v, o) => {
          const wear = n.fbm(u * 6, v * 6, 5, 2, 0.5, 6) * 0.5 + 0.5;
          const scratches = smoothstep(0.97, 1, 1 - Math.abs(n2.noise(u * 3, v * 120, 3)));
          const worn = smoothstep(0.62, 0.8, wear) * 0.6 + scratches;
          o.h = 0.5 + wear * 0.1 - scratches * 0.2;
          mix3(o, [0.06, 0.065, 0.06], [0.11, 0.11, 0.1], wear);
          o.r = lerp(o.r, 0.32, worn * 0.6);
          o.g = lerp(o.g, 0.32, worn * 0.6);
          o.b = lerp(o.b, 0.3, worn * 0.6);
          o.rough = lerp(0.62, 0.32, worn);
          o.ao = 1;
        },
      };
    case 'gunWood':
      return {
        normalStrength: 0.8,
        fn: (u, v, o) => {
          const grain = n.noise(u * 4 + n2.noise(u * 2, v * 2, 2) * 2, v * 60, 0) * 0.5 + 0.5;
          const fig = n2.fbm(u * 3, v * 8, 3) * 0.5 + 0.5;
          o.h = 0.5 + grain * 0.1;
          mix3(o, [0.16, 0.07, 0.03], [0.36, 0.18, 0.08], grain * 0.6 + fig * 0.4);
          o.rough = 0.45 + fig * 0.2;
          o.ao = 1;
        },
      };
    case 'fabric':
      return {
        normalStrength: 1.2,
        fn: (u, v, o) => {
          const wa = Math.sin(u * Math.PI * 2 * 120) * 0.5 + 0.5;
          const wb = Math.sin(v * Math.PI * 2 * 120) * 0.5 + 0.5;
          const stain = n.fbm(u * 4, v * 4, 4, 2, 0.5, 4) * 0.5 + 0.5;
          o.h = wa * 0.25 + wb * 0.25 + stain * 0.5;
          // Neutral (light grey-green) so it can be tinted per material.
          const t = 0.75 + stain * 0.25 + (wa + wb) * 0.05;
          o.r = 0.8 * t;
          o.g = 0.82 * t;
          o.b = 0.75 * t;
          o.rough = 0.92;
          o.ao = 0.8 + stain * 0.2;
        },
      };
    case 'skin':
      return {
        normalStrength: 0.5,
        fn: (u, v, o) => {
          const p = n.fbm(u * 20, v * 20, 3, 2, 0.5, 20) * 0.5 + 0.5;
          o.h = p;
          mix3(o, [0.45, 0.31, 0.21], [0.55, 0.38, 0.27], p);
          o.rough = 0.6;
          o.ao = 1;
        },
      };
    case 'water':
      return {
        normalStrength: 1.4,
        fn: (u, v, o) => {
          const a = n.fbm(u * 6, v * 6, 4, 2, 0.5, 6);
          const b = n2.fbm(u * 13 + 2, v * 13, 3, 2, 0.5, 13);
          o.h = a * 0.6 + b * 0.4;
          o.r = o.g = o.b = 0.5;
          o.rough = 0.05;
          o.ao = 1;
        },
      };
  }
}

export interface GeneratedMaps {
  size: number;
  albedo: Uint8Array;
  normal: Uint8Array;
  /** R = ambient occlusion, G = roughness, B = height (glTF ORM-like packing). */
  orm: Uint8Array;
}

/** Evaluates a recipe into RGBA byte buffers (albedo in sRGB, normal and ORM linear). */
export function bakeRecipe(name: RecipeName, size: number, seed: number): GeneratedMaps {
  const { fn, normalStrength } = createRecipe(name, seed);
  const count = size * size;
  const heights = new Float32Array(count);
  const albedo = new Uint8Array(count * 4);
  const normal = new Uint8Array(count * 4);
  const orm = new Uint8Array(count * 4);
  const s: TexelSample = { h: 0, r: 0, g: 0, b: 0, rough: 1, ao: 1 };
  const toSrgb = (c: number): number => {
    const x = clamp(c, 0, 1);
    return Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255);
  };
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      fn(u, v, s);
      const i = y * size + x;
      heights[i] = s.h;
      const p = i * 4;
      albedo[p] = toSrgb(s.r);
      albedo[p + 1] = toSrgb(s.g);
      albedo[p + 2] = toSrgb(s.b);
      albedo[p + 3] = 255;
      orm[p] = Math.round(clamp(s.ao, 0, 1) * 255);
      orm[p + 1] = Math.round(clamp(s.rough, 0.02, 1) * 255);
      orm[p + 2] = Math.round(clamp(s.h, 0, 1) * 255);
      orm[p + 3] = 255;
    }
  }
  // Normal map from height gradient (wrapping, so it stays tileable). Strength is scaled by
  // resolution so different texture sizes look alike.
  const k = normalStrength * (size / 256);
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yp = ((y + 1) % size) * size;
    const yc = y * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = ((heights[yc + xp] as number) - (heights[yc + xm] as number)) * k;
      const dy = ((heights[yp + x] as number) - (heights[ym + x] as number)) * k;
      const len = Math.hypot(dx, dy, 1);
      const p = (yc + x) * 4;
      normal[p] = Math.round((-dx / len) * 127.5 + 127.5);
      // Texture v grows downwards in memory but upwards in UV space (flipY is false for data textures).
      normal[p + 1] = Math.round((-dy / len) * 127.5 + 127.5);
      normal[p + 2] = Math.round((1 / len) * 127.5 + 127.5);
      normal[p + 3] = 255;
    }
  }
  return { size, albedo, normal, orm };
}
