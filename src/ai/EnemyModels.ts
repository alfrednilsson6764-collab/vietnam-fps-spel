import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY } from './EnemyPose';
import type { EnemyWeaponId } from './EnemyTypes';

/** Geometry for every rigid body part. Limb segments run along +Y from their root joint. */
export interface EnemyGeometries {
  torso: BufferGeometry;
  hips: BufferGeometry;
  gear: BufferGeometry;
  thigh: BufferGeometry;
  shin: BufferGeometry;
  foot: BufferGeometry;
  upperArm: BufferGeometry;
  forearm: BufferGeometry;
  hand: BufferGeometry;
  head: BufferGeometry;
  hair: BufferGeometry;
  hatPith: BufferGeometry;
  hatSoft: BufferGeometry;
  hatHelmet: BufferGeometry;
  weapons: Record<EnemyWeaponId, BufferGeometry>;
}

const m = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const s = new Vector3();
const p = new Vector3();

/** Transforms a primitive in place and optionally gives it a uniform vertex colour. */
function place(g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, color?: Color): BufferGeometry {
  q.setFromEuler(e.set(rx, ry, rz));
  m.compose(p.set(x, y, z), q, s.set(sx, sy, sz));
  g.applyMatrix4(m);
  if (color) {
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = color.r;
      c[i * 3 + 1] = color.g;
      c[i * 3 + 2] = color.b;
    }
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
  }
  return g;
}

function merge(list: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(list, false);
  if (!g) throw new Error('EnemyModels: merge failed');
  for (const l of list) l.dispose();
  g.computeBoundingSphere();
  return g;
}

/** Tapered limb from y = 0 (radius r0) to y = len (radius r1). */
function limb(len: number, r0: number, r1: number, sz = 1, seg = 8): BufferGeometry {
  return place(new CylinderGeometry(r1, r0, len, seg, 1), 0, len / 2, 0, 0, 0, 0, 1, 1, sz);
}

const WOOD = new Color(0.34, 0.19, 0.09);
const WOOD_DARK = new Color(0.22, 0.12, 0.06);
const METAL = new Color(0.075, 0.075, 0.08);
const METAL_WORN = new Color(0.12, 0.115, 0.11);
const BLACK = new Color(0.035, 0.036, 0.038);
const OD = new Color(0.13, 0.15, 0.08);
const BRASS = new Color(0.45, 0.33, 0.12);
const RUBBER = new Color(0.03, 0.028, 0.025);

function ak47(): BufferGeometry {
  const parts = [
    place(new BoxGeometry(0.048, 0.065, 0.3), 0, 0.02, 0.04, 0, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.011, 0.011, 0.44, 6), 0, 0.035, 0.4, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.012, 0.012, 0.22, 6), 0, 0.066, 0.31, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.054, 0.05, 0.2), 0, 0.032, 0.29, 0, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.042, 0.024, 0.15), 0, 0.068, 0.29, 0, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.012, 0.05, 0.014), 0, 0.06, 0.58, 0, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.03, 0.03, 0.03), 0, 0.045, 0.61, 0, 0, 0, 1, 1, 1, METAL),
    // Curved magazine.
    place(new BoxGeometry(0.03, 0.09, 0.06), 0, -0.05, 0.11, 0.18, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.03, 0.08, 0.058), 0, -0.125, 0.14, 0.42, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.03, 0.06, 0.055), 0, -0.18, 0.185, 0.7, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.034, 0.1, 0.042), 0, -0.05, -0.03, -0.32, 0, 0, 1, 1, 1, WOOD_DARK),
    // Stock, slightly dropped.
    place(new BoxGeometry(0.04, 0.06, 0.32), 0, -0.01, -0.25, 0.1, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.042, 0.11, 0.03), 0, -0.035, -0.41, 0.1, 0, 0, 1, 1, 1, WOOD_DARK),
  ];
  return merge(parts);
}

function sks(): BufferGeometry {
  const parts = [
    place(new BoxGeometry(0.046, 0.055, 0.52), 0, 0.0, 0.08, 0, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.044, 0.075, 0.3), 0, -0.02, -0.3, 0.12, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.046, 0.12, 0.03), 0, -0.05, -0.45, 0.12, 0, 0, 1, 1, 1, WOOD_DARK),
    place(new BoxGeometry(0.036, 0.045, 0.2), 0, 0.04, 0.02, 0, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.01, 0.01, 0.48, 6), 0, 0.04, 0.44, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.01, 0.014, 0.3), 0, 0.012, 0.48, 0, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.03, 0.045, 0.07), 0, -0.035, 0.05, 0, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.01, 0.04, 0.012), 0, 0.065, 0.66, 0, 0, 0, 1, 1, 1, METAL),
  ];
  return merge(parts);
}

