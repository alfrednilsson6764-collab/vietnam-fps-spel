import { type PerspectiveCamera, Vector3 } from 'three';
import type { CrowdAgent } from 'recast-navigation';
import type { DamageInfo, DamageSystem } from '../combat/Damage';
import type { Team } from '../combat/Teams';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { clamp } from '../core/math';
import type { Physics, RAPIER, SurfaceType } from '../core/Physics';
import type { Effects } from '../fx/Effects';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import type { PBRTextureSet } from '../world/textures/TextureLibrary';
import type { CoverIndex } from './CoverIndex';
import { Enemy, type EnemySpawn, type EnemyState } from './Enemy';
import { type AIContext, EnemyAI, type EnemyMover } from './EnemyAI';
import { EnemyGunner } from './EnemyGunner';
import { EnemyRenderer } from './EnemyRenderer';
import type { SquadSpawn } from './EnemySpawns';
import type { DifficultyDef } from './EnemyTypes';
import type { Navigation } from './navigation/Navigation';
import { type Combatant, Perception, type PerceptionWorld } from './Perception';
import { Squad } from './Squad';

export interface EnemyWorld extends PerceptionWorld {
  heightAt(x: number, z: number): number;
  waterSurfaceAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): SurfaceType;
}

/** Enemy footsteps further away than this are not emitted (they would be inaudible). */
const STEP_AUDIBLE = 40;

export interface EnemyManagerDeps {
  physics: Physics;
  nav: Navigation;
  cover: CoverIndex;
  effects: Effects;
  events: EventBus<GameEvents>;
  damage: DamageSystem;
  patcher: MaterialPatcher;
  textures: { fabric: PBRTextureSet; skin: PBRTextureSet };
  world: EnemyWorld;
  difficulty: DifficultyDef;
  playerCollider: RAPIER.Collider;
}

const ACTIVATE = 190;
const DEACTIVATE = 240;
const MAX_ENEMIES = 56;
/** Opponents checked per perception tick (nearest first). */
const MAX_CANDIDATES = 4;
/** Crowd flags: anticipate turns, obstacle avoidance, separation, visibility + topology optimisation. */
const CROWD_FLAGS = 1 | 2 | 4 | 8 | 16;

/**
 * Owns all enemies: spawning by squad, activation around the player (dormant enemies far away cost
 * nothing), the Detour crowd, hearing (game events), AI, weapons, animation and rendering.
 */
export class EnemyManager implements EnemyMover {
  readonly enemies: Enemy[] = [];
  readonly squads: Squad[] = [];
  readonly renderer: EnemyRenderer;
  readonly perception: Perception;
  readonly ai: EnemyAI;
  readonly gunner: EnemyGunner;
  readonly zones = new Map<Squad, SquadSpawn['zone']>();
  time = 0;
  /** Count of enemies killed by the player. */
  kills = 0;
  /** Debug/test: when false, enemies only animate (no AI, weapons or crowd movement). */
  aiEnabled = true;
  /** The player's side; AI soldiers of the same side are the player's allies. */
  playerTeam: Team = 'us';
  /**
   * War mode: soldiers on both sides fight each other, hear each other's gunfire and stay active
   * wherever they are on the battlefield.
   */
  warMode = false;
  private readonly target: Combatant;
  private readonly candDist: number[] = [];
  private readonly ctx: AIContext;
  private readonly speedOf = new Map<Enemy, number>();
  private playerAgent: CrowdAgent | null = null;
  private activationTimer = 0;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private camera = new Vector3();
  /** Turn speed in rad/s. */
  private turnRate = 4;

  constructor(private readonly d: EnemyManagerDeps) {
    this.renderer = new EnemyRenderer(MAX_ENEMIES, d.textures, d.patcher);
    this.perception = new Perception(d.physics, d.world);
    this.target = {
      position: new Vector3(),
      eye: new Vector3(),
      center: new Vector3(),
      stance: 'stand',
      speed: 0,
      sprinting: false,
      sinceShot: 99,
      alive: true,
      team: 'us',
      name: 'Du',
    };
    this.ctx = {
      time: 0,
      target: this.target,
      candidates: (e, out) => this.candidates(e, out),
      nav: d.nav,
      cover: d.cover,
      perception: this.perception,
      difficulty: d.difficulty,
      mover: this,
      heightAt: (x, z) => d.world.heightAt(x, z),
    };
    this.ai = new EnemyAI(this.ctx);
    this.gunner = new EnemyGunner(d.physics, d.effects, d.events, d.playerCollider, (x, z) => d.world.waterSurfaceAt(x, z), d.difficulty);
    this.setDifficulty(d.difficulty);
    this.listen();
  }

