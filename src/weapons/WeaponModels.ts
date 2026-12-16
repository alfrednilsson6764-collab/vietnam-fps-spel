import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  ExtrudeGeometry,
  Path,
  Shape,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PBRTextureSet } from '../world/textures/TextureLibrary';
import type { WeaponId } from './weaponConfig';

/**
 * Procedural first-person models of the weapons and the player's arms. Everything is built from
 * primitives in "weapon space": -Z points along the barrel, +Y up, metres, origin at the trigger.
 * Static pieces are merged per material and animated parts get their own groups.
 */

export type ViewMaterialKey = 'steel' | 'blued' | 'alu' | 'plastic' | 'wood' | 'brass' | 'od' | 'skin' | 'sleeve' | 'rubber';

export interface ViewTextures {
  metal: PBRTextureSet;
  wood: PBRTextureSet;
  fabric: PBRTextureSet;
  skin: PBRTextureSet;
}

export function createViewMaterials(t: ViewTextures): Record<ViewMaterialKey, MeshStandardMaterial> {
  const mk = (p: ConstructorParameters<typeof MeshStandardMaterial>[0]): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ fog: false, ...p });
    // The baked normal maps are tuned for world surfaces; seen this close they need to be subtler.
    m.normalScale.set(0.35, 0.35);
    return m;
  };
  return {
    steel: mk({ color: new Color(0.9, 0.9, 0.9), metalness: 0.5, roughness: 0.5, map: t.metal.map, normalMap: t.metal.normalMap }),
    blued: mk({ color: new Color(0.05, 0.05, 0.056), metalness: 0.75, roughness: 0.32, normalMap: t.metal.normalMap }),
    alu: mk({ color: new Color(0.075, 0.075, 0.072), metalness: 0.3, roughness: 0.55, normalMap: t.metal.normalMap }),
    plastic: mk({ color: new Color(0.035, 0.035, 0.035), metalness: 0, roughness: 0.62 }),
    wood: mk({ map: t.wood.map, normalMap: t.wood.normalMap, roughness: 0.5, metalness: 0 }),
    brass: mk({ color: new Color(0.55, 0.38, 0.15), metalness: 0.85, roughness: 0.42 }),
    od: mk({ color: new Color(0.16, 0.18, 0.09), metalness: 0.2, roughness: 0.7 }),
    skin: mk({ map: t.skin.map, normalMap: t.skin.normalMap, color: new Color(0.78, 0.7, 0.62), roughness: 0.62, metalness: 0 }),
    // OG-107 jungle fatigues.
    sleeve: mk({ map: t.fabric.map, normalMap: t.fabric.normalMap, color: new Color(0.15, 0.17, 0.085), roughness: 0.95, metalness: 0 }),
    rubber: mk({ color: new Color(0.05, 0.045, 0.04), roughness: 0.85, metalness: 0 }),
  };
}

/** Texture repeat in metres per material for box projected UVs. */
const UV_SCALE: Partial<Record<ViewMaterialKey, number>> = { wood: 0.35, steel: 0.25, skin: 0.12, sleeve: 0.2, blued: 0.3, alu: 0.3 };

function projectUV(g: BufferGeometry, scale: number): void {
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const nz = Math.abs(nrm.getZ(i));
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx >= nz) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

/** Collects primitives per (group, material) and merges them into meshes. */
class Kit {
  private readonly pending = new Map<Object3D, Map<ViewMaterialKey, BufferGeometry[]>>();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3(1, 1, 1);

  constructor(private readonly mats: Record<ViewMaterialKey, Material>) {}

  add(target: Object3D, mat: ViewMaterialKey, g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.e.set(rx, ry, rz, 'XYZ');
    this.q.setFromEuler(this.e);
    this.m.compose(new Vector3(x, y, z), this.q, this.s);
    g.applyMatrix4(this.m);
    projectUV(g, UV_SCALE[mat] ?? 0.3);
    let byMat = this.pending.get(target);
    if (!byMat) {
      byMat = new Map();
      this.pending.set(target, byMat);
    }
    let list = byMat.get(mat);
    if (!list) {
      list = [];
      byMat.set(mat, list);
    }
    list.push(g.index ? g.toNonIndexed() : g);
  }

