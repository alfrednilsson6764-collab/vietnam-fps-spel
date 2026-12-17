import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  Group as ThreeGroup,
  LinearFilter,
  Mesh,
  type Material,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  NoColorSpace,
  ClampToEdgeWrapping,
  type Camera,
} from 'three';
import { Noise2D } from '../core/Noise';
import { clamp, lerp, smoothstep } from '../core/math';
import { Group, groups, RAPIER, type Physics, type SurfaceType } from '../core/Physics';
import {
  CELL,
  GRID,
  GRID_VERTS,
  HALF_WORLD,
  PADDIES,
  paddyAt,
  paddyLocal,
  POI,
  River,
  Trails,
  WORLD_SIZE,
  type FlatArea,
} from './Layout';

const CHUNK_CELLS = 64;
const CHUNKS = GRID / CHUNK_CELLS;
const LOD_STEPS = [1, 2, 4];

interface TerrainChunk {
  group: ThreeGroup;
  lods: Mesh[];
  cx: number;
  cz: number;
}

/**
 * Procedural heightmap terrain. Generates heights, a splat (material weight) map and a jungle mask,
 * builds chunked LOD meshes and a matching Rapier heightfield collider.
 */
export class Terrain {
  readonly heights = new Float32Array(GRID_VERTS * GRID_VERTS);
  /** RGBA8: R = path/dirt, G = grass, B = mud, A = macro variation. */
  readonly splat = new Uint8Array(GRID_VERTS * GRID_VERTS * 4);
  /** 0..1 jungle coverage (trees + undergrowth). */
  readonly jungle = new Float32Array(GRID_VERTS * GRID_VERTS);
  /** 0..1 smoothed canopy cover (shade from the tree crowns, also over trails). */
  readonly canopy = new Float32Array(GRID_VERTS * GRID_VERTS);
  readonly river: River;
  readonly trails: Trails;
  readonly flatAreas: FlatArea[];
  readonly root = new ThreeGroup();
  splatTexture!: DataTexture;
  private readonly chunks: TerrainChunk[] = [];
  private readonly noise: Noise2D;
  private readonly noise2: Noise2D;

  constructor(seed: number) {
    this.noise = new Noise2D(seed);
    this.noise2 = new Noise2D(seed + 17);
    this.river = new River();
    this.trails = new Trails();
    this.flatAreas = [
      { x: POI.lz.x, z: POI.lz.z, inner: 34, outer: 75 },
      { x: POI.village.x, z: POI.village.z, inner: 62, outer: 115 },
      { x: POI.extraction.x, z: POI.extraction.z, inner: 26, outer: 60 },
    ];
    this.generateHeights();
    this.generateSplatAndMask();
  }

  // ---------------------------------------------------------------- generation

  private baseHeight(x: number, z: number): number {
    const n = this.noise;
    let h = 14 + n.fbm(x / 420, z / 420, 5) * 16 + n.ridged(x / 230 + 10, z / 230 - 4, 4) * 10;
    // Hill for the extraction LZ.
    const de = Math.hypot(x - POI.extraction.x, z - POI.extraction.z);
    h += 12 * Math.exp(-(de * de) / (2 * 110 * 110));
    // Mountains along the map edges keep the player inside.
    const e = Math.max(Math.abs(x), Math.abs(z)) / HALF_WORLD;
    h += smoothstep(0.8, 0.98, e) * 60;
    // Gentle hillside around the rice terraces matching their levels.
    const { u, v } = paddyLocal(x, z);
    const pW = PADDIES.cols * PADDIES.cellW;
    const pL = PADDIES.rows * PADDIES.cellL;
    const du = Math.max(-u, u - pW, 0);
    const dv = Math.max(-v, v - pL, 0);
    const dp = Math.hypot(du, dv);
    const plane =
      PADDIES.baseLevel +
      (clamp(u, -60, pW + 60) / PADDIES.cellW) * PADDIES.stepPerCol +
      (clamp(v, -60, pL + 60) / PADDIES.cellL) * PADDIES.stepPerRow +
      0.4;
    h = lerp(plane, h, smoothstep(20, 140, dp));
    return h;
  }

