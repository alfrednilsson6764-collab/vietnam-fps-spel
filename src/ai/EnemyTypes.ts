import type { Difficulty } from '../core/Settings';

/** Enemy weapon ids (fictional units, period-typical small arms). */
export type EnemyWeaponId = 'ak47' | 'sks' | 'rpd';

export interface EnemyWeaponDef {
  id: EnemyWeaponId;
  /** Damage per hit against the player before the difficulty multiplier. */
  damage: number;
  /** Rounds per minute. */
  rpm: number;
  /** Shots per burst (min, max). */
  burst: [number, number];
  /** Pause between bursts in seconds (min, max), before the difficulty multiplier. */
  burstPause: [number, number];
  /** Extra cone half-angle per shot within a burst (degrees). */
  burstSpread: number;
  /** Base aim error (degrees) at the start of an engagement. */
  aimError: number;
  /** Rounds in a magazine (reload when empty). */
  magazine: number;
  reloadTime: number;
  range: number;
  /** Every n-th round is a (green) tracer. */
  tracerEvery: number;
  profile: 'ak' | 'rpd' | 'rifle';
  loudness: number;
}

export const ENEMY_WEAPONS: Record<EnemyWeaponId, EnemyWeaponDef> = {
  ak47: {
    id: 'ak47',
    damage: 13,
    rpm: 600,
    burst: [3, 6],
    burstPause: [0.7, 1.6],
    burstSpread: 0.55,
    aimError: 2.3,
    magazine: 30,
    reloadTime: 2.6,
    range: 220,
    tracerEvery: 5,
    profile: 'ak',
    loudness: 1,
  },
  sks: {
    id: 'sks',
    damage: 19,
    rpm: 160,
    burst: [1, 3],
    burstPause: [0.9, 1.9],
    burstSpread: 0.2,
    aimError: 1.7,
    magazine: 10,
    reloadTime: 3,
    range: 300,
    tracerEvery: 0,
    profile: 'rifle',
    loudness: 1,
  },
  rpd: {
    id: 'rpd',
    damage: 13,
    rpm: 700,
    burst: [6, 14],
    burstPause: [1.0, 2.0],
    burstSpread: 0.4,
    aimError: 2.9,
    magazine: 100,
    reloadTime: 5.5,
    range: 260,
    tracerEvery: 4,
    profile: 'rpd',
    loudness: 1.2,
  },
};

/** Difficulty affects reaction time, aim, damage and how quickly enemies notice the player. */
export interface DifficultyDef {
  /** Seconds between spotting the player and the first shot. */
  reaction: number;
  /** Multiplier on aim error. */
  aim: number;
  /** Multiplier on damage dealt to the player. */
  damage: number;
  /** Multiplier on how fast awareness builds up. */
  perception: number;
  /** Multiplier on pauses between bursts. */
  burstPause: number;
  /** Seconds the aim takes to settle on a target. */
  settle: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyDef> = {
  easy: { reaction: 1.05, aim: 1.55, damage: 0.55, perception: 0.7, burstPause: 1.45, settle: 3.2 },
  normal: { reaction: 0.65, aim: 1.0, damage: 1.0, perception: 1.0, burstPause: 1.0, settle: 2.2 },
  hard: { reaction: 0.38, aim: 0.72, damage: 1.35, perception: 1.3, burstPause: 0.75, settle: 1.4 },
};

/** Uniform variants: dark clothing with a soft hat, or a khaki-green uniform with a pith helmet. */
export type UniformKind = 'dark' | 'khaki';

export const ENEMY_HEALTH = 100;
/** Damage multipliers of the hit boxes. */
export const HIT_ZONES = { head: 3, torso: 1, legs: 0.7 } as const;
