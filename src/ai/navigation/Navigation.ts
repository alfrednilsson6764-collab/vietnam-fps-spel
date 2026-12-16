import { Crowd, Detour, init, NavMesh, NavMeshParams, NavMeshQuery, statusFailed, UnsignedCharArray } from 'recast-navigation';
import { Vector3 } from 'three';
import { buildTiledNavMeshRcConfig } from 'recast-navigation/generators';
import {
  NAV_MAX,
  NAV_MIN,
  NAV_RECAST,
  NAV_TILE_SIZE,
  NAV_TILES_X,
  NAV_TILES_Z,
  type NavSourceData,
  type NavWorkerRequest,
  type NavWorkerResponse,
} from './navConfig';
import { tileOrder } from './NavSource';
import { NavTileBuilder } from './NavTileBuilder';

const HALF_EXTENTS = { x: 2, y: 4, z: 2 };
const WIDE_EXTENTS = { x: 6, y: 10, z: 6 };

/**
 * Tiled Detour navigation mesh for the enemies. Tiles are generated in a Web Worker (closest to the
 * points of interest first, re-prioritised around the player) and added to the mesh as they arrive;
 * queries and the crowd work on whatever tiles exist. Falls back to time-sliced building on the main
 * thread when workers are unavailable.
 */
export class Navigation {
  readonly navMesh: NavMesh;
  readonly query: NavMeshQuery;
  readonly crowd: Crowd;
  /** 0 = waiting, 1 = built (with or without walkable area). */
  private readonly tileState = new Uint8Array(NAV_TILES_X * NAV_TILES_Z);
  private worker: Worker | null = null;
  private fallback: NavTileBuilder | null = null;
  private fallbackQueue: number[] = [];
  builtTiles = 0;
  buildMs = 0;
  errors = 0;
  private prioritizeTimer = 0;
  private readonly tmpA = new Vector3();

  private constructor() {
    const rc = buildTiledNavMeshRcConfig({ recastConfig: NAV_RECAST, navMeshBounds: [NAV_MIN, NAV_MAX] });
    this.navMesh = new NavMesh();
    const ok = this.navMesh.initTiled(
      NavMeshParams.create({
        orig: rc.orig,
        tileWidth: NAV_TILE_SIZE,
        tileHeight: NAV_TILE_SIZE,
        maxTiles: rc.maxTiles,
        maxPolys: rc.maxPolysPerTile,
      }),
    );
    if (!ok) throw new Error('Navigation: could not init tiled nav mesh');
    this.query = new NavMeshQuery(this.navMesh, { maxNodes: 16384 });
    this.crowd = new Crowd(this.navMesh, { maxAgents: 48, maxAgentRadius: 0.6 });
  }

  /** Loads Recast/Detour and starts building tiles from `source`, nearest to `interest` first. */
  static async create(source: NavSourceData, interest: { x: number; z: number }[]): Promise<Navigation> {
    await init();
    const nav = new Navigation();
    const order = tileOrder(NAV_TILES_X, NAV_TILES_Z, NAV_TILE_SIZE, NAV_MIN[0], NAV_MIN[2], interest);
    nav.start(source, order);
    return nav;
  }

  get totalTiles(): number {
    return this.tileState.length;
  }

  get progress(): number {
    return this.builtTiles / this.tileState.length;
  }