  get playerTarget(): Combatant {
    return this.target;
  }

  /** Sets the player's side (war mode). */
  setPlayerTeam(team: Team): void {
    this.playerTeam = team;
    this.target.team = team;
    this.gunner.setPlayerTeam(team);
  }

  /**
   * Opponents of `e` worth a look this tick: the player when hostile, and in war mode the nearest
   * living soldiers of the other side within sight range.
   */
  private candidates(e: Enemy, out: Combatant[]): number {
    out.length = 0;
    const dist = this.candDist;
    dist.length = 0;
    const push = (t: Combatant, d: number): void => {
      // Keep the list sorted, nearest first, at most MAX_CANDIDATES long.
      let i = out.length;
      while (i > 0 && (dist[i - 1] as number) > d) i--;
      if (i >= MAX_CANDIDATES) return;
      out.splice(i, 0, t);
      dist.splice(i, 0, d);
      if (out.length > MAX_CANDIDATES) {
        out.pop();
        dist.pop();
      }
    };
    if (this.target.team !== e.team) push(this.target, e.position.distanceTo(this.target.position));
    if (!this.warMode) return out.length;
    const range = this.perception.range * this.perception.light + 10;
    const r2 = range * range;
    for (const o of this.enemies) {
      if (o.team === e.team || !o.alive || !o.active) continue;
      const d2 = o.position.distanceToSquared(e.position);
      if (d2 < r2) push(o.asTarget, Math.sqrt(d2));
    }
    // The current foe stays in the list so that it is not dropped for a closer, hidden one.
    if (e.foe && e.foe.alive && !out.includes(e.foe) && e.foe.position.distanceToSquared(e.position) < r2) {
      out[out.length >= MAX_CANDIDATES ? MAX_CANDIDATES - 1 : out.length] = e.foe;
    }
    return out.length;
  }

  setDifficulty(def: DifficultyDef): void {
    this.gunner.difficulty = def;
    this.ctx.difficulty = def;
    this.turnRate = 3 + (1 / def.reaction) * 0.6;
  }

  /** Creates a squad from spawn data. */
  spawnSquad(spec: SquadSpawn): Squad {
    const squad = new Squad(spec.name, spec.team ?? spec.members[0]?.team ?? 'nva');
    for (const s of spec.members) {
      if (this.enemies.length >= MAX_ENEMIES) break;
      const e = this.createEnemy(s);
      e.squad = squad;
      squad.members.push(e);
    }
    this.squads.push(squad);
    this.zones.set(squad, spec.zone);
    return squad;
  }

  private createEnemy(s: EnemySpawn): Enemy {
    const e = new Enemy(this.d.physics, s);
    e.onKilled = (en, info) => this.killed(en, info);
    e.onHurt = (en, info) => this.ai.hurt(en, info);
    this.d.damage.register(e);
    this.enemies.push(e);
    return e;
  }

  private killed(e: Enemy, info: DamageInfo): void {
    this.ai.releaseCover(e);
    if (e.squad.flanker === e) e.squad.flanker = null;
    if (e.agent) {
      this.d.nav.crowd.removeAgent(e.agent);
      e.agent = null;
    }
    e.hasMoveTarget = false;
    this.d.damage.unregister(e);
    const byPlayer = info.source === 'player';
    if (byPlayer) this.kills++;
    this.d.events.emit('enemyKilled', {
      position: e.position.clone(),
      headshot: info.zoneScale >= 2,
      byPlayer,
      team: e.team,
      name: e.name,
      killer: byPlayer ? this.target.name : info.attacker,
      killerTeam: byPlayer ? this.playerTeam : info.team,
      weapon: info.weapon,
    });
    // Squad mates hear him go down.
    const from = info.origin ?? (byPlayer ? this.target.position : e.position);
    for (const m of e.squad.members) {
      if (m !== e && m.alive && m.active && m.position.distanceTo(e.position) < 60) this.ai.hear(m, from, 1);
    }
  }

  /** Removes a soldier for good (war mode: bodies are cleared away after a while). */
  remove(e: Enemy): void {
    if (e.alive) {
      e.alive = false;
      this.d.damage.unregister(e);
    }
    this.ai.releaseCover(e);
    if (e.agent) {
      this.d.nav.crowd.removeAgent(e.agent);
      e.agent = null;
    }
    e.dispose();
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    const sq = e.squad.members.indexOf(e);
    if (sq >= 0) e.squad.members.splice(sq, 1);
    if (e.squad.flanker === e) e.squad.flanker = null;
    this.speedOf.delete(e);
  }

