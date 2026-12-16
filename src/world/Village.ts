import { BufferAttribute, BufferGeometry, Vector3, type Material, type Mesh } from 'three';
import { Random } from '../core/Random';
import type { Physics } from '../core/Physics';
import { POI, type P2 } from './Layout';
import { StructureBuilder, type StructureMaterial } from './StructureBuilder';
import type { Terrain } from './Terrain';
import type { Exclusion } from './vegetation/Vegetation';

export interface CoverPoint {
  position: Vector3;
  /** Direction the cover protects against (unit, horizontal). */
  facing: Vector3;
  /** True when the position offers full cover even standing. */
  high: boolean;
}

export interface Fortification {
  kind: 'bunker' | 'tower' | 'hut' | 'tunnel';
  position: Vector3;
  facing: Vector3;
  /** Position an enemy can occupy (firing position). */
  post: Vector3;
}

/** Procedural fictional hamlet with huts on stilts plus fortified positions along the route. */
export class Village {
  readonly meshes: Mesh[] = [];
  readonly exclusions: Exclusion[] = [];
  readonly cover: CoverPoint[] = [];
  readonly fortifications: Fortification[] = [];
  readonly ammoCaches: Vector3[] = [];
  readonly center: Vector3;
  readonly radius = 55;
  private readonly sb: StructureBuilder;
  private readonly rng = new Random(1968);

  constructor(
    private readonly terrain: Terrain,
    physics: Physics,
  ) {
    this.sb = new StructureBuilder(physics, { planks: 2.2, weave: 1.6, thatch: 2.5, pole: 1.5, sandbag: 1.2, logs: 1.6, dirt: 3, metal: 1, crate: 1 });
    this.center = new Vector3(POI.village.x, terrain.heightAt(POI.village.x, POI.village.z), POI.village.z);
  }

  build(materials: Record<StructureMaterial, Material>): Mesh[] {
    const c = POI.village;
    // Huts in a loose ring facing the central yard, avoiding the trail.
    const hutCount = 9;
    for (let i = 0; i < hutCount; i++) {
      const a = (i / hutCount) * Math.PI * 2 + this.rng.range(-0.15, 0.15);
      const r = this.rng.range(27, 40);
      const x = c.x + Math.sin(a) * r;
      const z = c.z + Math.cos(a) * r;
      if (this.terrain.trails.field.distanceAt(x, z) < 7) continue;
      const big = i === 2;
      this.hut(x, z, Math.atan2(c.x - x, c.z - z), big ? 8 : this.rng.range(4.6, 6), big ? 5.5 : this.rng.range(3.8, 4.6));
    }
    // Watchtower at the northern edge with a view over the approach.
    this.tower(c.x - 18, c.z - 46);
    // Bunkers covering the southern approach and the western flank.
    this.bunker(c.x + 6, c.z + 50, { x: 235 - (c.x + 6), z: -60 - (c.z + 50) });
    this.bunker(c.x - 50, c.z + 6, { x: -1, z: 0.3 });
    this.bunker(c.x + 48, c.z - 22, { x: 1, z: 0.6 });
    // Tunnel entrance in the yard.
    this.tunnel(c.x + 9, c.z - 7);
    // Props: well, wood pile, crates, fences.
    this.well(c.x - 6, c.z + 4);
    this.crates(c.x + 14, c.z + 12);
    this.crates(c.x - 20, c.z - 16);
    this.fence(c.x + 20, c.z + 22, 0.6, 12);
    this.fence(c.x - 30, c.z + 25, -0.9, 10);
    this.sandbagWall(c.x - 4, c.z + 32, 0.2, 5);
    this.sandbagWall(c.x + 22, c.z - 8, 1.4, 4);
    this.sandbagWall(c.x - 16, c.z + 10, -0.4, 4);
    this.exclusions.push({ x: c.x, z: c.z, r: 20 });

    // Fortifications along the route.
    const toFord = { x: POI.riverCrossing.x - 24, z: POI.riverCrossing.z - 100 };
    this.bunker(24, 100, toFord, Math.hypot(toFord.x, toFord.z) - 6);
    // Rifle pits either side of the bunker's field of fire, each with its own lane to the ford.
    for (const w of [
      { x: 9, z: 115, len: 5 },
      { x: 30, z: 120, len: 4 },
    ]) {
      const dx = POI.riverCrossing.x - w.x;
      const dz = POI.riverCrossing.z - w.z;
      const yaw = Math.atan2(dx, dz);
      this.sandbagWall(w.x, w.z, yaw, w.len);
      this.fireLane(w.x, w.z, yaw, Math.hypot(dx, dz) - 6, 1.6);
    }
    this.bunker(205, 22, { x: -1, z: 0.8 });
    this.sandbagWall(190, 40, 0.9, 5);
    // A few sandbag positions at the extraction LZ for the final defence.
    const ex = POI.extraction;
    this.sandbagWall(ex.x - 12, ex.z + 10, 0.8, 5);
    this.sandbagWall(ex.x + 13, ex.z + 6, -0.7, 5);
    this.sandbagWall(ex.x, ex.z - 14, 0, 6);

    const meshes = this.sb.build(materials);
    this.meshes.push(...meshes);
    return meshes;
  }

