import { Euler, Group, Vector3 } from 'three';
import type { BuiltWeapon } from './types';
import { type Kit, marker, type PPt, rect } from './ViewKit';

/**
 * US first-person weapons: M16A1, M1911A1, M60, Ithaca 37, M79 and the M26 hand grenade. Side
 * profiles are extruded and rounded, barrels and fittings are turned, small parts are rounded boxes.
 */

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Trigger blade hanging from y0 at z. */
function trigger(kit: Kit, root: Group, z: number, y0: number, mat: 'steel' | 'blued' = 'steel'): void {
  kit.profile(
    root,
    mat,
    [
      [z + 0.004, y0],
      [z + 0.006, y0 - 0.01],
      [z + 0.003, y0 - 0.02],
      [z - 0.003, y0 - 0.027],
      [z - 0.005, y0 - 0.026],
      [z - 0.002, y0 - 0.018],
      [z - 0.001, y0 - 0.008],
      [z - 0.003, y0],
    ],
    0.005,
    { round: 1, bevel: 0.0008 },
  );
}

/** Trigger guard loop: outer outline and the hole inset by `t`. */
function guard(kit: Kit, root: Group, mat: 'steel' | 'blued' | 'alu', zf: number, zr: number, top: number, bottom: number, t: number, width: number): void {
  const outer: PPt[] = [
    [zr, top, 1],
    [zr, bottom + 0.008],
    [zr - 0.007, bottom],
    [zf + 0.007, bottom],
    [zf, bottom + 0.008],
    [zf, top, 1],
  ];
  const hole: PPt[] = [
    [zr - t, top - 0.002],
    [zr - t, bottom + t + 0.005],
    [zr - t - 0.005, bottom + t],
    [zf + t + 0.005, bottom + t],
    [zf + t, bottom + t + 0.005],
    [zf + t, top - 0.002],
  ];
  kit.profile(root, mat, outer, width, { holes: [hole], round: 1, bevel: 0.0015 });
}

/** A loaded cartridge lying along Z (case base at z0, bullet forwards). */
export function cartridge(kit: Kit, t: Group, x: number, y: number, z0: number, r: number, caseLen: number, bulletLen: number, bullet: 'copper' | 'brass' = 'copper'): void {
  kit.lathe(t, 'brass', [0, z0, r * 1.02, z0, r * 1.02, z0 - 0.002, r * 0.86, z0 - 0.0028, r, z0 - 0.004, r, z0 - caseLen * 0.8, r * 0.72, z0 - caseLen * 0.9, r * 0.72, z0 - caseLen], x, y, 10);
  kit.lathe(t, bullet, [r * 0.7, z0 - caseLen, r * 0.7, z0 - caseLen - bulletLen * 0.35, r * 0.45, z0 - caseLen - bulletLen * 0.8, 0, z0 - caseLen - bulletLen], x, y, 10);
}

// ------------------------------------------------------------------------------------- M16A1

