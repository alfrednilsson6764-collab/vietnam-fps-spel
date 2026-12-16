import type { Vector3 } from 'three';
import { OBSTACLE_BOX, OBSTACLE_CYLINDER, OBSTACLE_STRIDE } from './navigation/navConfig';

/** Something to hide behind: a tree trunk, rock, log or a prepared position (sandbags, huts). */
export interface CoverSpot {
  x: number;
  z: number;
  /** Obstacle radius: the cover point is placed behind it, away from the threat. 0 = fixed point. */
  radius: number;
  /** True when it hides a standing soldier (trees, walls); false for low cover (crouch). */
  high: boolean;
  /** Enemy currently using it. */
  user: unknown;
}

const CELL = 16;

/** Spatial hash of cover spots for fast queries around an enemy. */
export class CoverIndex {
  private readonly cells = new Map<number, CoverSpot[]>();
  count = 0;

  add(spot: CoverSpot): void {
    const key = this.key(Math.floor(spot.x / CELL), Math.floor(spot.z / CELL));
    let list = this.cells.get(key);
    if (!list) {
      list = [];
      this.cells.set(key, list);
    }
    list.push(spot);
    this.count++;
  }

  private key(cx: number, cz: number): number {
    return (cx + 512) * 4096 + (cz + 512);
  }

  /** Cover spots within `radius` of (x, z). */
  query(x: number, z: number, radius: number, out: CoverSpot[]): CoverSpot[] {
    out.length = 0;
    const c0 = Math.floor((x - radius) / CELL);
    const c1 = Math.floor((x + radius) / CELL);
    const r0 = Math.floor((z - radius) / CELL);
    const r1 = Math.floor((z + radius) / CELL);
    const r2 = radius * radius;
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (const s of list) {
          const dx = s.x - x;
          const dz = s.z - z;
          if (dx * dx + dz * dz <= r2) out.push(s);
        }
      }
    }
    return out;
  }

  /** Position behind the spot as seen from `threat` (feet height from `heightAt`). */
  positionFor(spot: CoverSpot, threat: Vector3, heightAt: (x: number, z: number) => number, out: Vector3): Vector3 {
    if (spot.radius <= 0) return out.set(spot.x, heightAt(spot.x, spot.z), spot.z);
    let dx = spot.x - threat.x;
    let dz = spot.z - threat.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const d = spot.radius + 0.55;
    const x = spot.x + dx * d;
    const z = spot.z + dz * d;
    return out.set(x, heightAt(x, z), z);
  }

  /**
   * Builds the index from the navigation obstacles (tree trunks, rocks, logs) and prepared
   * positions (village sandbags, huts, crates).
   */
  static build(obstacles: Float32Array, prepared: { position: Vector3; high: boolean }[]): CoverIndex {
    const idx = new CoverIndex();
    for (let i = 0; i < obstacles.length; i += OBSTACLE_STRIDE) {
      const kind = obstacles[i] as number;
      const x = obstacles[i + 1] as number;
      const z = obstacles[i + 3] as number;
      const hx = obstacles[i + 4] as number;
      const hy = obstacles[i + 5] as number;
      const hz = obstacles[i + 6] as number;
      if (kind === OBSTACLE_CYLINDER) {
        // Tree trunks and stilts: only trunks thick enough to hide behind.
        if (hx >= 0.22 && hy > 1) idx.add({ x, z, radius: hx, high: true, user: null });
      } else if (kind === OBSTACLE_BOX) {
        // Rocks and logs (low cover).
        const size = Math.max(hx, hz);
        if (size >= 0.45 && size < 4 && hy >= 0.3 && hy < 1.2) idx.add({ x, z, radius: Math.min(hx, hz) + 0.1, high: false, user: null });
      }
    }
    for (const p of prepared) idx.add({ x: p.position.x, z: p.position.z, radius: 0, high: p.high, user: null });
    return idx;
  }
}
