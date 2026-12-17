import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  LatheGeometry,
  Group as ThreeGroup,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DamageSource, DamageSystem } from '../combat/Damage';
import { enemyOf, hostileMask, TEAM_GROUP, type Team } from '../combat/Teams';
import { isDamageable } from '../combat/Damage';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { Group, groups, type Physics, type RAPIER } from '../core/Physics';
import type { Effects } from '../fx/Effects';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import type { ProjectileDef, ProjectileKind } from './weaponConfig';

export interface ProjectileWorld {
  heightAt(x: number, z: number): number;
  /** Water surface height at (x, z) or -Infinity. */
  waterSurfaceAt(x: number, z: number): number;
}

interface Projectile {
  kind: ProjectileKind;
  def: ProjectileDef;
  mesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  spinAxis: Vector3;
  spin: number;
  travelled: number;
  fuse: number;
  age: number;
  resting: boolean;
  inWater: boolean;
  /** Duds (40 mm rounds that hit before arming) never explode. */
  dud: boolean;
  /** Impact fused (40 mm rounds and rockets) rather than time fused (hand grenades). */
  impact: boolean;
  source: DamageSource;
  trail: number;
  /** Side that fired it (no friendly fire) and the shooter's name for the kill feed. */
  team: Team;
  attacker: string;
  origin: Vector3;
  /** Ray-cast groups and the collider to skip (the player for the player's own rounds). */
  filter: number;
  exclude: RAPIER.Collider | undefined;
}

const KINDS: ProjectileKind[] = ['gl', 'rocket', 'frag', 'stick'];

const MAX = 12;

/**
 * Simulates thrown grenades, 40 mm rounds and B40 rockets: ballistic flight with ray-cast collision,
 * bouncing, water drag, arming distance and fuses. Detonations go through Effects, the DamageSystem
 * and events.
 */
export class Projectiles {
  readonly root = new ThreeGroup();
  /** Called on detonation with the distance to the listener (for camera shake). */
  onExplosion: ((position: Vector3, radius: number) => void) | null = null;
  private readonly items: Projectile[] = [];
  private readonly pool: Record<ProjectileKind, Mesh[]> = { gl: [], rocket: [], frag: [], stick: [] };
  private readonly geo: Record<ProjectileKind, BufferGeometry>;
  private readonly mat: Record<ProjectileKind, MeshStandardMaterial>;
  private readonly dir = new Vector3();
  private readonly tmp = new Vector3();
  private readonly q = new Quaternion();
  /** The player's side (war mode can make the player North Vietnamese). */
  playerTeam: Team = 'us';

  constructor(
    private readonly physics: Physics,
    private readonly world: ProjectileWorld,
    private readonly effects: Effects,
    private readonly damage: DamageSystem,
    private readonly events: EventBus<GameEvents>,
    patcher: MaterialPatcher,
    private readonly exclude: RAPIER.Collider,
  ) {
    this.root.name = 'projectiles';
    const gl = new CylinderGeometry(0.02, 0.02, 0.09, 10);
    gl.rotateX(Math.PI / 2);
    const frag = new SphereGeometry(0.034, 12, 9);
    frag.scale(1, 1.25, 1);
    // Rocket: warhead nose towards -Z with the tail boom behind it.
    const rocket = new LatheGeometry(
      [
        [0, -0.2],
        [0.012, -0.19],
        [0.03, -0.14],
        [0.04, -0.1],
        [0.04, -0.05],
        [0.017, -0.02],
        [0.016, 0.3],
        [0, 0.31],
      ].map(([r, h]) => new Vector2(r, h)),
      14,
    );
    rocket.rotateX(Math.PI / 2);
    const stick = mergeGeometries([new CylinderGeometry(0.025, 0.025, 0.085, 12).translate(0, 0.09, 0), new CylinderGeometry(0.012, 0.012, 0.16, 8)]) ?? frag;
    this.geo = { gl, rocket, frag, stick };
    const metal = patcher.patch(new MeshStandardMaterial({ color: new Color(0.42, 0.36, 0.18), metalness: 0.7, roughness: 0.45 }), { key: 'proj' });
    const od = patcher.patch(new MeshStandardMaterial({ color: new Color(0.16, 0.18, 0.09), metalness: 0.2, roughness: 0.7 }), { key: 'proj' });
    this.mat = { gl: metal, rocket: od, frag: od, stick: od };
  }

