import { Vector3 } from 'three';
import type { DamageInfo } from '../combat/Damage';
import { clamp } from '../core/math';
import type { CoverIndex, CoverSpot } from './CoverIndex';
import type { Enemy } from './Enemy';
import type { DifficultyDef } from './EnemyTypes';
import type { Navigation } from './navigation/Navigation';
import type { Combatant, Perception } from './Perception';
import type { Squad } from './Squad';

/** Movement requests go through the manager, which owns the crowd agents. */
export interface EnemyMover {
  moveTo(e: Enemy, p: Vector3, speed: number): boolean;
  stop(e: Enemy): void;
  /** Horizontal distance to the current move target (Infinity without one). */
  remaining(e: Enemy): number;
}

export interface AIContext {
  time: number;
  /** The player. */
  target: Combatant;
  /**
   * Fills `out` with the opponents worth checking this perception tick (nearest first) and returns
   * how many there are. In the campaign that is just the player.
   */
  candidates(e: Enemy, out: Combatant[]): number;
  nav: Navigation;
  cover: CoverIndex;
  perception: Perception;
  difficulty: DifficultyDef;
  mover: EnemyMover;
  heightAt(x: number, z: number): number;
}

const SPEED = { patrol: 1.35, search: 2.1, cover: 3.9, flank: 4.2, advance: 2.6 };
const CALM = new Set(['idle', 'patrol']);
const COMBAT = new Set(['attack', 'cover', 'flank']);

const tmp = new Vector3();
const tmp2 = new Vector3();
const threatEye = new Vector3();
const spots: CoverSpot[] = [];
const cands: Combatant[] = [];

const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const yawTo = (from: Vector3, to: Vector3): number => Math.atan2(to.x - from.x, to.z - from.z);

/**
 * Enemy behaviour as a state machine: patrol/guard (calm) → suspicious → attack ⇄ cover, flank,
 * search → back to calm. Perception runs a few times per second; the rest every frame.
 */
export class EnemyAI {
  constructor(private readonly ctx: AIContext) {}

  think(e: Enemy, dt: number): void {
    e.stateTime += dt;
    e.lastSeen += dt;
    e.suppression = Math.max(0, e.suppression - dt * 0.35);
    e.wantFire = false;
    this.perceive(e, dt);

    switch (e.state) {
      case 'idle':
      case 'patrol':
        this.calm(e, dt);
        break;
      case 'suspicious':
        this.suspicious(e);
        break;
      case 'attack':
      case 'cover':
        this.combat(e, dt);
        break;
      case 'flank':
        this.flank(e);
        break;
      case 'search':
        this.search(e, dt);
        break;
      case 'dead':
        break;
    }
    if (e.kneel) e.crouchTarget = 1;

    // Body faces the movement direction, otherwise the aim.
    const speed = Math.hypot(e.velocity.x, e.velocity.z);
    if (speed > 0.4) e.targetYaw = Math.atan2(e.velocity.x, e.velocity.z);
    else e.targetYaw = e.targetAimYaw;
  }

  // ---------------------------------------------------------------- perception

  private perceive(e: Enemy, dt: number): void {
    const c = this.ctx;
    e.perceptionTimer -= dt;
    if (e.perceptionTimer > 0) return;
    const interval = 0.2 + Math.random() * 0.08;
    e.perceptionTimer = interval;
    if (e.foe && !e.foe.alive) e.foe = null;
    // Look at the nearest opponents and pick the best target: well seen, close, or the current foe.
    const n = c.candidates(e, cands);
    let vis = 0;
    let best: Combatant | null = null;
    let bestScore = 0;
    for (let i = 0; i < n; i++) {
      const t = cands[i] as Combatant;
      const v = c.perception.visibility(e.eye, e.input.aimYaw, t);
      if (v <= 0.04) continue;
      const score = v * (t === e.foe ? 1.6 : 1) * (1 + 25 / (10 + e.position.distanceTo(t.position)));
      if (score > bestScore) {
        bestScore = score;
        best = t;
        vis = v;
      }
    }
    e.visibility = vis;
    e.seesPlayer = best !== null;
    if (best) {
      e.foe = best;
      const combat = COMBAT.has(e.state);
      // Already alerted soldiers recognise a target much faster.
      const rate = 1.7 * c.difficulty.perception * (combat ? 4 : e.state === 'search' || e.state === 'suspicious' ? 1.8 : 1);
      e.awareness = Math.min(1.5, e.awareness + vis * rate * interval);
      if (e.awareness >= 1) {
        e.lastSeen = 0;
        e.threat.copy(best.position);
        e.threatKnown = true;
        e.squad.reportSighting(c.time, best.position);
        if (!COMBAT.has(e.state)) this.enterCombat(e);
      } else if (e.awareness > 0.3 && (CALM.has(e.state) || e.state === 'search')) {
        this.suspect(e, best.position);
      }
    } else if (!COMBAT.has(e.state)) {
      e.awareness = Math.max(0, e.awareness - interval * 0.05);
    }
  }

