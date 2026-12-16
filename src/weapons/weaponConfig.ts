/**
 * Data driven weapon definitions. All gameplay tuning for the player's weapons lives here; the
 * weapon system, view models, HUD and audio read these values.
 *
 * Angles are in degrees, distances in metres, times in seconds.
 */

export type WeaponId =
  | 'm16'
  | 'm1911'
  | 'm60'
  | 'ithaca'
  | 'm79'
  | 'grenade'
  | 'ak47'
  | 'type54'
  | 'rpd'
  | 'sks'
  | 'b40'
  | 'stick';

/** The two sides: the US Army and the North Vietnamese Army. */
export type Faction = 'us' | 'nva';

/** auto = hold trigger, semi = one shot per click, pump/break = manual cycling after every shot. */
export type FireMode = 'auto' | 'semi' | 'pump' | 'single';

export type WeaponKind = 'hitscan' | 'launcher' | 'thrown';

export type CasingType = 'rifle' | 'pistol' | 'shell' | 'mg' | 'none';

export type SoundProfile = 'rifle' | 'pistol' | 'mg' | 'shotgun' | 'launcher' | 'throw' | 'ak' | 'rpd' | 'rocket';

/** gl = 40 mm grenade, rocket = B40 rocket, frag/stick = hand grenades. */
export type ProjectileKind = 'gl' | 'rocket' | 'frag' | 'stick';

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
  kind: ProjectileKind;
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
  faction: Faction;
  /** Display name in the HUD. */
  name: string;
  /** Short description for the HUD. */
  calibre: string;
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
  /** Size of bullet impact effects. */
  impactScale: number;
  /** Reload progress (0..1) at which the magazine comes out and goes in (for sounds). */
  reloadMarks: [number, number];
  /** A visible slide / bolt carrier cycles with every shot. */
  boltCycle: boolean;
  /** The slide / bolt stays open on an empty magazine. */
  lockOpen: boolean;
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
    faction: 'us',
    name: 'M16A1',
    calibre: '5,56 mm',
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
    impactScale: 1,
    reloadMarks: [0.22, 0.66],
    boltCycle: false,
    lockOpen: false,
  },
  m1911: {
    id: 'm1911',
    faction: 'us',
    name: 'M1911A1',
    calibre: '.45 ACP',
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
    impactScale: 0.85,
    reloadMarks: [0.22, 0.66],
    boltCycle: true,
    lockOpen: true,
  },
  m60: {
    id: 'm60',
    faction: 'us',
    name: 'M60',
    calibre: '7,62 mm',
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
    impactScale: 1.25,
    reloadMarks: [0.2, 0.62],
    boltCycle: false,
    lockOpen: false,
  },
  ithaca: {
    id: 'ithaca',
    faction: 'us',
    name: 'Ithaca 37',
    calibre: '12 gauge',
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
    impactScale: 0.55,
    reloadMarks: [0.22, 0.66],
    boltCycle: false,
    lockOpen: false,
  },
  m79: {
    id: 'm79',
    faction: 'us',
    name: 'M79',
    calibre: '40 mm',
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
    projectile: { kind: 'gl', speed: 76, gravity: 9.81, armDistance: 18, fuse: 0, blastRadius: 7, blastDamage: 170, restitution: 0.3 },
    impactScale: 1,
    reloadMarks: [0.25, 0.62],
    boltCycle: false,
    lockOpen: false,
  },
  grenade: {
    id: 'grenade',
    faction: 'us',
    name: 'M26-handgranat',
    calibre: 'splitter',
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
    projectile: { kind: 'frag', speed: 17, gravity: 9.81, armDistance: 0, fuse: 4.2, blastRadius: 9, blastDamage: 190, restitution: 0.38 },
    impactScale: 1,
    reloadMarks: [0.22, 0.66],
    boltCycle: false,
    lockOpen: false,
  },
  ak47: {
    id: 'ak47',
    faction: 'nva',
    name: 'AK-47 (Typ 56)',
    calibre: '7,62×39 mm',
    kind: 'hitscan',
    fireModes: ['auto', 'semi'],
    rpm: 600,
    damage: 37,
    pellets: 1,
    falloffStart: 60,
    falloffEnd: 260,
    minDamageScale: 0.7,
    range: 550,
    magazine: 30,
    reserveStart: 150,
    reserveMax: 240,
    reloadTime: 2.4,
    reloadEmptyTime: 3.0,
    reloadPerRound: 0,
    spread: spread({ hip: 2.4, ads: 0.3, move: 1.7, perShot: 0.38, maxBloom: 3, recovery: 6.5 }),
    pelletSpread: 0,
    recoil: { pitch: 0.72, yaw: 0.36, yawBias: 0.09, growth: 0.09, maxGrowth: 0.7, recovery: 8, kickBack: 0.032, kickRot: 0.04, shake: 0.06 },
    adsZoom: 1.35,
    adsTime: 0.22,
    moveSpeed: 1,
    equipTime: 0.5,
    tracerEvery: 0,
    casing: 'rifle',
    flashSize: 0.32,
    flashLight: 6,
    loudness: 290,
    sound: { profile: 'ak', volume: 1, pitch: 1 },
    impactScale: 1.05,
    reloadMarks: [0.22, 0.66],
    boltCycle: true,
    lockOpen: false,
  },
  type54: {
    id: 'type54',
    faction: 'nva',
    name: 'Typ 54',
    calibre: '7,62×25 mm',
    kind: 'hitscan',
    fireModes: ['semi'],
    rpm: 450,
    damage: 27,
    pellets: 1,
    falloffStart: 22,
    falloffEnd: 70,
    minDamageScale: 0.6,
    range: 160,
    magazine: 8,
    reserveStart: 40,
    reserveMax: 64,
    reloadTime: 1.5,
    reloadEmptyTime: 1.9,
    reloadPerRound: 0,
    spread: spread({ hip: 2.2, ads: 0.42, move: 1.2, perShot: 0.55, maxBloom: 2.4, recovery: 8 }),
    pelletSpread: 0,
    recoil: { pitch: 1.3, yaw: 0.35, yawBias: 0.08, growth: 0, maxGrowth: 0, recovery: 11, kickBack: 0.028, kickRot: 0.14, shake: 0.05 },
    adsZoom: 1.2,
    adsTime: 0.15,
    moveSpeed: 1.04,
    equipTime: 0.35,
    tracerEvery: 0,
    casing: 'pistol',
    flashSize: 0.2,
    flashLight: 4,
    loudness: 190,
    sound: { profile: 'pistol', volume: 0.9, pitch: 1.12 },
    impactScale: 0.8,
    reloadMarks: [0.22, 0.66],
    boltCycle: true,
    lockOpen: true,
  },
  rpd: {
    id: 'rpd',
    faction: 'nva',
    name: 'RPD',
    calibre: '7,62×39 mm',
    kind: 'hitscan',
    fireModes: ['auto'],
    rpm: 700,
    damage: 37,
    pellets: 1,
    falloffStart: 90,
    falloffEnd: 320,
    minDamageScale: 0.72,
    range: 650,
    magazine: 100,
    reserveStart: 100,
    reserveMax: 200,
    reloadTime: 5.8,
    reloadEmptyTime: 6.2,
    reloadPerRound: 0,
    spread: spread({ hip: 3.4, ads: 0.6, move: 2.6, crouch: 0.75, prone: 0.4, perShot: 0.24, maxBloom: 3.2, recovery: 4.8 }),
    pelletSpread: 0,
    recoil: { pitch: 0.62, yaw: 0.42, yawBias: 0.05, growth: 0.05, maxGrowth: 0.5, recovery: 7.5, kickBack: 0.03, kickRot: 0.028, shake: 0.07 },
    adsZoom: 1.3,
    adsTime: 0.34,
    moveSpeed: 0.88,
    equipTime: 0.8,
    tracerEvery: 5,
    casing: 'rifle',
    flashSize: 0.34,
    flashLight: 7,
    loudness: 310,
    sound: { profile: 'rpd', volume: 1.05, pitch: 1 },
    impactScale: 1.05,
    reloadMarks: [0.2, 0.62],
    boltCycle: false,
    lockOpen: false,
  },
  sks: {
    id: 'sks',
    faction: 'nva',
    name: 'SKS (Typ 56)',
    calibre: '7,62×39 mm',
    kind: 'hitscan',
    fireModes: ['semi'],
    rpm: 320,
    damage: 52,
    pellets: 1,
    falloffStart: 140,
    falloffEnd: 450,
    minDamageScale: 0.75,
    range: 800,
    magazine: 10,
    reserveStart: 70,
    reserveMax: 110,
    reloadTime: 2.7,
    reloadEmptyTime: 2.7,
    reloadPerRound: 0,
    spread: spread({ hip: 1.9, ads: 0.1, move: 1.5, perShot: 0.5, maxBloom: 2, recovery: 8 }),
    pelletSpread: 0,
    recoil: { pitch: 1.15, yaw: 0.3, yawBias: 0.04, growth: 0, maxGrowth: 0, recovery: 9, kickBack: 0.04, kickRot: 0.06, shake: 0.07 },
    adsZoom: 1.65,
    adsTime: 0.24,
    moveSpeed: 0.99,
    equipTime: 0.55,
    tracerEvery: 0,
    casing: 'rifle',
    flashSize: 0.26,
    flashLight: 5,
    loudness: 280,
    sound: { profile: 'rifle', volume: 1, pitch: 0.9 },
    impactScale: 1.1,
    reloadMarks: [0.3, 0.62],
    boltCycle: true,
    lockOpen: true,
  },
  b40: {
    id: 'b40',
    faction: 'nva',
    name: 'B40 (RPG-2)',
    calibre: '40 mm raket',
    kind: 'launcher',
    fireModes: ['single'],
    rpm: 20,
    damage: 0,
    pellets: 1,
    falloffStart: 0,
    falloffEnd: 0,
    minDamageScale: 1,
    range: 300,
    magazine: 1,
    reserveStart: 4,
    reserveMax: 6,
    reloadTime: 3.2,
    reloadEmptyTime: 3.2,
    reloadPerRound: 0,
    spread: spread({ hip: 1.8, ads: 0.35, move: 1.4, perShot: 0, maxBloom: 0 }),
    pelletSpread: 0,
    recoil: { pitch: 2.2, yaw: 0.5, yawBias: 0, growth: 0, maxGrowth: 0, recovery: 5, kickBack: 0.05, kickRot: 0.06, shake: 0.3 },
    adsZoom: 1.3,
    adsTime: 0.32,
    moveSpeed: 0.92,
    equipTime: 0.7,
    tracerEvery: 0,
    casing: 'none',
    flashSize: 0.55,
    flashLight: 9,
    loudness: 240,
    sound: { profile: 'rocket', volume: 1, pitch: 1 },
    impactScale: 1,
    reloadMarks: [0.3, 0.7],
    boltCycle: false,
    lockOpen: false,
    projectile: { kind: 'rocket', speed: 84, gravity: 2.2, armDistance: 6, fuse: 0, blastRadius: 8, blastDamage: 220, restitution: 0.15 },
  },
  stick: {
    id: 'stick',
    faction: 'nva',
    name: 'Typ 67-stavgranat',
    calibre: 'splitter',
    kind: 'thrown',
    fireModes: ['single'],
    rpm: 60,
    damage: 0,
    pellets: 1,
    falloffStart: 0,
    falloffEnd: 0,
    minDamageScale: 1,
    range: 70,
    magazine: 1,
    reserveStart: 4,
    reserveMax: 6,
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
    impactScale: 1,
    reloadMarks: [0.22, 0.66],
    boltCycle: false,
    lockOpen: false,
    projectile: { kind: 'stick', speed: 19, gravity: 9.81, armDistance: 0, fuse: 3.8, blastRadius: 7.5, blastDamage: 175, restitution: 0.3 },
  },
};

