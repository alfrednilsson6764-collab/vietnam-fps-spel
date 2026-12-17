import { Quaternion, Vector3 } from 'three';
import type { CrowdAgent } from 'recast-navigation';
import type { DamageInfo, Damageable } from '../combat/Damage';
import { TEAM_GROUP, type Team } from '../combat/Teams';
import { Group, groups, RAPIER, type Physics } from '../core/Physics';
import { clamp } from '../core/math';
import { Pose, computePose, type PoseInput } from './EnemyPose';
import type { Appearance } from './EnemyRenderer';
import { ENEMY_HEALTH, ENEMY_WEAPONS, HIT_ZONES, type EnemyWeaponDef } from './EnemyTypes';
import type { Combatant } from './Perception';
import type { Squad } from './Squad';

export type EnemyState = 'idle' | 'patrol' | 'suspicious' | 'attack' | 'cover' | 'flank' | 'search' | 'dead';

/**
 * patrol: walks a route. guard: holds a position and looks around. ambush: hides crouched (often in
 * tall grass) and opens fire at close range. garrison: fixed firing post (bunker, tower, doorway).
 */
export type EnemyRole = 'patrol' | 'guard' | 'ambush' | 'garrison';

export interface EnemySpawn {
  position: Vector3;
  facing: number;
  role: EnemyRole;
  look: Appearance;
  route?: Vector3[];
  /** Always kneels (bunker firing slits). */
  kneel?: boolean;
  /** Side (default: North Vietnamese). */
  team?: Team;
  /** Display name for the kill feed. */
  name?: string;
}

const UP = new Vector3(0, 1, 0);
const tmpQ = new Quaternion();
const tmpV = new Vector3();

/**
 * One AI soldier: body, hit boxes, animation inputs and AI memory. In the campaign every soldier is
 * an enemy; in war mode soldiers fight on both sides.
 */
export class Enemy implements Damageable {
  readonly team: Team;
  readonly name: string;
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly pose = new Pose();
  readonly input: PoseInput;
  readonly weapon: EnemyWeaponDef;
  readonly role: EnemyRole;
  readonly look: Appearance;
  readonly home = new Vector3();
  readonly homeYaw: number;
  readonly route: Vector3[];
  health = ENEMY_HEALTH;
  alive = true;
  active = false;
  agent: CrowdAgent | null = null;
  /** True for fixed posts without navigation (bunkers, tower, doorways). */
  readonly isStatic: boolean;
  readonly kneel: boolean;
  /** Seconds since death. */
  deadTime = 0;
  /** Called once when killed (by the manager). */
  onKilled: ((e: Enemy, info: DamageInfo) => void) | null = null;
  onHurt: ((e: Enemy, info: DamageInfo) => void) | null = null;

  /** This soldier as seen by others (updated every frame by the manager). */
  readonly asTarget: Combatant;
  /** The opponent this soldier is currently fighting (the player in the campaign). */
  foe: Combatant | null = null;
  /** Game time of this soldier's last shot (others notice muzzle flashes). */
  lastShot = -99;

  // --- AI memory (owned by EnemyAI) ---
  state: EnemyState = 'idle';
  stateTime = 0;
  awareness = 0;
  /** Where the enemy believes the threat is. */
  readonly threat = new Vector3();
  threatKnown = false;
  /** Ordered to advance on a position (counter-attack, extraction waves): never gives up searching. */
  assault = false;
  /** Time since the foe was last seen by this soldier. */
  lastSeen = Infinity;
  /** True while the foe is visible this perception tick. */
  seesPlayer = false;
  visibility = 0;
  perceptionTimer = Math.random() * 0.25;
  readonly moveTarget = new Vector3();
  hasMoveTarget = false;
  readonly cover = new Vector3();
  coverHigh = false;
  hasCover = false;
  peeking = false;
  coverArrived = false;
  coverTimer = 0;
  routeIndex = 0;
  waitTimer = 0;
  searchCount = 0;
  scanPhase = Math.random() * Math.PI * 2;
  reactionTimer = 0;
  engageTime = 0;
  suppression = 0;
  /** Firing request for the gunner this frame. */
  wantFire = false;
  readonly aimPoint = new Vector3();
  fireError = 1;
  /** Earliest game time of the next cover search. */
  nextCoverSearch = 0;
  /** Earliest game time of the next repositioning move without cover. */
  nextReposition = 0;
  /** Whether this enemy lays down suppressive fire at the last known position. */
  suppressor = false;
  /** Desired facing/aim, approached smoothly. */
  targetYaw: number;
  targetAimYaw: number;
  targetAimPitch = 0;
  crouchTarget = 0;
  speedTarget = 0;
  squad!: Squad;