  /** Reaction to a sound (shot, explosion, footstep) or a nearby impact at `pos`. */
  hear(e: Enemy, pos: Vector3, strength: number): void {
    if (!e.alive) return;
    const c = this.ctx;
    if (COMBAT.has(e.state)) {
      if (e.lastSeen > 3) {
        e.threat.copy(pos);
        e.squad.reportNoise(c.time, pos);
      }
      return;
    }
    e.awareness = Math.max(e.awareness, Math.min(0.95, 0.35 + strength * 0.6));
    // Soldiers advancing on an objective do not stop to investigate distant noises.
    if (e.assault && strength < 0.9) return;
    e.squad.reportNoise(c.time, pos);
    if (strength >= 0.9) {
      // Close gunfire or an explosion: straight into combat, aiming towards the noise.
      e.threat.copy(pos);
      e.threatKnown = true;
      this.enterCombat(e);
    } else {
      this.suspect(e, pos);
    }
  }

  /** Called when hit: the soldier knows roughly where the shot came from. */
  hurt(e: Enemy, info?: DamageInfo): void {
    const c = this.ctx;
    e.awareness = 1.2;
    e.suppression = Math.min(1, e.suppression + 0.5);
    tmp.copy(info?.origin ?? c.target.position);
    tmp.x += rand(-4, 4);
    tmp.z += rand(-4, 4);
    e.threat.copy(tmp);
    e.threatKnown = true;
    e.squad.reportSighting(c.time - 2, tmp);
    if (!COMBAT.has(e.state)) this.enterCombat(e);
    else if (e.state === 'cover' && e.peeking) {
      e.peeking = false;
      e.coverTimer = rand(1.5, 3);
    }
  }

  /** Bullets landing close by. */
  suppress(e: Enemy, amount: number): void {
    e.suppression = Math.min(1, e.suppression + amount);
  }

  /** Squad shout: alerts the other members. */
  alert(e: Enemy, pos: Vector3): void {
    if (!e.alive || COMBAT.has(e.state)) return;
    e.awareness = Math.max(e.awareness, 0.9);
    e.threat.copy(pos);
    e.threatKnown = true;
    this.enterCombat(e);
  }

  /** Orders a mobile enemy to advance on `target` (counter-attacks, extraction waves). */
  assault(e: Enemy, target: Vector3): void {
    if (!e.alive || e.isStatic) return;
    e.assault = true;
    e.threat.copy(target);
    e.threatKnown = true;
    e.squad.lastKnown.copy(target);
    e.squad.known = true;
    if (COMBAT.has(e.state)) return;
    e.awareness = Math.max(e.awareness, 0.7);
    e.state = 'search';
    e.stateTime = 0;
    e.searchCount = 0;
    e.waitTimer = 0;
    e.hasMoveTarget = false;
  }

  /** Loses track of the player (after a checkpoint respawn): combat turns into a search. */
  forget(e: Enemy): void {
    if (!e.alive) return;
    e.lastSeen = 99;
    e.seesPlayer = false;
    e.awareness = Math.min(e.awareness, 0.5);
    e.squad.lastContact = -Infinity;
    if (!COMBAT.has(e.state)) return;
    if (e.squad.flanker === e) e.squad.flanker = null;
    this.releaseCover(e);
    e.stateTime = 0;
    if (e.isStatic || e.role === 'ambush') {
      e.state = 'idle';
      e.waitTimer = 0;
    } else {
      e.state = 'search';
      e.searchCount = 0;
      e.waitTimer = rand(1, 3);
      e.hasMoveTarget = false;
    }
  }

