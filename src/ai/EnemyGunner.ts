import { Color, Vector3 } from 'three';
import { isDamageable } from '../combat/Damage';
import { hostileMask, type Team } from '../combat/Teams';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { Group, groups, type Physics, type RAPIER } from '../core/Physics';
import { DEG2RAD, clamp } from '../core/math';
import type { Effects } from '../fx/Effects';
import type { ProjectileDef } from '../weapons/weaponConfig';
import type { Enemy } from './Enemy';
import { BOT_VS_BOT_DAMAGE, type DifficultyDef } from './EnemyTypes';
import type { Combatant } from './Perception';

const TRACER_GREEN = new Color(0.55, 3.2, 0.7);
const TRACER_RED = new Color(3.4, 0.55, 0.3);

/** Launches a soldier's grenade or rocket (owned by the projectile system). */
export type ProjectileLauncher = (def: ProjectileDef, position: Vector3, velocity: Vector3, shooter: Enemy) => void;

/**
 * Fires AI weapons: bursts, aim error, hit scan against the world, the player and (war mode)
 * soldiers of the other side, launcher rounds, near misses.
 */
export class EnemyGunner {
  difficulty: DifficultyDef;
  /** The player's side: soldiers of the same side never hit the player. */
  playerTeam: Team = 'us';
  launcher: ProjectileLauncher | null = null;
  /** Game time (set by the manager each frame). */
  time = 0;
  private readonly masks: Record<Team, number> = { us: 0, nva: 0 };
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
    this.setPlayerTeam('us');
  }

  setPlayerTeam(team: Team): void {
    this.playerTeam = team;
    this.masks.us = groups(Group.PROJECTILE, Group.WORLD | hostileMask('us', team));
    this.masks.nva = groups(Group.PROJECTILE, Group.WORLD | hostileMask('nva', team));
  }

  /**
   * Runs the trigger logic for one soldier. `wantFire` says whether the AI wants to shoot this frame
   * and `aimPoint` is where it aims (the foe or the last known position for suppressive fire).
   * `errorScale` widens the cone (suppressive fire, poor visibility). `player` is used for near
   * misses.
   */
  update(e: Enemy, dt: number, wantFire: boolean, aimPoint: Vector3, errorScale: number, foe: Combatant | null, player: Combatant, camera: Vector3): void {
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
    e.lastShot = this.time;
    if (w.projectile) this.launch(e, w.projectile, aimPoint, errorScale, camera);
    else this.shoot(e, aimPoint, errorScale, foe, player, camera);
    if (e.mag <= 0) {
      e.reloadTimer = w.reloadTime;
      e.burstLeft = 0;
      this.events.emit('enemyReload', { position: e.position.clone(), duration: w.reloadTime });
    }
  }

  /** Aim error cone (degrees): settles over the engagement, grows with target speed and suppression. */
  private errorDeg(e: Enemy, foe: Combatant | null, errorScale: number): number {
    const w = e.weapon;
    const settle = 1 + 1.6 * Math.exp(-e.engageTime / this.difficulty.settle);
    const moving = 1 + clamp((foe?.speed ?? 0) / 4, 0, 1.2) * 0.6;
    const burst = Math.max(0, e.burstShot - 1) * w.burstSpread;
    return (w.aimError * this.difficulty.aim * settle * moving * (1 + e.suppression * 0.8) + burst) * errorScale;
  }

  /** Adds a random error of up to `errDeg` degrees around `aim` (sum of two uniforms). */
  private scatter(aim: Vector3, errDeg: number, out: Vector3): Vector3 {
    this.side.set(0, 1, 0).cross(aim);
    if (this.side.lengthSq() < 1e-6) this.side.set(1, 0, 0);
    this.side.normalize();
    this.up.crossVectors(aim, this.side);
    const r = ((Math.random() + Math.random()) / 2) * errDeg * DEG2RAD;
    const a = Math.random() * Math.PI * 2;
    return out.copy(aim).addScaledVector(this.side, Math.cos(a) * r).addScaledVector(this.up, Math.sin(a) * r).normalize();
  }

  /** Grenade launchers and rockets: a ballistic launch towards the aim point. */
  private launch(e: Enemy, def: ProjectileDef, aimPoint: Vector3, errorScale: number, camera: Vector3): void {
    const w = e.weapon;
    const pose = e.pose;
    e.kick();
    const start = this.origin.copy(pose.muzzle).addScaledVector(pose.muzzleDir, 0.15);
    const dx = aimPoint.x - start.x;
    const dz = aimPoint.z - start.z;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    const h = aimPoint.y - 0.6 - start.y;
    const v = def.speed;
    const g = def.gravity;
    // Low-angle solution of the ballistic equation (45° when out of reach).
    const disc = v ** 4 - g * (g * d * d + 2 * h * v * v);
    const pitch = disc >= 0 ? Math.atan2(v * v - Math.sqrt(disc), g * d) : Math.PI / 4;
    this.aim.set((dx / d) * Math.cos(pitch), Math.sin(pitch), (dz / d) * Math.cos(pitch));
    const err = (w.aimError * this.difficulty.aim * (1 + e.suppression * 0.8)) * Math.min(errorScale, 1.5);
    this.scatter(this.aim, err, this.dir);
    this.launcher?.(def, start.clone(), this.dir.clone().multiplyScalar(v * (0.97 + Math.random() * 0.06)), e);
    const camDist = start.distanceTo(camera);
    if (camDist < 120) {
      this.effects.muzzle(start, this.dir, 0.4, camDist < 45 ? 9 : 0);
      if (def.kind === 'rocket') this.effects.backblast(pose.muzzle.clone().addScaledVector(pose.muzzleDir, -0.9), this.dir.clone().negate());
    }
    this.events.emit('shot', {
      position: start.clone(),
      direction: this.dir.clone(),
      weapon: w.id,
      profile: w.profile,
      loudness: w.loudness,
      byPlayer: false,
      team: e.team,
    });
  }

  private shoot(e: Enemy, aimPoint: Vector3, errorScale: number, foe: Combatant | null, player: Combatant, camera: Vector3): void {
    const w = e.weapon;
    const pose = e.pose;
    e.kick();
    const errDeg = this.errorDeg(e, foe, errorScale);
    // Shots come from the head (the line of sight that was checked), tracers from the muzzle.
    this.origin.copy(pose.head);
    this.aim.subVectors(aimPoint, this.origin).normalize();
    // Gaussian-ish cone (sum of two uniforms) so most rounds land near the aim point.
    this.scatter(this.aim, errDeg, this.dir);
    this.origin.addScaledVector(this.dir, 0.35);

    const hit = this.physics.raycast(this.origin, this.dir, w.range, this.masks[e.team]);
    const dist = hit ? hit.distance : w.range;
    let end = this.closest.copy(this.origin).addScaledVector(this.dir, dist);
    const water = this.waterEntry(this.origin, this.dir, Math.min(dist, 200));
    const nearCamera = this.origin.distanceTo(camera) < 260;
    if (water) {
      end = water;
      if (nearCamera && water.distanceTo(camera) < 90) this.effects.waterSplash(water, 0.35);
    } else if (hit) {
      const owner = hit.info?.owner;
      const falloff = 1 - clamp((hit.distance - 60) / 200, 0, 0.4);
      const info = { point: hit.point, direction: this.dir.clone(), source: 'enemy', weapon: w.id, explosive: false, team: e.team, origin: e.position.clone(), attacker: e.name } as const;
      if (hit.collider === this.playerCollider) {
        if (isDamageable(owner)) owner.applyDamage({ ...info, amount: w.damage * falloff * this.difficulty.damage, zoneScale: 1 });
      } else if (isDamageable(owner)) {
        // Another soldier (war mode): hit boxes carry their zone multiplier.
        const zone = hit.info?.damageScale ?? 1;
        owner.applyDamage({ ...info, amount: w.damage * BOT_VS_BOT_DAMAGE * falloff * zone, zoneScale: zone });
        if (hit.point.distanceTo(camera) < 90) this.effects.impact('flesh', hit.point, hit.normal, this.dir, 0.8);
      } else {
        if (hit.point.distanceTo(camera) < 110) this.effects.impact(hit.info?.surface ?? 'mud', hit.point, hit.normal, this.dir, 0.8);
        this.events.emit('impact', {
          position: hit.point.clone(),
          normal: hit.normal.clone(),
          surface: hit.info?.surface ?? 'mud',
          byPlayer: false,
          team: e.team,
          origin: e.position.clone(),
        });
      }
    }
    // Near miss: closest approach of the bullet to the player's head (enemy fire only).
    if (e.team !== this.playerTeam && player.alive && (!hit || hit.collider !== this.playerCollider)) {
      this.toEye.subVectors(player.eye, this.origin);
      const t = this.toEye.dot(this.dir);
      if (t > 0 && t < this.origin.distanceTo(end) + 1) {
        const p = new Vector3().copy(this.origin).addScaledVector(this.dir, t);
        const miss = p.distanceTo(player.eye);
        if (miss < 2.5) this.events.emit('nearMiss', { position: p, distance: miss });
      }
    }
    const muzzle = pose.muzzle;
    if (nearCamera) {
      const len = muzzle.distanceTo(end);
      if (w.tracerEvery > 0 && e.shots % w.tracerEvery === 0 && len > 3) {
        const tdir = new Vector3().subVectors(end, muzzle).divideScalar(len);
        this.effects.tracers.fire(muzzle, tdir, len, e.team === 'us' ? TRACER_RED : TRACER_GREEN, 700);
      }
      const camDist = muzzle.distanceTo(camera);
      if (camDist < 70) this.effects.muzzle(muzzle, pose.muzzleDir, 0.25, camDist < 45 ? 9 : 0);
    }
    this.events.emit('shot', {
      position: muzzle.clone(),
      direction: this.dir.clone(),
      weapon: w.id,
      profile: w.profile,
      loudness: w.loudness,
      byPlayer: false,
      team: e.team,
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