  private generateHeights(): void {
    const H = this.heights;
    // Precompute flat-area target heights from the base terrain.
    for (const a of this.flatAreas) a.height = this.baseHeight(a.x, a.z) + (a === this.flatAreas[2] ? 1 : 0);

    for (let gz = 0; gz < GRID_VERTS; gz++) {
      const z = gz * CELL - HALF_WORLD;
      for (let gx = 0; gx < GRID_VERTS; gx++) {
        const x = gx * CELL - HALF_WORLD;
        let h = this.baseHeight(x, z);

        // Flattened clearings (LZ, village, extraction).
        for (const a of this.flatAreas) {
          const d = Math.hypot(x - a.x, z - a.z);
          if (d < a.outer) h = lerp(a.height as number, h, smoothstep(a.inner, a.outer, d));
        }

        // River valley and channel.
        const idx = gz * GRID_VERTS + gx;
        const d = this.river.field.dist[idx] as number;
        if (d < this.river.field.maxDist) {
          const s = this.river.field.param[idx] as number;
          const w = this.river.widthAt(s) * 0.5;
          const wl = this.river.waterLevelAt(s);
          const bank = wl + 0.9;
          const valley = smoothstep(w + 3, w + 95, d);
          h = lerp(bank + (h - bank) * 0.2, h, valley);
          h = Math.max(h, bank * (1 - valley) + h * valley);
          // Channel, then a bank that climbs continuously to the surrounding ground (no cut-off cliff,
          // so soldiers can wade across and climb out).
          if (d < w + 9) {
            const depth = this.river.depthAt(s, x, z);
            const c = d < w ? wl - depth * (1 - (d / w) * (d / w)) : lerp(wl, Math.max(h, bank), smoothstep(w, w + 9, d));
            h = c;
          }
        }

        // Paddy terraces (after the river valley so that it cannot drown the lower terraces; the
        // river channel itself always wins).
        const p = paddyAt(x, z);
        if (p.edge < 18) {
          const terr = p.level + p.dike * 0.42;
          let wTerr = 1 - smoothstep(0, 18, p.edge);
          if (d < this.river.field.maxDist) {
            const w = this.river.widthAt(this.river.field.param[idx] as number) * 0.5;
            wTerr *= smoothstep(w + 5, w + 14, d);
          }
          h = lerp(h, terr, wTerr);
        }

        // Micro relief, damped on trails, paddies and the village yard.
        const trailD = this.trails.field.dist[idx] as number;
        const calm = Math.min(smoothstep(1, 5, trailD), p.edge < 2 ? 0.15 : 1);
        h += this.noise2.fbm(x / 11, z / 11, 3) * 0.45 * calm;
        // Slightly sunken, worn trails.
        h -= (1 - smoothstep(0.8, 2.6, trailD)) * 0.12;
        H[idx] = h;
      }
    }
    this.carveFordRamp(H);
  }

  /**
   * The paddy terraces end in a steep step above the river's east bank. At the ford a worn ramp
   * leads up from the water so that soldiers (and the player) can wade across and climb out.
   */
  private carveFordRamp(H: Float32Array): void {
    const x0 = -22;
    const x1 = -6;
    const g = (v: number): number => Math.round((v + HALF_WORLD) / CELL);
    for (let z = 96; z <= 156; z += CELL) {
      const wz = smoothstep(96, 106, z) * (1 - smoothstep(146, 156, z));
      if (wz <= 0) continue;
      const row = g(z) * GRID_VERTS;
      const hb = H[row + g(x0)] as number;
      const ht = H[row + g(x1)] as number;
      for (let x = x0; x <= x1; x += CELL) {
        const idx = row + g(x);
        const h = H[idx] as number;
        const ramp = lerp(hb, ht, smoothstep(x0, x1, x) * 0.5 + ((x - x0) / (x1 - x0)) * 0.5);
        H[idx] = lerp(h, Math.min(h, ramp), wz);
      }
    }
  }

