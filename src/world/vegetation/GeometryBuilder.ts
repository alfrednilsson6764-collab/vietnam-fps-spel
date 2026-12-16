import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import type { AtlasRegion } from './FoliageAtlas';

/**
 * Accumulates vertices for procedural meshes. Every vertex carries a colour (used as AO/tint) and a
 * wind weight read by the vegetation wind shader.
 */
export class GeometryBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly wind: number[] = [];
  private readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  vertex(p: Vector3, n: Vector3, u: number, v: number, shade = 1, wind = 0): number {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(shade, shade, shade);
    this.wind.push(wind);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /**
   * Tapered tube following a path of points. `radii` per path point, UV u around, v along length.
   * `windAt(t)` gives the wind weight for normalised height t.
   */
  tube(path: Vector3[], radii: number[], radial: number, uvScaleV: number, windAt: (t: number) => number, shadeAt: (t: number) => number = () => 1, cap = false): void {
    const base = this.vertexCount;
    const up = new Vector3(0, 1, 0);
    const tangent = new Vector3();
    const side = new Vector3();
    const bin = new Vector3();
    const p = new Vector3();
    const n = new Vector3();
    let along = 0;
    for (let i = 0; i < path.length; i++) {
      const cur = path[i] as Vector3;
      const next = path[Math.min(i + 1, path.length - 1)] as Vector3;
      const prev = path[Math.max(i - 1, 0)] as Vector3;
      tangent.subVectors(next, prev).normalize();
      if (i > 0) along += cur.distanceTo(prev);
      side.crossVectors(Math.abs(tangent.y) > 0.99 ? new Vector3(1, 0, 0) : up, tangent).normalize();
      bin.crossVectors(tangent, side).normalize();
      const r = radii[i] as number;
      const t = i / (path.length - 1);
      for (let k = 0; k <= radial; k++) {
        const a = (k / radial) * Math.PI * 2;
        n.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(bin, Math.sin(a)).normalize();
        p.copy(cur).addScaledVector(n, r);
        this.vertex(p, n, k / radial, along * uvScaleV, shadeAt(t), windAt(t));
      }
    }
    const ring = radial + 1;
    for (let i = 0; i < path.length - 1; i++) {
      for (let k = 0; k < radial; k++) {
        const a = base + i * ring + k;
        const b = a + ring;
        this.quad(a, a + 1, b + 1, b);
      }
    }
    if (cap) {
      const last = path[path.length - 1] as Vector3;
      const c = this.vertex(last, tangent, 0.5, along * uvScaleV, shadeAt(1), windAt(1));
      const lastRing = base + (path.length - 1) * ring;
      for (let k = 0; k < radial; k++) this.tri(lastRing + k, lastRing + k + 1, c);
    }
  }

  /** A single quad card centred at `center`, spanned by `right` (half width) and `up` (full height from bottom). */
  card(bottom: Vector3, right: Vector3, upv: Vector3, region: AtlasRegion, normal: Vector3, shadeBottom: number, shadeTop: number, windBottom: number, windTop: number): void {
    const p = new Vector3();
    const a = this.vertex(p.copy(bottom).sub(right), normal, region.u0, region.v0, shadeBottom, windBottom);
    const b = this.vertex(p.copy(bottom).add(right), normal, region.u1, region.v0, shadeBottom, windBottom);
    const c = this.vertex(p.copy(bottom).add(right).add(upv), normal, region.u1, region.v1, shadeTop, windTop);
    const d = this.vertex(p.copy(bottom).sub(right).add(upv), normal, region.u0, region.v1, shadeTop, windTop);
    this.quad(a, b, c, d);
  }

  /**
   * A curved strip (frond / blade) starting at `origin`, heading in `dir` (horizontal azimuth),
   * rising with `lift` and drooping with `droop`. Has a slight V-fold through its centre line.
   */
  frond(origin: Vector3, azimuth: number, length: number, width: number, lift: number, droop: number, segments: number, region: AtlasRegion, windBase: number, windTip: number, fold = 0.15, shadeBase = 0.7, reach = 1): void {
    const dirX = Math.sin(azimuth);
    const dirZ = Math.cos(azimuth);
    const sideX = Math.cos(azimuth);
    const sideZ = -Math.sin(azimuth);
    const base = this.vertexCount;
    const p = new Vector3();
    const n = new Vector3();
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const dist = t * length * reach;
      const y = lift * t * length - droop * t * t * length;
      const cx = origin.x + dirX * dist;
      const cz = origin.z + dirZ * dist;
      const cy = origin.y + y;
      const w = width * (0.35 + Math.sin(Math.min(t * 1.15, 1) * Math.PI) * 0.65) * (1 - t * 0.3);
      const v = region.v0 + (region.v1 - region.v0) * t;
      const wind = windBase + (windTip - windBase) * t;
      const shade = shadeBase + (1 - shadeBase) * t;
      // Slope of the centre line to orient the normal.
      const dy = (lift - 2 * droop * t) / Math.max(reach, 0.05);
      n.set(-dirX * dy, 1, -dirZ * dy).normalize();
      for (let s = -1; s <= 1; s++) {
        p.set(cx + sideX * w * s, cy - Math.abs(s) * w * fold, cz + sideZ * w * s);
        const u = region.u0 + (region.u1 - region.u0) * (s * 0.5 + 0.5);
        this.vertex(p, n, u, v, shade, wind);
      }
    }
    for (let i = 0; i < segments; i++) {
      const r0 = base + i * 3;
      const r1 = r0 + 3;
      this.quad(r0, r0 + 1, r1 + 1, r1);
      this.quad(r0 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nrm), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aWind', new BufferAttribute(new Float32Array(this.wind), 1));
    const vc = this.vertexCount;
    g.setIndex(vc > 65535 ? new BufferAttribute(new Uint32Array(this.idx), 1) : new BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
