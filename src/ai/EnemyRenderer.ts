import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Frustum,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type PerspectiveCamera,
  Quaternion,
  Sphere,
  type Texture,
  Vector3,
} from 'three';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import type { PBRTextureSet } from '../world/textures/TextureLibrary';
import { buildEnemyGeometries, type EnemyGeometries } from './EnemyModels';
import type { Pose } from './EnemyPose';
import type { EnemyWeaponId } from './EnemyTypes';

/** Per soldier look. */
export interface Appearance {
  uniform: Color;
  trousers: Color;
  skin: Color;
  gear: Color;
  hat: 'pith' | 'soft' | 'helmet' | 'none';
  hatColor: Color;
  weapon: EnemyWeaponId;
  /** Hair colour (default: black). */
  hair?: Color;
}

type PartKey = Exclude<keyof EnemyGeometries, 'weapons'>;

interface Part {
  mesh: InstancedMesh;
  count: number;
}

const FOOT_COLOR = new Color(0.06, 0.055, 0.05);
const HAIR_COLOR = new Color(0.025, 0.022, 0.02);

function flashTexture(): Texture {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.translate(s / 2, s / 2);
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2 + (i % 2) * 0.25);
    const len = s * (0.32 + (i % 3) * 0.07);
    const g = ctx.createLinearGradient(0, 0, 0, -len);
    g.addColorStop(0, 'rgba(255,230,170,1)');
    g.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.beginPath();
    ctx.moveTo(-s * 0.05, 0);
    ctx.lineTo(0, -len);
    ctx.lineTo(s * 0.05, 0);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }
  const r = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  r.addColorStop(0, 'rgba(255,245,220,1)');
  r.addColorStop(0.25, 'rgba(255,180,80,0.7)');
  r.addColorStop(1, 'rgba(255,90,10,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = r;
  ctx.beginPath();
  ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
  ctx.fill();
  return new CanvasTexture(c);
}

/** Front-facing star plus two crossed plumes along +Z. */
function flashGeometry(): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };
  quad([-0.5, -0.5, 0.05], [0.5, -0.5, 0.05], [0.5, 0.5, 0.05], [-0.5, 0.5, 0.05]);
  quad([0, -0.3, 0], [0, -0.3, 1.3], [0, 0.3, 1.3], [0, 0.3, 0]);
  quad([-0.3, 0, 0], [-0.3, 0, 1.3], [0.3, 0, 1.3], [0.3, 0, 0]);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

/**
 * Draws all soldiers with one instanced mesh per body part (a fixed number of draw calls regardless
 * of how many enemies are visible), plus muzzle flashes.
 */
export class EnemyRenderer {
  readonly root = new Group();
  private readonly parts = new Map<PartKey, Part>();
  private readonly weapons = new Map<EnemyWeaponId, Part>();
  private readonly flash: InstancedMesh;
  private flashCount = 0;
  private readonly frustum = new Frustum();
  private readonly projView = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly x = new Vector3();
  private readonly y = new Vector3();
  private readonly z = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly flashColor = new Color();
  private readonly spin = new Quaternion();
  private readonly zAxis = new Vector3(0, 0, 1);
  private camera: PerspectiveCamera | null = null;
  drawDistance = 240;