  private enterCombat(e: Enemy): void {
    const c = this.ctx;
    e.state = 'attack';
    e.stateTime = 0;
    e.engageTime = 0;
    e.reactionTimer = c.difficulty.reaction + rand(0, 0.35);
    e.hasCover = false;
    // With the player in sight, return fire first and look for cover after a couple of bursts.
    e.nextCoverSearch = c.time + (e.seesPlayer ? e.reactionTimer + rand(1.2, 2.6) : rand(0, 0.5));
    // Machine gunners always lay down suppressive fire, some riflemen do; launchers never waste rounds.
    const mg = e.weapon.id === 'rpd' || e.weapon.id === 'm60';
    e.suppressor = !e.weapon.projectile && (mg || Math.random() < 0.35);
    if (!e.isStatic && e.role === 'patrol') c.mover.stop(e);
  }

  private suspect(e: Enemy, pos: Vector3): void {
    if (e.state !== 'suspicious') {
      e.state = 'suspicious';
      e.stateTime = 0;
      e.waitTimer = rand(2.2, 4);
      if (!e.isStatic) this.ctx.mover.stop(e);
    }
    e.threat.copy(pos);
    e.threatKnown = true;
  }

  // ---------------------------------------------------------------- calm

  private calm(e: Enemy, dt: number): void {
    const c = this.ctx;
    e.input.lowered += (this.calmLowered(e) - e.input.lowered) * Math.min(1, dt * 2);
    e.targetAimPitch = -0.08;
    if (e.role === 'patrol' && e.route.length > 0 && !e.isStatic) {
      e.state = 'patrol';
      e.crouchTarget = 0;
      const wp = e.route[e.routeIndex % e.route.length] as Vector3;
      if (e.waitTimer > 0) {
        e.waitTimer -= dt;
        e.scanPhase += dt * 0.6;
        e.targetAimYaw = e.input.yaw + Math.sin(e.scanPhase) * 0.6;
        if (e.waitTimer <= 0) e.routeIndex = (e.routeIndex + 1) % e.route.length;
        return;
      }
      if (!e.hasMoveTarget || e.moveTarget.distanceTo(wp) > 0.5) c.mover.moveTo(e, wp, SPEED.patrol);
      const speed = Math.hypot(e.velocity.x, e.velocity.z);
      if (speed > 0.3) e.targetAimYaw = Math.atan2(e.velocity.x, e.velocity.z);
      if (c.mover.remaining(e) < 1.6) {
        c.mover.stop(e);
        e.waitTimer = rand(2, 5);
      }
      return;
    }
    // Guards and ambushers hold their position and scan their sector; others drift home.
    e.state = 'idle';
    if (!e.isStatic && e.position.distanceTo(e.home) > 2.5) {
      if (!e.hasMoveTarget) c.mover.moveTo(e, e.home, SPEED.patrol);
      const speed = Math.hypot(e.velocity.x, e.velocity.z);
      if (speed > 0.3) e.targetAimYaw = Math.atan2(e.velocity.x, e.velocity.z);
      return;
    }
    if (e.hasMoveTarget && c.mover.remaining(e) < 1.5) c.mover.stop(e);
    e.crouchTarget = e.role === 'ambush' ? 1 : 0;
    e.scanPhase += dt * (e.role === 'ambush' ? 0.25 : 0.35);
    e.targetAimYaw = e.homeYaw + Math.sin(e.scanPhase) * (e.role === 'garrison' ? 0.5 : 0.75);
  }

  private calmLowered(e: Enemy): number {
    if (e.role === 'garrison' || e.role === 'ambush') return 0.35;
    return e.role === 'guard' ? 0.75 : 1;
  }

  private suspicious(e: Enemy): void {
    const c = this.ctx;
    e.input.lowered += (0.3 - e.input.lowered) * 0.1;
    this.aimAt(e, tmp.copy(e.threat).setY(e.threat.y + 1.2));
    e.crouchTarget = e.role === 'patrol' ? 0.5 : e.crouchTarget;
    if (e.stateTime < e.waitTimer) return;
    if (e.awareness < 0.3) {
      e.state = 'idle';
      e.stateTime = 0;
      return;
    }
    if (e.isStatic || e.role === 'ambush') {
      // Hold position, stay alert.
      if (e.stateTime > 12) {
        e.state = 'idle';
        e.awareness = 0.25;
      }
      return;
    }
    // Go and have a look.
    e.state = 'search';
    e.stateTime = 0;
    e.searchCount = 0;
    e.squad.reportNoise(c.time, e.threat);
    c.mover.moveTo(e, e.threat, SPEED.search);
  }

  // ---------------------------------------------------------------- combat

