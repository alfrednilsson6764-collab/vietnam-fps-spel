import { type Object3D, Vector3 } from 'three';
import type { Enemy } from '../../ai/Enemy';
import type { EnemyManager } from '../../ai/EnemyManager';
import { soldierLook } from '../../ai/EnemySpawns';
import type { EnemyWeaponId } from '../../ai/EnemyTypes';
import type { Navigation } from '../../ai/navigation/Navigation';
import type { Squad } from '../../ai/Squad';
import type { DamageInfo, DamageSystem } from '../../combat/Damage';
import { enemyOf, type Team } from '../../combat/Teams';
import type { EventBus } from '../../core/EventBus';
import type { GameEvents } from '../../core/GameEvents';
import { Random } from '../../core/Random';
import type { Effects } from '../../fx/Effects';
import type { MaterialPatcher } from '../../render/MaterialPatcher';
import { type CaptureEvent, CapturePoint } from './CapturePoint';
import {
  BLEED_INTERVAL,
  BODY_TIME,
  FACTIONS,
  NVA_NAMES,
  US_NAMES,
  US_RANKS,
  WAR_BASES,
  WAR_POINTS,
  WEAPON_SHORT,
} from './WarConfig';

export interface WarDeps {
  enemies: EnemyManager;
  nav: Navigation;
  events: EventBus<GameEvents>;
  damage: DamageSystem;
  effects: Effects;
  patcher: MaterialPatcher;
  parent: Object3D;
  heightAt(x: number, z: number): number;
  waterSurfaceAt(x: number, z: number): number;
  /** Camera shake for nearby blasts. */
  onExplosion(position: Vector3, radius: number): void;
}

export interface SpawnOption {
  id: string;
  name: string;
  position: Vector3;
}

export interface KillFeedEntry {
  killer: string;
  killerTeam: Team | null;
  victim: string;
  victimTeam: Team;
  weapon: string;
  headshot: boolean;
  /** The player killed or was killed. */
  player: boolean;
  time: number;
}

interface Respawn {
  squad: Squad;
  weapon: EnemyWeaponId;
  at: number;
}

interface Shell {
  position: Vector3;
  at: number;
  warned: boolean;
  byPlayer: boolean;
}

const ORDER_INTERVAL = 2;
/** Artillery: shells per mission, delay before the first impact and spread around the target. */
const SHELLS = 7;
const SHELL_DELAY = 5;
const SHELL_SPREAD = 15;
const SHELL_RADIUS = 10;
const SHELL_DAMAGE = 240;
/** Seconds of warning (whistle) before a shell lands. */
const WHISTLE = 1.25;

/**
 * Runs a war mode match: the two sides' AI squads, capture points, tickets and reinforcements,
 * orders from each side's commander, artillery missions, the kill feed and the end of the match.
 */
export class WarMode {
  active = false;
  playerTeam: Team = 'us';
  readonly points: CapturePoint[];
  readonly tickets: Record<Team, number> = { us: 0, nva: 0 };
  readonly squads: Record<Team, Squad[]> = { us: [], nva: [] };
  readonly feed: KillFeedEntry[] = [];
  readonly kills: Record<Team, number> = { us: 0, nva: 0 };
  time = 0;
  winner: Team | null = null;
  playerKills = 0;
  playerDeaths = 0;
  playerCaptures = 0;
  /** Seconds until the American artillery can fire again. */
  artilleryIn = 30;
  /** Game time when the player may rejoin after dying. */
  playerRespawnAt = 0;
  onEnd: ((winner: Team) => void) | null = null;
  /** The player is inside a capture radius and alive (set by the game each frame). */
  playerAt: CapturePoint | null = null;
  private readonly respawns: Respawn[] = [];
  /** Fallen soldiers already queued for reinforcement. */
  private readonly queued = new WeakSet<Enemy>();
  private readonly shells: Shell[] = [];
  private readonly rng = new Random(1968);
  private readonly names: Record<Team, string[]> = { us: [], nva: [] };
  private bleedTimer = 0;
  private orderTimer = 0;
  private cleanupTimer = 0;
  private aiArtilleryTimer = 60;
  private readonly tmp = new Vector3();
  private readonly playerPos = new Vector3();
  private playerAlive = false;

