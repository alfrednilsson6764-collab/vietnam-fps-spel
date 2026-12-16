import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import type { ParticleSpawn } from '../fx/ParticleSystem';
import type { MaterialPatcher } from '../render/MaterialPatcher';

/**
 * Flight phase. `away`: hidden far off-map. `flying`: following a path. `descending` / `liftoff`:
 * vertical segments at a landing site. `landed`: skids on the ground with the rotor turning.
 */
export type HeliPhase = 'away' | 'landed' | 'liftoff' | 'flying' | 'descending';

export interface HeliWorld {
  heightAt(x: number, z: number): number;
  waterSurfaceAt(x: number, z: number): number;
}

/** Main rotor radius (m). */
const ROTOR_RADIUS = 7.3;
/** Main rotor turns per second at full speed (roughly 320 rpm). */
const ROTOR_HZ = 5.3;
const CRUISE = 32;
const ACCEL = 5;
const DECEL = 3.2;

const OLIVE = new Color(0.17, 0.19, 0.12);
const OLIVE_DARK = new Color(0.11, 0.12, 0.08);
const INTERIOR = new Color(0.025, 0.027, 0.022);
const BLADE = new Color(0.06, 0.06, 0.06);
const TIP = new Color(0.75, 0.62, 0.12);
const METAL = new Color(0.22, 0.22, 0.2);

/** Paints a geometry with a vertex colour (all parts share one material per mesh). */
function paint(g: BufferGeometry, c: Color): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new BufferAttribute(col, 3));
  return geo;
}

const m4 = new Matrix4();
const q = new Quaternion();
const eul = new Euler();
const pos = new Vector3();
const ONE = new Vector3(1, 1, 1);

/** Rotates (XYZ Euler) and moves a primitive into place. */
function place(g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): BufferGeometry {
  q.setFromEuler(eul.set(rx, ry, rz));
  m4.compose(pos.set(x, y, z), q, ONE);
  g.applyMatrix4(m4);
  return g;
}

/**
 * A generic olive-drab utility helicopter built from primitives: fuselage with open cargo doors,
 * engine housing, tapered tail boom, skids and spinning main and tail rotors. Flies scripted paths,
 * lands, lifts off, kicks up rotor wash and carries the player out at the end of the mission.
 */
export class Helicopter {
  readonly root = new Group();
  phase: HeliPhase = 'away';
  /** 0..1 rotor speed (also drives the audio later). */
  rotor = 0;
  private rotorTarget = 0;
  private readonly body: Mesh;
  private readonly mainRotor: Group;
  private readonly tailRotor: Group;
  private readonly bladeMat: MeshStandardMaterial;
  private readonly disc: Mesh;
  private readonly discMat: MeshStandardMaterial;
  private rotorAngle = 0;
  private tailAngle = 0;

  // Path following.
  private curve: CatmullRomCurve3 | null = null;
  private length = 0;
  private s = 0;
  private speed = 0;
  private pathDone: (() => void) | null = null;
  // Vertical segments.
  private padY = 0;
  private vTime = 0;
  private vDuration = 1;
  private vFrom = 0;
  private vTo = 0;
  private vDone: (() => void) | null = null;
  private yawTarget = 0;
  /** Yaw of the airframe (forward = (sin yaw, 0, cos yaw)). */
  yaw = 0;
  private pitch = 0;
  private roll = 0;
  private lastYaw = 0;
  private lastSpeed = 0;
  private dustTimer = 0;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly spawn: ParticleSpawn = {
    position: new Vector3(),
    velocity: new Vector3(),
    life: 1,
    size: 1,
    endSize: 3,
    color: new Color(),
    alpha: 0.4,
    gravity: -0.02,
    drag: 1.2,
    collide: false,
  };

