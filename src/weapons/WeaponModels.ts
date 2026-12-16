import { type Euler, Group, type MeshStandardMaterial, type Object3D, type Vector3 } from 'three';
import { buildArm, placeArm } from './models/Arms';
import { ak47, b40, rpd, sks, stick, type54 } from './models/NvaWeapons';
import type { BuiltWeapon, MagSpec, PartName, ReloadStyle } from './models/types';
import { grenade, ithaca, m16, m1911, m60, m79 } from './models/UsWeapons';
import { Kit, type ViewMaterialKey } from './models/ViewKit';
import { WEAPONS, type WeaponId } from './weaponConfig';

/**
 * Procedural first-person models of the weapons and the player's arms, assembled from the builders
 * in ./models. Static pieces are merged per material and animated parts get their own groups.
 */

export { createViewMaterials, type ViewMaterialKey, type ViewMaterials } from './models/ViewKit';
export type { MagSpec, PartName, ReloadStyle } from './models/types';

export interface WeaponModel {
  id: WeaponId;
  /** Root that the view model animator positions in camera space. */
  root: Group;
  parts: Partial<Record<PartName, Object3D>>;
  /** Left arm (moves during reloads). */
  leftArm: Group;
  rightArm: Group;
  muzzle: Object3D;
  eject: Object3D;
  /** Rear sight aperture / sight line point. */
  sight: Object3D;
  /** Rest pose of the root when held at the hip (camera space). */
  hipPosition: Vector3;
  hipRotation: Euler;
  /** Eye distance behind the sight when aiming. */
  eyeRelief: number;
  reload: ReloadStyle;
  mag: MagSpec | null;
  boltTravel: number;
}

interface HandPose {
  right: number[];
  rightElbow: number[];
  left: number[] | null;
  leftElbow: number[];
  curlR: number;
  curlL: number;
}

const RIFLE_R = [0.03, -0.045, 0.06, 0.05, 0.15, -1.57];
const RIFLE_RE = [0.35, -0.5, 0.8];
const SUPPORT_E = [-0.55, -0.55, 0.65];
const PISTOL: HandPose = {
  right: [0.03, -0.03, 0.035, 0.0, 0.1, -1.57],
  rightElbow: [0.2, -0.45, 0.87],
  left: [-0.03, -0.05, 0.03, 0.0, -0.2, 1.57],
  leftElbow: [-0.35, -0.45, 0.82],
  curlR: 0.9,
  curlL: 0.8,
};
const THROW: HandPose = { right: [0.02, -0.025, 0.03, 0.0, 0.2, -1.2], rightElbow: [0.3, -0.55, 0.78], left: null, leftElbow: [0, 0, 1], curlR: 0.8, curlL: 0.6 };

/**
 * Hand placements per weapon: palm position and orientation (YXZ Euler) in weapon space. Right hand:
 * back of the hand to the right, fingers wrapping round the front of the grip, forearm running back,
 * down and out to the right. Left hand: palm up under the fore-end.
 */
const HANDS: Record<WeaponId, HandPose> = {
  m16: { right: RIFLE_R, rightElbow: RIFLE_RE, left: [-0.01, 0.0, -0.3, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.9, curlL: 0.75 },
  m1911: PISTOL,
  m60: { right: [0.03, -0.05, 0.045, 0.05, 0.15, -1.57], rightElbow: RIFLE_RE, left: [-0.01, -0.044, -0.3, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.6, 0.6], curlR: 0.9, curlL: 0.75 },
  ithaca: { right: [0.034, -0.025, 0.095, 0.35, 0.15, -1.57], rightElbow: RIFLE_RE, left: [-0.01, -0.028, -0.3, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.85, curlL: 0.7 },
  m79: { right: [0.04, -0.015, 0.08, 0.25, 0.15, -1.57], rightElbow: RIFLE_RE, left: [-0.01, -0.03, -0.2, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.85, curlL: 0.7 },
  grenade: THROW,
  ak47: { right: RIFLE_R, rightElbow: RIFLE_RE, left: [-0.006, -0.008, -0.29, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.9, curlL: 0.75 },
  type54: PISTOL,
  rpd: { right: [0.03, -0.05, 0.045, 0.05, 0.15, -1.57], rightElbow: RIFLE_RE, left: [-0.01, -0.034, -0.29, 0.05, -0.9, Math.PI], leftElbow: [-0.55, -0.6, 0.6], curlR: 0.9, curlL: 0.75 },
  sks: { right: [0.034, -0.03, 0.085, 0.3, 0.15, -1.57], rightElbow: RIFLE_RE, left: [-0.008, -0.031, -0.22, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.85, curlL: 0.7 },
  b40: { right: [0.032, -0.022, 0.032, 0.2, 0.1, -1.57], rightElbow: RIFLE_RE, left: [-0.01, 0.012, -0.17, 0.05, -0.9, Math.PI], leftElbow: SUPPORT_E, curlR: 0.9, curlL: 0.7 },
  stick: THROW,
};

const BUILDERS: Record<WeaponId, (kit: Kit, root: Group) => BuiltWeapon> = { m16, m1911, m60, ithaca, m79, grenade, ak47, type54, rpd, sks, b40, stick };

export function buildWeaponModel(id: WeaponId, mats: Record<ViewMaterialKey, MeshStandardMaterial>): WeaponModel {
  const kit = new Kit(mats);
  const root = new Group();
  root.name = `view-${id}`;
  const info = BUILDERS[id](kit, root);
  const h = HANDS[id];
  const us = WEAPONS[id].faction === 'us';
  const sleeve: ViewMaterialKey = us ? 'sleeve' : 'sleeveNva';
  const rightArm = buildArm(kit, 1, h.curlR, sleeve, false);
  placeArm(rightArm, h.right, h.rightElbow);
  root.add(rightArm);
  const leftArm = buildArm(kit, -1, h.curlL, sleeve, us);
  if (h.left) {
    placeArm(leftArm, h.left, h.leftElbow);
  } else {
    leftArm.visible = false;
  }
  root.add(leftArm);
  kit.finish();
  return {
    id,
    root,
    parts: info.parts,
    leftArm,
    rightArm,
    muzzle: info.muzzle,
    eject: info.eject,
    sight: info.sight,
    hipPosition: info.hipPosition,
    hipRotation: info.hipRotation,
    eyeRelief: info.eyeRelief,
    reload: info.reload,
    mag: info.mag ?? null,
    boltTravel: info.boltTravel ?? 0,
  };
}