  constructor(private readonly d: WarDeps) {
    this.points = WAR_POINTS.map((def) => {
      const p = new CapturePoint(def, d.heightAt(def.x, def.z), d.patcher);
      p.onEvent = (cp, e, team) => this.captureEvent(cp, e, team);
      return p;
    });
    d.events.on('enemyKilled', (k) => {
      if (!this.active) return;
      this.tickets[k.team] = Math.max(0, this.tickets[k.team] - 1);
      if (k.killerTeam) this.kills[k.killerTeam]++;
      if (k.byPlayer) this.playerKills++;
      this.addFeed({
        killer: k.killer ?? '',
        killerTeam: k.killerTeam ?? null,
        victim: k.name,
        victimTeam: k.team,
        weapon: WEAPON_SHORT[k.weapon ?? ''] ?? '',
        headshot: k.headshot,
        player: k.byPlayer,
        time: this.time,
      });
    });
  }

  // ---------------------------------------------------------------- setup

  /** Clears the campaign's soldiers and sets up both sides at their bases. */
  start(playerTeam: Team): void {
    const { enemies } = this.d;
    this.active = true;
    this.playerTeam = playerTeam;
    this.winner = null;
    enemies.clear();
    enemies.warMode = true;
    enemies.setPlayerTeam(playerTeam);
    for (const p of this.points) {
      p.owner = null;
      p.control = 0;
      this.d.parent.add(p.root);
    }
    for (const team of ['us', 'nva'] as Team[]) {
      const f = FACTIONS[team];
      this.tickets[team] = f.tickets;
      this.names[team] = this.shuffled(team === 'us' ? US_NAMES : NVA_NAMES);
      this.squads[team] = [];
      const bots = f.soldiers - (team === playerTeam ? 1 : 0);
      const squadNames = team === 'us' ? ['Alfa', 'Bravo', 'Charlie', 'Delta'] : ['Grupp 1', 'Grupp 2', 'Grupp 3', 'Grupp 4'];
      for (let k = 0; k < f.squads; k++) {
        // Empty squads: members are added below, one at a time, so that the spawn spreads them out.
        this.squads[team].push(enemies.spawnSquad({ name: squadNames[k] ?? `Grupp ${k + 1}`, zone: 'paddies', team, members: [] }));
      }
      for (let i = 0; i < bots; i++) {
        const squad = this.squads[team][i % f.squads] as Squad;
        this.spawnSoldier(team, squad, f.weapons[i % f.weapons.length] as EnemyWeaponId, true);
      }
    }
    this.artilleryIn = 30;
    this.aiArtilleryTimer = 70;
    this.issueOrders(true);
  }