  private generateSplatAndMask(): void {
    const S = this.splat;
    const J = this.jungle;
    const C = this.canopy;
    for (let gz = 0; gz < GRID_VERTS; gz++) {
      const z = gz * CELL - HALF_WORLD;
      for (let gx = 0; gx < GRID_VERTS; gx++) {
        const x = gx * CELL - HALF_WORLD;
        const idx = gz * GRID_VERTS + gx;
        const slope = this.slopeAtIndex(gx, gz);
        let jungle = smoothstep(-0.3, 0.2, this.noise.fbm(x / 170 + 31, z / 170 - 7, 3) + 0.38);
        // Crown cover ignores trails: the canopy closes over narrow paths.
        let canopy = jungle;
        let path = 0;
        let grass = 0;
        let mud = 0;

        const trailD = this.trails.field.dist[idx] as number;
        path = Math.max(path, 1 - smoothstep(1.2, 2.8, trailD));
        jungle *= smoothstep(2.5, 6, trailD);

        const rd = this.river.field.dist[idx] as number;
        const rs = this.river.field.param[idx] as number;
        const rw = this.river.widthAt(rs) * 0.5;
        mud = Math.max(mud, 1 - smoothstep(rw + 2, rw + 10, rd));
        grass = Math.max(grass, (1 - smoothstep(rw + 6, rw + 22, rd)) * 0.7);
        jungle *= smoothstep(rw + 4, rw + 18, rd);
        canopy *= smoothstep(rw - 2, rw + 12, rd);

        const p = paddyAt(x, z);
        if (p.edge < 30) {
          const inside = 1 - smoothstep(0, 4, p.edge);
          mud = Math.max(mud, inside * (1 - p.dike));
          grass = Math.max(grass, inside * p.dike, (1 - smoothstep(4, 30, p.edge)) * 0.8);
          jungle *= smoothstep(6, 30, p.edge);
          canopy *= smoothstep(2, 24, p.edge);
        }

        for (const a of this.flatAreas) {
          const d = Math.hypot(x - a.x, z - a.z);
          const open = 1 - smoothstep(a.inner * 0.9, a.outer, d);
          jungle *= 1 - open;
          canopy *= 1 - open;
          if (a === this.flatAreas[1]) {
            grass = Math.max(grass, open * 0.9);
            path = Math.max(path, (1 - smoothstep(20, a.inner, d)) * 0.75);
          } else {
            // Rotor wash and boots have churned the landing zones into patches of mud.
            const churn = smoothstep(0.4, 0.62, this.noise.fbm(x / 9, z / 9, 3) * 0.5 + 0.5) * (1 - smoothstep(a.inner * 0.5, a.inner * 1.1, d));
            grass = Math.max(grass, open * 0.9 * (1 - churn * 0.85));
            mud = Math.max(mud, open * churn * 0.9);
          }
        }

        // Natural clearings with elephant grass.
        const clearing = smoothstep(0.62, 0.75, this.noise2.fbm(x / 90 - 13, z / 90 + 5, 3) * 0.5 + 0.5);
        jungle *= 1 - clearing;
        canopy *= 1 - clearing;
        grass = Math.max(grass, clearing);
        // Low wet hollows.
        const wet = smoothstep(0.6, 0.78, this.noise2.fbm(x / 60, z / 60, 3) * 0.5 + 0.5);
        mud = Math.max(mud, wet * 0.8 * (1 - path));
        // Edge mountains: rock and thinner jungle.
        grass *= 1 - smoothstep(0.35, 0.6, slope);

        J[idx] = clamp(jungle, 0, 1);
        C[idx] = clamp(canopy, 0, 1);
        const p4 = idx * 4;
        S[p4] = Math.round(clamp(path, 0, 1) * 255);
        S[p4 + 1] = Math.round(clamp(grass * (1 - path), 0, 1) * 255);
        S[p4 + 2] = Math.round(clamp(mud * (1 - path * 0.7), 0, 1) * 255);
      }
    }
    // Soften the canopy mask (crowns overhang trails and edges) and store it in the alpha channel.
    blurGrid(C, GRID_VERTS, 3);
    blurGrid(C, GRID_VERTS, 3);
    for (let i = 0; i < C.length; i++) S[i * 4 + 3] = Math.round(clamp(C[i] as number, 0, 1) * 255);
    const tex = new DataTexture(S, GRID_VERTS, GRID_VERTS, RGBAFormat, UnsignedByteType);
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
    tex.colorSpace = NoColorSpace;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this.splatTexture = tex;
  }

