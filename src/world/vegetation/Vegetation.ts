import {
  Box3,
  type Camera,
  Color,
  DynamicDrawUsage,
  Frustum,
  Group as ThreeGroup,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { Random } from '../../core/Random';
import { clamp, smoothstep } from '../../core/math';
import { Group, groups, RAPIER, type Physics } from '../../core/Physics';
import type { GraphicsPreset } from '../../core/Settings';
import { HALF_WORLD, PADDIES, paddyAt, paddyWorld, POI, WORLD_SIZE } from '../Layout';
import type { Terrain } from '../Terrain';
import type { SpeciesModel, VegMaterialKey } from './VegetationModels';
import { bambooClump, bigLeafPlant, fallenLog, fern, jungleTree, palmTree, rock, shrub, tallGrass } from './VegetationModels';

const CHUNK = 32;
const CHUNKS = WORLD_SIZE / CHUNK;

export interface FadeRange {
  near: number;
  far: number;
}

/** Supplies vegetation materials; `fade` requests a variant that shrinks instances with distance. */
export type VegMaterialFactory = (key: VegMaterialKey, fade: FadeRange | null) => Material;

export interface Exclusion {
  x: number;
  z: number;
  r: number;
}

type SpeciesId = 'emergent' | 'canopy' | 'sapling' | 'palm' | 'bamboo' | 'shrub' | 'bigleaf' | 'fern' | 'grass' | 'rice' | 'rock' | 'log';

/** Scatter grid cell size per species (metres); also used to size the instance buffers. */
/** Accumulated plant occlusion per 4 m cell that counts as fully dense jungle. */
const FOLIAGE_FULL = 0.6;
/** Sight extinction per metre through fully dense jungle (≈75 % hidden after 10 m). */
const FOLIAGE_EXTINCTION = 0.14;
/** Extinction per metre through tall grass for sight lines below ~1.6 m. */
const GRASS_EXTINCTION = 0.2;

const CELL_SIZE: Record<SpeciesId, number> = {
  emergent: 15,
  canopy: 7.5,
  sapling: 6,
  palm: 11,
  bamboo: 16,
  shrub: 4,
  bigleaf: 5,
  fern: 2.5,
  grass: 2.4,
  rice: 1.15,
  rock: 20,
  log: 28,
};

interface SpeciesDef {
  id: SpeciesId;
  model: SpeciesModel;
  groundCover: boolean;
  /** Fraction of the preset vegetation distance this species is drawn to. */
  distanceScale: number;
  /** Minimum draw distance as a fraction of the vegetation distance (used for the rice fields). */
  minDistanceScale?: number;
  /** How much the canopy darkens this species (understory lives in the shade). */
  shade: number;
}

interface ChunkInstances {
  matrices: number[];
  colors: number[];
  xz: number[];
}

interface SpeciesRuntime {
  def: SpeciesDef;
  chunks: (ChunkInstances | null)[];
  /** finalised typed arrays per chunk */
  mats: (Float32Array | null)[];
  cols: (Float32Array | null)[];
  pos: (Float32Array | null)[];
  meshes: InstancedMesh[][];
  total: number;
}

/**
 * Procedural jungle vegetation: placement, chunked frustum culling, per-instance LOD selection,
 * instanced rendering and trunk colliders. Also offers foliage density queries for AI sight.
 */
export class Vegetation {
  readonly root = new ThreeGroup();
  private readonly species: SpeciesRuntime[] = [];
  private readonly frustum = new Frustum();
  private readonly projView = new Matrix4();
  private readonly box = new Box3();
  private readonly chunkMinY = new Float32Array(CHUNKS * CHUNKS);
  private readonly chunkMaxY = new Float32Array(CHUNKS * CHUNKS);
  private readonly lastCam = new Vector3(1e9, 0, 0);
  private lastVisibleKey = '';
  /** 4 m grid of tall grass cover (0..1) for concealment. */
  readonly grassCover = new Float32Array((WORLD_SIZE / 4) * (WORLD_SIZE / 4));
  /** 4 m grid of canopy/understory density (0..1) used for line of sight. */
  readonly foliageDensity = new Float32Array((WORLD_SIZE / 4) * (WORLD_SIZE / 4));
  stats = { lod0: 0, lod1: 0 };

  constructor(
    private readonly terrain: Terrain,
    private readonly preset: GraphicsPreset,
    private readonly materials: VegMaterialFactory,
    private readonly exclusions: Exclusion[],
    seed: number,
  ) {
    const defs: SpeciesDef[] = [
      { id: 'emergent', model: jungleTree(seed + 1, 26, 9, 6), groundCover: false, distanceScale: 1, shade: 0.05 },
      { id: 'canopy', model: jungleTree(seed + 2, 15, 5.5, 5), groundCover: false, distanceScale: 1, shade: 0.2 },
      { id: 'sapling', model: jungleTree(seed + 12, 7, 2.6, 3), groundCover: false, distanceScale: 0.55, shade: 0.4 },
      { id: 'palm', model: palmTree(seed + 3), groundCover: false, distanceScale: 1, shade: 0.15 },
      { id: 'bamboo', model: bambooClump(seed + 4), groundCover: false, distanceScale: 0.85, shade: 0.2 },
      { id: 'shrub', model: shrub(seed + 5), groundCover: false, distanceScale: 0.45, shade: 0.45 },
      { id: 'bigleaf', model: bigLeafPlant(seed + 6), groundCover: false, distanceScale: 0.35, shade: 0.45 },
      { id: 'fern', model: fern(seed + 7), groundCover: true, distanceScale: 1, shade: 0.45 },
      { id: 'grass', model: tallGrass(seed + 8), groundCover: true, distanceScale: 1.3, shade: 0.3 },
      { id: 'rice', model: tallGrass(seed + 9, 'rice', 0.75), groundCover: true, distanceScale: 1.1, minDistanceScale: 0.45, shade: 0 },
      { id: 'rock', model: rock(seed + 10), groundCover: false, distanceScale: 0.6, shade: 0.35 },
      { id: 'log', model: fallenLog(seed + 11), groundCover: false, distanceScale: 0.5, shade: 0.35 },
    ];
    for (const def of defs) {
      this.species.push({
        def,
        chunks: new Array<ChunkInstances | null>(CHUNKS * CHUNKS).fill(null),
        mats: [],
        cols: [],
        pos: [],
        meshes: [],
        total: 0,
      });
    }
    this.computeChunkHeights();
  }

  // ------------------------------------------------------------------ placement

  private computeChunkHeights(): void {
    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        let mn = Infinity;
        let mx = -Infinity;
        for (let z = 0; z <= CHUNK; z += 8) {
          for (let x = 0; x <= CHUNK; x += 8) {
            const h = this.terrain.heightAt(cx * CHUNK + x - HALF_WORLD, cz * CHUNK + z - HALF_WORLD);
            mn = Math.min(mn, h);
            mx = Math.max(mx, h);
          }
        }
        this.chunkMinY[cz * CHUNKS + cx] = mn - 1;
        this.chunkMaxY[cz * CHUNKS + cx] = mx + 32;
      }
    }
  }

  private excluded(x: number, z: number, margin: number): boolean {
    for (const e of this.exclusions) {
      const dx = x - e.x;
      const dz = z - e.z;
      const r = e.r + margin;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /** Generates all instances and Rapier colliders. */
  generate(physics: Physics): void {
    const rng = new Random(9001);
    const t = this.terrain;
    const density = this.preset.vegetationDensity;
    const m = new Matrix4();
    const q = new Quaternion();
    const s = new Vector3();
    const p = new Vector3();
    const up = new Vector3(0, 1, 0);
    const tint = new Color();

    const add = (sp: SpeciesRuntime, x: number, z: number, scale: number, yaw: number, tintVar: number, tilt = 0, yOffset = 0): void => {
      const y = t.heightAt(x, z) + yOffset;
      p.set(x, y, z);
      q.setFromAxisAngle(up, yaw);
      if (tilt !== 0) {
        const tq = new Quaternion().setFromAxisAngle(new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), tilt);
        q.premultiply(tq);
      }
      s.setScalar(scale);
      m.compose(p, q, s);
      const cx = clamp(Math.floor((x + HALF_WORLD) / CHUNK), 0, CHUNKS - 1);
      const cz = clamp(Math.floor((z + HALF_WORLD) / CHUNK), 0, CHUNKS - 1);
      const ci = cz * CHUNKS + cx;
      let chunk = sp.chunks[ci];
      if (!chunk) {
        chunk = { matrices: [], colors: [], xz: [] };
        sp.chunks[ci] = chunk;
      }
      for (let k = 0; k < 16; k++) chunk.matrices.push(m.elements[k] as number);
      const v = (1 + (rng.next() - 0.5) * tintVar) * (1 - sp.def.shade * t.canopyAt(x, z));
      tint.setRGB(v * (1 + (rng.next() - 0.5) * 0.1), v, v * (1 + (rng.next() - 0.5) * 0.12));
      chunk.colors.push(tint.r, tint.g, tint.b);
      chunk.xz.push(x, z);
      sp.total++;
    };

    const gridN = WORLD_SIZE / 4;
    this.foliageDensity.fill(0);
    /** `occlusion`: how much one plant blocks sight at eye height (feeds the foliage density grid). */
    const scatter = (
      id: SpeciesId,
      prob: (x: number, z: number) => number,
      place: (sp: SpeciesRuntime, x: number, z: number) => void,
      occlusion = 0,
    ): void => {
      const sp = this.species.find((r) => r.def.id === id) as SpeciesRuntime;
      const cell = CELL_SIZE[id];
      const n = Math.floor(WORLD_SIZE / cell);
      for (let iz = 0; iz < n; iz++) {
        for (let ix = 0; ix < n; ix++) {
          const x = -HALF_WORLD + (ix + rng.next()) * cell;
          const z = -HALF_WORLD + (iz + rng.next()) * cell;
          if (Math.abs(x) > HALF_WORLD - 8 || Math.abs(z) > HALF_WORLD - 8) continue;
          const pr = prob(x, z);
          if (pr <= 0 || rng.next() > pr) continue;
          place(sp, x, z);
          if (occlusion > 0) {
            const gi = clamp(Math.floor((z + HALF_WORLD) / 4), 0, gridN - 1) * gridN + clamp(Math.floor((x + HALF_WORLD) / 4), 0, gridN - 1);
            this.foliageDensity[gi] = (this.foliageDensity[gi] as number) + occlusion;
          }
        }
      }
    };

    const riverInfo = (x: number, z: number): { d: number; w: number } => {
      const d = t.river.field.distanceAt(x, z);
      const w = t.river.widthAt(t.river.field.paramAt(x, z)) * 0.5;
      return { d, w };
    };
    const trailDist = (x: number, z: number): number => t.trails.field.distanceAt(x, z);
    const slopeOk = (x: number, z: number, max: number): boolean => {
      const n = t.normalAt(x, z, p);
      return n.y > max;
    };
    const villageDist = (x: number, z: number): number => Math.hypot(x - POI.village.x, z - POI.village.z);

    const treeCollider = (x: number, z: number, radius: number, height: number): void => {
      const y = t.heightAt(x, z);
      physics.addCollider(
        RAPIER.ColliderDesc.cylinder(height / 2, radius).setTranslation(x, y + height / 2 - 0.3, z).setCollisionGroups(groups(Group.WORLD, 0xffff)),
        { surface: 'wood' },
      );
    };

    // Large emergent trees.
    scatter('emergent', (x, z) => {
      const j = t.jungleAt(x, z);
      const { d, w } = riverInfo(x, z);
      if (d < w + 10 || trailDist(x, z) < 4 || this.excluded(x, z, 6) || !slopeOk(x, z, 0.72)) return 0;
      return Math.pow(j, 1.5) * 0.55;
    }, (sp, x, z) => {
      const sc = rng.range(0.75, 1.25);
      add(sp, x, z, sc, rng.range(0, Math.PI * 2), 0.25);
      treeCollider(x, z, 0.68 * sc, 10);
    }, 0.1);
    // Mid canopy trees.
    scatter('canopy', (x, z) => {
      const j = t.jungleAt(x, z);
      const { d, w } = riverInfo(x, z);
      if (d < w + 5 || trailDist(x, z) < 3 || this.excluded(x, z, 4) || !slopeOk(x, z, 0.6)) return 0;
      return j * 0.62 * (0.7 + density * 0.3);
    }, (sp, x, z) => {
      const sc = rng.range(0.7, 1.3);
      add(sp, x, z, sc, rng.range(0, Math.PI * 2), 0.3);
      treeCollider(x, z, 0.4 * sc, 7);
    }, 0.15 / (0.7 + density * 0.3));
    // Young trees fill the middle layer and break up long sight lines.
    scatter('sapling', (x, z) => {
      const j = t.jungleAt(x, z);
      const { d, w } = riverInfo(x, z);
      if (d < w + 3 || trailDist(x, z) < 2.4 || this.excluded(x, z, 2) || paddyAt(x, z).edge < 4) return 0;
      return j * 0.55 * (0.6 + density * 0.4);
    }, (sp, x, z) => {
      const sc = rng.range(0.7, 1.25);
      add(sp, x, z, sc, rng.range(0, Math.PI * 2), 0.3, rng.range(-0.06, 0.06));
      treeCollider(x, z, 0.14 * sc, 4);
    }, 0.45 / (0.6 + density * 0.4));
    // Palms: river banks, paddy edges, village surroundings and scattered in the jungle.
    scatter('palm', (x, z) => {
      const { d, w } = riverInfo(x, z);
      if (d < w + 3 || trailDist(x, z) < 2.5 || this.excluded(x, z, 3)) return 0;
      const pd = paddyAt(x, z);
      if (pd.inside) return 0;
      let pr = t.jungleAt(x, z) * 0.1;
      pr += (1 - smoothstep(w + 6, w + 45, d)) * 0.45;
      pr += (1 - smoothstep(4, 22, pd.edge)) * 0.5;
      const vd = villageDist(x, z);
      pr += (1 - smoothstep(30, 130, vd)) * 0.35;
      return pr;
    }, (sp, x, z) => {
      const sc = rng.range(0.8, 1.2);
      add(sp, x, z, sc, rng.range(0, Math.PI * 2), 0.2);
      treeCollider(x, z, 0.26 * sc, 6);
    }, 0.1);
    // Bamboo thickets near water and the village.
    scatter('bamboo', (x, z) => {
      const { d, w } = riverInfo(x, z);
      if (d < w + 4 || trailDist(x, z) < 4 || this.excluded(x, z, 4) || paddyAt(x, z).edge < 5) return 0;
      return (1 - smoothstep(w + 8, w + 50, d)) * 0.5 + t.jungleAt(x, z) * 0.08 + (1 - smoothstep(60, 120, villageDist(x, z))) * 0.25;
    }, (sp, x, z) => {
      add(sp, x, z, rng.range(0.8, 1.2), rng.range(0, Math.PI * 2), 0.2);
      treeCollider(x, z, 0.9, 6);
    }, 0.6);
    // Understory.
    const under = (minTrail: number) => (x: number, z: number): number => {
      const { d, w } = riverInfo(x, z);
      if (d < w + 1.5 || trailDist(x, z) < minTrail || this.excluded(x, z, 1) || paddyAt(x, z).edge < 2) return 0;
      return t.jungleAt(x, z);
    };
    const underDensity = 0.5 + density * 0.5;
    scatter('shrub', (x, z) => under(2.2)(x, z) * 0.62 * underDensity, (sp, x, z) => add(sp, x, z, rng.range(0.7, 1.5), rng.range(0, 6.28), 0.35), 0.35 / underDensity);
    scatter('bigleaf', (x, z) => under(2)(x, z) * 0.42 * underDensity + (1 - smoothstep(55, 90, villageDist(x, z))) * 0.12, (sp, x, z) => add(sp, x, z, rng.range(0.7, 1.6), rng.range(0, 6.28), 0.3), 0.4 / underDensity);
    scatter('fern', (x, z) => under(1.6)(x, z) * 0.72 * underDensity, (sp, x, z) => add(sp, x, z, rng.range(0.7, 1.5), rng.range(0, 6.28), 0.35), 0.08 / underDensity);
    // Elephant grass in open ground (clearings, paddy surroundings, river banks, LZ edges).
    scatter('grass', (x, z) => {
      const { d, w } = riverInfo(x, z);
      if (d < w + 0.5 || trailDist(x, z) < 1.8 || paddyAt(x, z).edge < 1.2) return 0;
      const [path, grass] = t.splatAt(x, z);
      // Landing zones and the village keep a few scattered clumps, open ground elsewhere is overgrown.
      const lzDist = Math.min(Math.hypot(x - POI.lz.x, z - POI.lz.z), Math.hypot(x - POI.extraction.x, z - POI.extraction.z));
      if (lzDist < 30) return lzDist < 12 ? 0 : grass * 0.16;
      if (this.excluded(x, z, 2)) return 0;
      const open = 1 - t.jungleAt(x, z);
      return grass * open * (1 - path) * 0.85 * density + t.jungleAt(x, z) * 0.04;
    }, (sp, x, z) => {
      add(sp, x, z, rng.range(0.7, 1.25), rng.range(0, 6.28), 0.3);
      const gi = Math.floor((z + HALF_WORLD) / 4) * (WORLD_SIZE / 4) + Math.floor((x + HALF_WORLD) / 4);
      this.grassCover[gi] = Math.min(1, (this.grassCover[gi] as number) + 0.5);
    });
    // Rocks and fallen logs.
    scatter('rock', (x, z) => {
      if (trailDist(x, z) < 3 || this.excluded(x, z, 3) || paddyAt(x, z).edge < 3) return 0;
      const n = t.normalAt(x, z, p);
      return 0.12 + (1 - n.y) * 2;
    }, (sp, x, z) => {
      const sc = rng.range(0.3, 1.6);
      add(sp, x, z, sc, rng.range(0, 6.28), 0.2, 0, -0.2 * sc);
      if (sc > 0.6) {
        physics.addCollider(
          RAPIER.ColliderDesc.ball(sc * 0.75).setTranslation(x, t.heightAt(x, z) - 0.1 * sc, z).setCollisionGroups(groups(Group.WORLD, 0xffff)),
          { surface: 'dirt' },
        );
      }
    });
    scatter('log', (x, z) => {
      if (trailDist(x, z) < 4 || this.excluded(x, z, 5) || paddyAt(x, z).edge < 5 || riverInfo(x, z).d < 25) return 0;
      return t.jungleAt(x, z) * 0.3;
    }, (sp, x, z) => {
      const yaw = rng.range(0, Math.PI * 2);
      const sc = rng.range(0.8, 1.2);
      add(sp, x, z, sc, yaw, 0.2);
      const y = t.heightAt(x, z);
      const rot = new Quaternion().setFromAxisAngle(up, yaw).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
      physics.addCollider(
        RAPIER.ColliderDesc.capsule(3.2 * sc, 0.38 * sc)
          .setTranslation(x, y + 0.32 * sc, z)
          .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
          .setCollisionGroups(groups(Group.WORLD, 0xffff)),
        { surface: 'wood' },
      );
    });
    // Rice in rows inside every paddy cell.
    const rice = this.species.find((r) => r.def.id === 'rice') as SpeciesRuntime;
    const spacing = 1.15;
    for (let c = 0; c < PADDIES.cols; c++) {
      for (let r = 0; r < PADDIES.rows; r++) {
        for (let u = c * PADDIES.cellW + 1.4; u < (c + 1) * PADDIES.cellW - 1.2; u += spacing) {
          for (let v = r * PADDIES.cellL + 1.4; v < (r + 1) * PADDIES.cellL - 1.2; v += spacing) {
            if (rng.next() > 0.9 * Math.min(1, density + 0.2)) continue;
            const w = paddyWorld(u + rng.range(-0.15, 0.15), v + rng.range(-0.15, 0.15));
            add(rice, w.x, w.z, rng.range(0.8, 1.2), rng.range(0, 6.28), 0.2);
          }
        }
      }
    }

    this.finalise();
    this.buildFoliageDensity();
  }

  private finalise(): void {
    for (const sp of this.species) {
      for (let i = 0; i < sp.chunks.length; i++) {
        const c = sp.chunks[i];
        sp.mats[i] = c ? new Float32Array(c.matrices) : null;
        sp.cols[i] = c ? new Float32Array(c.colors) : null;
        sp.pos[i] = c ? new Float32Array(c.xz) : null;
      }
      sp.chunks.fill(null);
      const maxDist = this.maxDistance(sp.def);
      const cellArea = CELL_SIZE[sp.def.id] * CELL_SIZE[sp.def.id];
      const fade = maxDist < this.preset.vegetationDistance * 0.95 ? { near: maxDist * 0.72, far: maxDist * 0.98 } : null;
      const estimate = Math.ceil(((Math.PI * maxDist * maxDist) / cellArea) * 1.3) + 128;
      const capacity = Math.min(sp.total, estimate);
      sp.def.model.lods.forEach((parts, lod) => {
        if (parts.length === 0) {
          sp.meshes.push([]);
          return;
        }
        const list = parts.map((part) => {
          const mesh = new InstancedMesh(part.geometry, this.materials(part.material, fade), Math.max(1, capacity));
          mesh.instanceMatrix.setUsage(DynamicDrawUsage);
          mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 3), 3);
          mesh.instanceColor.setUsage(DynamicDrawUsage);
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = part.castShadow && lod === 0;
          mesh.receiveShadow = true;
          mesh.matrixAutoUpdate = false;
          mesh.name = `${sp.def.id}-lod${lod}`;
          this.root.add(mesh);
          return mesh;
        });
        // All parts of a LOD share the instance buffers of the first part.
        const first = list[0] as InstancedMesh;
        for (const mesh of list) {
          mesh.instanceMatrix = first.instanceMatrix;
          mesh.instanceColor = first.instanceColor;
        }
        sp.meshes.push(list);
      });
    }
  }

  private maxDistance(def: SpeciesDef): number {
    const d = (def.groundCover ? this.preset.groundCoverDistance : this.preset.vegetationDistance) * def.distanceScale;
    return Math.max(d, this.preset.vegetationDistance * (def.minDistanceScale ?? 0));
  }

  /**
   * Normalises the per-cell plant occlusion accumulated during scattering (dense jungle ≈ 1) and
   * softens it with a 3×3 blur, since plants spread across cell borders.
   */
  private buildFoliageDensity(): void {
    const n = WORLD_SIZE / 4;
    const raw = this.foliageDensity.slice();
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        let sum = 0;
        let count = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const zz = z + dz;
            if (xx < 0 || zz < 0 || xx >= n || zz >= n) continue;
            sum += raw[zz * n + xx] as number;
            count++;
          }
        }
        const v = (raw[z * n + x] as number) * 0.5 + (sum / count) * 0.5;
        this.foliageDensity[z * n + x] = Math.min(1, v / FOLIAGE_FULL);
      }
    }
  }

  // ------------------------------------------------------------------ queries

  /** Tall grass cover at a position (0..1). */
  grassAt(x: number, z: number): number {
    const n = WORLD_SIZE / 4;
    const gx = clamp(Math.floor((x + HALF_WORLD) / 4), 0, n - 1);
    const gz = clamp(Math.floor((z + HALF_WORLD) / 4), 0, n - 1);
    return this.grassCover[gz * n + gx] as number;
  }

  /**
   * Fraction (0..1) of a sight line blocked by foliage between two points. Lines high above the
   * ground (e.g. over the canopy) are not occluded by undergrowth.
   */
  sightOcclusion(from: Vector3, to: Vector3): number {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 4) return 0;
    const steps = Math.ceil(dist / 3);
    let acc = 0;
    const n = WORLD_SIZE / 4;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = from.x + dx * t;
      const z = from.z + dz * t;
      const gx = clamp(Math.floor((x + HALF_WORLD) / 4), 0, n - 1);
      const gz = clamp(Math.floor((z + HALF_WORLD) / 4), 0, n - 1);
      const y = from.y + (to.y - from.y) * t;
      const ground = this.terrain.heightAt(x, z);
      const above = y - ground;
      const foliage = (this.foliageDensity[gz * n + gx] as number) * (above < 6 ? 1 : 0.3);
      const grass = (this.grassCover[gz * n + gx] as number) * (above < 1.6 ? 1 : 0);
      acc += (foliage * FOLIAGE_EXTINCTION + grass * GRASS_EXTINCTION) * (dist / steps);
    }
    // Beer–Lambert style: each metre of foliage removes a fraction of what is still visible.
    return 1 - Math.exp(-acc);
  }

  // ------------------------------------------------------------------ runtime

  update(camera: Camera): void {
    const cam = camera.position;
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    const lodDist = this.preset.lodDistance;
    const maxAll = this.species.reduce((m, sp) => Math.max(m, this.maxDistance(sp.def)), 0);
    // Determine visible chunks.
    const visible: number[] = [];
    const ccx = Math.floor((cam.x + HALF_WORLD) / CHUNK);
    const ccz = Math.floor((cam.z + HALF_WORLD) / CHUNK);
    const range = Math.ceil(maxAll / CHUNK) + 1;
    for (let cz = Math.max(0, ccz - range); cz <= Math.min(CHUNKS - 1, ccz + range); cz++) {
      for (let cx = Math.max(0, ccx - range); cx <= Math.min(CHUNKS - 1, ccx + range); cx++) {
        const ci = cz * CHUNKS + cx;
        const x0 = cx * CHUNK - HALF_WORLD;
        const z0 = cz * CHUNK - HALF_WORLD;
        const ddx = Math.max(x0 - cam.x, 0, cam.x - (x0 + CHUNK));
        const ddz = Math.max(z0 - cam.z, 0, cam.z - (z0 + CHUNK));
        const d = Math.hypot(ddx, ddz);
        if (d > maxAll) continue;
        if (d > 28) {
          this.box.min.set(x0 - 12, this.chunkMinY[ci] as number, z0 - 12);
          this.box.max.set(x0 + CHUNK + 12, this.chunkMaxY[ci] as number, z0 + CHUNK + 12);
          if (!this.frustum.intersectsBox(this.box)) continue;
        }
        visible.push(ci);
      }
    }
    const key = visible.join(',');
    const moved = cam.distanceToSquared(this.lastCam) > 2.5 * 2.5;
    if (!moved && key === this.lastVisibleKey) return;
    this.lastVisibleKey = key;
    this.lastCam.copy(cam);

    this.stats.lod0 = 0;
    this.stats.lod1 = 0;
    for (const sp of this.species) {
      const maxD = this.maxDistance(sp.def);
      const lod0D = sp.def.groundCover ? maxD * 0.45 : Math.min(lodDist * (sp.def.id === 'emergent' ? 1.25 : 1), maxD);
      const lod0 = sp.meshes[0] ?? [];
      const lod1 = sp.meshes[1] ?? [];
      const cap0 = (lod0[0]?.instanceMatrix.count ?? 0);
      const cap1 = (lod1[0]?.instanceMatrix.count ?? 0);
      let n0 = 0;
      let n1 = 0;
      const m0 = lod0[0]?.instanceMatrix.array as Float32Array | undefined;
      const c0 = lod0[0]?.instanceColor?.array as Float32Array | undefined;
      const m1 = lod1[0]?.instanceMatrix.array as Float32Array | undefined;
      const c1 = lod1[0]?.instanceColor?.array as Float32Array | undefined;
      const maxD2 = maxD * maxD;
      const lod0D2 = lod0D * lod0D;
      for (const ci of visible) {
        const mats = sp.mats[ci];
        if (!mats) continue;
        const cols = sp.cols[ci] as Float32Array;
        const pos = sp.pos[ci] as Float32Array;
        const count = pos.length / 2;
        for (let i = 0; i < count; i++) {
          const dx = (pos[i * 2] as number) - cam.x;
          const dz = (pos[i * 2 + 1] as number) - cam.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > maxD2) continue;
          if (d2 < lod0D2 || lod1.length === 0) {
            if (n0 >= cap0 || !m0 || !c0) continue;
            m0.set(mats.subarray(i * 16, i * 16 + 16), n0 * 16);
            c0.set(cols.subarray(i * 3, i * 3 + 3), n0 * 3);
            n0++;
          } else {
            if (n1 >= cap1 || !m1 || !c1) continue;
            m1.set(mats.subarray(i * 16, i * 16 + 16), n1 * 16);
            c1.set(cols.subarray(i * 3, i * 3 + 3), n1 * 3);
            n1++;
          }
        }
      }
      this.commit(lod0, n0);
      this.commit(lod1, n1);
      this.stats.lod0 += n0;
      this.stats.lod1 += n1;
    }
  }

  private commit(meshes: InstancedMesh[], count: number): void {
    const first = meshes[0];
    if (!first) return;
    for (const mesh of meshes) {
      mesh.count = count;
      mesh.visible = count > 0;
    }
    first.instanceMatrix.clearUpdateRanges();
    first.instanceMatrix.addUpdateRange(0, count * 16);
    first.instanceMatrix.needsUpdate = true;
    if (first.instanceColor) {
      first.instanceColor.clearUpdateRanges();
      first.instanceColor.addUpdateRange(0, count * 3);
      first.instanceColor.needsUpdate = true;
    }
  }

  /** Total number of generated instances (for debugging). */
  get totalInstances(): number {
    return this.species.reduce((a, s) => a + s.total, 0);
  }
}