  private combat(e: Enemy, dt: number): void {
    const c = this.ctx;
    const t = e.foe;
    const seen = t !== null && e.lastSeen < 0.45 && t.alive;
    const known0 = e.squad.known ? e.squad.lastKnown : e.threat;
    const dist = e.position.distanceTo(t ? t.position : known0);
    if (seen) e.engageTime += dt;
    e.reactionTimer -= dt;
    e.input.lowered += (0 - e.input.lowered) * Math.min(1, dt * 6);

    // Aim at the player when visible, at the last known position otherwise.
    const known = e.squad.known ? e.squad.lastKnown : e.threat;
    const aim = seen && t ? tmp.copy(t.center) : tmp.copy(known).setY(known.y + 1.1);
    this.aimAt(e, aim);
    e.aimPoint.copy(aim);
    const moving = Math.hypot(e.velocity.x, e.velocity.z) > 1.2;
    const canShoot = e.reactionTimer <= 0 && !moving && (!e.hasCover || e.peeking || e.coverHigh || e.isStatic);
    if (seen && canShoot && dist < e.weapon.range && dist > (e.weapon.minRange ?? 0)) {
      e.wantFire = true;
      // Poorly seen targets (deep foliage, dusk) get a wider cone, capped at double.
      e.fireError = 1 / clamp(e.visibility * 3, 0.5, 1);
    } else if (!seen && e.suppressor && e.lastSeen < 4 && canShoot && e.engageTime > 1.5 && t?.alive) {
      e.wantFire = Math.random() < 0.5 || e.weapon.id === 'rpd' || e.weapon.id === 'm60';
      e.fireError = 2.6;
    }

    // Lost contact: search (mobile) or stay alert (fixed posts).
    if (e.lastSeen > 7 && !e.squad.inContact(c.time, 7)) {
      if (e.isStatic || e.role === 'ambush') {
        if (e.lastSeen > 30) {
          e.state = 'idle';
          e.awareness = 0.4;
        }
        return;
      }
      e.state = 'search';
      e.stateTime = 0;
      e.searchCount = 0;
      e.hasCover = false;
      this.releaseCover(e);
      c.mover.moveTo(e, e.squad.lastKnown, SPEED.search);
      return;
    }

    if (e.isStatic) {
      // Fixed posts duck while reloading or under heavy fire.
      e.crouchTarget = e.kneel ? 1 : e.reloadTimer > 0 || e.suppression > 0.7 ? 0.8 : 0;
      return;
    }

    // Too close for cover games: stand and fight.
    if (dist < 7) {
      if (e.hasMoveTarget) c.mover.stop(e);
      e.crouchTarget = 0;
      e.peeking = true;
      return;
    }

    if (e.state === 'attack') {
      if (c.time >= e.nextCoverSearch) {
        e.nextCoverSearch = c.time + rand(1.5, 2.5);
        if (this.takeCover(e)) return;
      }
      // No cover: kneel and fire, reposition now and then.
      e.crouchTarget = seen ? 0.6 : 0.3;
      e.peeking = true;
      if (c.time >= e.nextReposition) {
        e.nextReposition = c.time + rand(4, 7);
        const ahead = dist > 70;
        if (ahead) {
          // Close the distance towards the last known position.
          tmp2.subVectors(known, e.position).setY(0).normalize().multiplyScalar(18).add(e.position);
          c.mover.moveTo(e, tmp2, SPEED.advance);
        } else if (c.nav.randomPointAround(e.position, 5, tmp2)) {
          c.mover.moveTo(e, tmp2, SPEED.advance);
        }
      } else if (e.hasMoveTarget && c.mover.remaining(e) < 0.8) {
        c.mover.stop(e);
      }
      return;
    }

    // In cover: move there, then alternate hiding and peeking.
    if (!e.coverArrived) {
      e.crouchTarget = 0;
      e.peeking = false;
      if (c.mover.remaining(e) < 0.9) {
        e.coverArrived = true;
        c.mover.stop(e);
        e.coverTimer = rand(0.5, 1.2);
      } else if (e.stateTime > 14) {
        // Could not reach it.
        this.releaseCover(e);
        e.state = 'attack';
      }
      return;
    }
    if (this.coverCompromised(e)) {
      this.releaseCover(e);
      e.state = 'attack';
      e.nextCoverSearch = c.time;
      return;
    }
    e.coverTimer -= dt;
    if (e.coverTimer <= 0) {
      e.peeking = !e.peeking;
      e.coverTimer = e.peeking ? rand(1.8, 3.4) : rand(1.0, 2.4) * (1 + e.suppression);
      if (e.peeking) e.reactionTimer = Math.max(e.reactionTimer, 0.25 + c.difficulty.reaction * 0.3);
      if (e.coverHigh) {
        // Tall cover: stand behind it, step out sideways to fire.
        if (e.peeking) {
          tmp2.subVectors(e.cover, known).setY(0).normalize();
          const sign = Math.random() < 0.5 ? 1 : -1;
          tmp.set(tmp2.z * sign, 0, -tmp2.x * sign).multiplyScalar(1.0).add(e.cover);
          c.mover.moveTo(e, tmp, 1.6);
        } else {
          c.mover.moveTo(e, e.cover, 1.6);
        }
      }
    }
    if (e.hasMoveTarget && c.mover.remaining(e) < 0.25) c.mover.stop(e);
    // Low cover: crouch behind it and rise to a kneel to fire over it.
    if (e.coverHigh) e.crouchTarget = e.peeking ? 0.35 : 0;
    else e.crouchTarget = e.peeking ? 0.45 : 1;
  }