  private makeMesh(kind: ProjectileKind): Mesh {
    return new Mesh(this.geo[kind], this.mat[kind]);
  }

  /** Adds (or removes) hidden-away meshes so that the materials compile during loading. */
  prewarm(on: boolean): void {
    if (on) {
      for (const kind of KINDS) {
        const mesh = this.makeMesh(kind);
        mesh.position.set(0, -1000, 0);
        mesh.userData.prewarm = true;
        this.root.add(mesh);
        this.pool[kind].push(mesh);
      }
    } else {
      for (const child of [...this.root.children]) {
        if (!child.userData.prewarm) continue;
        child.userData.prewarm = false;
        this.root.remove(child);
      }
    }
  }

  get count(): number {
    return this.items.length;
  }

  /**
   * Fires a grenade, 40 mm round or rocket. The player's rounds pass through the player and allies;
   * AI soldiers' rounds (`source` 'enemy', with their `team`) pass through their own side.
   */
  launch(def: ProjectileDef, position: Vector3, velocity: Vector3, source: DamageSource = 'player', team?: Team, attacker = 'Du'): void {
    const side = team ?? this.playerTeam;
    const byPlayer = source === 'player';
    const filter = groups(Group.PROJECTILE, Group.WORLD | (byPlayer ? TEAM_GROUP[enemyOf(side)] : hostileMask(side, this.playerTeam)));
    if (this.items.length >= MAX) this.detonate(0);
    const kind = def.kind;
    const impact = def.fuse <= 0;
    const mesh = this.pool[kind].pop() ?? this.makeMesh(kind);
    mesh.castShadow = false;
    mesh.position.copy(position);
    this.root.add(mesh);
    this.items.push({
      kind,
      def,
      mesh,
      pos: position.clone(),
      vel: velocity.clone(),
      spinAxis: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      spin: impact ? 0 : 9 + Math.random() * 6,
      travelled: 0,
      fuse: def.fuse,
      age: 0,
      resting: false,
      inWater: false,
      dud: false,
      impact,
      source,
      trail: 0,
      team: side,
      attacker,
      origin: position.clone(),
      filter,
      exclude: byPlayer ? this.exclude : undefined,
    });
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i] as Projectile;
      p.age += dt;
      if (!p.impact) {
        p.fuse -= dt;
        if (p.fuse <= 0) {
          this.detonate(i);
          continue;
        }
      }
      if (p.dud && p.age > 20) {
        this.remove(i);
        continue;
      }
      if (!p.resting) {
        // Sub-step fast rounds so collisions stay exact.
        const speed = p.vel.length();
        const steps = Math.min(8, Math.max(1, Math.ceil((speed * dt) / 2)));
        const h = dt / steps;
        let exploded = false;
        for (let s = 0; s < steps && !exploded && !p.resting; s++) exploded = this.step(p, h);
        if (exploded) {
          this.detonate(i);
          continue;
        }
      }
      // Orientation: rounds point along their velocity, grenades tumble.
      if (p.impact && !p.resting && p.vel.lengthSq() > 1) {
        this.dir.copy(p.vel).normalize();
        p.mesh.quaternion.setFromUnitVectors(this.tmp.set(0, 0, -1), this.dir);
        if (p.kind === 'rocket' && !p.dud && !p.inWater) {
          p.trail -= dt;
          if (p.trail <= 0) {
            p.trail = 0.016;
            this.effects.rocketTrail(p.pos, this.dir);
          }
        }
      } else if (!p.resting && p.spin > 0) {
        this.q.setFromAxisAngle(p.spinAxis, p.spin * dt);
        p.mesh.quaternion.premultiply(this.q);
      }
      p.mesh.position.copy(p.pos);
    }
  }

  /** Advances one projectile; returns true when it should detonate now. */
  private step(p: Projectile, h: number): boolean {
    const g = p.def.gravity * (p.inWater ? 0.25 : 1);
    p.vel.y -= g * h;
    if (p.inWater) p.vel.multiplyScalar(Math.exp(-4 * h));
    const len = p.vel.length() * h;
    if (len < 1e-5) return false;
    this.dir.copy(p.vel).normalize();
    const hit = this.physics.raycast(p.pos, this.dir, len + 0.03, p.filter, p.exclude);

    // Water entry along this step.
    const next = this.tmp.copy(p.pos).addScaledVector(this.dir, hit ? Math.min(len, hit.distance) : len);
    const surface = this.world.waterSurfaceAt(next.x, next.z);
    if (!p.inWater && next.y < surface) {
      p.inWater = true;
      const splashAt = new Vector3(next.x, surface, next.z);
      if (p.impact && !p.dud && p.travelled >= p.def.armDistance) {
        p.pos.copy(splashAt);
        return true;
      }
      this.effects.waterSplash(splashAt, p.impact ? 0.9 : 0.6);
      this.events.emit('bounce', { position: splashAt, speed: p.vel.length(), kind: 'grenade' });
      if (p.impact) p.dud = true;
      p.vel.multiplyScalar(0.3);
      p.spin *= 0.3;
    }

    if (hit) {
      p.travelled += hit.distance;
      p.pos.copy(p.pos).addScaledVector(this.dir, Math.max(0, hit.distance - 0.03));
      const n = hit.normal;
      if (p.impact) {
        if (!p.dud && p.travelled >= p.def.armDistance) return true;
        // Unarmed: a heavy blunt hit, then it tumbles as a dud.
        const owner = hit.info?.owner;
        if (isDamageable(owner) && owner.alive) {
          owner.applyDamage({
            amount: 60,
            point: hit.point,
            direction: this.dir.clone(),
            source: p.source,
            weapon: p.kind === 'rocket' ? 'b40' : 'm79',
            explosive: false,
            zoneScale: 1,
            team: p.team,
            origin: p.origin,
            attacker: p.attacker,
          });
        }
        p.dud = true;
        p.spin = 12;
      }
      const vn = p.vel.dot(n);
      const impactSpeed = Math.abs(vn);
      if (vn < 0) {
        // Reflect the normal component with restitution, damp the tangential part.
        p.vel.addScaledVector(n, -vn);
        p.vel.multiplyScalar(0.62);
        p.vel.addScaledVector(n, -vn * p.def.restitution);
      }
      p.spin *= 0.6;
      if (impactSpeed > 1.2) {
        this.events.emit('bounce', { position: p.pos.clone(), speed: impactSpeed, kind: 'grenade' });
        if (impactSpeed > 3) this.effects.impact(hit.info?.surface ?? 'mud', hit.point, n, this.dir, 0.35);
      }
      if (n.y > 0.6 && p.vel.length() < 0.8) {
        p.resting = true;
        p.vel.set(0, 0, 0);
      }
      return false;
    }
    p.travelled += len;
    p.pos.copy(next);
    // Safety net against tunnelling through the heightfield.
    const ground = this.world.heightAt(p.pos.x, p.pos.z);
    if (p.pos.y < ground + 0.02) {
      p.pos.y = ground + 0.03;
      if (p.impact && !p.dud && p.travelled >= p.def.armDistance) return true;
      if (p.vel.y < 0) p.vel.y = -p.vel.y * p.def.restitution;
      p.vel.x *= 0.6;
      p.vel.z *= 0.6;
      if (p.vel.length() < 0.8) {
        p.resting = true;
        p.vel.set(0, 0, 0);
      }
    }
    return false;
  }

  private detonate(i: number): void {
    const p = this.items[i] as Projectile;
    const pos = p.pos.clone();
    const surface = this.world.waterSurfaceAt(pos.x, pos.z);
    const onWater = surface > pos.y - 0.4;
    if (onWater) pos.y = Math.max(pos.y, surface);
    const radius = p.def.blastRadius * (p.inWater && surface - p.pos.y > 0.5 ? 0.6 : 1);
    this.effects.explosion(pos, radius, onWater);
    const weapon = p.kind === 'rocket' ? 'b40' : p.kind === 'gl' ? 'm79' : p.kind === 'stick' ? 'stick' : 'grenade';
    this.damage.explosion(pos, radius, p.def.blastDamage, p.source, { team: p.team, origin: p.origin, attacker: p.attacker, weapon });
    this.events.emit('explosion', { position: pos.clone(), radius, byPlayer: p.source === 'player', team: p.team });
    this.onExplosion?.(pos, radius);
    this.remove(i);
  }

  private remove(i: number): void {
    const p = this.items[i] as Projectile;
    this.root.remove(p.mesh);
    this.pool[p.kind].push(p.mesh);
    const last = this.items.pop() as Projectile;
    if (i < this.items.length) this.items[i] = last;
  }
}
