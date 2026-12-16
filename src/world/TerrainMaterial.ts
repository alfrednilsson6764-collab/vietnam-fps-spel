import { MeshStandardMaterial, type Texture } from 'three';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import type { ArrayTextureSet } from './textures/TextureLibrary';
import { HALF_WORLD, WORLD_SIZE } from './Layout';

/**
 * Splat-mapped terrain material. Layers in the texture arrays:
 * 0 jungle floor (base), 1 mud, 2 grass, 3 laterite path, 4 rock (from slope).
 * Weights come from the splat texture (R path, G grass, B mud) and are sharpened with each layer's
 * height channel for natural transitions. The splat alpha holds the canopy cover, which shades the
 * jungle floor: it reduces sky light everywhere and, beyond the range where trees cast real shadows,
 * also the sunlight.
 */
export function createTerrainMaterial(
  patcher: MaterialPatcher,
  layers: ArrayTextureSet,
  splat: Texture,
  shadowedRange: number,
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ roughness: 1, metalness: 0, color: 0xffffff });
  mat.name = 'terrain';
  const terrainUniforms = {
    tLayerAlbedo: { value: layers.albedo },
    tLayerNormal: { value: layers.normal },
    tLayerOrm: { value: layers.orm },
    tSplat: { value: splat },
    uTerrainSize: { value: WORLD_SIZE },
    uTerrainHalf: { value: HALF_WORLD },
    uShadowedRange: { value: shadowedRange },
  };
  patcher.patch(mat, {
    wetness: false,
    key: 'terrain',
    extra: (shader) => {
      Object.assign(shader.uniforms, terrainUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPos;\nvarying vec3 vTerrainNormal;')
        .replace(
          '#include <fog_vertex>',
          `#include <fog_vertex>
vTerrainPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTerrainNormal = normalize( mat3( modelMatrix ) * objectNormal );`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vTerrainPos;
varying vec3 vTerrainNormal;
uniform sampler2DArray tLayerAlbedo;
uniform sampler2DArray tLayerNormal;
uniform sampler2DArray tLayerOrm;
uniform sampler2D tSplat;
uniform float uTerrainSize;
uniform float uTerrainHalf;
uniform float uShadowedRange;
uniform float uWetness;
uniform float uTime;
const float LAYER_SCALE[5] = float[5]( 0.22, 0.2, 0.3, 0.25, 0.12 );`,
        )
        .replace(
          '#include <map_fragment>',
          `
vec4 splat = texture2D( tSplat, ( vTerrainPos.xz + uTerrainHalf ) / uTerrainSize );
vec3 tN = normalize( vTerrainNormal );
float slope = 1.0 - tN.y;
// River banks and paddy walls stay muddy even where they are steep.
float wRock = smoothstep( 0.22, 0.4, slope ) * ( 1.0 - splat.b * 0.85 );
float wPath = splat.r * ( 1.0 - wRock );
float wGrass = splat.g * ( 1.0 - wRock );
float wMud = splat.b * ( 1.0 - wRock );
float wBase = max( 0.0, 1.0 - wPath - wGrass - wMud - wRock );
float weights[5] = float[5]( wBase, wMud, wGrass, wPath, wRock );

// First pass: height-aware weights.
vec4 layerOrm[5];
float hw[5];
float maxH = 0.0;
for ( int i = 0; i < 5; i++ ) {
  layerOrm[i] = vec4( 1.0, 1.0, 0.0, 1.0 );
  hw[i] = 0.0;
  if ( weights[i] > 0.01 ) {
    layerOrm[i] = texture( tLayerOrm, vec3( vTerrainPos.xz * LAYER_SCALE[i], float( i ) ) );
    hw[i] = weights[i] + layerOrm[i].b * 0.6;
    maxH = max( maxH, hw[i] );
  }
}
float wsum = 0.0;
for ( int i = 0; i < 5; i++ ) {
  hw[i] = weights[i] > 0.01 ? max( hw[i] - ( maxH - 0.35 ), 0.0 ) : 0.0;
  wsum += hw[i];
}
vec3 tAlbedo = vec3( 0.0 );
vec3 tNormalTS = vec3( 0.0 );
float tRough = 0.0;
float tAO = 0.0;
for ( int i = 0; i < 5; i++ ) {
  if ( hw[i] > 0.0 ) {
    float w = hw[i] / wsum;
    vec3 luv = vec3( vTerrainPos.xz * LAYER_SCALE[i], float( i ) );
    tAlbedo += texture( tLayerAlbedo, luv ).rgb * w;
    tNormalTS += ( texture( tLayerNormal, luv ).xyz * 2.0 - 1.0 ) * w;
    tRough += layerOrm[i].g * w;
    tAO += layerOrm[i].r * w;
  }
}
// Macro variation hides tiling at distance (very low frequency sample of the base layer height).
float macro = texture( tLayerOrm, vec3( vTerrainPos.xz * 0.0137, 0.0 ) ).b;
macro = smoothstep( 0.2, 0.8, macro );
tAlbedo *= 0.8 + macro * 0.38;
float canopy = splat.a;
// Rain: wet, darker ground and puddles in muddy hollows.
float puddle = smoothstep( 0.45, 0.8, wMud + ( 1.0 - macro ) * 0.3 ) * uWetness;
tAlbedo *= 1.0 - uWetness * 0.35 - puddle * 0.2;
tRough = mix( tRough, tRough * 0.45, uWetness );
tRough = mix( tRough, 0.04, puddle );
tNormalTS = mix( tNormalTS, vec3( 0.0, 0.0, 1.0 ), puddle * 0.9 );
diffuseColor.rgb *= tAlbedo;
`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * tRough;')
        .replace(
          '#include <normal_fragment_maps>',
          `{
  vec3 T = normalize( vec3( 1.0, 0.0, 0.0 ) - tN * tN.x );
  vec3 B = normalize( cross( T, tN ) );
  vec3 worldN = normalize( T * tNormalTS.x + B * tNormalTS.y + tN * max( tNormalTS.z, 0.2 ) );
  normal = normalize( ( viewMatrix * vec4( worldN, 0.0 ) ).xyz );
}`,
        )
        .replace(
          '#include <aomap_fragment>',
          `reflectedLight.indirectDiffuse *= tAO * ( 1.0 - 0.55 * canopy );
reflectedLight.indirectSpecular *= tAO * ( 1.0 - 0.7 * canopy );
// Real shadows come from the nearby trees; further away the canopy is only approximated.
float shadeFar = smoothstep( uShadowedRange * 0.7, uShadowedRange, length( vTerrainPos - cameraPosition ) );
float sunThrough = 1.0 - canopy * mix( 0.3, 0.8, shadeFar );
reflectedLight.directDiffuse *= mix( 1.0, tAO, 0.5 ) * sunThrough;
reflectedLight.directSpecular *= sunThrough;`,
        );
    },
  });
  return mat;
}
