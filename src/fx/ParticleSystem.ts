import type {
  Vector3} from 'three';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Texture
} from 'three';

/** Parameters for spawning one particle. Colours are linear RGB. */
export interface ParticleSpawn {
  position: Vector3;
  velocity: Vector3;
  /** Lifetime in seconds. */
  life: number;
  /** Size in metres at birth and death. */
  size: number;
  endSize: number;
  color: Color;
  alpha: number;
  /** Gravity multiplier (1 = earth gravity, negative rises). */
  gravity: number;
  /** Velocity damping per second. */
  drag: number;
  /** Whether the particle stops at the ground instead of sinking (debris). */
  collide?: boolean;
}

const VERT = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
uniform float uFogDensity;
varying vec4 vColor;
varying float vFog;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  gl_PointSize = clamp( aSize * uScale / max( dist, 0.05 ), 1.0, 512.0 );
  vColor = aColor;
  vFog = 1.0 - exp( - uFogDensity * uFogDensity * dist * dist );
}`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uLight;
uniform vec3 uFogColor;
uniform float uAdditive;
varying vec4 vColor;
varying float vFog;
void main() {
  vec4 tex = texture2D( uMap, gl_PointCoord );
  float a = tex.a * vColor.a;
  if ( a < 0.01 ) discard;
  vec3 col = vColor.rgb * mix( uLight, vec3( 1.0 ), uAdditive ) * tex.rgb;
  col = mix( col, uFogColor * ( 1.0 - uAdditive ), vFog );
  gl_FragColor = vec4( col, a * ( 1.0 - vFog * uAdditive ) );
}`;

