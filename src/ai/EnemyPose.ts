import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, smoothstep } from '../core/math';
import type { EnemyWeaponId } from './EnemyTypes';

/** Segment lengths of the procedural soldier (metres). */
export const BODY = {
  pelvis: 0.93,
  pelvisCrouch: 0.56,
  torso: 0.5,
  shoulderHeight: 0.43,
  shoulderHalf: 0.18,
  hipHalf: 0.1,
  thigh: 0.45,
  shin: 0.45,
  ankle: 0.08,
  upperArm: 0.29,
  forearm: 0.27,
  headLift: 0.13,
} as const;

/** Distance from the grip (weapon origin) to the muzzle along the barrel. */
export const MUZZLE_Z: Record<EnemyWeaponId, number> = { ak47: 0.62, sks: 0.68, rpd: 0.78, b40: 0.52, m16: 0.68, m60: 0.84, m79: 0.47 };
const LEFT_HAND_Z: Record<EnemyWeaponId, number> = { ak47: 0.22, sks: 0.24, rpd: 0.22, b40: 0.2, m16: 0.27, m60: 0.25, m79: 0.22 };

/** Animation inputs, updated by the enemy every frame. */
export interface PoseInput {
  /** Feet position on the ground. */
  position: Vector3;
  /** Body facing; forward = (sin yaw, 0, cos yaw). */
  yaw: number;
  aimYaw: number;
  /** Positive = up. */
  aimPitch: number;
  speed: number;
  crouch: number;
  /** 0 = weapon shouldered, 1 = low ready. */
  lowered: number;
  /** 0..1 running pose (weapon at port arms, torso leaning). */
  run: number;
  /** 0..1 recoil kick. */
  recoil: number;
  /** World space torso push from hits. */
  flinch: Vector3;
  /** 0 = alive, 0..1 = falling, 1 = on the ground. */
  death: number;
  deathDir: Vector3;
  /** Gait cycle 0..1 (one cycle = two steps). */
  gait: number;
  weapon: EnemyWeaponId;
}

/** World space joints and frames of one soldier. */
export class Pose {
  readonly pelvis = new Vector3();
  readonly neck = new Vector3();
  readonly head = new Vector3();
  readonly headQuat = new Quaternion();
  readonly shoulder = [new Vector3(), new Vector3()];
  readonly elbow = [new Vector3(), new Vector3()];
  readonly hand = [new Vector3(), new Vector3()];
  readonly hip = [new Vector3(), new Vector3()];
  readonly knee = [new Vector3(), new Vector3()];
  readonly ankle = [new Vector3(), new Vector3()];
  /** Body frame axes (lower body). */
  readonly forward = new Vector3();
  readonly right = new Vector3();
  /** Torso frame: Y along the spine, Z towards the chest. */
  readonly spine = new Vector3();
  readonly chest = new Vector3();
  readonly weapon = new Matrix4();
  readonly muzzle = new Vector3();
  readonly muzzleDir = new Vector3();
}

const UP = new Vector3(0, 1, 0);
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const vAim = new Vector3();
const vW = new Vector3();
const vX = new Vector3();
const vY = new Vector3();
const vFu = new Vector3();
const vRu = new Vector3();
const vSC = new Vector3();
const pAim = new Vector3();
const pReady = new Vector3();
const pRun = new Vector3();
const dReady = new Vector3();
const dRun = new Vector3();
const qFall = new Quaternion();
const qTmp = new Quaternion();
const qDrop = new Quaternion();
const mTmp = new Matrix4();
const pivot = new Vector3();
const dropPos = new Vector3();
const tHandR = new Vector3();
const tHandL = new Vector3();
const tPole = new Vector3();
const qSide = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -1.5);
const eulerObj = new Euler();

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Two-bone IK: places the middle joint (knee/elbow) so both segments keep their length, bending
 * towards `pole`. The end point is pulled in when the target is out of reach.
 */
export function solveIk(root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3, mid: Vector3, end: Vector3): void {
  const d = v1.subVectors(target, root);
  let dist = d.length();
  if (dist < 1e-5) d.set(0, -1, 0);
  else d.divideScalar(dist);
  dist = clamp(dist, Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.002);
  end.copy(root).addScaledVector(d, dist);
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const perp = v2.copy(pole).addScaledVector(d, -pole.dot(d));
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, 1).addScaledVector(d, -d.z);
  perp.normalize();
  mid.copy(root).addScaledVector(d, x).addScaledVector(perp, h);
}

/** Builds a rotation from a forward (Z) direction and an up hint. */
function basisFromForward(z: Vector3, upHint: Vector3, out: Matrix4): Matrix4 {
  vX.crossVectors(upHint, z);
  if (vX.lengthSq() < 1e-6) vX.set(1, 0, 0);
  vX.normalize();
  vY.crossVectors(z, vX).normalize();
  return out.makeBasis(vX, vY, z);
}

