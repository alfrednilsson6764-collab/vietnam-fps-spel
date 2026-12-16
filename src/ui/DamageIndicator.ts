import { type Camera, Quaternion, Vector3 } from 'three';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';

interface Arc {
  el: HTMLElement;
  /** World direction towards the attacker. */
  dir: Vector3;
  life: number;
  strength: number;
}

const ARC_LIFE = 1.8;

const el = (cls: string, parent: HTMLElement): HTMLElement => {
  const e = document.createElement('div');
  e.className = cls;
  parent.appendChild(e);
  return e;
};

/**
 * Damage feedback: arcs around the crosshair pointing at the attacker (they keep pointing the
 * right way as the player turns), a red flash on hits, a blood vignette that follows health,
 * darkening from near misses, a small health bar and the death overlay.
 */
export class DamageIndicator {
  readonly root: HTMLElement;
  private readonly vignette: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly suppress: HTMLElement;
  private readonly arcsRoot: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly healthBar: HTMLElement;
  private readonly death: HTMLElement;
  private readonly arcs: Arc[] = [];
  private flashLevel = 0;
  private suppression = 0;
  private readonly inv = new Quaternion();
  private readonly v = new Vector3();
  private shownHealth = -1;

  constructor(container: HTMLElement, events: EventBus<GameEvents>) {
    this.root = el('dmg', container);
    this.vignette = el('dmg-vignette', this.root);
    this.suppress = el('dmg-suppress', this.root);
    this.flash = el('dmg-flash', this.root);
    this.arcsRoot = el('dmg-arcs', this.root);
    for (let i = 0; i < 6; i++) {
      this.arcs.push({ el: el('dmg-arc', this.arcsRoot), dir: new Vector3(), life: 0, strength: 0 });
    }
    this.healthBar = el('health', this.root);
    el('health-label', this.healthBar).textContent = 'Hälsa';
    const track = el('health-track', this.healthBar);
    this.healthFill = el('health-fill', track);
    this.death = el('death', this.root);
    el('death-title', this.death).textContent = 'Du stupade';
    el('death-sub', this.death).textContent = 'Djungeln tog ännu en.';

    events.on('playerHit', (h) => this.hit(h.direction, h.amount));
    events.on('nearMiss', (n) => {
      this.suppression = Math.min(1, this.suppression + 0.22 * (1 - n.distance / 2.5) + 0.05);
    });
  }

  /** `direction` is the travel direction of the damage (attacker → player). */
  hit(direction: Vector3, amount: number): void {
    this.flashLevel = Math.min(0.75, this.flashLevel + 0.18 + amount / 60);
    const dir = this.v.copy(direction).negate().setY(0);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    // Reuse an arc that already points the same way, else the oldest.
    let arc = this.arcs.find((a) => a.life > 0 && a.dir.dot(dir) > 0.94);
    if (!arc) arc = this.arcs.reduce((a, b) => (a.life < b.life ? a : b));
    arc.dir.copy(dir);
    arc.life = ARC_LIFE;
    arc.strength = Math.min(1, (arc.life > 0 ? arc.strength : 0) + 0.45 + amount / 40);
  }

  update(dt: number, camera: Camera, health: number, max: number, alive: boolean): void {
    this.flashLevel = Math.max(0, this.flashLevel - dt * 1.8);
    this.suppression = Math.max(0, this.suppression - dt * 0.7);
    const frac = health / max;
    const hurt = Math.pow(1 - frac, 1.4);
    // Heartbeat pulse when badly hurt.
    const pulse = frac < 0.35 && alive ? 0.12 * (0.5 + 0.5 * Math.sin(performance.now() * 0.0072)) : 0;
    this.vignette.style.opacity = (Math.min(1, hurt * 0.95 + pulse)).toFixed(3);
    this.flash.style.opacity = this.flashLevel.toFixed(3);
    this.suppress.style.opacity = (this.suppression * 0.85).toFixed(3);

    this.inv.copy(camera.quaternion).invert();
    for (const a of this.arcs) {
      if (a.life <= 0) {
        if (a.el.style.opacity !== '0') a.el.style.opacity = '0';
        continue;
      }
      a.life -= dt;
      const local = this.v.copy(a.dir).applyQuaternion(this.inv);
      const angle = Math.atan2(local.x, -local.z);
      a.el.style.transform = `rotate(${angle.toFixed(3)}rad)`;
      a.el.style.opacity = (Math.min(1, a.life / (ARC_LIFE * 0.5)) * (0.45 + 0.55 * a.strength)).toFixed(3);
    }

    const shown = Math.round(health);
    if (shown !== this.shownHealth) {
      this.shownHealth = shown;
      this.healthFill.style.width = `${Math.max(0, frac * 100).toFixed(1)}%`;
      this.healthBar.classList.toggle('low', frac < 0.35);
    }
    this.death.classList.toggle('show', !alive);
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }
}
