import { Vector3 } from 'three';
import { Group, groups, type Physics } from '../core/Physics';
import type { WeaponId } from '../weapons/weaponConfig';
import type { EnemyWeaponId } from '../ai/EnemyTypes';
import type { Team } from './Teams';

export type DamageSource = 'player' | 'enemy' | 'world';

export interface DamageInfo {
  amount: number;
  /** Where the damage was applied (hit point or explosion centre). */
  point: Vector3;
  /** Direction the damage travelled in (from the attacker). */
  direction: Vector3;
  source: DamageSource;
  weapon: WeaponId | EnemyWeaponId | 'explosion' | 'artillery';
  explosive: boolean;
  /** Hit box multiplier that was applied (2.5 for head shots). */
  zoneScale: number;
  /** The attacker's side (war mode: kill feed and no friendly fire). */
  team?: Team;
  /** Where the attacker was (the victim turns towards it). */
  origin?: Vector3;
  /** Name of the attacker for the kill feed. */
  attacker?: string;
}

/** Anything that can take damage: the player and enemies. */
export interface Damageable {
  readonly alive: boolean;
  /** Side of the target; explosions from the same side do not hurt it (except the player's own). */
  readonly team?: Team;
  readonly isPlayer?: boolean;
  /** Centre of mass used for explosion line-of-sight and distance. */
  getCenter(out: Vector3): Vector3;
  applyDamage(info: DamageInfo): void;
}

export const isDamageable = (o: unknown): o is Damageable =>
  typeof o === 'object' && o !== null && typeof (o as Damageable).applyDamage === 'function' && typeof (o as Damageable).getCenter === 'function';

/** Keeps track of damageable actors and resolves explosions against them. */
export class DamageSystem {
  private readonly targets = new Set<Damageable>();
  private readonly center = new Vector3();

  constructor(private readonly physics: Physics) {}

  register(d: Damageable): void {
    this.targets.add(d);
  }

  unregister(d: Damageable): void {
    this.targets.delete(d);
  }

  /**
   * Radial blast damage. Full damage at the centre falling off with distance; solid world geometry
   * between the blast and the target absorbs most of it.
   */
  explosion(
    position: Vector3,
    radius: number,
    maxDamage: number,
    source: DamageSource,
    extra: { team?: Team; origin?: Vector3; attacker?: string; weapon?: DamageInfo['weapon'] } = {},
  ): void {
    const lifted = position.clone().add(new Vector3(0, 0.3, 0));
    for (const t of this.targets) {
      if (!t.alive) continue;
      // No friendly fire, except that the player's own explosives can hurt the player.
      if (extra.team && t.team === extra.team && !(t.isPlayer && source === 'player')) continue;
      t.getCenter(this.center);
      const d = this.center.distanceTo(position);
      if (d > radius) continue;
      const k = 1 - d / radius;
      let amount = maxDamage * (0.15 + 0.85 * k * k);
      if (!this.physics.lineOfSight(lifted, this.center, groups(Group.PROJECTILE, Group.WORLD))) amount *= 0.25;
      const dir = this.center.clone().sub(position);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      t.applyDamage({
        amount,
        point: position.clone(),
        direction: dir.normalize(),
        source,
        weapon: extra.weapon ?? 'explosion',
        explosive: true,
        zoneScale: 1,
        team: extra.team,
        origin: extra.origin,
        attacker: extra.attacker,
      });
    }
  }
}
