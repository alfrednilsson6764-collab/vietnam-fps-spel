import { Vector3 } from 'three';
import type { Team } from '../combat/Teams';
import { Group, groups, type Physics } from '../core/Physics';
import { clamp } from '../core/math';
import type { Stance } from '../player/PlayerController';

/** What the AI knows about a possible target (the player or, in war mode, another soldier) each frame. */
export interface Combatant {
  readonly position: Vector3;
  readonly eye: Vector3;
  readonly center: Vector3;
  stance: Stance;
  speed: number;
  sprinting: boolean;
  /** Seconds since the player last fired. */
  sinceShot: number;
  alive: boolean;
  team: Team;
  /** Display name (kill feed). */
  name: string;
}

export interface PerceptionWorld {
  sightOcclusion(from: Vector3, to: Vector3): number;
  grassAt(x: number, z: number): number;
}

const SIGHT = groups(Group.ENEMY, Group.WORLD);

/**
 * Vision model: field of view, line of sight against solid geometry, foliage occlusion along the
 * line, concealment in tall grass, stance, movement, muzzle flashes, distance and light.
 */
export class Perception {
  /** Maximum sight distance (metres) in good light. */
  range = 150;
  /** Light multiplier (dusk and rain reduce how well enemies see). */
  light = 1;
  private readonly dir = new Vector3();

  constructor(
    private readonly physics: Physics,
    private readonly world: PerceptionWorld,
  ) {}

  /**
   * How well an observer at `eye`, looking along `lookYaw`, sees the target (0..1). Zero when out of
   * view or behind solid cover.
   */
  visibility(eye: Vector3, lookYaw: number, target: Combatant): number {
    if (!target.alive) return 0;
    const d = this.dir.subVectors(target.eye, eye);
    const dist = d.length();
    const range = this.range * this.light;
    if (dist > range) return 0;
    // Field of view: sharp in the centre, peripheral to the sides, nothing behind (unless very close).
    const angle = Math.abs(Math.atan2(Math.sin(Math.atan2(d.x, d.z) - lookYaw), Math.cos(Math.atan2(d.x, d.z) - lookYaw)));
    let fov = angle < 0.9 ? 1 : angle < 1.75 ? 0.35 : 0;
    if (dist < 4) fov = Math.max(fov, 0.6);
    if (fov === 0) return 0;
    // Line of sight to the head or the body.
    let los = this.physics.lineOfSight(eye, target.eye, SIGHT);
    if (!los) los = this.physics.lineOfSight(eye, target.center, SIGHT);
    if (!los) return 0;
    const occlusion = this.world.sightOcclusion(eye, target.eye);
    let vis = fov * (1 - occlusion);
    // Stance and concealment in tall grass.
    const stance = target.stance === 'stand' ? 1 : target.stance === 'crouch' ? 0.62 : 0.32;
    vis *= stance;
    if (target.stance !== 'stand') {
      const grass = this.world.grassAt(target.position.x, target.position.z);
      vis *= 1 - grass * (target.stance === 'prone' ? 0.85 : 0.55);
    }
    // Movement and muzzle flashes draw the eye.
    const motion = 0.65 + 0.35 * clamp(target.speed / 4, 0, 1) + (target.sprinting ? 0.15 : 0);
    vis *= motion;
    if (target.sinceShot < 1.5) vis = Math.max(vis, 0.85 * fov * (1 - occlusion * 0.5));
    // Distance and light.
    const near = 10;
    const fall = clamp(1 - (dist - near) / (range - near), 0, 1);
    vis *= 0.12 + 0.88 * Math.pow(fall, 1.3);
    return clamp(vis * Math.min(1, this.light + 0.2), 0, 1);
  }

  /** Clear line for a shot (solid geometry only). */
  clearShot(from: Vector3, to: Vector3): boolean {
    return this.physics.lineOfSight(from, to, SIGHT);
  }
}