  box(t: Object3D, mat: ViewMaterialKey, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.add(t, mat, new BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
  }

  /** Cylinder along Z (or Y when `vertical`). */
  cyl(t: Object3D, mat: ViewMaterialKey, r0: number, r1: number, len: number, x: number, y: number, z: number, seg = 12, vertical = false, rx = 0, ry = 0, rz = 0): void {
    const g = new CylinderGeometry(r1, r0, len, seg, 1);
    if (!vertical) g.rotateX(-Math.PI / 2);
    this.add(t, mat, g, x, y, z, rx, ry, rz);
  }

  sphere(t: Object3D, mat: ViewMaterialKey, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): void {
    const g = new SphereGeometry(r, 12, 8);
    g.scale(sx, sy, sz);
    this.add(t, mat, g, x, y, z);
  }

  /** Flat aperture disc facing along Z with a round hole (peep sights). */
  aperture(t: Object3D, mat: ViewMaterialKey, outer: number, hole: number, depth: number, x: number, y: number, z: number): void {
    const shape = new Shape();
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const h = new Path();
    h.absarc(0, 0, hole, 0, Math.PI * 2, true);
    shape.holes.push(h);
    const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 20 });
    g.translate(0, 0, -depth / 2);
    this.add(t, mat, g, x, y, z);
  }

  capsule(t: Object3D, mat: ViewMaterialKey, r: number, len: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const g = new CapsuleGeometry(r, len, 3, 8);
    this.add(t, mat, g, x, y, z, rx, ry, rz);
  }

  finish(): void {
    for (const [target, byMat] of this.pending) {
      for (const [mat, list] of byMat) {
        const merged = mergeGeometries(list, false);
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mesh = new Mesh(merged, this.mats[mat]);
        mesh.frustumCulled = false;
        mesh.name = mat;
        target.add(mesh);
      }
    }
    this.pending.clear();
  }
}

export type PartName = 'mag' | 'slide' | 'pump' | 'cover' | 'belt' | 'barrel' | 'leaf' | 'shell' | 'grenade';

export interface WeaponModel {
  id: WeaponId;
  /** Root that the view model animator positions in camera space. */
  root: Group;
  parts: Partial<Record<PartName, Object3D>>;
  /** Left arm (moves during reloads). */
  leftArm: Group;
  rightArm: Group;
  muzzle: Object3D;
  eject: Object3D;
  /** Rear sight aperture / sight line point. */
  sight: Object3D;
  /** Rest pose of the root when held at the hip (camera space). */
  hipPosition: Vector3;
  hipRotation: Euler;
  /** Eye distance behind the sight when aiming. */
  eyeRelief: number;
}

