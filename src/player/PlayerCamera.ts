import { Euler, type PerspectiveCamera, Vector3 } from 'three';
import type { Input } from '../core/Input';
import { clamp, damp, DEG2RAD } from '../core/math';
import type { PlayerController } from './PlayerController';
import { Group, groups, type Physics } from '../core/Physics';

const BASE_SENSITIVITY = 0.0021;
const MAX_PITCH = 88 * DEG2RAD;
const LEAN_OFFSET = 0.42;
const LEAN_ROLL = 11 * DEG2RAD;

/**
 * Drives the first-person camera: mouse look, recoil, head bob, landing dip, leaning and FOV/ADS zoom.
 */
export class PlayerCamera {
  yaw = 0;
  pitch = 0;
  /** Recoil offsets added to aim (radians). Recover over time towards 0. */
  recoilPitch = 0;
  recoilYaw = 0;
  /** -1 (left) .. 1 (right), smoothed. */
  lean = 0;
  baseFov = 75;
  /** Field-of-view multiplier requested by the weapon (1 = no zoom). */
  zoom = 1;
  sensitivity = 1;
  invertY = false;
  /** Visual-only bob offsets, used by the weapon view model too. */
  readonly bob = new Vector3();
  bobPhase = 0;
  /** Camera shake amount (decays). */
  shake = 0;

  private landDip = 0;
  private landVel = 0;
  private recoilRecovery = 7;
  private currentFov = 75;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly eye = new Vector3();
  private readonly right = new Vector3();
  private readonly tmp = new Vector3();
  private time = 0;

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly physics: Physics,
  ) {}

  /** Adds view kick from weapon recoil (radians). */
  addRecoil(pitch: number, yaw: number, recovery: number): void {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
    this.recoilRecovery = recovery;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.5, this.shake + amount);
  }

  landed(impactSpeed: number): void {
    this.landVel -= clamp(impactSpeed * 0.035, 0.02, 0.25);
  }

  /** Forward aim direction including recoil. */
  getAimDirection(out: Vector3): Vector3 {
    return this.camera.getWorldDirection(out);
  }

  update(dt: number, input: Input, player: PlayerController, active: boolean): void {
    this.time += dt;
    if (active) {
      const { dx, dy } = input.consumeMouseDelta();
      const zoomScale = 1 / this.zoom;
      const sens = BASE_SENSITIVITY * this.sensitivity * zoomScale;
      this.yaw -= dx * sens;
      this.pitch -= dy * sens * (this.invertY ? -1 : 1);
    }
    // Recoil recovery: part of the kick is "permanent" (the player has to pull down), the rest returns.
    const recPitch = this.recoilPitch;
    this.recoilPitch = damp(this.recoilPitch, 0, this.recoilRecovery, dt);
    this.pitch += (recPitch - this.recoilPitch) * 0.35;
    this.recoilYaw = damp(this.recoilYaw, 0, this.recoilRecovery, dt);
    this.pitch = clamp(this.pitch, -MAX_PITCH, MAX_PITCH);

    // Leaning (only when not sprinting).
    let leanTarget = 0;
    if (active && !player.sprinting) {
      if (input.isDown('leanLeft')) leanTarget -= 1;
      if (input.isDown('leanRight')) leanTarget += 1;
    }
    if (player.stance === 'prone') leanTarget *= 0.4;
    this.lean = damp(this.lean, leanTarget, 9, dt);

    // Head bob, scaled by speed and stance.
    const speed = player.grounded ? player.horizontalSpeed : 0;
    const stanceAmp = player.stance === 'stand' ? 1 : player.stance === 'crouch' ? 0.6 : 0.35;
    const aimAmp = player.aiming ? 0.25 : 1;
    const freq = player.sprinting ? 1.35 : 1.0;
    this.bobPhase += dt * speed * 2.1 * freq;
    const amp = Math.min(speed / 4.2, 1.6) * stanceAmp * aimAmp;
    this.bob.set(Math.cos(this.bobPhase) * 0.028 * amp, Math.abs(Math.sin(this.bobPhase)) * 0.045 * amp, 0);

    // Landing spring.
    const k = 120;
    const c = 14;
    this.landVel += (-k * this.landDip - c * this.landVel) * dt;
    this.landDip += this.landVel * dt;

    // Shake decays.
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const sh = this.shake * this.shake * 0.012;

    // Compose transform.
    player.getEyePosition(this.eye);
    this.eye.y += this.bob.y - 0.022 * amp + this.landDip;
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.eye.addScaledVector(this.right, this.bob.x);

    let leanDist = this.lean * LEAN_OFFSET;
    if (Math.abs(leanDist) > 0.01) {
      // Prevent leaning the camera into walls.
      this.tmp.copy(this.right).multiplyScalar(Math.sign(leanDist));
      const hit = this.physics.raycast(
        this.eye,
        this.tmp,
        Math.abs(leanDist) + 0.2,
        groups(Group.PLAYER, Group.WORLD),
        player.collider,
      );
      if (hit) leanDist = Math.sign(leanDist) * Math.max(0, hit.distance - 0.2);
    }
    this.eye.addScaledVector(this.right, leanDist);
    this.eye.y -= Math.abs(this.lean) * 0.06;

    this.camera.position.copy(this.eye);
    const shakeP = sh * Math.sin(this.time * 67.3);
    const shakeY = sh * Math.sin(this.time * 53.1 + 1.3);
    this.euler.set(
      this.pitch + this.recoilPitch + shakeP,
      this.yaw + this.recoilYaw + shakeY,
      -this.lean * LEAN_ROLL + Math.sin(this.bobPhase) * 0.004 * amp,
    );
    this.camera.quaternion.setFromEuler(this.euler);

    const targetFov = (this.baseFov / this.zoom) * (player.sprinting ? 1.06 : 1);
    this.currentFov = damp(this.currentFov, targetFov, 14, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }
}
