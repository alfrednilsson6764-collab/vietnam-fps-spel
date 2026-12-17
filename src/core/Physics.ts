import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';

/** Surface categories used for footsteps, bullet impacts and decals. */
export type SurfaceType = 'mud' | 'grass' | 'water' | 'wood' | 'metal' | 'dirt' | 'sandbag' | 'foliage' | 'flesh' | 'thatch';

/** Collision membership bits (Rapier interaction groups are 16 bit membership + 16 bit filter). */
export const Group = {
  WORLD: 1 << 0,
  PLAYER: 1 << 1,
  ENEMY: 1 << 2,
  PROJECTILE: 1 << 3,
  TRIGGER: 1 << 4,
  /** Thin vegetation that blocks bullets partly and sight, but not movement. */
  FOLIAGE: 1 << 5,
  /** Hit boxes and blockers of American soldiers (war mode); ENEMY holds the North Vietnamese ones. */
  US: 1 << 6,
} as const;

export const groups = (membership: number, filter: number): number => ((membership & 0xffff) << 16) | (filter & 0xffff);

export interface ColliderInfo {
  surface: SurfaceType;
  /** Arbitrary owner, e.g. an enemy instance for hit boxes. */
  owner?: unknown;
  /** Damage multiplier for hit boxes (head shots etc). */
  damageScale?: number;
}

export interface RayHit {
  point: Vector3;
  normal: Vector3;
  distance: number;
  collider: RAPIER.Collider;
  info: ColliderInfo | undefined;
}

export class Physics {
  readonly world: RAPIER.World;
  private readonly info = new Map<number, ColliderInfo>();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private accumulator = 0;
  readonly fixedStep = 1 / 60;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.fixedStep;
  }

  static async create(): Promise<Physics> {
    await RAPIER.init();
    return new Physics();
  }

  /** Steps the simulation with a fixed timestep. Returns the number of steps taken. */
  step(dt: number): number {
    this.accumulator += Math.min(dt, 0.1);
    let steps = 0;
    while (this.accumulator >= this.fixedStep && steps < 4) {
      this.stepPipeline();
      this.accumulator -= this.fixedStep;
      steps++;
    }
    if (steps === 4) this.accumulator = 0;
    return steps;
  }

  /**
   * One physics step without `World.step`'s JS-side bookkeeping. `World.step` re-scans every
   * collider handle to map colliders created outside the JS API (deserialisation, soft bodies),
   * which costs ~3 ms per step with the ~24k static vegetation colliders. Colliders here are only
   * created and removed through `World.createCollider` / `World.removeCollider`, which keep the
   * JS map current, so the pipeline can be stepped directly (moved hit boxes still reach the BVH).
   */
  private stepPipeline(): void {
    const w = this.world;
    w.physicsPipeline.step(w.gravity, w.integrationParameters, w.islands, w.broadPhase, w.narrowPhase, w.bodies, w.colliders, w.softBodies, w.impulseJoints, w.multibodyJoints, w.ccdSolver);
  }

  addCollider(desc: RAPIER.ColliderDesc, info: ColliderInfo, body?: RAPIER.RigidBody): RAPIER.Collider {
    const c = this.world.createCollider(desc, body);
    this.info.set(c.handle, info);
    return c;
  }

  removeCollider(c: RAPIER.Collider): void {
    this.info.delete(c.handle);
    this.world.removeCollider(c, false);
  }

  getInfo(c: RAPIER.Collider): ColliderInfo | undefined {
    return this.info.get(c.handle);
  }

  /**
   * Casts a ray and returns the closest hit with surface information.
   * `filterGroups` uses Rapier interaction groups; `exclude` can skip a collider (e.g. the shooter).
   */
  raycast(
    origin: Vector3,
    dir: Vector3,
    maxDist: number,
    filterGroups = groups(0xffff, 0xffff),
    exclude?: RAPIER.Collider,
    predicate?: (c: RAPIER.Collider) => boolean,
  ): RayHit | null {
    this.setRay(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z);
    const hit = this.world.castRayAndGetNormal(
      this.ray,
      maxDist,
      true,
      undefined,
      filterGroups,
      exclude,
      undefined,
      predicate,
    );
    if (!hit) return null;
    const t = hit.timeOfImpact;
    return {
      point: new Vector3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t),
      normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      distance: t,
      collider: hit.collider,
      info: this.info.get(hit.collider.handle),
    };
  }

  private setRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): void {
    const o = this.ray.origin;
    const d = this.ray.dir;
    o.x = ox;
    o.y = oy;
    o.z = oz;
    d.x = dx;
    d.y = dy;
    d.z = dz;
  }

  /** Cheap boolean line-of-sight test between two points. */
  lineOfSight(from: Vector3, to: Vector3, filterGroups: number, exclude?: RAPIER.Collider): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    this.setRay(from.x, from.y, from.z, dx / len, dy / len, dz / len);
    const hit = this.world.castRay(this.ray, len, true, undefined, filterGroups, exclude);
    return hit === null;
  }
}

export { RAPIER };
