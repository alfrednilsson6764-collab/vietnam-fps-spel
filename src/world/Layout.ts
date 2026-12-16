import { clamp, lerp } from '../core/math';

/**
 * Static description of the (fictional) map: key locations, the river course, rice paddy terraces,
 * the village and the trails connecting them. North is -Z, east is +X. Units are metres.
 */
export const WORLD_SIZE = 1024;
export const HALF_WORLD = WORLD_SIZE / 2;
/** Heightmap cell size in metres (also used by the physics heightfield). */
export const CELL = 2;
export const GRID = WORLD_SIZE / CELL; // cells per side
export const GRID_VERTS = GRID + 1;

export interface P2 {
  x: number;
  z: number;
}

export const POI = {
  lz: { x: -330, z: 330 } as P2,
  riverCrossing: { x: -26, z: 128 } as P2,
  paddies: { x: 120, z: 55 } as P2,
  village: { x: 255, z: -150 } as P2,
  extraction: { x: 300, z: -385 } as P2,
};

/** Flattened areas: x, z, inner radius (fully flat), outer radius (blend), target height offset. */
export interface FlatArea {
  x: number;
  z: number;
  inner: number;
  outer: number;
  /** When set the area is flattened to this absolute height, otherwise to the local average. */
  height?: number;
}

export const RIVER_CONTROL: P2[] = [
  { x: -70, z: -560 },
  { x: -25, z: -420 },
  { x: -95, z: -290 },
  { x: -40, z: -160 },
  { x: 30, z: -50 },
  { x: -15, z: 60 },
  { x: -30, z: 160 },
  { x: 50, z: 270 },
  { x: 15, z: 400 },
  { x: 85, z: 560 },
];

/** Trails as control polylines (smoothed with Catmull-Rom). */
export const TRAILS: P2[][] = [
  // LZ -> river crossing
  [
    { x: -330, z: 330 },
    { x: -280, z: 300 },
    { x: -230, z: 240 },
    { x: -160, z: 215 },
    { x: -100, z: 160 },
    { x: -55, z: 135 },
    { x: -26, z: 128 },
  ],
  // river crossing -> paddies -> village
  [
    { x: -26, z: 128 },
    { x: 10, z: 120 },
    { x: 45, z: 110 },
    { x: 60, z: 95 },
    { x: 120, z: 72 },
    { x: 188, z: 40 },
    { x: 215, z: -20 },
    { x: 235, z: -90 },
    { x: 255, z: -150 },
  ],
  // village -> extraction
  [
    { x: 255, z: -150 },
    { x: 265, z: -210 },
    { x: 290, z: -270 },
    { x: 285, z: -330 },
    { x: 300, z: -385 },
  ],
];

/** Rice paddy terraces: a rotated grid of cells stepping up towards the east. */
export const PADDIES = {
  origin: { x: 62, z: -5 } as P2,
  /** Rotation of the grid around the origin (radians). */
  angle: -0.18,
  cols: 7,
  rows: 5,
  cellW: 21,
  cellL: 24,
  baseLevel: 7.2,
  stepPerCol: 0.85,
  stepPerRow: 0.25,
  dike: 1.0,
  waterDepth: 0.22,
};

export function catmullRom(points: P2[], samplesPerSegment: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)] as P2;
    const p1 = points[i] as P2;
    const p2 = points[i + 1] as P2;
    const p3 = points[Math.min(points.length - 1, i + 2)] as P2;
    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  out.push(points[points.length - 1] as P2);
  return out;
}

/** Resamples a polyline into points spaced `step` metres apart, with cumulative arc length. */
export function resample(points: P2[], step: number): { pts: P2[]; s: number[] } {
  const pts: P2[] = [points[0] as P2];
  const s: number[] = [0];
  let acc = 0;
  let carry = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as P2;
    const b = points[i + 1] as P2;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let d = step - carry;
    while (d <= len) {
      const t = d / len;
      pts.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) });
      acc += step;
      s.push(acc);
      d += step;
    }
    carry = len - (d - step);
  }
  return { pts, s };
}

/**
 * A scalar field sampled on the heightmap grid, filled by splatting distance to polylines.
 * Used for the river (distance + arc length) and trails.
 */
export class DistanceField {
  readonly dist: Float32Array;
  readonly param: Float32Array;

  constructor(readonly maxDist: number) {
    this.dist = new Float32Array(GRID_VERTS * GRID_VERTS).fill(maxDist);
    this.param = new Float32Array(GRID_VERTS * GRID_VERTS);
  }