export function m16(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.045;
  // Upper receiver.
  kit.profile(root, 'alu', [[0.1, 0.022, 1], [-0.155, 0.022, 1], [-0.155, 0.064], [-0.149, 0.072], [0.088, 0.072], [0.1, 0.063]], 0.033, { bevel: 0.0025 });
  // Carry handle with its window, rear sight housing on top.
  kit.profile(
    root,
    'alu',
    [[0.074, 0.071, 1], [-0.122, 0.071, 1], [-0.118, 0.088], [-0.108, 0.1], [-0.095, 0.1045], [0.064, 0.1045], [0.074, 0.098]],
    0.022,
    { holes: [rect(-0.088, 0.077, 0.004, 0.094)], round: 1, bevel: 0.002 },
  );
  // Rear sight: protective ears, L-shaped flip aperture (the sight line runs through the ring).
  for (const s of [1, -1]) kit.rbox(root, 'alu', 0.0035, 0.016, 0.017, 0.0012, 0.0105 * s, 0.111, 0.04);
  kit.box(root, 'alu', 0.012, 0.006, 0.0025, 0, 0.1055, 0.04);
  kit.aperture(root, 'steel', 0.0078, 0.0045, 0.0025, 0, 0.112, 0.04);
  kit.cylX(root, 'alu', 0.0068, 0.006, 0.0142, 0.096, 0.048, 16);
  kit.cylX(root, 'steel', 0.0035, 0.0062, 0.0174, 0.096, 0.048, 10);
  // Charging handle (T) under the rear sight.
  kit.rbox(root, 'alu', 0.046, 0.009, 0.014, 0.003, 0, 0.068, 0.097);
  kit.rbox(root, 'alu', 0.006, 0.006, 0.01, 0.002, -0.02, 0.073, 0.094);
  // Forward assist on the right.
  kit.cyl(root, 'alu', 0.0085, 0.0085, 0.04, 0.02, 0.058, 0.052, 14, false, 0, 0.35, 0);
  kit.cyl(root, 'alu', 0.0068, 0.0068, 0.012, 0.0275, 0.058, 0.075, 14, false, 0, 0.35, 0);
  // Ejection port with the dust cover hanging open, brass deflector behind it.
  kit.box(root, 'dark', 0.002, 0.017, 0.058, 0.0162, 0.047, -0.038);
  kit.box(root, 'alu', 0.0016, 0.016, 0.062, 0.0205, 0.031, -0.038, 0, 0, -0.55);
  kit.cyl(root, 'steel', 0.0016, 0.0016, 0.066, 0.0172, 0.038, -0.038, 6);
  kit.rbox(root, 'alu', 0.009, 0.02, 0.02, 0.003, 0.0185, 0.052, 0.031);
  // Lower receiver with the flared magazine well.
  kit.profile(
    root,
    'alu',
    [[0.1, 0.022, 1], [-0.152, 0.022, 1], [-0.161, 0.014], [-0.156, 0.004], [-0.098, 0.002], [-0.098, -0.03], [-0.103, -0.04, 1], [-0.022, -0.04, 1], [-0.019, -0.028], [-0.017, -0.004], [0.032, -0.006], [0.07, -0.006], [0.1, 0.004, 1]],
    0.03,
    { bevel: 0.002 },
  );
  kit.rbox(root, 'alu', 0.034, 0.007, 0.086, 0.0025, 0, -0.037, -0.0605);
  // Magazine release (right), bolt catch (left), selector (left), takedown pins.
  kit.cylX(root, 'alu', 0.0068, 0.004, 0.0165, 0.006, -0.012, 16);
  kit.cylX(root, 'steel', 0.0048, 0.0062, 0.018, 0.006, -0.012, 12);
  kit.rbox(root, 'alu', 0.004, 0.02, 0.012, 0.0015, -0.0165, 0.012, -0.006);
  kit.rbox(root, 'steel', 0.003, 0.006, 0.022, 0.0015, -0.0165, 0.01, 0.047, -0.3, 0, 0);
  for (const z of [-0.148, 0.088]) kit.cylX(root, 'steel', 0.0034, 0.0315, 0, 0.012, z, 10);
  // Trigger guard and trigger.
  guard(kit, root, 'alu', -0.022, 0.034, -0.006, -0.042, 0.005, 0.012);
  trigger(kit, root, 0.002, -0.006);
  // A1 pistol grip with a finger swell.
  kit.profile(
    root,
    'plastic',
    [[0.03, -0.005, 1], [0.072, -0.005, 1], [0.078, -0.02], [0.1, -0.095], [0.098, -0.104], [0.064, -0.106], [0.056, -0.098], [0.046, -0.07], [0.04, -0.058], [0.043, -0.048], [0.036, -0.032]],
    0.028,
    { round: 2, bevel: 0.004 },
  );
  // Fixed stock, narrower at the receiver, aluminium butt plate and sling swivel.
  kit.profile(
    root,
    'plastic',
    [[0.1, 0.066, 1], [0.33, 0.066], [0.336, 0.062, 1], [0.336, -0.082, 1], [0.326, -0.086], [0.24, -0.052], [0.15, -0.016], [0.1, 0.004, 1]],
    0.04,
    { bevel: 0.006, taper: (z) => 0.82 + 0.18 * clamp01((z - 0.1) / 0.2) },
  );
  kit.profile(root, 'alu', [[0.336, 0.066], [0.348, 0.066], [0.35, 0.06], [0.35, -0.082], [0.346, -0.088], [0.336, -0.086]], 0.042, { round: 1, bevel: 0.003 });
  kit.torus(root, 'steel', 0.011, 0.0022, 0, -0.08, 0.3, 0, Math.PI / 2, 0);
  // Barrel nut and delta ring, ribbed triangular handguard, cap.
  kit.lathe(root, 'steel', [0.026, -0.155, 0.034, -0.161, 0.0355, -0.168, 0.0355, -0.18, 0.031, -0.187, 0.02, -0.188], 0, B, 28);
  kit.lathe(root, 'plastic', [0.016, -0.184, 0.0292, -0.186, 0.031, -0.2, 0.031, -0.43, 0.029, -0.444, 0.016, -0.447], 0, B, 72, { lobes: [3, 0.06, 0], ribs: [18, 0.022] });
  kit.lathe(root, 'steel', [0.016, -0.443, 0.0245, -0.446, 0.025, -0.458, 0.013, -0.462], 0, B, 24);
  // Barrel.
  kit.lathe(root, 'steel', [0, -0.186, 0.0088, -0.187, 0.0088, -0.47, 0.0078, -0.49, 0.0078, -0.72, 0, -0.721], 0, B, 16);
  // Front sight base: tower with ears, post (top at the sight line y = 0.112), bayonet lug, swivel.
  kit.profile(root, 'steel', [[-0.486, 0.03, 1], [-0.486, 0.058], [-0.499, 0.094, 1], [-0.517, 0.094, 1], [-0.522, 0.062], [-0.534, 0.054], [-0.534, 0.03, 1]], 0.021, { bevel: 0.002 });
  kit.lathe(root, 'steel', [0.0118, -0.485, 0.0128, -0.487, 0.0128, -0.533, 0.0118, -0.535], 0, B, 20);
  for (const s of [1, -1]) kit.rbox(root, 'steel', 0.0035, 0.026, 0.014, 0.001, 0.0095 * s, 0.104, -0.508);
  kit.box(root, 'steel', 0.0032, 0.02, 0.0032, 0, 0.102, -0.508);
  kit.cyl(root, 'steel', 0.0045, 0.0045, 0.006, 0, 0.094, -0.508, 12, true);
  kit.rbox(root, 'steel', 0.009, 0.016, 0.03, 0.003, 0, 0.021, -0.52);
  kit.torus(root, 'steel', 0.009, 0.0018, 0, 0.006, -0.5, 0, Math.PI / 2, 0);
  // Bird cage flash hider: rings, six prongs, dark interior.
  kit.lathe(root, 'steel', [0.0085, -0.72, 0.0106, -0.722, 0.0106, -0.735, 0.0085, -0.736], 0, B, 18);
  kit.lathe(root, 'steel', [0.0085, -0.766, 0.0108, -0.768, 0.0108, -0.776, 0.0085, -0.777], 0, B, 18);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    kit.box(root, 'steel', 0.0035, 0.0022, 0.034, Math.cos(a) * 0.0097, B + Math.sin(a) * 0.0097, -0.751, 0, 0, a + Math.PI / 2);
  }
  kit.cyl(root, 'dark', 0.0078, 0.0078, 0.048, 0, B, -0.75, 12);
  // 20-round aluminium magazine.
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  kit.profile(mag, 'alu', [[-0.091, -0.002, 1], [-0.027, -0.002, 1], [-0.024, -0.15], [-0.023, -0.152], [-0.092, -0.152], [-0.092, -0.15]], 0.024, { bevel: 0.0015 });
  kit.rbox(mag, 'alu', 0.0255, 0.11, 0.032, 0.002, 0, -0.072, -0.059);
  kit.rbox(mag, 'alu', 0.027, 0.007, 0.076, 0.002, 0, -0.155, -0.0585);
  cartridge(kit, mag, 0.003, 0.0035, -0.027, 0.0048, 0.044, 0.019);
  return {
    parts: { mag },
    muzzle: marker(root, 0, B, -0.78, 'muzzle'),
    eject: marker(root, 0.02, 0.05, -0.035, 'eject'),
    sight: marker(root, 0, 0.112, 0.04, 'sight'),
    hipPosition: new Vector3(0.105, -0.13, -0.25),
    hipRotation: new Euler(0.02, 0.045, 0.02),
    eyeRelief: 0.095,
    reload: 'mag',
    mag: { bottom: -0.158, z: -0.058, drop: 0.22 },
  };
}

