import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  Path,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PBRTextureSet } from '../../world/textures/TextureLibrary';

/**
 * Building blocks for the procedural first-person models: materials, a "kit" that collects shaped
 * primitives per material and merges them, extruded side profiles, lathed (turned) parts and markers.
 *
 * Weapon space: -Z points along the barrel, +Y up, metres, origin at the trigger.
 */

export type ViewMaterialKey =
  | 'steel'
  | 'blued'
  | 'alu'
  | 'plastic'
  | 'wood'
  | 'woodRed'
  | 'bakelite'
  | 'brass'
  | 'copper'
  | 'od'
  | 'paint'
  | 'hull'
  | 'dark'
  | 'skin'
  | 'sleeve'
  | 'sleeveNva'
  | 'rubber';

export interface ViewTextures {
  metal: PBRTextureSet;
  wood: PBRTextureSet;
  fabric: PBRTextureSet;
  skin: PBRTextureSet;
}

export type ViewMaterials = Record<ViewMaterialKey, MeshStandardMaterial>;

export function createViewMaterials(t: ViewTextures): ViewMaterials {
  const std = (p: ConstructorParameters<typeof MeshStandardMaterial>[0], normal = 0.35): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ fog: false, ...p });
    // The baked normal maps are tuned for world surfaces; seen this close they need to be subtler.
    m.normalScale.set(normal, normal);
    return m;
  };
  const phys = (p: ConstructorParameters<typeof MeshPhysicalMaterial>[0], normal = 0.35): MeshPhysicalMaterial => {
    const m = new MeshPhysicalMaterial({ fog: false, ...p });
    m.normalScale.set(normal, normal);
    return m;
  };
  const metal = t.metal;
  return {
    // Parkerized (phosphated) steel: dark grey-green, matte, with worn bright edges from the texture.
    steel: std({ color: new Color(0.085, 0.088, 0.082), metalness: 0.6, roughness: 1.15, roughnessMap: metal.ormMap, normalMap: metal.normalMap }),
    // Hot blued steel: blue-black and glossier.
    blued: std({ color: new Color(0.045, 0.05, 0.065), metalness: 0.8, roughness: 0.8, roughnessMap: metal.ormMap, normalMap: metal.normalMap }),
    // Hard anodised aluminium (M16 receivers): charcoal grey with a soft sheen.
    alu: std({ color: new Color(0.05, 0.051, 0.054), metalness: 0.25, roughness: 1.15, roughnessMap: metal.ormMap, normalMap: metal.normalMap }, 0.2),
    // Black glass-filled plastic furniture.
    plastic: std({ color: new Color(0.038, 0.038, 0.04), metalness: 0, roughness: 0.62, normalMap: metal.normalMap }, 0.15),
    // Oiled walnut with a thin varnish coat.
    wood: phys({ map: t.wood.map, normalMap: t.wood.normalMap, roughnessMap: t.wood.ormMap, color: new Color(0.62, 0.48, 0.4), roughness: 1.05, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.42 }, 0.5),
    // Reddish shellac-finished birch / beech (Chinese and Soviet rifles).
    woodRed: phys({ map: t.wood.map, normalMap: t.wood.normalMap, roughnessMap: t.wood.ormMap, color: new Color(0.72, 0.4, 0.3), roughness: 0.9, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.22 }, 0.45),
    bakelite: phys({ color: new Color(0.2, 0.085, 0.04), roughness: 0.42, metalness: 0, normalMap: metal.normalMap, clearcoat: 0.25, clearcoatRoughness: 0.4 }, 0.5),
    brass: std({ color: new Color(0.8, 0.6, 0.3), metalness: 1, roughness: 0.3, normalMap: metal.normalMap }, 0.12),
    copper: std({ color: new Color(0.74, 0.42, 0.27), metalness: 1, roughness: 0.34 }),
    // Olive drab paint on metal.
    od: std({ map: metal.map, color: new Color(2.2, 2.5, 1.35), metalness: 0.15, roughness: 0.75, normalMap: metal.normalMap }, 0.3),
    paint: std({ color: new Color(0.6, 0.46, 0.08), metalness: 0.1, roughness: 0.6 }),
    // Red plastic shotgun shell hull.
    hull: std({ color: new Color(0.46, 0.05, 0.035), metalness: 0, roughness: 0.45 }),
    // Bores, ports and gaps.
    dark: std({ color: new Color(0.006, 0.006, 0.006), metalness: 0.2, roughness: 0.9 }),
    // Sun-tanned skin with a soft sheen instead of subsurface scattering.
    skin: phys(
      { map: t.skin.map, normalMap: t.skin.normalMap, roughnessMap: t.skin.ormMap, color: new Color(0.5, 0.34, 0.26), roughness: 0.9, metalness: 0, sheen: 0.2, sheenRoughness: 0.55, sheenColor: new Color(0.85, 0.42, 0.32) },
      0.6,
    ),
    // OG-107 jungle fatigues.
    sleeve: std({ map: t.fabric.map, normalMap: t.fabric.normalMap, color: new Color(0.25, 0.28, 0.15), roughness: 0.95, metalness: 0 }, 0.9),
    // NVA green-khaki cotton uniform.
    sleeveNva: std({ map: t.fabric.map, normalMap: t.fabric.normalMap, color: new Color(0.36, 0.37, 0.23), roughness: 0.95, metalness: 0 }, 0.9),
    rubber: std({ color: new Color(0.045, 0.04, 0.035), roughness: 0.85, metalness: 0, normalMap: metal.normalMap }, 0.5),
  };
}