  constructor(
    capacity: number,
    textures: { fabric: PBRTextureSet; skin: PBRTextureSet },
    patcher: MaterialPatcher,
  ) {
    this.root.name = 'enemies';
    const geo = buildEnemyGeometries();
    const cloth = patcher.patch(
      new MeshStandardMaterial({ map: textures.fabric.map, normalMap: textures.fabric.normalMap, roughness: 0.95, metalness: 0 }),
      { wetness: true },
    );
    const skin = patcher.patch(
      new MeshStandardMaterial({ map: textures.skin.map, normalMap: textures.skin.normalMap, roughness: 0.62, metalness: 0 }),
      { wetness: true },
    );
    const plain = patcher.patch(new MeshStandardMaterial({ roughness: 0.85, metalness: 0 }), { wetness: true });
    const hat = patcher.patch(new MeshStandardMaterial({ map: textures.fabric.map, roughness: 0.8, metalness: 0, side: DoubleSide }), {
      wetness: true,
    });
    const gun = patcher.patch(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }), { wetness: true });

    const add = (key: PartKey, material: Material, perEnemy: number): void => {
      this.parts.set(key, { mesh: this.instanced(geo[key], material, capacity * perEnemy, key), count: 0 });
    };
    add('torso', cloth, 1);
    add('hips', cloth, 1);
    add('gear', cloth, 1);
    add('thigh', cloth, 2);
    add('shin', cloth, 2);
    add('upperArm', cloth, 2);
    add('forearm', cloth, 2);
    add('foot', plain, 2);
    add('hand', skin, 2);
    add('head', skin, 1);
    add('hair', plain, 1);
    add('hatPith', hat, 1);
    add('hatSoft', hat, 1);
    add('hatHelmet', hat, 1);
    for (const id of Object.keys(geo.weapons) as EnemyWeaponId[]) {
      this.weapons.set(id, { mesh: this.instanced(geo.weapons[id], gun, capacity, id), count: 0 });
    }

    const fmat = new MeshBasicMaterial({
      map: flashTexture(),
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      fog: false,
      side: DoubleSide,
    });
    this.flash = new InstancedMesh(flashGeometry(), fmat, capacity);
    this.flash.instanceMatrix.setUsage(DynamicDrawUsage);
    this.flash.setColorAt(0, new Color());
    this.flash.frustumCulled = false;
    this.flash.count = 0;
    this.flash.renderOrder = 5;
    this.root.add(this.flash);
  }

  private instanced(geometry: BufferGeometry, material: Material, capacity: number, name: string): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.setColorAt(0, new Color(1, 1, 1));
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.name = `enemy-${name}`;
    this.root.add(mesh);
    return mesh;
  }

  /** Starts a frame: resets instance counts and prepares culling. */
  begin(camera: PerspectiveCamera): void {
    this.camera = camera;
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    for (const p of this.parts.values()) p.count = 0;
    for (const p of this.weapons.values()) p.count = 0;
    this.flashCount = 0;
  }

  /** Returns false when the soldier is outside the view (nothing drawn). */
  isVisible(center: Vector3): boolean {
    if (!this.camera) return false;
    if (center.distanceTo(this.camera.position) > this.drawDistance) return false;
    this.sphere.center.copy(center);
    this.sphere.radius = 1.4;
    return this.frustum.intersectsSphere(this.sphere);
  }

  /** Adds one soldier. */
  draw(pose: Pose, look: Appearance): void {
    const up = this.y;
    // Torso, hips and webbing share the spine frame.
    this.frame(pose.spine, pose.chest, pose.pelvis);
    this.put('torso', look.uniform);
    this.put('gear', look.gear);
    this.put('hips', look.trousers);
    for (let i = 0; i < 2; i++) {
      const hip = pose.hip[i] as Vector3;
      const knee = pose.knee[i] as Vector3;
      const ankle = pose.ankle[i] as Vector3;
      this.segment(hip, knee, pose.forward);
      this.put('thigh', look.trousers);
      this.segment(knee, ankle, pose.forward);
      this.put('shin', look.trousers);
      up.crossVectors(pose.right, pose.forward).normalize();
      this.frame(up, pose.forward, ankle);
      this.put('foot', FOOT_COLOR);
      const sh = pose.shoulder[i] as Vector3;
      const el = pose.elbow[i] as Vector3;
      const ha = pose.hand[i] as Vector3;
      this.segment(sh, el, pose.chest);
      this.put('upperArm', look.uniform);
      this.segment(el, ha, pose.chest);
      this.put('forearm', look.uniform);
      this.put('hand', look.skin, ha);
    }
    this.m.compose(pose.head, pose.headQuat, this.one);
    this.put('head', look.skin);
    if (look.hat !== 'pith' && look.hat !== 'helmet') this.put('hair', look.hair ?? HAIR_COLOR);
    if (look.hat === 'pith') this.put('hatPith', look.hatColor);
    else if (look.hat === 'soft') this.put('hatSoft', look.hatColor);
    else if (look.hat === 'helmet') this.put('hatHelmet', look.hatColor);
    const w = this.weapons.get(look.weapon) as Part;
    w.mesh.setMatrixAt(w.count++, pose.weapon);
  }

  /** Adds a muzzle flash at the soldier's muzzle (fogged by distance). */
  addFlash(pose: Pose, size: number, fogDensity: number): void {
    if (!this.camera) return;
    const d = pose.muzzle.distanceTo(this.camera.position);
    const fog = Math.exp(-(fogDensity * d) * (fogDensity * d));
    this.z.copy(pose.muzzleDir);
    this.x.set(0, 1, 0).cross(this.z);
    if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
    this.x.normalize();
    this.y.crossVectors(this.z, this.x);
    this.q.setFromRotationMatrix(this.m.makeBasis(this.x, this.y, this.z));
    this.q.multiply(this.spin.setFromAxisAngle(this.zAxis, Math.random() * Math.PI));
    // Distant flashes are scaled up a little so they stay visible as a point of light.
    const s = size * (0.8 + Math.random() * 0.5) * (1 + Math.min(d, 150) / 120);
    this.m.compose(pose.muzzle, this.q, this.x.set(s, s, s));
    this.flash.setMatrixAt(this.flashCount, this.m);
    this.flashColor.setRGB(3.2 * fog, 2.1 * fog, 1.1 * fog);
    this.flash.setColorAt(this.flashCount, this.flashColor);
    this.flashCount++;
  }

  end(): void {
    for (const p of [...this.parts.values(), ...this.weapons.values()]) {
      p.mesh.count = p.count;
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
    }
    this.flash.count = this.flashCount;
    this.flash.instanceMatrix.needsUpdate = true;
    if (this.flash.instanceColor) this.flash.instanceColor.needsUpdate = true;
  }

  /** Makes everything visible once so shaders compile during loading. */
  prewarm(on: boolean): void {
    for (const p of [...this.parts.values(), ...this.weapons.values()]) {
      p.mesh.count = on ? 1 : 0;
      if (on) p.mesh.setMatrixAt(0, this.m.identity());
    }
    this.flash.count = on ? 1 : 0;
    if (on) this.flash.setMatrixAt(0, this.m.identity());
  }

  /** Writes the current matrix (or a translation of the current rotation) for a part. */
  private put(key: PartKey, color: Color, at?: Vector3): void {
    const p = this.parts.get(key) as Part;
    if (at) {
      // Hands: oriented along the forearm, placed at the wrist.
      this.m.setPosition(at);
    }
    p.mesh.setMatrixAt(p.count, this.m);
    p.mesh.setColorAt(p.count, color);
    p.count++;
  }

  /** Frame with Y along `yAxis`, Z towards `zHint` and the origin at `origin`. */
  private frame(yAxis: Vector3, zHint: Vector3, origin: Vector3): void {
    const y = this.y.copy(yAxis).normalize();
    const z = this.z.copy(zHint).addScaledVector(y, -zHint.dot(y));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(y, -y.z);
    z.normalize();
    this.x.crossVectors(y, z);
    this.m.makeBasis(this.x, y, z).setPosition(origin);
  }

  /** Limb segment from a to b. */
  private segment(a: Vector3, b: Vector3, zHint: Vector3): void {
    this.frame(this.y.subVectors(b, a), zHint, a);
  }
}
