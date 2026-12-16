import { Color, Vector3 } from 'three';
import { isDamageable } from '../combat/Damage';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { Group, groups, type Physics, type RAPIER } from '../core/Physics';
import { DEG2RAD, clamp } from '../core/math';
import type { Effects } from '../fx/Effects';
import type { Enemy } from './Enemy';
import type { DifficultyDef } from './EnemyTypes';
import type { PlayerTarget } from './Perception';

const TRACER_GREEN = new Color(0.55, 3.2, 0.7);
const HIT = groups(Group.PROJECTILE, Group.WORLD | Group.PLAYER);

/** Fires enemy weapons: bursts, aim error, hit scan against the world and the player, near misses. */
export class EnemyGunner {
  difficulty: DifficultyDef;
  private readonly origin = new Vector3();
  private readonly aim = new Vector3();
  private readonly dir = new Vector3();
  private readonly side = new Vector3();
  private readonly up = new Vector3();
  private readonly closest = new Vector3();
  private readonly toEye = new Vector3();

  constructor(
    private readonly physics: Physics,
    private readonly effects: Effects,
    private readonly events: EventBus<GameEvents>,
    private readonly playerCollider: RAPIER.Collider,
    private readonly waterSurfaceAt: (x: number, z: number) => number,
    difficulty: DifficultyDef,
  ) {
    this.difficulty = difficulty;
  }

  /**
   * Runs the trigger logic for one enemy. `wantFire` says whether the AI wants to shoot this frame
   * and `aimPoint` is where it aims (the player or the last known position for suppressive fire).
   * `errorScale` widens the cone (suppressive fire, poor visibility).
   */
  update(e: Enemy, dt: number, wantFire: boolean, aimPoint: Vector3, errorScale: number, target: PlayerTarget, camera: Vector3): void {
    const w = e.weapon;
    if (e.reloadTimer > 0) {
      e.reloadTimer -= dt;
      if (e.reloadTimer <= 0) e.mag = w.magazine;
      return;
    }
    e.shotTimer -= dt;
    if (e.burstLeft <= 0) {
      e.burstTimer -= dt;
      if (!wantFire || e.burstTimer > 0) return;
      e.burstLeft = Math.round(w.burst[0] + Math.random() * (w.burst[1] - w.burst[0]));
      e.burstShot = 0;
    }
    if (!wantFire) {
      e.burstLeft = 0;
      return;
    }
    if (e.shotTimer > 0) return;
    // Fire one round.
    e.shotTimer += 60 / w.rpm;
    if (e.shotTimer < 0) e.shotTimer = 0;
    e.burstLeft--;
    e.burstShot++;
    e.mag--;
    e.shots++;
    if (e.burstLeft <= 0) {
      const [a, b] = w.burstPause;
      e.burstTimer = (a + Math.random() * (b - a)) * this.difficulty.burstPause;
    }
    this.shoot(e, aimPoint, errorScale, target, camera);
    if (e.mag <= 0) {
      e.reloadTimer = w.reloadTime;
      e.burstLeft = 0;
      this.events.emit('enemyReload', { position: e.position.clone(), duration: w.reloadTime });
    }
  }