function rpd(): BufferGeometry {
  const parts = [
    place(new BoxGeometry(0.055, 0.075, 0.32), 0, 0.025, 0.06, 0, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.013, 0.013, 0.6, 6), 0, 0.035, 0.5, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.056, 0.05, 0.17), 0, 0.03, 0.27, 0, 0, 0, 1, 1, 1, WOOD),
    // Drum magazine under the receiver.
    place(new CylinderGeometry(0.085, 0.085, 0.06, 14), 0, -0.085, 0.08, 0, 0, Math.PI / 2, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.034, 0.1, 0.042), 0, -0.05, -0.05, -0.32, 0, 0, 1, 1, 1, WOOD_DARK),
    place(new BoxGeometry(0.044, 0.07, 0.3), 0, -0.01, -0.26, 0.08, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.046, 0.12, 0.03), 0, -0.035, -0.42, 0.08, 0, 0, 1, 1, 1, WOOD_DARK),
    // Folded bipod legs.
    place(new CylinderGeometry(0.006, 0.006, 0.3, 4), 0.016, 0.005, 0.56, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.006, 0.006, 0.3, 4), -0.016, 0.005, 0.56, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.012, 0.05, 0.014), 0, 0.065, 0.76, 0, 0, 0, 1, 1, 1, METAL),
  ];
  return merge(parts);
}

function m16(): BufferGeometry {
  const parts = [
    // Upper and lower receiver with the carry handle on top.
    place(new BoxGeometry(0.044, 0.07, 0.27), 0, 0.022, 0.03, 0, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.016, 0.03, 0.16), 0, 0.076, 0.02, 0, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.02, 0.012, 0.03), 0, 0.094, -0.04, 0, 0, 0, 1, 1, 1, BLACK),
    // Round handguard, barrel, front sight and flash hider.
    place(new CylinderGeometry(0.03, 0.028, 0.3, 8), 0, 0.03, 0.31, Math.PI / 2, 0, 0, 1, 1, 1, BLACK),
    place(new CylinderGeometry(0.009, 0.009, 0.2, 6), 0, 0.03, 0.55, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.012, 0.07, 0.016), 0, 0.062, 0.47, 0, 0, 0, 1, 1, 1, BLACK),
    place(new CylinderGeometry(0.012, 0.012, 0.055, 6), 0, 0.03, 0.66, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    // Straight 20-round magazine and pistol grip.
    place(new BoxGeometry(0.028, 0.13, 0.062), 0, -0.085, 0.07, 0.08, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.03, 0.095, 0.036), 0, -0.055, -0.035, -0.32, 0, 0, 1, 1, 1, BLACK),
    // Fixed stock, deeper towards the butt.
    place(new BoxGeometry(0.04, 0.06, 0.12), 0, 0.012, -0.16, 0, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.042, 0.11, 0.15), 0, -0.012, -0.29, 0.06, 0, 0, 1, 1, 1, BLACK),
  ];
  return merge(parts);
}

function m60(): BufferGeometry {
  const parts = [
    place(new BoxGeometry(0.058, 0.085, 0.34), 0, 0.03, 0.05, 0, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.056, 0.02, 0.15), 0, 0.083, 0.06, 0, 0, 0, 1, 1, 1, METAL_WORN),
    // Barrel with gas cylinder, carrying handle and front sight.
    place(new CylinderGeometry(0.016, 0.016, 0.58, 8), 0, 0.045, 0.5, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.013, 0.013, 0.32, 6), 0, 0.012, 0.38, Math.PI / 2, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.012, 0.06, 0.09), 0.036, 0.075, 0.33, 0, 0, 0.3, 1, 1, 1, METAL),
    place(new BoxGeometry(0.012, 0.045, 0.014), 0, 0.075, 0.78, 0, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.02, 0.02, 0.05, 8), 0, 0.045, 0.81, Math.PI / 2, 0, 0, 1, 1, 1, METAL_WORN),
    // Folded bipod.
    place(new CylinderGeometry(0.006, 0.006, 0.32, 4), 0.02, 0.0, 0.6, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new CylinderGeometry(0.006, 0.006, 0.32, 4), -0.02, 0.0, 0.6, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    // Forend, pistol grip and stock.
    place(new BoxGeometry(0.07, 0.05, 0.13), 0, 0.012, 0.27, 0, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.032, 0.1, 0.04), 0, -0.055, -0.02, -0.3, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.046, 0.08, 0.3), 0, 0.0, -0.25, 0.05, 0, 0, 1, 1, 1, BLACK),
    place(new BoxGeometry(0.048, 0.12, 0.03), 0, -0.02, -0.4, 0.05, 0, 0, 1, 1, 1, RUBBER),
    // Belt hanging from the feed tray.
    place(new BoxGeometry(0.02, 0.12, 0.05), -0.05, -0.02, 0.06, 0, 0, 0.3, 1, 1, 1, BRASS),
  ];
  return merge(parts);
}