function createPuffTexture(): Texture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const n = 0.75 + 0.25 * Math.sin(x * 0.9 + Math.sin(y * 0.7) * 2) * Math.cos(y * 0.6 - x * 0.3);
      const a = Math.max(0, 1 - r) ** 1.6 * n;
      const p = (y * size + x) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = 255;
      img.data[p + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

/**
 * CPU simulated particles rendered as one point cloud. Used for dust, mud, splashes, smoke, sparks
 * and debris. Fixed capacity; the oldest particles are recycled when full.
 */
export class ParticleSystem {
  readonly points: Points;
  private readonly capacity: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly color: Float32Array;
  private readonly size: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alpha: Float32Array;
  private readonly physics: Float32Array;
  private readonly baseColor: Float32Array;
  private count = 0;
  private next = 0;
  private readonly material: ShaderMaterial;
  private readonly geometry: BufferGeometry;
  /** Ground height lookup for colliding debris. */
  groundAt: (x: number, z: number) => number = () => -Infinity;

  constructor(capacity: number, additive: boolean, texture?: Texture) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.sizes = new Float32Array(capacity * 2);
    this.alpha = new Float32Array(capacity);
    this.physics = new Float32Array(capacity * 3);
    this.baseColor = new Float32Array(capacity * 3);
    this.geometry = new BufferGeometry();
    const posAttr = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    const colAttr = new BufferAttribute(this.color, 4).setUsage(DynamicDrawUsage);
    const sizeAttr = new BufferAttribute(this.size, 1).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('position', posAttr);
    this.geometry.setAttribute('aColor', colAttr);
    this.geometry.setAttribute('aSize', sizeAttr);
    this.geometry.setDrawRange(0, 0);
    this.material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uMap: { value: texture ?? createPuffTexture() },
        uScale: { value: 400 },
        uLight: { value: new Color(1, 1, 1) },
        uFogColor: { value: new Color(0.5, 0.55, 0.5) },
        uFogDensity: { value: 0.003 },
        uAdditive: { value: additive ? 1 : 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
    });
    this.points = new Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
  }

  /** Pixel scale: viewport height / (2 tan(fov/2)). */
  setScale(scale: number): void {
    this.material.uniforms.uScale!.value = scale;
  }

  setLighting(light: Color, fogColor: Color, fogDensity: number): void {
    (this.material.uniforms.uLight!.value as Color).copy(light);
    (this.material.uniforms.uFogColor!.value as Color).copy(fogColor);
    this.material.uniforms.uFogDensity!.value = fogDensity;
  }

  spawn(p: ParticleSpawn): void {
    let i: number;
    if (this.count < this.capacity) {
      i = this.count++;
    } else {
      i = this.next;
      this.next = (this.next + 1) % this.capacity;
    }
    this.pos[i * 3] = p.position.x;
    this.pos[i * 3 + 1] = p.position.y;
    this.pos[i * 3 + 2] = p.position.z;
    this.vel[i * 3] = p.velocity.x;
    this.vel[i * 3 + 1] = p.velocity.y;
    this.vel[i * 3 + 2] = p.velocity.z;
    this.baseColor[i * 3] = p.color.r;
    this.baseColor[i * 3 + 1] = p.color.g;
    this.baseColor[i * 3 + 2] = p.color.b;
    this.alpha[i] = p.alpha;
    this.life[i] = p.life;
    this.maxLife[i] = p.life;
    this.sizes[i * 2] = p.size;
    this.sizes[i * 2 + 1] = p.endSize;
    this.physics[i * 3] = p.gravity;
    this.physics[i * 3 + 1] = p.drag;
    this.physics[i * 3 + 2] = p.collide ? 1 : 0;
  }

  update(dt: number): void {
    let n = this.count;
    for (let i = 0; i < n; i++) {
      this.life[i] = (this.life[i] as number) - dt;
      if ((this.life[i] as number) <= 0) {
        // Swap-remove with the last live particle.
        n--;
        this.copy(n, i);
        if (this.next > n) this.next = 0;
        i--;
        continue;
      }
      const g = this.physics[i * 3] as number;
      const drag = Math.max(0, 1 - (this.physics[i * 3 + 1] as number) * dt);
      let vx = (this.vel[i * 3] as number) * drag;
      let vy = ((this.vel[i * 3 + 1] as number) - 9.81 * g * dt) * drag;
      let vz = (this.vel[i * 3 + 2] as number) * drag;
      const x = (this.pos[i * 3] as number) + vx * dt;
      let y = (this.pos[i * 3 + 1] as number) + vy * dt;
      const z = (this.pos[i * 3 + 2] as number) + vz * dt;
      if (this.physics[i * 3 + 2] === 1) {
        const gy = this.groundAt(x, z);
        if (y < gy) {
          y = gy;
          vy = Math.abs(vy) * 0.2;
          vx *= 0.4;
          vz *= 0.4;
        }
      }
      this.vel[i * 3] = vx;
      this.vel[i * 3 + 1] = vy;
      this.vel[i * 3 + 2] = vz;
      this.pos[i * 3] = x;
      this.pos[i * 3 + 1] = y;
      this.pos[i * 3 + 2] = z;
      const t = 1 - (this.life[i] as number) / (this.maxLife[i] as number);
      this.size[i] = (this.sizes[i * 2] as number) + ((this.sizes[i * 2 + 1] as number) - (this.sizes[i * 2] as number)) * t;
      // Quick fade in, slow fade out.
      const fade = Math.min(1, t * 12) * (1 - t * t);
      this.color[i * 4] = this.baseColor[i * 3] as number;
      this.color[i * 4 + 1] = this.baseColor[i * 3 + 1] as number;
      this.color[i * 4 + 2] = this.baseColor[i * 3 + 2] as number;
      this.color[i * 4 + 3] = (this.alpha[i] as number) * fade;
    }
    this.count = n;
    if (this.next >= n) this.next = 0;
    this.geometry.setDrawRange(0, n);
    if (n > 0) {
      for (const name of ['position', 'aColor', 'aSize'] as const) {
        const a = this.geometry.getAttribute(name) as BufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.points.visible = n > 0;
  }

  private copy(from: number, to: number): void {
    if (from === to) return;
    for (let k = 0; k < 3; k++) {
      this.pos[to * 3 + k] = this.pos[from * 3 + k] as number;
      this.vel[to * 3 + k] = this.vel[from * 3 + k] as number;
      this.baseColor[to * 3 + k] = this.baseColor[from * 3 + k] as number;
      this.physics[to * 3 + k] = this.physics[from * 3 + k] as number;
    }
    for (let k = 0; k < 4; k++) this.color[to * 4 + k] = this.color[from * 4 + k] as number;
    this.sizes[to * 2] = this.sizes[from * 2] as number;
    this.sizes[to * 2 + 1] = this.sizes[from * 2 + 1] as number;
    this.size[to] = this.size[from] as number;
    this.alpha[to] = this.alpha[from] as number;
    this.life[to] = this.life[from] as number;
    this.maxLife[to] = this.maxLife[from] as number;
  }

  get activeCount(): number {
    return this.count;
  }
}