  private ground(x: number, z: number): number {
    return this.terrain.heightAt(x, z);
  }

  /** Transforms a local offset by yaw around (ox, oz). */
  private local(ox: number, oz: number, yaw: number, lx: number, lz: number): { x: number; z: number } {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return { x: ox + lx * c + lz * s, z: oz - lx * s + lz * c };
  }

  private hut(x: number, z: number, yaw: number, W: number, D: number): void {
    const sb = this.sb;
    const g = Math.min(this.ground(x - W / 2, z), this.ground(x + W / 2, z), this.ground(x, z - D / 2), this.ground(x, z + D / 2));
    const stilt = this.rng.range(1.2, 1.5);
    const floorY = g + stilt;
    const wallH = 2.15;
    const roofH = 1.7;
    const over = 0.7;
    const L = (lx: number, lz: number): { x: number; z: number } => this.local(x, z, yaw, lx, lz);

    // Stilts and floor.
    for (const lx of [-W / 2 + 0.2, 0, W / 2 - 0.2]) {
      for (const lz of [-D / 2 + 0.2, D / 2 - 0.2]) {
        const p = L(lx, lz);
        const gy = this.ground(p.x, p.z) - 0.3;
        sb.cylinder('pole', p.x, gy, p.z, 0.1, floorY - gy, 0, 0, true, 6);
      }
    }
    const f = L(0, 0);
    sb.box('planks', f.x, floorY - 0.08, f.z, W + 0.3, 0.16, D + 0.3, 0, yaw, 0);
    // Walls with a door in the front (+z, facing the yard).
    const t = 0.08;
    const wy = floorY + wallH / 2;
    let p = L(0, -D / 2);
    sb.box('weave', p.x, wy, p.z, W, wallH, t, 0, yaw, 0);
    p = L(-W / 2, 0);
    sb.box('weave', p.x, wy, p.z, t, wallH, D, 0, yaw, 0);
    p = L(W / 2, 0);
    sb.box('weave', p.x, wy, p.z, t, wallH, D, 0, yaw, 0);
    const door = 1.05;
    const seg = (W - door) / 2;
    p = L(-W / 2 + seg / 2, D / 2);
    sb.box('weave', p.x, wy, p.z, seg, wallH, t, 0, yaw, 0);
    p = L(W / 2 - seg / 2, D / 2);
    sb.box('weave', p.x, wy, p.z, seg, wallH, t, 0, yaw, 0);
    p = L(0, D / 2);
    sb.box('weave', p.x, floorY + wallH - 0.2, p.z, door, 0.4, t, 0, yaw, 0);
    // Corner posts.
    for (const [lx, lz] of [
      [-W / 2, -D / 2],
      [W / 2, -D / 2],
      [-W / 2, D / 2],
      [W / 2, D / 2],
    ] as const) {
      const q = L(lx, lz);
      sb.cylinder('pole', q.x, floorY, q.z, 0.08, wallH + 0.15, 0, 0, false, 6);
    }
    // Gabled thatch roof, ridge along local x.
    const eaveY = floorY + wallH - 0.25;
    const ridgeY = floorY + wallH + roofH;
    const run = D / 2 + over;
    const slope = Math.atan2(ridgeY - eaveY, run);
    const len = Math.hypot(ridgeY - eaveY, run);
    for (const side of [1, -1]) {
      const mid = L(0, (side * run) / 2);
      sb.box('thatch', mid.x, (ridgeY + eaveY) / 2, mid.z, W + over * 2, 0.16, len, side * slope, yaw, 0);
    }
    // Gable triangles.
    for (const side of [1, -1]) {
      const geo = new BufferGeometry();
      const lx = (side * W) / 2;
      const verts = [
        [lx, floorY + wallH, -D / 2],
        [lx, floorY + wallH, D / 2],
        [lx, ridgeY - 0.1, 0],
      ];
      const pos = new Float32Array(9);
      const uv = new Float32Array(6);
      const nrm = new Float32Array(9);
      verts.forEach((v, i) => {
        const w = L(v[0] as number, v[2] as number);
        pos[i * 3] = w.x;
        pos[i * 3 + 1] = v[1] as number;
        pos[i * 3 + 2] = w.z;
        uv[i * 2] = (v[2] as number) / 1.6;
        uv[i * 2 + 1] = (v[1] as number) / 1.6;
        nrm[i * 3] = Math.cos(yaw) * side;
        nrm[i * 3 + 2] = -Math.sin(yaw) * side;
      });
      geo.setAttribute('position', new BufferAttribute(side > 0 ? pos : new Float32Array([pos[3] as number, pos[4] as number, pos[5] as number, pos[0] as number, pos[1] as number, pos[2] as number, pos[6] as number, pos[7] as number, pos[8] as number]), 3));
      geo.setAttribute('normal', new BufferAttribute(nrm, 3));
      geo.setAttribute('uv', new BufferAttribute(uv, 2));
      sb.custom('weave', geo);
    }
    // Log steps up to the door.
    const steps = Math.ceil(stilt / 0.32);
    for (let i = 0; i < steps; i++) {
      const top = g + ((i + 1) / steps) * stilt;
      const q = L(0, D / 2 + 0.15 + (steps - i) * 0.36);
      const by = this.ground(q.x, q.z) - 0.4;
      sb.box('logs', q.x, (top + by) / 2, q.z, 1.3, top - by, 0.38, 0, yaw, 0);
    }
    this.exclusions.push({ x, z, r: Math.max(W, D) * 0.75 + 1 });
    // Enemy firing posts: in the doorway, and cover under the hut.
    const doorPos = L(0, D / 2 - 0.6);
    const face = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    this.fortifications.push({ kind: 'hut', position: new Vector3(x, floorY, z), facing: face, post: new Vector3(doorPos.x, floorY + 0.05, doorPos.z) });
    for (const lx of [-W / 2 - 0.8, W / 2 + 0.8]) {
      const cp = L(lx, 0);
      this.cover.push({ position: new Vector3(cp.x, this.ground(cp.x, cp.z), cp.z), facing: face.clone(), high: true });
    }
    if (this.rng.chance(0.5)) {
      const cp = L(W / 2 + 1.2, D / 2 + 0.6);
      this.ammoCaches.push(new Vector3(cp.x, this.ground(cp.x, cp.z), cp.z));
    }
  }

