import { BufferAttribute, type BufferGeometry, IcosahedronGeometry, Vector3 } from 'three';
import { Random } from '../../core/Random';
import { Noise2D } from '../../core/Noise';
import { ATLAS } from './FoliageAtlas';
import { GeometryBuilder } from './GeometryBuilder';

export type VegMaterialKey = 'bark' | 'palmBark' | 'bamboo' | 'foliage' | 'rock';

export interface ModelPart {
  geometry: BufferGeometry;
  material: VegMaterialKey;
  castShadow: boolean;
}

export interface SpeciesModel {
  /** lods[0] = full detail, lods[1] = far (may be empty for ground cover). */
  lods: ModelPart[][];
}

const UP = new Vector3(0, 1, 0);

/** Adds `count` randomly oriented leaf cards around `center` to a builder. */
function leafCluster(b: GeometryBuilder, rng: Random, center: Vector3, canopyCenter: Vector3, count: number, size: number, spread: number, wind: number, horizontalBias: number): void {
  const bottom = new Vector3();
  const right = new Vector3();
  const upv = new Vector3();
  const f = new Vector3();
  const n = new Vector3();
  for (let i = 0; i < count; i++) {
    const yaw = rng.range(0, Math.PI * 2);
    const tilt = rng.chance(horizontalBias) ? rng.range(1.0, 1.45) : rng.range(-0.5, 0.6);
    f.set(Math.sin(yaw), 0, Math.cos(yaw));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar((size * rng.range(0.8, 1.15)) / 2);
    upv.copy(UP).multiplyScalar(Math.cos(tilt)).addScaledVector(f, Math.sin(tilt)).multiplyScalar(size * rng.range(0.85, 1.15));
    const c = new Vector3(center.x + rng.range(-spread, spread), center.y + rng.range(-spread * 0.4, spread * 0.4), center.z + rng.range(-spread, spread));
    bottom.copy(c).addScaledVector(upv, -0.5);
    n.subVectors(c, canopyCenter).normalize().multiplyScalar(0.65).addScaledVector(UP, 0.45).normalize();
    const interior = Math.min(1, c.distanceTo(canopyCenter) / (spread * 3 + 1));
    const shade = 0.55 + interior * 0.45;
    b.card(bottom, right, upv, ATLAS.broadleaf, n, shade * 0.85, shade, wind * 0.7, wind);
  }
}

