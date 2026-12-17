import { Vector3 } from 'three';
import type { Team } from '../combat/Teams';
import type { Enemy } from './Enemy';

/**
 * A group of enemies sharing what they know: the last known player position, when contact was made,
 * and who (if anyone) is flanking. Spotting the player alerts the others after a short shout delay.
 */
export class Squad {
  readonly members: Enemy[] = [];
  readonly lastKnown = new Vector3();
  known = false;
  /** Game time when a member last saw the player. */
  lastContact = -Infinity;
  /** Game time when the current engagement started. */
  contactStart = -Infinity;
  flanker: Enemy | null = null;
  /** Game time when the next flank may be ordered. */
  nextFlank = 0;
  /** War mode: the capture point this squad was sent to (null = none). */
  objective: string | null = null;
  private alertAt = Infinity;
  private readonly alertPos = new Vector3();

  constructor(
    readonly name: string,
    readonly team: Team = 'nva',
  ) {}

  get aliveCount(): number {
    let n = 0;
    for (const m of this.members) if (m.alive) n++;
    return n;
  }

  /** A member sees the player at `pos`. */
  reportSighting(time: number, pos: Vector3): void {
    if (time - this.lastContact > 20) this.contactStart = time;
    this.lastContact = time;
    this.lastKnown.copy(pos);
    this.known = true;
    if (this.alertAt === Infinity) {
      this.alertAt = time + 0.6 + Math.random() * 0.6;
      this.alertPos.copy(pos);
    }
  }

  /** A member heard or suspects something at `pos` (no sighting). */
  reportNoise(time: number, pos: Vector3): void {
    if (!this.known || time - this.lastContact > 10) {
      this.lastKnown.copy(pos);
      this.known = true;
    }
  }

  /** Delivers pending shouts; returns the alert position once when it is due. */
  pollAlert(time: number): Vector3 | null {
    if (time < this.alertAt) return null;
    this.alertAt = Infinity;
    return this.alertPos;
  }

  /** Engaged: contact within the last `window` seconds. */
  inContact(time: number, window = 12): boolean {
    return time - this.lastContact < window;
  }
}
