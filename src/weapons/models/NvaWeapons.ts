import { Euler, Group, Vector3 } from 'three';
import type { BuiltWeapon } from './types';
import { cartridge } from './UsWeapons';
import { type Kit, marker, type PPt } from './ViewKit';

/**
 * North Vietnamese first-person weapons: AK-47 (Chinese Type 56), Type 54 pistol, RPD, SKS (Type 56
 * carbine), the B40 (RPG-2) launcher and the Type 67 stick grenade.
 */

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Outline of a band along a circular arc in profile space (curved magazines). */
function arcBand(cz: number, cy: number, r0: number, r1: number, a0: number, a1: number, n: number): PPt[] {
  const inner: PPt[] = [];
  const outer: PPt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    outer.push([cz + Math.cos(a) * r1, cy - Math.sin(a) * r1]);
    inner.push([cz + Math.cos(a) * r0, cy - Math.sin(a) * r0]);
  }
  return [...outer, ...inner.reverse()];
}

function guard(kit: Kit, root: Group, zf: number, zr: number, top: number, bottom: number, t: number, width: number): void {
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
  kit.profile(root, 'blued', outer, width, { holes: [hole], round: 1, bevel: 0.0015 });
}

function trigger(kit: Kit, root: Group, z: number, y0: number): void {
  kit.profile(
    root,
    'blued',
    [
      [z + 0.004, y0],
      [z + 0.006, y0 - 0.01],
      [z + 0.003, y0 - 0.02],
      [z - 0.003, y0 - 0.026],
      [z - 0.005, y0 - 0.025],
      [z - 0.002, y0 - 0.017],
      [z - 0.001, y0 - 0.008],
      [z - 0.003, y0],
    ],
    0.005,
    { round: 1, bevel: 0.0008 },
  );
}

// ------------------------------------------------------------------------------ AK-47 / Type 56

