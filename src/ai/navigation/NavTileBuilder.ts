import { RecastChunkyTriMesh, TrianglesArray, VerticesArray } from 'recast-navigation';
import { buildTiledNavMeshRcConfig, generateTileNavMeshData } from 'recast-navigation/generators';
import {
  NAV_MAX,
  NAV_MIN,
  NAV_RECAST,
  NAV_TILE_SIZE,
  OBSTACLE_CYLINDER,
  OBSTACLE_STRIDE,
  type NavSourceData,
} from './navConfig';

/** Bucket size for the obstacle spatial hash (one bucket per tile). */
const BUCKET = NAV_TILE_SIZE;
/** Extra margin around a tile: Recast's border (walkableRadius + 3 voxels) plus some slack. */
const MARGIN = (NAV_RECAST.walkableRadius + 3) * NAV_RECAST.cs + 1;

/**
 * Builds Detour tile data for one navigation tile at a time from local geometry only: the terrain
 * cells under the tile (without deep water) and the collision obstacles overlapping it. Runs in the
 * navigation worker (or in Node for benchmarks); `init()` from recast-navigation must have resolved.
 */
export class NavTileBuilder {
  private readonly rc: ReturnType<typeof buildTiledNavMeshRcConfig>;
  private readonly buckets = new Map<number, number[]>();
  private readonly bucketsX: number;
  private readonly obstacleMin: Float32Array;
  private readonly obstacleMax: Float32Array;
  private readonly corners: Float32Array;
  private readonly cornerCount: Uint8Array;
  private stamp: Uint32Array;
  private stampId = 0;

  constructor(private readonly src: NavSourceData) {
    this.rc = buildTiledNavMeshRcConfig({ recastConfig: NAV_RECAST, navMeshBounds: [NAV_MIN, NAV_MAX] });
    this.bucketsX = Math.ceil((NAV_MAX[0] - NAV_MIN[0]) / BUCKET);
    const n = src.obstacles.length / OBSTACLE_STRIDE;
    this.obstacleMin = new Float32Array(n * 3);
    this.obstacleMax = new Float32Array(n * 3);
    // Up to 16 world space corners per obstacle (box: 8, octagonal prism: 16).
    this.corners = new Float32Array(n * 16 * 3);
    this.cornerCount = new Uint8Array(n);
    this.stamp = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.prepareObstacle(i);
  }

  get tilesX(): number {
    return this.rc.tileWidth;
  }

  get tilesZ(): number {
    return this.rc.tileHeight;
  }