function marker(parent: Object3D, x: number, y: number, z: number, name: string): Object3D {
  const o = new Object3D();
  o.name = name;
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

// --------------------------------------------------------------------------------------- arms

/**
 * Builds a hand and forearm. The arm group origin is the palm centre. The `hand` child is oriented
 * per weapon: local -Z points along the fingers, +Y is the back of the hand and the thumb is on -X
 * for the right hand; `curl` 0..1 closes the fingers. The `forearm` child starts at the wrist and is
 * aimed separately towards the elbow, so the wrist can bend.
 */
function buildArm(kit: Kit, side: 1 | -1, curl: number): Group {
  const arm = new Group();
  arm.name = side > 0 ? 'rightArm' : 'leftArm';
  const hand = new Group();
  hand.name = 'hand';
  arm.add(hand);
  const forearm = new Group();
  forearm.name = 'forearm';
  arm.add(forearm);
  // Palm (slightly flattened ellipsoid) and the heel of the hand.
  kit.sphere(hand, 'skin', 0.04, 0, 0, 0.005, 1.0, 0.42, 1.15);
  kit.sphere(hand, 'skin', 0.028, 0, -0.002, 0.038, 1.0, 0.6, 0.9);
  // Fingers: four capsules side by side, bent towards the palm by `curl`.
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.017 * side;
    const len = [0.036, 0.042, 0.04, 0.032][i] as number;
    const bend = 0.35 + curl * 1.15;
    const z0 = -0.04;
    const y0 = 0;
    // Proximal segment.
    kit.capsule(hand, 'skin', 0.0085, len * 0.5, x, y0 - Math.sin(bend * 0.5) * len * 0.35, z0 - Math.cos(bend * 0.5) * len * 0.35, -Math.PI / 2 - bend * 0.5, 0, 0);
    // Distal segment.
    const px = x;
    const py = y0 - Math.sin(bend * 0.5) * len * 0.7 - Math.sin(bend * 1.4) * len * 0.3;
    const pz = z0 - Math.cos(bend * 0.5) * len * 0.7 - Math.cos(bend * 1.4) * len * 0.3;
    kit.capsule(hand, 'skin', 0.008, len * 0.45, px, py, pz, -Math.PI / 2 - bend * 1.4, 0, 0);
  }
  // Thumb.
  kit.capsule(hand, 'skin', 0.0095, 0.03, -0.038 * side, -0.006, -0.02, -Math.PI / 2 + 0.4, 0, 0.6 * side);
  // Forearm from the wrist: skin, rolled-up sleeve cuff, sleeve.
  kit.cyl(forearm, 'skin', 0.024, 0.03, 0.13, 0, 0, 0.065, 12);
  kit.cyl(forearm, 'sleeve', 0.043, 0.043, 0.05, 0, 0, 0.15, 12);
  kit.cyl(forearm, 'sleeve', 0.04, 0.046, 0.34, 0, 0, 0.34, 12);
  return arm;
}

const Z_AXIS = new Vector3(0, 0, 1);

/**
 * Places an arm: palm centre at (x, y, z), hand orientation as YXZ Euler angles and the forearm
 * pointing from the wrist along `elbow` (weapon space direction).
 */
function placeArm(arm: Group, p: number[], elbow: number[]): void {
  const [x, y, z, rx, ry, rz] = p as [number, number, number, number, number, number];
  arm.position.set(x, y, z);
  arm.rotation.set(0, 0, 0);
  const hand = arm.getObjectByName('hand') as Object3D;
  const forearm = arm.getObjectByName('forearm') as Object3D;
  hand.rotation.set(rx, ry, rz, 'YXZ');
  hand.updateMatrix();
  // Wrist: behind the heel of the hand.
  forearm.position.set(0, -0.002, 0.05).applyMatrix4(hand.matrix);
  const dir = new Vector3(elbow[0], elbow[1], elbow[2]).normalize();
  forearm.quaternion.setFromUnitVectors(Z_AXIS, dir);
}

// ------------------------------------------------------------------------------------ weapons