/** Computes the full pose from the animation inputs. */
export function computePose(input: PoseInput, out: Pose): void {
  const { position, yaw } = input;
  const death = input.death;
  const limp = smoothstep(0.08, 0.45, death);
  // Knees buckle first, then the legs straighten out as the body hits the ground.
  const buckle = death > 0 ? smoothstep(0, 0.3, death) * 0.75 * (1 - smoothstep(0.45, 0.95, death)) : 0;
  const crouch = death > 0 ? Math.max(input.crouch * (1 - smoothstep(0, 0.5, death)), buckle) : input.crouch;
  const move = clamp(input.speed / 1.5, 0, 1) * (1 - limp);
  const run = input.run * (1 - limp);

  const F = out.forward.set(Math.sin(yaw), 0, Math.cos(yaw));
  const R = out.right.set(-Math.cos(yaw), 0, Math.sin(yaw));
  const aimRel = clamp(wrap(input.aimYaw - yaw), -1.1, 1.1);
  const upperYaw = yaw + aimRel * 0.85;
  const Fu = vFu.set(Math.sin(upperYaw), 0, Math.cos(upperYaw));
  const Ru = vRu.set(-Math.cos(upperYaw), 0, Math.sin(upperYaw));
  const pitch = clamp(input.aimPitch, -1.2, 1.2);
  const aim = vAim.set(Math.sin(input.aimYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(input.aimYaw) * Math.cos(pitch));

  // Pelvis with gait bob and sway.
  const phase = input.gait * Math.PI * 2;
  const pelvisH = BODY.pelvis + (BODY.pelvisCrouch - BODY.pelvis) * crouch - Math.abs(Math.cos(phase)) * 0.035 * move;
  out.pelvis.copy(position).addScaledVector(UP, pelvisH).addScaledVector(R, Math.sin(phase) * 0.025 * move);

  // Spine leans forward when running, crouching and aiming down; hits push it.
  const lean = 0.06 + run * 0.28 + crouch * 0.32 - Math.min(0, pitch) * 0.25 + move * 0.05;
  out.spine.copy(UP).addScaledVector(Fu, lean).add(input.flinch).normalize();
  out.chest.copy(Fu).addScaledVector(out.spine, -Fu.dot(out.spine)).normalize();
  out.neck.copy(out.pelvis).addScaledVector(out.spine, BODY.torso);
  const sc = vSC.copy(out.pelvis).addScaledVector(out.spine, BODY.shoulderHeight);
  out.shoulder[0]?.copy(sc).addScaledVector(Ru, BODY.shoulderHalf);
  out.shoulder[1]?.copy(sc).addScaledVector(Ru, -BODY.shoulderHalf);

  // Head looks along the aim.
  out.head.copy(out.neck).addScaledVector(UP, BODY.headLift).addScaledVector(out.spine, 0.02);
  const headPitch = pitch * 0.75 * (1 - limp) - limp * 0.5;
  out.headQuat.setFromEuler(eulerObj.set(-headPitch, input.aimYaw * (1 - limp) + upperYaw * limp, 0, 'YXZ'));

  // Weapon: shouldered, low ready or at port arms.
  pAim.copy(sc).addScaledVector(Ru, 0.1).addScaledVector(UP, 0.07).addScaledVector(aim, 0.26);
  dReady.copy(Fu).multiplyScalar(Math.cos(0.6)).addScaledVector(UP, -Math.sin(0.6));
  pReady.copy(sc).addScaledVector(Ru, 0.12).addScaledVector(UP, -0.17).addScaledVector(Fu, 0.26);
  dRun.copy(Fu).multiplyScalar(0.3).addScaledVector(UP, 0.62).addScaledVector(Ru, -0.62).normalize();
  pRun.copy(sc).addScaledVector(Ru, 0.06).addScaledVector(UP, -0.14).addScaledVector(Fu, 0.22);
  const low = clamp(input.lowered, 0, 1);
  const wPos = v3.copy(pAim).lerp(pReady, low).lerp(pRun, run);
  vW.copy(aim).lerp(dReady, low).normalize().lerp(dRun, run).normalize();
  vW.addScaledVector(UP, input.recoil * 0.07).normalize();
  wPos.addScaledVector(vW, -input.recoil * 0.05);
  basisFromForward(vW, UP, out.weapon);
  out.weapon.setPosition(wPos);

  // Hands on the weapon (or hanging when limp).
  const handR = tHandR.set(0, -0.05, -0.02).applyMatrix4(out.weapon);
  const handL = tHandL.set(0, -0.035, LEFT_HAND_Z[input.weapon]).applyMatrix4(out.weapon);
  if (limp > 0) {
    handR.lerp(pivot.copy(out.shoulder[0] as Vector3).addScaledVector(out.spine, -0.5).addScaledVector(Fu, 0.08), limp);
    handL.lerp(pivot.copy(out.shoulder[1] as Vector3).addScaledVector(out.spine, -0.5).addScaledVector(Fu, 0.05), limp);
  }
  solveIk(out.shoulder[0] as Vector3, handR, BODY.upperArm, BODY.forearm, elbowPole(Ru, Fu, 0.55, -0.35, tPole), out.elbow[0] as Vector3, out.hand[0] as Vector3);
  solveIk(out.shoulder[1] as Vector3, handL, BODY.upperArm, BODY.forearm, elbowPole(Ru, Fu, -0.7, -0.05, tPole), out.elbow[1] as Vector3, out.hand[1] as Vector3);

  // Legs: gait cycle when moving, a kneeling stance when crouched.
  const step = 0.5 + 0.13 * Math.min(input.speed, 4.5);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const hip = out.hip[i] as Vector3;
    hip.copy(out.pelvis).addScaledVector(R, side * BODY.hipHalf).addScaledVector(UP, -0.04);
    const p = (input.gait + (i === 0 ? 0 : 0.5)) % 1;
    let fwd: number;
    let lift: number;
    if (p < 0.5) {
      fwd = (0.5 - p * 2) * step * 0.5;
      lift = 0;
    } else {
      const s = (p - 0.5) * 2;
      fwd = (-0.5 + s) * step * 0.5;
      lift = Math.sin(s * Math.PI) * (0.07 + 0.05 * run);
    }
    const idle = side > 0 ? 0.07 : -0.05;
    const kneel = side > 0 ? 0.3 : -0.34;
    const rest = idle + (kneel - idle) * crouch;
    const footFwd = rest + (fwd - rest) * move;
    const target = v3
      .copy(position)
      .addScaledVector(R, side * (0.11 + crouch * 0.04))
      .addScaledVector(F, footFwd)
      .addScaledVector(UP, BODY.ankle + lift * move);
    const pole = vX.copy(F).addScaledVector(R, side * 0.15);
    solveIk(hip, target, BODY.thigh, BODY.shin, pole, out.knee[i] as Vector3, out.ankle[i] as Vector3);
  }

  if (death > 0) applyFall(input, out, limp);

  out.muzzle.set(0, 0.035, MUZZLE_Z[input.weapon]).applyMatrix4(out.weapon);
  out.muzzleDir.set(0, 0, 1).transformDirection(out.weapon);
}