  private tower(x: number, z: number): void {
    const sb = this.sb;
    const g = this.ground(x, z);
    const h = 5.2;
    const s = 1.6;
    for (const [dx, dz] of [
      [-s, -s],
      [s, -s],
      [-s, s],
      [s, s],
    ] as const) {
      sb.cylinder('pole', x + dx, this.ground(x + dx, z + dz) - 0.4, z + dz, 0.13, h + 2.6 + 0.4, 0, 0, true, 6);
    }
    sb.box('planks', x, g + h, z, s * 2 + 0.6, 0.16, s * 2 + 0.6);
    // Railing.
    for (const side of [-1, 1]) {
      sb.box('pole', x + side * (s + 0.25), g + h + 0.6, z, 0.08, 0.08, s * 2 + 0.5, 0, 0, 0, false);
      sb.box('pole', x, g + h + 0.6, z + side * (s + 0.25), s * 2 + 0.5, 0.08, 0.08, 0, 0, 0, false);
      sb.box('weave', x + side * (s + 0.25), g + h + 0.35, z, 0.05, 0.6, s * 2 + 0.5, 0, 0, 0, true);
    }
    sb.box('weave', x, g + h + 0.35, z + s + 0.25, s * 2 + 0.5, 0.6, 0.05, 0, 0, 0, true);
    // Roof.
    sb.box('thatch', x, g + h + 2.7, z, s * 2 + 1.4, 0.2, s * 2 + 1.4, 0.12, 0, 0, false);
    // Ladder (visual only).
    for (const side of [-0.3, 0.3]) sb.box('pole', x + side, g + h / 2, z + s + 0.55, 0.07, h + 0.3, 0.07, -0.12, 0, 0, false);
    for (let i = 1; i < 12; i++) sb.box('pole', x, g + (i / 12) * h, z + s + 0.55 + (0.5 - i / 12) * 0.6, 0.66, 0.05, 0.05, 0, 0, 0, false);
    this.exclusions.push({ x, z, r: 4 });
    this.fortifications.push({
      kind: 'tower',
      position: new Vector3(x, g + h, z),
      facing: new Vector3(0, 0, 1),
      post: new Vector3(x, g + h + 0.1, z + 0.5),
    });
  }

