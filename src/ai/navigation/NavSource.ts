import { Group, RAPIER, type Physics } from '../../core/Physics';
import { CELL, GRID, GRID_VERTS, HALF_WORLD } from '../../world/Layout';
import { NAV_DEEP_WATER, OBSTACLE_BOX, OBSTACLE_CYLINDER, type NavSourceData } from './navConfig';

export interface NavWorldQuery {
  readonly heights: Float32Array;
  waterDepth(x: number, z: number): number;
}

/**
 * Collects the navigation input on the main thread: terrain heights, a deep water mask and every
 * static collider that blocks enemy movement (huts, bunkers, sandbags, tree trunks, rocks, logs) as
 * oriented boxes or upright cylinders.
 */
export function collectNavSource(physics: Physics, world: NavWorldQuery): NavSourceData {
  // Water depth per grid vertex, then per cell the deepest corner.
  const depth = new Float32Array(GRID_VERTS * GRID_VERTS);
  for (let gz = 0; gz < GRID_VERTS; gz++) {
    for (let gx = 0; gx < GRID_VERTS; gx++) {
      depth[gz * GRID_VERTS + gx] = world.waterDepth(gx * CELL - HALF_WORLD, gz * CELL - HALF_WORLD);
    }
  }
  const deepWater = new Uint8Array(GRID * GRID);
  for (let gz = 0; gz < GRID; gz++) {
    for (let gx = 0; gx < GRID; gx++) {
      const i = gz * GRID_VERTS + gx;
      const d = Math.max(depth[i] as number, depth[i + 1] as number, depth[i + GRID_VERTS] as number, depth[i + GRID_VERTS + 1] as number);
      if (d > NAV_DEEP_WATER) deepWater[gz * GRID + gx] = 1;
    }
  }

  const obstacles: number[] = [];
  const push = (kind: number, c: RAPIER.Collider, hx: number, hy: number, hz: number): void => {
    const t = c.translation();
    const r = c.rotation();
    obstacles.push(kind, t.x, t.y, t.z, hx, hy, hz, r.x, r.y, r.z, r.w);
  };
  physics.world.forEachCollider((c) => {
    if (c.isSensor() || !c.isEnabled()) return;
    const body = c.parent();
    if (body && !body.isFixed()) return;
    const g = c.collisionGroups();
    const membership = g >>> 16;
    const filter = g & 0xffff;
    if ((membership & Group.WORLD) === 0 || (filter & Group.ENEMY) === 0) return;
    switch (c.shapeType()) {
      case RAPIER.ShapeType.Cuboid: {
        const he = c.halfExtents();
        if (!he || he.y > 50) return; // map border walls are outside the navigation bounds
        push(OBSTACLE_BOX, c, he.x, he.y, he.z);
        break;
      }
      case RAPIER.ShapeType.Cylinder: {
        const r = c.radius();
        push(OBSTACLE_CYLINDER, c, r, c.halfHeight(), r);
        break;
      }
      case RAPIER.ShapeType.Ball: {
        // A box inscribed between the ball's inner and outer cube.
        const r = c.radius() * 0.85;
        push(OBSTACLE_BOX, c, r, r, r);
        break;
      }
      case RAPIER.ShapeType.Capsule: {
        const r = c.radius();
        push(OBSTACLE_BOX, c, r, c.halfHeight() + r, r);
        break;
      }
      default:
        break; // the terrain heightfield is added separately
    }
  });

  return {
    heights: new Float32Array(world.heights),
    gridVerts: GRID_VERTS,
    cell: CELL,
    halfWorld: HALF_WORLD,
    deepWater,
    obstacles: new Float32Array(obstacles),
  };
}

/** Tile indices ordered by distance from points of interest (closest first). */
export function tileOrder(tilesX: number, tilesZ: number, tileSize: number, minX: number, minZ: number, interest: { x: number; z: number }[]): number[] {
  const keys: { key: number; d: number }[] = [];
  for (let tz = 0; tz < tilesZ; tz++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const cx = minX + (tx + 0.5) * tileSize;
      const cz = minZ + (tz + 0.5) * tileSize;
      let d = Infinity;
      for (const p of interest) d = Math.min(d, Math.hypot(p.x - cx, p.z - cz));
      keys.push({ key: tz * tilesX + tx, d });
    }
  }
  keys.sort((a, b) => a.d - b.d);
  return keys.map((k) => k.key);
}