  private slopeAtIndex(gx: number, gz: number): number {
    const H = this.heights;
    const x0 = Math.max(gx - 1, 0);
    const x1 = Math.min(gx + 1, GRID);
    const z0 = Math.max(gz - 1, 0);
    const z1 = Math.min(gz + 1, GRID);
    const dx = ((H[gz * GRID_VERTS + x1] as number) - (H[gz * GRID_VERTS + x0] as number)) / ((x1 - x0) * CELL);
    const dz = ((H[z1 * GRID_VERTS + gx] as number) - (H[z0 * GRID_VERTS + gx] as number)) / ((z1 - z0) * CELL);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }

  // ---------------------------------------------------------------- queries

  /**
   * Exact terrain height at (x, z), using the same triangulation as the physics heightfield
   * (each cell split along the (x1,z0)-(x0,z1) diagonal).
   */
  heightAt(x: number, z: number): number {
    const fx = clamp((x + HALF_WORLD) / CELL, 0, GRID - 1e-5);
    const fz = clamp((z + HALF_WORLD) / CELL, 0, GRID - 1e-5);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const u = fx - ix;
    const v = fz - iz;
    const H = this.heights;
    const i = iz * GRID_VERTS + ix;
    const h00 = H[i] as number;
    const h10 = H[i + 1] as number;
    const h01 = H[i + GRID_VERTS] as number;
    const h11 = H[i + GRID_VERTS + 1] as number;
    if (u + v <= 1) return h00 + u * (h10 - h00) + v * (h01 - h00);
    return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  }