  private shoot(e: Enemy, aimPoint: Vector3, errorScale: number, target: PlayerTarget, camera: Vector3): void {
    const w = e.weapon;
    const pose = e.pose;
    e.kick();
    // Aim error: settles over the engagement, grows with the player's speed and suppression.
    const settle = 1 + 1.6 * Math.exp(-e.engageTime / this.difficulty.settle);
    const moving = 1 + clamp(target.speed / 4, 0, 1.2) * 0.6;
    const burst = Math.max(0, e.burstShot - 1) * w.burstSpread;
    const errDeg = (w.aimError * this.difficulty.aim * settle * moving * (1 + e.suppression * 0.8) + burst) * errorScale;
    // Shots come from the head (the line of sight that was checked), tracers from the muzzle.
    this.origin.copy(pose.head);
    this.aim.subVectors(aimPoint, this.origin).normalize();
    this.side.set(0, 1, 0).cross(this.aim);
    if (this.side.lengthSq() < 1e-6) this.side.set(1, 0, 0);
    this.side.normalize();
    this.up.crossVectors(this.aim, this.side);
    // Gaussian-ish cone (sum of two uniforms) so most rounds land near the aim point.
    const r = ((Math.random() + Math.random()) / 2) * errDeg * DEG2RAD;
    const a = Math.random() * Math.PI * 2;
    this.dir.copy(this.aim).addScaledVector(this.side, Math.cos(a) * r).addScaledVector(this.up, Math.sin(a) * r).normalize();
    this.origin.addScaledVector(this.dir, 0.35);

    const hit = this.physics.raycast(this.origin, this.dir, w.range, HIT);
    const dist = hit ? hit.distance : w.range;
    let end = this.closest.copy(this.origin).addScaledVector(this.dir, dist);
    const water = this.waterEntry(this.origin, this.dir, Math.min(dist, 200));
    const nearCamera = this.origin.distanceTo(camera) < 260;
    if (water) {
      end = water;
      if (nearCamera && water.distanceTo(camera) < 90) this.effects.waterSplash(water, 0.35);
    } else if (hit) {
      if (hit.collider === this.playerCollider) {
        const owner = hit.info?.owner;
        if (isDamageable(owner)) {
          const falloff = 1 - clamp((hit.distance - 60) / 200, 0, 0.4);
          owner.applyDamage({
            amount: w.damage * falloff * this.difficulty.damage,
            point: hit.point,
            direction: this.dir.clone(),
            source: 'enemy',
            weapon: w.id,
            explosive: false,
            zoneScale: 1,
          });
        }
      } else {
        if (hit.point.distanceTo(camera) < 110) this.effects.impact(hit.info?.surface ?? 'mud', hit.point, hit.normal, this.dir, 0.8);
        this.events.emit('impact', { position: hit.point.clone(), normal: hit.normal.clone(), surface: hit.info?.surface ?? 'mud', byPlayer: false });
      }
    }
    // Near miss: closest approach of the bullet to the player's head.
    if (!hit || hit.collider !== this.playerCollider) {
      this.toEye.subVectors(target.eye, this.origin);
      const t = this.toEye.dot(this.dir);
      if (t > 0 && t < this.origin.distanceTo(end) + 1) {
        const p = new Vector3().copy(this.origin).addScaledVector(this.dir, t);
        const miss = p.distanceTo(target.eye);
        if (miss < 2.5) this.events.emit('nearMiss', { position: p, distance: miss });
      }
    }
    const muzzle = pose.muzzle;
    if (nearCamera) {
      const len = muzzle.distanceTo(end);
      if (w.tracerEvery > 0 && e.shots % w.tracerEvery === 0 && len > 3) {
        const tdir = new Vector3().subVectors(end, muzzle).divideScalar(len);
        this.effects.tracers.fire(muzzle, tdir, len, TRACER_GREEN, 700);
      }
      const camDist = muzzle.distanceTo(camera);
      if (camDist < 70) this.effects.muzzle(muzzle, pose.muzzleDir, 0.25, camDist < 45 ? 9 : 0);
    }
    this.events.emit('shot', {
      position: muzzle.clone(),
      direction: this.dir.clone(),
      weapon: w.id,
      profile: w.profile === 'rifle' ? 'rifle' : w.profile,
      loudness: w.loudness,
      byPlayer: false,
    });
  }

  /** Where the ray first enters water, or null. */
  private waterEntry(origin: Vector3, dir: Vector3, maxDist: number): Vector3 | null {
    if (dir.y > 0.02) return null;
    const step = 1.5;
    for (let t = step; t <= maxDist; t += step) {
      const x = origin.x + dir.x * t;
      const z = origin.z + dir.z * t;
      const y = origin.y + dir.y * t;
      if (y < this.waterSurfaceAt(x, z)) return new Vector3(x, this.waterSurfaceAt(x, z), z);
    }
    return null;
  }
}