  /** Computes world space corners and the AABB of an obstacle and inserts it into the buckets. */
  private prepareObstacle(i: number): void {
    const o = this.src.obstacles;
    const b = i * OBSTACLE_STRIDE;
    const kind = o[b] as number;
    const cx = o[b + 1] as number;
    const cy = o[b + 2] as number;
    const cz = o[b + 3] as number;
    const hx = o[b + 4] as number;
    const hy = o[b + 5] as number;
    const hz = o[b + 6] as number;
    const qx = o[b + 7] as number;
    const qy = o[b + 8] as number;
    const qz = o[b + 9] as number;
    const qw = o[b + 10] as number;
    const local: number[] = [];
    if (kind === OBSTACLE_CYLINDER) {
      for (const y of [-hy, hy]) {
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
          // Circumscribe the circle so the prism fully contains the cylinder.
          const r = hx / Math.cos(Math.PI / 8);
          local.push(Math.cos(a) * r, y, Math.sin(a) * r);
        }
      }
    } else {
      for (const y of [-hy, hy]) {
        local.push(-hx, y, -hz, hx, y, -hz, hx, y, hz, -hx, y, hz);
      }
    }
    const count = local.length / 3;
    this.cornerCount[i] = count;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < count; k++) {
      const vx = local[k * 3] as number;
      const vy = local[k * 3 + 1] as number;
      const vz = local[k * 3 + 2] as number;
      // Rotate by the quaternion: v' = v + 2w(q×v) + 2q×(q×v).
      const tx = 2 * (qy * vz - qz * vy);
      const ty = 2 * (qz * vx - qx * vz);
      const tz = 2 * (qx * vy - qy * vx);
      const wx = cx + vx + qw * tx + (qy * tz - qz * ty);
      const wy = cy + vy + qw * ty + (qz * tx - qx * tz);
      const wz = cz + vz + qw * tz + (qx * ty - qy * tx);
      const c = (i * 16 + k) * 3;
      this.corners[c] = wx;
      this.corners[c + 1] = wy;
      this.corners[c + 2] = wz;
      minX = Math.min(minX, wx);
      minY = Math.min(minY, wy);
      minZ = Math.min(minZ, wz);
      maxX = Math.max(maxX, wx);
      maxY = Math.max(maxY, wy);
      maxZ = Math.max(maxZ, wz);
    }
    this.obstacleMin.set([minX, minY, minZ], i * 3);
    this.obstacleMax.set([maxX, maxY, maxZ], i * 3);
    const bx0 = Math.max(0, Math.floor((minX - NAV_MIN[0]) / BUCKET));
    const bx1 = Math.min(this.bucketsX - 1, Math.floor((maxX - NAV_MIN[0]) / BUCKET));
    const bz0 = Math.max(0, Math.floor((minZ - NAV_MIN[2]) / BUCKET));
    const bz1 = Math.min(this.bucketsX - 1, Math.floor((maxZ - NAV_MIN[2]) / BUCKET));
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const key = bz * this.bucketsX + bx;
        let list = this.buckets.get(key);
        if (!list) {
          list = [];
          this.buckets.set(key, list);
        }
        list.push(i);
      }
    }
  }

  /**
   * Generates the tile's Detour data (a copy in a plain Uint8Array, ready to transfer), or null when
   * the tile has no walkable area.
   */
  build(tx: number, tz: number): Uint8Array | null {
    const x0 = NAV_MIN[0] + tx * NAV_TILE_SIZE;
    const z0 = NAV_MIN[2] + tz * NAV_TILE_SIZE;
    const x1 = x0 + NAV_TILE_SIZE;
    const z1 = z0 + NAV_TILE_SIZE;
    const positions: number[] = [];
    const indices: number[] = [];
    this.addTerrain(x0 - MARGIN, z0 - MARGIN, x1 + MARGIN, z1 + MARGIN, positions, indices);
    if (indices.length === 0) return null;
    this.addObstacles(x0 - MARGIN, z0 - MARGIN, x1 + MARGIN, z1 + MARGIN, positions, indices);

    const va = new VerticesArray();
    va.copy(new Float32Array(positions));
    const ta = new TrianglesArray();
    ta.copy(new Int32Array(indices));
    const chunky = new RecastChunkyTriMesh();
    let out: Uint8Array | null = null;
    try {
      if (!chunky.init(va, ta, indices.length / 3, 256)) return null;
      const result = generateTileNavMeshData(
        va,
        ta,
        this.rc.config,
        chunky,
        { x: tx, y: tz, bmin: [x0, NAV_MIN[1], z0], bmax: [x1, NAV_MAX[1], z1] },
        { buildBvTree: true },
      );
      if (result.success && result.data) {
        out = result.data.toTypedArray();
        result.data.destroy();
      }
    } finally {
      chunky.destroy();
      va.destroy();
      ta.destroy();
    }
    return out;
  }

  /** Terrain triangles in the rectangle, skipping cells under deep water. */
  private addTerrain(minX: number, minZ: number, maxX: number, maxZ: number, positions: number[], indices: number[]): void {
    const { heights, gridVerts, cell, halfWorld, deepWater } = this.src;
    const grid = gridVerts - 1;
    const gx0 = Math.max(0, Math.floor((minX + halfWorld) / cell));
    const gz0 = Math.max(0, Math.floor((minZ + halfWorld) / cell));
    const gx1 = Math.min(grid, Math.ceil((maxX + halfWorld) / cell));
    const gz1 = Math.min(grid, Math.ceil((maxZ + halfWorld) / cell));
    const w = gx1 - gx0 + 1;
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        positions.push(gx * cell - halfWorld, heights[gz * gridVerts + gx] as number, gz * cell - halfWorld);
      }
    }
    for (let gz = gz0; gz < gz1; gz++) {
      for (let gx = gx0; gx < gx1; gx++) {
        if (deepWater[gz * grid + gx]) continue;
        const a = (gz - gz0) * w + (gx - gx0);
        const b = a + 1;
        const c = a + w;
        const d = c + 1;
        // Counter-clockwise seen from above (Recast expects upward facing walkable triangles).
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  /** Obstacle prisms overlapping the rectangle. */
  private addObstacles(minX: number, minZ: number, maxX: number, maxZ: number, positions: number[], indices: number[]): void {
    this.stampId++;
    if (this.stampId === 0xffffffff) {
      this.stamp = new Uint32Array(this.stamp.length);
      this.stampId = 1;
    }
    const bx0 = Math.max(0, Math.floor((minX - NAV_MIN[0]) / BUCKET));
    const bx1 = Math.min(this.bucketsX - 1, Math.floor((maxX - NAV_MIN[0]) / BUCKET));
    const bz0 = Math.max(0, Math.floor((minZ - NAV_MIN[2]) / BUCKET));
    const bz1 = Math.min(this.bucketsX - 1, Math.floor((maxZ - NAV_MIN[2]) / BUCKET));
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const list = this.buckets.get(bz * this.bucketsX + bx);
        if (!list) continue;
        for (const i of list) {
          if (this.stamp[i] === this.stampId) continue;
          this.stamp[i] = this.stampId;
          const m = i * 3;
          if ((this.obstacleMax[m] as number) < minX || (this.obstacleMin[m] as number) > maxX) continue;
          if ((this.obstacleMax[m + 2] as number) < minZ || (this.obstacleMin[m + 2] as number) > maxZ) continue;
          this.addPrism(i, positions, indices);
        }
      }
    }
  }

  /** Adds a closed prism (top and bottom n-gons plus side quads) from the precomputed corners. */
  private addPrism(i: number, positions: number[], indices: number[]): void {
    const count = this.cornerCount[i] as number;
    const n = count / 2;
    const base = positions.length / 3;
    for (let k = 0; k < count; k++) {
      const c = (i * 16 + k) * 3;
      positions.push(this.corners[c] as number, this.corners[c + 1] as number, this.corners[c + 2] as number);
    }
    // Winding is irrelevant for walls; the top must face up for Recast to mark it walkable.
    for (let k = 1; k < n - 1; k++) {
      indices.push(base + n, base + n + k + 1, base + n + k);
      indices.push(base, base + k, base + k + 1);
    }
    for (let k = 0; k < n; k++) {
      const a = base + k;
      const b = base + ((k + 1) % n);
      const c = a + n;
      const d = b + n;
      indices.push(a, c, b, b, c, d);
    }
  }
}
