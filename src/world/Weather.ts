import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, LineSegments, ShaderMaterial, type Camera, type Scene } from 'three';
import { Random } from '../core/Random';
import { approach } from '../core/math';

const BOX = { x: 36, y: 22, z: 36 };

/**
 * Rain: streaks animated entirely on the GPU inside a box that wraps around the camera,
 * plus a smoothed rain intensity used for wet surfaces, fog and sound.
 */
export class Weather {
  readonly mesh: LineSegments;
  /** 0..1 current rain intensity (smoothed). */
  intensity = 0;
  /** 0..1 how wet surfaces are (slower than the rain itself). */
  wetness = 0;
  private target = 0;
  private readonly material: ShaderMaterial;
  private time = 0;

  constructor(scene: Scene, drops: number) {
    const rng = new Random(77);
    const pos = new Float32Array(drops * 2 * 3);
    const tail = new Float32Array(drops * 2);
    for (let i = 0; i < drops; i++) {
      const x = rng.range(0, BOX.x);
      const y = rng.range(0, BOX.y);
      const z = rng.range(0, BOX.z);
      for (let k = 0; k < 2; k++) {
        pos[(i * 2 + k) * 3] = x;
        pos[(i * 2 + k) * 3 + 1] = y;
        pos[(i * 2 + k) * 3 + 2] = z;
        tail[i * 2 + k] = k;
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('aTail', new BufferAttribute(tail, 1));
    this.material = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: [0, 0, 0] },
        uBox: { value: [BOX.x, BOX.y, BOX.z] },
        uOpacity: { value: 0 },
        uColor: { value: new Color(0.7, 0.75, 0.75) },
      },
      vertexShader: /* glsl */ `
        attribute float aTail;
        uniform float uTime;
        uniform vec3 uCam;
        uniform vec3 uBox;
        varying float vAlpha;
        void main() {
          vec3 vel = vec3( 1.2, -14.0, 0.6 );
          vec3 p = position + vel * uTime;
          p = mod( p - uCam + uBox * 0.5, uBox ) + uCam - uBox * 0.5;
          p -= vel * 0.032 * aTail;
          vAlpha = 1.0 - aTail * 0.8;
          vec4 mv = modelViewMatrix * vec4( p, 1.0 );
          vAlpha *= smoothstep( 18.0, 2.0, -mv.z );
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4( uColor, uOpacity * vAlpha );
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    });
    this.mesh = new LineSegments(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setRain(on: boolean, immediate = false): void {
    this.target = on ? 1 : 0;
    if (immediate) {
      this.intensity = this.target;
      this.wetness = this.target;
    }
  }

  update(dt: number, camera: Camera): void {
    this.time += dt;
    this.intensity = approach(this.intensity, this.target, dt / 6);
    this.wetness = approach(this.wetness, this.target, dt / (this.target > 0 ? 25 : 60));
    const u = this.material.uniforms;
    (u.uTime as { value: number }).value = this.time;
    const cam = u.uCam as { value: number[] };
    cam.value[0] = camera.position.x;
    cam.value[1] = camera.position.y;
    cam.value[2] = camera.position.z;
    (u.uOpacity as { value: number }).value = this.intensity * 0.32;
    this.mesh.visible = this.intensity > 0.01;
  }
}