function m16(kit: Kit, root: Group): Partial<WeaponModel> {
  // Lower and upper receiver.
  kit.box(root, 'alu', 0.03, 0.05, 0.2, 0, 0.005, -0.03);
  kit.box(root, 'alu', 0.033, 0.045, 0.25, 0, 0.05, -0.05);
  // Carry handle with rear sight housing.
  kit.box(root, 'alu', 0.02, 0.016, 0.16, 0, 0.098, -0.03);
  kit.box(root, 'alu', 0.016, 0.03, 0.02, 0, 0.08, -0.1);
  kit.box(root, 'alu', 0.016, 0.03, 0.02, 0, 0.08, 0.035);
  // Rear sight: aperture between two protective ears (the sight line runs through the ring).
  kit.box(root, 'alu', 0.024, 0.006, 0.02, 0, 0.1015, 0.04);
  kit.box(root, 'alu', 0.0035, 0.016, 0.016, 0.0105, 0.11, 0.04);
  kit.box(root, 'alu', 0.0035, 0.016, 0.016, -0.0105, 0.11, 0.04);
  kit.aperture(root, 'steel', 0.0078, 0.0045, 0.0025, 0, 0.112, 0.04);
  // Charging handle and forward assist.
  kit.box(root, 'alu', 0.03, 0.01, 0.02, 0, 0.072, 0.075);
  kit.cyl(root, 'alu', 0.007, 0.007, 0.03, 0.022, 0.06, 0.02, 8, false, 0, -0.5, 0);
  // Triangular handguard and delta ring.
  kit.cyl(root, 'plastic', 0.027, 0.025, 0.3, 0, 0.045, -0.33, 6);
  kit.cyl(root, 'alu', 0.031, 0.031, 0.016, 0, 0.045, -0.178, 16);
  // Barrel, front sight base and post (top of the post at the sight line y = 0.112).
  kit.cyl(root, 'steel', 0.0085, 0.0085, 0.24, 0, 0.045, -0.6, 10);
  kit.box(root, 'steel', 0.016, 0.05, 0.022, 0, 0.068, -0.51);
  kit.box(root, 'steel', 0.004, 0.02, 0.004, 0, 0.102, -0.51);
  kit.box(root, 'steel', 0.004, 0.024, 0.012, 0.009, 0.1, -0.51);
  kit.box(root, 'steel', 0.004, 0.024, 0.012, -0.009, 0.1, -0.51);
  // Bird cage flash hider.
  kit.cyl(root, 'steel', 0.011, 0.0105, 0.055, 0, 0.045, -0.745, 10);
  // Stock, butt plate and pistol grip.
  kit.box(root, 'plastic', 0.038, 0.06, 0.26, 0, 0.03, 0.2, 0.06, 0, 0);
  kit.box(root, 'plastic', 0.04, 0.11, 0.02, 0, 0.0, 0.335);
  kit.box(root, 'plastic', 0.028, 0.095, 0.04, 0, -0.06, 0.04, -0.38, 0, 0);
  // Trigger guard.
  kit.box(root, 'alu', 0.02, 0.006, 0.06, 0, -0.037, -0.01);
  // Magazine (20 rounds, straight).
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  kit.box(mag, 'alu', 0.024, 0.15, 0.064, 0, -0.08, -0.058, 0.06, 0, 0);
  kit.box(mag, 'brass', 0.012, 0.006, 0.05, 0, 0.0, -0.06);
  return {
    parts: { mag },
    muzzle: marker(root, 0, 0.045, -0.78, 'muzzle'),
    eject: marker(root, 0.02, 0.05, -0.02, 'eject'),
    sight: marker(root, 0, 0.112, 0.04, 'sight'),
    hipPosition: new Vector3(0.105, -0.13, -0.25),
    hipRotation: new Euler(0.02, 0.045, 0.02),
    eyeRelief: 0.095,
  };
}

