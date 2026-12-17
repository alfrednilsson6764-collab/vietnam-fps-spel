import { Color, Vector3 } from 'three';
import type { Team } from '../combat/Teams';
import { Random } from '../core/Random';
import { POI, type P2 } from '../world/Layout';
import type { Fortification, Village } from '../world/Village';
import type { EnemyRole, EnemySpawn } from './Enemy';
import type { Appearance } from './EnemyRenderer';
import type { EnemyWeaponId, UniformKind } from './EnemyTypes';

export interface SquadSpawn {
  name: string;
  /** Mission area the squad belongs to (used by the mission flow). */
  zone: 'jungle' | 'river' | 'paddies' | 'village' | 'extraction';
  members: EnemySpawn[];
  /** Side (default: from the first member, else North Vietnamese). */
  team?: Team;
}

export interface SpawnWorld {
  heightAt(x: number, z: number): number;
  grassAt(x: number, z: number): number;
  village: Village;
}

const rng = new Random(1968 * 3);

/** American skin tones and hair colours (war mode). */
const US_SKIN: [number, number, number][] = [
  [0.86, 0.66, 0.53],
  [0.8, 0.6, 0.46],
  [0.68, 0.48, 0.34],
  [0.46, 0.31, 0.21],
  [0.34, 0.23, 0.16],
];
const US_HAIR: [number, number, number][] = [
  [0.05, 0.04, 0.03],
  [0.16, 0.1, 0.05],
  [0.32, 0.22, 0.12],
  [0.5, 0.4, 0.22],
];

/** A soldier's look for a uniform kind and weapon (varied per call). */
export function soldierLook(kind: UniformKind, weapon: EnemyWeaponId): Appearance {
  return appearance(kind, weapon);
}

function appearance(kind: UniformKind, weapon: EnemyWeaponId): Appearance {
  const j = (c: number, a: number): number => c * (1 + rng.range(-a, a));
  if (kind === 'us') {
    const tone = US_SKIN[rng.int(0, US_SKIN.length - 1)] as [number, number, number];
    const hair = US_HAIR[rng.int(0, US_HAIR.length - 1)] as [number, number, number];
    const v = rng.range(0.88, 1.12);
    return {
      // OG-107 jungle fatigues, M1956 webbing and a helmet with a cloth cover.
      uniform: new Color(0.15 * v, 0.17 * v, 0.1 * v),
      trousers: new Color(0.14 * v, 0.16 * v, 0.095 * v),
      skin: new Color(j(tone[0], 0.04), j(tone[1], 0.04), j(tone[2], 0.04)),
      gear: new Color(j(0.24, 0.08), j(0.23, 0.08), j(0.15, 0.08)),
      hat: 'helmet',
      hatColor: new Color(j(0.19, 0.08), j(0.21, 0.08), j(0.12, 0.08)),
      hair: new Color(...hair),
      weapon,
    };
  }
  const skin = new Color(j(0.8, 0.06), j(0.62, 0.06), j(0.47, 0.06));
  if (kind === 'dark') {
    const v = rng.range(0.85, 1.25);
    const shirt = new Color(0.066 * v, 0.06 * v, 0.054 * v);
    const hatRoll = rng.next();
    return {
      uniform: shirt,
      trousers: new Color(0.06 * v, 0.055 * v, 0.05 * v),
      skin,
      gear: new Color(j(0.3, 0.1), j(0.27, 0.1), j(0.18, 0.1)),
      hat: hatRoll < 0.65 ? 'soft' : 'none',
      hatColor: hatRoll < 0.35 ? new Color(0.2, 0.21, 0.13) : new Color(0.08, 0.08, 0.08),
      weapon,
    };
  }
  const shade = rng.range(0.9, 1.1);
  return {
    uniform: new Color(0.27 * shade, 0.28 * shade, 0.17 * shade),
    trousers: new Color(0.24 * shade, 0.25 * shade, 0.15 * shade),
    skin,
    gear: new Color(j(0.32, 0.08), j(0.3, 0.08), j(0.2, 0.08)),
    hat: 'pith',
    hatColor: new Color(0.3 * shade, 0.32 * shade, 0.2 * shade),
    weapon,
  };
}

