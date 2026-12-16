import { Group, type Object3D, Quaternion, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Kit, ViewMaterialKey } from './ViewKit';

/**
 * The player's hands and forearms. The arm group origin is the palm centre. The `hand` child is
 * oriented per weapon: local -Z points along the fingers, +Y is the back of the hand and the thumb is
 * on -X for the right hand; `curl` 0..1 closes the fingers. The `forearm` child starts at the wrist
 * and is aimed separately towards the elbow, so the wrist can bend.
 */

/** Finger: three phalanges bending towards the palm (-Y). */
function finger(kit: Kit, hand: Object3D, x: number, scale: number, curl: number, spread: number): void {
  const lengths = [0.042, 0.027, 0.021];
  const radii = [0.0093, 0.0085, 0.0078];
  const bends = [0.25 + curl * 1.2, 0.3 + curl * 1.45, 0.2 + curl * 0.85];
  const start = new Vector3(x, 0.001, -0.044);
  let angle = 0;
  for (let i = 0; i < 3; i++) {
    angle += bends[i] as number;
    const len = (lengths[i] as number) * scale;
    const dir = new Vector3(spread, -Math.sin(angle), -Math.cos(angle)).normalize();
    const end = start.clone().addScaledVector(dir, len);
    kit.segment(hand, 'skin', (radii[i] as number) * (0.9 + scale * 0.1), start, end);
    start.copy(end);
  }
}

export function buildArm(kit: Kit, side: 1 | -1, curl: number, sleeve: ViewMaterialKey, watch: boolean): Group {
  const arm = new Group();
  arm.name = side > 0 ? 'rightArm' : 'leftArm';
  const hand = new Group();
  hand.name = 'hand';
  arm.add(hand);
  const forearm = new Group();
  forearm.name = 'forearm';
  arm.add(forearm);

  // Palm: rounded block narrowing towards the wrist, with a soft heel and the thumb's ball.
  const palm = new RoundedBoxGeometry(0.08, 0.03, 0.09, 3, 0.013);
  const pos = palm.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const k = 1 - Math.max(0, z / 0.045) * 0.14;
    pos.setX(i, pos.getX(i) * k);
    // Slightly cupped: the palm side bulges, the back is flatter.
    if (pos.getY(i) < 0) pos.setY(i, pos.getY(i) * (1.15 - Math.abs(pos.getX(i)) * 3));
  }
  kit.add(hand, 'skin', palm, 0, 0, 0);
  kit.sphere(hand, 'skin', 0.022, -0.026 * side, -0.01, 0.022, 1.0, 0.75, 1.3, 12, 8);
  // Knuckles.
  for (let i = 0; i < 4; i++) kit.sphere(hand, 'skin', 0.0098, (i - 1.5) * 0.0185 * side, 0.004, -0.042, 1, 0.9, 1, 10, 6);
  // Fingers (index next to the thumb).
  const scales = [1.0, 1.08, 1.0, 0.82];
  for (let i = 0; i < 4; i++) finger(kit, hand, (i - 1.5) * 0.0185 * side, scales[i] as number, curl, (i - 1.5) * 0.04 * side);

  // Thumb: metacarpal from the side of the palm, wrapping inwards as the hand closes.
  const tBase = new Vector3(-0.034 * side, -0.006, 0.014);
  const tDir = new Vector3((0.2 + 0.45 * curl) * side, -0.32 - 0.25 * curl, -0.9).normalize();
  const t1 = tBase.clone().addScaledVector(tDir, 0.036);
  kit.segment(hand, 'skin', 0.0118, tBase, t1);
  const tDir2 = tDir.clone().add(new Vector3(0.35 * curl * side, -0.25 * curl, 0)).normalize();
  const t2 = t1.clone().addScaledVector(tDir2, 0.03);
  kit.segment(hand, 'skin', 0.0102, t1, t2);
  const t3 = t2.clone().addScaledVector(tDir2.clone().add(new Vector3(0.2 * curl * side, -0.2 * curl, 0)).normalize(), 0.022);
  kit.segment(hand, 'skin', 0.0092, t2, t3);
  // Wrist joint.
  kit.sphere(hand, 'skin', 0.025, 0, -0.003, 0.05, 1.18, 0.82, 1, 14, 10);

  if (watch) {
    // Steel field watch on a dark strap just above the wrist.
    kit.torus(forearm, 'rubber', 0.0268, 0.0036, 0, 0, 0.03, 0, 0, 0, 1.15, 0.9);
    kit.latheY(forearm, 'steel', [0, 0, 0.0155, 0, 0.0162, 0.004, 0.015, 0.008, 0, 0.008], 0, 0.0228, 0.03, 18);
    kit.cyl(forearm, 'dark', 0.013, 0.013, 0.0015, 0, 0.0311, 0.03, 18, true);
  }

  // Forearm: lathed from the wrist (z = 0) to the rolled-up sleeve, slightly oval.
  kit.lathe(forearm, 'skin', [0.0, -0.004, 0.024, -0.002, 0.026, 0.03, 0.032, 0.08, 0.035, 0.13, 0.036, 0.16], 0, 0, 16, { scaleX: 1.15, scaleY: 0.9 });
  // Rolled cuff: thick, lumpy folds.
  kit.lathe(forearm, sleeve, [0.034, 0.17, 0.048, 0.158, 0.049, 0.175, 0.044, 0.19, 0.05, 0.205, 0.046, 0.222, 0.04, 0.226], 0, 0, 16, { lobes: [5, 0.06, 0.3] });
  kit.lathe(forearm, sleeve, [0.043, 0.215, 0.046, 0.3, 0.05, 0.42, 0.052, 0.56, 0.0, 0.57], 0, 0, 16, { lobes: [3, 0.05, 1.1] });
  return arm;
}

const Z_AXIS = new Vector3(0, 0, 1);
const tmpQ = new Quaternion();

/**
 * Places an arm: palm centre at (x, y, z), hand orientation as YXZ Euler angles and the forearm
 * pointing from the wrist along `elbow` (weapon space direction).
 */
export function placeArm(arm: Group, p: readonly number[], elbow: readonly number[]): void {
  const [x, y, z, rx, ry, rz] = p as [number, number, number, number, number, number];
  arm.position.set(x, y, z);
  arm.rotation.set(0, 0, 0);
  const hand = arm.getObjectByName('hand') as Object3D;
  const forearm = arm.getObjectByName('forearm') as Object3D;
  hand.rotation.set(rx, ry, rz, 'YXZ');
  hand.updateMatrix();
  // Wrist: behind the heel of the hand.
  forearm.position.set(0, -0.003, 0.052).applyMatrix4(hand.matrix);
  const dir = new Vector3(elbow[0], elbow[1], elbow[2]).normalize();
  forearm.quaternion.copy(tmpQ.setFromUnitVectors(Z_AXIS, dir));
}