export function ak47(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.04;
  // Milled receiver, rounded top cover, ejection port.
  kit.profile(root, 'blued', [[0.1, 0.049, 1], [0.1, 0.0], [0.07, -0.004], [-0.03, -0.004], [-0.035, -0.012], [-0.098, -0.012], [-0.1, -0.004], [-0.15, -0.004, 1], [-0.15, 0.049, 1]], 0.03, { bevel: 0.002 });
  kit.profile(root, 'blued', [[0.112, 0.047, 1], [0.112, 0.058], [0.104, 0.066], [-0.12, 0.066], [-0.126, 0.058], [-0.126, 0.047, 1]], 0.0315, { round: 1, bevel: 0.007 });
  kit.box(root, 'dark', 0.002, 0.012, 0.05, 0.0151, 0.052, -0.062);
  // Lightening cut above the magazine (raised frame on both sides).
  for (const s of [1, -1]) {
    kit.box(root, 'blued', 0.001, 0.003, 0.05, 0.0152 * s, 0.03, -0.068);
    kit.box(root, 'blued', 0.001, 0.003, 0.05, 0.0152 * s, 0.006, -0.068);
  }
  // Charging handle slot and the reciprocating bolt carrier handle (right side).
  kit.box(root, 'dark', 0.002, 0.007, 0.08, 0.0152, 0.04, 0.028);
  const bolt = new Group();
  bolt.name = 'bolt';
  root.add(bolt);
  kit.rbox(bolt, 'steel', 0.012, 0.006, 0.008, 0.001, 0.02, 0.04, -0.008);
  kit.sphere(bolt, 'steel', 0.0068, 0.028, 0.04, -0.008, 1.1, 0.9, 1, 12, 8);
  // Long safety selector lever.
  kit.profile(root, 'blued', [[0.072, 0.052], [0.077, 0.061], [-0.045, 0.064], [-0.05, 0.06], [-0.04, 0.056]], 0.002, { x: 0.0163, round: 1, bevel: 0.0005 });
  // Magazine catch, trigger guard and trigger.
  kit.rbox(root, 'blued', 0.012, 0.018, 0.006, 0.002, 0, -0.022, -0.033);
  guard(kit, root, -0.035, 0.032, -0.004, -0.038, 0.005, 0.012);
  trigger(kit, root, 0.0, -0.004);
  // Wooden pistol grip and stock with the pronounced drop, steel butt plate.
  kit.profile(root, 'woodRed', [[0.03, -0.004, 1], [0.068, -0.004, 1], [0.074, -0.02], [0.104, -0.098], [0.1, -0.105], [0.07, -0.106], [0.064, -0.1], [0.036, -0.03]], 0.03, { round: 2, bevel: 0.004 });
  kit.profile(root, 'woodRed', [[0.1, 0.05, 1], [0.12, 0.05], [0.34, 0.022], [0.345, 0.016, 1], [0.345, -0.098, 1], [0.33, -0.101], [0.2, -0.05], [0.12, -0.012], [0.1, 0.0, 1]], 0.04, {
    round: 1,
    bevel: 0.006,
    taper: (z) => 0.8 + 0.2 * clamp01((z - 0.1) / 0.2),
  });
  kit.profile(root, 'blued', [[0.345, 0.022], [0.352, 0.022], [0.355, 0.016], [0.355, -0.1], [0.351, -0.105], [0.345, -0.101]], 0.042, { round: 1, bevel: 0.002 });
  kit.torus(root, 'blued', 0.008, 0.0016, -0.021, -0.02, 0.2, 0, 0, 0);
  // Rear sight block with the tangent leaf (notch at the sight line y = 0.092).
  kit.profile(root, 'blued', [[-0.148, 0.03, 1], [-0.148, 0.074], [-0.158, 0.08], [-0.205, 0.07], [-0.212, 0.06], [-0.212, 0.03, 1]], 0.03, { round: 1, bevel: 0.002 });
  kit.profile(root, 'blued', [[-0.158, 0.079], [-0.158, 0.092], [-0.166, 0.092], [-0.2, 0.081], [-0.2, 0.077]], 0.014, { bevel: 0.001 });
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.004, 0.006, 0.008, 0.001, 0.0045 * s, 0.093, -0.162);
  kit.rbox(root, 'blued', 0.018, 0.006, 0.012, 0.002, 0, 0.087, -0.185);
  // Gas tube with the upper handguard, lower handguard, retaining band.
  kit.lathe(root, 'blued', [0, -0.205, 0.0105, -0.206, 0.0105, -0.44, 0, -0.441], 0, 0.07, 14);
  kit.lathe(root, 'woodRed', [0.008, -0.21, 0.0145, -0.214, 0.0148, -0.36, 0.013, -0.368, 0.008, -0.37], 0, 0.07, 16, { scaleX: 1.15, scaleY: 0.85 });
  kit.profile(root, 'woodRed', [[-0.212, 0.012, 1], [-0.212, 0.058], [-0.218, 0.062], [-0.36, 0.062], [-0.37, 0.056], [-0.37, 0.018], [-0.36, 0.008], [-0.22, 0.008]], 0.05, { round: 1, bevel: 0.006 });
  kit.rbox(root, 'blued', 0.052, 0.058, 0.01, 0.004, 0, 0.036, -0.375);
  // Barrel, 45-degree gas block, cleaning rod, bayonet lug, front sight in its hood, muzzle nut.
  kit.lathe(root, 'blued', [0, -0.15, 0.0115, -0.151, 0.0115, -0.21, 0.0102, -0.22, 0.0098, -0.565, 0, -0.566], 0, B, 16);
  kit.profile(root, 'blued', [[-0.438, 0.028, 1], [-0.438, 0.084], [-0.452, 0.084], [-0.472, 0.058], [-0.472, 0.028, 1]], 0.024, { round: 1, bevel: 0.003 });
  kit.lathe(root, 'blued', [0, -0.37, 0.0028, -0.371, 0.0028, -0.556, 0, -0.557], 0, 0.021, 8);
  kit.rbox(root, 'blued', 0.012, 0.006, 0.01, 0.002, 0, 0.021, -0.558);
  kit.rbox(root, 'blued', 0.01, 0.014, 0.03, 0.003, 0, 0.019, -0.46);
  kit.profile(root, 'blued', [[-0.53, 0.028, 1], [-0.53, 0.07], [-0.538, 0.078], [-0.558, 0.078], [-0.565, 0.07], [-0.565, 0.028, 1]], 0.022, { round: 1, bevel: 0.002 });
  kit.aperture(root, 'blued', 0.0125, 0.0105, 0.012, 0, 0.09, -0.547);
  kit.box(root, 'blued', 0.0028, 0.016, 0.0028, 0, 0.084, -0.547);
  kit.lathe(root, 'blued', [0, -0.565, 0.0108, -0.566, 0.0108, -0.586, 0.0092, -0.59, 0, -0.59], 0, B, 16);
  kit.cyl(root, 'dark', 0.0045, 0.0045, 0.001, 0, B, -0.5902, 10);
  // Curved 30-round steel magazine with raised side panels.
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  const R = 0.35;
  const cz = -0.067 - R;
  const cy = -0.004;
  kit.profile(mag, 'blued', arcBand(cz, cy, R - 0.0315, R + 0.0315, 0, 0.57, 10), 0.029, { bevel: 0.0015 });
  kit.profile(mag, 'blued', arcBand(cz, cy, R - 0.022, R + 0.022, 0.07, 0.5, 8), 0.0305, { bevel: 0.001 });
  kit.profile(mag, 'blued', arcBand(cz, cy, R - 0.035, R + 0.035, 0.555, 0.585, 2), 0.032, { bevel: 0.0015 });
  cartridge(kit, mag, 0.003, -0.0005, -0.036, 0.0056, 0.039, 0.024);
  return {
    parts: { mag, bolt },
    muzzle: marker(root, 0, B, -0.6, 'muzzle'),
    eject: marker(root, 0.02, 0.055, -0.06, 'eject'),
    sight: marker(root, 0, 0.092, -0.164, 'sight'),
    hipPosition: new Vector3(0.105, -0.128, -0.25),
    hipRotation: new Euler(0.02, 0.045, 0.02),
    eyeRelief: 0.42,
    reload: 'mag',
    mag: { bottom: -0.205, z: -0.12, drop: 0.26 },
    boltTravel: 0.065,
  };
}

