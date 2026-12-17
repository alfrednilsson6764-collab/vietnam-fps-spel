import type { Difficulty } from '../core/Settings';
import { type ProjectileDef, WEAPONS } from '../weapons/weaponConfig';

/**
 * Weapons carried by AI soldiers: the North Vietnamese AK-47, SKS, RPD and B40, and (war mode) the
 * American M16, M60 and M79.
 */
export type EnemyWeaponId = 'ak47' | 'sks' | 'rpd' | 'b40' | 'm16' | 'm60' | 'm79';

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
  /** Every n-th round is a tracer (green for NVA, red for US ammunition). */
  tracerEvery: number;
  profile: 'ak' | 'rpd' | 'rifle' | 'mg' | 'launcher' | 'rocket';
  loudness: number;
  /** Launchers fire this projectile instead of a hit-scan round. */
  projectile?: ProjectileDef;
  /** Launchers hold fire at targets closer than this (metres). */
  minRange?: number;
}

/** Bot weapons are tuned against the player's health; against other soldiers hits count for more. */
export const BOT_VS_BOT_DAMAGE = 2.3;

/** Launcher rounds fired by soldiers are a little weaker than the player's (fairness). */
const botProjectile = (p: ProjectileDef | undefined): ProjectileDef => {
  if (!p) throw new Error('EnemyTypes: launcher without projectile');
  return { ...p, blastDamage: p.blastDamage * 0.75, armDistance: Math.min(p.armDistance, 12) };
};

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
  b40: {
    id: 'b40',
    damage: 0,
    rpm: 60,
    burst: [1, 1],
    burstPause: [5, 8.5],
    burstSpread: 0,
    aimError: 1.3,
    magazine: 1,
    reloadTime: 4.5,
    range: 160,
    tracerEvery: 0,
    profile: 'rocket',
    loudness: 1.3,
    projectile: botProjectile(WEAPONS.b40.projectile),
    minRange: 18,
  },
  m16: {
    id: 'm16',
    damage: 13,
    rpm: 750,
    burst: [2, 5],
    burstPause: [0.6, 1.4],
    burstSpread: 0.6,
    aimError: 2.1,
    magazine: 20,
    reloadTime: 2.4,
    range: 230,
    tracerEvery: 0,
    profile: 'rifle',
    loudness: 1,
  },
  m60: {
    id: 'm60',
    damage: 15,
    rpm: 550,
    burst: [5, 12],
    burstPause: [0.9, 1.8],
    burstSpread: 0.45,
    aimError: 2.7,
    magazine: 100,
    reloadTime: 6,
    range: 280,
    tracerEvery: 4,
    profile: 'mg',
    loudness: 1.3,
  },
  m79: {
    id: 'm79',
    damage: 0,
    rpm: 60,
    burst: [1, 1],
    burstPause: [3.2, 5.5],
    burstSpread: 0,
    aimError: 1.6,
    magazine: 1,
    reloadTime: 2.6,
    range: 190,
    tracerEvery: 0,
    profile: 'launcher',
    loudness: 0.9,
    projectile: botProjectile(WEAPONS.m79.projectile),
    minRange: 20,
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

/**
 * Uniform variants: dark clothing with a soft hat, a khaki-green uniform with a pith helmet, or
 * (war mode) American olive drab fatigues with an M1 helmet.
 */
export type UniformKind = 'dark' | 'khaki' | 'us';

export const ENEMY_HEALTH = 100;
/** Damage multipliers of the hit boxes. */
export const HIT_ZONES = { head: 3, torso: 1, legs: 0.7 } as const;