/** Texture repeat in metres per material for box projected UVs. */
const UV_SCALE: Partial<Record<ViewMaterialKey, number>> = {
  wood: 0.35,
  woodRed: 0.35,
  steel: 0.22,
  blued: 0.28,
  alu: 0.26,
  od: 0.2,
  skin: 0.12,
  sleeve: 0.2,
  sleeveNva: 0.2,
};

/** Box projected UVs. Side and top faces both run the texture's U along the barrel (wood grain). */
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
      u = pos.getZ(i);
      v = pos.getX(i);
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

/** A profile point (z, y); a third element of 1 keeps the corner sharp when rounding. */
export type PPt = readonly [number, number] | readonly [number, number, number];

/** Corner cutting (Chaikin) on a closed polygon; corners flagged sharp are kept. */
function chaikin(pts: readonly PPt[], iterations: number): PPt[] {
  let cur: PPt[] = [...pts];
  for (let k = 0; k < iterations; k++) {
    const next: PPt[] = [];
    const n = cur.length;
    for (let i = 0; i < n; i++) {
      const p = cur[i] as PPt;
      if (p[2] === 1) {
        next.push(p);
        continue;
      }
      const a = cur[(i - 1 + n) % n] as PPt;
      const b = cur[(i + 1) % n] as PPt;
      next.push([p[0] * 0.75 + a[0] * 0.25, p[1] * 0.75 + a[1] * 0.25]);
      next.push([p[0] * 0.75 + b[0] * 0.25, p[1] * 0.75 + b[1] * 0.25]);
    }
    cur = next;
  }
  return cur;
}

