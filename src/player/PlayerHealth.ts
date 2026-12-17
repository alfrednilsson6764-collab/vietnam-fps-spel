import type { Vector3 } from 'three';
import type { DamageInfo, Damageable } from '../combat/Damage';
import type { Team } from '../combat/Teams';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { PlayerController } from './PlayerController';

/** Seconds without damage before health starts to regenerate. */
const REGEN_DELAY = 5;
/** Health points per second while regenerating (slow). */
const REGEN_RATE = 6;

/** The player's health: damage from enemies and explosions, slow regeneration, death. */
export class PlayerHealth implements Damageable {
  readonly max = 100;
  health = 100;
  alive = true;
  /** Seconds since the last damage. */
  sinceDamage = 99;
  /** Multiplier on explosion damage to the player (own grenades are dangerous, not instantly lethal at the edge). */
  explosiveScale = 1;
  invulnerable = false;
  /** The player's side (war mode can make the player North Vietnamese). */
  team: Team = 'us';
  readonly isPlayer = true;
  /** The last damage that hit the player (war mode: who killed you). */
  lastHit: DamageInfo | null = null;

  constructor(
    private readonly player: PlayerController,
    private readonly events: EventBus<GameEvents>,
  ) {}

  getCenter(out: Vector3): Vector3 {
    return out.copy(this.player.position).setY(this.player.position.y + this.player.shape.height * 0.5);
  }

  applyDamage(info: DamageInfo): void {
    if (!this.alive || this.invulnerable) return;
    const amount = info.amount * (info.explosive ? this.explosiveScale : 1);
    this.lastHit = info;
    this.health = Math.max(0, this.health - amount);
    this.sinceDamage = 0;
    this.events.emit('playerHit', { amount, direction: info.direction.clone(), explosive: info.explosive });
    if (this.health <= 0) {
      this.alive = false;
      this.events.emit('playerDied', { position: this.player.position.clone() });
    }
  }

  update(dt: number): void {
    if (!this.alive) return;
    this.sinceDamage += dt;
    if (this.sinceDamage > REGEN_DELAY && this.health < this.max) {
      // Regeneration ramps in gently.
      const ramp = Math.min(1, (this.sinceDamage - REGEN_DELAY) / 2);
      this.health = Math.min(this.max, this.health + REGEN_RATE * ramp * dt);
    }
  }

  reset(): void {
    this.health = this.max;
    this.alive = true;
    this.sinceDamage = 99;
  }
}