function m79(): BufferGeometry {
  const parts = [
    place(new CylinderGeometry(0.025, 0.025, 0.36, 10), 0, 0.03, 0.29, Math.PI / 2, 0, 0, 1, 1, 1, OD),
    place(new BoxGeometry(0.05, 0.065, 0.1), 0, 0.02, 0.06, 0, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.03, 0.05, 0.012), 0, 0.075, 0.08, -0.3, 0, 0, 1, 1, 1, METAL_WORN),
    place(new BoxGeometry(0.045, 0.035, 0.17), 0, -0.012, 0.22, 0, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.032, 0.085, 0.036), 0, -0.05, -0.02, -0.3, 0, 0, 1, 1, 1, WOOD_DARK),
    place(new BoxGeometry(0.046, 0.085, 0.28), 0, -0.02, -0.18, 0.08, 0, 0, 1, 1, 1, WOOD),
    place(new BoxGeometry(0.05, 0.11, 0.025), 0, -0.035, -0.33, 0.08, 0, 0, 1, 1, 1, RUBBER),
  ];
  return merge(parts);
}

function b40(): BufferGeometry {
  // The tube rests on the shoulder: grip at the origin, warhead in front.
  const warhead = new LatheGeometry(
    [
      [0, 0.24],
      [0.012, 0.22],
      [0.034, 0.15],
      [0.042, 0.08],
      [0.04, 0.0],
      [0.018, -0.01],
      [0, -0.01],
    ].map(([x, y]) => new Vector2(x, y)),
    10,
  );
  const parts = [
    place(new CylinderGeometry(0.022, 0.022, 0.95, 10), 0, 0.06, 0.04, Math.PI / 2, 0, 0, 1, 1, 1, METAL_WORN),
    place(new CylinderGeometry(0.033, 0.033, 0.27, 10), 0, 0.06, -0.02, Math.PI / 2, 0, 0, 1, 1, 1, WOOD),
    place(new CylinderGeometry(0.03, 0.022, 0.08, 10), 0, 0.06, -0.46, Math.PI / 2, 0, 0, 1, 1, 1, METAL),
    place(new BoxGeometry(0.03, 0.085, 0.036), 0, -0.02, 0.0, -0.25, 0, 0, 1, 1, 1, WOOD_DARK),
    place(new BoxGeometry(0.012, 0.05, 0.012), 0, 0.1, 0.18, 0, 0, 0, 1, 1, 1, METAL),
    place(warhead, 0, 0.06, 0.51, Math.PI / 2, 0, 0, 1, 1, 1, OD),
  ];
  return merge(parts);
}

/** M1 steel helmet with a cloth cover: a deep dome with a short flared rim. */
function m1Helmet(): BufferGeometry {
  const pts = [
    [0.0, 0.16],
    [0.06, 0.156],
    [0.1, 0.138],
    [0.128, 0.104],
    [0.142, 0.06],
    [0.149, 0.02],
    [0.162, -0.012],
    [0.166, -0.024],
    [0.146, -0.006],
    [0.13, 0.02],
    [0.0, 0.05],
  ].map(([x, y]) => new Vector2(x, y));
  return place(new LatheGeometry(pts, 16), 0, 0.012, -0.012, -0.12, 0, 0, 0.94, 1, 1.07);
}

function pithHelmet(): BufferGeometry {
  // Profile from the crown down over the brim and back underneath (closed shell).
  const pts = [
    [0.0, 0.175],
    [0.05, 0.172],
    [0.095, 0.15],
    [0.125, 0.11],
    [0.138, 0.06],
    [0.15, 0.035],
    [0.205, -0.005],
    [0.205, -0.018],
    [0.14, 0.012],
    [0.12, 0.03],
    [0.0, 0.05],
  ].map(([x, y]) => new Vector2(x, y));
  const g = new LatheGeometry(pts, 16);
  // Slightly oval and tipped back.
  return place(g, 0, 0.02, -0.01, -0.08, 0, 0, 0.95, 1, 1.08);
}