/** Elbow pole direction: down, sideways and back relative to the upper body. */
function elbowPole(Ru: Vector3, Fu: Vector3, side: number, back: number, out: Vector3): Vector3 {
  return out.set(0, -1, 0).addScaledVector(Ru, side).addScaledVector(Fu, back);
}


/** Topples the whole body around the feet towards `deathDir` and drops the weapon. */
function applyFall(input: PoseInput, out: Pose, limp: number): void {
  const t = input.death;
  const fall = smoothstep(0.12, 0.85, t);
  const bounce = t > 0.85 ? Math.sin(((t - 0.85) / 0.15) * Math.PI) * 0.06 : 0;
  const angle = fall * fall * (Math.PI / 2) * 0.93 - bounce;
  const axis = v1.crossVectors(UP, input.deathDir);
  if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
  axis.normalize();
  qFall.setFromAxisAngle(axis, angle);
  pivot.copy(input.position).addScaledVector(input.deathDir, 0.12);
  const lift = Math.sin(angle) * 0.1;
  const tr = (p: Vector3): void => {
    p.sub(pivot).applyQuaternion(qFall).add(pivot);
    p.y += lift;
  };
  tr(out.pelvis);
  tr(out.neck);
  tr(out.head);
  for (const arr of [out.shoulder, out.elbow, out.hand, out.hip, out.knee, out.ankle]) for (const p of arr) tr(p);
  out.spine.applyQuaternion(qFall);
  out.chest.applyQuaternion(qFall);
  out.headQuat.premultiply(qFall);
  out.forward.applyQuaternion(qFall);
  out.right.applyQuaternion(qFall);
  // The weapon drops to the ground beside the body.
  const drop = smoothstep(0.05, 0.6, t) * limp;
  mTmp.copy(out.weapon);
  const held = v2.setFromMatrixPosition(mTmp).sub(pivot).applyQuaternion(qFall).add(pivot);
  qTmp.setFromRotationMatrix(mTmp).premultiply(qFall);
  dropPos.copy(input.position).addScaledVector(input.deathDir, 0.55).addScaledVector(out.right, 0.45);
  dropPos.y = input.position.y + 0.05;
  qDrop.setFromAxisAngle(UP, input.yaw + 1.3).multiply(qSide);
  qTmp.slerp(qDrop, drop);
  held.lerp(dropPos, drop);
  out.weapon.compose(held, qTmp, v3.set(1, 1, 1));
}