  normalAt(x: number, z: number, out: Vector3): Vector3 {
    const e = 1;
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    return out.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  private sampleGrid(field: Float32Array, x: number, z: number): number {
    const fx = clamp((x + HALF_WORLD) / CELL, 0, GRID - 1e-4);
    const fz = clamp((z + HALF_WORLD) / CELL, 0, GRID - 1e-4);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * GRID_VERTS + ix;
    return lerp(
      lerp(field[i] as number, field[i + 1] as number, tx),
      lerp(field[i + GRID_VERTS] as number, field[i + GRID_VERTS + 1] as number, tx),
      tz,
    );
  }

  canopyAt(x: number, z: number): number {
    return this.sampleGrid(this.canopy, x, z);
  }

  jungleAt(x: number, z: number): number {
    return this.sampleGrid(this.jungle, x, z);
  }

  /** Splat weights at a position: [path, grass, mud]. */
  splatAt(x: number, z: number): [number, number, number] {
    const gx = clamp(Math.round((x + HALF_WORLD) / CELL), 0, GRID);
    const gz = clamp(Math.round((z + HALF_WORLD) / CELL), 0, GRID);
    const p = (gz * GRID_VERTS + gx) * 4;
    return [(this.splat[p] as number) / 255, (this.splat[p + 1] as number) / 255, (this.splat[p + 2] as number) / 255];
  }

  surfaceAt(x: number, z: number): SurfaceType {
    const [path, grass, mud] = this.splatAt(x, z);
    if (mud > 0.5) return 'mud';
    if (path > 0.5) return 'dirt';
    if (grass > 0.45) return 'grass';
    return this.jungleAt(x, z) > 0.4 ? 'foliage' : 'mud';
  }

  /** River water surface height near (x, z), or -Infinity if not near the river. */
  riverLevelAt(x: number, z: number): number {
    const d = this.river.field.distanceAt(x, z);
    if (d > 40) return -Infinity;
    return this.river.waterLevelAt(this.river.field.paramAt(x, z));
  }

  // ---------------------------------------------------------------- meshes

  /**
   * Builds the chunked LOD meshes using the given terrain material. Terrain self-shadowing (only the
   * full resolution chunks near the camera) is optional: it matters little in this lowland valley.
   */
  buildMeshes(material: Material, castShadows: boolean): ThreeGroup {
    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        const group = new ThreeGroup();
        const lods = LOD_STEPS.map((step) => {
          const m = new Mesh(this.buildChunkGeometry(cx, cz, step), material);
          m.receiveShadow = true;
          m.castShadow = castShadows && step === 1;
          m.frustumCulled = true;
          m.matrixAutoUpdate = false;
          m.updateMatrix();
          group.add(m);
          return m;
        });
        group.matrixAutoUpdate = false;
        this.root.add(group);
        this.chunks.push({ group, lods, cx, cz });
      }
    }
    this.root.matrixAutoUpdate = false;
    return this.root;
  }

  private buildChunkGeometry(cx: number, cz: number, step: number): BufferGeometry {
    const n = CHUNK_CELLS / step;
    const vertsPerSide = n + 1;
    const mainVerts = vertsPerSide * vertsPerSide;
    const skirtVerts = (n + 1) * 4;
    const positions = new Float32Array((mainVerts + skirtVerts) * 3);
    const normals = new Float32Array((mainVerts + skirtVerts) * 3);
    const g0x = cx * CHUNK_CELLS;
    const g0z = cz * CHUNK_CELLS;
    const H = this.heights;
    const nrm = new Vector3();
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const gx = g0x + i * step;
        const gz = g0z + j * step;
        const k = (j * vertsPerSide + i) * 3;
        const x = gx * CELL - HALF_WORLD;
        const z = gz * CELL - HALF_WORLD;
        positions[k] = x;
        positions[k + 1] = H[gz * GRID_VERTS + gx] as number;
        positions[k + 2] = z;
        this.gridNormal(gx, gz, nrm);
        normals[k] = nrm.x;
        normals[k + 1] = nrm.y;
        normals[k + 2] = nrm.z;
      }
    }
    const indices: number[] = [];
    const vi = (i: number, j: number): number => j * vertsPerSide + i;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = vi(i, j); // x0 z0
        const b = vi(i + 1, j); // x1 z0
        const c = vi(i, j + 1); // x0 z1
        const d = vi(i + 1, j + 1); // x1 z1
        // Diagonal (x1,z0)-(x0,z1) to match Rapier's heightfield. Counter-clockwise seen from above (+Y).
        indices.push(a, c, b, b, c, d);
      }
    }
    // Skirts hide cracks between neighbouring chunks of different LOD. Edge lists run counter-clockwise
    // around the chunk so one winding makes every skirt face outwards.
    let sv = mainVerts;
    const skirtDepth = 2.5 * step;
    const edge = (list: number[]): void => {
      const first = sv;
      for (const top of list) {
        positions[sv * 3] = positions[top * 3] as number;
        positions[sv * 3 + 1] = (positions[top * 3 + 1] as number) - skirtDepth;
        positions[sv * 3 + 2] = positions[top * 3 + 2] as number;
        normals[sv * 3] = normals[top * 3] as number;
        normals[sv * 3 + 1] = normals[top * 3 + 1] as number;
        normals[sv * 3 + 2] = normals[top * 3 + 2] as number;
        sv++;
      }
      for (let e = 0; e < list.length - 1; e++) {
        const t0 = list[e] as number;
        const t1 = list[e + 1] as number;
        const s0 = first + e;
        const s1 = first + e + 1;
        indices.push(t0, t1, s0, t1, s1, s0);
      }
    };
    const bottom: number[] = [];
    const right: number[] = [];
    const top: number[] = [];
    const left: number[] = [];
    for (let i = 0; i <= n; i++) bottom.push(vi(i, 0));
    for (let j = 0; j <= n; j++) right.push(vi(n, j));
    for (let i = n; i >= 0; i--) top.push(vi(i, n));
    for (let j = n; j >= 0; j--) left.push(vi(0, j));
    edge(bottom);
    edge(right);
    edge(top);
    edge(left);

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('normal', new BufferAttribute(normals, 3));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }

  private gridNormal(gx: number, gz: number, out: Vector3): Vector3 {
    const H = this.heights;
    const x0 = Math.max(gx - 1, 0);
    const x1 = Math.min(gx + 1, GRID);
    const z0 = Math.max(gz - 1, 0);
    const z1 = Math.min(gz + 1, GRID);
    const dx = ((H[gz * GRID_VERTS + x1] as number) - (H[gz * GRID_VERTS + x0] as number)) / ((x1 - x0) * CELL);
    const dz = ((H[z1 * GRID_VERTS + gx] as number) - (H[z0 * GRID_VERTS + gx] as number)) / ((z1 - z0) * CELL);
    return out.set(-dx, 1, -dz).normalize();
  }

  /** Chooses the LOD level per chunk based on the camera distance. */
  update(camera: Camera): void {
    const cp = camera.position;
    const chunkSize = CHUNK_CELLS * CELL;
    for (const c of this.chunks) {
      const centerX = (c.cx + 0.5) * chunkSize - HALF_WORLD;
      const centerZ = (c.cz + 0.5) * chunkSize - HALF_WORLD;
      const dx = Math.max(Math.abs(cp.x - centerX) - chunkSize / 2, 0);
      const dz = Math.max(Math.abs(cp.z - centerZ) - chunkSize / 2, 0);
      const d = Math.hypot(dx, dz);
      const level = d < 110 ? 0 : d < 300 ? 1 : 2;
      for (let l = 0; l < c.lods.length; l++) (c.lods[l] as Mesh).visible = l === level;
    }
  }

  /** Adds the Rapier heightfield collider matching the render mesh. */
  addCollider(physics: Physics): void {
    // Rapier expects (nrows+1)*(ncols+1) heights, column-major with x as the column: index = iz + ix * (nrows + 1).
    const data = new Float32Array(GRID_VERTS * GRID_VERTS);
    for (let gx = 0; gx < GRID_VERTS; gx++) {
      for (let gz = 0; gz < GRID_VERTS; gz++) {
        data[gz + gx * GRID_VERTS] = this.heights[gz * GRID_VERTS + gx] as number;
      }
    }
    const desc = RAPIER.ColliderDesc.heightfield(GRID, GRID, data, { x: WORLD_SIZE, y: 1, z: WORLD_SIZE })
      .setCollisionGroups(groups(Group.WORLD, 0xffff))
      .setFriction(0.9);
    physics.addCollider(desc, { surface: 'mud' });
    // Invisible walls at the map border.
    const wall = (x: number, z: number, hx: number, hz: number): void => {
      physics.addCollider(
        RAPIER.ColliderDesc.cuboid(hx, 200, hz).setTranslation(x, 0, z).setCollisionGroups(groups(Group.WORLD, Group.PLAYER | Group.ENEMY | Group.US)),
        { surface: 'dirt' },
      );
    };
    const b = HALF_WORLD - 40;
    wall(b + 5, 0, 5, HALF_WORLD);
    wall(-b - 5, 0, 5, HALF_WORLD);
    wall(0, b + 5, HALF_WORLD, 5);
    wall(0, -b - 5, HALF_WORLD, 5);
  }
}

/** In-place separable box blur of a square grid. */
function blurGrid(grid: Float32Array, n: number, radius: number): void {
  const tmp = new Float32Array(n);
  const pass = (get: (i: number, j: number) => number, set: (i: number, j: number, v: number) => void): void => {
    for (let j = 0; j < n; j++) {
      let acc = 0;
      let cnt = 0;
      for (let i = -radius; i <= radius; i++) {
        if (i >= 0 && i < n) {
          acc += get(i, j);
          cnt++;
        }
      }
      for (let i = 0; i < n; i++) {
        tmp[i] = acc / cnt;
        const out = i - radius;
        const inn = i + radius + 1;
        if (out >= 0) {
          acc -= get(out, j);
          cnt--;
        }
        if (inn < n) {
          acc += get(inn, j);
          cnt++;
        }
      }
      for (let i = 0; i < n; i++) set(i, j, tmp[i] as number);
    }
  };
  pass((i, j) => grid[j * n + i] as number, (i, j, v) => (grid[j * n + i] = v));
  pass((i, j) => grid[i * n + j] as number, (i, j, v) => (grid[i * n + j] = v));
}