function softHat(): BufferGeometry {
  const pts = [
    [0.0, 0.135],
    [0.1, 0.13],
    [0.118, 0.1],
    [0.122, 0.05],
    [0.13, 0.04],
    [0.185, 0.012],
    [0.185, 0.0],
    [0.12, 0.028],
    [0.0, 0.06],
  ].map(([x, y]) => new Vector2(x, y));
  return place(new LatheGeometry(pts, 14), 0, 0.025, 0, -0.06, 0, 0, 0.96, 1, 1.05);
}

/** Builds all body part and weapon geometries (in metres, see `BODY`). */
export function buildEnemyGeometries(): EnemyGeometries {
  // Torso from the pelvis (y = 0) to the neck; elliptic section, wider at the shoulders.
  const torso = merge([
    place(new CylinderGeometry(0.2, 0.165, BODY.torso, 10, 2), 0, BODY.torso / 2, 0, 0, 0, 0, 1, 1, 0.62),
    place(new SphereGeometry(0.19, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, BODY.torso - 0.01, 0, 0, 0, 0, 1, 0.42, 0.62),
  ]);
  const hips = place(new CylinderGeometry(0.168, 0.155, 0.22, 10, 1), 0, -0.05, 0, 0, 0, 0, 1, 1, 0.68);
  // Webbing: belt, chest pouches and shoulder straps (torso space).
  const gear = merge([
    place(new CylinderGeometry(0.172, 0.172, 0.05, 12, 1, true), 0, 0.04, 0, 0, 0, 0, 1, 1, 0.66),
    place(new BoxGeometry(0.075, 0.1, 0.045), -0.085, 0.27, 0.12),
    place(new BoxGeometry(0.075, 0.1, 0.045), 0.0, 0.27, 0.13),
    place(new BoxGeometry(0.075, 0.1, 0.045), 0.085, 0.27, 0.12),
    place(new BoxGeometry(0.03, 0.3, 0.02), 0.1, 0.36, 0.1, -0.15, 0, 0),
    place(new BoxGeometry(0.03, 0.3, 0.02), -0.1, 0.36, 0.1, -0.15, 0, 0),
    place(new BoxGeometry(0.03, 0.3, 0.02), 0.1, 0.3, -0.11, 0.1, 0, 0),
    place(new BoxGeometry(0.03, 0.3, 0.02), -0.1, 0.3, -0.11, 0.1, 0, 0),
    // Water bottle on the hip.
    place(new CylinderGeometry(0.04, 0.04, 0.14, 8), 0.16, -0.02, -0.06),
  ]);
  const thigh = limb(BODY.thigh, 0.088, 0.064);
  const shin = limb(BODY.shin, 0.06, 0.045);
  const foot = merge([place(new BoxGeometry(0.09, 0.06, 0.24), 0, -0.05, 0.06), place(new BoxGeometry(0.1, 0.015, 0.26), 0, -0.083, 0.06)]);
  const upperArm = limb(BODY.upperArm, 0.056, 0.046);
  const forearm = limb(BODY.forearm, 0.044, 0.034);
  const hand = merge([
    place(new BoxGeometry(0.07, 0.09, 0.032), 0, 0.045, 0),
    place(new BoxGeometry(0.025, 0.05, 0.025), 0.035, 0.03, 0.02, 0, 0, -0.4),
  ]);
  const head = merge([
    place(new SphereGeometry(0.102, 14, 10), 0, 0, 0, 0, 0, 0, 0.9, 1.08, 1),
    place(new CylinderGeometry(0.048, 0.055, 0.12, 8), 0, -0.13, -0.01),
    // Jaw and nose.
    place(new BoxGeometry(0.11, 0.06, 0.09), 0, -0.065, 0.035),
    place(new BoxGeometry(0.025, 0.035, 0.03), 0, -0.005, 0.1, -0.3, 0, 0),
    place(new SphereGeometry(0.022, 6, 4), 0.092, -0.005, 0, 0, 0, 0, 0.5, 1, 1),
    place(new SphereGeometry(0.022, 6, 4), -0.092, -0.005, 0, 0, 0, 0, 0.5, 1, 1),
  ]);
  // Short dark hair: a cap over the top and back of the skull.
  const hair = place(new SphereGeometry(0.108, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.52), 0, 0.006, -0.012, -0.35, 0, 0, 0.92, 1.08, 1.02);
  return {
    torso,
    hips,
    hair,
    gear,
    thigh,
    shin,
    foot,
    upperArm,
    forearm,
    hand,
    head,
    hatPith: pithHelmet(),
    hatSoft: softHat(),
    hatHelmet: m1Helmet(),
    weapons: { ak47: ak47(), sks: sks(), rpd: rpd(), b40: b40(), m16: m16(), m60: m60(), m79: m79() },
  };
}