  /** Searches for a cover position against the known threat and moves there. */
  private takeCover(e: Enemy): boolean {
    const c = this.ctx;
    const known = e.squad.known ? e.squad.lastKnown : e.threat;
    threatEye.copy(known).setY(known.y + 1.5);
    const distThreat = e.position.distanceTo(known);
    c.cover.query(e.position.x, e.position.z, 26, spots);
    let best: CoverSpot | null = null;
    let bestScore = Infinity;
    const pos = tmp2;
    let tested = 0;
    spots.sort((a, b) => Math.hypot(a.x - e.position.x, a.z - e.position.z) - Math.hypot(b.x - e.position.x, b.z - e.position.z));
    for (const s of spots) {
      if (tested >= 14) break;
      if (s.user && s.user !== e) continue;
      c.cover.positionFor(s, known, c.heightAt, pos);
      const dThreat = Math.hypot(pos.x - known.x, pos.z - known.z);
      if (dThreat < 9 || dThreat > Math.max(90, distThreat + 15)) continue;
      const dMove = Math.hypot(pos.x - e.position.x, pos.z - e.position.z);
      // Do not run towards the threat by much.
      const towards = distThreat - dThreat;
      if (towards > 8) continue;
      tested++;
      // Must hide the crouched body from the threat.
      tmp.copy(pos).setY(pos.y + (s.high ? 1.3 : 0.85));
      if (c.perception.clearShot(threatEye, tmp)) continue;
      const score = dMove + Math.max(0, towards) * 1.5 + Math.abs(dThreat - 35) * 0.15 + (s.high ? 0 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (!best) return false;
    c.cover.positionFor(best, known, c.heightAt, pos);
    if (!c.mover.moveTo(e, pos, SPEED.cover)) return false;
    this.releaseCover(e);
    best.user = e;
    e.cover.copy(e.moveTarget);
    e.coverHigh = best.high;
    e.hasCover = true;
    e.peeking = false;
    e.coverTimer = rand(0.6, 1.4);
    e.coverArrived = false;
    e.state = 'cover';
    e.stateTime = 0;
    this.coverSpot.set(e, best);
    return true;
  }

  private readonly coverSpot = new Map<Enemy, CoverSpot>();

  releaseCover(e: Enemy): void {
    const s = this.coverSpot.get(e);
    if (s && s.user === e) s.user = null;
    this.coverSpot.delete(e);
    e.hasCover = false;
  }

  /** The foe can see the hidden position (flanked) or is right on top of it. */
  private coverCompromised(e: Enemy): boolean {
    const t = e.foe;
    if (!t || !e.seesPlayer || e.peeking) return false;
    tmp.copy(e.cover).setY(e.cover.y + (e.coverHigh ? 1.3 : 0.85));
    return this.ctx.perception.clearShot(t.eye, tmp) && t.position.distanceTo(e.cover) < 45;
  }

  private flank(e: Enemy): void {
    const c = this.ctx;
    e.input.lowered += (0.2 - e.input.lowered) * 0.1;
    e.crouchTarget = 0;
    const dist = e.foe ? e.position.distanceTo(e.foe.position) : Infinity;
    if (e.lastSeen < 0.4 && dist < 22) {
      // Ran into the player: fight.
      this.endFlank(e);
      return;
    }
    const speed = Math.hypot(e.velocity.x, e.velocity.z);
    if (speed > 0.5) e.targetAimYaw = Math.atan2(e.velocity.x, e.velocity.z);
    if (c.mover.remaining(e) < 2 || e.stateTime > 30) this.endFlank(e);
  }

  private endFlank(e: Enemy): void {
    if (e.squad.flanker === e) e.squad.flanker = null;
    e.state = 'attack';
    e.stateTime = 0;
    e.nextCoverSearch = this.ctx.time;
    e.reactionTimer = Math.max(e.reactionTimer, 0.3);
  }

  /** Orders one member of an engaged squad to work around the player's side. */
  orderFlank(squad: Squad): void {
    const c = this.ctx;
    if (squad.flanker || c.time < squad.nextFlank || !squad.inContact(c.time, 6)) return;
    if (c.time - squad.contactStart < 7) return;
    const candidates = squad.members.filter((m) => m.alive && m.active && !m.isStatic && m.role !== 'ambush' && (m.state === 'attack' || m.state === 'cover'));
    if (candidates.length < 2) return;
    squad.nextFlank = c.time + rand(18, 28);
    const m = candidates[Math.floor(Math.random() * candidates.length)] as Enemy;
    const known = squad.lastKnown;
    // Perpendicular to the line from the squad to the player, on the flanker's side.
    tmp.subVectors(known, m.position).setY(0);
    const d = tmp.length();
    if (d < 15 || d > 110) return;
    tmp.divideScalar(d);
    const sideSign = Math.random() < 0.5 ? 1 : -1;
    const side = tmp2.set(-tmp.z * sideSign, 0, tmp.x * sideSign);
    const goal = new Vector3().copy(known).addScaledVector(side, clamp(d * 0.6, 18, 35)).addScaledVector(tmp, -8);
    const len = c.nav.pathLength(m.position, goal);
    if (!isFinite(len) || len > 150) return;
    this.releaseCover(m);
    if (!c.mover.moveTo(m, goal, SPEED.flank)) return;
    squad.flanker = m;
    m.state = 'flank';
    m.stateTime = 0;
  }

  // ---------------------------------------------------------------- search

  private search(e: Enemy, dt: number): void {
    const c = this.ctx;
    e.input.lowered += (0.25 - e.input.lowered) * 0.08;
    e.crouchTarget = 0;
    const speed = Math.hypot(e.velocity.x, e.velocity.z);
    if (speed > 0.4) e.targetAimYaw = Math.atan2(e.velocity.x, e.velocity.z);
    else {
      e.scanPhase += dt;
      e.targetAimYaw = e.input.yaw + Math.sin(e.scanPhase * 1.3) * 0.9;
    }
    e.targetAimPitch = -0.05;
    if (e.stateTime > 45 && !e.assault) {
      e.state = 'idle';
      e.awareness = 0.3;
      e.waitTimer = 0;
      c.mover.moveTo(e, e.route[e.routeIndex % Math.max(1, e.route.length)] ?? e.home, SPEED.patrol);
      return;
    }
    if (c.mover.remaining(e) < 1.5 || !e.hasMoveTarget) {
      if (e.waitTimer > 0) {
        e.waitTimer -= dt;
        return;
      }
      e.searchCount++;
      if (e.searchCount > 4 && !e.assault) {
        e.stateTime = 99;
        return;
      }
      const centre = e.squad.known ? e.squad.lastKnown : e.threat;
      if (e.assault) {
        // Advancing: short pauses, tighter spread around the objective, quicker pace. Far from the
        // objective (war mode reinforcements) soldiers move at a run without stopping.
        const far = Math.hypot(centre.x - e.position.x, centre.z - e.position.z) > 35;
        e.waitTimer = far ? 0.1 : rand(0.4, 1.4);
        if (c.nav.randomPointAround(centre, far ? 6 : 9, tmp2)) c.mover.moveTo(e, tmp2, far ? SPEED.cover * 0.9 : SPEED.advance);
        return;
      }
      e.waitTimer = rand(1.5, 3.5);
      if (c.nav.randomPointAround(centre, 16, tmp2)) c.mover.moveTo(e, tmp2, SPEED.search * 0.8);
    }
  }

  // ---------------------------------------------------------------- helpers

  private aimAt(e: Enemy, p: Vector3): void {
    const eye = e.eye;
    e.targetAimYaw = yawTo(eye, p);
    const h = Math.hypot(p.x - eye.x, p.z - eye.z);
    e.targetAimPitch = Math.atan2(p.y - eye.y, Math.max(h, 0.1));
  }
}