/** Large rainforest tree with buttress roots, branches and a layered canopy. */
export function jungleTree(seed: number, height: number, canopyRadius: number, clusters: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const wood = new GeometryBuilder();
    const leaves = new GeometryBuilder();
    const trunkTop = height * 0.72;
    const bend = new Vector3(rng.range(-1, 1), 0, rng.range(-1, 1)).multiplyScalar(height * 0.04);
    const path: Vector3[] = [];
    const radii: number[] = [];
    const segs = lod === 0 ? 8 : 3;
    const baseR = height * 0.026;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      path.push(new Vector3(bend.x * t * t + Math.sin(t * 5 + seed) * 0.15, t * trunkTop, bend.z * t * t + Math.cos(t * 4 + seed) * 0.15));
      radii.push(baseR * (1 - t * 0.55) + (t < 0.1 ? (0.1 - t) * baseR * 3 : 0));
    }
    wood.tube(path, radii, lod === 0 ? 9 : 5, 0.25, (t) => t * t * 0.15, (t) => 0.55 + t * 0.45);
    const top = path[path.length - 1] as Vector3;
    if (lod === 0 && height >= 12) {
      // Buttress roots: thin fins with a concave profile, closed along the top edge.
      const fins = rng.int(3, 5);
      const K = 6;
      for (let i = 0; i < fins; i++) {
        const a = (i / fins) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const dir = new Vector3(Math.sin(a), 0, Math.cos(a));
        const side = new Vector3(Math.cos(a), 0, -Math.sin(a));
        const out = baseR * rng.range(1.5, 2.8);
        const h = baseR * rng.range(2.4, 4.2);
        const thick = baseR * 0.16;
        const wiggle = rng.range(-0.25, 0.25);
        const top: Vector3[] = [];
        const bottom: Vector3[] = [];
        for (let k = 0; k <= K; k++) {
          const s = k / K;
          const r = baseR * 0.75 + s * out;
          const y = h * Math.pow(1 - s, 2.2) - 0.05;
          const bend = side.clone().multiplyScalar(Math.sin(s * Math.PI) * wiggle * baseR);
          top.push(dir.clone().multiplyScalar(r).add(bend).setY(Math.max(y, 0.04)));
          bottom.push(dir.clone().multiplyScalar(r).add(bend).setY(-0.35));
        }
        for (const sgn of [1, -1]) {
          const n = side.clone().multiplyScalar(sgn).addScaledVector(dir, 0.15).normalize();
          const ids: [number, number][] = [];
          for (let k = 0; k <= K; k++) {
            const s = k / K;
            const o = side.clone().multiplyScalar(sgn * thick * (1 - s * 0.85));
            const vt = wood.vertex(top[k]!.clone().add(o), n, s * out * 0.5, (top[k]!.y + 0.35) * 0.5, 0.62 + s * 0.08);
            const vb = wood.vertex(bottom[k]!.clone().add(o), n, s * out * 0.5, 0, 0.45);
            ids.push([vt, vb]);
          }
          for (let k = 0; k < K; k++) {
            const [t0, b0] = ids[k]!;
            const [t1, b1] = ids[k + 1]!;
            if (sgn > 0) wood.quad(t0, t1, b1, b0);
            else wood.quad(b0, b1, t1, t0);
          }
        }
        // Rounded top edge between both faces.
        for (let k = 0; k < K; k++) {
          const p0 = top[k]!;
          const p1 = top[k + 1]!;
          const along = p1.clone().sub(p0).normalize();
          const up = new Vector3().crossVectors(side, along).normalize();
          if (up.y < 0) up.negate();
          const t0 = 1 - (k / K) * 0.85;
          const t1 = 1 - ((k + 1) / K) * 0.85;
          const a0 = wood.vertex(p0.clone().addScaledVector(side, thick * t0), up, 0, k * 0.2, 0.7);
          const a1 = wood.vertex(p1.clone().addScaledVector(side, thick * t1), up, 0, (k + 1) * 0.2, 0.7);
          const b0 = wood.vertex(p0.clone().addScaledVector(side, -thick * t0), up, 0.1, k * 0.2, 0.7);
          const b1 = wood.vertex(p1.clone().addScaledVector(side, -thick * t1), up, 0.1, (k + 1) * 0.2, 0.7);
          wood.quad(b0, b1, a1, a0);
        }
      }
    }
    const canopyCenter = new Vector3(top.x, top.y + height * 0.06, top.z);
    const branchCount = clusters;
    const clusterCenters: Vector3[] = [new Vector3(top.x, top.y + height * 0.08, top.z)];
    for (let i = 0; i < branchCount; i++) {
      const a = (i / branchCount) * Math.PI * 2 + rng.range(-0.4, 0.4);
      const startT = rng.range(0.72, 0.97);
      const start = new Vector3(bend.x * startT * startT, startT * trunkTop, bend.z * startT * startT);
      const reach = canopyRadius * rng.range(0.55, 0.95);
      const rise = height * rng.range(0.05, 0.16);
      const end = new Vector3(start.x + Math.sin(a) * reach, start.y + rise, start.z + Math.cos(a) * reach);
      const mid = start.clone().lerp(end, 0.5);
      mid.y += rise * 0.6;
      wood.tube([start, mid, end], [baseR * 0.4, baseR * 0.25, baseR * 0.1], lod === 0 ? 5 : 3, 0.4, (t) => 0.15 + t * 0.25, () => 0.7);
      clusterCenters.push(end);
      if (lod === 0 && rng.chance(0.45)) {
        // Hanging liana.
        const vineLen = rng.range(4, 9);
        const vb = end.clone().add(new Vector3(0, -vineLen, 0));
        const r = new Vector3(0.35, 0, 0);
        leaves.card(vb, r, new Vector3(0, vineLen, 0), ATLAS.vine, new Vector3(Math.sin(a), 0.3, Math.cos(a)).normalize(), 0.6, 0.8, 0.6, 0.3);
        leaves.card(vb, new Vector3(0, 0, 0.35), new Vector3(0, vineLen, 0), ATLAS.vine, new Vector3(Math.cos(a), 0.3, -Math.sin(a)).normalize(), 0.6, 0.8, 0.6, 0.3);
      }
    }
    const cardsPer = lod === 0 ? 9 : 3;
    const cardSize = lod === 0 ? canopyRadius * 0.55 : canopyRadius * 0.95;
    for (const c of clusterCenters) {
      leafCluster(leaves, rng, c, canopyCenter, cardsPer, cardSize, canopyRadius * 0.22, 0.35, 0.55);
    }
    lods.push([
      { geometry: wood.build(), material: 'bark', castShadow: true },
      { geometry: leaves.build(), material: 'foliage', castShadow: true },
    ]);
  }
  return { lods };
}