// ------------------------------------------------------------------------------------ M1911A1

export function m1911(kit: Kit, root: Group): BuiltWeapon {
  const slide = new Group();
  slide.name = 'slide';
  root.add(slide);
  kit.profile(slide, 'steel', [[0.036, 0.046, 1], [0.036, 0.074], [0.031, 0.079], [-0.158, 0.079], [-0.165, 0.074], [-0.165, 0.046, 1]], 0.0235, { bevel: 0.003 });
  // Rear grasping grooves, ejection port, sights (tops on the sight line y = 0.0845).
  for (let i = 0; i < 9; i++) kit.box(slide, 'dark', 0.0242, 0.022, 0.0012, 0, 0.06, 0.03 - i * 0.0034);
  kit.box(slide, 'dark', 0.002, 0.011, 0.034, 0.011, 0.068, -0.03);
  for (const s of [1, -1]) kit.rbox(slide, 'steel', 0.0075, 0.006, 0.008, 0.001, 0.0055 * s, 0.0815, 0.022);
  kit.profile(slide, 'steel', [[-0.148, 0.078], [-0.149, 0.0845], [-0.153, 0.0845], [-0.157, 0.078]], 0.003, { bevel: 0.0005 });
  // Barrel bushing with the muzzle and the recoil spring plug below it.
  kit.lathe(slide, 'steel', [0.0098, -0.161, 0.0098, -0.169, 0.007, -0.17, 0, -0.17], 0, 0.06, 18);
  kit.cyl(slide, 'dark', 0.0058, 0.0058, 0.001, 0, 0.06, -0.1702, 12);
  kit.cyl(slide, 'steel', 0.0062, 0.0062, 0.004, 0, 0.051, -0.166, 12);
  // Frame: dust cover, trigger guard, grip with the beavertail and arched mainspring housing.
  kit.profile(
    root,
    'steel',
    [[0.046, 0.046, 1], [-0.12, 0.046, 1], [-0.124, 0.04], [-0.118, 0.033], [-0.03, 0.03], [-0.004, 0.016], [0.004, 0.0], [0.026, -0.086], [0.028, -0.092, 1], [0.07, -0.092, 1], [0.072, -0.086], [0.058, -0.02], [0.05, 0.018], [0.06, 0.03], [0.064, 0.038], [0.058, 0.044]],
    0.022,
    { bevel: 0.002 },
  );
  guard(kit, root, 'steel', -0.046, -0.002, 0.03, -0.012, 0.005, 0.011);
  kit.rbox(root, 'steel', 0.006, 0.016, 0.005, 0.002, 0, 0.014, -0.018);
  // Checkered brown grip panels and their screws.
  kit.profile(root, 'bakelite', [[0.012, -0.004], [0.05, -0.004], [0.064, -0.08], [0.032, -0.084]], 0.03, { round: 2, bevel: 0.003 });
  for (const [z, y] of [[0.022, -0.016], [0.046, -0.07]] as const) kit.cylX(root, 'steel', 0.0028, 0.031, 0, y, z, 10);
  // Hammer, thumb safety and slide stop.
  kit.profile(root, 'steel', [[0.044, 0.05], [0.05, 0.072], [0.056, 0.077], [0.061, 0.073], [0.054, 0.052]], 0.008, { round: 1, bevel: 0.001 });
  kit.rbox(root, 'steel', 0.004, 0.008, 0.02, 0.0015, -0.0125, 0.047, 0.038);
  kit.rbox(root, 'steel', 0.004, 0.009, 0.032, 0.0015, -0.0122, 0.041, -0.046);
  kit.cylX(root, 'steel', 0.003, 0.024, 0, 0.041, -0.06, 10);
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  kit.rbox(mag, 'blued', 0.018, 0.09, 0.03, 0.001, 0, -0.048, 0.036, -0.26, 0, 0);
  kit.rbox(mag, 'blued', 0.022, 0.008, 0.034, 0.002, 0, -0.096, 0.049, -0.26, 0, 0);
  return {
    parts: { mag, slide },
    muzzle: marker(root, 0, 0.06, -0.172, 'muzzle'),
    eject: marker(root, 0.014, 0.07, -0.03, 'eject'),
    sight: marker(root, 0, 0.0845, 0.025, 'sight'),
    hipPosition: new Vector3(0.08, -0.12, -0.33),
    hipRotation: new Euler(0.03, 0.05, 0.03),
    eyeRelief: 0.3,
    reload: 'mag',
    mag: { bottom: -0.1, z: 0.045, drop: 0.16 },
    boltTravel: 0.032,
  };
}