  /** Removes every soldier and squad (switching to war mode). */
  clear(): void {
    for (const e of [...this.enemies]) this.remove(e);
    this.squads.length = 0;
    this.zones.clear();
  }

  /** Adds a soldier to an existing squad (war mode reinforcements). */
  spawnInto(squad: Squad, spec: EnemySpawn): Enemy | null {
    if (this.enemies.length >= MAX_ENEMIES) return null;
    const e = this.createEnemy(spec);
    e.squad = squad;
    squad.members.push(e);
    return e;
  }

  get capacity(): number {
    return MAX_ENEMIES;
  }

  // ---------------------------------------------------------------- hearing

  /**
   * The side that made a sound: the player's own, or the AI soldier's (war mode only; in the
   * campaign enemies only react to the player).
   */
  private noiseTeam(byPlayer: boolean, team: Team | undefined): Team | null {
    if (byPlayer) return this.playerTeam;
    return this.warMode && team ? team : null;
  }

  private listen(): void {
    const ev = this.d.events;
    ev.on('shot', (s) => {
      const team = this.noiseTeam(s.byPlayer, s.team);
      if (!team) return;
      // In a running battle soldiers only react to gunfire fairly close by.
      this.noise(s.position, (s.byPlayer ? 260 : 130) * s.loudness, 0.12, s.byPlayer ? 55 : 40, team);
    });
    ev.on('explosion', (x) => {
      const team = this.noiseTeam(x.byPlayer, x.team);
      if (!team) return;
      this.noise(x.position, x.byPlayer ? 300 : 150, 0.15, 70, team);
    });
    ev.on('footstep', (f) => {
      if (!f.byPlayer) return;
      const r = (3 + f.intensity * 12) * (f.surface === 'water' ? 1.4 : f.surface === 'wood' ? 1.2 : 1);
      for (const e of this.enemies) {
        if (!e.alive || !e.active || e.team === this.playerTeam) continue;
        const dist = e.position.distanceTo(f.position);
        if (dist < r) this.ai.hear(e, f.position, 0.45 * (1 - dist / r));
      }
    });
    ev.on('impact', (i) => {
      const team = this.noiseTeam(i.byPlayer, i.team);
      if (!team) return;
      const shooter = i.byPlayer ? this.target.position : (i.origin ?? i.position);
      for (const e of this.enemies) {
        if (!e.alive || !e.active || e.team === team) continue;
        const dist = e.pose.pelvis.distanceTo(i.position);
        if (dist < 4.5) {
          this.ai.suppress(e, 0.35 * (1 - dist / 4.5) + 0.1);
          this.ai.hear(e, this.approx(shooter, 6), 1);
        }
      }
    });
  }

  /** Gunfire or an explosion at `pos` by `team`: the other side within `radius` reacts (close ones fight at once). */
  private noise(pos: Vector3, radius: number, errorFrac: number, closeRange: number, team: Team): void {
    for (const e of this.enemies) {
      if (!e.alive || !e.active || e.team === team) continue;
      const dist = e.position.distanceTo(pos);
      if (dist > radius) continue;
      const strength = dist < closeRange ? 1 : 0.85 * (1 - (dist - closeRange) / (radius - closeRange)) + 0.15;
      this.ai.hear(e, this.approx(pos, dist * errorFrac), strength);
    }
  }

  private approx(p: Vector3, error: number): Vector3 {
    return this.tmp2.set(p.x + (Math.random() * 2 - 1) * error, p.y, p.z + (Math.random() * 2 - 1) * error);
  }

  // ---------------------------------------------------------------- movement (EnemyMover)

  moveTo(e: Enemy, p: Vector3, speed: number): boolean {
    if (!e.agent) return false;
    const ref = this.d.nav.closestPoint(p, this.tmp, true);
    if (!ref) return false;
    if (!e.agent.requestMoveTarget(this.tmp)) return false;
    e.moveTarget.copy(this.tmp);
    e.hasMoveTarget = true;
    if (this.speedOf.get(e) !== speed) {
      this.speedOf.set(e, speed);
      e.agent.updateParameters({ maxSpeed: speed, maxAcceleration: speed > 3 ? 14 : 8 });
    }
    return true;
  }

  stop(e: Enemy): void {
    e.hasMoveTarget = false;
    e.agent?.resetMoveTarget();
  }

  remaining(e: Enemy): number {
    if (!e.hasMoveTarget) return Infinity;
    return Math.hypot(e.moveTarget.x - e.position.x, e.moveTarget.z - e.position.z);
  }

  // ---------------------------------------------------------------- activation