function m1911(kit: Kit, root: Group): Partial<WeaponModel> {
  kit.box(root, 'steel', 0.025, 0.028, 0.15, 0, 0.032, -0.05);
  const slide = new Group();
  slide.name = 'slide';
  root.add(slide);
  kit.box(slide, 'steel', 0.024, 0.032, 0.2, 0, 0.062, -0.065);
  kit.box(slide, 'steel', 0.003, 0.007, 0.006, 0, 0.081, -0.155);
  kit.box(slide, 'steel', 0.006, 0.007, 0.008, 0.006, 0.081, 0.022);
  kit.box(slide, 'steel', 0.006, 0.007, 0.008, -0.006, 0.081, 0.022);
  // Serrations hint.
  for (let i = 0; i < 6; i++) kit.box(slide, 'steel', 0.0255, 0.02, 0.002, 0, 0.06, 0.01 - i * 0.006);
  kit.cyl(root, 'steel', 0.0095, 0.0095, 0.012, 0, 0.06, -0.166, 10);
  kit.box(root, 'steel', 0.012, 0.016, 0.012, 0, 0.068, 0.04, -0.4, 0, 0);
  // Grip frame with wood panels.
  kit.box(root, 'steel', 0.026, 0.11, 0.048, 0, -0.035, 0.022, -0.2, 0, 0);
  kit.box(root, 'wood', 0.031, 0.08, 0.04, 0, -0.03, 0.022, -0.2, 0, 0);
  kit.box(root, 'steel', 0.018, 0.006, 0.05, 0, 0.004, -0.025);
  kit.box(root, 'steel', 0.004, 0.02, 0.004, 0, 0.012, -0.012);
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  kit.box(mag, 'steel', 0.022, 0.012, 0.036, 0, -0.093, 0.033, -0.2, 0, 0);
  kit.box(mag, 'steel', 0.019, 0.09, 0.032, 0, -0.045, 0.024, -0.2, 0, 0);
  return {
    parts: { mag, slide },
    muzzle: marker(root, 0, 0.06, -0.175, 'muzzle'),
    eject: marker(root, 0.014, 0.07, -0.03, 'eject'),
    sight: marker(root, 0, 0.0845, 0.025, 'sight'),
    hipPosition: new Vector3(0.08, -0.12, -0.33),
    hipRotation: new Euler(0.03, 0.05, 0.03),
    eyeRelief: 0.3,
  };
}

function m60(kit: Kit, root: Group): Partial<WeaponModel> {
  kit.box(root, 'steel', 0.058, 0.07, 0.32, 0, 0.03, -0.1);
  const cover = new Group();
  cover.name = 'cover';
  cover.position.set(0, 0.068, -0.19);
  root.add(cover);
  kit.box(cover, 'steel', 0.06, 0.018, 0.17, 0, 0.007, 0.085);
  // Rear sight (sight line y = 0.112).
  kit.box(root, 'steel', 0.028, 0.02, 0.03, 0, 0.08, 0.03);
  kit.box(root, 'steel', 0.004, 0.03, 0.006, 0.0085, 0.104, 0.035);
  kit.box(root, 'steel', 0.004, 0.03, 0.006, -0.0085, 0.104, 0.035);
  kit.aperture(root, 'steel', 0.0072, 0.0042, 0.0025, 0, 0.112, 0.035);
  // Barrel assembly: barrel, gas cylinder, carry handle, front sight, flash hider, bipod.
  kit.cyl(root, 'steel', 0.0125, 0.0125, 0.6, 0, 0.035, -0.55, 12);
  kit.cyl(root, 'steel', 0.012, 0.012, 0.3, 0, 0.005, -0.4, 10);
  kit.box(root, 'steel', 0.012, 0.045, 0.012, -0.025, 0.06, -0.33);
  kit.box(root, 'steel', 0.012, 0.012, 0.12, -0.025, 0.08, -0.36);
  kit.box(root, 'steel', 0.012, 0.045, 0.012, -0.025, 0.06, -0.39);
  kit.box(root, 'steel', 0.005, 0.064, 0.012, 0, 0.08, -0.8);
  kit.cyl(root, 'steel', 0.017, 0.016, 0.09, 0, 0.035, -0.89, 10);
  kit.box(root, 'steel', 0.006, 0.006, 0.3, 0.012, 0.0, -0.55);
  kit.box(root, 'steel', 0.006, 0.006, 0.3, -0.012, 0.0, -0.55);
  // Plastic forend, stock and grip.
  kit.box(root, 'plastic', 0.06, 0.05, 0.14, 0, 0.0, -0.3);
  kit.box(root, 'plastic', 0.045, 0.085, 0.3, 0, 0.0, 0.2, 0.05, 0, 0);
  kit.box(root, 'plastic', 0.05, 0.12, 0.02, 0, -0.02, 0.35);
  kit.box(root, 'plastic', 0.03, 0.09, 0.042, 0, -0.06, 0.02, -0.35, 0, 0);
  kit.box(root, 'steel', 0.022, 0.006, 0.06, 0, -0.035, -0.03);
  // Ammunition belt hanging from the left of the feed tray.
  const belt = new Group();
  belt.name = 'belt';
  root.add(belt);
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const x = -0.035 - t * 0.05;
    const y = 0.07 - t * t * 0.2 - t * 0.04;
    const z = -0.12 + t * 0.02;
    const tilt = -t * 1.2;
    kit.cyl(belt, 'brass', 0.0055, 0.0055, 0.07, x, y, z, 8, false, 0, Math.PI / 2, tilt);
    kit.box(belt, 'steel', 0.008, 0.004, 0.024, x, y - 0.006, z - 0.015, 0, 0, tilt);
  }
  return {
    parts: { cover, belt },
    muzzle: marker(root, 0, 0.035, -0.94, 'muzzle'),
    eject: marker(root, 0.032, 0.03, -0.1, 'eject'),
    sight: marker(root, 0, 0.112, 0.035, 'sight'),
    hipPosition: new Vector3(0.115, -0.155, -0.26),
    hipRotation: new Euler(0.03, 0.04, 0.03),
    eyeRelief: 0.12,
  };
}

