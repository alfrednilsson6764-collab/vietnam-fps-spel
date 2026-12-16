import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Euler,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  type PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  type Scene,
  type Texture,
  Vector3,
} from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import { type RecoilDef, type WeaponId, WEAPONS } from './weaponConfig';
import { buildWeaponModel, type ViewMaterialKey, type WeaponModel } from './WeaponModels';
import type { MeshStandardMaterial } from 'three';

/** Everything the animator needs to know about the player and weapon each frame. */
export interface ViewmodelState {
  ads: number;
  sprint: boolean;
  speed: number;
  grounded: boolean;
  stance: 'stand' | 'crouch' | 'prone';
  bobPhase: number;
  bobAmp: number;
  mouseDX: number;
  mouseDY: number;
  /** 0 = lowered out of view, 1 = ready. */
  equip: number;
  /** Reload progress 0..1 (null when not reloading). */
  reload: number | null;
  reloadEmpty: boolean;
  /** Tube magazine: progress of the current shell insertion (null when not inserting). */
  shellInsert: number | null;
  /** Pump cycle progress 0..1 (null when idle). */
  cycle: number | null;
  /** Slide / bolt carrier cycle progress 0..1 (null when idle). */
  bolt: number | null;
  /** Slide or bolt locked back on an empty magazine. */
  slideLocked: boolean;
  /** Nothing chambered (hides the B40 rocket). */
  magEmpty: boolean;
  /** Grenade throw progress 0..1 (null when not throwing). */
  throwing: number | null;
  /** 0..1 how close the muzzle is to a wall. */
  wall: number;
}

function flashTexture(): Texture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.translate(s / 2, s / 2);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  g.addColorStop(0, 'rgba(255,250,230,1)');
  g.addColorStop(0.12, 'rgba(255,200,110,0.85)');
  g.addColorStop(0.32, 'rgba(255,120,30,0.2)');
  g.addColorStop(0.6, 'rgba(255,80,0,0)');
  // Star spikes.
  for (let i = 0; i < 7; i++) {
    ctx.save();
    ctx.rotate((i / 7) * Math.PI * 2 + (i % 2) * 0.2);
    const len = s * (0.3 + (i % 3) * 0.08);
    const spike = ctx.createLinearGradient(0, 0, 0, -len);
    spike.addColorStop(0, 'rgba(255,220,150,0.9)');
    spike.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.beginPath();
    ctx.moveTo(-s * 0.035, 0);
    ctx.lineTo(0, -len);
    ctx.lineTo(s * 0.035, 0);
    ctx.closePath();
    ctx.fillStyle = spike;
    ctx.fill();
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
  ctx.fill();
  const t = new CanvasTexture(c);
  return t;
}

