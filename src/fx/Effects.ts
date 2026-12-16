import { Color, Group as ThreeGroup, type PerspectiveCamera, PointLight, Vector3 } from 'three';
import type { Physics, SurfaceType } from '../core/Physics';
import type { MaterialPatcher } from '../render/MaterialPatcher';
import { Casings } from './Casings';
import { type DecalKind, Decals } from './Decals';
import { ParticleSystem } from './ParticleSystem';
import { Tracers } from './Tracers';

export interface EffectsWorld {
  heightAt(x: number, z: number): number;
  waterDepth(x: number, z: number): number;
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

interface ImpactStyle {
  dust: Color;
  bits: Color;
  dustCount: number;
  bitCount: number;
  bitSpeed: number;
  decal: DecalKind | null;
  decalSize: number;
  sparks: boolean;
}

const C = (r: number, g: number, b: number): Color => new Color(r, g, b);

const IMPACT: Record<SurfaceType, ImpactStyle> = {
  mud: { dust: C(0.16, 0.12, 0.08), bits: C(0.08, 0.055, 0.035), dustCount: 3, bitCount: 9, bitSpeed: 3.5, decal: 'soil', decalSize: 0.12, sparks: false },
  dirt: { dust: C(0.3, 0.18, 0.1), bits: C(0.2, 0.11, 0.06), dustCount: 4, bitCount: 7, bitSpeed: 3, decal: 'soil', decalSize: 0.11, sparks: false },
  grass: { dust: C(0.2, 0.17, 0.1), bits: C(0.1, 0.14, 0.04), dustCount: 3, bitCount: 9, bitSpeed: 3, decal: 'soil', decalSize: 0.1, sparks: false },
  foliage: { dust: C(0.18, 0.14, 0.09), bits: C(0.16, 0.1, 0.04), dustCount: 3, bitCount: 10, bitSpeed: 2.5, decal: 'soil', decalSize: 0.1, sparks: false },
  water: { dust: C(0.55, 0.6, 0.6), bits: C(0.55, 0.6, 0.58), dustCount: 2, bitCount: 14, bitSpeed: 3.2, decal: null, decalSize: 0, sparks: false },
  wood: { dust: C(0.34, 0.27, 0.18), bits: C(0.45, 0.34, 0.2), dustCount: 2, bitCount: 9, bitSpeed: 4, decal: 'wood', decalSize: 0.08, sparks: false },
  metal: { dust: C(0.3, 0.3, 0.3), bits: C(0.2, 0.2, 0.2), dustCount: 1, bitCount: 0, bitSpeed: 0, decal: 'metal', decalSize: 0.06, sparks: true },
  sandbag: { dust: C(0.38, 0.32, 0.22), bits: C(0.3, 0.25, 0.16), dustCount: 4, bitCount: 6, bitSpeed: 2.4, decal: 'soil', decalSize: 0.09, sparks: false },
  thatch: { dust: C(0.36, 0.3, 0.18), bits: C(0.42, 0.34, 0.17), dustCount: 3, bitCount: 10, bitSpeed: 2.6, decal: null, decalSize: 0, sparks: false },
  flesh: { dust: C(0.22, 0.02, 0.02), bits: C(0.18, 0.01, 0.01), dustCount: 3, bitCount: 6, bitSpeed: 2.2, decal: null, decalSize: 0, sparks: false },
};

/**
 * Visual effects facade: impact puffs and debris per surface, water splashes, muzzle smoke, tracers,
 * ejected cases, bullet holes and explosions with a dynamic light.
 */
export class Effects {
  readonly root = new ThreeGroup();
  readonly smoke: ParticleSystem;
  readonly glow: ParticleSystem;
  readonly decals: Decals;
  readonly casings: Casings;
  readonly tracers: Tracers;
  /** One shared dynamic light for muzzle flashes and explosions (always present: no recompiles). */
  readonly light = new PointLight(0xffb060, 0, 14, 2);
  private lightTime = 0;
  private lightDuration = 1;
  private lightPeak = 0;
  private readonly v = new Vector3();
  private readonly p = new Vector3();
  private readonly lightColor = new Color(1, 1, 1);

