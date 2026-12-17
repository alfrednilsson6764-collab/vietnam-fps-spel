import { Vector3 } from 'three';
import { Group, groups, RAPIER, type Physics, type SurfaceType } from '../core/Physics';
import type { Input } from '../core/Input';
import { approach, clamp } from '../core/math';

export type Stance = 'stand' | 'crouch' | 'prone';

/** Environment queries the controller needs from the world (water, surface materials). */
export interface GroundQuery {
  /** Water depth above the ground at (x, z); 0 when dry. */
  waterDepth(x: number, z: number): number;
  /** Surface type of the ground at (x, z); `y` (feet height) allows detecting floors above the terrain. */
  surfaceAt(x: number, z: number, y?: number): SurfaceType;
}

interface StanceShape {
  height: number;
  radius: number;
  eye: number;
  speed: number;
}

const STANCES: Record<Stance, StanceShape> = {
  stand: { height: 1.8, radius: 0.35, eye: 1.64, speed: 4.2 },
  crouch: { height: 1.2, radius: 0.35, eye: 1.05, speed: 2.1 },
  prone: { height: 0.64, radius: 0.32, eye: 0.38, speed: 0.85 },
};

const SPRINT_SPEED = 6.6;
const GRAVITY = 20;
const JUMP_SPEED = 5.4;
const GROUND_ACCEL = 42;
const GROUND_DECEL = 34;
const AIR_ACCEL = 5;

export interface StepEvent {
  surface: SurfaceType;
  /** 0..1 loudness of the step. */
  intensity: number;
  position: Vector3;
}

/**
 * Kinematic first-person character: movement, stances, jumping and water wading on top of Rapier's
 * KinematicCharacterController. It owns the player collider (used by enemies for hit tests).
 */
export class PlayerController {
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly collider: RAPIER.Collider;
  stance: Stance = 'stand';
  grounded = false;
  sprinting = false;
  /** Set by the weapon system: aiming down sights slows movement. */
  aiming = false;
  /** Set by the weapon system: heavy weapons slow the player down. */
  speedMultiplier = 1;
  /** Smoothed eye height above the feet (follows the stance). */
  eyeHeight = STANCES.stand.eye;
  /** Horizontal speed in m/s (for bob/sway/noise). */
  horizontalSpeed = 0;
  /** Fraction of the body under water (0..1). */
  submerged = 0;
  /** Fires when the player lands, with the downward speed at impact. */
  onLand: ((impactSpeed: number) => void) | null = null;
  onStep: ((e: StepEvent) => void) | null = null;
  onJump: (() => void) | null = null;
  /** Last sampled surface (for HUD/debug and sounds). */
  surface: SurfaceType = 'mud';
  enabled = true;

  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly desired = { x: 0, y: 0, z: 0 };
  private readonly moved = { x: 0, y: 0, z: 0 };
  private stepDistance = 0;
  private airTime = 0;
  private lastFallSpeed = 0;
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly wish = new Vector3();

  constructor(
    private readonly physics: Physics,
    private readonly ground: GroundQuery,
    spawn: Vector3,
  ) {
    const s = STANCES.stand;
    const desc = RAPIER.ColliderDesc.capsule((s.height - 2 * s.radius) / 2, s.radius)
      .setTranslation(spawn.x, spawn.y + s.height / 2, spawn.z)
      .setCollisionGroups(groups(Group.PLAYER, Group.WORLD | Group.ENEMY | Group.US | Group.PROJECTILE));
    this.collider = physics.addCollider(desc, { surface: 'flesh', owner: 'player' });
    this.position.copy(spawn);

    this.controller = physics.world.createCharacterController(0.02);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setSlideEnabled(true);
    this.controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((42 * Math.PI) / 180);
    this.controller.enableAutostep(0.45, 0.15, false);
    this.controller.enableSnapToGround(0.45);
    this.controller.setApplyImpulsesToDynamicBodies(true);
  }

  get shape(): Readonly<StanceShape> {
    return STANCES[this.stance];
  }

  /** World space eye position (before camera bob/lean). */
  getEyePosition(out: Vector3): Vector3 {
    return out.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
  }

  teleport(p: Vector3): void {
    this.position.copy(p);
    this.velocity.set(0, 0, 0);
    this.syncCollider();
    this.surface = this.ground.waterDepth(p.x, p.z) > 0.05 ? 'water' : this.ground.surfaceAt(p.x, p.z, p.y);
  }

  update(dt: number, input: Input, yaw: number): void {
    if (!this.enabled) {
      this.velocity.set(0, 0, 0);
      return;
    }
    this.handleStanceInput(input);

    const water = this.ground.waterDepth(this.position.x, this.position.z);
    this.submerged = clamp(water / 1.3, 0, 1);
    if (this.submerged > 0.45 && this.stance === 'prone') this.trySetStance('crouch');

    // Movement wish direction relative to the view yaw.
    this.forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    let mz = 0;
    let mx = 0;
    if (input.isDown('forward')) mz += 1;
    if (input.isDown('back')) mz -= 1;
    if (input.isDown('right')) mx += 1;
    if (input.isDown('left')) mx -= 1;
    this.wish.set(0, 0, 0).addScaledVector(this.forward, mz).addScaledVector(this.right, mx);
    const hasInput = this.wish.lengthSq() > 0;
    if (hasInput) this.wish.normalize();

    this.sprinting =
      input.isDown('sprint') && mz > 0 && this.stance === 'stand' && !this.aiming && this.submerged < 0.5;
    let speed = this.sprinting ? SPRINT_SPEED : STANCES[this.stance].speed;
    if (this.aiming) speed *= 0.55;
    speed *= this.speedMultiplier;
    if (mz < 0) speed *= 0.8;
    speed *= 1 - this.submerged * 0.6;

    const targetX = this.wish.x * speed;
    const targetZ = this.wish.z * speed;
    const accel = this.grounded ? (hasInput ? GROUND_ACCEL : GROUND_DECEL) : AIR_ACCEL;
    const dvx = targetX - this.velocity.x;
    const dvz = targetZ - this.velocity.z;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen > 1e-5) {
      const step = Math.min(dvLen, accel * dt);
      this.velocity.x += (dvx / dvLen) * step;
      this.velocity.z += (dvz / dvLen) * step;
    }