  /** Clears undergrowth along a field of fire so a post actually overlooks what it guards. */
  private fireLane(x: number, z: number, yaw: number, length: number, radius = 2): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    for (let d = 4; d <= length; d += radius * 1.4) {
      this.exclusions.push({ x: x + fx * d, z: z + fz * d, r: radius });
    }
  }

  private bunker(x: number, z: number, facing: P2, lane = 32): void {
    const sb = this.sb;
    const yaw = Math.atan2(facing.x, facing.z);
    const g = this.ground(x, z) - 0.15;
    const W = 4.6;
    const D = 3.6;
    const t = 0.6;
    const L = (lx: number, lz: number): { x: number; z: number } => this.local(x, z, yaw, lx, lz);
    // Front wall with firing slit (between 0.95 and 1.3).
    let p = L(0, D / 2);
    sb.box('sandbag', p.x, g + 0.48, p.z, W, 0.95, t, 0, yaw, 0);
    sb.box('sandbag', p.x, g + 1.5, p.z, W, 0.4, t, 0, yaw, 0);
    for (const sx of [-W / 2 + 0.3, W / 2 - 0.3]) {
      const q = L(sx, D / 2);
      sb.box('logs', q.x, g + 1.12, q.z, 0.6, 0.35, t, 0, yaw, 0);
    }
    // Side walls.
    for (const sx of [-W / 2, W / 2]) {
      p = L(sx, 0);
      sb.box('sandbag', p.x, g + 0.85, p.z, t, 1.7, D, 0, yaw, 0);
    }
    // Back wall with entrance.
    const door = 1.1;
    const seg = (W - door) / 2;
    for (const sx of [-W / 2 + seg / 2, W / 2 - seg / 2]) {
      p = L(sx, -D / 2);
      sb.box('sandbag', p.x, g + 0.85, p.z, seg, 1.7, t, 0, yaw, 0);
    }
    // Log roof with an earth cover.
    p = L(0, 0);
    sb.box('logs', p.x, g + 1.85, p.z, W + 0.6, 0.3, D + 0.6, 0, yaw, 0);
    sb.box('dirt', p.x, g + 2.15, p.z, W + 0.2, 0.32, D + 0.2, 0, yaw, 0);
    this.exclusions.push({ x, z, r: 5 });
    this.fireLane(x, z, yaw, lane, 2.2);
    const f = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const post = L(0, D / 2 - t - 0.2);
    this.fortifications.push({ kind: 'bunker', position: new Vector3(x, g, z), facing: f, post: new Vector3(post.x, g + 0.15, post.z) });
    for (const sx of [-W / 2 - 1, W / 2 + 1]) {
      const cp = L(sx, D / 2 - 0.5);
      this.cover.push({ position: new Vector3(cp.x, this.ground(cp.x, cp.z), cp.z), facing: f.clone(), high: true });
    }
  }

  private sandbagWall(x: number, z: number, yaw: number, length: number): void {
    const g = this.ground(x, z);
    this.sb.box('sandbag', x, g + 0.45, z, length, 1.0, 0.65, 0, yaw, 0);
    this.exclusions.push({ x, z, r: length / 2 + 1 });
    const face = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    for (const side of [-1, 1]) {
      const p = new Vector3(x - face.x * side * 0.9, 0, z - face.z * side * 0.9);
      p.y = this.ground(p.x, p.z);
      this.cover.push({ position: p, facing: face.clone().multiplyScalar(side), high: false });
    }
  }

  private tunnel(x: number, z: number): void {
    const g = this.ground(x, z);
    const sb = this.sb;
    sb.box('dirt', x, g + 0.05, z, 2.4, 0.2, 2.4, 0, 0.3, 0, false);
    // Frame around the dark opening.
    for (const [dx, dz, sx, sz] of [
      [0, -0.55, 1.3, 0.16],
      [0, 0.55, 1.3, 0.16],
      [-0.55, 0, 0.16, 1.3],
      [0.55, 0, 0.16, 1.3],
    ] as const) {
      const p = this.local(x, z, 0.3, dx, dz);
      sb.box('logs', p.x, g + 0.18, p.z, sx, 0.14, sz, 0, 0.3, 0, false);
    }
    sb.box('metal', x, g + 0.155, z, 0.94, 0.02, 0.94, 0, 0.3, 0, false);
    // Hatch lid leaning on the side.
    const lid = this.local(x, z, 0.3, 1.0, 0);
    sb.box('planks', lid.x, g + 0.45, lid.z, 0.1, 0.9, 1.0, 0, 0.3, 0.35, false);
    this.exclusions.push({ x, z, r: 3 });
    this.fortifications.push({ kind: 'tunnel', position: new Vector3(x, g, z), facing: new Vector3(0, 0, 1), post: new Vector3(x, g + 0.2, z) });
  }

  private well(x: number, z: number): void {
    const g = this.ground(x, z);
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.sb.box('logs', x + Math.sin(a) * 0.9, g + 0.4, z + Math.cos(a) * 0.9, 0.62, 0.8, 0.22, 0, a, 0, false);
    }
    this.sb.cylinder('pole', x, g, z, 0.6, 0.85, 0, 0, true, 8);
    this.sb.box('metal', x, g + 0.86, z, 1.1, 0.02, 1.1, 0, 0, 0, false);
    this.exclusions.push({ x, z, r: 2 });
  }

  private crates(x: number, z: number): void {
    const g = this.ground(x, z);
    this.sb.box('crate', x, g + 0.35, z, 1.2, 0.7, 0.8, 0, 0.3);
    this.sb.box('crate', x + 1.0, g + 0.3, z + 0.5, 0.9, 0.6, 0.7, 0, -0.2);
    this.sb.box('crate', x + 0.2, g + 0.95, z + 0.05, 0.9, 0.5, 0.6, 0, 0.5);
    this.exclusions.push({ x, z, r: 2.5 });
    this.ammoCaches.push(new Vector3(x - 1.2, g, z - 0.8));
    this.cover.push({ position: new Vector3(x - 1.4, g, z), facing: new Vector3(1, 0, 0), high: false });
  }

  private fence(x: number, z: number, yaw: number, length: number): void {
    const n = Math.floor(length / 0.6);
    const dir = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    for (let i = 0; i <= n; i++) {
      const t = i * 0.6 - length / 2;
      const px = x + dir.x * t;
      const pz = z + dir.z * t;
      this.sb.cylinder('pole', px, this.ground(px, pz) - 0.2, pz, 0.05, 1.3 + (i % 3) * 0.08, 0, 0, false, 5);
    }
    const g = this.ground(x, z);
    this.sb.box('pole', x, g + 0.5, z, length, 0.06, 0.06, 0, yaw, 0, false);
    this.sb.box('pole', x, g + 1.0, z, length, 0.06, 0.06, 0, yaw, 0, false);
    // Invisible collider for the whole fence run.
    this.sb.collider('pole', x, g + 0.6, z, length, 1.2, 0.12, yaw);
  }
}
