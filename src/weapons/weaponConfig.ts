/**
 * Data driven weapon definitions. All gameplay tuning for the player's weapons lives here; the
 * weapon system, view models, HUD and audio read these values.
 *
 * Angles are in degrees, distances in metres, times in seconds.
 */

export type WeaponId = 'm16' | 'm1911' | 'm60' | 'ithaca' | 'm79' | 'grenade';

/** auto = hold trigger, semi = one shot per click, pump/break = manual cycling after every shot. */
export type FireMode = 'auto' | 'semi' | 'pump' | 'single';

export type WeaponKind = 'hitscan' | 'launcher' | 'thrown';

export type CasingType = 'rifle' | 'pistol' | 'shell' | 'mg' | 'none';

export type SoundProfile = 'rifle' | 'pistol' | 'mg' | 'shotgun' | 'launcher' | 'throw';

export interface SpreadDef {
  /** Base cone half-angle from the hip. */
  hip: number;
  /** Base cone half-angle when aiming down the sights. */
  ads: number;
  /** Added at full walking speed (scaled by speed). */
  move: number;
  /** Added while airborne. */
  air: number;
  /** Multipliers for stances. */
  crouch: number;
  prone: number;
  /** Bloom added per shot. */
  perShot: number;
  /** Maximum bloom. */
  maxBloom: number;
  /** Bloom recovery in degrees per second. */
  recovery: number;
}

export interface RecoilDef {
  /** Vertical camera kick per shot. */
  pitch: number;
  /** Random horizontal kick range (+/-). */
  yaw: number;
  /** Constant horizontal drift per shot (negative = left). */
  yawBias: number;
  /** Extra vertical kick per consecutive shot (fraction of `pitch`), up to `maxGrowth`. */
  growth: number;
  maxGrowth: number;
  /** How fast the temporary part of the kick returns (1/s). */
  recovery: number;
  /** View model kick back (m) and up-rotation (rad). */
  kickBack: number;
  kickRot: number;
  /** Camera shake per shot. */
  shake: number;
}

export interface ProjectileDef {
  speed: number;
  gravity: number;
  /** Distance before the 40 mm round arms (closer impacts bounce as duds). */
  armDistance: number;
  /** Fuse time for thrown grenades (0 = impact fused). */
  fuse: number;
  blastRadius: number;
  blastDamage: number;
  /** Bounciness (0..1) for duds and grenades. */
  restitution: number;
}

export interface WeaponDef {
  id: WeaponId;
  /** Display name in the HUD. */
  name: string;
  /** Short description for the HUD. */
  calibre: string;
  /** Number key slot (0 = not selectable, e.g. grenades). */
  slot: number;
  kind: WeaponKind;
  fireModes: FireMode[];
  /** Rounds per minute (cyclic) – for pump/break actions the effective rate. */
  rpm: number;
  /** Damage per bullet/pellet at close range. */
  damage: number;
  pellets: number;
  /** Damage falls off linearly between these distances down to `minDamageScale`. */
  falloffStart: number;
  falloffEnd: number;
  minDamageScale: number;
  /** Maximum hitscan distance. */
  range: number;
  magazine: number;
  /** Ammunition carried at mission start (outside the magazine) and the most that can be carried. */
  reserveStart: number;
  reserveMax: number;
  /** Reload time with rounds left / with an empty magazine. */
  reloadTime: number;
  reloadEmptyTime: number;
  /** For tube magazines: time per inserted round (reload adds one round at a time). */
  reloadPerRound: number;
  spread: SpreadDef;
  /** Extra cone for shotgun pellets around the aim point. */
  pelletSpread: number;
  recoil: RecoilDef;
  /** Field of view divisor when aiming (1.4 = 40 % zoom). */
  adsZoom: number;
  /** Time to raise the sights. */
  adsTime: number;
  /** Movement speed multiplier while carried. */
  moveSpeed: number;
  /** Time to draw / holster the weapon. */
  equipTime: number;
  /** Fraction of rounds that are tracers (every n-th round; 0 = none). */
  tracerEvery: number;
  casing: CasingType;
  /** Muzzle flash size (m) and light intensity. */
  flashSize: number;
  flashLight: number;
  /** How far enemies hear the shot. */
  loudness: number;
  sound: { profile: SoundProfile; volume: number; pitch: number };
  projectile?: ProjectileDef;
}