// ---------------------------------------------------------------------------------------- M60

export function m60(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.035;
  // Stamped receiver with rivets.
  kit.profile(root, 'steel', [[0.07, -0.008, 1], [0.07, 0.06], [0.062, 0.068], [-0.25, 0.068, 1], [-0.262, 0.058], [-0.262, -0.008, 1]], 0.056, { bevel: 0.003 });
  for (const z of [-0.24, -0.15, -0.06, 0.03]) for (const y of [0.002, 0.052]) for (const s of [1, -1]) kit.sphere(root, 'steel', 0.0028, 0.028 * s, y, z, 0.5, 1, 1, 8, 6);
  kit.box(root, 'dark', 0.004, 0.014, 0.05, -0.0275, 0.058, -0.12);
  // Feed cover, hinged at its front.
  const cover = new Group();
  cover.name = 'cover';
  cover.position.set(0, 0.068, -0.19);
  root.add(cover);
  kit.profile(cover, 'steel', [[0.0, 0.0, 1], [0.172, 0.0, 1], [0.172, 0.01], [0.16, 0.02], [0.012, 0.02], [0.0, 0.012]], 0.058, { bevel: 0.002 });
  for (const z of [0.04, 0.08, 0.12]) kit.rbox(cover, 'steel', 0.048, 0.004, 0.012, 0.0015, 0, 0.021, z);
  kit.rbox(cover, 'steel', 0.03, 0.01, 0.012, 0.003, 0, 0.016, 0.167);
  // Rear sight: base, ears and aperture (sight line y = 0.112).
  kit.rbox(root, 'steel', 0.03, 0.024, 0.034, 0.004, 0, 0.078, 0.035);
  for (const s of [1, -1]) kit.rbox(root, 'steel', 0.004, 0.032, 0.008, 0.0012, 0.0088 * s, 0.104, 0.036);
  kit.aperture(root, 'steel', 0.0072, 0.0042, 0.0025, 0, 0.112, 0.035);
  kit.cylX(root, 'steel', 0.007, 0.008, 0.019, 0.082, 0.035, 14);
  // Pistol grip, trigger guard, trigger.
  kit.profile(root, 'plastic', [[0.0, -0.008, 1], [0.04, -0.008, 1], [0.048, -0.03], [0.072, -0.105], [0.068, -0.112], [0.034, -0.112], [0.028, -0.104], [0.012, -0.05], [0.006, -0.03]], 0.03, { round: 2, bevel: 0.004 });
  guard(kit, root, 'steel', -0.056, 0.004, -0.008, -0.048, 0.006, 0.014);
  trigger(kit, root, -0.024, -0.008);
  // Stock, butt plate.
  kit.profile(root, 'plastic', [[0.07, 0.058, 1], [0.34, 0.05], [0.35, 0.044, 1], [0.35, -0.075, 1], [0.336, -0.08], [0.2, -0.045], [0.07, -0.006, 1]], 0.048, {
    bevel: 0.007,
    taper: (z) => 0.85 + 0.15 * clamp01((z - 0.07) / 0.2),
  });
  kit.profile(root, 'steel', [[0.35, 0.05], [0.362, 0.05], [0.364, 0.044], [0.364, -0.076], [0.36, -0.082], [0.35, -0.08]], 0.05, { round: 1, bevel: 0.003 });
  // Barrel, gas cylinder, forearm with cooling slots.
  kit.lathe(root, 'steel', [0, -0.26, 0.0128, -0.261, 0.0128, -0.85, 0, -0.851], 0, B, 16);
  kit.lathe(root, 'steel', [0, -0.26, 0.012, -0.262, 0.012, -0.56, 0, -0.562], 0, 0.005, 14);
  kit.rbox(root, 'steel', 0.03, 0.05, 0.03, 0.005, 0, 0.022, -0.575);
  kit.profile(root, 'plastic', [[-0.262, -0.03, 1], [-0.262, 0.05, 1], [-0.43, 0.048], [-0.442, 0.03], [-0.442, -0.02], [-0.43, -0.03]], 0.066, { round: 1, bevel: 0.008 });
  for (let i = 0; i < 6; i++) kit.box(root, 'dark', 0.0668, 0.042, 0.005, 0, 0.012, -0.3 - i * 0.022);
  // Carrying handle folded down on the left of the barrel.
  kit.profile(root, 'steel', [[-0.47, 0.03], [-0.47, 0.07], [-0.48, 0.078], [-0.59, 0.078], [-0.6, 0.07], [-0.6, 0.03]], 0.008, {
    x: -0.03,
    holes: [rect(-0.588, 0.038, -0.482, 0.068)],
    round: 1,
    bevel: 0.002,
  });
  // Front sight blade (top at y = 0.112), conical flash hider, folded bipod.
  kit.profile(root, 'steel', [[-0.788, 0.044], [-0.792, 0.112], [-0.8, 0.112], [-0.806, 0.044]], 0.006, { bevel: 0.001 });
  kit.lathe(root, 'steel', [0.0128, -0.784, 0.016, -0.786, 0.016, -0.808, 0.0128, -0.81], 0, B, 18);
  kit.lathe(root, 'steel', [0, -0.85, 0.0135, -0.851, 0.0172, -0.932, 0.0176, -0.94, 0.012, -0.94, 0.009, -0.89, 0, -0.889], 0, B, 20);
  for (const s of [1, -1]) kit.lathe(root, 'steel', [0, -0.55, 0.0058, -0.552, 0.0058, -0.83, 0, -0.832], 0.013 * s, -0.004, 8);
  kit.rbox(root, 'steel', 0.04, 0.024, 0.03, 0.005, 0, 0.008, -0.835);
  // Belt hanging from the feed tray: rounds lie along the barrel, links follow a sagging curve.
  const belt = new Group();
  belt.name = 'belt';
  root.add(belt);
  const p = new Vector3(-0.032, 0.062, -0.12);
  let a = 0;
  for (let i = 0; i < 14; i++) {
    cartridge(kit, belt, p.x, p.y, -0.084, 0.0059, 0.051, 0.021);
    kit.rbox(belt, 'steel', 0.011, 0.013, 0.018, 0.003, p.x, p.y, -0.096, 0, 0, -a);
    a = Math.min(1.45, a + (i > 1 ? 0.2 : 0.02));
    p.x -= Math.cos(a) * 0.0122;
    p.y -= Math.sin(a) * 0.0122;
  }
  return {
    parts: { cover, belt },
    muzzle: marker(root, 0, B, -0.94, 'muzzle'),
    eject: marker(root, 0.032, 0.03, -0.1, 'eject'),
    sight: marker(root, 0, 0.112, 0.035, 'sight'),
    hipPosition: new Vector3(0.115, -0.155, -0.26),
    hipRotation: new Euler(0.03, 0.04, 0.03),
    eyeRelief: 0.12,
    reload: 'belt',
  };
}

