import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';

interface Tracer {
  start: Vector3;
  dir: Vector3;
  travelled: number;
  length: number;
  speed: number;
  maxDist: number;
  color: Color;
}

/** Glowing tracer rounds (red for US ammunition, green for enemy ammunition). */
export class Tracers {
  readonly mesh: InstancedMesh;
  private readonly active: Tracer[] = [];
  private readonly pool: Tracer[] = [];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly p = new Vector3();
  private readonly z = new Vector3(0, 0, 1);

  constructor(private readonly capacity = 48) {
    // Two crossed quads along +Z from 0..1.
    const w = 0.5;
    const pos = [-w, 0, 0, w, 0, 0, w, 0, 1, -w, 0, 0, w, 0, 1, -w, 0, 1, 0, -w, 0, 0, w, 0, 0, w, 1, 0, -w, 0, 0, w, 1, 0, -w, 1];
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const mat = new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false, fog: false, side: DoubleSide });
    this.mesh = new InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.setColorAt(0, new Color());
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.name = 'tracers';
  }

  fire(start: Vector3, dir: Vector3, maxDist: number, color: Color, speed = 820): void {
    if (this.active.length >= this.capacity) return;
    const t = this.pool.pop() ?? { start: new Vector3(), dir: new Vector3(), travelled: 0, length: 0, speed: 0, maxDist: 0, color: new Color() };
    t.start.copy(start);
    t.dir.copy(dir);
    t.travelled = 0;
    t.length = 6;
    t.speed = speed;
    t.maxDist = maxDist;
    t.color.copy(color);
    this.active.push(t);
  }

  update(dt: number): void {
    let n = 0;
    for (let i = 0; i < this.active.length; i++) {
      const t = this.active[i] as Tracer;
      t.travelled += t.speed * dt;
      const head = Math.min(t.travelled, t.maxDist);
      const tail = Math.max(0, t.travelled - t.length);
      if (tail >= t.maxDist) {
        this.pool.push(t);
        this.active.splice(i, 1);
        i--;
        continue;
      }
      const len = Math.max(0.01, head - tail);
      this.p.copy(t.start).addScaledVector(t.dir, tail);
      this.q.setFromUnitVectors(this.z, t.dir);
      // Wider when far away so it stays visible.
      this.s.set(0.035, 0.035, len);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, t.color);
      n++;
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
