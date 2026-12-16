import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  GodRaysEffect,
  KernelSize,
  Pass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import {
  type Camera,
  Color,
  HalfFloatType,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  type Scene,
  SphereGeometry,
  Uniform,
  type Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { GraphicsPreset } from '../core/Settings';

const FILM_SHADER = /* glsl */ `
uniform float uGrain;
uniform float uVignette;
uniform float uDamage;
uniform float uLowHealth;
uniform float uFlash;
uniform float uSaturation;
uniform float uExposure;

float filmHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}

void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
  vec3 c = clamp( inputColor.rgb, 0.0, 1.0 );
  vec3 g = pow( c, vec3( 1.0 / 2.2 ) );
  float l = dot( g, vec3( 0.299, 0.587, 0.114 ) );
  // Split toning: teal-green shadows, warm amber highlights (late-60s colour film look).
  vec3 shadowTint = vec3( 0.95, 1.02, 0.95 );
  vec3 highTint = vec3( 1.07, 1.0, 0.84 );
  g *= mix( shadowTint, highTint, smoothstep( 0.08, 0.85, l ) );
  float sat = uSaturation * ( 1.0 - uLowHealth * 0.75 );
  l = dot( g, vec3( 0.299, 0.587, 0.114 ) );
  g = mix( vec3( l ), g, sat );
  // Gentle S-curve and lifted (faded) blacks.
  g = mix( g, g * g * ( 3.0 - 2.0 * g ), 0.35 );
  g = g * 0.97 + vec3( 0.016, 0.018, 0.013 );
  // Vignette.
  vec2 d = uv - 0.5;
  float vig = smoothstep( 0.9, 0.28, length( d * vec2( aspect * 0.75, 1.0 ) ) );
  g *= mix( 1.0, vig, uVignette );
  // Damage: red pulse at the edges.
  float edge = smoothstep( 0.2, 0.72, length( d ) * 1.25 );
  g = mix( g, vec3( 0.45, 0.02, 0.02 ), clamp( edge * uDamage, 0.0, 0.85 ) );
  g += vec3( uFlash );
  // Luminance dependent film grain.
  float n = filmHash( uv * resolution + fract( time * 23.17 ) * 1873.0 ) - 0.5;
  n += filmHash( uv * resolution * 0.5 + fract( time * 7.31 ) * 711.0 ) - 0.5;
  g += n * uGrain * ( 1.0 - l * 0.55 );
  outputColor = vec4( pow( max( g, 0.0 ), vec3( 2.2 ) ), inputColor.a );
}`;

/** Colour grading, film grain, vignette and screen feedback (damage, flashes). */
export class FilmEffect extends Effect {
  constructor() {
    super('FilmEffect', FILM_SHADER, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['uGrain', new Uniform(0.055)],
        ['uVignette', new Uniform(0.55)],
        ['uDamage', new Uniform(0)],
        ['uLowHealth', new Uniform(0)],
        ['uFlash', new Uniform(0)],
        ['uSaturation', new Uniform(0.92)],
        ['uExposure', new Uniform(1)],
      ]),
    });
  }

  set(name: 'uGrain' | 'uVignette' | 'uDamage' | 'uLowHealth' | 'uFlash' | 'uSaturation', value: number): void {
    const u = this.uniforms.get(name);
    if (u) u.value = value;
  }
}

/** Renders a second scene (the first-person weapon) on top of the current frame with cleared depth. */
class OverlayScenePass extends Pass {
  constructor(
    private readonly overlayScene: Scene,
    private readonly overlayCamera: Camera,
  ) {
    super('OverlayScenePass');
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget | null): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.clearDepth();
    renderer.render(this.overlayScene, this.overlayCamera);
    renderer.autoClear = autoClear;
  }
}

export class PostProcessing {
  readonly composer: EffectComposer;
  readonly film: FilmEffect;
  private readonly sunMesh: Mesh;
  private readonly ao: N8AOPostPass | null = null;
  private readonly godRays: GodRaysEffect | null = null;

  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    private readonly camera: PerspectiveCamera,
    overlayScene: Scene,
    overlayCamera: Camera,
    preset: GraphicsPreset,
  ) {
    this.composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType, multisampling: 0, depthBuffer: true, stencilBuffer: false });
    this.composer.addPass(new RenderPass(scene, camera));

    if (preset.ssao) {
      const ao = new N8AOPostPass(scene, camera, renderer.domElement.width, renderer.domElement.height);
      ao.configuration.aoRadius = 1.8;
      ao.configuration.distanceFalloff = 0.8;
      ao.configuration.intensity = 2.4;
      ao.configuration.halfRes = preset.ssaoHalfRes;
      ao.configuration.color = new Color(0.02, 0.03, 0.01);
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode(preset.ssaoHalfRes ? 'Low' : 'Medium');
      this.composer.addPass(ao);
      this.ao = ao;
    }

    this.composer.addPass(new OverlayScenePass(overlayScene, overlayCamera));

    // The sun disc used as god ray source (not part of the main scene).
    this.sunMesh = new Mesh(
      new SphereGeometry(1, 16, 8),
      new MeshBasicMaterial({ color: new Color(1.0, 0.9, 0.7), transparent: true, depthWrite: false, fog: false }),
    );
    this.sunMesh.scale.setScalar(26);
    this.sunMesh.frustumCulled = false;

    const effects: Effect[] = [];
    if (preset.smaa) effects.push(new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
    if (preset.godRays) {
      const gr = new GodRaysEffect(camera, this.sunMesh, {
        samples: 48,
        density: 0.94,
        decay: 0.92,
        weight: 0.32,
        exposure: 0.55,
        clampMax: 1,
        resolutionScale: 0.5,
        kernelSize: KernelSize.SMALL,
        blur: true,
      });
      effects.push(gr);
      this.godRays = gr;
    }
    if (preset.bloom) {
      effects.push(new BloomEffect({ intensity: 0.75, luminanceThreshold: 0.9, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.65 }));
    }
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    this.film = new FilmEffect();
    effects.push(this.film);
    this.composer.addPass(new EffectPass(camera, ...effects));
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
  }

  /** Keeps the god ray source in the sun direction, at a fixed distance from the camera. */
  updateSun(sunDirection: Vector3, intensity: number): void {
    this.sunMesh.position.copy(this.camera.position).addScaledVector(sunDirection, 420);
    this.sunMesh.updateMatrixWorld();
    if (this.godRays) {
      (this.sunMesh.material as MeshBasicMaterial).color.setRGB(1.0 * intensity, 0.88 * intensity, 0.68 * intensity);
    }
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  get hasAO(): boolean {
    return this.ao !== null;
  }
}