// ----------------------------------------------------------------------------------- Ithaca 37

export function ithaca(kit: Kit, root: Group): BuiltWeapon {
  // Rounded receiver with the bottom ejection / loading port.
  kit.profile(root, 'blued', [[0.042, 0.046], [0.03, 0.053], [-0.158, 0.053], [-0.165, 0.046], [-0.165, -0.004, 1], [-0.125, -0.012], [0.03, -0.012], [0.042, -0.002]], 0.04, { round: 1, bevel: 0.007 });
  kit.box(root, 'dark', 0.026, 0.002, 0.09, 0, -0.0118, -0.075);
  guard(kit, root, 'blued', -0.032, 0.03, -0.01, -0.044, 0.005, 0.012);
  trigger(kit, root, 0.0, -0.01, 'blued');
  // Barrel, magazine tube with its cap, barrel band, brass bead.
  kit.lathe(root, 'blued', [0, -0.158, 0.0125, -0.16, 0.0125, -0.2, 0.0118, -0.25, 0.0118, -0.66, 0, -0.661], 0, 0.04, 18);
  kit.cyl(root, 'dark', 0.0092, 0.0092, 0.001, 0, 0.04, -0.6612, 14);
  kit.lathe(root, 'blued', [0, -0.16, 0.011, -0.161, 0.011, -0.552, 0.0118, -0.554, 0.0118, -0.566, 0.006, -0.569, 0, -0.569], 0, 0.012, 16);
  kit.rbox(root, 'blued', 0.012, 0.032, 0.014, 0.004, 0, 0.026, -0.545);
  kit.cyl(root, 'blued', 0.002, 0.002, 0.004, 0, 0.0525, -0.645, 8, true);
  kit.sphere(root, 'brass', 0.0026, 0, 0.0545, -0.645, 1, 1, 1, 10, 8);
  // Walnut stock with a gentle drop and a ribbed recoil pad.
  kit.profile(
    root,
    'wood',
    [[0.042, 0.046, 1], [0.065, 0.034], [0.1, 0.024], [0.2, 0.014], [0.345, 0.006, 1], [0.345, -0.102, 1], [0.25, -0.075], [0.12, -0.042], [0.085, -0.038], [0.06, -0.03], [0.042, -0.006, 1]],
    0.042,
    { round: 1, bevel: 0.007, taper: (z) => 0.8 + 0.2 * clamp01((z - 0.04) / 0.16) },
  );
  kit.profile(root, 'rubber', [[0.345, 0.006], [0.36, 0.006], [0.362, -0.002], [0.362, -0.1], [0.358, -0.106], [0.345, -0.102]], 0.044, { round: 1, bevel: 0.004 });
  for (let i = 0; i < 6; i++) kit.box(root, 'dark', 0.0445, 0.002, 0.006, 0, -0.01 - i * 0.016, 0.359);
  // Ribbed "corn cob" pump.
  const pump = new Group();
  pump.name = 'pump';
  root.add(pump);
  const rz: number[] = [0.012, -0.226, 0.02, -0.228];
  for (let i = 0; i < 9; i++) {
    const z = -0.232 - i * 0.0145;
    rz.push(0.0238, z, 0.0238, z - 0.008, 0.021, z - 0.0095, 0.021, z - 0.0135);
  }
  rz.push(0.0238, -0.364, 0.0238, -0.37, 0.014, -0.373);
  kit.lathe(pump, 'wood', rz, 0, 0.012, 20, { scaleY: 1.06 });
  // Red shell used in the reload animation.
  const shell = new Group();
  shell.name = 'shell';
  shell.visible = false;
  root.add(shell);
  kit.lathe(shell, 'hull', [0, 0.021, 0.0102, 0.021, 0.0102, -0.027, 0.0085, -0.028, 0, -0.028], 0, 0, 14);
  kit.lathe(shell, 'brass', [0, 0.034, 0.0112, 0.034, 0.0112, 0.031, 0.0105, 0.03, 0.0105, 0.021, 0, 0.0205], 0, 0, 14);
  return {
    parts: { pump, shell },
    muzzle: marker(root, 0, 0.04, -0.665, 'muzzle'),
    eject: marker(root, 0, -0.012, -0.05, 'eject'),
    sight: marker(root, 0, 0.0545, 0.03, 'sight'),
    hipPosition: new Vector3(0.1, -0.12, -0.26),
    hipRotation: new Euler(0.03, 0.045, 0.02),
    eyeRelief: 0.2,
    reload: 'tube',
  };
}