  constructor(
    physics: Physics,
    private readonly world: EffectsWorld,
    patcher: MaterialPatcher,
  ) {
    this.root.name = 'effects';
    this.smoke = new ParticleSystem(1800, false);
    this.glow = new ParticleSystem(500, true);
    this.smoke.groundAt = (x, z) => world.heightAt(x, z);
    this.glow.groundAt = this.smoke.groundAt;
    this.decals = new Decals(patcher);
    this.casings = new Casings(physics, (x, z) => world.waterDepth(x, z));
    patcher.patch(this.casings.material, { key: 'casing' });
    this.tracers = new Tracers();
    this.light.castShadow = false;
    this.root.add(this.smoke.points, this.glow.points, this.decals.mesh, this.casings.mesh, this.tracers.mesh, this.light);
  }

  /** Bullet impact on a surface; `dir` is the bullet direction. */
  impact(surface: SurfaceType, point: Vector3, normal: Vector3, dir: Vector3, scale = 1): void {
    const st = IMPACT[surface];
    if (surface === 'water') {
      this.waterSplash(point, 0.6 * scale);
      return;
    }
    // Reflected direction biased along the normal.
    const refl = this.v.copy(dir).reflect(normal).multiplyScalar(0.4).addScaledVector(normal, 0.8).normalize();
    for (let i = 0; i < st.dustCount * scale; i++) {
      this.smoke.spawn({
        position: this.p.copy(point).addScaledVector(normal, 0.05),
        velocity: refl.clone().multiplyScalar(rand(0.6, 1.8)).add(new Vector3(rand(-0.3, 0.3), rand(0, 0.4), rand(-0.3, 0.3))),
        life: rand(0.8, 1.6),
        size: rand(0.12, 0.2) * scale,
        endSize: rand(0.5, 0.9) * scale,
        color: st.dust,
        alpha: surface === 'flesh' ? 0.65 : 0.5,
        gravity: -0.02,
        drag: 3,
      });
    }
    for (let i = 0; i < st.bitCount * scale; i++) {
      const sp = st.bitSpeed * rand(0.5, 1.2);
      this.smoke.spawn({
        position: this.p.copy(point).addScaledVector(normal, 0.03),
        velocity: refl.clone().multiplyScalar(sp).add(new Vector3(rand(-1, 1), rand(0, 1.5), rand(-1, 1)).multiplyScalar(sp * 0.4)),
        life: rand(0.5, 1.1),
        size: rand(0.02, 0.045),
        endSize: 0.02,
        color: st.bits,
        alpha: 1,
        gravity: 1,
        drag: 0.5,
        collide: true,
      });
    }
    if (st.sparks) {
      for (let i = 0; i < 9; i++) {
        this.glow.spawn({
          position: this.p.copy(point).addScaledVector(normal, 0.02),
          velocity: refl.clone().multiplyScalar(rand(3, 8)).add(new Vector3(rand(-2, 2), rand(-1, 2), rand(-2, 2))),
          life: rand(0.12, 0.3),
          size: rand(0.03, 0.05),
          endSize: 0.01,
          color: new Color(4, 2.2, 0.8),
          alpha: 1,
          gravity: 1,
          drag: 1,
        });
      }
    }
    if (st.decal) this.decals.add(st.decal, point, normal, st.decalSize * rand(0.8, 1.2));
  }

  waterSplash(point: Vector3, scale: number): void {
    const white = new Color(0.62, 0.66, 0.64);
    for (let i = 0; i < 16 * scale + 4; i++) {
      const up = rand(1.5, 4.2) * Math.sqrt(scale);
      this.smoke.spawn({
        position: this.p.copy(point),
        velocity: new Vector3(rand(-0.6, 0.6) * scale, up, rand(-0.6, 0.6) * scale),
        life: rand(0.4, 0.8),
        size: rand(0.03, 0.06) * Math.max(1, scale),
        endSize: 0.03,
        color: white,
        alpha: 0.85,
        gravity: 1,
        drag: 0.3,
      });
    }
    for (let i = 0; i < 3; i++) {
      this.smoke.spawn({
        position: this.p.copy(point),
        velocity: new Vector3(rand(-0.3, 0.3), rand(0.4, 1.2), rand(-0.3, 0.3)),
        life: rand(0.5, 0.9),
        size: 0.15 * scale,
        endSize: 0.6 * scale,
        color: white,
        alpha: 0.35,
        gravity: 0.1,
        drag: 2.5,
      });
    }
  }