// -------------------------------------------------------------------------------- Type 54 (TT)

export function type54(kit: Kit, root: Group): BuiltWeapon {
  const slide = new Group();
  slide.name = 'slide';
  root.add(slide);
  kit.profile(slide, 'blued', [[0.03, 0.044, 1], [0.03, 0.069], [0.026, 0.072], [-0.15, 0.072], [-0.155, 0.068], [-0.155, 0.044, 1]], 0.022, { bevel: 0.0025 });
  // Alternating wide and narrow grooves, ejection port, sights (tops at y = 0.0795).
  for (let i = 0; i < 10; i++) kit.box(slide, 'dark', 0.0226, 0.021, i % 2 ? 0.0009 : 0.0016, 0, 0.057, 0.025 - i * 0.003);
  kit.box(slide, 'dark', 0.002, 0.01, 0.03, 0.0105, 0.064, -0.03);
  for (const s of [1, -1]) kit.rbox(slide, 'blued', 0.007, 0.0075, 0.007, 0.001, 0.005 * s, 0.0758, 0.02);
  kit.profile(slide, 'blued', [[-0.14, 0.071], [-0.141, 0.0795], [-0.146, 0.0795], [-0.15, 0.071]], 0.0028, { bevel: 0.0005 });
  kit.lathe(slide, 'blued', [0.0088, -0.152, 0.0088, -0.157, 0.006, -0.158, 0, -0.158], 0, 0.058, 16);
  kit.cyl(slide, 'dark', 0.004, 0.004, 0.001, 0, 0.058, -0.1582, 10);
  // Frame with a steeper grip, trigger guard, lanyard loop.
  kit.profile(
    root,
    'blued',
    [[0.04, 0.044, 1], [-0.115, 0.044, 1], [-0.118, 0.036], [-0.11, 0.03], [-0.03, 0.028], [-0.006, 0.014], [0.002, 0.0], [0.018, -0.08], [0.02, -0.086, 1], [0.06, -0.086, 1], [0.062, -0.08], [0.052, -0.01], [0.05, 0.02], [0.054, 0.034], [0.048, 0.042]],
    0.021,
    { bevel: 0.002 },
  );
  guard(kit, root, -0.044, -0.002, 0.028, -0.012, 0.005, 0.011);
  kit.rbox(root, 'blued', 0.006, 0.016, 0.005, 0.002, 0, 0.013, -0.018);
  kit.torus(root, 'blued', 0.006, 0.0014, 0, -0.092, 0.054, 0, Math.PI / 2, 0);
  // Brown grip panels with a round boss, hammer, slide stop.
  kit.profile(root, 'bakelite', [[0.008, -0.004], [0.046, -0.004], [0.056, -0.076], [0.026, -0.078]], 0.029, { round: 2, bevel: 0.003 });
  kit.cylX(root, 'bakelite', 0.009, 0.0305, 0, -0.03, 0.033, 18);
  kit.profile(root, 'blued', [[0.04, 0.048], [0.044, 0.066], [0.05, 0.07], [0.054, 0.066], [0.05, 0.05]], 0.008, { round: 1, bevel: 0.001 });
  kit.rbox(root, 'blued', 0.004, 0.008, 0.03, 0.0015, -0.0118, 0.04, -0.045);
  const mag = new Group();
  mag.name = 'mag';
  root.add(mag);
  kit.rbox(mag, 'blued', 0.017, 0.085, 0.028, 0.001, 0, -0.045, 0.03, -0.18, 0, 0);
  kit.rbox(mag, 'blued', 0.02, 0.007, 0.032, 0.002, 0, -0.09, 0.04, -0.18, 0, 0);
  return {
    parts: { mag, slide },
    muzzle: marker(root, 0, 0.058, -0.16, 'muzzle'),
    eject: marker(root, 0.013, 0.066, -0.03, 'eject'),
    sight: marker(root, 0, 0.0795, 0.02, 'sight'),
    hipPosition: new Vector3(0.08, -0.12, -0.33),
    hipRotation: new Euler(0.03, 0.05, 0.03),
    eyeRelief: 0.3,
    reload: 'mag',
    mag: { bottom: -0.094, z: 0.04, drop: 0.16 },
    boltTravel: 0.03,
  };
}