/**
 * Places the enemy squads along the mission route: a patrol, an ambush and lookouts in the jungle,
 * a bunker and riflemen at the river crossing, defenders at the rice paddies and a garrison in the
 * village. The extraction zone starts empty (counter-attacks are spawned by the mission).
 */
export function createSquadSpawns(w: SpawnWorld): SquadSpawn[] {
  const squads: SquadSpawn[] = [];
  const at = (x: number, z: number): Vector3 => new Vector3(x, w.heightAt(x, z), z);
  const yawTo = (from: P2, to: P2): number => Math.atan2(to.x - from.x, to.z - from.z);
  const member = (p: Vector3, facing: number, role: EnemyRole, kind: UniformKind, weapon: EnemyWeaponId, extra: Partial<EnemySpawn> = {}): EnemySpawn => ({
    position: p,
    facing,
    role,
    look: appearance(kind, weapon),
    ...extra,
  });
  const routeOffset = (route: P2[], side: number): Vector3[] => route.map((p) => at(p.x + side * 1.6, p.z + side * 1.2));

  // --- Jungle between the LZ and the river ---------------------------------------------------
  const patrolRoute: P2[] = [
    { x: -228, z: 238 },
    { x: -190, z: 220 },
    { x: -158, z: 212 },
    { x: -128, z: 190 },
    { x: -158, z: 212 },
    { x: -190, z: 220 },
  ];
  squads.push({
    name: 'Patrull Djungel',
    zone: 'jungle',
    members: [0, 1, 2].map((i) =>
      member(at(-158 + i * 3, 212 - i * 2), yawTo(patrolRoute[2] as P2, patrolRoute[3] as P2), 'patrol', 'dark', i === 1 ? 'sks' : 'ak47', {
        route: routeOffset(patrolRoute, i - 1),
      }),
    ),
  });
  // Ambush in the tall grass beside the trail, watching the way from the LZ.
  const ambushSpots = findGrass(w, { x: -205, z: 240 }, 22, 3, { x: -230, z: 240 });
  squads.push({
    name: 'Bakhåll',
    zone: 'jungle',
    members: ambushSpots.map((p, i) => member(at(p.x, p.z), yawTo(p, { x: -250, z: 265 }), 'ambush', 'dark', i === 0 ? 'sks' : 'ak47')),
  });
  squads.push({
    name: 'Utkik Vadstället',
    zone: 'jungle',
    members: [
      member(at(-92, 152), yawTo({ x: -92, z: 152 }, { x: -150, z: 200 }), 'guard', 'dark', 'ak47'),
      member(at(-86, 146), yawTo({ x: -86, z: 146 }, { x: -140, z: 205 }), 'guard', 'dark', 'sks'),
    ],
  });

  // --- River crossing ------------------------------------------------------------------------
  const v = w.village;
  const riverBunker = nearestFort(v.fortifications, 'bunker', { x: 24, z: 100 });
  const ford: P2 = POI.riverCrossing;
  const riverMembers: EnemySpawn[] = [];
  if (riverBunker) riverMembers.push(bunkerGunner(riverBunker, 'khaki', 'rpd'));
  for (const wall of [
    { x: 9, z: 115 },
    { x: 30, z: 120 },
  ]) {
    const c = coverBehind(v, wall, ford);
    if (c) riverMembers.push(member(c, yawTo(c, ford), 'guard', 'khaki', 'ak47'));
  }
  squads.push({ name: 'Flodbunkern', zone: 'river', members: riverMembers });
  const bankRoute: P2[] = [
    { x: 14, z: 128 },
    { x: 30, z: 96 },
    { x: 48, z: 84 },
    { x: 30, z: 96 },
  ];
  squads.push({
    name: 'Patrull Flodbanken',
    zone: 'river',
    members: [0, 1].map((i) => member(at(30 + i * 2, 96 - i * 2), 0, 'patrol', 'khaki', 'ak47', { route: routeOffset(bankRoute, i === 0 ? -0.5 : 0.5) })),
  });

  // --- Rice paddies --------------------------------------------------------------------------
  const paddyBunker = nearestFort(v.fortifications, 'bunker', { x: 205, z: 22 });
  const paddyMembers: EnemySpawn[] = [];
  if (paddyBunker) paddyMembers.push(bunkerGunner(paddyBunker, 'khaki', 'rpd'));
  const approach: P2 = { x: 150, z: 70 };
  const sand = coverBehind(v, { x: 190, z: 40 }, approach);
  if (sand) {
    paddyMembers.push(member(sand, yawTo(sand, approach), 'guard', 'khaki', 'ak47'));
    const s2 = sand.clone().add(new Vector3(2.2, 0, -1.2));
    s2.y = w.heightAt(s2.x, s2.z);
    paddyMembers.push(member(s2, yawTo(s2, approach), 'guard', 'khaki', 'sks'));
  }
  squads.push({ name: 'Risfälten Bunker', zone: 'paddies', members: paddyMembers });
  const dikeRoute: P2[] = [
    { x: 70, z: 92 },
    { x: 118, z: 74 },
    { x: 168, z: 52 },
    { x: 118, z: 74 },
  ];
  squads.push({
    name: 'Patrull Risfälten',
    zone: 'paddies',
    members: [0, 1, 2].map((i) => member(at(118 + i * 2.5, 74 - i), 0, 'patrol', i === 2 ? 'khaki' : 'dark', 'ak47', { route: routeOffset(dikeRoute, i - 1) })),
  });
  const treeline = findGrass(w, { x: 152, z: 100 }, 26, 2, { x: 120, z: 72 });
  squads.push({
    name: 'Trädlinjen',
    zone: 'paddies',
    members: treeline.map((p) => member(at(p.x, p.z), yawTo(p, { x: 110, z: 80 }), 'ambush', 'dark', 'ak47')),
  });

  // --- Village -------------------------------------------------------------------------------
  const c = POI.village;
  const garrison: EnemySpawn[] = [];
  const tower = v.fortifications.find((f) => f.kind === 'tower');
  if (tower) garrison.push(member(tower.post.clone(), Math.atan2(tower.facing.x, tower.facing.z), 'garrison', 'khaki', 'sks'));
  const villageBunkers = v.fortifications.filter((f) => f.kind === 'bunker' && Math.hypot(f.position.x - c.x, f.position.z - c.z) < 70);
  villageBunkers.forEach((f, i) => garrison.push(bunkerGunner(f, i === 0 ? 'khaki' : 'dark', i === 0 ? 'rpd' : 'ak47')));
  squads.push({ name: 'Byns försvar', zone: 'village', members: garrison });

  const huts = v.fortifications.filter((f) => f.kind === 'hut');
  const doorways = huts
    .map((f) => ({ f, d: Math.hypot(f.position.x - 235, f.position.z + 90) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map(({ f }) => member(f.post.clone(), Math.atan2(f.facing.x, f.facing.z), 'garrison', 'dark', 'ak47'));
  squads.push({ name: 'Hyddorna', zone: 'village', members: doorways });

  const yard: P2[] = [
    { x: c.x - 14, z: c.z + 14 },
    { x: c.x + 14, z: c.z + 16 },
    { x: c.x + 18, z: c.z - 10 },
    { x: c.x - 10, z: c.z - 18 },
  ];
  squads.push({
    name: 'Patrull Byn',
    zone: 'village',
    members: [0, 1].map((i) => member(at(yard[0]!.x + i * 2, yard[0]!.z), 0, 'patrol', i === 0 ? 'khaki' : 'dark', 'ak47', { route: routeOffset(yard, i === 0 ? -0.6 : 0.6) })),
  });
  const southGate: P2 = { x: 238, z: -95 };
  squads.push({
    name: 'Vakter Byn',
    zone: 'village',
    members: [
      member(at(c.x + 13, c.z + 10), yawTo({ x: c.x + 13, z: c.z + 10 }, southGate), 'guard', 'khaki', 'ak47'),
      member(at(c.x - 22, c.z - 14), yawTo({ x: c.x - 22, z: c.z - 14 }, { x: c.x - 60, z: c.z + 10 }), 'guard', 'dark', 'sks'),
    ],
  });
  return squads.filter((s) => s.members.length > 0);
}

function nearestFort(list: Fortification[], kind: Fortification['kind'], p: P2): Fortification | undefined {
  let best: Fortification | undefined;
  let bd = Infinity;
  for (const f of list) {
    if (f.kind !== kind) continue;
    const d = Math.hypot(f.position.x - p.x, f.position.z - p.z);
    if (d < bd) {
      bd = d;
      best = f;
    }
  }
  return bd < 30 ? best : undefined;
}

function bunkerGunner(f: Fortification, kind: UniformKind, weapon: EnemyWeaponId): EnemySpawn {
  // Bunker floors are dug in: the gunner kneels so his eyes are level with the firing slit.
  const p = f.post.clone();
  p.y -= 0.2;
  return { position: p, facing: Math.atan2(f.facing.x, f.facing.z), role: 'garrison', look: appearance(kind, weapon), kneel: true };
}

/** The prepared cover point at a sandbag wall that faces away from `threat`. */
function coverBehind(v: Village, wall: P2, threat: P2): Vector3 | null {
  let best: Vector3 | null = null;
  let bd = -Infinity;
  for (const c of v.cover) {
    if (Math.hypot(c.position.x - wall.x, c.position.z - wall.z) > 2.5) continue;
    const d = Math.hypot(c.position.x - threat.x, c.position.z - threat.z);
    if (d > bd) {
      bd = d;
      best = c.position;
    }
  }
  return best ? best.clone() : null;
}

/** Up to `count` spots with tall grass within `radius` of `centre`, spread out. */
function findGrass(w: SpawnWorld, centre: P2, radius: number, count: number, avoid: P2): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < 400 && out.length < count; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * radius;
    const p = { x: centre.x + Math.cos(a) * r, z: centre.z + Math.sin(a) * r };
    if (w.grassAt(p.x, p.z) < (i < 250 ? 0.45 : 0.1)) continue;
    if (Math.hypot(p.x - avoid.x, p.z - avoid.z) < 8) continue;
    if (out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 5)) continue;
    out.push(p);
  }
  return out;
}