const spread = (s: Partial<SpreadDef>): SpreadDef => ({
  hip: 2,
  ads: 0.3,
  move: 1.5,
  air: 4,
  crouch: 0.8,
  prone: 0.6,
  perShot: 0.3,
  maxBloom: 3,
  recovery: 6,
  ...s,
});

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  m16: {
    id: 'm16',
    name: 'M16A1',
    calibre: '5,56 mm',
    slot: 1,
    kind: 'hitscan',
    fireModes: ['auto', 'semi'],
    rpm: 750,
    damage: 34,
    pellets: 1,
    falloffStart: 70,
    falloffEnd: 300,
    minDamageScale: 0.7,
    range: 600,
    magazine: 20,
    reserveStart: 140,
    reserveMax: 220,
    reloadTime: 2.2,
    reloadEmptyTime: 2.8,
    reloadPerRound: 0,
    spread: spread({ hip: 2.1, ads: 0.22, move: 1.6, perShot: 0.32, maxBloom: 2.6, recovery: 7 }),
    pelletSpread: 0,
    recoil: { pitch: 0.55, yaw: 0.28, yawBias: 0.05, growth: 0.08, maxGrowth: 0.6, recovery: 9, kickBack: 0.028, kickRot: 0.035, shake: 0.05 },
    adsZoom: 1.45,
    adsTime: 0.2,
    moveSpeed: 1,
    equipTime: 0.5,
    tracerEvery: 0,
    casing: 'rifle',
    flashSize: 0.28,
    flashLight: 6,
    loudness: 280,
    sound: { profile: 'rifle', volume: 1, pitch: 1 },
  },
  m1911: {
    id: 'm1911',
    name: 'M1911A1',
    calibre: '.45 ACP',
    slot: 2,
    kind: 'hitscan',
    fireModes: ['semi'],
    rpm: 420,
    damage: 30,
    pellets: 1,
    falloffStart: 20,
    falloffEnd: 60,
    minDamageScale: 0.6,
    range: 150,
    magazine: 7,
    reserveStart: 35,
    reserveMax: 56,
    reloadTime: 1.6,
    reloadEmptyTime: 2.0,
    reloadPerRound: 0,
    spread: spread({ hip: 2.2, ads: 0.45, move: 1.2, perShot: 0.6, maxBloom: 2.5, recovery: 8 }),
    pelletSpread: 0,
    recoil: { pitch: 1.5, yaw: 0.4, yawBias: 0.1, growth: 0, maxGrowth: 0, recovery: 11, kickBack: 0.03, kickRot: 0.16, shake: 0.06 },
    adsZoom: 1.2,
    adsTime: 0.15,
    moveSpeed: 1.04,
    equipTime: 0.35,
    tracerEvery: 0,
    casing: 'pistol',
    flashSize: 0.18,
    flashLight: 4,
    loudness: 180,
    sound: { profile: 'pistol', volume: 0.9, pitch: 1 },
  },
  m60: {
    id: 'm60',
    name: 'M60',
    calibre: '7,62 mm',
    slot: 3,
    kind: 'hitscan',
    fireModes: ['auto'],
    rpm: 550,
    damage: 46,
    pellets: 1,
    falloffStart: 120,
    falloffEnd: 450,
    minDamageScale: 0.75,
    range: 800,
    magazine: 100,
    reserveStart: 200,
    reserveMax: 300,
    reloadTime: 5.4,
    reloadEmptyTime: 5.8,
    reloadPerRound: 0,
    spread: spread({ hip: 3.6, ads: 0.7, move: 2.8, crouch: 0.75, prone: 0.35, perShot: 0.22, maxBloom: 3.2, recovery: 4.5 }),
    pelletSpread: 0,
    recoil: { pitch: 0.75, yaw: 0.45, yawBias: -0.06, growth: 0.05, maxGrowth: 0.5, recovery: 7, kickBack: 0.035, kickRot: 0.03, shake: 0.09 },
    adsZoom: 1.3,
    adsTime: 0.38,
    moveSpeed: 0.85,
    equipTime: 0.9,
    tracerEvery: 4,
    casing: 'mg',
    flashSize: 0.38,
    flashLight: 8,
    loudness: 330,
    sound: { profile: 'mg', volume: 1.1, pitch: 0.85 },
  },
  ithaca: {
    id: 'ithaca',
    name: 'Ithaca 37',
    calibre: '12 gauge',
    slot: 4,
    kind: 'hitscan',
    fireModes: ['pump'],
    rpm: 75,
    damage: 15,
    pellets: 9,
    falloffStart: 8,
    falloffEnd: 35,
    minDamageScale: 0.25,
    range: 90,
    magazine: 5,
    reserveStart: 30,
    reserveMax: 40,
    reloadTime: 0.45,
    reloadEmptyTime: 0.45,
    reloadPerRound: 0.55,
    spread: spread({ hip: 1.2, ads: 0.6, move: 1, perShot: 0, maxBloom: 0, recovery: 10 }),
    pelletSpread: 3.6,
    recoil: { pitch: 3.2, yaw: 0.8, yawBias: 0, growth: 0, maxGrowth: 0, recovery: 7, kickBack: 0.07, kickRot: 0.12, shake: 0.2 },
    adsZoom: 1.15,
    adsTime: 0.22,
    moveSpeed: 0.98,
    equipTime: 0.6,
    tracerEvery: 0,
    casing: 'shell',
    flashSize: 0.42,
    flashLight: 9,
    loudness: 260,
    sound: { profile: 'shotgun', volume: 1.15, pitch: 1 },
  },
  m79: {
    id: 'm79',
    name: 'M79',
    calibre: '40 mm',
    slot: 5,
    kind: 'launcher',
    fireModes: ['single'],
    rpm: 30,
    damage: 0,
    pellets: 1,
    falloffStart: 0,
    falloffEnd: 0,
    minDamageScale: 1,
    range: 400,
    magazine: 1,
    reserveStart: 10,
    reserveMax: 14,
    reloadTime: 2.4,
    reloadEmptyTime: 2.4,
    reloadPerRound: 0,
    spread: spread({ hip: 1.2, ads: 0.3, move: 1, perShot: 0, maxBloom: 0 }),
    pelletSpread: 0,
    recoil: { pitch: 3.5, yaw: 0.6, yawBias: 0, growth: 0, maxGrowth: 0, recovery: 6, kickBack: 0.08, kickRot: 0.14, shake: 0.22 },
    adsZoom: 1.25,
    adsTime: 0.3,
    moveSpeed: 0.97,
    equipTime: 0.6,
    tracerEvery: 0,
    casing: 'none',
    flashSize: 0.25,
    flashLight: 3,
    loudness: 160,
    sound: { profile: 'launcher', volume: 0.9, pitch: 1 },
    projectile: { speed: 76, gravity: 9.81, armDistance: 18, fuse: 0, blastRadius: 7, blastDamage: 170, restitution: 0.3 },
  },
  grenade: {
    id: 'grenade',
    name: 'M26-handgranat',
    calibre: 'splitter',
    slot: 0,
    kind: 'thrown',
    fireModes: ['single'],
    rpm: 60,
    damage: 0,
    pellets: 1,
    falloffStart: 0,
    falloffEnd: 0,
    minDamageScale: 1,
    range: 60,
    magazine: 1,
    reserveStart: 3,
    reserveMax: 5,
    reloadTime: 0,
    reloadEmptyTime: 0,
    reloadPerRound: 0,
    spread: spread({}),
    pelletSpread: 0,
    recoil: { pitch: 0, yaw: 0, yawBias: 0, growth: 0, maxGrowth: 0, recovery: 8, kickBack: 0, kickRot: 0, shake: 0 },
    adsZoom: 1,
    adsTime: 0.2,
    moveSpeed: 1,
    equipTime: 0.3,
    tracerEvery: 0,
    casing: 'none',
    flashSize: 0,
    flashLight: 0,
    loudness: 40,
    sound: { profile: 'throw', volume: 0.6, pitch: 1 },
    projectile: { speed: 17, gravity: 9.81, armDistance: 0, fuse: 4.2, blastRadius: 9, blastDamage: 190, restitution: 0.38 },
  },
};

/** Weapons selectable with the number keys, in slot order. */
export const SLOT_WEAPONS: WeaponId[] = (Object.values(WEAPONS) as WeaponDef[])
  .filter((w) => w.slot > 0)
  .sort((a, b) => a.slot - b.slot)
  .map((w) => w.id);

/** Ammunition contents of one ammo crate. */
export const AMMO_CRATE: Partial<Record<WeaponId, number>> = {
  m16: 60,
  m1911: 14,
  m60: 100,
  ithaca: 10,
  m79: 4,
  grenade: 2,
};