// ---------------------------------------------------------------------------------------- RPD

export function rpd(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.035;
  kit.profile(root, 'blued', [[0.07, -0.005, 1], [0.07, 0.052], [0.062, 0.06], [-0.2, 0.06, 1], [-0.21, 0.05], [-0.21, -0.005, 1]], 0.05, { bevel: 0.003 });
  kit.rbox(root, 'blued', 0.016, 0.012, 0.03, 0.004, 0.03, 0.028, -0.12);
  kit.rbox(root, 'blued', 0.016, 0.006, 0.01, 0.002, 0.04, 0.028, -0.108);
  // Feed cover hinged at its front.
  const cover = new Group();
  cover.name = 'cover';
  cover.position.set(0, 0.06, -0.15);
  root.add(cover);
  kit.profile(cover, 'blued', [[0, 0, 1], [0.205, 0, 1], [0.205, 0.012], [0.195, 0.02], [0.012, 0.02], [0, 0.01]], 0.052, { bevel: 0.002 });
  kit.rbox(cover, 'blued', 0.026, 0.01, 0.012, 0.003, 0, 0.016, 0.2);
  // Rear sight on the front of the receiver (notch at the sight line y = 0.098).
  kit.rbox(root, 'blued', 0.03, 0.016, 0.05, 0.004, 0, 0.068, -0.185);
  kit.profile(root, 'blued', [[-0.162, 0.074], [-0.162, 0.098], [-0.17, 0.098], [-0.205, 0.08], [-0.205, 0.074]], 0.014, { bevel: 0.001 });
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.004, 0.006, 0.008, 0.001, 0.0045 * s, 0.099, -0.166);
  // Pistol grip, trigger guard, stock with a long wrist.
  kit.profile(root, 'woodRed', [[0.0, -0.005, 1], [0.04, -0.005, 1], [0.048, -0.03], [0.072, -0.105], [0.068, -0.112], [0.034, -0.112], [0.028, -0.104], [0.012, -0.05], [0.006, -0.03]], 0.03, { round: 2, bevel: 0.004 });
  guard(kit, root, -0.056, 0.004, -0.005, -0.046, 0.006, 0.013);
  trigger(kit, root, -0.024, -0.005);
  kit.profile(root, 'woodRed', [[0.07, 0.052, 1], [0.13, 0.04], [0.34, 0.03], [0.346, 0.024, 1], [0.346, -0.1, 1], [0.33, -0.104], [0.22, -0.07], [0.12, -0.04], [0.07, -0.005, 1]], 0.044, {
    round: 1,
    bevel: 0.007,
    taper: (z) => 0.8 + 0.2 * clamp01((z - 0.07) / 0.2),
  });
  kit.profile(root, 'blued', [[0.346, 0.03], [0.354, 0.03], [0.356, 0.024], [0.356, -0.1], [0.352, -0.106], [0.346, -0.104]], 0.046, { round: 1, bevel: 0.002 });
  // Heavy barrel, gas cylinder with a wooden handguard, folded bipod, hooded front post.
  kit.lathe(root, 'blued', [0, -0.21, 0.0145, -0.211, 0.0145, -0.3, 0.0135, -0.32, 0.0135, -0.88, 0, -0.881], 0, B, 16);
  kit.lathe(root, 'blued', [0, -0.21, 0.0105, -0.212, 0.0105, -0.55, 0, -0.552], 0, 0.006, 14);
  kit.rbox(root, 'blued', 0.026, 0.05, 0.03, 0.005, 0, 0.02, -0.565);
  kit.profile(root, 'woodRed', [[-0.215, -0.016, 1], [-0.215, 0.03, 1], [-0.355, 0.028], [-0.362, 0.016], [-0.362, -0.008], [-0.35, -0.016]], 0.054, { round: 1, bevel: 0.006 });
  for (const s of [1, -1]) kit.lathe(root, 'blued', [0, -0.6, 0.0055, -0.602, 0.0055, -0.84, 0, -0.842], 0.015 * s, 0.004, 8);
  kit.rbox(root, 'blued', 0.042, 0.03, 0.026, 0.005, 0, 0.018, -0.845);
  kit.lathe(root, 'blued', [0.0135, -0.858, 0.017, -0.86, 0.017, -0.876, 0.0135, -0.878], 0, B, 18);
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.003, 0.06, 0.012, 0.001, 0.0095 * s, 0.075, -0.867);
  kit.box(root, 'blued', 0.003, 0.05, 0.003, 0, 0.073, -0.867);
  kit.lathe(root, 'blued', [0, -0.878, 0.0112, -0.879, 0.0112, -0.898, 0.0095, -0.9, 0, -0.9], 0, B, 14);
  // Drum belt container under the receiver and the start of the belt rising into the feed tray.
  const belt = new Group();
  belt.name = 'belt';
  root.add(belt);
  kit.cylX(belt, 'blued', 0.068, 0.062, -0.012, -0.068, -0.07, 30);
  kit.cylX(belt, 'blued', 0.062, 0.066, -0.012, -0.068, -0.07, 30);
  kit.torus(belt, 'blued', 0.056, 0.0025, -0.046, -0.068, -0.07, 0, Math.PI / 2, 0);
  kit.rbox(belt, 'blued', 0.01, 0.02, 0.016, 0.003, -0.047, -0.01, -0.07);
  for (let i = 0; i < 4; i++) cartridge(kit, belt, -0.032 + i * 0.001, 0.004 + i * 0.0115, -0.045, 0.0056, 0.039, 0.024);
  return {
    parts: { cover, belt },
    muzzle: marker(root, 0, B, -0.9, 'muzzle'),
    eject: marker(root, 0.0, -0.01, -0.05, 'eject'),
    sight: marker(root, 0, 0.098, -0.166, 'sight'),
    hipPosition: new Vector3(0.115, -0.15, -0.26),
    hipRotation: new Euler(0.03, 0.04, 0.03),
    eyeRelief: 0.42,
    reload: 'belt',
  };
}