/** Approach directions (radians, 0 = +X) and sizes of the waves that attack the extraction LZ. */
const WAVES: { name: string; angles: number[]; size: number; weapons: EnemyWeaponId[] }[] = [
  // From the south-west: the way the player came.
  { name: 'Motanfall Syd', angles: [1.95, 2.25], size: 3, weapons: ['ak47', 'ak47', 'sks'] },
  // From the east along the ridge.
  { name: 'Motanfall Öst', angles: [0.15, -0.25], size: 4, weapons: ['ak47', 'rpd', 'ak47', 'sks'] },
  // Pincer: west and south-east at once.
  { name: 'Motanfall Väst', angles: [3.05, 1.2], size: 4, weapons: ['ak47', 'ak47', 'sks', 'ak47'] },
];

export const WAVE_COUNT = WAVES.length;

/**
 * An extraction counter-attack: a squad that forms up 85–115 m from `centre` in the wave's approach
 * directions (snapped to the navigation mesh) and is then ordered to advance by the mission.
 */
export function createAssaultWave(
  index: number,
  centre: P2,
  heightAt: (x: number, z: number) => number,
  snap: (p: Vector3, out: Vector3) => boolean,
): SquadSpawn | null {
  const wave = WAVES[index];
  if (!wave) return null;
  const members: EnemySpawn[] = [];
  const out = new Vector3();
  for (let i = 0; i < wave.size; i++) {
    const base = wave.angles[i % wave.angles.length] as number;
    for (let attempt = 0; attempt < 12; attempt++) {
      const a = base + rng.range(-0.25, 0.25);
      const r = rng.range(85, 115);
      const x = Math.max(-455, Math.min(455, centre.x + Math.cos(a) * r));
      const z = Math.max(-455, Math.min(455, centre.z + Math.sin(a) * r));
      const p = new Vector3(x, heightAt(x, z), z);
      if (!snap(p, out)) continue;
      if (members.some((m) => m.position.distanceTo(out) < 3)) continue;
      const facing = Math.atan2(centre.x - out.x, centre.z - out.z);
      members.push({ position: out.clone(), facing, role: 'patrol', look: appearance('dark', wave.weapons[i % wave.weapons.length] as EnemyWeaponId) });
      break;
    }
  }
  return members.length > 0 ? { name: wave.name, zone: 'extraction', members } : null;
}