function sideFlashTexture(): Texture {
  const w = 128;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(255,240,200,1)');
  g.addColorStop(0.35, 'rgba(255,170,70,0.75)');
  g.addColorStop(1, 'rgba(255,90,10,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.35);
  ctx.quadraticCurveTo(w * 0.5, 0, w, h * 0.5);
  ctx.quadraticCurveTo(w * 0.5, h, 0, h * 0.65);
  ctx.closePath();
  ctx.fill();
  return new CanvasTexture(c);
}

const tmpV = new Vector3();
const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpQ = new Quaternion();

/**
 * Animates the first-person weapon in its own scene: hip/ADS poses, sway, bob, recoil springs,
 * reloads, pump/slide cycling, sprinting, equip/holster, grenade throws and the muzzle flash.
 */
export class Viewmodel {
  readonly holder = new Group();
  private readonly models = new Map<WeaponId, WeaponModel>();
  private current: WeaponModel;
  private readonly sun = new DirectionalLight(0xffffff, 2);
  private readonly hemi = new HemisphereLight(0xffffff, 0x333333, 1);
  private readonly muzzleLight = new PointLight(0xffa050, 0, 2.5, 2);
  private readonly flash = new Group();
  private flashTime = 0;
  private flashFrames = 0;
  // Springs.
  private kickZ = 0;
  private kickZv = 0;
  private kickR = 0;
  private kickRv = 0;
  private kickYaw = 0;
  private swayX = 0;
  private swayY = 0;
  private time = 0;
  private sprintBlend = 0;
  private crouchBlend = 0;
  private readonly basePos = new Vector3();
  private readonly baseRot = new Euler();
  private readonly adsPos = new Vector3();
  private readonly leftArmRest = new Vector3();
  private readonly leftArmRestRot = new Euler();
  private readonly partRest = new Map<Object3D, { p: Vector3; r: Euler }>();

  constructor(
    private readonly scene: Scene,
    materials: Record<ViewMaterialKey, MeshStandardMaterial>,
    ids: WeaponId[],
  ) {
    for (const id of ids) {
      const m = buildWeaponModel(id, materials);
      m.root.visible = false;
      this.holder.add(m.root);
      this.models.set(id, m);
      for (const part of Object.values(m.parts)) {
        if (part) this.partRest.set(part, { p: part.position.clone(), r: part.rotation.clone() });
      }
      this.partRest.set(m.leftArm, { p: m.leftArm.position.clone(), r: m.leftArm.rotation.clone() });
      this.partRest.set(m.rightArm, { p: m.rightArm.position.clone(), r: m.rightArm.rotation.clone() });
    }
    this.current = this.models.get(ids[0] as WeaponId) as WeaponModel;
    this.current.root.visible = true;
    scene.add(this.holder, this.sun, this.sun.target, this.hemi, this.muzzleLight);

    // Muzzle flash: a front star and two crossed side plumes.
    const star = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({ map: flashTexture(), color: new Color(2.6, 1.8, 1.0), blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, fog: false }),
    );
    star.scale.setScalar(0.6);
    const sideMat = new MeshBasicMaterial({ map: sideFlashTexture(), color: new Color(2.4, 1.6, 0.8), blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, fog: false });
    const sideGeo = new PlaneGeometry(1.6, 0.5);
    sideGeo.translate(0.8, 0, 0);
    sideGeo.rotateY(Math.PI / 2);
    const side1 = new Mesh(sideGeo, sideMat);
    const side2 = new Mesh(sideGeo, sideMat);
    side2.rotation.z = Math.PI / 2;
    this.flash.add(star, side1, side2);
    this.flash.visible = false;
    for (const m of [star, side1, side2]) {
      m.frustumCulled = false;
      m.renderOrder = 10;
    }
    this.setWeapon(ids[0] as WeaponId);
  }

  /** Makes every model (and the flash) visible so that all programs compile up front. */
  prewarm(on: boolean): void {
    for (const m of this.models.values()) m.root.visible = on || m === this.current;
    this.flash.visible = on;
  }

  get model(): WeaponModel {
    return this.current;
  }

  setWeapon(id: WeaponId): void {
    const next = this.models.get(id);
    if (!next) return;
    this.current.root.visible = false;
    this.current = next;
    next.root.visible = true;
    this.basePos.copy(next.hipPosition);
    this.baseRot.copy(next.hipRotation);
    // ADS pose: the sight point lands on the view axis at `eyeRelief` in front of the eye.
    this.adsPos.set(-next.sight.position.x, -next.sight.position.y, -next.sight.position.z - next.eyeRelief);
    const rest = this.partRest.get(next.leftArm) as { p: Vector3; r: Euler };
    this.leftArmRest.copy(rest.p);
    this.leftArmRestRot.copy(rest.r);
    next.muzzle.add(this.flash);
    this.flash.visible = false;
    this.kickZ = this.kickR = this.kickZv = this.kickRv = 0;
  }

  /** Adds recoil impulses to the springs. */
  kick(r: RecoilDef, scale: number): void {
    this.kickZv += r.kickBack * 30 * scale;
    this.kickRv += r.kickRot * 30 * scale;
    this.kickYaw = clamp(this.kickYaw + (Math.random() - 0.5) * r.kickRot * 0.5 * scale, -0.06, 0.06);
  }

  showFlash(size: number): void {
    if (size <= 0) return;
    this.flash.visible = true;
    this.flash.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    this.flash.rotation.z = Math.random() * Math.PI * 2;
    this.flashTime = 0.045;
    this.flashFrames = 2;
    this.muzzleLight.intensity = 3;
  }

  /** Sets lighting from the world: sun direction (world), colours and how much sun reaches the player. */
  setLighting(camera: PerspectiveCamera, sunDir: Vector3, sunColor: Color, sunIntensity: number, sky: Color, ground: Color, hemiIntensity: number, env: Texture | null, envIntensity: number): void {
    tmpQ.copy(camera.quaternion).invert();
    tmpV.copy(sunDir).applyQuaternion(tmpQ);
    this.sun.position.copy(tmpV).multiplyScalar(5);
    this.sun.target.position.set(0, 0, 0);
    this.sun.color.copy(sunColor);
    this.sun.intensity = sunIntensity;
    this.hemi.position.set(0, 1, 0).applyQuaternion(tmpQ);
    this.hemi.color.copy(sky);
    this.hemi.groundColor.copy(ground);
    this.hemi.intensity = hemiIntensity;
    this.scene.environment = env;
    this.scene.environmentIntensity = envIntensity;
  }

  /** Camera-space position of the muzzle (for tracers, smoke, flash light). */
  getMuzzle(out: Vector3): Vector3 {
    this.holder.updateMatrixWorld(true);
    return this.current.muzzle.getWorldPosition(out);
  }

  getEject(out: Vector3): Vector3 {
    this.holder.updateMatrixWorld(true);
    return this.current.eject.getWorldPosition(out);
  }

  /** Rotation of the weapon in camera space. */
  getWeaponQuaternion(out: Quaternion): Quaternion {
    return this.current.root.getWorldQuaternion(out);
  }

  update(dt: number, s: ViewmodelState, id: WeaponId): void {
    this.time += dt;
    const m = this.current;
    const ads = smoothstep(0, 1, s.ads);
    const hipW = 1 - ads;

    // Recoil springs, sub-stepped so that they stay stable at low frame rates.
    const k = 260;
    const c = 26;
    const steps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.kickZv += (-k * this.kickZ - c * this.kickZv) * h;
      this.kickZ += this.kickZv * h;
      this.kickRv += (-k * 0.9 * this.kickR - c * this.kickRv) * h;
      this.kickR += this.kickRv * h;
    }
    this.kickZ = clamp(this.kickZ, -0.03, 0.1);
    this.kickR = clamp(this.kickR, -0.1, 0.22);
    this.kickYaw = damp(this.kickYaw, 0, 12, dt);

    // Mouse sway (lags behind the view).
    const swayScale = 1 - ads * 0.8;
    // Turning right makes the weapon lag behind to the left (and vice versa).
    this.swayX = clamp(damp(this.swayX + clamp(s.mouseDX * 0.0005, -0.04, 0.04), 0, 9, dt), -0.08, 0.08);
    this.swayY = clamp(damp(this.swayY + clamp(s.mouseDY * 0.0005, -0.04, 0.04), 0, 9, dt), -0.08, 0.08);

    this.sprintBlend = damp(this.sprintBlend, s.sprint && s.reload === null ? 1 : 0, 10, dt);
    this.crouchBlend = damp(this.crouchBlend, s.stance === 'stand' ? 0 : 1, 8, dt);

    // Base pose: hip <-> ADS.
    const pos = this.holder.position;
    pos.copy(this.basePos).multiplyScalar(hipW).addScaledVector(this.adsPos, ads);
    const rot = this.holder.rotation;
    rot.set(this.baseRot.x * hipW, this.baseRot.y * hipW, this.baseRot.z * hipW, 'YXZ');

    // Walking bob and idle breathing.
    const bobA = s.bobAmp * (1 - ads * 0.82);
    pos.x += Math.sin(s.bobPhase) * 0.011 * bobA;
    pos.y += -Math.abs(Math.cos(s.bobPhase)) * 0.012 * bobA;
    rot.z += Math.sin(s.bobPhase) * 0.012 * bobA;
    const breath = (1 - ads * 0.7) * (s.stance === 'prone' ? 0.5 : 1);
    pos.y += Math.sin(this.time * 1.3) * 0.0022 * breath;
    rot.x += Math.sin(this.time * 1.3 + 0.4) * 0.004 * breath;

    // Sway.
    rot.y += this.swayX * swayScale * 1.3;
    rot.x += this.swayY * swayScale * 1.0;
    rot.z += this.swayX * swayScale * 0.6;
    pos.x -= this.swayX * swayScale * 0.06;
    pos.y += this.swayY * swayScale * 0.05;

    // Crouched: weapon slightly canted.
    rot.z += this.crouchBlend * 0.04 * hipW;

    // Recoil.
    pos.z += this.kickZ;
    rot.x += this.kickR;
    rot.y += this.kickYaw;

    // Sprint pose: muzzle down and to the left.
    const sp = this.sprintBlend * (1 - ads);
    pos.x += -0.03 * sp;
    pos.y += -0.04 * sp;
    pos.z += 0.03 * sp;
    rot.x += -0.32 * sp;
    rot.y += 0.62 * sp;
    rot.z += 0.25 * sp;
    // Bigger running bob.
    pos.x += Math.sin(s.bobPhase) * 0.02 * sp;
    pos.y += Math.abs(Math.cos(s.bobPhase)) * 0.015 * sp;

    // Near walls: pull the weapon back and point it up.
    const w = s.wall * (1 - ads * 0.6);
    pos.z += 0.12 * w;
    pos.y += -0.03 * w;
    rot.x += 0.5 * w;

    // Equip / holster: lower out of view.
    const eq = smoothstep(0, 1, s.equip);
    pos.y -= (1 - eq) * 0.3;
    rot.x -= (1 - eq) * 0.7;

    this.animateParts(m, id, s, ads);

    // Flash lifetime.
    if (this.flash.visible) {
      this.flashTime -= dt;
      this.flashFrames--;
      if (this.flashTime <= 0 && this.flashFrames <= 0) this.flash.visible = false;
    }
    this.muzzleLight.intensity = damp(this.muzzleLight.intensity, 0, 30, dt);
    if (this.flash.visible) this.muzzleLight.position.copy(this.getMuzzle(tmpV));
  }

  private rest(o: Object3D): { p: Vector3; r: Euler } {
    return this.partRest.get(o) as { p: Vector3; r: Euler };
  }

  private animateParts(m: WeaponModel, id: WeaponId, s: ViewmodelState, ads: number): void {
    const left = m.leftArm;
    left.position.copy(this.leftArmRest);
    left.rotation.copy(this.leftArmRestRot);
    const right = m.rightArm;
    const rr = this.rest(right);
    right.position.copy(rr.p);
    right.rotation.copy(rr.r);
    for (const part of Object.values(m.parts)) {
      if (!part) continue;
      const r = this.rest(part);
      part.position.copy(r.p);
      part.rotation.copy(r.r);
    }
    const t = s.reload;
    const bolt = m.parts.slide ?? m.parts.bolt;

    switch (m.reload) {
      case 'mag':
        if (t !== null) this.animateMagReload(m, id, s, t, bolt);
        break;
      case 'belt':
        if (t !== null) this.animateBeltReload(m, t);
        break;
      case 'clip':
        if (t !== null) this.animateClipReload(m, s, t, bolt);
        break;
      case 'rocket':
        this.animateRocket(m, s, t);
        break;
      case 'break':
        this.animateBreak(m, t, ads);
        break;
      case 'tube':
        this.animateTube(m, s, t);
        break;
      case 'none':
        if (s.throwing !== null) this.animateThrow(m, s.throwing);
        break;
    }

    // Slide / bolt carrier: locked back on an empty magazine, cycling with every shot.
    if (bolt && m.boltTravel > 0 && t === null) {
      if (s.slideLocked) bolt.position.z += m.boltTravel;
      else if (s.bolt !== null) bolt.position.z += m.boltTravel * Math.sin(clamp(s.bolt, 0, 1) * Math.PI);
    }
  }

  /** Detachable magazine: cant the weapon, drop the old magazine, bring up and seat a new one. */
  private animateMagReload(m: WeaponModel, id: WeaponId, s: ViewmodelState, t: number, bolt: Object3D | undefined): void {
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const left = m.leftArm;
    const spec = m.mag ?? { bottom: -0.15, z: -0.06, drop: 0.2 };
    const tilt = smoothstep(0, 0.12, t) * (1 - smoothstep(0.86, 1, t));
    // Cant the weapon clockwise so the magazine well turns towards the support hand.
    rot.z -= 0.5 * tilt;
    rot.y -= 0.18 * tilt;
    rot.x += 0.3 * tilt;
    pos.x -= 0.07 * tilt;
    pos.y += 0.07 * tilt;
    pos.z += 0.02 * tilt;
    const mag = m.parts.mag as Object3D;
    const drop = smoothstep(0.12, 0.3, t);
    const insert = smoothstep(0.52, 0.74, t);
    const magY = t < 0.4 ? -spec.drop * drop * drop : -spec.drop * (1 - insert);
    mag.position.y += magY;
    mag.visible = !(t > 0.3 && t < 0.4);
    // Hand path: rest -> down out of view -> under the new magazine -> back to rest.
    const k1 = smoothstep(0.12, 0.3, t);
    const k2 = smoothstep(0.36, 0.5, t);
    const k3 = smoothstep(0.78, 0.92, t);
    const hand = tmpV.copy(this.leftArmRest).lerp(tmpA.set(spec.z - 0.04, -0.4, spec.z), k1);
    hand.lerp(tmpA.set(0, spec.bottom + magY - 0.02, spec.z), k2);
    hand.lerp(this.leftArmRest, k3);
    left.position.copy(hand);
    if (!s.reloadEmpty || !bolt || m.boltTravel <= 0) return;
    if (WEAPONS[id].lockOpen) {
      // Locked back until the new magazine is in, then released.
      bolt.position.z += m.boltTravel * (1 - smoothstep(0.84, 0.9, t));
    } else {
      // Charging handle racked at the end.
      bolt.position.z += m.boltTravel * smoothstep(0.78, 0.84, t) * (1 - smoothstep(0.86, 0.9, t));
    }
    if (id === 'm16') {
      // Bolt release slap.
      const slap = smoothstep(0.82, 0.86, t) * (1 - smoothstep(0.86, 0.92, t));
      left.position.lerp(tmpA.set(-0.03, 0.04, -0.02), slap);
      rot.z -= 0.04 * slap;
    }
  }

  /** Belt-fed: roll the gun to show the feed tray, lift the cover, lay in a new belt. */
  private animateBeltReload(m: WeaponModel, t: number): void {
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const left = m.leftArm;
    const tilt = smoothstep(0, 0.12, t) * (1 - smoothstep(0.86, 1, t));
    rot.z += 0.3 * tilt;
    rot.x += 0.15 * tilt;
    pos.x -= 0.04 * tilt;
    pos.y += 0.03 * tilt;
    const cover = m.parts.cover as Object3D;
    const open = smoothstep(0.08, 0.2, t) * (1 - smoothstep(0.7, 0.82, t));
    cover.rotation.x = -1.1 * open;
    const belt = m.parts.belt as Object3D;
    belt.visible = t < 0.3 || t > 0.58;
    // Left hand fetches a new belt and lays it on the feed tray.
    const away = smoothstep(0.22, 0.32, t) * (1 - smoothstep(0.5, 0.62, t));
    left.position.y -= 0.25 * away;
    left.position.x -= 0.1 * away;
    const toFeed = smoothstep(0.55, 0.65, t) * (1 - smoothstep(0.75, 0.85, t));
    const c = this.rest(cover).p;
    left.position.lerp(tmpV.set(c.x - 0.05, c.y - 0.008, c.z + 0.07), toFeed * 0.8);
  }

  /** Stripper clip: open the bolt, push ten rounds down from a clip, release the bolt. */
  private animateClipReload(m: WeaponModel, s: ViewmodelState, t: number, bolt: Object3D | undefined): void {
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const left = m.leftArm;
    const tilt = smoothstep(0, 0.12, t) * (1 - smoothstep(0.86, 1, t));
    rot.z += 0.35 * tilt;
    rot.x += 0.12 * tilt;
    pos.x -= 0.035 * tilt;
    pos.y += 0.035 * tilt;
    const open = (s.reloadEmpty ? 1 : smoothstep(0.06, 0.18, t)) * (1 - smoothstep(0.82, 0.88, t));
    if (bolt) bolt.position.z += m.boltTravel * open;
    const clip = m.parts.clip as Object3D;
    const restClip = this.rest(clip).p;
    const up = smoothstep(0.3, 0.45, t);
    const push = smoothstep(0.47, 0.62, t);
    clip.visible = t > 0.3 && t < 0.66;
    clip.position.copy(restClip);
    clip.position.y += -0.3 * (1 - up) - 0.028 * push;
    clip.position.z += 0.06 * (1 - up);
    // Hand: to the bolt handle, down for a clip, presses the rounds in, back to the bolt, rest.
    const handle = tmpA.set(0.035, 0.05, -0.045 + m.boltTravel);
    const hand = tmpV.copy(this.leftArmRest);
    if (bolt) hand.lerp(handle, smoothstep(0.03, 0.12, t) * (1 - smoothstep(0.2, 0.3, t)));
    const atClip = smoothstep(0.24, 0.32, t) * (1 - smoothstep(0.62, 0.7, t));
    hand.lerp(tmpB.set(clip.position.x - 0.01, clip.position.y + 0.075, clip.position.z - 0.02), atClip);
    if (bolt) hand.lerp(handle, smoothstep(0.7, 0.78, t) * (1 - smoothstep(0.86, 0.94, t)));
    left.position.copy(hand);
  }

  /** B40: the rocket is pushed into the muzzle from the front. */
  private animateRocket(m: WeaponModel, s: ViewmodelState, t: number | null): void {
    const rocket = m.parts.rocket as Object3D;
    rocket.visible = !s.magEmpty || (t !== null && t > 0.22);
    if (t === null) return;
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const tilt = smoothstep(0, 0.15, t) * (1 - smoothstep(0.85, 1, t));
    rot.x -= 0.3 * tilt;
    rot.z -= 0.25 * tilt;
    rot.y += 0.2 * tilt;
    pos.y += 0.05 * tilt;
    pos.z += 0.1 * tilt;
    pos.x -= 0.05 * tilt;
    const bring = smoothstep(0.22, 0.48, t);
    const push = smoothstep(0.5, 0.7, t);
    rocket.position.y -= 0.28 * (1 - bring);
    rocket.position.z -= 0.08 * (1 - bring) + 0.1 * (1 - push);
    const hand = tmpV.copy(this.leftArmRest);
    hand.lerp(tmpA.set(-0.05, -0.35, -0.3), smoothstep(0.1, 0.22, t) * (1 - bring));
    hand.lerp(tmpA.copy(rocket.position).add(tmpB.set(-0.035, -0.05, 0.03)), bring * (1 - smoothstep(0.74, 0.88, t)));
    m.leftArm.position.copy(hand);
  }

  /** M79: leaf sight raised when aiming; breaks open to swap the round. */
  private animateBreak(m: WeaponModel, t: number | null, ads: number): void {
    const leaf = m.parts.leaf;
    if (leaf) leaf.rotation.x = -1.45 * (1 - ads);
    if (t === null) return;
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    // Break open: stock down, muzzle drops, the breech rises towards the eye.
    const tilt = smoothstep(0, 0.15, t) * (1 - smoothstep(0.85, 1, t));
    rot.x += 0.3 * tilt;
    rot.z -= 0.25 * tilt;
    pos.x -= 0.05 * tilt;
    pos.y += 0.05 * tilt;
    const open = smoothstep(0.05, 0.2, t) * (1 - smoothstep(0.75, 0.88, t));
    const barrel = m.parts.barrel as Object3D;
    barrel.rotation.x = -0.75 * open;
    const shell = m.parts.shell as Object3D;
    // Spent case pulled out (0.2-0.35), new round pushed in (0.45-0.7), in barrel space.
    const out = smoothstep(0.2, 0.35, t);
    const inn = smoothstep(0.45, 0.7, t);
    shell.visible = (t > 0.18 && t < 0.38) || (t > 0.42 && t < 0.72);
    if (t < 0.4) shell.position.set(0, 0.03 + 0.06 * out * out, -0.05 + 0.13 * out);
    else shell.position.set(0, 0.03 - 0.05 * (1 - inn) * (1 - inn), -0.05 + 0.12 * (1 - inn));
    shell.rotation.set(0, 0, 0);
    barrel.updateMatrix();
    const target = tmpV.copy(shell.position).applyMatrix4(barrel.matrix).add(tmpA.set(-0.03, -0.035, 0.03));
    m.leftArm.position.lerp(target, smoothstep(0.15, 0.3, t) * (1 - smoothstep(0.72, 0.85, t)));
  }

  /** Pump action and the tube magazine loaded shell by shell. */
  private animateTube(m: WeaponModel, s: ViewmodelState, t: number | null): void {
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const left = m.leftArm;
    const pump = m.parts.pump;
    if (pump && s.cycle !== null) {
      const p = Math.sin(clamp(s.cycle, 0, 1) * Math.PI);
      pump.position.z += 0.075 * p;
      left.position.z += 0.075 * p;
      rot.x += 0.03 * p;
    }
    if (t === null) return;
    // For the tube magazine `reload` is a 0..1 blend into the loading pose.
    const tilt = smoothstep(0, 1, t);
    rot.z += 0.55 * tilt;
    rot.x += 0.08 * tilt;
    pos.y += 0.015 * tilt;
    const shell = m.parts.shell as Object3D;
    const si = s.shellInsert;
    if (si !== null) {
      shell.visible = si > 0.05 && si < 0.75;
      const up = smoothstep(0.1, 0.45, si);
      const push = smoothstep(0.45, 0.72, si);
      shell.position.set(0, -0.11 + up * 0.085, -0.02 - push * 0.07);
      left.position.lerp(tmpV.set(-0.005, shell.position.y - 0.035, shell.position.z + 0.03), 0.9 * (1 - smoothstep(0.75, 1, si)));
    } else {
      shell.visible = false;
    }
  }

  /** Raise the grenade into view, wind up past the shoulder, throw forward and follow through. */
  private animateThrow(m: WeaponModel, tt: number): void {
    const pos = this.holder.position;
    const rot = this.holder.rotation;
    const g = m.parts.grenade as Object3D;
    const raise = smoothstep(0, 0.22, tt);
    const wind = smoothstep(0.25, 0.42, tt);
    const swing = smoothstep(0.43, 0.56, tt);
    const after = smoothstep(0.6, 1, tt);
    pos.set(0.13 - 0.04 * raise, -0.24 + 0.14 * raise, -0.3);
    pos.x += 0.15 * wind;
    pos.y += 0.1 * wind;
    pos.z += 0.08 * wind;
    pos.x += -0.2 * swing;
    pos.y += -0.06 * swing;
    pos.z += -0.3 * swing;
    pos.y -= 0.35 * after;
    rot.set(-0.1 + 0.2 * raise + 0.7 * wind - 1.5 * swing, 0.15 * wind, 0.25 * wind - 0.2 * swing, 'YXZ');
    g.visible = tt < 0.5;
  }
}