export function palmTree(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const wood = new GeometryBuilder();
    const leaves = new GeometryBuilder();
    const h = rng.range(9, 13);
    const leanA = rng.range(0, Math.PI * 2);
    const lean = rng.range(0.5, 2.2);
    const segs = lod === 0 ? 10 : 4;
    const path: Vector3[] = [];
    const radii: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const off = lean * t * t;
      path.push(new Vector3(Math.sin(leanA) * off, t * h, Math.cos(leanA) * off));
      radii.push(0.24 - t * 0.07 + (t < 0.06 ? 0.08 : 0));
    }
    wood.tube(path, radii, lod === 0 ? 7 : 4, 1 / 0.9, (t) => t * t * 0.6, (t) => 0.6 + t * 0.4);
    const top = path[path.length - 1] as Vector3;
    const fronds = lod === 0 ? 14 : 8;
    for (let i = 0; i < fronds; i++) {
      const az = (i / fronds) * Math.PI * 2 + rng.range(-0.2, 0.2);
      const upper = i % 3 === 0;
      leaves.frond(
        top,
        az,
        rng.range(4.5, 6.2),
        rng.range(0.75, 0.95),
        upper ? rng.range(0.9, 1.3) : rng.range(0.35, 0.7),
        upper ? rng.range(0.9, 1.2) : rng.range(1.0, 1.5),
        lod === 0 ? 7 : 3,
        ATLAS.palm,
        0.6,
        1.0,
        0.22,
        0.55,
      );
    }
    if (lod === 0) {
      // Coconuts.
      for (let i = 0; i < rng.int(2, 5); i++) {
        const a = rng.range(0, Math.PI * 2);
        const c = top.clone().add(new Vector3(Math.sin(a) * 0.28, -0.35, Math.cos(a) * 0.28));
        wood.tube([c.clone().add(new Vector3(0, -0.15, 0)), c, c.clone().add(new Vector3(0, 0.15, 0))], [0.05, 0.14, 0.05], 5, 1, () => 0.5, () => 0.5);
      }
    }
    lods.push([
      { geometry: wood.build(), material: 'palmBark', castShadow: true },
      { geometry: leaves.build(), material: 'foliage', castShadow: true },
    ]);
  }
  return { lods };
}

export function bambooClump(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const wood = new GeometryBuilder();
    const leaves = new GeometryBuilder();
    const culms = lod === 0 ? 15 : 7;
    for (let i = 0; i < culms; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r0 = rng.range(0, 0.8);
      const h = rng.range(8, 13);
      const arch = rng.range(1.5, 3.5);
      const base = new Vector3(Math.sin(a) * r0, -0.2, Math.cos(a) * r0);
      const path: Vector3[] = [];
      const radii: number[] = [];
      const segs = lod === 0 ? 5 : 2;
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        const out = r0 + arch * t * t;
        path.push(new Vector3(Math.sin(a) * out, base.y + t * h, Math.cos(a) * out));
        radii.push(0.065 * (1 - t * 0.5));
      }
      wood.tube(path, radii, lod === 0 ? 5 : 3, 1 / 3, (t) => t * t * 0.8, () => 0.9);
      const leafCards = lod === 0 ? 5 : 2;
      for (let k = 0; k < leafCards; k++) {
        const t = rng.range(0.45, 1);
        const out = r0 + arch * t * t;
        const c = new Vector3(Math.sin(a) * out, base.y + t * h, Math.cos(a) * out);
        const yaw = rng.range(0, Math.PI * 2);
        const size = rng.range(1.4, 2.3);
        const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(size / 2);
        const upv = new Vector3(Math.sin(yaw) * 0.6, 0.8, Math.cos(yaw) * 0.6).normalize().multiplyScalar(size);
        const n = new Vector3(Math.sin(a), 0.6, Math.cos(a)).normalize();
        leaves.card(c.clone().addScaledVector(upv, -0.5), right, upv, ATLAS.bamboo, n, 0.75, 1, t * 0.8, t);
      }
    }
    lods.push([
      { geometry: wood.build(), material: 'bamboo', castShadow: true },
      { geometry: leaves.build(), material: 'foliage', castShadow: lod === 0 },
    ]);
  }
  return { lods };
}

export function fern(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const b = new GeometryBuilder();
    const count = lod === 0 ? 10 : 6;
    for (let i = 0; i < count; i++) {
      const az = (i / count) * Math.PI * 2 + rng.range(-0.25, 0.25);
      const width = rng.range(0.2, 0.28) * (lod === 0 ? 1 : 1.2);
      b.frond(new Vector3(0, 0.02, 0), az, rng.range(0.8, 1.35), width, rng.range(0.8, 1.3), rng.range(0.7, 1.0), lod === 0 ? 4 : 2, ATLAS.fern, 0.05, 0.5, 0.12, 0.5);
    }
    lods.push([{ geometry: b.build(), material: 'foliage', castShadow: false }]);
  }
  return { lods };
}