function ithaca(kit: Kit, root: Group): Partial<WeaponModel> {
  kit.box(root, 'blued', 0.04, 0.062, 0.2, 0, 0.022, -0.06);
  kit.cyl(root, 'blued', 0.0118, 0.0118, 0.5, 0, 0.04, -0.41, 12);
  kit.cyl(root, 'blued', 0.011, 0.011, 0.4, 0, 0.012, -0.36, 12);
  kit.box(root, 'blued', 0.01, 0.01, 0.02, 0, 0.026, -0.6);
  kit.sphere(root, 'brass', 0.0025, 0, 0.0545, -0.645);
  // Stock with a gentle drop.
  kit.box(root, 'wood', 0.036, 0.048, 0.12, 0, -0.008, 0.1, -0.2, 0, 0);
  kit.box(root, 'wood', 0.04, 0.095, 0.2, 0, -0.04, 0.25, -0.08, 0, 0);
  kit.box(root, 'rubber', 0.042, 0.11, 0.015, 0, -0.045, 0.355);
  kit.box(root, 'blued', 0.016, 0.006, 0.06, 0, -0.016, -0.0);
  // Ribbed "corn cob" pump.
  const pump = new Group();
  pump.name = 'pump';
  root.add(pump);
  kit.cyl(pump, 'wood', 0.021, 0.021, 0.14, 0, 0.012, -0.3, 14);
  for (let i = 0; i < 8; i++) kit.cyl(pump, 'wood', 0.023, 0.023, 0.006, 0, 0.012, -0.245 - i * 0.016, 14);
  // Shell used in the reload animation.
  const shell = new Group();
  shell.name = 'shell';
  shell.visible = false;
  root.add(shell);
  kit.cyl(shell, 'plastic', 0.0105, 0.0105, 0.055, 0, 0, 0, 10);
  kit.cyl(shell, 'brass', 0.011, 0.011, 0.014, 0, 0, 0.034, 10);
  (shell.userData as { color?: string }).color = 'red';
  return {
    parts: { pump, shell },
    muzzle: marker(root, 0, 0.04, -0.665, 'muzzle'),
    eject: marker(root, 0, -0.012, -0.05, 'eject'),
    sight: marker(root, 0, 0.0545, 0.03, 'sight'),
    hipPosition: new Vector3(0.1, -0.12, -0.26),
    hipRotation: new Euler(0.03, 0.045, 0.02),
    eyeRelief: 0.24,
  };
}

