import type { RecastConfig } from 'recast-navigation';

/**
 * Navigation mesh settings shared by the tile worker and the main thread.
 *
 * Recast units: `cs`, `ch` and `detailSampleDist` are in world units (metres) or cells; the
 * walkable* sizes, `maxEdgeLen`, `tileSize` and `borderSize` are in voxels (see the Recast docs of
 * the installed recast-navigation 0.44). 0.5 m cells, 0.2 m cell height:
 *   walkableHeight 9 × 0.2 = 1.8 m, walkableClimb 2 × 0.2 = 0.4 m, walkableRadius 1 × 0.5 = 0.5 m,
 *   tiles of 64 × 0.5 = 32 m.
 */
export const NAV_RECAST: RecastConfig = {
  cs: 0.5,
  ch: 0.2,
  tileSize: 64,
  borderSize: 4,
  walkableSlopeAngle: 42,
  walkableHeight: 9,
  walkableClimb: 2,
  walkableRadius: 1,
  maxEdgeLen: 24,
  maxSimplificationError: 1.3,
  minRegionArea: 4,
  mergeRegionArea: 20,
  maxVertsPerPoly: 6,
  detailSampleDist: 3,
  detailSampleMaxError: 0.4,
};

/** Navigation bounds: the playable area inside the invisible map border walls. */
export const NAV_MIN: [number, number, number] = [-480, -30, -480];
export const NAV_MAX: [number, number, number] = [480, 90, 480];
export const NAV_TILE_SIZE = NAV_RECAST.tileSize * NAV_RECAST.cs;
export const NAV_TILES_X = Math.ceil((NAV_MAX[0] - NAV_MIN[0]) / NAV_TILE_SIZE);
export const NAV_TILES_Z = Math.ceil((NAV_MAX[2] - NAV_MIN[2]) / NAV_TILE_SIZE);

/** Water deeper than this is not walkable for enemies (the ford stays open). */
export const NAV_DEEP_WATER = 1.0;

/** Obstacle record layout: kind, centre xyz, half extents xyz, rotation quaternion xyzw. */
export const OBSTACLE_STRIDE = 11;
export const OBSTACLE_BOX = 0;
/** Upright cylinder (half extents x = z = radius, y = half height), meshed as an octagonal prism. */
export const OBSTACLE_CYLINDER = 1;

/** Everything the tile builder needs, as transferable typed arrays. */
export interface NavSourceData {
  /** Terrain heights, GRID_VERTS × GRID_VERTS, row-major (z rows, x columns). */
  heights: Float32Array;
  gridVerts: number;
  cell: number;
  halfWorld: number;
  /** One byte per terrain cell (GRID × GRID): 1 = deep water, excluded from the mesh. */
  deepWater: Uint8Array;
  obstacles: Float32Array;
}

export type NavWorkerRequest =
  | { type: 'init'; source: NavSourceData }
  | { type: 'build'; tiles: number[] }
  | { type: 'prioritize'; tiles: number[] };

export type NavWorkerResponse =
  | { type: 'ready' }
  | { type: 'tile'; tx: number; tz: number; data: Uint8Array | null; ms: number }
  | { type: 'error'; message: string };