  private start(source: NavSourceData, order: number[]): void {
    try {
      const w = new Worker(new URL('./navWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<NavWorkerResponse>) => this.onMessage(e.data);
      w.onerror = (e) => {
        console.warn('Navigation worker failed, building on the main thread', e.message);
        this.errors++;
        w.terminate();
        this.worker = null;
        this.startFallback(source, order);
      };
      const send = (msg: NavWorkerRequest, transfer: Transferable[] = []): void => w.postMessage(msg, transfer);
      send({ type: 'init', source }, [source.heights.buffer, source.deepWater.buffer, source.obstacles.buffer]);
      send({ type: 'build', tiles: order });
      this.worker = w;
    } catch {
      this.startFallback(source, order);
    }
  }

  private startFallback(source: NavSourceData, order: number[]): void {
    // The source buffers may have been transferred to the failed worker.
    if (source.heights.byteLength === 0) return;
    this.fallback = new NavTileBuilder(source);
    this.fallbackQueue = order.filter((k) => this.tileState[k] === 0);
  }

  private onMessage(msg: NavWorkerResponse): void {
    if (msg.type === 'tile') {
      this.addTile(msg.tx, msg.tz, msg.data, msg.ms);
    } else if (msg.type === 'error') {
      this.errors++;
      console.warn('Navigation worker:', msg.message);
    }
  }

  private addTile(tx: number, tz: number, data: Uint8Array | null, ms: number): void {
    const key = tz * NAV_TILES_X + tx;
    if (this.tileState[key] === 1) return;
    this.tileState[key] = 1;
    this.builtTiles++;
    this.buildMs += ms;
    if (!data) return;
    const arr = new UnsignedCharArray();
    arr.copy(data);
    // DT_TILE_FREE_DATA: the nav mesh takes ownership of the buffer.
    const res = this.navMesh.addTile(arr, Detour.DT_TILE_FREE_DATA, 0);
    if (statusFailed(res.status)) {
      this.errors++;
      arr.destroy();
    }
  }

  /** Streams tiles: keeps the area around `focus` at the front of the build queue. */
  update(dt: number, focus: Vector3): void {
    this.prioritizeTimer -= dt;
    if (this.prioritizeTimer <= 0 && this.builtTiles < this.tileState.length) {
      this.prioritizeTimer = 1;
      const near = this.tilesAround(focus.x, focus.z, 96).filter((k) => this.tileState[k] === 0);
      if (near.length > 0) {
        if (this.worker) this.worker.postMessage({ type: 'prioritize', tiles: near } satisfies NavWorkerRequest);
        else if (this.fallback) {
          const set = new Set(near);
          this.fallbackQueue = [...near, ...this.fallbackQueue.filter((k) => !set.has(k))];
        }
      }
    }
    if (this.fallback) {
      const deadline = performance.now() + 3;
      while (this.fallbackQueue.length > 0 && performance.now() < deadline) {
        const key = this.fallbackQueue.shift() as number;
        if (this.tileState[key] === 1) continue;
        const tx = key % NAV_TILES_X;
        const tz = Math.floor(key / NAV_TILES_X);
        const t0 = performance.now();
        this.addTile(tx, tz, this.fallback.build(tx, tz), performance.now() - t0);
      }
    }
  }

  /** Tile keys whose centre lies within `radius` of (x, z), nearest first. */
  tilesAround(x: number, z: number, radius: number): number[] {
    const out: { k: number; d: number }[] = [];
    const r = Math.ceil(radius / NAV_TILE_SIZE) + 1;
    const cx = Math.floor((x - NAV_MIN[0]) / NAV_TILE_SIZE);
    const cz = Math.floor((z - NAV_MIN[2]) / NAV_TILE_SIZE);
    for (let tz = Math.max(0, cz - r); tz <= Math.min(NAV_TILES_Z - 1, cz + r); tz++) {
      for (let tx = Math.max(0, cx - r); tx <= Math.min(NAV_TILES_X - 1, cx + r); tx++) {
        const d = Math.hypot(NAV_MIN[0] + (tx + 0.5) * NAV_TILE_SIZE - x, NAV_MIN[2] + (tz + 0.5) * NAV_TILE_SIZE - z);
        if (d <= radius + NAV_TILE_SIZE * 0.71) out.push({ k: tz * NAV_TILES_X + tx, d });
      }
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.k);
  }

  /** True when every tile within `radius` of (x, z) has been built. */
  isAreaReady(x: number, z: number, radius: number): boolean {
    for (const k of this.tilesAround(x, z, radius)) if (this.tileState[k] === 0) return false;
    return true;
  }

  /** Closest point on the mesh; returns the polygon reference (0 when nothing is near). */
  closestPoint(p: Vector3, out: Vector3, wide = false): number {
    const r = this.query.findClosestPoint(p, { halfExtents: wide ? WIDE_EXTENTS : HALF_EXTENTS });
    if (!r.success || r.polyRef === 0) return 0;
    out.set(r.point.x, r.point.y, r.point.z);
    return r.polyRef;
  }

  /** Random reachable point within `radius` of `p`. */
  randomPointAround(p: Vector3, radius: number, out: Vector3): boolean {
    const r = this.query.findRandomPointAroundCircle(p, radius, { halfExtents: HALF_EXTENTS });
    if (!r.success || r.randomPolyRef === 0) return false;
    out.set(r.randomPoint.x, r.randomPoint.y, r.randomPoint.z);
    return true;
  }

  /** Straight path between two points (empty when unreachable). */
  path(a: Vector3, b: Vector3): Vector3[] {
    const r = this.query.computePath(a, b, { halfExtents: HALF_EXTENTS, maxPathPolys: 512 });
    if (!r.success) return [];
    return r.path.map((p) => new Vector3(p.x, p.y, p.z));
  }

  /** Walking distance along the mesh, or Infinity when unreachable. */
  pathLength(a: Vector3, b: Vector3): number {
    const pts = this.path(a, b);
    if (pts.length === 0) return Infinity;
    const last = pts[pts.length - 1] as Vector3;
    // A partial path that ends far from the goal does not count.
    if (last.distanceTo(b) > 2.5) return Infinity;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += (pts[i] as Vector3).distanceTo(pts[i - 1] as Vector3);
    return len;
  }

  /** True when a straight walk from a to b stays on the mesh. */
  walkableLine(a: Vector3, b: Vector3): boolean {
    const ref = this.closestPoint(a, this.tmpA);
    if (!ref) return false;
    const r = this.query.raycast(ref, this.tmpA, b);
    return r.success && r.t > 1;
  }

  dispose(): void {
    this.worker?.terminate();
    this.crowd.destroy();
    this.query.destroy();
    this.navMesh.destroy();
  }
}