// ---------------------------------------------------------------------------------------- SKS

export function sks(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.04;
  // Receiver with the rear dust cover, the fixed magazine, trigger guard.
  kit.profile(root, 'blued', [[0.062, 0.012, 1], [0.062, 0.05], [0.055, 0.056], [0.0, 0.056], [-0.1, 0.05], [-0.105, 0.04], [-0.105, 0.012, 1]], 0.03, { bevel: 0.002 });
  kit.profile(root, 'blued', [[0.07, 0.04, 1], [0.07, 0.058], [0.06, 0.064], [0.02, 0.064], [0.014, 0.058], [0.014, 0.04, 1]], 0.026, { round: 1, bevel: 0.004 });
  kit.profile(root, 'blued', [[-0.04, -0.012, 1], [-0.042, -0.04], [-0.052, -0.05], [-0.09, -0.05], [-0.1, -0.04], [-0.1, -0.012, 1]], 0.028, { round: 1, bevel: 0.003 });
  guard(kit, root, -0.034, 0.03, -0.012, -0.046, 0.005, 0.012);
  trigger(kit, root, -0.004, -0.012);
  // Bolt carrier on top with its charging handle on the right.
  const bolt = new Group();
  bolt.name = 'bolt';
  root.add(bolt);
  kit.profile(bolt, 'steel', [[0.014, 0.05, 1], [0.014, 0.062], [0.008, 0.066], [-0.05, 0.066], [-0.056, 0.06], [-0.056, 0.05, 1]], 0.022, { round: 1, bevel: 0.003 });
  kit.rbox(bolt, 'steel', 0.022, 0.008, 0.008, 0.002, 0.018, 0.058, -0.045);
  kit.sphere(bolt, 'steel', 0.006, 0.029, 0.058, -0.045, 1, 1, 1, 10, 8);
  // Full-length stock: butt and wrist, fore-end under the barrel.
  kit.profile(
    root,
    'woodRed',
    [[0.062, 0.042, 1], [0.12, 0.036], [0.34, 0.022], [0.346, 0.016, 1], [0.346, -0.1, 1], [0.33, -0.104], [0.22, -0.068], [0.12, -0.05], [0.09, -0.052], [0.07, -0.04], [0.05, -0.012], [0.03, -0.012, 1], [0.03, 0.012, 1], [0.062, 0.012, 1]],
    0.04,
    { round: 1, bevel: 0.006, taper: (z) => 0.78 + 0.22 * clamp01((z - 0.06) / 0.2) },
  );
  kit.profile(root, 'woodRed', [[0.03, -0.014, 1], [0.03, 0.012, 1], [-0.105, 0.012], [-0.112, 0.024], [-0.3, 0.028], [-0.306, 0.022], [-0.306, 0.0], [-0.29, -0.01], [-0.11, -0.014]], 0.038, { round: 1, bevel: 0.006 });
  kit.profile(root, 'blued', [[0.346, 0.022], [0.354, 0.022], [0.356, 0.016], [0.356, -0.1], [0.352, -0.106], [0.346, -0.104]], 0.042, { round: 1, bevel: 0.002 });
  // Barrel, rear sight leaf (notch at y = 0.088), gas tube with handguard, band, front sight hood.
  kit.lathe(root, 'blued', [0, -0.1, 0.0112, -0.101, 0.0112, -0.14, 0.0095, -0.17, 0.0092, -0.57, 0, -0.571], 0, B, 16);
  kit.rbox(root, 'blued', 0.026, 0.024, 0.05, 0.004, 0, 0.058, -0.13);
  kit.profile(root, 'blued', [[-0.114, 0.07], [-0.114, 0.088], [-0.122, 0.088], [-0.152, 0.074], [-0.152, 0.07]], 0.014, { bevel: 0.001 });
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.004, 0.006, 0.008, 0.001, 0.0045 * s, 0.089, -0.118);
  kit.lathe(root, 'blued', [0, -0.155, 0.0095, -0.156, 0.0095, -0.39, 0, -0.391], 0, 0.068, 14);
  kit.lathe(root, 'woodRed', [0.007, -0.158, 0.0135, -0.162, 0.0138, -0.33, 0.012, -0.336, 0.007, -0.338], 0, 0.068, 16, { scaleX: 1.15, scaleY: 0.8 });
  kit.rbox(root, 'blued', 0.036, 0.058, 0.012, 0.004, 0, 0.036, -0.3);
  kit.torus(root, 'blued', 0.008, 0.0017, -0.02, 0.02, -0.3, 0, 0, 0);
  kit.rbox(root, 'blued', 0.024, 0.05, 0.03, 0.005, 0, 0.056, -0.38);
  kit.profile(root, 'blued', [[-0.52, 0.03, 1], [-0.52, 0.064], [-0.528, 0.07], [-0.542, 0.07], [-0.548, 0.064], [-0.548, 0.03, 1]], 0.02, { round: 1, bevel: 0.002 });
  kit.aperture(root, 'blued', 0.0118, 0.0098, 0.012, 0, 0.082, -0.535);
  kit.box(root, 'blued', 0.0026, 0.018, 0.0026, 0, 0.079, -0.535);
  kit.cyl(root, 'dark', 0.0045, 0.0045, 0.001, 0, B, -0.5712, 10);
  // Folded spike bayonet under the barrel.
  kit.rbox(root, 'blued', 0.014, 0.018, 0.03, 0.004, 0, 0.02, -0.535);
  kit.lathe(root, 'steel', [0, -0.29, 0.003, -0.3, 0.0042, -0.31, 0.0042, -0.52, 0, -0.522], 0, 0.019, 8);
  // Stripper clip for the reload animation: ten rounds stacked above the magazine.
  const clip = new Group();
  clip.name = 'clip';
  clip.position.set(0, 0.06, -0.012);
  clip.visible = false;
  root.add(clip);
  kit.profile(clip, 'steel', [[0.003, -0.004, 1], [0.003, 0.064, 1], [-0.003, 0.064, 1], [-0.003, -0.004, 1]], 0.013, { bevel: 0.0005 });
  for (let i = 0; i < 10; i++) cartridge(kit, clip, i % 2 ? 0.0028 : -0.0028, 0.002 + i * 0.006, -0.002, 0.0056, 0.039, 0.024);
  return {
    parts: { bolt, clip },
    muzzle: marker(root, 0, B, -0.575, 'muzzle'),
    eject: marker(root, 0.02, 0.055, -0.02, 'eject'),
    sight: marker(root, 0, 0.088, -0.118, 'sight'),
    hipPosition: new Vector3(0.1, -0.125, -0.26),
    hipRotation: new Euler(0.03, 0.045, 0.02),
    eyeRelief: 0.38,
    reload: 'clip',
    boltTravel: 0.07,
  };
}

