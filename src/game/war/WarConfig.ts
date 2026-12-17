import type { EnemyWeaponId } from '../../ai/EnemyTypes';
import type { Team } from '../../combat/Teams';

/**
 * War mode ("Slaget om dalen"): the player and AI soldiers on one side against AI soldiers on the
 * other, fighting over three capture points between the river ford and the village. The two sides
 * have different resources: the Americans are fewer but bring machine guns, grenade launchers and
 * artillery; the North Vietnamese have more soldiers, reinforce faster and use their tunnels.
 */

export interface CapturePointDef {
  id: 'A' | 'B' | 'C';
  name: string;
  x: number;
  z: number;
  /** Capture radius (metres). */
  radius: number;
}

/** West to east: the bunker at the ford, the rice paddies, the bunker by the paddy dam. */
export const WAR_POINTS: CapturePointDef[] = [
  { id: 'A', name: 'Flodbunkern', x: 32, z: 108, radius: 16 },
  { id: 'B', name: 'Risfälten', x: 120, z: 70, radius: 18 },
  { id: 'C', name: 'Dammbunkern', x: 198, z: 32, radius: 16 },
];

export interface WarBase {
  name: string;
  x: number;
  z: number;
}

export const WAR_BASES: Record<Team, WarBase> = {
  us: { name: 'Eldbas Falk', x: -72, z: 150 },
  nva: { name: 'Byns södra port', x: 236, z: -88 },
};

export interface FactionDef {
  /** Soldiers on the side, the player included when the player fights for it. */
  soldiers: number;
  tickets: number;
  /** Seconds before a fallen soldier rejoins the fight. */
  respawn: number;
  squads: number;
  /** Weapons handed out in turn to the AI soldiers. */
  weapons: EnemyWeaponId[];
  /** Spawning at a capture point that the enemy is contesting (the NVA use tunnels). */
  spawnContested: boolean;
  /** Seconds between artillery missions (0 = no artillery). */
  artillery: number;
  /** Lines shown on the side selection card. */
  traits: string[];
}

export const FACTIONS: Record<Team, FactionDef> = {
  us: {
    soldiers: 10,
    tickets: 175,
    respawn: 10,
    squads: 3,
    weapons: ['m16', 'm16', 'm60', 'm16', 'm79', 'm16', 'm60', 'm16', 'm79', 'm16'],
    spawnContested: false,
    artillery: 75,
    traits: [
      '10 soldater mot 15',
      'M16, M60-kulsprutor och M79-granattillsats',
      'Artilleriunderstöd var 75:e sekund (V)',
      '175 förstärkningar · återinträde efter 10 s',
    ],
  },
  nva: {
    soldiers: 15,
    tickets: 200,
    respawn: 5,
    squads: 4,
    weapons: ['ak47', 'ak47', 'rpd', 'sks', 'ak47', 'b40', 'ak47', 'sks', 'ak47', 'rpd', 'ak47', 'b40', 'ak47', 'sks', 'ak47'],
    spawnContested: true,
    artillery: 0,
    traits: [
      '15 soldater mot 10',
      'AK-47, SKS, RPD och B40-raketgevär',
      'Tunnlar: återinträde även vid omstridda punkter',
      '200 förstärkningar · återinträde efter 5 s',
    ],
  },
};

/** Seconds between ticket losses for the side holding fewer points. */
export const BLEED_INTERVAL = 8;
/** Capture progress per second for one soldier (more soldiers capture faster, up to three). */
export const CAPTURE_RATE = 0.09;
/** Bodies are cleared away after this many seconds. */
export const BODY_TIME = 25;

export const US_NAMES = [
  'Miller', 'Johnson', 'Rodriguez', 'Kowalski', 'Washington', 'Brennan', 'Jackson', 'Davis', 'Martinez', 'Thompson',
  'Harris', 'Lewis', 'Walker', 'Young', 'Allen', 'Wright', 'Scott', 'Baker', 'Nelson', 'Carter', 'Mitchell', 'Perez',
  'Turner', 'Campbell', 'Parker', 'Evans', 'Collins', 'Stewart', 'Morris', 'Reed', 'Cook', 'Morgan', 'Murphy', 'Rivera',
  'Cooper', 'Howard', 'Ward', 'Torres', 'Gray', 'Brooks', 'Kelly', 'Sanders', 'Price', 'Bennett', 'Barnes', 'Ross',
  'Jenkins', 'Perry', 'Powell', 'Hughes', 'Flores', 'Foster', 'Bryant', 'Russell', 'Griffin', 'Hayes', 'Novak', 'Olsen',
];
export const US_RANKS = ['Pvt.', 'Pvt.', 'PFC', 'PFC', 'Spc.', 'Cpl.', 'Sgt.'];
export const NVA_NAMES = [
  'Binh', 'Cuong', 'Dung', 'Hai', 'Hung', 'Khanh', 'Long', 'Minh', 'Nam', 'Phong', 'Quang', 'Son', 'Tam', 'Thanh',
  'Tuan', 'Vinh', 'Duc', 'Hieu', 'Lam', 'Loc', 'Nhan', 'Phuc', 'Tai', 'Thang', 'Toan', 'Trung', 'Viet', 'Bao', 'Chien',
  'Dat', 'Hoang', 'Huy', 'Kien', 'Linh', 'Manh', 'Nghia', 'Quoc', 'Sang', 'Thinh', 'Tien', 'Khoa', 'Luan', 'Tri', 'Vu',
];

/** Short weapon names for the kill feed. */
export const WEAPON_SHORT: Record<string, string> = {
  m16: 'M16',
  m1911: 'M1911',
  m60: 'M60',
  ithaca: 'Ithaca 37',
  m79: 'M79',
  grenade: 'granat',
  ak47: 'AK-47',
  type54: 'Typ 54',
  rpd: 'RPD',
  sks: 'SKS',
  b40: 'B40',
  stick: 'granat',
  explosion: 'sprängladdning',
  artillery: 'artilleri',
};
