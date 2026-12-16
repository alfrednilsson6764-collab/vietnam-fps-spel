import type { Vector3 } from 'three';
import type { SurfaceType } from './Physics';
import type { SoundProfile, WeaponId } from '../weapons/weaponConfig';

/**
 * Game-wide events. Producers (weapons, player, AI) emit; consumers (audio, AI hearing, HUD) listen.
 * Vectors are snapshots owned by the receiver.
 */
export interface GameEvents {
  shot: { position: Vector3; direction: Vector3; weapon: WeaponId | 'ak47' | 'sks' | 'rpd'; profile: SoundProfile | 'ak' | 'rpd'; loudness: number; byPlayer: boolean };
  impact: { position: Vector3; normal: Vector3; surface: SurfaceType; byPlayer: boolean };
  /** A bullet passing close to the player (for whizz sounds and suppression). */
  nearMiss: { position: Vector3; distance: number };
  explosion: { position: Vector3; radius: number; byPlayer: boolean };
  dryFire: { weapon: WeaponId };
  reload: { weapon: WeaponId; stage: 'start' | 'magOut' | 'magIn' | 'round' | 'end' };
  pump: { weapon: WeaponId };
  weaponSwitch: { weapon: WeaponId };
  fireMode: { weapon: WeaponId; mode: string };
  grenadeThrow: { position: Vector3 };
  bounce: { position: Vector3; speed: number; kind: 'grenade' | 'shell' | 'casing' };
  pickup: { position: Vector3; label: string };
  hitConfirm: { kill: boolean; headshot: boolean };
  footstep: { position: Vector3; surface: SurfaceType; intensity: number; byPlayer: boolean };
  /** An enemy started changing magazines (audible to a nearby player). */
  enemyReload: { position: Vector3; duration: number };
  enemyKilled: { position: Vector3; headshot: boolean; byPlayer: boolean };
  /** The player took damage; `direction` points from the attacker towards the player. */
  playerHit: { amount: number; direction: Vector3; explosive: boolean };
  playerDied: { position: Vector3 };
  /** A new mission objective is active (`index` counts from 0). */
  objective: { index: number; title: string };
  /** The previous objective was completed. */
  objectiveComplete: { index: number; title: string };
  /** A radio message (shown as a subtitle; audio plays a radio squelch). */
  radio: { speaker: string; text: string; duration: number };
  missionComplete: { time: number };
}
