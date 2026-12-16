import {
  CanvasTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { MaterialPatcher } from '../render/MaterialPatcher';

export type DecalKind = 'soil' | 'wood' | 'metal' | 'scorch';
const TILE: Record<DecalKind, [number, number]> = { soil: [0, 0.5], wood: [0.5, 0.5], metal: [0, 0], scorch: [0.5, 0] };

/** Draws the 2x2 decal atlas: soil hole, wood hole with splinters, metal dent, scorch mark. */
function createAtlas(): CanvasTexture {
  const size = 256;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const rnd = (() => {
    let s = 1234567;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  })();
  const blob = (cx: number, cy: number, r: number, color: string, jag: number): void => {
    ctx.beginPath();
    const n = 18;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = r * (1 - jag + rnd() * jag * 2);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.fillStyle = color;
    ctx.fill();
  };
  // Soil (top-left in texture space v 0.5..1 => canvas top-left).
  let cx = half / 2;
  let cy = half / 2;
  for (let i = 0; i < 10; i++) blob(cx + (rnd() - 0.5) * 40, cy + (rnd() - 0.5) * 40, 8 + rnd() * 10, 'rgba(40,28,18,0.35)', 0.4);
  blob(cx, cy, 22, 'rgba(35,24,14,0.8)', 0.3);
  blob(cx, cy, 11, 'rgba(10,7,4,0.95)', 0.25);
  // Wood (top-right).
  cx = half + half / 2;
  ctx.strokeStyle = 'rgba(214,180,120,0.9)';
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2;
    const l = 14 + rnd() * 22;
    ctx.lineWidth = 1.5 + rnd() * 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6);
    ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l * 0.6);
    ctx.stroke();
  }
  blob(cx, cy, 15, 'rgba(60,40,22,0.9)', 0.25);
  blob(cx, cy, 8, 'rgba(12,8,5,1)', 0.2);
  // Metal (bottom-left): bright ring, dark centre.
  cx = half / 2;
  cy = half + half / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 24);
  g.addColorStop(0, 'rgba(20,20,20,1)');
  g.addColorStop(0.35, 'rgba(40,40,40,1)');
  g.addColorStop(0.5, 'rgba(190,185,170,0.95)');
  g.addColorStop(0.75, 'rgba(120,115,100,0.5)');
  g.addColorStop(1, 'rgba(80,80,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - 32, cy - 32, 64, 64);
  // Scorch (bottom-right).
  cx = half + half / 2;
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2;
    const d = rnd() * 36;
    blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 10 + rnd() * 16, `rgba(14,11,8,${(0.25 + rnd() * 0.35).toFixed(2)})`, 0.5);
  }
  blob(cx, cy, 30, 'rgba(10,8,6,0.55)', 0.35);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Bullet holes and scorch marks: one instanced mesh with an atlas, recycled as a ring buffer. */
export class Decals {
  readonly mesh: InstancedMesh;
  private readonly capacity: number;
  private readonly tiles: InstancedBufferAttribute;
  private next = 0;
  private used = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly roll = new Quaternion();
  private readonly s = new Vector3();
  private readonly p = new Vector3();
  private readonly z = new Vector3(0, 0, 1);

  constructor(patcher: MaterialPatcher, capacity = 256) {
    this.capacity = capacity;
    const geo = new PlaneGeometry(1, 1);
    this.tiles = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    this.tiles.setUsage(DynamicDrawUsage);
    geo.setAttribute('aDecalTile', this.tiles);
    const mat = new MeshStandardMaterial({
      map: createAtlas(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      roughness: 0.9,
      metalness: 0,
    });
    mat.name = 'decal';
    patcher.patch(mat, {
      key: 'decal',
      extra: (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 aDecalTile;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * 0.5 + aDecalTile;');
      },
    });
    this.mesh = new InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'decals';
  }

  add(kind: DecalKind, point: Vector3, normal: Vector3, size: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.used = Math.min(this.capacity, this.used + 1);
    this.q.setFromUnitVectors(this.z, normal);
    this.roll.setFromAxisAngle(this.z, Math.random() * Math.PI * 2);
    this.q.multiply(this.roll);
    this.p.copy(point).addScaledVector(normal, 0.01);
    this.s.set(size, size, size);
    this.m.compose(this.p, this.q, this.s);
    this.mesh.setMatrixAt(i, this.m);
    const [u, v] = TILE[kind];
    this.tiles.setXY(i, u, v);
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tiles.needsUpdate = true;
  }
}
