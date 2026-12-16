import { Color, type Material, ShaderChunk, Vector2, Vector3, Vector4, type WebGLProgramParametersWithUniforms } from 'three';
import type { CSM } from 'three/addons/csm/CSM.js';

export interface PatchOptions {
  /** Vertex wind sway driven by the `aWind` attribute (vegetation). */
  wind?: boolean;
  /** Darken and smoothen surfaces while it rains. */
  wetness?: boolean;
  /** Soft, non-flipped normals for double-sided foliage cards. */
  foliage?: boolean;
  /**
   * Shrinks instances smoothly to nothing between `near` and `far` metres from the camera, so that
   * vegetation with a short draw distance does not pop in.
   */
  fade?: { near: number; far: number };
  /** Extra shader modifications; must be deterministic for a given `key`. */
  extra?: (shader: WebGLProgramParametersWithUniforms) => void;
  /** Distinguishes programs with different `extra` code. */
  key?: string;
}

/**
 * Physical lighting with leaf translucency: sunlight hitting the back of a leaf (shadowed like the
 * front) shines through it, strongest when looking towards the sun.
 */
const TRANSLUCENCY_ANCHOR = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
const FOLIAGE_LIGHTING = ((): string => {
  const chunk = ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(TRANSLUCENCY_ANCHOR)) {
    console.warn('MaterialPatcher: leaf translucency anchor not found; foliage lit without it.');
    return chunk;
  }
  return chunk.replace(
    TRANSLUCENCY_ANCHOR,
    `${TRANSLUCENCY_ANCHOR}
	{
		float backNL = saturate( - dot( geometryNormal, directLight.direction ) );
		float towardsSun = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 4.0 );
		vec3 transmitted = material.diffuseContribution * vec3( 0.95, 1.05, 0.5 );
		reflectedLight.directDiffuse += directLight.color * transmitted * ( backNL * 0.3 + towardsSun * 0.5 ) * RECIPROCAL_PI;
	}`,
  );
})();

let chunksInstalled = false;

/**
 * Replaces three.js fog chunks with exponential height fog plus sun in-scattering. Materials that
 * were not patched still compile (the extra uniforms default to zero and plain exp2 fog is used).
 */
export function installAtmosphereChunks(): void {
  if (chunksInstalled) return;
  chunksInstalled = true;
  ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif`;
  ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 fogWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    fogWp = batchingMatrix * fogWp;
  #endif
  #ifdef USE_INSTANCING
    fogWp = instanceMatrix * fogWp;
  #endif
  vFogWorldPos = ( modelMatrix * fogWp ).xyz;
#endif`;
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform vec4 uFogHeight; // x: base height, y: falloff, z: height density, w: max opacity
  uniform vec3 uFogSunDir;
  uniform vec3 uFogSunColor;
#endif`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    float fogLinearDensity = fogDensity;
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    float fogLinearDensity = 0.0;
  #endif
  vec3 fogCol = fogColor;
  if ( uFogHeight.w > 0.0 ) {
    vec3 fogRay = vFogWorldPos - cameraPosition;
    float fogDist = length( fogRay );
    vec3 fogDir = fogRay / max( fogDist, 1e-4 );
    float falloff = uFogHeight.y;
    float k = falloff * fogRay.y;
    float integ = abs( k ) > 1e-3 ? ( 1.0 - exp( -k ) ) / k : 1.0 - 0.5 * k;
    float heightFog = uFogHeight.z * exp( -falloff * ( cameraPosition.y - uFogHeight.x ) ) * fogDist * integ;
    fogFactor = min( 1.0 - exp( -( heightFog + fogLinearDensity * fogDist ) ), uFogHeight.w );
    float sunAmount = pow( max( dot( fogDir, uFogSunDir ), 0.0 ), 8.0 );
    fogCol = fogColor + uFogSunColor * sunAmount;
  }
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
#endif`;
}

/**
 * Central place that prepares world materials: cascaded shadow maps, atmosphere uniforms, wind and
 * wetness. All patched materials share the same uniform objects so a single update affects them all.
 */
export class MaterialPatcher {
  readonly uniforms = {
    uTime: { value: 0 },
    uWind: { value: new Vector2(1, 0.35) },
    uWindStrength: { value: 1 },
    uWetness: { value: 0 },
    uFogHeight: { value: new Vector4(0, 0.06, 0.02, 0.98) },
    uFogSunDir: { value: new Vector3(0, 1, 0) },
    uFogSunColor: { value: new Color(0, 0, 0) },
  };
  private readonly patched = new Set<Material>();

  constructor(private readonly csm: CSM | null) {
    installAtmosphereChunks();
  }

  patch<M extends Material>(material: M, options: PatchOptions = {}): M {
    if (this.patched.has(material)) return material;
    this.patched.add(material);
    const defines = (material.defines ??= {}) as Record<string, string | number>;
    if (options.wind) defines.USE_WIND = '';
    if (options.wetness) defines.USE_WETNESS = '';
    if (options.foliage) defines.USE_FOLIAGE_NORMALS = '';
    const fadeUniform = options.fade ? { value: new Vector2(options.fade.near, options.fade.far) } : null;

    if (this.csm) this.csm.setupMaterial(material);
    const csmHook = this.csm ? material.onBeforeCompile.bind(material) : null;
    const u = this.uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      csmHook?.(shader, renderer);
      Object.assign(shader.uniforms, u);
      if (options.wind) {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
attribute float aWind;
uniform float uTime;
uniform vec2 uWind;
uniform float uWindStrength;`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
{
  vec3 ipos = vec3( 0.0 );
  #ifdef USE_INSTANCING
    ipos = instanceMatrix[3].xyz;
  #endif
  float ph = uTime * 1.15 + ipos.x * 0.13 + ipos.z * 0.09;
  float gust = 0.55 + 0.45 * sin( uTime * 0.33 + ipos.x * 0.012 + ipos.z * 0.008 );
  float sway = ( sin( ph ) * 0.7 + sin( ph * 2.7 + 1.3 ) * 0.3 ) * gust;
  float w = aWind * uWindStrength;
  transformed.xz += uWind * sway * w * 0.32;
  transformed += objectNormal * sin( uTime * 6.5 + ( position.x + position.z ) * 3.7 + ipos.x ) * 0.035 * w;
}`,
          );
      }
      if (fadeUniform) {
        shader.uniforms.uFade = fadeUniform;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform vec2 uFade;').replace(
          '#include <project_vertex>',
          `#ifdef USE_INSTANCING
{
  vec3 fadeOrigin = ( modelMatrix * vec4( instanceMatrix[3].xyz, 1.0 ) ).xyz;
  transformed *= 1.0 - smoothstep( uFade.x, uFade.y, distance( fadeOrigin.xz, cameraPosition.xz ) );
}
#endif
#include <project_vertex>`,
        );
      }
      if (options.wetness) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uWetness;')
          .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - uWetness * 0.38;')
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, roughnessFactor * 0.38, uWetness );',
          );
      }
      if (options.foliage) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );')
          .replace('#include <lights_physical_pars_fragment>', FOLIAGE_LIGHTING);
      }
      options.extra?.(shader);
    };
    const key = `world|${options.wind ? 'w' : ''}${options.wetness ? 'r' : ''}${options.foliage ? 'f' : ''}${fadeUniform ? 'd' : ''}|${options.key ?? ''}`;
    material.customProgramCacheKey = () => key;
    material.needsUpdate = true;
    return material;
  }
}