  // --- weapon state (owned by EnemyGunner) ---
  mag: number;
  burstLeft = 0;
  /** Rounds fired in the current burst (muzzle climb widens the cone). */
  burstShot = 0;
  shotTimer = 0;
  burstTimer = 0;
  reloadTimer = 0;
  /** Set by `animate` on the frame a foot touches down (for footstep sounds). */
  stepped = false;
  flashTimer = 0;
  shots = 0;

  private readonly hitHead: RAPIER.Collider;
  private readonly hitTorso: RAPIER.Collider;
  private readonly hitLegs: RAPIER.Collider[];
  private readonly blocker: RAPIER.Collider;
  private readonly flinchVel = new Vector3();

  constructor(
    private readonly physics: Physics,
    spawn: EnemySpawn,
  ) {
    this.team = spawn.team ?? 'nva';
    this.name = spawn.name ?? 'Fiende';
    this.position.copy(spawn.position);
    this.home.copy(spawn.position);
    this.homeYaw = spawn.facing;
    this.role = spawn.role;
    this.look = spawn.look;
    this.route = spawn.route ?? [];
    this.isStatic = spawn.role === 'garrison';
    this.kneel = spawn.kneel ?? false;
    this.weapon = ENEMY_WEAPONS[spawn.look.weapon];
    this.mag = this.weapon.magazine;
    this.targetYaw = spawn.facing;
    this.targetAimYaw = spawn.facing;
    this.crouchTarget = spawn.role === 'ambush' || spawn.kneel ? 1 : 0;
    this.input = {
      position: this.position,
      yaw: spawn.facing,
      aimYaw: spawn.facing,
      aimPitch: 0,
      speed: 0,
      crouch: this.crouchTarget,
      lowered: 1,
      run: 0,
      recoil: 0,
      flinch: new Vector3(),
      death: 0,
      deathDir: new Vector3(1, 0, 0),
      gait: Math.random(),
      weapon: spawn.look.weapon,
    };

    this.asTarget = {
      position: new Vector3().copy(spawn.position),
      eye: new Vector3().copy(spawn.position),
      center: new Vector3().copy(spawn.position),
      stance: 'stand',
      speed: 0,
      sprinting: false,
      sinceShot: 99,
      alive: true,
      team: this.team,
      name: this.name,
    };

    const group = TEAM_GROUP[this.team];
    // Hit boxes are sensors: bullets (ray casts) find them, characters walk through them.
    const sensor = (desc: RAPIER.ColliderDesc, scale: number): RAPIER.Collider =>
      physics.addCollider(desc.setSensor(true).setCollisionGroups(groups(group, Group.PROJECTILE)).setEnabled(false), {
        surface: 'flesh',
        owner: this,
        damageScale: scale,
      });
    this.hitHead = sensor(RAPIER.ColliderDesc.ball(0.13), HIT_ZONES.head);
    this.hitTorso = sensor(RAPIER.ColliderDesc.cuboid(0.21, 0.27, 0.13), HIT_ZONES.torso);
    this.hitLegs = [sensor(RAPIER.ColliderDesc.capsule(0.3, 0.095), HIT_ZONES.legs), sensor(RAPIER.ColliderDesc.capsule(0.3, 0.095), HIT_ZONES.legs)];
    // Solid body that only the player collides with.
    this.blocker = physics.addCollider(
      RAPIER.ColliderDesc.capsule(0.5, 0.3).setCollisionGroups(groups(group, Group.PLAYER)).setEnabled(false),
      { surface: 'flesh', owner: this, damageScale: 1 },
    );
    computePose(this.input, this.pose);
  }

  get eye(): Vector3 {
    return this.pose.head;
  }

  getCenter(out: Vector3): Vector3 {
    return out.copy(this.pose.pelvis).addScaledVector(this.pose.spine, 0.25);
  }

  /** Refreshes the snapshot other soldiers target. */
  updateTarget(time: number): void {
    const t = this.asTarget;
    t.position.copy(this.position);
    t.eye.copy(this.pose.head);
    this.getCenter(t.center);
    t.stance = this.input.crouch > 0.3 ? 'crouch' : 'stand';
    t.speed = this.input.speed;
    t.sprinting = this.input.run > 0.5;
    t.sinceShot = time - this.lastShot;
    t.alive = this.alive && this.active;
  }

  /** Enables or disables the colliders (dormant and dead enemies have none). */
  setActive(on: boolean): void {
    this.active = on;
    const enable = on && this.alive;
    this.hitHead.setEnabled(enable);
    this.hitTorso.setEnabled(enable);
    for (const c of this.hitLegs) c.setEnabled(enable);
    this.blocker.setEnabled(enable);
  }

