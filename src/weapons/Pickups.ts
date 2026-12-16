import {
  BoxGeometry,
  Color,
  type Material,
  Matrix4,
  InstancedMesh,
  MeshStandardMaterial,
  Quaternion,
  type PerspectiveCamera,
  Vector3,
} from 'three';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import { AMMO_CRATE, type WeaponId } from './weaponConfig';
import type { WeaponSystem } from './WeaponSystem';

interface Cache {
  position: Vector3;
  yaw: number;
  /** Number of refills left. */
  uses: number;
}

const CANS_PER_CACHE = 3;

/**
 * Ammunition caches the player can resupply from with the interact key: a wooden crate with olive
 * ammo cans on top. Each cache can be used a limited number of times.
 */
export class Pickups {
  readonly crates: InstancedMesh;
  readonly cans: InstancedMesh;
  private readonly caches: Cache[] = [];
  private focus: Cache | null = null;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly p = new Vector3();
  private readonly toCache = new Vector3();
  private readonly forward = new Vector3();

  constructor(
    positions: { position: Vector3; yaw: number }[],
    crateMaterial: Material,
    patcher: MaterialPatcher,
    private readonly events: EventBus<GameEvents>,
  ) {
    const n = positions.length;
    const crateGeo = new BoxGeometry(0.75, 0.34, 0.46);
    crateGeo.translate(0, 0.17, 0);
    const canGeo = new BoxGeometry(0.28, 0.19, 0.11);
    canGeo.translate(0, 0.095, 0);
    const canMat = patcher.patch(new MeshStandardMaterial({ color: new Color(0.2, 0.23, 0.11), metalness: 0.55, roughness: 0.55 }), { wetness: true });
    this.crates = new InstancedMesh(crateGeo, crateMaterial, n);
    this.cans = new InstancedMesh(canGeo, canMat, n * CANS_PER_CACHE);
    this.crates.castShadow = this.crates.receiveShadow = true;
    this.cans.castShadow = this.cans.receiveShadow = true;
    this.crates.name = 'ammo-crates';
    this.cans.name = 'ammo-cans';
    positions.forEach((c, i) => {
      this.caches.push({ position: c.position.clone(), yaw: c.yaw, uses: 2 });
      this.q.setFromAxisAngle(this.p.set(0, 1, 0), c.yaw);
      this.m.compose(c.position, this.q, this.s.set(1, 1, 1));
      this.crates.setMatrixAt(i, this.m);
      this.writeCans(i);
    });
    this.crates.computeBoundingSphere();
    this.cans.computeBoundingSphere();
  }

  /** The text to show for the cache the player is looking at, or null. */
  get prompt(): string | null {
    if (!this.focus) return null;
    return this.focus.uses > 0 ? '[F] Ta ammunition' : 'Lådan är tom';
  }

  update(camera: PerspectiveCamera, interact: boolean, weapons: WeaponSystem): void {
    camera.getWorldDirection(this.forward);
    let best: Cache | null = null;
    let bestScore = Infinity;
    for (const c of this.caches) {
      this.toCache.copy(c.position).setY(c.position.y + 0.3).sub(camera.position);
      const horizontal = Math.hypot(this.toCache.x, this.toCache.z);
      if (horizontal > 2.3 || Math.abs(this.toCache.y) > 2.2) continue;
      const d = this.toCache.length();
      const facing = this.toCache.dot(this.forward) / Math.max(d, 1e-3);
      if (facing < 0.5 && horizontal > 1.0) continue;
      const score = horizontal * (2 - facing);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    this.focus = best;
    if (!best || !interact || best.uses <= 0) return;
    let added = 0;
    for (const [id, amount] of Object.entries(AMMO_CRATE) as [WeaponId, number][]) added += weapons.addAmmo(id, amount);
    if (added <= 0) {
      this.events.emit('pickup', { position: best.position.clone(), label: 'Ammunitionen är redan full' });
      return;
    }
    best.uses--;
    this.writeCans(this.caches.indexOf(best));
    this.events.emit('pickup', { position: best.position.clone(), label: 'Ammunition påfylld' });
  }

  private writeCans(i: number): void {
    const c = this.caches[i] as Cache;
    const visible = c.uses > 0 ? (c.uses >= 2 ? CANS_PER_CACHE : 1) : 0;
    this.q.setFromAxisAngle(this.p.set(0, 1, 0), c.yaw);
    for (let k = 0; k < CANS_PER_CACHE; k++) {
      const local = this.p.set(-0.2 + k * 0.2, 0.34, (k % 2) * 0.06 - 0.03).applyQuaternion(this.q);
      const scale = k < visible ? 1 : 0;
      this.m.compose(local.add(c.position), this.q, this.s.set(scale, scale, scale));
      this.cans.setMatrixAt(i * CANS_PER_CACHE + k, this.m);
    }
    this.cans.instanceMatrix.needsUpdate = true;
  }
}