// ----------------------------------------------------------------------------------- B40 (RPG-2)

export function b40(kit: Kit, root: Group): BuiltWeapon {
  const B = 0.05;
  // Launch tube with the flared rear, wooden heat shield and front ring.
  kit.lathe(root, 'blued', [0.0185, 0.34, 0.026, 0.338, 0.026, 0.33, 0.021, 0.3, 0.021, -0.32, 0.0235, -0.322, 0.0235, -0.335, 0.0185, -0.336], 0, B, 24);
  kit.lathe(root, 'dark', [0.0185, -0.336, 0.0185, 0.336], 0, B, 18);
  const shield: number[] = [0.021, 0.125, 0.03, 0.12];
  for (let i = 0; i < 8; i++) {
    const z = 0.11 - i * 0.029;
    shield.push(0.031, z, 0.031, z - 0.022, 0.0295, z - 0.024, 0.0295, z - 0.028);
  }
  shield.push(0.03, -0.122, 0.021, -0.126);
  kit.lathe(root, 'woodRed', shield, 0, B, 22);
  for (const z of [0.123, -0.124]) kit.lathe(root, 'blued', [0.03, z + 0.004, 0.0325, z + 0.003, 0.0325, z - 0.003, 0.03, z - 0.004], 0, B, 22);
  // Grip frame, wooden grip, trigger guard, external hammer.
  kit.rbox(root, 'blued', 0.016, 0.014, 0.07, 0.004, 0, 0.026, 0.0);
  kit.profile(root, 'woodRed', [[-0.004, 0.022, 1], [0.034, 0.022, 1], [0.04, 0.008], [0.062, -0.062], [0.058, -0.069], [0.026, -0.07], [0.022, -0.063], [0.004, -0.004]], 0.028, { round: 2, bevel: 0.004 });
  guard(kit, root, -0.046, -0.003, 0.022, -0.012, 0.005, 0.011);
  trigger(kit, root, -0.02, 0.022);
  kit.rbox(root, 'blued', 0.008, 0.02, 0.012, 0.003, 0, 0.032, 0.04, -0.5, 0, 0);
  // Folding sights above the warhead (sight line y = 0.13).
  kit.rbox(root, 'blued', 0.02, 0.008, 0.03, 0.002, 0, 0.073, 0.0);
  kit.profile(root, 'blued', [[0.006, 0.074], [0.004, 0.128], [-0.004, 0.128], [-0.006, 0.074]], 0.014, { bevel: 0.001 });
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.004, 0.006, 0.008, 0.001, 0.0045 * s, 0.13, 0);
  kit.rbox(root, 'blued', 0.016, 0.008, 0.024, 0.002, 0, 0.073, -0.28);
  kit.profile(root, 'blued', [[-0.276, 0.074], [-0.278, 0.13], [-0.282, 0.13], [-0.284, 0.074]], 0.003, { bevel: 0.0005 });
  for (const s of [1, -1]) kit.rbox(root, 'blued', 0.003, 0.062, 0.01, 0.001, 0.008 * s, 0.105, -0.28);
  // PG-2 warhead in the muzzle.
  const rocket = new Group();
  rocket.name = 'rocket';
  rocket.position.set(0, B, -0.336);
  root.add(rocket);
  kit.lathe(rocket, 'od', [0, 0.06, 0.016, 0.059, 0.017, 0.0, 0.036, -0.03, 0.04, -0.05, 0.04, -0.09, 0.03, -0.13, 0.012, -0.158, 0.006, -0.172, 0, -0.176], 0, 0, 26);
  kit.lathe(rocket, 'paint', [0.0405, -0.07, 0.0405, -0.076], 0, 0, 26);
  kit.lathe(rocket, 'steel', [0.0055, -0.172, 0.006, -0.178, 0.003, -0.186, 0, -0.187], 0, 0, 10);
  return {
    parts: { rocket },
    muzzle: marker(root, 0, B, -0.36, 'muzzle'),
    eject: marker(root, 0, B, 0.34, 'eject'),
    sight: marker(root, 0, 0.13, 0.0, 'sight'),
    hipPosition: new Vector3(0.13, -0.125, -0.3),
    hipRotation: new Euler(0.02, 0.04, 0.02),
    eyeRelief: 0.3,
    reload: 'rocket',
  };
}

// --------------------------------------------------------------------------- Type 67 grenade

export function stick(kit: Kit, root: Group): BuiltWeapon {
  const g = new Group();
  g.name = 'grenade';
  root.add(g);
  // Handle held in the fist, steel head on top, screw cap at the bottom.
  kit.latheY(g, 'woodRed', [0, -0.075, 0.0115, -0.074, 0.0118, 0.04, 0.0135, 0.05, 0, 0.051], 0, 0, 0, 16);
  kit.latheY(g, 'od', [0, 0.048, 0.024, 0.049, 0.0255, 0.054, 0.0255, 0.125, 0.023, 0.131, 0, 0.132], 0, 0, 0, 22);
  kit.latheY(g, 'paint', [0.0258, 0.1, 0.0258, 0.106], 0, 0, 0, 22);
  kit.latheY(g, 'blued', [0, -0.085, 0.0125, -0.084, 0.0125, -0.072, 0, -0.071], 0, 0, 0, 14);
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
