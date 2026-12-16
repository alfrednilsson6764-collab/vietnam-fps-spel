import { Color, CylinderGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { Group, groups, type Physics } from '../core/Physics';
import type { CasingType } from '../weapons/weaponConfig';

interface Casing {
  pos: Vector3;
  vel: Vector3;
  rot: Quaternion;
  spin: Vector3;
  scale: Vector3;
  color: Color;
  resting: boolean;
  age: number;
  bounces: number;
  kind: CasingType;
}

const SHAPES: Record<Exclude<CasingType, 'none'>, { r: number; l: number; color: Color }> = {
  rifle: { r: 0.0048, l: 0.045, color: new Color(0.78, 0.52, 0.2) },
  mg: { r: 0.006, l: 0.051, color: new Color(0.74, 0.5, 0.2) },
  pistol: { r: 0.006, l: 0.023, color: new Color(0.8, 0.56, 0.24) },
  shell: { r: 0.0105, l: 0.068, color: new Color(0.45, 0.05, 0.04) },
};

/** Ejected cartridge cases with simple bouncing physics; they stay on the ground for a while. */
export class Casings {
  readonly mesh: InstancedMesh;
  private readonly items: Casing[] = [];
  private readonly capacity: number;
  private readonly m = new Matrix4();
  private readonly dq = new Quaternion();
  private readonly tmp = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  /** Called on a hard bounce (for sound). */
  onBounce: ((position: Vector3, speed: number, kind: CasingType) => void) | null = null;

  constructor(
    private readonly physics: Physics,
    private readonly waterDepth: (x: number, z: number) => number,
    capacity = 96,
  ) {
    this.capacity = capacity;
    const geo = new CylinderGeometry(1, 1, 1, 7, 1);
    geo.rotateX(Math.PI / 2);
    const mat = new MeshStandardMaterial({ color: 0xffffff, metalness: 0.75, roughness: 0.35 });
    this.mesh = new InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.name = 'casings';
    this.mesh.setColorAt(0, new Color(1, 1, 1));
  }

  /** The material must be patched by the world (CSM/fog) – exposed for that. */
  get material(): MeshStandardMaterial {
    return this.mesh.material as MeshStandardMaterial;
  }

  eject(kind: CasingType, position: Vector3, velocity: Vector3, orientation: Quaternion): void {
    if (kind === 'none') return;
    const shape = SHAPES[kind];
    let c: Casing;
    if (this.items.length < this.capacity) {
      c = {
        pos: new Vector3(),
        vel: new Vector3(),
        rot: new Quaternion(),
        spin: new Vector3(),
        scale: new Vector3(),
        color: new Color(),
        resting: false,
        age: 0,
        bounces: 0,
        kind,
      };
      this.items.push(c);
    } else {
      // Recycle the oldest.
      c = this.items.shift() as Casing;
      this.items.push(c);
    }
    c.kind = kind;
    c.pos.copy(position);
    c.vel.copy(velocity);
    c.rot.copy(orientation);
    c.spin.set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 10);
    c.scale.set(shape.r, shape.r, shape.l);
    c.color.copy(shape.color);
    c.resting = false;
    c.age = 0;
    c.bounces = 0;
  }

  update(dt: number): void {
    let n = 0;
    for (let idx = 0; idx < this.items.length; idx++) {
      const c = this.items[idx] as Casing;
      c.age += dt;
      if (c.age > 40) {
        this.items.splice(idx, 1);
        idx--;
        continue;
      }
      if (!c.resting) {
        c.vel.y -= 9.81 * dt;
        c.vel.multiplyScalar(1 - 0.3 * dt);
        const step = c.vel.length() * dt;
        if (step > 1e-5) {
          this.tmp.copy(c.vel).normalize();
          const hit = this.physics.raycast(c.pos, this.tmp, step + 0.01, groups(Group.PROJECTILE, Group.WORLD));
          if (hit) {
            c.pos.copy(hit.point).addScaledVector(hit.normal, 0.004);
            const vn = c.vel.dot(hit.normal);
            const speed = c.vel.length();
            c.vel.addScaledVector(hit.normal, -vn * 1.45);
            c.vel.multiplyScalar(0.45);
            c.spin.multiplyScalar(0.5);
            c.bounces++;
            if (speed > 1.2) this.onBounce?.(c.pos, speed, c.kind);
            if (c.vel.length() < 0.35 || c.bounces > 4) {
              c.resting = true;
              // Lie flat on the surface (the case axis is local Z, so only a yaw remains).
              c.rot.setFromAxisAngle(this.up, Math.random() * Math.PI * 2);
              c.pos.y += c.scale.x * 0.8;
            }
          } else {
            c.pos.addScaledVector(c.vel, dt);
          }
        }
        if (this.waterDepth(c.pos.x, c.pos.z) > 0.03 && c.vel.y < 0) {
          // Sunk in water: remove after a short while.
          c.age = Math.max(c.age, 39.7);
        }
        this.dq.setFromAxisAngle(this.tmp.copy(c.spin).normalize(), c.spin.length() * dt);
        if (c.spin.lengthSq() > 1e-6) c.rot.premultiply(this.dq);
      }
      this.m.compose(c.pos, c.rot, c.scale);
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, c.color);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = n > 0;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = n > 0;
  }
}