  /** Smoke and sparks at the muzzle plus a light flash. */
  muzzle(position: Vector3, direction: Vector3, size: number, light: number): void {
    const grey = new Color(0.32, 0.31, 0.29);
    for (let i = 0; i < 2; i++) {
      this.smoke.spawn({
        position: this.p.copy(position).addScaledVector(direction, 0.05 + i * 0.1),
        velocity: direction.clone().multiplyScalar(rand(0.6, 1.8)).add(new Vector3(rand(-0.2, 0.2), rand(0.1, 0.4), rand(-0.2, 0.2))),
        life: rand(0.5, 1.1),
        size: 0.06 * size * 4,
        endSize: 0.35 * size * 4,
        color: grey,
        alpha: 0.18,
        gravity: -0.05,
        drag: 3.5,
      });
    }
    if (Math.random() < 0.5) {
      this.glow.spawn({
        position: this.p.copy(position),
        velocity: direction.clone().multiplyScalar(rand(8, 14)).add(new Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1))),
        life: rand(0.05, 0.12),
        size: 0.03,
        endSize: 0.01,
        color: new Color(4, 2.4, 1),
        alpha: 1,
        gravity: 0.3,
        drag: 0,
      });
    }
    if (light > 0) this.flash(position, light, 0.05, new Color(1, 0.72, 0.38), 12);
  }

  /** Smoke and glowing exhaust left behind a flying rocket. */
  rocketTrail(position: Vector3, direction: Vector3): void {
    this.smoke.spawn({
      position: this.p.copy(position),
      velocity: direction.clone().multiplyScalar(-rand(1, 3)).add(new Vector3(rand(-0.3, 0.3), rand(0, 0.4), rand(-0.3, 0.3))),
      life: rand(1.2, 2.2),
      size: 0.25,
      endSize: rand(1.2, 1.8),
      color: new Color(0.62, 0.6, 0.57),
      alpha: 0.3,
      gravity: -0.03,
      drag: 1.5,
    });
    this.glow.spawn({
      position: this.p.copy(position),
      velocity: direction.clone().multiplyScalar(-rand(2, 5)),
      life: rand(0.04, 0.09),
      size: 0.22,
      endSize: 0.05,
      color: new Color(5, 2.6, 0.9),
      alpha: 1,
      gravity: 0,
      drag: 0,
    });
  }

  /** Dust and smoke blown out of the back of a recoilless launcher. */
  backblast(position: Vector3, direction: Vector3): void {
    for (let i = 0; i < 7; i++) {
      this.smoke.spawn({
        position: this.p.copy(position).addScaledVector(direction, i * 0.25),
        velocity: direction.clone().multiplyScalar(rand(3, 9)).add(new Vector3(rand(-1, 1), rand(0, 1), rand(-1, 1))),
        life: rand(1.5, 2.8),
        size: 0.4,
        endSize: rand(2, 3),
        color: new Color(0.55, 0.52, 0.47),
        alpha: 0.28,
        gravity: -0.02,
        drag: 2.2,
      });
    }
  }

  flash(position: Vector3, intensity: number, duration: number, color: Color, distance: number): void {
    // An explosion is not overridden by a muzzle flash.
    if (this.lightTime > 0 && this.lightPeak > intensity * 1.5) return;
    this.light.position.copy(position);
    this.lightColor.copy(color);
    this.lightPeak = intensity;
    this.lightDuration = duration;
    this.lightTime = duration;
    this.light.distance = distance;
  }

  explosion(position: Vector3, radius: number, onWater: boolean): void {
    this.flash(position.clone().add(new Vector3(0, 1, 0)), 140, 0.22, new Color(1, 0.62, 0.3), radius * 5);
    for (let i = 0; i < 26; i++) {
      const d = new Vector3(rand(-1, 1), rand(0.1, 1.2), rand(-1, 1)).normalize();
      this.glow.spawn({
        position: this.p.copy(position).addScaledVector(d, rand(0.1, 0.6)),
        velocity: d.multiplyScalar(rand(3, 9)),
        life: rand(0.15, 0.4),
        size: rand(0.7, 1.2),
        endSize: rand(1.8, 2.8),
        color: Math.random() < 0.5 ? new Color(6, 3, 1) : new Color(4, 1.5, 0.4),
        alpha: 0.9,
        gravity: -0.1,
        drag: 5,
      });
    }
    const smokeCol = onWater ? new Color(0.5, 0.53, 0.52) : new Color(0.08, 0.075, 0.07);
    for (let i = 0; i < 24; i++) {
      this.smoke.spawn({
        position: this.p.copy(position).add(new Vector3(rand(-1, 1), rand(0, 1.2), rand(-1, 1))),
        velocity: new Vector3(rand(-2.5, 2.5), rand(1, 4.5), rand(-2.5, 2.5)),
        life: rand(3, 6.5),
        size: rand(1, 1.6),
        endSize: rand(4, 6.5),
        color: smokeCol,
        alpha: 0.55,
        gravity: -0.05,
        drag: 1.2,
      });
    }
    const dirt = onWater ? new Color(0.55, 0.6, 0.58) : new Color(0.09, 0.065, 0.045);
    for (let i = 0; i < (onWater ? 70 : 45); i++) {
      const a = Math.random() * Math.PI * 2;
      const out = rand(1, 7);
      this.smoke.spawn({
        position: this.p.copy(position).add(new Vector3(0, 0.2, 0)),
        velocity: new Vector3(Math.cos(a) * out, onWater ? rand(7, 16) : rand(5, 13), Math.sin(a) * out),
        life: rand(1.4, 2.8),
        size: onWater ? rand(0.08, 0.2) : rand(0.05, 0.14),
        endSize: onWater ? 0.15 : 0.08,
        color: dirt,
        alpha: 1,
        gravity: 1,
        drag: 0.2,
        collide: !onWater,
      });
    }
    // Low dust ring pushed out by the blast.
    const ring = onWater ? new Color(0.6, 0.64, 0.62) : new Color(0.22, 0.17, 0.11);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      this.smoke.spawn({
        position: this.p.copy(position).add(new Vector3(0, 0.3, 0)),
        velocity: new Vector3(Math.cos(a) * rand(4, 7), rand(0.2, 0.8), Math.sin(a) * rand(4, 7)),
        life: rand(1.8, 3),
        size: 0.8,
        endSize: rand(3, 4.5),
        color: ring,
        alpha: 0.45,
        gravity: 0,
        drag: 1.8,
      });
    }
    if (!onWater) {
      const ground = new Vector3(position.x, this.world.heightAt(position.x, position.z), position.z);
      if (position.y - ground.y < 1.5) this.decals.add('scorch', ground, new Vector3(0, 1, 0), radius * 0.55);
    }
  }

  /**
   * Per-frame update. `light` approximates the diffuse light at the camera (for particle shading).
   */
  update(dt: number, camera: PerspectiveCamera, light: Color, fogColor: Color, fogDensity: number, viewportHeight: number): void {
    const scale = viewportHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.smoke.setScale(scale);
    this.glow.setScale(scale);
    this.smoke.setLighting(light, fogColor, fogDensity);
    this.glow.setLighting(light, fogColor, fogDensity);
    this.smoke.update(dt);
    this.glow.update(dt);
    this.casings.update(dt);
    this.tracers.update(dt);
    if (this.lightTime > 0) {
      this.lightTime -= dt;
      const k = Math.max(0, this.lightTime / this.lightDuration);
      this.light.intensity = this.lightPeak * k * k;
      this.light.color.copy(this.lightColor);
    } else {
      this.light.intensity = 0;
    }
  }
}