  constructor(
    patcher: MaterialPatcher,
    private readonly world: HeliWorld,
  ) {
    this.root.name = 'helicopter';
    const hullMat = patcher.patch(new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.15 }), { wetness: true });
    this.body = new Mesh(this.buildBody(), hullMat);
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.root.add(this.body);

    // Glass: dark tinted canopy panels.
    const glassMat = patcher.patch(new MeshStandardMaterial({ color: new Color(0.05, 0.07, 0.07), roughness: 0.08, metalness: 0.3 }));
    const glass = new Mesh(this.buildGlass(), glassMat);
    this.root.add(glass);

    this.bladeMat = patcher.patch(new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2, transparent: true }));
    this.mainRotor = new Group();
    this.mainRotor.position.set(0, 4.3, 0.15);
    const blades = new Mesh(this.buildMainRotor(), this.bladeMat);
    blades.castShadow = true;
    this.mainRotor.add(blades);
    this.root.add(this.mainRotor);
    // Motion-blur disc, visible when the rotor is fast.
    this.discMat = new MeshStandardMaterial({ color: new Color(0.05, 0.05, 0.05), transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, roughness: 1 });
    this.disc = new Mesh(new CircleGeometry(ROTOR_RADIUS, 48).rotateX(-Math.PI / 2), this.discMat);
    this.disc.position.set(0, 4.32, 0.15);
    this.disc.renderOrder = 3;
    this.root.add(this.disc);

    this.tailRotor = new Group();
    this.tailRotor.position.set(-0.24, 3.0, -9.8);
    this.tailRotor.add(new Mesh(this.buildTailRotor(), this.bladeMat));
    this.root.add(this.tailRotor);
    this.root.visible = false;
  }

  // ---------------------------------------------------------------- model

  private buildBody(): BufferGeometry {
    const parts: BufferGeometry[] = [];
    // Fuselage side profile (z forward, y up) extruded across the width.
    const s = new Shape();
    const profile: [number, number][] = [
      [-2.3, 0.8],
      [2.0, 0.8],
      [2.75, 1.0],
      [3.12, 1.55],
      [3.02, 2.08],
      [2.3, 2.78],
      [-1.6, 2.88],
      [-2.75, 2.58],
      [-3.25, 2.2],
      [-3.25, 1.5],
    ];
    s.moveTo(profile[0]![0], profile[0]![1]);
    for (const [z, y] of profile.slice(1)) s.lineTo(z, y);
    s.closePath();
    const width = 2.2;
    const hull = new ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelSize: 0.16, bevelThickness: 0.16, bevelSegments: 3, curveSegments: 4 });
    hull.rotateY(-Math.PI / 2);
    hull.translate(width / 2, 0, 0);
    parts.push(paint(hull, OLIVE));
    // Open cargo doors: dark interior panels on both sides.
    for (const side of [-1, 1]) {
      parts.push(paint(place(new BoxGeometry(0.05, 1.6, 2.4), side * 1.29, 1.82, -0.35), INTERIOR));
    }
    // Floor visible through the doors.
    parts.push(paint(place(new BoxGeometry(2.4, 0.06, 2.5), 0, 0.98, -0.35), OLIVE_DARK));
    // Engine housing and exhaust.
    parts.push(paint(place(new BoxGeometry(1.2, 0.72, 3.3), 0, 3.22, -0.9), OLIVE));
    parts.push(paint(place(new CylinderGeometry(0.28, 0.32, 0.9, 12), 0, 3.22, -2.85, Math.PI / 2), METAL));
    // Mast.
    parts.push(paint(place(new CylinderGeometry(0.11, 0.14, 0.75, 10), 0, 3.9, 0.15), METAL));
    // Tail boom (tapered) and fin.
    const boom = new CylinderGeometry(0.19, 0.42, 6.7, 12, 1);
    boom.rotateX(-Math.PI / 2 - 0.035);
    boom.translate(0, 2.2, -6.55);
    parts.push(paint(boom, OLIVE));
    parts.push(paint(place(new BoxGeometry(0.12, 1.55, 0.8), 0, 2.95, -9.75, 0.32), OLIVE));
    parts.push(paint(place(new BoxGeometry(2.4, 0.07, 0.5), 0, 2.2, -7.4), OLIVE));
    // Skids and cross tubes.
    for (const side of [-1, 1]) {
      parts.push(paint(place(new CylinderGeometry(0.055, 0.055, 4.1, 8), side * 1.3, 0.06, 0.1, Math.PI / 2), METAL));
      parts.push(paint(place(new CylinderGeometry(0.055, 0.055, 0.7, 8), side * 1.3, 0.2, 2.35, Math.PI / 2 - 0.5), METAL));
      for (const z of [1.0, -0.95]) {
        parts.push(paint(place(new CylinderGeometry(0.05, 0.05, 0.95, 8), side * 1.16, 0.44, z, 0, 0, side * 0.32), METAL));
      }
    }
    for (const z of [1.0, -0.95]) parts.push(paint(place(new CylinderGeometry(0.05, 0.05, 2.3, 8), 0, 0.84, z, 0, 0, Math.PI / 2), METAL));
    // Antenna and a navigation light housing.
    parts.push(paint(place(new CylinderGeometry(0.02, 0.02, 1.1, 5), 0, 3.15, 1.6, -0.5), METAL));
    parts.push(paint(place(new SphereGeometry(0.08, 8, 6), 0, 3.68, -10.0), new Color(0.5, 0.08, 0.05)));
    return mergeGeometries(parts, false) as BufferGeometry;
  }

  private buildGlass(): BufferGeometry {
    const parts: BufferGeometry[] = [];
    // Windscreen panels and chin windows.
    for (const side of [-1, 1]) {
      parts.push(place(new BoxGeometry(0.88, 0.7, 0.04), side * 0.52, 2.46, 2.72, -0.85));
      parts.push(place(new BoxGeometry(0.75, 0.42, 0.04), side * 0.56, 1.32, 3.1, 0.5));
      // Cockpit side windows.
      parts.push(place(new BoxGeometry(0.04, 0.8, 1.15), side * 1.285, 2.12, 1.6));
    }
    return mergeGeometries(parts, false) as BufferGeometry;
  }

  private buildMainRotor(): BufferGeometry {
    const parts: BufferGeometry[] = [];
    for (const dir of [1, -1]) {
      parts.push(paint(place(new BoxGeometry(0.53, 0.05, ROTOR_RADIUS - 0.7), 0, 0, dir * (ROTOR_RADIUS / 2 + 0.25)), BLADE));
      parts.push(paint(place(new BoxGeometry(0.54, 0.055, 0.45), 0, 0, dir * (ROTOR_RADIUS - 0.3)), TIP));
    }
    // Hub and stabiliser bar.
    parts.push(paint(new CylinderGeometry(0.22, 0.22, 0.25, 10), METAL));
    parts.push(paint(place(new CylinderGeometry(0.03, 0.03, 2.4, 6), 0, 0.15, 0, 0, 0, Math.PI / 2), METAL));
    return mergeGeometries(parts, false) as BufferGeometry;
  }

  private buildTailRotor(): BufferGeometry {
    const parts: BufferGeometry[] = [];
    for (const dir of [1, -1]) parts.push(paint(place(new BoxGeometry(0.04, 1.25, 0.2), 0, dir * 0.66, 0), BLADE));
    parts.push(paint(place(new CylinderGeometry(0.09, 0.09, 0.2, 8), 0, 0, 0, 0, 0, Math.PI / 2), METAL));
    return mergeGeometries(parts, false) as BufferGeometry;
  }

  // ---------------------------------------------------------------- commands

  /** Places the helicopter on the ground at `p` facing `yaw`, rotor turning. */
  parkAt(p: Vector3, yaw: number, rotor = 1): void {
    this.root.visible = true;
    this.padY = this.world.heightAt(p.x, p.z);
    this.root.position.set(p.x, this.padY, p.z);
    this.yaw = this.yawTarget = this.lastYaw = yaw;
    this.pitch = this.roll = 0;
    this.speed = 0;
    this.rotor = this.rotorTarget = rotor;
    this.phase = 'landed';
    this.curve = null;
  }

  /** Brings the rotor up to flight speed. */
  spinUp(): void {
    this.rotorTarget = 1;
  }

  /** Lifts off vertically by `height` metres, then calls `done`. */
  liftOff(height: number, done?: () => void): void {
    this.rotorTarget = 1;
    this.startVertical(this.root.position.y, this.root.position.y + height, 4.5, 'liftoff', done);
  }

  /** Flies through `points` (world positions) from the current position. */
  fly(points: Vector3[], done?: () => void, startSpeed = 0): void {
    this.root.visible = true;
    this.rotorTarget = 1;
    const pts = [this.root.position.clone(), ...points];
    this.curve = new CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    this.length = this.curve.getLength();
    this.s = 0;
    this.speed = startSpeed;
    this.phase = 'flying';
    this.pathDone = done ?? null;
  }

  /** Starts far away on `route`, flies it and lands at `pad` facing `yaw`, then calls `landed`. */
  approach(route: Vector3[], pad: Vector3, yaw: number, landed?: () => void): void {
    const first = route[0] as Vector3;
    this.root.visible = true;
    this.root.position.copy(first);
    this.rotor = this.rotorTarget = 1;
    this.padY = this.world.heightAt(pad.x, pad.z);
    const hover = new Vector3(pad.x, this.padY + 16, pad.z);
    this.fly([...route.slice(1), hover], () => {
      this.yawTarget = yaw;
      this.startVertical(this.root.position.y, this.padY, 7, 'descending', () => {
        this.phase = 'landed';
        this.rotorTarget = 0.85;
        landed?.();
      });
    }, CRUISE);
  }

  /** Hides the helicopter. */
  hide(): void {
    this.phase = 'away';
    this.root.visible = false;
    this.curve = null;
    this.rotor = this.rotorTarget = 0;
  }

  /** World position of a seat in the open cargo door (for the passenger camera). */
  seatPosition(out: Vector3): Vector3 {
    // Sitting in the open door with the legs on the skid, just outside the dark cabin.
    return this.root.localToWorld(out.set(1.5, 2.1, -0.3));
  }

  /** Forward direction of the airframe. */
  forward(out: Vector3): Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  get position(): Vector3 {
    return this.root.position;
  }

  /** Height of the skids above the ground below. */
  get altitude(): number {
    const p = this.root.position;
    return p.y - Math.max(this.world.heightAt(p.x, p.z), this.world.waterSurfaceAt(p.x, p.z));
  }

  private startVertical(from: number, to: number, duration: number, phase: HeliPhase, done?: () => void): void {
    this.curve = null;
    this.phase = phase;
    this.vFrom = from;
    this.vTo = to;
    this.vTime = 0;
    this.vDuration = duration;
    this.vDone = done ?? null;
    this.speed = 0;
  }

  // ---------------------------------------------------------------- update

  update(dt: number, dust?: (p: ParticleSpawn) => void): void {
    if (this.phase === 'away') return;
    const p = this.root.position;
    let accel = 0;
    if (this.phase === 'flying' && this.curve) {
      const remaining = this.length - this.s;
      const stopSpeed = Math.sqrt(2 * DECEL * Math.max(0, remaining)) + 1.5;
      const want = Math.min(CRUISE, stopSpeed);
      const prev = this.speed;
      this.speed = want > this.speed ? Math.min(want, this.speed + ACCEL * dt) : Math.max(want, this.speed - DECEL * 1.6 * dt);
      accel = (this.speed - prev) / Math.max(dt, 1e-4);
      this.s = Math.min(this.length, this.s + this.speed * dt);
      const u = this.length > 0 ? this.s / this.length : 1;
      this.curve.getPointAt(u, p);
      const tan = this.curve.getTangentAt(Math.min(0.999, u), this.tmp);
      if (Math.hypot(tan.x, tan.z) > 0.2) this.yawTarget = Math.atan2(tan.x, tan.z);
      if (this.s >= this.length - 0.05) {
        this.curve = null;
        const done = this.pathDone;
        this.pathDone = null;
        if (done) done();
        else this.hide();
      }
    } else if (this.phase === 'liftoff' || this.phase === 'descending') {
      this.vTime += dt;
      const t = clamp(this.vTime / this.vDuration, 0, 1);
      const k = this.phase === 'descending' ? 1 - Math.pow(1 - t, 2.4) : smoothstep(0, 1, t);
      p.y = lerp(this.vFrom, this.vTo, k);
      if (t >= 1) {
        const done = this.vDone;
        this.vDone = null;
        if (done) done();
      }
    }

    // Attitude: yaw towards the heading, nose down to accelerate, bank into turns.
    let dy = this.yawTarget - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const maxTurn = (this.phase === 'flying' ? 0.45 : 0.3) * dt;
    this.yaw += clamp(dy, -maxTurn, maxTurn);
    const yawRate = Math.atan2(Math.sin(this.yaw - this.lastYaw), Math.cos(this.yaw - this.lastYaw)) / Math.max(dt, 1e-4);
    this.lastYaw = this.yaw;
    const cruisePitch = this.phase === 'flying' ? clamp(this.speed / CRUISE, 0, 1) * 0.09 : 0;
    const pitchTarget = clamp(cruisePitch + accel * 0.03, -0.22, 0.2);
    this.pitch = damp(this.pitch, pitchTarget, 1.6, dt);
    this.roll = damp(this.roll, clamp(-yawRate * this.speed * 0.045, -0.4, 0.4), 1.8, dt);
    this.lastSpeed = this.speed;
    this.root.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');

    // Rotors.
    this.rotor = damp(this.rotor, this.rotorTarget, 0.6, dt);
    this.rotorAngle = (this.rotorAngle + this.rotor * ROTOR_HZ * Math.PI * 2 * dt) % (Math.PI * 2);
    this.tailAngle = (this.tailAngle + this.rotor * ROTOR_HZ * 5.5 * Math.PI * 2 * dt) % (Math.PI * 2);
    this.mainRotor.rotation.y = this.rotorAngle;
    this.tailRotor.rotation.x = this.tailAngle;
    const blur = smoothstep(0.35, 0.9, this.rotor);
    this.bladeMat.opacity = lerp(1, 0.4, blur);
    this.bladeMat.depthWrite = blur < 0.5;
    this.discMat.opacity = blur * 0.16;

    // Rotor wash: dust (or spray over water) blown outwards under the helicopter.
    const alt = this.altitude;
    if (dust && this.rotor > 0.5 && alt < 26) {
      const strength = (1 - alt / 26) * this.rotor;
      this.dustTimer -= dt;
      while (this.dustTimer < 0) {
        this.dustTimer += 0.025 / Math.max(0.15, strength);
        this.emitDust(dust, strength);
      }
    }
  }

  private emitDust(dust: (p: ParticleSpawn) => void, strength: number): void {
    const p = this.root.position;
    const a = Math.random() * Math.PI * 2;
    const r = 2 + Math.random() * 5;
    const x = p.x + Math.cos(a) * r;
    const z = p.z + Math.sin(a) * r;
    const ground = this.world.heightAt(x, z);
    const water = this.world.waterSurfaceAt(x, z);
    const onWater = water > ground;
    const sp = this.spawn;
    sp.position.set(x, Math.max(ground, water) + 0.3, z);
    const out = 6 + Math.random() * 7 * strength;
    sp.velocity.set(Math.cos(a) * out, 0.6 + Math.random() * 1.6, Math.sin(a) * out);
    sp.life = 1.4 + Math.random() * 1.4;
    sp.size = 0.8 + Math.random() * 0.8;
    sp.endSize = 3.5 + Math.random() * 3;
    if (onWater) sp.color.setRGB(0.6, 0.65, 0.64);
    else sp.color.setRGB(0.36, 0.3, 0.22);
    sp.alpha = 0.32 * strength;
    dust(sp);
  }

  /** Current horizontal speed (m/s). */
  get airspeed(): number {
    return this.lastSpeed;
  }

  /** Distance from a point to the airframe's centre at cabin height. */
  distanceTo(p: Vector3): number {
    this.tmp2.copy(this.root.position);
    this.tmp2.y += 1.2;
    return this.tmp2.distanceTo(p);
  }
}
