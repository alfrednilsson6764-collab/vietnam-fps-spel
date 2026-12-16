import { BoxGeometry, type BufferGeometry, CylinderGeometry, Euler, type Material, Matrix4, Mesh, Quaternion, Vector3, BufferAttribute } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Group, groups, RAPIER, type Physics, type SurfaceType } from '../core/Physics';

export type StructureMaterial = 'planks' | 'weave' | 'thatch' | 'pole' | 'sandbag' | 'logs' | 'dirt' | 'metal' | 'crate';

const SURFACE: Record<StructureMaterial, SurfaceType> = {
  planks: 'wood',
  weave: 'wood',
  thatch: 'thatch',
  pole: 'wood',
  sandbag: 'sandbag',
  logs: 'wood',
  dirt: 'dirt',
  metal: 'metal',
  crate: 'wood',
};

/**
 * Collects primitive pieces into merged geometries per material and creates matching colliders.
 * UVs are box-projected in world/local metres so textures keep a constant texel density.
 */
export class StructureBuilder {
  private readonly parts = new Map<StructureMaterial, BufferGeometry[]>();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();

  constructor(
    private readonly physics: Physics,
    /** Texture world size in metres per material (one texture repeat). */
    private readonly uvScale: Partial<Record<StructureMaterial, number>> = {},
  ) {}

  /** Box projection UVs computed in the geometry's current space. */
  private projectUV(g: BufferGeometry, scale: number): void {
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
    g.setAttribute('uv', new BufferAttribute(uv, 2));
  }

  private push(mat: StructureMaterial, g: BufferGeometry): void {
    let list = this.parts.get(mat);
    if (!list) {
      list = [];
      this.parts.set(mat, list);
    }
    // Normalise attributes so geometries can be merged.
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    list.push(g);
  }

  /**
   * Adds a box. Position is the box centre in world space; rotation in radians (yaw, pitch, roll as Euler XYZ order 'YXZ').
   * When `collide` is set an equivalent cuboid collider is created.
   */
  box(mat: StructureMaterial, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0, collide = true): void {
    const g = new BoxGeometry(sx, sy, sz);
    this.projectUV(g, this.uvScale[mat] ?? 2);
    this.e.set(rx, ry, rz, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(new Vector3(cx, cy, cz), this.q, new Vector3(1, 1, 1));
    g.applyMatrix4(this.m);
    this.push(mat, g);
    if (collide) {
      this.physics.addCollider(
        RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
          .setTranslation(cx, cy, cz)
          .setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w })
          .setCollisionGroups(groups(Group.WORLD, 0xffff)),
        { surface: SURFACE[mat] },
      );
    }
  }

  /** Invisible cuboid collider rotated around Y. */
  collider(mat: StructureMaterial, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number): void {
    this.q.setFromEuler(this.e.set(0, yaw, 0, 'YXZ'));
    this.physics.addCollider(
      RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
        .setTranslation(cx, cy, cz)
        .setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w })
        .setCollisionGroups(groups(Group.WORLD, 0xffff)),
      { surface: SURFACE[mat] },
    );
  }

  /** Vertical (or tilted) cylinder from base point with given height. */
  cylinder(mat: StructureMaterial, x: number, y: number, z: number, radius: number, height: number, rx = 0, rz = 0, collide = true, radial = 7): void {
    const g = new CylinderGeometry(radius * 0.9, radius, height, radial, 1);
    g.translate(0, height / 2, 0);
    // Cylinder UVs: wrap around, metres along height.
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) * height) / (this.uvScale[mat] ?? 2));
    this.e.set(rx, 0, rz, 'XYZ');
    this.q.setFromEuler(this.e);
    this.m.compose(new Vector3(x, y, z), this.q, new Vector3(1, 1, 1));
    g.applyMatrix4(this.m);
    this.push(mat, g);
    if (collide) {
      const center = new Vector3(0, height / 2, 0).applyQuaternion(this.q).add(new Vector3(x, y, z));
      this.physics.addCollider(
        RAPIER.ColliderDesc.cylinder(height / 2, radius)
          .setTranslation(center.x, center.y, center.z)
          .setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w })
          .setCollisionGroups(groups(Group.WORLD, 0xffff)),
        { surface: SURFACE[mat] },
      );
    }
  }

  /** Adds an arbitrary geometry (already in world space with uv). */
  custom(mat: StructureMaterial, g: BufferGeometry): void {
    this.push(mat, g);
  }

  /** Merges everything into one mesh per material. */
  build(materials: Record<StructureMaterial, Material>): Mesh[] {
    const meshes: Mesh[] = [];
    for (const [mat, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new Mesh(merged, materials[mat]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.name = `structure-${mat}`;
      meshes.push(mesh);
    }
    this.parts.clear();
    return meshes;
  }
}
