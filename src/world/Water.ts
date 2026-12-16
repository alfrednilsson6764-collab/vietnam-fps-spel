import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, Vector2, type Texture } from 'three';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import { PADDIES, paddyAt, paddyCellLevel, paddyWorld } from './Layout';
import type { Terrain } from './Terrain';

/**
 * River (flowing) and rice paddy (still) water surfaces. Both use a physically based material that
 * reflects the sky environment map with Fresnel, with animated normals injected into the shader.
 */
export class Water {
  readonly river: Mesh;
  readonly paddies: Mesh;

  constructor(
    private readonly terrain: Terrain,
    patcher: MaterialPatcher,
    normalMap: Texture,
  ) {
    this.river = new Mesh(this.buildRiverGeometry(), this.createMaterial(patcher, normalMap, true));
    this.river.receiveShadow = true;
    this.river.name = 'river';
    this.paddies = new Mesh(this.buildPaddyGeometry(), this.createMaterial(patcher, normalMap, false));
    this.paddies.receiveShadow = true;
    this.paddies.name = 'paddy-water';
    for (const m of [this.river, this.paddies]) {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      m.renderOrder = 2;
    }
  }

  private createMaterial(patcher: MaterialPatcher, normalMap: Texture, flowing: boolean): MeshStandardMaterial {
    const mat = new MeshStandardMaterial({
      color: flowing ? new Color(0x3a3a22) : new Color(0x2e3524),
      roughness: flowing ? 0.09 : 0.07,
      metalness: 0,
      transparent: true,
      opacity: flowing ? 0.86 : 0.7,
      normalMap,
      normalScale: new Vector2(flowing ? 0.55 : 0.25, flowing ? 0.55 : 0.25),
      envMapIntensity: 1.0,
    });
    mat.name = flowing ? 'river-water' : 'paddy-water';
    patcher.patch(mat, {
      key: flowing ? 'river' : 'paddy',
      extra: (shader) => {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWetness;')
          .replace(
            'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
            flowing
              ? `vec2 flowUv = vNormalMapUv;
vec3 mapN = ( texture2D( normalMap, flowUv * vec2( 1.0, 0.6 ) + vec2( 0.0, -uTime * 0.32 ) ).xyz * 2.0 - 1.0 )
  + ( texture2D( normalMap, flowUv * vec2( 1.7, 1.1 ) + vec2( 0.37, -uTime * 0.51 ) ).xyz * 2.0 - 1.0 ) * 0.7
  + ( texture2D( normalMap, flowUv * 4.0 + vec2( uTime * 0.07, uTime * 0.11 ) ).xyz * 2.0 - 1.0 ) * uWetness * 0.9;
mapN = normalize( mapN );`
              : `vec3 mapN = ( texture2D( normalMap, vNormalMapUv + vec2( uTime * 0.012, uTime * 0.008 ) ).xyz * 2.0 - 1.0 )
  + ( texture2D( normalMap, vNormalMapUv * 1.9 - vec2( uTime * 0.01, uTime * 0.016 ) ).xyz * 2.0 - 1.0 )
  + ( texture2D( normalMap, vNormalMapUv * 6.0 + vec2( uTime * 0.21, uTime * 0.13 ) ).xyz * 2.0 - 1.0 ) * uWetness * 1.5;
mapN = normalize( mapN );`,
          )
          .replace(
            '#include <lights_fragment_maps>',
            `#include <lights_fragment_maps>
#if defined( RE_IndirectSpecular )
{
  // The sky is only visible high up: near the horizon the water mirrors the dark treeline.
  vec3 reflWorld = inverseTransformDirection( reflect( - geometryViewDir, normal ), viewMatrix );
  float treeline = 1.0 - smoothstep( 0.0, ${flowing ? '0.38' : '0.2'}, reflWorld.y );
  radiance = mix( radiance, fogColor * 0.22, treeline * 0.9 );
}
#endif`,
          )
          .replace(
            '#include <opaque_fragment>',
            `{
  // Fresnel: transparent when looking down, a mirror at grazing angles.
  float fresnelA = pow( 1.0 - saturate( dot( normal, geometryViewDir ) ), 4.0 );
  diffuseColor.a = mix( diffuseColor.a, 1.0, fresnelA );
}
#include <opaque_fragment>`,
          );
      },
    });
    return mat;
  }

  private buildRiverGeometry(): BufferGeometry {
    const r = this.terrain.river;
    const step = 4;
    const across = [-1, -0.6, -0.25, 0, 0.25, 0.6, 1];
    const rows = Math.floor(r.length / step) + 1;
    const pos = new Float32Array(rows * across.length * 3);
    const nrm = new Float32Array(rows * across.length * 3);
    const uv = new Float32Array(rows * across.length * 2);
    let k = 0;
    for (let i = 0; i < rows; i++) {
      const s = Math.min(i * step, r.length);
      const { p, tx, tz } = r.pointAt(s);
      const half = r.widthAt(s) * 0.5 + 2.8;
      const y = r.waterLevelAt(s);
      for (const a of across) {
        // Side vector: rotate tangent by -90 degrees around Y.
        const x = p.x + tz * a * half;
        const z = p.z - tx * a * half;
        pos[k * 3] = x;
        pos[k * 3 + 1] = y;
        pos[k * 3 + 2] = z;
        nrm[k * 3 + 1] = 1;
        uv[k * 2] = ((a + 1) * half) / 9;
        uv[k * 2 + 1] = s / 9;
        k++;
      }
    }
    const idx: number[] = [];
    const w = across.length;
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < w - 1; j++) {
        const a = i * w + j;
        const b = a + 1;
        const c = a + w;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nrm, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  private buildPaddyGeometry(): BufferGeometry {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const inset = PADDIES.dike * 0.5;
    for (let c = 0; c < PADDIES.cols; c++) {
      for (let r = 0; r < PADDIES.rows; r++) {
        const y = paddyCellLevel(c, r) + PADDIES.waterDepth;
        const u0 = c * PADDIES.cellW + inset;
        const u1 = (c + 1) * PADDIES.cellW - inset;
        const v0 = r * PADDIES.cellL + inset;
        const v1 = (r + 1) * PADDIES.cellL - inset;
        const base = pos.length / 3;
        for (const [u, v] of [
          [u0, v0],
          [u1, v0],
          [u1, v1],
          [u0, v1],
        ] as const) {
          const w = paddyWorld(u, v);
          pos.push(w.x, y, w.z);
          uv.push(w.x / 7, w.z / 7);
        }
        idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    const n = new Float32Array(pos.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    g.setAttribute('normal', new BufferAttribute(n, 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  /** Water surface height at (x, z) or -Infinity when there is no water. */
  surfaceAt(x: number, z: number): number {
    let level = this.terrain.riverLevelAt(x, z);
    const p = paddyAt(x, z);
    if (p.inside && p.dike < 0.5) level = Math.max(level, p.level + PADDIES.waterDepth);
    return level;
  }

  /** Depth of water above the terrain at (x, z). */
  depthAt(x: number, z: number): number {
    const s = this.surfaceAt(x, z);
    if (s === -Infinity) return 0;
    return Math.max(0, s - this.terrain.heightAt(x, z));
  }
}
