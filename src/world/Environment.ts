import {
  BackSide,
  Color,
  FogExp2,
  HemisphereLight,
  type PerspectiveCamera,
  PMREMGenerator,
  Scene,
  type ShaderMaterial,
  type Texture,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { DEG2RAD, lerp } from '../core/math';
import type { GraphicsPreset, TimeOfDay } from '../core/Settings';
import type { MaterialPatcher } from '../render/MaterialPatcher';

interface LightingPreset {
  elevation: number;
  azimuth: number;
  sunColor: Color;
  sunIntensity: number;
  hemiSky: Color;
  hemiGround: Color;
  /** Sky/ground ambient. Note: three's hemisphere light is not scaled by PI, hence the large values. */
  hemiIntensity: number;
  /** Image based light from the sky (kept low: it is blue and the canopy blocks most of it). */
  envIntensity: number;
  fogColor: Color;
  fogDensity: number;
  heightDensity: number;
  heightFalloff: number;
  fogSun: Color;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  clouds: number;
  skyExposure: number;
}

const PRESETS: Record<TimeOfDay, LightingPreset> = {
  day: {
    elevation: 48,
    azimuth: 135,
    sunColor: new Color(1.0, 0.93, 0.8),
    sunIntensity: 3.0,
    hemiSky: new Color(0.46, 0.55, 0.42),
    hemiGround: new Color(0.24, 0.19, 0.11),
    hemiIntensity: 2.1,
    envIntensity: 0.1,
    fogColor: new Color(0.36, 0.43, 0.37),
    fogDensity: 0.0011,
    heightDensity: 0.0075,
    heightFalloff: 0.05,
    fogSun: new Color(0.42, 0.34, 0.2),
    turbidity: 9,
    rayleigh: 1.4,
    mie: 0.011,
    mieG: 0.85,
    clouds: 0.42,
    skyExposure: 0.55,
  },
  dusk: {
    elevation: 6,
    azimuth: 262,
    sunColor: new Color(1.0, 0.56, 0.3),
    sunIntensity: 2.2,
    hemiSky: new Color(0.38, 0.37, 0.44),
    hemiGround: new Color(0.16, 0.11, 0.07),
    hemiIntensity: 1.6,
    envIntensity: 0.1,
    fogColor: new Color(0.36, 0.29, 0.27),
    fogDensity: 0.0016,
    heightDensity: 0.011,
    heightFalloff: 0.05,
    fogSun: new Color(0.95, 0.48, 0.2),
    turbidity: 10,
    rayleigh: 2.6,
    mie: 0.02,
    mieG: 0.9,
    clouds: 0.5,
    skyExposure: 0.75,
  },
};

/**
 * Sky, sun (cascaded shadow maps), hemisphere light, IBL environment and atmospheric fog for the
 * chosen time of day. Rain darkens and thickens everything.
 */
export class Environment {
  readonly csm: CSM;
  readonly sky: Sky;
  readonly hemi: HemisphereLight;
  readonly sunDirection = new Vector3();
  readonly fog = new FogExp2(0x8a9a88, 0.003);
  private readonly envSky: Sky;
  private readonly envScene = new Scene();
  private readonly pmrem: PMREMGenerator;
  private envTarget: WebGLRenderTarget | null = null;
  private timeOfDay: TimeOfDay;
  private rain = 0;
  private patcher: MaterialPatcher | null = null;
  private readonly skyUniforms: Record<string, { value: unknown }>;
  readonly horizonColor = new Color();

  constructor(
    private readonly scene: Scene,
    camera: PerspectiveCamera,
    private readonly renderer: WebGLRenderer,
    preset: GraphicsPreset,
    timeOfDay: TimeOfDay,
  ) {
    this.timeOfDay = timeOfDay;
    this.csm = new CSM({
      camera,
      parent: scene,
      cascades: preset.shadowCascades,
      maxFar: preset.shadowFar,
      shadowMapSize: preset.shadowMapSize,
      lightDirection: new Vector3(0, -1, 0),
      lightIntensity: 3,
      lightMargin: 80,
      lightFar: 600,
      shadowBias: -0.0004,
      mode: 'practical',
    });
    this.csm.fade = true;
    for (const l of this.csm.lights) {
      l.shadow.normalBias = 0.04;
      l.shadow.radius = 2;
    }

    this.sky = new Sky();
    this.sky.scale.setScalar(1000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    const skyMat = this.sky.material as ShaderMaterial;
    this.skyUniforms = skyMat.uniforms as Record<string, { value: unknown }>;
    this.skyUniforms.uSkyExposure = { value: 1 };
    this.skyUniforms.uHorizonColor = { value: this.horizonColor };
    this.skyUniforms.uHaze = { value: 0.6 };
    this.skyUniforms.uOvercast = { value: 0 };
    skyMat.fragmentShader = skyMat.fragmentShader
      .replace('uniform float mieDirectionalG;', 'uniform float mieDirectionalG;\nuniform float uSkyExposure;\nuniform vec3 uHorizonColor;\nuniform float uHaze;\nuniform float uOvercast;')
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `texColor *= uSkyExposure;
float hazeT = 1.0 - smoothstep( -0.05, 0.28, direction.y );
texColor = mix( texColor, uHorizonColor, hazeT * uHaze );
texColor = mix( texColor, uHorizonColor * ( 1.0 + direction.y * 0.35 ), uOvercast );
gl_FragColor = vec4( texColor, 1.0 );`,
      );
    skyMat.side = BackSide;
    scene.add(this.sky);

    // Separate sky for baking the environment map; shares the same uniforms.
    this.envSky = new Sky();
    this.envSky.scale.setScalar(50);
    this.envSky.material = skyMat;
    this.envScene.add(this.envSky);
    this.pmrem = new PMREMGenerator(renderer);

    this.hemi = new HemisphereLight(0xffffff, 0x333322, 0.6);
    scene.add(this.hemi);
    scene.fog = this.fog;
  }

  /** Called once the material patcher exists so fog/sun uniforms can be driven. */
  attachPatcher(patcher: MaterialPatcher): void {
    this.patcher = patcher;
    this.apply();
  }

  setTimeOfDay(t: TimeOfDay): void {
    this.timeOfDay = t;
    this.apply();
  }

  /** Rain intensity 0..1 (smoothly driven by the weather system). */
  setRain(r: number): void {
    if (Math.abs(r - this.rain) < 0.01) return;
    this.rain = r;
    this.apply(false);
  }

  get preset(): LightingPreset {
    return PRESETS[this.timeOfDay];
  }

  /** Applies lighting for the current time of day and rain. Rebuilds the env map if requested. */
  apply(rebuildEnv = true): void {
    const p = PRESETS[this.timeOfDay];
    const r = this.rain;
    const el = p.elevation * DEG2RAD;
    const az = p.azimuth * DEG2RAD;
    this.sunDirection.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    this.csm.lightDirection.copy(this.sunDirection).negate();
    const sunI = p.sunIntensity * lerp(1, 0.22, r);
    for (const l of this.csm.lights) {
      l.color.copy(p.sunColor);
      l.intensity = sunI;
    }
    this.hemi.color.copy(p.hemiSky).multiplyScalar(lerp(1, 0.75, r));
    this.hemi.groundColor.copy(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity * lerp(1, 1.1, r);

    const grey = new Color(0.42, 0.45, 0.44);
    const fogColor = p.fogColor.clone().lerp(grey, r * 0.6).multiplyScalar(lerp(1, 0.75, r));
    this.fog.color.copy(fogColor);
    this.fog.density = p.fogDensity * lerp(1, 2.2, r);
    this.horizonColor.copy(fogColor).multiplyScalar(1.05);
    (this.skyUniforms.uHaze as { value: number }).value = lerp(0.65, 0.95, r);

    const u = this.skyUniforms;
    (u.sunPosition as { value: Vector3 }).value.copy(this.sunDirection).multiplyScalar(450000);
    (u.turbidity as { value: number }).value = lerp(p.turbidity, 18, r);
    (u.rayleigh as { value: number }).value = p.rayleigh;
    (u.mieCoefficient as { value: number }).value = p.mie;
    (u.mieDirectionalG as { value: number }).value = p.mieG;
    (u.cloudCoverage as { value: number }).value = lerp(p.clouds, 0.98, r);
    (u.cloudDensity as { value: number }).value = lerp(0.45, 0.9, r);
    (u.cloudScale as { value: number }).value = 0.00022;
    (u.cloudSpeed as { value: number }).value = 0.00003;
    (u.cloudElevation as { value: number }).value = 0.55;
    (u.uSkyExposure as { value: number }).value = p.skyExposure * lerp(1, 0.45, r);
    (u.uOvercast as { value: number }).value = r * 0.8;

    if (this.patcher) {
      const fu = this.patcher.uniforms;
      fu.uFogHeight.value.set(0, p.heightFalloff, p.heightDensity * lerp(1, 2, r), 0.985);
      fu.uFogSunDir.value.copy(this.sunDirection);
      fu.uFogSunColor.value.copy(p.fogSun).multiplyScalar(lerp(1, 0.2, r));
      fu.uWetness.value = r;
    }
    if (rebuildEnv) this.rebuildEnvironment();
    this.scene.environmentIntensity = p.envIntensity * lerp(1, 0.7, r);
  }

  rebuildEnvironment(): void {
    // Do not include the sun disc in the IBL (it is handled by the directional light).
    const disc = this.skyUniforms.showSunDisc as { value: number };
    disc.value = 0;
    const target = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 100);
    disc.value = 1;
    this.envTarget?.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture as Texture;
  }

  update(camera: PerspectiveCamera, time: number): void {
    this.sky.position.copy(camera.position);
    (this.skyUniforms.time as { value: number }).value = time;
    this.csm.update();
  }

  dispose(): void {
    this.csm.remove();
    this.csm.dispose();
    this.envTarget?.dispose();
    this.pmrem.dispose();
    void this.renderer;
  }
}
