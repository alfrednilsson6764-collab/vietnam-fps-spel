import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { enemyOf, type Team } from '../../combat/Teams';
import { clamp } from '../../core/math';
import type { MaterialPatcher } from '../../render/MaterialPatcher';
import { CAPTURE_RATE, type CapturePointDef } from './WarConfig';

export type CaptureEvent = 'captured' | 'neutralized';

const POLE_HEIGHT = 6.5;
const FLAG_W = 1.7;
const FLAG_H = 1.05;

/** Five-pointed star path centred at (x, y). */
function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.4;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

function flagTexture(kind: Team | 'none'): Texture {
  const w = 192;
  const h = 120;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  if (kind === 'us') {
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#9c1f24' : '#e9e4d6';
      ctx.fillRect(0, (i * h) / 13, w, h / 13 + 1);
    }
    ctx.fillStyle = '#1f2f5c';
    ctx.fillRect(0, 0, w * 0.42, (h * 7) / 13);
    ctx.fillStyle = '#e9e4d6';
    for (let r = 0; r < 5; r++) for (let k = 0; k < 6; k++) ctx.fillRect(6 + k * 12.5 + (r % 2) * 5, 6 + r * 11.5, 3, 3);
  } else if (kind === 'nva') {
    ctx.fillStyle = '#b8231d';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f2c522';
    star(ctx, w / 2, h / 2 + 3, h * 0.36);
  } else {
    ctx.fillStyle = '#cfcabb';
    ctx.fillRect(0, 0, w, h);
  }
  // Weathering: soft dark blotches and a frayed edge.
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(40,30,20,${0.03 + Math.random() * 0.05})`;
    ctx.beginPath();
    ctx.arc(Math.random() * w, Math.random() * h, 4 + Math.random() * 16, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.clearRect(w - 3, 0, 3, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/**
 * A capture point: control moves towards the side that has soldiers inside the radius while the
 * other side has none. Reaching full control captures the point; an enemy has to neutralise it
 * first. A flag on a pole shows the owner and rises and falls with the control.
 */
export class CapturePoint {
  readonly position: Vector3;
  owner: Team | null = null;
  /** -1 = North Vietnamese, +1 = American. */
  control = 0;
  /** Soldiers of each side inside the radius this tick. */
  readonly count: Record<Team, number> = { us: 0, nva: 0 };
  readonly root = new Group();
  onEvent: ((p: CapturePoint, e: CaptureEvent, team: Team) => void) | null = null;
  private readonly flag: Mesh;
  private readonly flagGeo: PlaneGeometry;
  private readonly base: Float32Array;
  private readonly mats: Record<Team | 'none', MeshStandardMaterial>;
  private shown: Team | 'none' = 'none';
  private wave = Math.random() * 10;

  constructor(
    readonly def: CapturePointDef,
    groundY: number,
    patcher: MaterialPatcher,
  ) {
    this.position = new Vector3(def.x, groundY, def.z);
    this.root.position.copy(this.position);
    this.root.name = `capture-${def.id}`;
    const metal = patcher.patch(new MeshStandardMaterial({ color: new Color(0.24, 0.23, 0.2), roughness: 0.6, metalness: 0.6 }), { wetness: true });
    const pole = new Mesh(new CylinderGeometry(0.045, 0.06, POLE_HEIGHT, 8), metal);
    pole.position.y = POLE_HEIGHT / 2 - 0.3;
    pole.castShadow = true;
    const cap = new Mesh(new CylinderGeometry(0.09, 0.09, 0.08, 8), metal);
    cap.position.y = POLE_HEIGHT - 0.27;
    this.root.add(pole, cap);

    const make = (k: Team | 'none'): MeshStandardMaterial =>
      patcher.patch(new MeshStandardMaterial({ map: flagTexture(k), roughness: 0.9, metalness: 0, side: DoubleSide }), { wetness: true });
    this.mats = { us: make('us'), nva: make('nva'), none: make('none') };
    this.flagGeo = new PlaneGeometry(FLAG_W, FLAG_H, 12, 6);
    // Hinge on the pole: the flag extends along +X from x = 0.
    this.flagGeo.translate(FLAG_W / 2 + 0.05, 0, 0);
    this.base = Float32Array.from(this.flagGeo.getAttribute('position').array as ArrayLike<number>);
    this.flag = new Mesh(this.flagGeo, this.mats.none);
    this.flag.castShadow = true;
    this.root.add(this.flag);
    this.placeFlag();
  }

  /** Advances control from the soldier counts (set `count` first). */
  update(dt: number): void {
    const us = this.count.us;
    const nva = this.count.nva;
    if ((us > 0) !== (nva > 0)) {
      const team: Team = us > 0 ? 'us' : 'nva';
      const sign = team === 'us' ? 1 : -1;
      const n = Math.min(3, team === 'us' ? us : nva);
      this.control = clamp(this.control + sign * CAPTURE_RATE * (0.6 + 0.4 * n) * dt, -1, 1);
      // The enemy's point is neutralised when control crosses zero, then captured at full control.
      if (this.owner && this.owner !== team && this.control * sign >= 0) {
        this.owner = null;
        this.onEvent?.(this, 'neutralized', team);
      }
      if (!this.owner && this.control * sign >= 1) {
        this.owner = team;
        this.onEvent?.(this, 'captured', team);
      }
    } else if (us === 0 && nva === 0 && this.owner) {
      // An owned, empty point slowly returns to full control.
      const sign = this.owner === 'us' ? 1 : -1;
      this.control = clamp(this.control + sign * CAPTURE_RATE * 0.3 * dt, -1, 1);
    }
    this.placeFlag();
    this.animate(dt);
  }

  get contested(): boolean {
    return this.count.us > 0 && this.count.nva > 0;
  }

  /** The side gaining ground right now, or null. */
  get capturing(): Team | null {
    if (this.contested) return null;
    if (this.count.us > 0 && this.control < 1) return 'us';
    if (this.count.nva > 0 && this.control > -1) return 'nva';
    return null;
  }

  /** Whether the enemy of `team` is present. */
  threatened(team: Team): boolean {
    return this.count[enemyOf(team)] > 0;
  }

  /** Flag colour follows the side with control; its height follows the amount of control. */
  private placeFlag(): void {
    const k: Team | 'none' = this.owner ?? (this.control > 0.02 ? 'us' : this.control < -0.02 ? 'nva' : 'none');
    if (k !== this.shown) {
      this.shown = k;
      this.flag.material = this.mats[k];
    }
    const top = POLE_HEIGHT - 0.3 - FLAG_H / 2 - 0.05;
    const low = 1.4;
    this.flag.position.y = low + (top - low) * Math.abs(this.control);
  }

  private animate(dt: number): void {
    this.wave += dt;
    const pos = this.flagGeo.getAttribute('position');
    const arr = pos.array as Float32Array;
    const t = this.wave;
    for (let i = 0; i < pos.count; i++) {
      const x = this.base[i * 3] as number;
      const y = this.base[i * 3 + 1] as number;
      const k = x / FLAG_W;
      arr[i * 3 + 2] = Math.sin(x * 3.2 - t * 5.5 + y * 0.8) * 0.11 * k + Math.sin(x * 7 - t * 9) * 0.025 * k;
      arr[i * 3 + 1] = y - k * k * 0.12;
    }
    pos.needsUpdate = true;
    this.flagGeo.computeVertexNormals();
  }
}