    // Vertical motion.
    if (this.grounded) {
      if (input.wasPressed('jump')) {
        if (this.stance !== 'stand') {
          this.trySetStance(this.stance === 'prone' ? 'crouch' : 'stand');
        } else if (this.submerged < 0.6) {
          this.velocity.y = JUMP_SPEED;
          this.grounded = false;
          this.onJump?.();
        }
      } else {
        this.velocity.y = -1.5;
      }
    }
    if (!this.grounded) {
      const buoyancy = this.submerged > 0.6 ? 0.5 : 1;
      this.velocity.y -= GRAVITY * buoyancy * dt;
      this.velocity.y = Math.max(this.velocity.y, -40);
    }

    this.desired.x = this.velocity.x * dt;
    this.desired.y = this.velocity.y * dt;
    this.desired.z = this.velocity.z * dt;
    this.controller.computeColliderMovement(
      this.collider,
      this.desired,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(Group.PLAYER, Group.WORLD | Group.ENEMY | Group.US),
    );
    const m = this.controller.computedMovement(this.moved);
    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();

    this.position.x += m.x;
    this.position.y += m.y;
    this.position.z += m.z;
    this.syncCollider();

    // Collisions should kill velocity into walls / ceilings.
    if (dt > 0) {
      const actualVx = m.x / dt;
      const actualVz = m.z / dt;
      if (Math.abs(actualVx) < Math.abs(this.velocity.x)) this.velocity.x = actualVx;
      if (Math.abs(actualVz) < Math.abs(this.velocity.z)) this.velocity.z = actualVz;
      if (this.velocity.y > 0 && m.y < this.desired.y * 0.5) this.velocity.y = 0;
    }

    if (!this.grounded) {
      this.airTime += dt;
      this.lastFallSpeed = Math.max(this.lastFallSpeed, -this.velocity.y);
    } else {
      if (!wasGrounded && this.airTime > 0.12) this.onLand?.(this.lastFallSpeed);
      this.airTime = 0;
      this.lastFallSpeed = 0;
    }

    this.horizontalSpeed = Math.hypot(m.x, m.z) / Math.max(dt, 1e-4);
    this.eyeHeight = approach(this.eyeHeight, STANCES[this.stance].eye, dt * (this.stance === 'prone' ? 2.2 : 4.5));
    this.updateFootsteps(dt, water);
  }

  /** Attempts to change stance; returns false if blocked by geometry overhead. */
  trySetStance(next: Stance): boolean {
    if (next === this.stance) return true;
    const cur = STANCES[this.stance];
    const target = STANCES[next];
    if (target.height > cur.height && !this.hasHeadroom(target)) return false;
    this.stance = next;
    const halfHeight = Math.max((target.height - 2 * target.radius) / 2, 0.001);
    this.collider.setHalfHeight(halfHeight);
    this.collider.setRadius(target.radius);
    this.syncCollider();
    return true;
  }

  private hasHeadroom(target: StanceShape): boolean {
    const halfHeight = Math.max((target.height - 2 * target.radius) / 2, 0.001);
    const shape = new RAPIER.Capsule(halfHeight, target.radius * 0.95);
    let blocked = false;
    this.physics.world.intersectionsWithShape(
      { x: this.position.x, y: this.position.y + target.height / 2 + 0.05, z: this.position.z },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      () => {
        blocked = true;
        return false;
      },
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(Group.PLAYER, Group.WORLD),
      this.collider,
    );
    return !blocked;
  }

  private handleStanceInput(input: Input): void {
    if (input.wasPressed('crouch')) {
      this.trySetStance(this.stance === 'crouch' ? 'stand' : 'crouch');
    }
    if (input.wasPressed('prone')) {
      if (this.stance === 'prone') {
        if (!this.trySetStance('crouch')) this.trySetStance('stand');
      }
      else if (this.submerged < 0.45) this.trySetStance('prone');
    }
    if (input.isDown('sprint') && input.isDown('forward') && this.stance !== 'stand' && this.grounded) {
      this.trySetStance('stand');
    }
  }

  private syncCollider(): void {
    const s = STANCES[this.stance];
    this.collider.setTranslation({ x: this.position.x, y: this.position.y + s.height / 2, z: this.position.z });
  }

  private updateFootsteps(dt: number, water: number): void {
    if (!this.grounded || this.horizontalSpeed < 0.4) {
      this.stepDistance = Math.min(this.stepDistance, 0.5);
      return;
    }
    this.stepDistance += this.horizontalSpeed * dt;
    const stride = this.sprinting ? 2.1 : this.stance === 'stand' ? 1.55 : this.stance === 'crouch' ? 1.0 : 0.7;
    if (this.stepDistance >= stride) {
      this.stepDistance -= stride;
      const surface: SurfaceType = water > 0.05 ? 'water' : this.ground.surfaceAt(this.position.x, this.position.z, this.position.y);
      this.surface = surface;
      const base = this.sprinting ? 1 : this.stance === 'stand' ? 0.65 : this.stance === 'crouch' ? 0.35 : 0.18;
      this.onStep?.({ surface, intensity: base, position: this.position.clone() });
    }
  }
}