  private activate(e: Enemy): void {
    if (!e.isStatic && e.alive) {
      const ref = this.d.nav.closestPoint(e.position, this.tmp, true);
      if (ref) {
        e.agent = this.d.nav.crowd.addAgent(this.tmp, {
          radius: 0.38,
          height: 1.8,
          maxAcceleration: 8,
          maxSpeed: 1.35,
          collisionQueryRange: 3,
          pathOptimizationRange: 12,
          separationWeight: 2,
          updateFlags: CROWD_FLAGS,
          obstacleAvoidanceType: 2,
          queryFilterType: 0,
        });
        this.speedOf.set(e, 1.35);
        e.position.x = this.tmp.x;
        e.position.z = this.tmp.z;
        if (e.state === 'patrol' || e.state === 'idle') e.hasMoveTarget = false;
      }
    }
    e.setActive(true);
  }

  private deactivate(e: Enemy): void {
    if (e.agent) {
      this.d.nav.crowd.removeAgent(e.agent);
      e.agent = null;
    }
    e.hasMoveTarget = false;
    e.setActive(false);
  }

  private updateActivation(): void {
    const p = this.target.position;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      // War mode: the whole battle is simulated, wherever the player is.
      const dist = this.warMode ? 0 : e.position.distanceTo(p);
      if (!e.active) {
        if (dist < ACTIVATE && (e.isStatic || this.d.nav.isAreaReady(e.position.x, e.position.z, 24))) this.activate(e);
      } else if (dist > DEACTIVATE && (e.state === 'idle' || e.state === 'patrol')) {
        this.deactivate(e);
      } else if (!e.isStatic && !e.agent && this.d.nav.isAreaReady(e.position.x, e.position.z, 24)) {
        // Activated before its tiles existed: attach to the crowd now.
        this.activate(e);
      }
    }
  }

  /** Keeps a crowd agent at the player so enemies walk around them. */
  private updatePlayerAgent(): void {
    const crowd = this.d.nav.crowd;
    const ref = this.d.nav.closestPoint(this.target.position, this.tmp);
    if (!ref || this.tmp.distanceTo(this.target.position) > 1.2 || !this.target.alive) {
      if (this.playerAgent) {
        crowd.removeAgent(this.playerAgent);
        this.playerAgent = null;
      }
      return;
    }
    if (!this.playerAgent) {
      this.playerAgent = crowd.addAgent(this.tmp, { radius: 0.45, height: 1.8, maxSpeed: 0.01, maxAcceleration: 0.01, updateFlags: 0, separationWeight: 0 });
    } else {
      this.playerAgent.teleport(this.tmp);
    }
  }

  // ---------------------------------------------------------------- frame

  /** Updates the target snapshot (call before `update`). */
  setPlayer(p: { position: Vector3; eye: Vector3; height: number; stance: Combatant['stance']; speed: number; sprinting: boolean; sinceShot: number; alive: boolean }): void {
    const t = this.target;
    t.position.copy(p.position);
    t.eye.copy(p.eye);
    t.center.copy(p.position).setY(p.position.y + p.height * 0.55);
    t.stance = p.stance;
    t.speed = p.speed;
    t.sprinting = p.sprinting;
    t.sinceShot = p.sinceShot;
    t.alive = p.alive;
  }

  update(dt: number, camera: PerspectiveCamera, fogDensity: number): void {
    this.time += dt;
    this.ctx.time = this.time;
    this.camera = camera.position;
    if (dt > 0) {
      this.activationTimer -= dt;
      if (this.activationTimer <= 0) {
        this.activationTimer = 0.5;
        this.updateActivation();
      }
      this.updatePlayerAgent();

      // Squads: shouts and flanking orders.
      for (const s of this.squads) {
        const alertPos = s.pollAlert(this.time);
        if (alertPos) {
          for (const m of s.members) if (m.active && m.position.distanceTo(alertPos) < 90) this.ai.alert(m, alertPos);
        }
        this.ai.orderFlank(s);
      }

      this.gunner.time = this.time;
      for (const e of this.enemies) e.updateTarget(this.time);
      if (this.aiEnabled) {
        for (const e of this.enemies) {
          if (!e.active || !e.alive) continue;
          // Campaign: the player is the only foe.
          if (!this.warMode && e.team !== this.playerTeam) e.foe = this.target;
          this.ai.think(e, dt);
          const foe = e.foe;
          this.gunner.update(e, dt, e.wantFire && foe !== null && foe.alive, e.aimPoint, e.fireError, foe, this.target, this.camera);
        }
        if (this.d.nav.crowd.getActiveAgentCount() > 0) this.d.nav.crowd.update(Math.min(dt, 0.1));
      }
      for (const e of this.enemies) {
        if (!e.active && e.alive) continue;
        if (e.agent && this.aiEnabled) this.syncAgent(e);
        else if (this.aiEnabled) e.velocity.set(0, 0, 0);
        e.animate(dt, this.turnRate);
        if (e.stepped && e.position.distanceToSquared(this.camera) < STEP_AUDIBLE * STEP_AUDIBLE) {
          const intensity = clamp(e.input.speed / 4, 0.25, 1) * (1 - e.input.crouch * 0.5);
          this.d.events.emit('footstep', { position: e.position.clone(), surface: this.d.world.surfaceAt(e.position.x, e.position.z), intensity, byPlayer: false });
        }
      }
    }
    this.render(camera, fogDensity);
  }

  private syncAgent(e: Enemy): void {
    const agent = e.agent as CrowdAgent;
    const p = agent.position();
    const v = agent.velocity();
    const ground = this.d.world.heightAt(p.x, p.z);
    e.position.set(p.x, p.y - ground > 0.6 ? p.y : ground, p.z);
    e.velocity.set(v.x, v.y, v.z);
  }

  private render(camera: PerspectiveCamera, fogDensity: number): void {
    const r = this.renderer;
    r.begin(camera);
    for (const e of this.enemies) {
      if (!e.active && e.alive) continue;
      if (!r.isVisible(e.pose.pelvis)) continue;
      r.draw(e.pose, e.look);
      if (e.flashTimer > 0) r.addFlash(e.pose, 0.42, fogDensity);
    }
    r.end();
  }

  // ---------------------------------------------------------------- orders

  /** Spawns a squad that advances on `target` straight away (extraction waves). */
  spawnAssault(spec: SquadSpawn, target: Vector3): Squad {
    const squad = this.spawnSquad(spec);
    for (const e of squad.members) this.ai.assault(e, target);
    return squad;
  }

  /**
   * War mode: sends a squad to hold or take `pos`. Members still fighting finish their fight first;
   * `changed` re-routes everyone who is not fighting (a new objective).
   */
  orderSquad(squad: Squad, pos: Vector3, changed: boolean): void {
    const fighting = squad.inContact(this.time, 8);
    if (!fighting) {
      squad.lastKnown.copy(pos);
      squad.known = true;
    }
    for (const e of squad.members) {
      if (!e.alive) continue;
      e.home.copy(pos);
      const combat = e.state === 'attack' || e.state === 'cover' || e.state === 'flank';
      if (combat) continue;
      const calm = e.state === 'idle' || e.state === 'patrol' || e.state === 'suspicious';
      if (calm || !e.assault || (changed && !fighting)) this.ai.assault(e, pos);
    }
  }

  /** Sends the mobile survivors of a zone after `target` (counter-attack). */
  hunt(zone: SquadSpawn['zone'], target: Vector3): void {
    for (const [s, z] of this.zones) {
      if (z !== zone) continue;
      for (const e of s.members) this.ai.assault(e, target);
    }
  }

  /** Every enemy loses track of the player (used when respawning at a checkpoint). */
  forgetPlayer(): void {
    for (const e of this.enemies) this.ai.forget(e);
    for (const s of this.squads) s.known = false;
  }

  // ---------------------------------------------------------------- queries

  /** The living enemy of a zone closest to `p`, or null. */
  nearestInZone(zone: SquadSpawn['zone'], p: Vector3): Enemy | null {
    let best: Enemy | null = null;
    let bd = Infinity;
    for (const [s, z] of this.zones) {
      if (z !== zone) continue;
      for (const e of s.members) {
        if (!e.alive) continue;
        const d = e.position.distanceToSquared(p);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
    }
    return best;
  }

  /** Living members of the named squad (-1 if there is no such squad). */
  aliveInSquad(name: string): number {
    const s = this.squads.find((q) => q.name === name);
    return s ? s.aliveCount : -1;
  }

  /** Enemies alive in the given zone (for mission objectives). */
  aliveInZone(zone: SquadSpawn['zone']): number {
    let n = 0;
    for (const [s, z] of this.zones) if (z === zone) n += s.aliveCount;
    return n;
  }

  get stats(): Record<string, number> {
    const out: Record<string, number> = { total: this.enemies.length, alive: 0, active: 0, agents: this.d.nav.crowd.getActiveAgentCount(), kills: this.kills };
    for (const e of this.enemies) {
      if (e.alive) out.alive = (out.alive ?? 0) + 1;
      if (e.active && e.alive) {
        out.active = (out.active ?? 0) + 1;
        const k: EnemyState = e.state;
        out[k] = (out[k] ?? 0) + 1;
      }
    }
    return out;
  }
}
