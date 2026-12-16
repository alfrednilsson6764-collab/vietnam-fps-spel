import type { Euler, Object3D, Vector3 } from 'three';

/** Animated parts the view model animator knows about. */
export type PartName = 'mag' | 'slide' | 'bolt' | 'pump' | 'cover' | 'belt' | 'barrel' | 'leaf' | 'shell' | 'grenade' | 'clip' | 'rocket';

/**
 * How the weapon is reloaded: detachable magazine, belt under a feed cover, break-open launcher,
 * tube magazine fed round by round, stripper clip, muzzle-loaded rocket, or not at all (grenades).
 */
export type ReloadStyle = 'mag' | 'belt' | 'break' | 'tube' | 'clip' | 'rocket' | 'none';

/** Magazine reload geometry in weapon space: bottom of the seated magazine, its z and drop depth. */
export interface MagSpec {
  bottom: number;
  z: number;
  drop: number;
}

/** What a model builder returns besides the geometry it adds to the root. */
export interface BuiltWeapon {
  parts: Partial<Record<PartName, Object3D>>;
  muzzle: Object3D;
  eject: Object3D;
  /** Rear sight aperture / notch: the point on the sight line closest to the eye. */
  sight: Object3D;
  /** Rest pose of the root when held at the hip (camera space). */
  hipPosition: Vector3;
  hipRotation: Euler;
  /** Eye distance behind the sight when aiming. */
  eyeRelief: number;
  reload: ReloadStyle;
  mag?: MagSpec;
  /** How far the slide or bolt carrier travels back when cycling. */
  boltTravel?: number;
}