// ---------------------------------------------------------------------------------------- M79

export function m79(kit: Kit, root: Group): BuiltWeapon {
  // Receiver, thumb latch, trigger guard.
  kit.profile(root, 'blued', [[0.03, -0.008, 1], [0.03, 0.04], [0.022, 0.052], [-0.05, 0.056, 1], [-0.05, -0.004, 1], [-0.04, -0.008]], 0.05, { round: 1, bevel: 0.004 });
  kit.rbox(root, 'blued', 0.014, 0.008, 0.032, 0.003, 0, 0.058, 0.004);
  kit.rbox(root, 'blued', 0.022, 0.004, 0.012, 0.0015, 0, 0.062, 0.016, 0.3, 0, 0);
  guard(kit, root, 'blued', -0.04, 0.03, -0.008, -0.044, 0.006, 0.012);
  trigger(kit, root, -0.004, -0.008, 'blued');
  // Walnut stock with a deep grip and a thick recoil pad.
  kit.profile(
    root,
    'wood',
    [[0.03, 0.046, 1], [0.11, 0.032], [0.32, 0.03], [0.33, 0.026, 1], [0.33, -0.1, 1], [0.24, -0.082], [0.13, -0.064], [0.085, -0.062], [0.05, -0.032], [0.03, -0.008, 1]],
    0.046,
    { round: 1, bevel: 0.008, taper: (z) => 0.82 + 0.18 * clamp01((z - 0.03) / 0.15) },
  );
  kit.profile(root, 'rubber', [[0.33, 0.03], [0.352, 0.03], [0.355, 0.02], [0.355, -0.1], [0.35, -0.106], [0.33, -0.1]], 0.05, { round: 1, bevel: 0.005 });
  kit.torus(root, 'steel', 0.01, 0.002, 0, -0.084, 0.24, 0, Math.PI / 2, 0);
  // Barrel assembly hinged at the front of the receiver.
  const barrel = new Group();
  barrel.name = 'barrel';
  barrel.position.set(0, 0.0, -0.05);
  root.add(barrel);
  kit.lathe(barrel, 'blued', [0.0205, 0.0, 0.0265, -0.001, 0.0265, -0.012, 0.0258, -0.02, 0.0258, -0.33, 0.0205, -0.331], 0, 0.03, 26);
  kit.lathe(barrel, 'dark', [0.0205, -0.33, 0.0205, -0.002], 0, 0.03, 20);
  // Wooden fore-end under the barrel.
  kit.profile(barrel, 'wood', [[-0.012, 0.004, 1], [-0.012, 0.03], [-0.03, 0.034], [-0.22, 0.034], [-0.236, 0.024], [-0.236, 0.004], [-0.22, -0.008], [-0.03, -0.008]], 0.052, { round: 1, bevel: 0.006 });
  // Front sight blade (top at y = 0.1) on its base.
  kit.rbox(barrel, 'blued', 0.012, 0.02, 0.03, 0.004, 0, 0.058, -0.31);
  kit.profile(barrel, 'blued', [[-0.304, 0.064], [-0.309, 0.1], [-0.315, 0.1], [-0.322, 0.064]], 0.004, { bevel: 0.0006 });
  // Folding leaf sight on top of the barrel.
  kit.rbox(barrel, 'blued', 0.032, 0.006, 0.03, 0.002, 0, 0.057, -0.06);
  const leaf = new Group();
  leaf.name = 'leaf';
  leaf.position.set(0, 0.057, -0.06);
  barrel.add(leaf);
  for (const s of [1, -1]) kit.rbox(leaf, 'blued', 0.003, 0.052, 0.004, 0.001, 0.0115 * s, 0.026, 0);
  kit.box(leaf, 'blued', 0.026, 0.004, 0.004, 0, 0.051, 0);
  kit.box(leaf, 'blued', 0.026, 0.004, 0.004, 0, 0.002, 0);
  for (let i = 0; i < 5; i++) kit.box(leaf, 'steel', 0.0012, 0.0008, 0.0042, 0.0125, 0.01 + i * 0.008, 0);
  // Aperture slider on the ladder (at the sight line).
  kit.box(leaf, 'blued', 0.02, 0.0025, 0.005, 0, 0.0372, 0);
  kit.aperture(leaf, 'blued', 0.0056, 0.0036, 0.002, 0, 0.043, 0);
  // Round used in the reload animation; lives in barrel space so it follows the opened breech.
  const shell = new Group();
  shell.name = 'shell';
  shell.visible = false;
  barrel.add(shell);
  kit.lathe(shell, 'brass', [0, 0.04, 0.0218, 0.04, 0.0218, 0.036, 0.0204, 0.035, 0.0204, -0.02, 0, -0.021], 0, 0, 20);
  kit.lathe(shell, 'od', [0.0198, -0.02, 0.0198, -0.03, 0.017, -0.043, 0.01, -0.052, 0.004, -0.055, 0, -0.0555], 0, 0, 20);
  return {
    parts: { barrel, leaf, shell },
    muzzle: marker(barrel, 0, 0.03, -0.34, 'muzzle'),
    eject: marker(root, 0, 0.03, -0.06, 'eject'),
    // The leaf sight aperture when raised lines up with the front blade top (y = 0.1).
    sight: marker(root, 0, 0.1, -0.11, 'sight'),
    hipPosition: new Vector3(0.105, -0.13, -0.26),
    hipRotation: new Euler(0.03, 0.04, 0.02),
    eyeRelief: 0.14,
    reload: 'break',
  };
}