function m79(kit: Kit, root: Group): Partial<WeaponModel> {
  kit.box(root, 'wood', 0.044, 0.06, 0.12, 0, -0.01, 0.07, -0.1, 0, 0);
  kit.box(root, 'wood', 0.045, 0.12, 0.2, 0, -0.03, 0.22, -0.05, 0, 0);
  kit.box(root, 'rubber', 0.048, 0.13, 0.02, 0, -0.032, 0.33);
  kit.box(root, 'blued', 0.05, 0.06, 0.08, 0, 0.022, -0.01);
  kit.box(root, 'blued', 0.016, 0.006, 0.06, 0, -0.016, 0.02);
  // Barrel assembly hinged at the front of the receiver.
  const barrel = new Group();
  barrel.name = 'barrel';
  barrel.position.set(0, 0.0, -0.05);
  root.add(barrel);
  kit.cyl(barrel, 'blued', 0.0265, 0.0265, 0.32, 0, 0.03, -0.17, 16);
  kit.box(barrel, 'wood', 0.046, 0.03, 0.2, 0, 0.0, -0.12);
  kit.box(barrel, 'blued', 0.004, 0.045, 0.01, 0, 0.078, -0.315);
  // Folding leaf sight on top of the barrel.
  const leaf = new Group();
  leaf.name = 'leaf';
  leaf.position.set(0, 0.057, -0.06);
  barrel.add(leaf);
  kit.box(leaf, 'blued', 0.003, 0.05, 0.004, 0.0115, 0.025, 0);
  kit.box(leaf, 'blued', 0.003, 0.05, 0.004, -0.0115, 0.025, 0);
  kit.box(leaf, 'blued', 0.026, 0.004, 0.004, 0, 0.051, 0);
  kit.box(leaf, 'blued', 0.026, 0.004, 0.004, 0, 0.002, 0);
  // Aperture slider on the ladder (at the sight line).
  kit.box(leaf, 'blued', 0.02, 0.0025, 0.005, 0, 0.0372, 0);
  kit.aperture(leaf, 'blued', 0.0056, 0.0036, 0.002, 0, 0.043, 0);
  // Round used in the reload animation; lives in barrel space so it follows the opened breech.
  const shell = new Group();
  shell.name = 'shell';
  shell.visible = false;
  barrel.add(shell);
  kit.cyl(shell, 'brass', 0.021, 0.021, 0.08, 0, 0, 0, 14);
  kit.sphere(shell, 'od', 0.02, 0, 0, -0.045, 1, 1, 0.8);
  return {
    parts: { barrel, leaf, shell },
    muzzle: marker(barrel, 0, 0.03, -0.34, 'muzzle'),
    eject: marker(root, 0, 0.03, -0.06, 'eject'),
    // The leaf sight aperture when raised lines up with the front blade top (y = 0.1).
    sight: marker(root, 0, 0.1, -0.11, 'sight'),
    hipPosition: new Vector3(0.105, -0.13, -0.26),
    hipRotation: new Euler(0.03, 0.04, 0.02),
    eyeRelief: 0.14,
  };
}

function grenade(kit: Kit, root: Group): Partial<WeaponModel> {
  const g = new Group();
  g.name = 'grenade';
  root.add(g);
  kit.sphere(g, 'od', 0.031, 0, 0, 0, 1, 1.3, 1);
  kit.cyl(g, 'od', 0.012, 0.012, 0.022, 0, 0.045, 0, 10, true);
  kit.box(g, 'steel', 0.012, 0.075, 0.006, 0, 0.022, 0.034, 0.12, 0, 0);
  kit.cyl(g, 'steel', 0.012, 0.012, 0.002, 0.018, 0.05, 0, 14, true, 0, 0, Math.PI / 2);
  return {
    parts: { grenade: g },
    muzzle: marker(root, 0, 0, -0.05, 'muzzle'),
    eject: marker(root, 0, 0, 0, 'eject'),
    sight: marker(root, 0, 0.05, 0, 'sight'),
    hipPosition: new Vector3(0.12, -0.13, -0.25),
    hipRotation: new Euler(0, 0, 0),
    eyeRelief: 0.2,
  };
}