export function bigLeafPlant(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const b = new GeometryBuilder();
    const count = lod === 0 ? 8 : 4;
    for (let i = 0; i < count; i++) {
      const az = (i / count) * Math.PI * 2 + rng.range(-0.3, 0.3);
      b.frond(new Vector3(0, 0.05, 0), az, rng.range(1.0, 1.7), rng.range(0.35, 0.5), rng.range(1.2, 1.9), rng.range(0.8, 1.3), lod === 0 ? 4 : 2, ATLAS.bigleaf, 0.1, 0.6, 0.1, 0.55, 0.75);
    }
    lods.push([{ geometry: b.build(), material: 'foliage', castShadow: lod === 0 }]);
  }
  return { lods };
}

export function shrub(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const b = new GeometryBuilder();
    const center = new Vector3(0, 1.0, 0);
    leafCluster(b, rng, center, new Vector3(0, 0.4, 0), lod === 0 ? 7 : 3, lod === 0 ? 1.7 : 2.3, 0.5, 0.35, 0.25);
    lods.push([{ geometry: b.build(), material: 'foliage', castShadow: lod === 0 }]);
  }
  return { lods };
}

/** Elephant grass clump made of crossed, slightly bent cards. */
export function tallGrass(seed: number, region: 'grass' | 'rice' = 'grass', size = 1.9): SpeciesModel {
  const rng = new Random(seed);
  const b = new GeometryBuilder();
  const cards = region === 'grass' ? 6 : 3;
  for (let i = 0; i < cards; i++) {
    const yaw = (i / cards) * Math.PI + rng.range(-0.2, 0.2);
    const w = size * rng.range(0.7, 1.0);
    const h = size * rng.range(0.85, 1.15);
    const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(w / 2);
    const tilt = rng.range(-0.15, 0.15);
    const upv = new Vector3(Math.sin(yaw) * tilt, 1, Math.cos(yaw) * tilt).normalize().multiplyScalar(h);
    const n = new Vector3(Math.sin(yaw) * 0.3, 1, Math.cos(yaw) * 0.3).normalize();
    b.card(new Vector3(rng.range(-0.15, 0.15), -0.05, rng.range(-0.15, 0.15)), right, upv, ATLAS[region], n, 0.55, 1, 0, 1);
  }
  return { lods: [[{ geometry: b.build(), material: 'foliage', castShadow: false }], []] };
}

export function rock(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  const noise = new Noise2D(seed);
  for (let lod = 0; lod < 2; lod++) {
    const g = new IcosahedronGeometry(1, lod === 0 ? 2 : 1);
    const pos = g.getAttribute('position');
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = 1 + noise.fbm(v.x * 1.3 + v.z * 0.7, v.y * 1.3 - v.z * 0.5, 3) * 0.35;
      v.multiplyScalar(d);
      v.y *= 0.6;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    const count = pos.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      const s = 0.55 + Math.min(Math.max(y + 0.3, 0), 1) * 0.45;
      colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = s;
    }
    g.setAttribute('color', new BufferAttribute(colors, 3));
    g.setAttribute('aWind', new BufferAttribute(new Float32Array(count), 1));
    lods.push([{ geometry: g, material: 'rock', castShadow: true }]);
  }
  return { lods };
}

export function fallenLog(seed: number): SpeciesModel {
  const lods: ModelPart[][] = [];
  for (let lod = 0; lod < 2; lod++) {
    const rng = new Random(seed);
    const b = new GeometryBuilder();
    const len = 7;
    const path: Vector3[] = [];
    const radii: number[] = [];
    const segs = lod === 0 ? 6 : 2;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      path.push(new Vector3(-len / 2 + t * len, 0.32 + Math.sin(t * 3) * 0.05, Math.sin(t * 2.4 + seed) * 0.2));
      radii.push(0.4 - t * 0.12);
    }
    b.tube(path, radii, lod === 0 ? 8 : 5, 0.3, () => 0, () => 0.7, true);
    if (lod === 0) {
      for (let i = 0; i < 3; i++) {
        const x = rng.range(-2.5, 2.5);
        const s = new Vector3(x, 0.5, 0);
        b.tube([s, s.clone().add(new Vector3(rng.range(-0.3, 0.3), rng.range(0.6, 1.2), rng.range(-0.5, 0.5)))], [0.09, 0.04], 4, 0.5, () => 0, () => 0.7);
      }
    }
    lods.push([{ geometry: b.build(), material: 'bark', castShadow: true }]);
  }
  return { lods };
}