  applyDamage(info: DamageInfo): void {
    if (!this.alive) return;
    this.health -= info.amount;
    // Flinch away from the hit.
    tmpV.copy(info.direction).setY(0);
    if (tmpV.lengthSq() > 1e-6) tmpV.normalize();
    const k = clamp(info.amount / 40, 0.25, 1.2) * (info.explosive ? 1.6 : 1);
    this.flinchVel.addScaledVector(tmpV, k * 2.2);
    if (this.health <= 0) {
      this.alive = false;
      this.state = 'dead';
      this.deadTime = 0;
      this.input.deathDir.copy(tmpV.lengthSq() > 1e-6 ? tmpV : this.pose.forward.clone().negate().setY(0).normalize());
      this.setActive(this.active);
      this.onKilled?.(this, info);
      return;
    }
    this.onHurt?.(this, info);
  }

  /** Kick for the weapon recoil (one shot). */
  kick(): void {
    this.input.recoil = Math.min(1, this.input.recoil + 0.55);
    this.flashTimer = 0.05;
  }

  /** Advances animation state (springs, gait, death) and rebuilds the pose and hit boxes. */
  animate(dt: number, turnRate: number): void {
    const inp = this.input;
    if (this.alive) {
      inp.yaw = approachAngle(inp.yaw, this.targetYaw, turnRate * dt);
      inp.aimYaw = approachAngle(inp.aimYaw, this.targetAimYaw, turnRate * 1.4 * dt);
      inp.aimPitch += clamp(this.targetAimPitch - inp.aimPitch, -2.5 * dt, 2.5 * dt);
      inp.crouch += clamp(this.crouchTarget - inp.crouch, -3.5 * dt, 3.5 * dt);
      const speed = Math.hypot(this.velocity.x, this.velocity.z);
      inp.speed += (speed - inp.speed) * Math.min(1, dt * 8);
      const step = 0.5 + 0.13 * Math.min(inp.speed, 4.5);
      const before = inp.gait;
      inp.gait = (inp.gait + (inp.speed * dt) / (2 * step)) % 1;
      // A foot lands at each half cycle.
      this.stepped = inp.speed > 0.6 && Math.floor(inp.gait * 2) !== Math.floor(before * 2);
      const runTarget = clamp((inp.speed - 2.4) / 1.4, 0, 1);
      inp.run += (runTarget - inp.run) * Math.min(1, dt * 5);
    } else {
      this.stepped = false;
      this.deadTime += dt;
      inp.death = Math.min(1, this.deadTime / 1.1);
      inp.speed = 0;
      inp.run = 0;
    }
    // Flinch spring (torso push), sub-stepped so it stays stable at low frame rates.
    const n = Math.max(1, Math.ceil(dt * 60));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      inp.flinch.addScaledVector(this.flinchVel, h);
      this.flinchVel.addScaledVector(inp.flinch, -120 * h).addScaledVector(this.flinchVel, -14 * h);
    }
    inp.recoil = Math.max(0, inp.recoil - dt * 7);
    if (this.flashTimer > 0) this.flashTimer -= dt;
    computePose(inp, this.pose);
    if (this.alive && this.active) this.syncColliders();
  }

  private syncColliders(): void {
    const p = this.pose;
    this.hitHead.setTranslation(p.head);
    tmpQ.setFromUnitVectors(UP, p.spine);
    const c = tmpV.copy(p.pelvis).addScaledVector(p.spine, 0.26);
    this.hitTorso.setTranslation(c);
    this.hitTorso.setRotation(tmpQ);
    for (let i = 0; i < 2; i++) {
      const hip = p.hip[i] as Vector3;
      const ankle = p.ankle[i] as Vector3;
      const leg = this.hitLegs[i] as RAPIER.Collider;
      tmpV.subVectors(hip, ankle);
      const len = tmpV.length();
      tmpQ.setFromUnitVectors(UP, tmpV.divideScalar(Math.max(len, 1e-4)));
      leg.setTranslation(tmpV.addVectors(hip, ankle).multiplyScalar(0.5));
      leg.setRotation(tmpQ);
    }
    this.blocker.setTranslation({ x: this.position.x, y: this.position.y + 0.8, z: this.position.z });
  }

  dispose(): void {
    this.physics.removeCollider(this.hitHead);
    this.physics.removeCollider(this.hitTorso);
    for (const c of this.hitLegs) this.physics.removeCollider(c);
    this.physics.removeCollider(this.blocker);
  }
}

export function approachAngle(a: number, b: number, maxStep: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  if (Math.abs(d) <= maxStep) return b;
  return a + Math.sign(d) * maxStep;
}
