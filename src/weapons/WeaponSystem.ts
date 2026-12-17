import { Color, type PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { isDamageable } from '../combat/Damage';
import { enemyOf, TEAM_GROUP } from '../combat/Teams';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { Input } from '../core/Input';
import { clamp, DEG2RAD, lerp, smoothstep } from '../core/math';
import { Group, groups, type Physics } from '../core/Physics';
import type { Effects } from '../fx/Effects';
import type { PlayerCamera } from '../player/PlayerCamera';
import type { PlayerController } from '../player/PlayerController';
import type { Projectiles } from './Projectiles';
import type { Viewmodel } from './Viewmodel';
import { type Faction, type FireMode, type Loadout, LOADOUTS, type WeaponDef, type WeaponId, WEAPONS } from './weaponConfig';

export interface WeaponWorld {
  /** Water surface height at (x, z) or -Infinity. */
  waterSurfaceAt(x: number, z: number): number;
}

export interface WeaponSystemDeps {
  physics: Physics;
  player: PlayerController;
  playerCamera: PlayerCamera;
  camera: PerspectiveCamera;
  viewCamera: PerspectiveCamera;
  viewmodel: Viewmodel;
  effects: Effects;
  projectiles: Projectiles;
  events: EventBus<GameEvents>;
  world: WeaponWorld;
}

interface Slot {
  def: WeaponDef;
  mag: number;
  reserve: number;
  mode: number;
  owned: boolean;
}

interface MagReload {
  t: number;
  duration: number;
  empty: boolean;
  magOut: boolean;
  magIn: boolean;
}

interface TubeReload {
  phase: 'start' | 'insert' | 'end';
  blend: number;
  insert: number;
  added: boolean;
  interrupt: boolean;
}

interface Cycle {
  t: number;
  delay: number;
  duration: number;
  ejected: boolean;
}

/** HUD-facing snapshot of the weapon state. */
export interface WeaponHudState {
  name: string;
  calibre: string;
  mag: number;
  magazine: number;
  reserve: number;
  mode: FireMode;
  modes: number;
  grenades: number;
  /** Current spread cone half-angle in degrees (for the dynamic crosshair). */
  spread: number;
  ads: number;
  reloading: boolean;
  crosshair: boolean;
}

const MODE_LABEL: Record<FireMode, string> = { auto: 'AUTO', semi: 'HALVAUTO', pump: 'PUMP', single: 'ENKEL' };
export const fireModeLabel = (m: FireMode): string => MODE_LABEL[m];

const TRACER_COLOR = new Color(9, 1.6, 0.6);
const HIP_VIEW_FOV = 55;
const ADS_VIEW_FOV = 50;
const BASE_SENS = 0.0021;

/**
 * Player weapons: inventory and ammunition, firing (hitscan, launcher, thrown), spread and recoil,
 * aiming down sights, reloading, switching and grenade throws. Drives the view model and effects and
 * publishes events for audio, AI hearing and the HUD.
 */
export class WeaponSystem {
  current: WeaponId = 'm16';
  enabled = true;
  private loadout: Loadout = LOADOUTS.us;
  private readonly slots: Record<WeaponId, Slot>;
  private ads = 0;
  private adsWanted = false;
  private equip = 0;
  private switchTarget: WeaponId | null = null;
  private cooldown = 0;
  private burst = 0;
  private sinceShot = 10;
  private bloom = 0;
  private spreadNow = 0;
  private reload: MagReload | null = null;
  private tube: TubeReload | null = null;
  private cycle: Cycle | null = null;
  private autoReload = -1;
  private throwT: number | null = null;
  private throwReleased = false;
  private throwPrev: WeaponId = 'm16';
  private sprintLock = 0;
  private wall = 0;
  private shots = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private triggerHeld = false;
  /** Remaining time and duration of the visible slide / bolt carrier cycle. */
  private boltT = 0;
  private boltDur = 0.09;

  private readonly aim = new Vector3();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly muzzleWorld = new Vector3();
  private readonly q = new Quaternion();
  /** Rounds hit the world and the other side's soldiers (allies are passed through). */
  private hitFilter = groups(Group.PROJECTILE, Group.WORLD | Group.ENEMY);
  private readonly wallFilter = groups(Group.PLAYER, Group.WORLD);

  constructor(private readonly d: WeaponSystemDeps) {
    this.slots = {} as Record<WeaponId, Slot>;
    for (const def of Object.values(WEAPONS)) {
      this.slots[def.id] = { def, mag: def.kind === 'thrown' ? 0 : def.magazine, reserve: def.reserveStart, mode: 0, owned: def.faction === 'us' };
    }
    this.d.viewmodel.setWeapon(this.current);
    this.lastYaw = d.playerCamera.yaw;
    this.lastPitch = d.playerCamera.pitch;
  }

  get def(): WeaponDef {
    return WEAPONS[this.current];
  }

  get faction(): Faction {
    return this.loadout === LOADOUTS.nva ? 'nva' : 'us';
  }

  /** Equips one side's weapons with full starting ammunition. */
  setLoadout(faction: Faction): void {
    this.loadout = LOADOUTS[faction];
    this.hitFilter = groups(Group.PROJECTILE, Group.WORLD | TEAM_GROUP[enemyOf(faction)]);
    for (const s of Object.values(this.slots) as Slot[]) {
      s.owned = this.loadout.slots.includes(s.def.id) || this.loadout.grenade === s.def.id;
      s.mag = s.def.kind === 'thrown' ? 0 : s.def.magazine;
      s.reserve = s.def.reserveStart;
      s.mode = 0;
    }
    this.current = this.loadout.slots[0] as WeaponId;
    this.switchTarget = null;
    this.reload = null;
    this.tube = null;
    this.cycle = null;
    this.throwT = null;
    this.autoReload = -1;
    this.equip = 0;
    this.d.viewmodel.setWeapon(this.current);
  }

  get hud(): WeaponHudState {
    const s = this.slots[this.current];
    return {
      name: s.def.name,
      calibre: s.def.calibre,
      mag: s.mag,
      magazine: s.def.magazine,
      reserve: s.reserve,
      mode: s.def.fireModes[s.mode] as FireMode,
      modes: s.def.fireModes.length,
      grenades: this.slots[this.loadout.grenade].reserve,
      spread: this.spreadNow,
      ads: this.ads,
      reloading: this.reload !== null || this.tube !== null,
      crosshair: this.ads < 0.5 && !this.d.player.sprinting && this.throwT === null && this.switchTarget === null,
    };
  }

  /** Adds reserve ammunition (capped); returns the amount actually added. */
  addAmmo(id: WeaponId, amount: number): number {
    const s = this.slots[id];
    if (!s.owned) return 0;
    const add = Math.max(0, Math.min(amount, s.def.reserveMax - s.reserve));
    s.reserve += add;
    return add;
  }

  /** Refills every weapon to at least its starting load and cancels reloads (checkpoint respawn). */
  restock(): void {
    for (const s of Object.values(this.slots) as Slot[]) {
      if (!s.owned) continue;
      if (s.def.kind !== 'thrown') s.mag = s.def.magazine;
      s.reserve = Math.max(s.reserve, s.def.reserveStart);
    }
    this.reload = null;
    this.tube = null;
    this.cycle = null;
    this.autoReload = -1;
    if (this.throwT !== null) {
      this.throwT = null;
      this.d.viewmodel.setWeapon(this.throwPrev);
    }
  }

  /** True when any weapon could take more ammunition. */
  needsAmmo(): boolean {
    return (Object.values(this.slots) as Slot[]).some((s) => s.owned && s.reserve < s.def.reserveMax);
  }

  update(dt: number, input: Input, active: boolean): void {
    const { player, playerCamera, viewmodel } = this.d;
    const slot = this.slots[this.current];
    const def = slot.def;
    player.speedMultiplier = def.moveSpeed;

    // Mouse movement since the last frame, recovered from the camera angles (for weapon sway).
    const mouseDX = -(playerCamera.yaw - this.lastYaw) / BASE_SENS;
    const mouseDY = -(playerCamera.pitch - this.lastPitch) / BASE_SENS;
    this.lastYaw = playerCamera.yaw;
    this.lastPitch = playerCamera.pitch;

    this.cooldown = Math.max(0, this.cooldown - dt);
    this.sinceShot += dt;
    this.sprintLock = player.sprinting ? 0.2 : Math.max(0, this.sprintLock - dt);
    this.bloom = Math.max(0, this.bloom - def.spread.recovery * dt * (this.sinceShot > 0.12 ? 1 : 0.3));

    if (active && this.enabled) this.handleInput(input, slot);

    this.updateSwitch(dt);
    this.updateReload(dt, slot);
    this.updateCycle(dt);
    this.updateThrow(dt);

    // Aim down sights.
    const canAds = this.adsWanted && !player.sprinting && this.reload === null && this.tube === null && this.throwT === null && this.switchTarget === null && def.kind !== 'thrown';
    this.ads = clamp(this.ads + (canAds ? 1 : -1) * (dt / def.adsTime), 0, 1);
    const adsS = smoothstep(0, 1, this.ads);
    player.aiming = canAds && this.ads > 0.3;
    playerCamera.zoom = lerp(1, def.adsZoom, adsS);
    const viewFov = lerp(HIP_VIEW_FOV, ADS_VIEW_FOV, adsS);
    if (Math.abs(this.d.viewCamera.fov - viewFov) > 0.01) {
      this.d.viewCamera.fov = viewFov;
      this.d.viewCamera.updateProjectionMatrix();
    }

    // Pull the weapon back near walls.
    const cam = this.d.camera;
    cam.getWorldDirection(this.aim);
    const hit = this.d.physics.raycast(cam.position, this.aim, 1.0, this.wallFilter, player.collider);
    const wallTarget = hit ? clamp(1 - (hit.distance - 0.35) / 0.6, 0, 1) : 0;
    this.wall += (wallTarget - this.wall) * Math.min(1, dt * 10);

    this.spreadNow = this.computeSpread();

    const r = this.reload;
    const t = this.tube;
    viewmodel.update(
      dt,
      {
        ads: this.ads,
        sprint: player.sprinting,
        speed: player.horizontalSpeed,
        grounded: player.grounded,
        stance: player.stance,
        bobPhase: playerCamera.bobPhase,
        bobAmp: clamp(player.grounded ? player.horizontalSpeed / 4.2 : 0, 0, 1.6),
        mouseDX,
        mouseDY,
        equip: this.throwT !== null ? 1 : this.equip,
        reload: r ? r.t / r.duration : t ? t.blend : null,
        reloadEmpty: r?.empty ?? false,
        shellInsert: t && t.phase === 'insert' ? t.insert : null,
        cycle: this.cycle ? clamp((this.cycle.t - this.cycle.delay) / this.cycle.duration, 0, 1) : null,
        bolt: this.boltT > 0 ? 1 - this.boltT / this.boltDur : null,
        slideLocked: def.lockOpen && slot.mag === 0,
        magEmpty: slot.mag === 0,
        throwing: this.throwT,
        wall: this.wall,
      },
      this.throwT !== null ? this.loadout.grenade : this.current,
    );
  }

  // ------------------------------------------------------------------ input

  private handleInput(input: Input, slot: Slot): void {
    const def = slot.def;
    this.adsWanted = input.isMouseDown(2);

    // Weapon selection.
    const slots = this.loadout.slots;
    for (let i = 0; i < slots.length; i++) {
      if (input.wasPressed(`weapon${i + 1}` as 'weapon1')) this.requestSwitch(slots[i] as WeaponId);
    }
    const wheel = input.consumeWheel();
    if (wheel !== 0 && this.throwT === null) {
      const from = this.switchTarget ?? this.current;
      const owned = slots.filter((id) => this.slots[id].owned);
      const idx = owned.indexOf(from);
      const next = owned[(idx + (wheel > 0 ? 1 : -1) + owned.length) % owned.length];
      if (next) this.requestSwitch(next);
    }

    if (input.wasPressed('fireMode') && def.fireModes.length > 1) {
      slot.mode = (slot.mode + 1) % def.fireModes.length;
      this.d.events.emit('fireMode', { weapon: def.id, mode: MODE_LABEL[def.fireModes[slot.mode] as FireMode] });
    }

    if (input.wasPressed('reload')) this.startReload(slot);

    if (input.wasPressed('grenade')) this.startThrow();

    const down = input.isMouseDown(0);
    const pressed = input.wasMousePressed(0);
    if (!down) {
      if (this.triggerHeld) this.burst = 0;
      this.triggerHeld = false;
    }
    if (!down && !pressed) return;

    // Firing interrupts a tube reload after the current shell.
    if (this.tube && pressed && slot.mag > 0) this.tube.interrupt = true;
    if (!this.canFire()) return;

    const mode = def.fireModes[slot.mode] as FireMode;
    const wantsShot = mode === 'auto' ? down : pressed;
    if (!wantsShot || this.cooldown > 0) return;
    if (slot.mag <= 0) {
      if (pressed) {
        this.d.events.emit('dryFire', { weapon: def.id });
        this.cooldown = 0.25;
        if (slot.reserve > 0) this.startReload(slot);
      }
      return;
    }
    this.triggerHeld = true;
    this.fire(slot);
  }

  private canFire(): boolean {
    return (
      this.equip >= 1 &&
      this.switchTarget === null &&
      this.throwT === null &&
      this.reload === null &&
      this.tube === null &&
      this.cycle === null &&
      this.autoReload < 0 &&
      !this.d.player.sprinting &&
      this.sprintLock <= 0 &&
      this.def.kind !== 'thrown'
    );
  }

  requestSwitch(id: WeaponId): void {
    if (!this.slots[id].owned || this.throwT !== null) return;
    if (id === this.current && this.switchTarget === null) return;
    if (id === this.current) {
      this.switchTarget = null;
      return;
    }
    this.reload = null;
    this.tube = null;
    this.cycle = null;
    this.autoReload = -1;
    this.switchTarget = id;
  }

  private updateSwitch(dt: number): void {
    if (this.switchTarget !== null) {
      this.equip -= dt / (this.def.equipTime * 0.45);
      if (this.equip <= 0) {
        this.equip = 0;
        this.current = this.switchTarget;
        this.switchTarget = null;
        this.d.viewmodel.setWeapon(this.current);
        this.bloom = 0;
        this.burst = 0;
        this.d.events.emit('weaponSwitch', { weapon: this.current });
        const s = this.slots[this.current];
        if (s.mag === 0 && s.reserve > 0 && s.def.kind === 'launcher') this.autoReload = 0.5;
      }
    } else if (this.equip < 1) {
      this.equip = Math.min(1, this.equip + dt / this.def.equipTime);
    }
  }

  // ------------------------------------------------------------------ firing

  private computeSpread(): number {
    const { player } = this.d;
    const sp = this.def.spread;
    const adsS = smoothstep(0, 1, this.ads);
    const stance = player.stance === 'crouch' ? sp.crouch : player.stance === 'prone' ? sp.prone : 1;
    const speed = clamp(player.horizontalSpeed / 4.2, 0, 1.5);
    let s = lerp(sp.hip, sp.ads, adsS) * stance;
    s += sp.move * speed * (1 - adsS * 0.5);
    if (!player.grounded) s += sp.air;
    s += this.bloom * (1 - adsS * 0.4);
    return s;
  }

  private fire(slot: Slot): void {
    const { camera, playerCamera, player, events, effects, viewmodel } = this.d;
    const def = slot.def;
    slot.mag--;
    this.cooldown = 60 / def.rpm;
    this.sinceShot = 0;
    this.burst++;
    this.shots++;

    camera.getWorldDirection(this.aim);
    const origin = camera.position;
    this.viewToWorld(viewmodel.getMuzzle(this.tmp), this.muzzleWorld);

    const spread = this.computeSpread();
    if (def.kind === 'hitscan') {
      for (let i = 0; i < def.pellets; i++) {
        this.coneSample(this.aim, spread, this.dir);
        if (def.pellets > 1) this.coneSample(this.dir, def.pelletSpread, this.dir);
        const tracer = def.tracerEvery > 0 && i === 0 && this.shots % def.tracerEvery === 0;
        this.trace(def, origin, this.dir, tracer);
      }
    } else if (def.kind === 'launcher' && def.projectile) {
      this.coneSample(this.aim, spread, this.dir);
      const start = this.tmp2.copy(origin).addScaledVector(this.dir, 0.4);
      const vel = this.dir.clone().multiplyScalar(def.projectile.speed).addScaledVector(player.velocity, 0.5);
      this.d.projectiles.launch(def.projectile, start, vel);
      this.autoReload = slot.reserve > 0 ? 0.45 : -1;
      if (def.projectile.kind === 'rocket') {
        // Backblast: a cloud of dust and smoke behind the shooter.
        const back = this.tmp.copy(this.aim).negate();
        effects.backblast(this.tmp2.copy(origin).addScaledVector(back, 0.8), back);
      }
    }

    this.bloom = Math.min(def.spread.maxBloom, this.bloom + def.spread.perShot);

    // Recoil: climbs with consecutive shots; aiming, crouching and lying down steady the weapon.
    const r = def.recoil;
    const adsS = smoothstep(0, 1, this.ads);
    const stance = player.stance === 'prone' ? 0.55 : player.stance === 'crouch' ? 0.82 : 1;
    const mult = lerp(1, 0.72, adsS) * stance;
    const growth = Math.min((this.burst - 1) * r.growth, r.maxGrowth);
    const pitch = r.pitch * (1 + growth) * mult * (0.85 + Math.random() * 0.3);
    const yaw = ((Math.random() * 2 - 1) * r.yaw + r.yawBias) * mult;
    playerCamera.addRecoil(pitch * DEG2RAD, -yaw * DEG2RAD, r.recovery);
    playerCamera.addShake(r.shake * mult);
    viewmodel.kick(r, lerp(1, 0.55, adsS) * stance);

    viewmodel.showFlash(def.flashSize);
    if (def.flashSize > 0) effects.muzzle(this.muzzleWorld, this.aim, def.flashSize, def.flashLight);

    if (def.fireModes[0] === 'pump') {
      this.cycle = { t: 0, delay: 0.16, duration: 0.42, ejected: false };
    } else {
      if (def.casing !== 'none') this.ejectCasing(def);
    }
    if (def.boltCycle) {
      this.boltDur = Math.min(0.09, (60 / def.rpm) * 0.85);
      this.boltT = this.boltDur;
    }

    events.emit('shot', {
      position: origin.clone(),
      direction: this.aim.clone(),
      weapon: def.id,
      profile: def.sound.profile,
      loudness: def.loudness,
      byPlayer: true,
    });
  }

  private ejectCasing(def: WeaponDef): void {
    const { camera, viewmodel, player, effects } = this.d;
    const pos = this.viewToWorld(viewmodel.getEject(this.tmp), this.tmp2);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const back = this.tmp.set(0, 0, 1).applyQuaternion(camera.quaternion);
    const side = def.casing === 'shell' ? 1.8 : 2.4;
    const vel = new Vector3()
      .addScaledVector(this.right, side + Math.random() * 1.2)
      .addScaledVector(this.up, 1.4 + Math.random() * 1.0)
      .addScaledVector(back, 0.3 + Math.random() * 0.6)
      .add(player.velocity);
    viewmodel.getWeaponQuaternion(this.q).premultiply(camera.quaternion);
    effects.casings.eject(def.casing, pos, vel, this.q);
  }

  /** Hitscan trace with water detection and penetration through thatch. */
  private trace(def: WeaponDef, start: Vector3, dir: Vector3, tracer: boolean): void {
    const { physics, player, effects, events } = this.d;
    const origin = this.tmp2.copy(start);
    let remaining = def.range;
    let travelled = 0;
    let penetration = 1;
    let end: Vector3 | null = null;
    for (let pass = 0; pass < 3; pass++) {
      const hit = physics.raycast(origin, dir, remaining, this.hitFilter, player.collider);
      const dist = hit ? hit.distance : remaining;
      const water = this.waterEntry(origin, dir, Math.min(dist, 220));
      if (water) {
        effects.waterSplash(water, def.pellets > 1 ? 0.25 : 0.4);
        events.emit('impact', { position: water.clone(), normal: new Vector3(0, 1, 0), surface: 'water', byPlayer: true });
        end = water;
        break;
      }
      if (!hit) {
        end = origin.clone().addScaledVector(dir, Math.min(remaining, 400));
        break;
      }
      travelled += hit.distance;
      const surface = hit.info?.surface ?? 'mud';
      const owner = hit.info?.owner;
      if (isDamageable(owner) && owner.alive) {
        const falloff = def.falloffEnd > def.falloffStart ? 1 - smoothstep(def.falloffStart, def.falloffEnd, travelled) * (1 - def.minDamageScale) : 1;
        const zone = hit.info?.damageScale ?? 1;
        owner.applyDamage({
          amount: def.damage * falloff * zone * penetration,
          point: hit.point,
          direction: dir.clone(),
          source: 'player',
          weapon: def.id,
          explosive: false,
          zoneScale: zone,
        });
        events.emit('hitConfirm', { kill: !owner.alive, headshot: zone >= 2 });
        effects.impact('flesh', hit.point, hit.normal, dir, def.impactScale);
      } else {
        effects.impact(surface, hit.point, hit.normal, dir, def.impactScale);
      }
      events.emit('impact', { position: hit.point.clone(), normal: hit.normal.clone(), surface, byPlayer: true });
      end = hit.point;
      if ((surface === 'thatch' || surface === 'foliage') && pass < 2) {
        origin.copy(hit.point).addScaledVector(dir, 0.08);
        remaining -= hit.distance + 0.08;
        penetration *= 0.6;
        continue;
      }
      break;
    }
    if (tracer && end) {
      const from = this.muzzleWorld;
      const v = this.tmp.copy(end).sub(from);
      const len = v.length();
      if (len > 2) this.d.effects.tracers.fire(from, v.divideScalar(len), len, TRACER_COLOR);
    }
  }

  /** First point where the ray enters water within `maxDist`, or null. */
  private waterEntry(origin: Vector3, dir: Vector3, maxDist: number): Vector3 | null {
    if (dir.y > 0.05) return null;
    const w = this.d.world;
    if (origin.y < w.waterSurfaceAt(origin.x, origin.z)) return null;
    const step = 0.75;
    let prev = 0;
    for (let t = step; t <= maxDist + step * 0.5; t += step) {
      const d = Math.min(t, maxDist);
      const x = origin.x + dir.x * d;
      const z = origin.z + dir.z * d;
      if (origin.y + dir.y * d < w.waterSurfaceAt(x, z)) {
        // Refine between the last dry sample and this one.
        let a = prev;
        let b = d;
        for (let i = 0; i < 6; i++) {
          const m = (a + b) / 2;
          const mx = origin.x + dir.x * m;
          const mz = origin.z + dir.z * m;
          if (origin.y + dir.y * m < w.waterSurfaceAt(mx, mz)) b = m;
          else a = m;
        }
        const px = origin.x + dir.x * b;
        const pz = origin.z + dir.z * b;
        return new Vector3(px, w.waterSurfaceAt(px, pz), pz);
      }
      prev = d;
    }
    return null;
  }

  /** Random direction inside a cone of half-angle `deg` around `axis` (uniform over the disc). */
  private coneSample(axis: Vector3, deg: number, out: Vector3): Vector3 {
    if (deg <= 0) return out.copy(axis);
    const a = this.tmp.copy(axis);
    const helper = Math.abs(a.y) < 0.95 ? this.up.set(0, 1, 0) : this.up.set(1, 0, 0);
    this.right.crossVectors(a, helper).normalize();
    this.up.crossVectors(this.right, a).normalize();
    const r = Math.tan(deg * DEG2RAD) * Math.sqrt(Math.random());
    const phi = Math.random() * Math.PI * 2;
    return out
      .copy(a)
      .addScaledVector(this.right, Math.cos(phi) * r)
      .addScaledVector(this.up, Math.sin(phi) * r)
      .normalize();
  }

  /**
   * Converts a point in view-model space (view camera at the origin) to the world point that appears
   * at the same place on screen, at the same depth in front of the world camera.
   */
  private viewToWorld(p: Vector3, out: Vector3): Vector3 {
    const { camera, viewCamera } = this.d;
    const depth = Math.max(0.05, -p.z);
    const ndc = out.copy(p).applyMatrix4(viewCamera.projectionMatrix);
    const tanW = Math.tan((camera.fov * DEG2RAD) / 2);
    out.set(ndc.x * depth * tanW * camera.aspect, ndc.y * depth * tanW, -depth);
    return out.applyMatrix4(camera.matrixWorld);
  }

  // ------------------------------------------------------------------ reloading

  private startReload(slot: Slot): void {
    const def = slot.def;
    if (def.kind === 'thrown' || this.reload || this.tube || this.throwT !== null || this.switchTarget !== null) return;
    if (slot.mag >= def.magazine || slot.reserve <= 0) return;
    if (def.reloadPerRound > 0) {
      this.tube = { phase: 'start', blend: 0, insert: 0, added: false, interrupt: false };
    } else {
      const empty = slot.mag === 0;
      this.reload = { t: 0, duration: empty ? def.reloadEmptyTime : def.reloadTime, empty, magOut: false, magIn: false };
    }
    this.cycle = null;
    this.burst = 0;
    this.d.events.emit('reload', { weapon: def.id, stage: 'start' });
  }

  private updateReload(dt: number, slot: Slot): void {
    const def = slot.def;
    const events = this.d.events;
    if (this.autoReload >= 0) {
      this.autoReload -= dt;
      if (this.autoReload < 0) this.startReload(slot);
    }
    const r = this.reload;
    if (r) {
      r.t += dt;
      const k = r.t / r.duration;
      const [outAt, inAt] = def.reloadMarks;
      if (!r.magOut && k >= outAt) {
        r.magOut = true;
        events.emit('reload', { weapon: def.id, stage: 'magOut' });
      }
      if (!r.magIn && k >= inAt) {
        r.magIn = true;
        events.emit('reload', { weapon: def.id, stage: 'magIn' });
      }
      if (k >= 1) {
        const take = Math.min(def.magazine - slot.mag, slot.reserve);
        slot.mag += take;
        slot.reserve -= take;
        this.reload = null;
        events.emit('reload', { weapon: def.id, stage: 'end' });
      }
    }
    const t = this.tube;
    if (t) {
      if (t.phase === 'start') {
        t.blend = Math.min(1, t.blend + dt / 0.3);
        if (t.blend >= 1) {
          t.phase = 'insert';
          t.insert = 0;
          t.added = false;
        }
      } else if (t.phase === 'insert') {
        t.insert += dt / def.reloadPerRound;
        if (!t.added && t.insert >= 0.62) {
          t.added = true;
          slot.mag++;
          slot.reserve--;
          events.emit('reload', { weapon: def.id, stage: 'round' });
        }
        if (t.insert >= 1) {
          if (!t.interrupt && slot.mag < def.magazine && slot.reserve > 0) {
            t.insert = 0;
            t.added = false;
          } else {
            t.phase = 'end';
          }
        }
      } else {
        t.blend = Math.max(0, t.blend - dt / 0.28);
        if (t.blend <= 0) {
          this.tube = null;
          events.emit('reload', { weapon: def.id, stage: 'end' });
        }
      }
    }
  }

  private updateCycle(dt: number): void {
    if (this.boltT > 0) this.boltT = Math.max(0, this.boltT - dt);
    const c = this.cycle;
    if (!c) return;
    const before = c.t;
    c.t += dt;
    if (before < c.delay && c.t >= c.delay) this.d.events.emit('pump', { weapon: this.current });
    const k = (c.t - c.delay) / c.duration;
    if (!c.ejected && k >= 0.4) {
      c.ejected = true;
      this.ejectCasing(this.def);
    }
    if (k >= 1) this.cycle = null;
  }

  // ------------------------------------------------------------------ grenades

  private startThrow(): void {
    const g = this.slots[this.loadout.grenade];
    if (g.reserve <= 0 || this.throwT !== null || this.switchTarget !== null) return;
    this.reload = null;
    this.tube = null;
    this.cycle = null;
    this.throwT = 0;
    this.throwReleased = false;
    this.throwPrev = this.current;
    this.d.viewmodel.setWeapon(this.loadout.grenade);
  }

  private updateThrow(dt: number): void {
    if (this.throwT === null) return;
    this.throwT += dt / 0.85;
    if (!this.throwReleased && this.throwT >= 0.5) {
      this.throwReleased = true;
      const { camera, player, physics, projectiles, events } = this.d;
      const g = this.slots[this.loadout.grenade];
      g.reserve--;
      camera.getWorldDirection(this.aim);
      this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      const def = g.def.projectile;
      if (def) {
        const dir = this.dir.copy(this.aim).addScaledVector(this.up.set(0, 1, 0), 0.18).normalize();
        const start = this.tmp2.copy(camera.position).addScaledVector(this.aim, 0.45).addScaledVector(this.right, 0.12);
        // Do not spawn the grenade inside a wall right in front of the player.
        const toStart = this.tmp.copy(start).sub(camera.position);
        const len = toStart.length();
        const block = physics.raycast(camera.position, toStart.divideScalar(len), len + 0.1, groups(Group.PROJECTILE, Group.WORLD), player.collider);
        if (block) start.copy(camera.position).addScaledVector(toStart, Math.max(0, block.distance - 0.15));
        const vel = dir.multiplyScalar(def.speed).add(player.velocity);
        projectiles.launch(def, start, vel);
        events.emit('grenadeThrow', { position: start.clone() });
      }
    }
    if (this.throwT >= 1) {
      this.throwT = null;
      this.d.viewmodel.setWeapon(this.throwPrev);
      this.equip = 0.25;
    }
  }
}