  addPolyline(pts: P2[], s: number[]): void {
    const r = this.maxDist;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i] as P2;
      const b = pts[i + 1] as P2;
      const sa = s[i] as number;
      const sb = s[i + 1] as number;
      const minX = Math.min(a.x, b.x) - r;
      const maxX = Math.max(a.x, b.x) + r;
      const minZ = Math.min(a.z, b.z) - r;
      const maxZ = Math.max(a.z, b.z) + r;
      const gx0 = clamp(Math.floor((minX + HALF_WORLD) / CELL), 0, GRID);
      const gx1 = clamp(Math.ceil((maxX + HALF_WORLD) / CELL), 0, GRID);
      const gz0 = clamp(Math.floor((minZ + HALF_WORLD) / CELL), 0, GRID);
      const gz1 = clamp(Math.ceil((maxZ + HALF_WORLD) / CELL), 0, GRID);
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      for (let gz = gz0; gz <= gz1; gz++) {
        const pz = gz * CELL - HALF_WORLD;
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * CELL - HALF_WORLD;
          const t = clamp(((px - a.x) * abx + (pz - a.z) * abz) / len2, 0, 1);
          const dx = px - (a.x + abx * t);
          const dz = pz - (a.z + abz * t);
          const d = Math.sqrt(dx * dx + dz * dz);
          const idx = gz * GRID_VERTS + gx;
          if (d < (this.dist[idx] as number)) {
            this.dist[idx] = d;
            this.param[idx] = sa + (sb - sa) * t;
          }
        }
      }
    }
  }

  /** Bilinear sample at a world position. */
  sample(field: Float32Array, x: number, z: number): number {
    const fx = clamp((x + HALF_WORLD) / CELL, 0, GRID - 1e-4);
    const fz = clamp((z + HALF_WORLD) / CELL, 0, GRID - 1e-4);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i00 = iz * GRID_VERTS + ix;
    const a = field[i00] as number;
    const b = field[i00 + 1] as number;
    const c = field[i00 + GRID_VERTS] as number;
    const d = field[i00 + GRID_VERTS + 1] as number;
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }

  distanceAt(x: number, z: number): number {
    return this.sample(this.dist, x, z);
  }

  paramAt(x: number, z: number): number {
    return this.sample(this.param, x, z);
  }
}

/** River: centreline, width and water level along its length. */
export class River {
  readonly centre: P2[];
  readonly arc: number[];
  readonly length: number;
  readonly field: DistanceField;

  constructor() {
    const smooth = catmullRom(RIVER_CONTROL, 24);
    const { pts, s } = resample(smooth, 2);
    this.centre = pts;
    this.arc = s;
    this.length = s[s.length - 1] as number;
    this.field = new DistanceField(110);
    this.field.addPolyline(pts, s);
  }

  /** River width (m) at arc length s. Widens in the south and narrows near the crossing. */
  widthAt(s: number): number {
    const t = s / this.length;
    const base = lerp(15, 24, t) + Math.sin(s * 0.013) * 2.5 + Math.sin(s * 0.041) * 1.2;
    return base;
  }

  /** Depth of the river bed below the water surface at the centre. */
  depthAt(s: number, x: number, z: number): number {
    const nearCrossing = Math.hypot(x - POI.riverCrossing.x, z - POI.riverCrossing.z);
    const ford = clamp((nearCrossing - 18) / 35, 0, 1);
    return lerp(0.75, 1.75 + Math.sin(s * 0.02) * 0.25, ford);
  }

  /** Water surface height at arc length s (flows north -> south, gently descending). */
  waterLevelAt(s: number): number {
    return lerp(6.2, 3.2, s / this.length);
  }

  /** Point and tangent at arc length s. */
  pointAt(s: number): { p: P2; tx: number; tz: number } {
    const i = clamp(Math.floor(s / 2), 0, this.centre.length - 2);
    const a = this.centre[i] as P2;
    const b = this.centre[i + 1] as P2;
    const t = clamp((s - (this.arc[i] as number)) / 2, 0, 1);
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { p: { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) }, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len };
  }
}

export class Trails {
  readonly field: DistanceField;
  readonly paths: P2[][];

  constructor() {
    this.field = new DistanceField(14);
    this.paths = TRAILS.map((ctrl) => {
      const smooth = catmullRom(ctrl, 10);
      const { pts, s } = resample(smooth, 1.5);
      this.field.addPolyline(pts, s);
      return pts;
    });
  }
}

/** Paddy helpers: converts world coordinates to paddy grid space. */
export function paddyLocal(x: number, z: number): { u: number; v: number } {
  const dx = x - PADDIES.origin.x;
  const dz = z - PADDIES.origin.z;
  const c = Math.cos(-PADDIES.angle);
  const s = Math.sin(-PADDIES.angle);
  return { u: dx * c - dz * s, v: dx * s + dz * c };
}

export function paddyWorld(u: number, v: number): P2 {
  const c = Math.cos(PADDIES.angle);
  const s = Math.sin(PADDIES.angle);
  return { x: PADDIES.origin.x + u * c - v * s, z: PADDIES.origin.z + u * s + v * c };
}

export function paddyCellLevel(col: number, row: number): number {
  return PADDIES.baseLevel + col * PADDIES.stepPerCol + row * PADDIES.stepPerRow;
}

/**
 * Returns paddy info at a world position: inside = within terrace grid; level = mud floor height;
 * dike = 0..1 how much this point is on a dike (bund) between cells.
 */
export function paddyAt(x: number, z: number): { inside: boolean; edge: number; col: number; row: number; level: number; dike: number } {
  const { u, v } = paddyLocal(x, z);
  const W = PADDIES.cols * PADDIES.cellW;
  const L = PADDIES.rows * PADDIES.cellL;
  const outside = Math.max(-u, u - W, -v, v - L, 0);
  const cu = clamp(u, 0, W - 1e-3);
  const cv = clamp(v, 0, L - 1e-3);
  const col = Math.floor(cu / PADDIES.cellW);
  const row = Math.floor(cv / PADDIES.cellL);
  const fu = cu - col * PADDIES.cellW;
  const fv = cv - row * PADDIES.cellL;
  const edgeDist = Math.min(fu, PADDIES.cellW - fu, fv, PADDIES.cellL - fv);
  const dike = clamp(1 - (edgeDist - PADDIES.dike * 0.5) / 0.6, 0, 1);
  return { inside: outside <= 0, edge: outside, col, row, level: paddyCellLevel(col, row), dike };
}