export interface Loadout {
  /** Weapons on the number keys 1-5, in order. */
  slots: WeaponId[];
  /** Hand grenade thrown with G. */
  grenade: WeaponId;
}

/**
 * What each side carries. The US soldier has more firepower (the M60 with a big ammunition load, the
 * M79 with plenty of 40 mm rounds, a shotgun); the NVA soldier gets the robust AK, a precise SKS,
 * the lighter RPD with less ammunition, a few B40 rockets and more hand grenades.
 */
export const LOADOUTS: Record<Faction, Loadout> = {
  us: { slots: ['m16', 'm1911', 'm60', 'ithaca', 'm79'], grenade: 'grenade' },
  nva: { slots: ['ak47', 'type54', 'rpd', 'sks', 'b40'], grenade: 'stick' },
};

/** Every weapon id (all of them have first-person models). */
export const ALL_WEAPONS = Object.keys(WEAPONS) as WeaponId[];

/** Ammunition contents of one ammo crate (only the carried weapons are topped up). */
export const AMMO_CRATE: Partial<Record<WeaponId, number>> = {
  m16: 60,
  m1911: 14,
  m60: 100,
  ithaca: 10,
  m79: 4,
  grenade: 2,
  ak47: 60,
  type54: 16,
  rpd: 100,
  sks: 30,
  b40: 2,
  stick: 2,
};