/** Points of a circle in profile space (for round holes). */
export function circle(z: number, y: number, r: number, n = 12): PPt[] {
  const out: PPt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([z + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  return out;
}

/** Rectangle with optionally rounded corners in profile space. */
export function rect(z0: number, y0: number, z1: number, y1: number): PPt[] {
  return [
    [z0, y0],
    [z1, y0],
    [z1, y1],
    [z0, y1],
  ];
}

export interface ProfileOptions {
  /** Centre of the extrusion along X. */
  x?: number;
  /** Rounded edge size (defaults to a small chamfer). */
  bevel?: number;
  /** Chaikin iterations for softer outlines. */
  round?: number;
  holes?: PPt[][];
  /** Width multiplier as a function of (z, y): tapers stocks and grips. */
  taper?: (z: number, y: number) => number;
}

export interface LatheOptions {
  /** Radial ribs: count and depth (fraction of the radius). */
  ribs?: [number, number];
  /** Lobed cross-section: count, amount, phase (radians, 0 = lobe at the top). */
  lobes?: [number, number, number];
  /** Cross-section scale along X and Y. */
  scaleX?: number;
  scaleY?: number;
  /** Partial revolution: start angle and length. */
  phi?: [number, number];
}

const CREASE = 0.7;

/** Collects primitives per (group, material) and merges them into meshes. */
export class Kit {
  private readonly pending = new Map<Object3D, Map<ViewMaterialKey, BufferGeometry[]>>();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3(1, 1, 1);
  private readonly p = new Vector3();

  constructor(private readonly mats: Record<ViewMaterialKey, Material>) {}

  /** Adds a geometry with position and XYZ Euler rotation (and an optional scale). */
  add(target: Object3D, mat: ViewMaterialKey, g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): void {
    this.e.set(rx, ry, rz, 'XYZ');
    this.q.setFromEuler(this.e);
    this.addQ(target, mat, g, this.p.set(x, y, z), this.q, sx, sy, sz);
  }

  addQ(target: Object3D, mat: ViewMaterialKey, geometry: BufferGeometry, pos: Vector3, q: Quaternion, sx = 1, sy = 1, sz = 1): void {
    let g = geometry.index ? geometry.toNonIndexed() : geometry;
    this.m.compose(pos, q, this.s.set(sx, sy, sz));
    g.applyMatrix4(this.m);
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.clearGroups();
    g = toCreasedNormals(g, CREASE);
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
    list.push(g);
  }

  box(t: Object3D, mat: ViewMaterialKey, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.add(t, mat, new BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
  }

  /** Box with rounded edges. */
  rbox(t: Object3D, mat: ViewMaterialKey, w: number, h: number, d: number, r: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const rr = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
    this.add(t, mat, new RoundedBoxGeometry(w, h, d, 2, rr), x, y, z, rx, ry, rz);
  }

  /** Cylinder along Z (or Y when `vertical`). */
  cyl(t: Object3D, mat: ViewMaterialKey, r0: number, r1: number, len: number, x: number, y: number, z: number, seg = 14, vertical = false, rx = 0, ry = 0, rz = 0): void {
    const g = new CylinderGeometry(r1, r0, len, seg, 1);
    if (!vertical) g.rotateX(-Math.PI / 2);
    this.add(t, mat, g, x, y, z, rx, ry, rz);
  }

  /** Cylinder along X (pins, knobs, drums seen from the side). */
  cylX(t: Object3D, mat: ViewMaterialKey, r: number, len: number, x: number, y: number, z: number, seg = 12): void {
    const g = new CylinderGeometry(r, r, len, seg, 1);
    g.rotateZ(Math.PI / 2);
    this.add(t, mat, g, x, y, z);
  }

  sphere(t: Object3D, mat: ViewMaterialKey, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ws = 14, hs = 10): void {
    this.add(t, mat, new SphereGeometry(r, ws, hs), x, y, z, 0, 0, 0, sx, sy, sz);
  }

  /** Flat aperture disc facing along Z with a round hole (peep sights, hooded front sights). */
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

  /** Capsule along Y. */
  capsule(t: Object3D, mat: ViewMaterialKey, r: number, len: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.add(t, mat, new CapsuleGeometry(r, len, 3, 10), x, y, z, rx, ry, rz);
  }

  /** Capsule from point a to point b. */
  segment(t: Object3D, mat: ViewMaterialKey, r: number, a: Vector3, b: Vector3): void {
    const dir = new Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-5) return;
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.divideScalar(len));
    const mid = new Vector3().addVectors(a, b).multiplyScalar(0.5);
    this.addQ(t, mat, new CapsuleGeometry(r, len, 3, 10), mid, q);
  }

  /** Ring around the Z axis (sling swivels, barrel bands, watch straps). */
  torus(t: Object3D, mat: ViewMaterialKey, radius: number, tube: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1): void {
    this.add(t, mat, new TorusGeometry(radius, tube, 8, 20), x, y, z, rx, ry, rz, sx, sy, 1);
  }

  /**
   * Side profile extruded across the weapon: `pts` are (z, y) points of the outline in weapon space,
   * `width` the total thickness along X.
   */
  profile(t: Object3D, mat: ViewMaterialKey, pts: readonly PPt[], width: number, o: ProfileOptions = {}): void {
    const bevel = Math.max(0, Math.min(o.bevel ?? 0.0012, width * 0.3));
    const round = o.round ?? 0;
    const toV = (list: readonly PPt[]): Vector2[] => (round > 0 ? chaikin(list, round) : list).map((p) => new Vector2(-p[0], p[1]));
    const shape = new Shape(toV(pts));
    for (const h of o.holes ?? []) shape.holes.push(new Path(toV(h)));
    const depth = Math.max(0.0004, width - 2 * bevel);
    const g = new ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 2,
      curveSegments: 4,
    });
    g.translate(0, 0, -depth / 2);
    // Shape X (= -z) becomes weapon Z, the extrusion axis becomes weapon X.
    g.rotateY(Math.PI / 2);
    if (o.taper) {
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * o.taper(pos.getZ(i), pos.getY(i)));
    }
    this.add(t, mat, g, o.x ?? 0, 0, 0);
  }

  /**
   * Turned part around an axis parallel to Z through (x, y). `rz` holds (radius, z) pairs from the
   * rear to the front (decreasing z).
   */
  lathe(t: Object3D, mat: ViewMaterialKey, rz: readonly number[], x: number, y: number, seg = 18, o: LatheOptions = {}): void {
    const pts: Vector2[] = [];
    for (let i = 0; i + 1 < rz.length; i += 2) pts.push(new Vector2(rz[i] as number, -(rz[i + 1] as number)));
    const g = new LatheGeometry(pts, seg, o.phi?.[0] ?? 0, o.phi?.[1] ?? Math.PI * 2);
    // Lathe space: x = r sin(phi), z = r cos(phi), y = -z(weapon). Angle around the barrel from +X.
    if (o.ribs || o.lobes || o.scaleX || o.scaleY) {
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const ang = Math.atan2(lz, lx);
        let k = 1;
        if (o.ribs) k *= 1 + o.ribs[1] * (Math.sin(ang * o.ribs[0]) > 0 ? 1 : 0);
        if (o.lobes) k *= 1 + o.lobes[1] * Math.cos(o.lobes[0] * (ang - Math.PI / 2 - o.lobes[2]));
        pos.setX(i, lx * k * (o.scaleX ?? 1));
        pos.setZ(i, lz * k * (o.scaleY ?? 1));
      }
    }
    g.rotateX(-Math.PI / 2);
    this.add(t, mat, g, x, y, 0);
  }

  /** Turned part around a vertical axis; `ry` holds (radius, y) pairs from the bottom up. */
  latheY(t: Object3D, mat: ViewMaterialKey, ry: readonly number[], x: number, y: number, z: number, seg = 16, sx = 1, sz = 1): void {
    const pts: Vector2[] = [];
    for (let i = 0; i + 1 < ry.length; i += 2) pts.push(new Vector2(ry[i] as number, ry[i + 1] as number));
    this.add(t, mat, new LatheGeometry(pts, seg), x, y, z, 0, 0, 0, sx, 1, sz);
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

export function marker(parent: Object3D, x: number, y: number, z: number, name: string): Object3D {
  const o = new Object3D();
  o.name = name;
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}