// ---------------------------------------------------------------------------------------- M26

export function grenade(kit: Kit, root: Group): BuiltWeapon {
  const g = new Group();
  g.name = 'grenade';
  root.add(g);
  kit.latheY(g, 'od', [0, -0.04, 0.012, -0.039, 0.024, -0.03, 0.031, -0.012, 0.032, 0.0, 0.03, 0.016, 0.022, 0.03, 0.012, 0.036, 0, 0.037], 0, 0, 0, 24);
  kit.latheY(g, 'paint', [0.0312, 0.004, 0.0322, 0.004, 0.0322, 0.009, 0.0312, 0.009], 0, 0, 0, 24);
  kit.latheY(g, 'steel', [0, 0.033, 0.0112, 0.033, 0.0112, 0.049, 0.008, 0.054, 0, 0.054], 0, 0, 0, 16);
  // Spoon running down the side and the pull ring.
  kit.profile(g, 'steel', [[0.006, 0.054], [0.017, 0.051], [0.03, 0.032], [0.036, 0.004], [0.036, -0.02], [0.033, -0.024], [0.032, 0.0], [0.027, 0.028], [0.014, 0.047], [0.006, 0.049]], 0.012, { round: 1, bevel: 0.0008 });
  kit.torus(g, 'steel', 0.011, 0.0012, 0.019, 0.05, 0, 0, Math.PI / 2, 0);
  kit.cylX(g, 'steel', 0.0012, 0.012, 0.012, 0.05, 0, 6);
  return {
    parts: { grenade: g },
    muzzle: marker(root, 0, 0, -0.05, 'muzzle'),
    eject: marker(root, 0, 0, 0, 'eject'),
    sight: marker(root, 0, 0.05, 0, 'sight'),
    hipPosition: new Vector3(0.12, -0.13, -0.25),
    hipRotation: new Euler(0, 0, 0),
    eyeRelief: 0.2,
    reload: 'none',
  };
}