/** Hand placements per weapon: palm position and orientation (YXZ Euler) in weapon space. */
const HANDS: Record<WeaponId, { right: number[]; rightElbow: number[]; left: number[] | null; leftElbow: number[]; curlR: number; curlL: number }> = {
  // Right hand: back of the hand to the right, fingers wrapping round the front of the grip, forearm
  // running back, down and out to the right. Left hand: palm up under the fore-end.
  m16: { right: [0.03, -0.045, 0.06, 0.05, 0.15, -1.57], rightElbow: [0.35, -0.5, 0.8], left: [-0.01, 0.0, -0.3, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.55, 0.65], curlR: 0.9, curlL: 0.75 },
  m1911: { right: [0.03, -0.03, 0.035, 0.0, 0.1, -1.57], rightElbow: [0.2, -0.45, 0.87], left: [-0.03, -0.05, 0.03, 0.0, -0.2, 1.57], leftElbow: [-0.35, -0.45, 0.82], curlR: 0.9, curlL: 0.8 },
  m60: { right: [0.03, -0.05, 0.045, 0.05, 0.15, -1.57], rightElbow: [0.35, -0.5, 0.8], left: [-0.01, -0.042, -0.3, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.6, 0.6], curlR: 0.9, curlL: 0.75 },
  ithaca: { right: [0.034, -0.025, 0.095, 0.35, 0.15, -1.57], rightElbow: [0.35, -0.5, 0.8], left: [-0.01, -0.028, -0.3, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.55, 0.65], curlR: 0.85, curlL: 0.7 },
  m79: { right: [0.04, -0.015, 0.08, 0.25, 0.15, -1.57], rightElbow: [0.35, -0.5, 0.8], left: [-0.01, -0.032, -0.2, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.55, 0.65], curlR: 0.85, curlL: 0.7 },
  grenade: { right: [0.02, -0.025, 0.03, 0.0, 0.2, -1.2], rightElbow: [0.3, -0.55, 0.78], left: null, leftElbow: [0, 0, 1], curlR: 0.8, curlL: 0.6 },
};

const BUILDERS: Record<WeaponId, (kit: Kit, root: Group) => Partial<WeaponModel>> = { m16, m1911, m60, ithaca, m79, grenade };

export function buildWeaponModel(id: WeaponId, mats: Record<ViewMaterialKey, MeshStandardMaterial>): WeaponModel {
  const kit = new Kit(mats);
  const root = new Group();
  root.name = `view-${id}`;
  const info = BUILDERS[id](kit, root);
  const h = HANDS[id];
  const rightArm = buildArm(kit, 1, h.curlR);
  placeArm(rightArm, h.right, h.rightElbow);
  root.add(rightArm);
  const leftArm = buildArm(kit, -1, h.curlL);
  if (h.left) {
    placeArm(leftArm, h.left, h.leftElbow);
  } else {
    leftArm.visible = false;
  }
  root.add(leftArm);
  kit.finish();
  // Red hull for shotgun shells (plastic material instance with colour).
  const shell = info.parts?.shell;
  if (shell && (shell.userData as { color?: string }).color === 'red') {
    shell.traverse((o) => {
      if ((o as Mesh).isMesh && (o as Mesh).material === mats.plastic) {
        (o as Mesh).material = new MeshStandardMaterial({ color: new Color(0.42, 0.04, 0.03), roughness: 0.5, fog: false });
      }
    });
  }
  return {
    id,
    root,
    parts: info.parts ?? {},
    leftArm,
    rightArm,
    muzzle: info.muzzle as Object3D,
    eject: info.eject as Object3D,
    sight: info.sight as Object3D,
    hipPosition: info.hipPosition as Vector3,
    hipRotation: info.hipRotation as Euler,
    eyeRelief: info.eyeRelief as number,
  };
}