  private shuffled(list: string[]): string[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.rng.int(0, i);
      [out[i], out[j]] = [out[j] as string, out[i] as string];
    }
    return out;
  }

  private nextName(team: Team): string {
    const list = this.names[team];
    const name = list.shift() ?? (team === 'us' ? 'Smith' : 'Anh');
    list.push(name);
    return team === 'us' ? `${this.rng.pick(US_RANKS)} ${name}` : name;
  }

  /** Creates a soldier at a spawn point near its squad's objective (or at the base). */
  private spawnSoldier(team: Team, squad: Squad, weapon: EnemyWeaponId, atBase: boolean): Enemy | null {
    const { enemies } = this.d;
    if (enemies.enemies.length >= enemies.capacity) this.removeOldestBody();
    const objective = this.objectivePosition(squad);
    const options = this.spawnOptions(team, true);
    let spawn = options[0] as SpawnOption;
    if (!atBase && objective) {
      let best = Infinity;
      for (const o of options) {
        const d = o.position.distanceTo(objective);
        if (d < best) {
          best = d;
          spawn = o;
        }
      }
    }
    const pos = this.spawnPosition(spawn.position, spawn.id === 'base' ? 12 : 7);
    const front = this.frontOf(team);
    const facing = Math.atan2(front.x - pos.x, front.z - pos.z);
    const e = enemies.spawnInto(squad, {
      position: pos,
      facing,
      role: 'patrol',
      look: soldierLook(team === 'us' ? 'us' : this.rng.chance(0.65) ? 'khaki' : 'dark', weapon),
      team,
      name: this.nextName(team),
    });
    if (e && objective) enemies.orderSquad(squad, objective, false);
    return e;
  }

  /** A free spot on the navigation mesh around `centre`. */
  private spawnPosition(centre: Vector3, radius: number): Vector3 {
    const out = new Vector3();
    const { nav, heightAt } = this.d;
    for (let i = 0; i < 6; i++) {
      if (nav.randomPointAround(centre, radius, out)) {
        if (!this.d.enemies.enemies.some((e) => e.alive && e.position.distanceToSquared(out) < 1.2)) return out;
      }
    }
    const a = this.rng.range(0, Math.PI * 2);
    const r = this.rng.range(2, radius);
    const x = centre.x + Math.cos(a) * r;
    const z = centre.z + Math.sin(a) * r;
    out.set(x, heightAt(x, z), z);
    if (nav.closestPoint(out, this.tmp, true)) out.copy(this.tmp);
    return out;
  }

  // ---------------------------------------------------------------- spawning

  /**
   * Where `team` can rejoin: its base and the points it holds. The Americans cannot land at a point
   * the enemy is contesting; the North Vietnamese come up through tunnels anyway. Nobody spawns
   * with the enemy right on top of the spot.
   */
  spawnOptions(team: Team, bots = false): SpawnOption[] {
    const base = WAR_BASES[team];
    const out: SpawnOption[] = [{ id: 'base', name: base.name, position: new Vector3(base.x, this.d.heightAt(base.x, base.z), base.z) }];
    const f = FACTIONS[team];
    for (const p of this.points) {
      if (p.owner !== team) continue;
      if (p.threatened(team) && !f.spawnContested) continue;
      if (this.enemyNear(team, p.position, bots ? 14 : 10)) continue;
      out.push({ id: p.def.id, name: `${p.def.id} · ${p.def.name}`, position: p.position.clone() });
    }
    return out;
  }

  private enemyNear(team: Team, p: Vector3, r: number): boolean {
    const r2 = r * r;
    for (const e of this.d.enemies.enemies) if (e.alive && e.team !== team && e.position.distanceToSquared(p) < r2) return true;
    return this.playerAlive && team !== this.playerTeam && this.playerPos.distanceToSquared(p) < r2;
  }

  /** Player spawn position and view direction for an option. */
  playerSpawn(option: SpawnOption): { position: Vector3; yaw: number } {
    const p = this.spawnPosition(option.position, option.id === 'base' ? 6 : 5);
    const front = this.frontOf(this.playerTeam);
    // Camera yaw: forward is (-sin yaw, -cos yaw).
    const yaw = Math.atan2(-(front.x - p.x), -(front.z - p.z));
    return { position: p, yaw };
  }

  /** The nearest point that `team` does not hold (or the enemy base): where the fighting is. */
  private frontOf(team: Team): Vector3 {
    const order = this.pointsFrom(team);
    const target = order.find((p) => p.owner !== team);
    if (target) return target.position.clone();
    const b = WAR_BASES[enemyOf(team)];
    return new Vector3(b.x, 0, b.z);
  }

  /** Capture points ordered from `team`'s base outwards. */
  pointsFrom(team: Team): CapturePoint[] {
    const b = WAR_BASES[team];
    return [...this.points].sort((p, q) => Math.hypot(p.position.x - b.x, p.position.z - b.z) - Math.hypot(q.position.x - b.x, q.position.z - b.z));
  }

  private objectivePosition(squad: Squad): Vector3 | null {
    const p = this.points.find((q) => q.def.id === squad.objective);
    return p ? p.position : null;
  }

  /** The player died (`info` is the killing blow). */
  playerDied(info: DamageInfo | null): void {
    if (!this.active) return;
    this.playerDeaths++;
    this.tickets[this.playerTeam] = Math.max(0, this.tickets[this.playerTeam] - 1);
    const killerTeam = info?.team ?? (info?.source === 'player' ? this.playerTeam : enemyOf(this.playerTeam));
    if (info && info.source !== 'player') this.kills[killerTeam]++;
    this.addFeed({
      killer: info?.source === 'player' ? 'Du' : (info?.attacker ?? ''),
      killerTeam: info?.source === 'player' ? null : killerTeam,
      victim: 'Du',
      victimTeam: this.playerTeam,
      weapon: WEAPON_SHORT[info?.weapon ?? ''] ?? '',
      headshot: false,
      player: true,
      time: this.time,
    });
    this.playerRespawnAt = this.time + FACTIONS[this.playerTeam].respawn;
  }

  get playerRespawnIn(): number {
    return Math.max(0, this.playerRespawnAt - this.time);
  }

  private addFeed(e: KillFeedEntry): void {
    this.feed.push(e);
    if (this.feed.length > 6) this.feed.shift();
  }

  // ---------------------------------------------------------------- frame

  /** `player` is null while the player is dead. */
  update(dt: number, player: Vector3 | null): void {
    if (!this.active || dt <= 0) return;
    this.time += dt;
    this.playerAlive = player !== null;
    if (player) this.playerPos.copy(player);
    this.countSoldiers(player);
    for (const p of this.points) p.update(dt);

    this.bleedTimer += dt;
    if (this.bleedTimer >= BLEED_INTERVAL) {
      this.bleedTimer = 0;
      const us = this.points.filter((p) => p.owner === 'us').length;
      const nva = this.points.filter((p) => p.owner === 'nva').length;
      if (us > nva) this.tickets.nva = Math.max(0, this.tickets.nva - (us - nva));
      else if (nva > us) this.tickets.us = Math.max(0, this.tickets.us - (nva - us));
    }

    this.orderTimer -= dt;
    if (this.orderTimer <= 0) {
      this.orderTimer = ORDER_INTERVAL;
      this.issueOrders(false);
    }
    this.updateRespawns();
    this.cleanupTimer -= dt;
    if (this.cleanupTimer <= 0) {
      this.cleanupTimer = 1;
      this.clearBodies();
    }
    this.updateArtillery(dt);

    if (this.winner === null) {
      for (const t of ['us', 'nva'] as Team[]) {
        if (this.tickets[t] <= 0) {
          this.winner = enemyOf(t);
          this.onEnd?.(this.winner);
          break;
        }
      }
    }
  }

  private countSoldiers(player: Vector3 | null): void {
    this.playerAt = null;
    for (const p of this.points) {
      p.count.us = 0;
      p.count.nva = 0;
    }
    const inside = (p: CapturePoint, pos: Vector3): boolean =>
      Math.hypot(pos.x - p.position.x, pos.z - p.position.z) < p.def.radius && Math.abs(pos.y - p.position.y) < 8;
    for (const e of this.d.enemies.enemies) {
      if (!e.alive) continue;
      for (const p of this.points) if (inside(p, e.position)) p.count[e.team]++;
    }
    if (player) {
      for (const p of this.points) {
        if (inside(p, player)) {
          p.count[this.playerTeam]++;
          this.playerAt = p;
        }
      }
    }
  }

  private captureEvent(p: CapturePoint, e: CaptureEvent, team: Team): void {
    if (!this.active) return;
    const ours = team === this.playerTeam;
    if (e === 'captured') {
      if (ours && this.playerAt === p) this.playerCaptures++;
      this.d.events.emit(ours ? 'objectiveComplete' : 'objective', {
        index: 0,
        title: ours ? `${p.def.id} · ${p.def.name} erövrad` : `${p.def.id} · ${p.def.name} förlorad`,
      });
    } else if (!ours) {
      this.d.events.emit('radio', {
        speaker: this.playerTeam === 'us' ? 'Kompanichefen' : 'Politruken',
        text: `Fienden tar ${p.def.name}! Försvara ${p.def.id}!`,
        duration: 3.2,
      });
    }
    // A change at a point means fresh orders now rather than at the next tick.
    this.orderTimer = Math.min(this.orderTimer, 0.3);
  }

  // ---------------------------------------------------------------- orders

  /**
   * Each side's commander: most squads push for the nearest points the side does not hold, one
   * squad defends a threatened point, and with everything held they spread out to defend.
   */
  private issueOrders(force: boolean): void {
    for (const team of ['us', 'nva'] as Team[]) {
      const squads = this.squads[team];
      const order = this.pointsFrom(team);
      const unowned = order.filter((p) => p.owner !== team);
      const threatened = order.filter((p) => p.owner === team && p.threatened(team));
      squads.forEach((squad, k) => {
        let target: CapturePoint;
        if (threatened.length > 0 && k === squads.length - 1) target = threatened[0] as CapturePoint;
        else if (unowned.length > 0) target = unowned[Math.min(k % 2, unowned.length - 1)] as CapturePoint;
        else target = order[k % order.length] as CapturePoint;
        const changed = force || squad.objective !== target.def.id;
        squad.objective = target.def.id;
        this.d.enemies.orderSquad(squad, target.position, changed);
      });
    }
  }

  // ---------------------------------------------------------------- reinforcements

  private updateRespawns(): void {
    // Newly fallen soldiers join the queue.
    for (const team of ['us', 'nva'] as Team[]) {
      for (const squad of this.squads[team]) {
        for (const e of squad.members) {
          if (e.alive || this.queued.has(e)) continue;
          this.queued.add(e);
          const f = FACTIONS[team];
          this.respawns.push({ squad, weapon: e.weapon.id, at: this.time + f.respawn + this.rng.range(0, 2.5) });
        }
      }
    }
    for (let i = this.respawns.length - 1; i >= 0; i--) {
      const r = this.respawns[i] as Respawn;
      if (this.time < r.at) continue;
      this.respawns.splice(i, 1);
      if (this.tickets[r.squad.team] <= 0 || this.winner) continue;
      this.spawnSoldier(r.squad.team, r.squad, r.weapon, false);
    }
  }

  private clearBodies(): void {
    const { enemies } = this.d;
    for (const e of [...enemies.enemies]) {
      if (!e.alive && e.deadTime > BODY_TIME && this.queued.has(e)) enemies.remove(e);
    }
  }

  private removeOldestBody(): void {
    let oldest: Enemy | null = null;
    for (const e of this.d.enemies.enemies) {
      if (!e.alive && this.queued.has(e) && (!oldest || e.deadTime > oldest.deadTime)) oldest = e;
    }
    if (oldest) this.d.enemies.remove(oldest);
  }

  // ---------------------------------------------------------------- artillery

  /** Whether the player's side has artillery at all. */
  get playerHasArtillery(): boolean {
    return FACTIONS[this.playerTeam].artillery > 0;
  }

  /** Calls an American artillery mission on `target`; false while the guns are reloading. */
  callArtillery(target: Vector3, byPlayer: boolean): boolean {
    if (this.artilleryIn > 0) return false;
    this.artilleryIn = FACTIONS.us.artillery;
    let t = this.time + SHELL_DELAY;
    for (let i = 0; i < SHELLS; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = Math.sqrt(this.rng.next()) * SHELL_SPREAD;
      const x = target.x + Math.cos(a) * r;
      const z = target.z + Math.sin(a) * r;
      const y = Math.max(this.d.heightAt(x, z), this.d.waterSurfaceAt(x, z));
      this.shells.push({ position: new Vector3(x, y, z), at: t, warned: false, byPlayer });
      t += this.rng.range(0.45, 0.95);
    }
    return true;
  }

  private updateArtillery(dt: number): void {
    if (this.artilleryIn > 0) this.artilleryIn = Math.max(0, this.artilleryIn - dt);
    // The American commander fires on his own when the player fights for the other side.
    if (this.playerTeam !== 'us' && this.winner === null) {
      this.aiArtilleryTimer -= dt;
      if (this.aiArtilleryTimer <= 0 && this.artilleryIn <= 0) {
        const target = this.aiArtilleryTarget();
        if (target) {
          this.callArtillery(target.position, false);
          const where = target.point ? `över ${target.point.def.name}` : 'på väg in';
          this.d.events.emit('radio', { speaker: 'Spanare', text: `Amerikanskt artilleri ${where}! Ta skydd!`, duration: 3.5 });
          this.aiArtilleryTimer = FACTIONS.us.artillery + this.rng.range(0, 20);
        } else {
          this.aiArtilleryTimer = 8;
        }
      }
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i] as Shell;
      if (!s.warned && this.time >= s.at - WHISTLE) {
        s.warned = true;
        this.d.events.emit('incoming', { position: s.position.clone() });
      }
      if (this.time < s.at) continue;
      this.shells.splice(i, 1);
      this.detonate(s);
    }
  }

  /**
   * Where the American commander drops his shells: the point with the most North Vietnamese soldiers
   * that the Americans do not hold, or else the largest group of attackers with no Americans close by.
   */
  private aiArtilleryTarget(): { position: Vector3; point: CapturePoint | null } | null {
    let best: CapturePoint | null = null;
    let most = 1;
    for (const p of this.points) {
      if (p.owner === 'us' || p.count.us > 0) continue;
      if (p.count.nva > most) {
        most = p.count.nva;
        best = p;
      }
    }
    if (best) return { position: best.position, point: best };

    const nva: Vector3[] = [];
    const us: Vector3[] = [];
    for (const e of this.d.enemies.enemies) {
      if (!e.alive) continue;
      (e.team === 'nva' ? nva : us).push(e.position);
    }
    if (this.playerAlive) (this.playerTeam === 'nva' ? nva : us).push(this.playerPos);
    let cluster: Vector3 | null = null;
    let size = 2;
    for (const c of nva) {
      if (us.some((u) => u.distanceToSquared(c) < 32 * 32)) continue; // danger close
      let n = 0;
      for (const o of nva) if (o.distanceToSquared(c) < 14 * 14) n++;
      if (n > size) {
        size = n;
        cluster = c;
      }
    }
    return cluster ? { position: cluster.clone(), point: null } : null;
  }

  private detonate(s: Shell): void {
    const { effects, damage, events } = this.d;
    const onWater = this.d.waterSurfaceAt(s.position.x, s.position.z) >= s.position.y - 0.05;
    effects.explosion(s.position, SHELL_RADIUS * 0.8, onWater);
    damage.explosion(s.position, SHELL_RADIUS, SHELL_DAMAGE, s.byPlayer ? 'player' : 'enemy', {
      team: 'us',
      origin: s.position.clone(),
      attacker: s.byPlayer ? 'Du' : 'Artilleri',
      weapon: 'artillery',
    });
    events.emit('explosion', { position: s.position.clone(), radius: SHELL_RADIUS, byPlayer: s.byPlayer, team: 'us' });
    this.d.onExplosion(s.position, SHELL_RADIUS);
  }

  /** Living soldiers per side (the player included). */
  aliveCount(team: Team): number {
    let n = 0;
    for (const e of this.d.enemies.enemies) if (e.alive && e.team === team) n++;
    if (team === this.playerTeam && this.playerAlive) n++;
    return n;
  }

  /** Allied soldiers (for HUD markers). */
  allies(): Enemy[] {
    return this.d.enemies.enemies.filter((e) => e.alive && e.team === this.playerTeam);
  }
}
