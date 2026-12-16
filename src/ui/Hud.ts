import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { DEG2RAD } from '../core/math';
import { fireModeLabel, type WeaponHudState } from '../weapons/WeaponSystem';

const el = (cls: string, parent: HTMLElement, tag = 'div'): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  parent.appendChild(e);
  return e;
};

/**
 * In-game heads-up display: dynamic crosshair, hit marker, weapon/ammunition panel, interaction
 * prompt and short notifications.
 */
export class Hud {
  readonly root: HTMLElement;
  private readonly crosshair: HTMLElement;
  private readonly hitmarker: HTMLElement;
  private readonly weaponName: HTMLElement;
  private readonly ammoMag: HTMLElement;
  private readonly ammoReserve: HTMLElement;
  private readonly fireMode: HTMLElement;
  private readonly grenades: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly toast: HTMLElement;
  private hitTime = 0;
  private toastTime = 0;
  private readonly last: Record<string, string> = {};

  constructor(container: HTMLElement, events: EventBus<GameEvents>) {
    this.root = el('hud', container);
    this.crosshair = el('crosshair', this.root);
    for (const side of ['t', 'b', 'l', 'r']) el(`ch ch-${side}`, this.crosshair);
    el('ch-dot', this.crosshair);
    this.hitmarker = el('hitmarker', this.root);
    for (let i = 0; i < 4; i++) el(`hm hm-${i}`, this.hitmarker);

    const panel = el('weapon-panel', this.root);
    this.weaponName = el('weapon-name', panel);
    const ammo = el('ammo', panel);
    this.ammoMag = el('ammo-mag', ammo, 'span');
    this.ammoReserve = el('ammo-reserve', ammo, 'span');
    const row = el('weapon-row', panel);
    this.fireMode = el('fire-mode', row, 'span');
    this.grenades = el('grenades', row, 'span');
    this.hint = el('hud-hint', this.root);
    this.prompt = el('hud-prompt', this.root);
    this.toast = el('hud-toast', this.root);

    events.on('hitConfirm', (e) => {
      this.hitTime = e.kill ? 0.35 : 0.16;
      this.hitmarker.classList.toggle('kill', e.kill);
    });
    events.on('pickup', (e) => this.showToast(e.label));
    events.on('fireMode', (e) => this.showToast(`Eldläge: ${e.mode}`));
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  showToast(text: string, seconds = 2.2): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTime = seconds;
  }

  update(dt: number, w: WeaponHudState, fov: number, viewportHeight: number, prompt: string | null): void {
    // Crosshair gap follows the actual spread cone.
    const px = (Math.tan(w.spread * DEG2RAD) / Math.tan((fov * DEG2RAD) / 2)) * (viewportHeight / 2);
    const gap = Math.max(4, Math.min(140, px));
    this.crosshair.style.setProperty('--gap', `${gap.toFixed(1)}px`);
    this.crosshair.style.opacity = w.crosshair ? String(Math.max(0, 1 - w.ads * 2)) : '0';

    this.hitTime = Math.max(0, this.hitTime - dt);
    this.hitmarker.style.opacity = this.hitTime > 0 ? String(Math.min(1, this.hitTime * 8)) : '0';

    this.set(this.weaponName, 'name', `${w.name} · ${w.calibre}`);
    this.set(this.ammoMag, 'mag', String(w.mag));
    this.set(this.ammoReserve, 'res', ` / ${w.reserve}`);
    this.ammoMag.classList.toggle('low', w.mag === 0 || (w.magazine > 1 && w.mag <= Math.ceil(w.magazine * 0.25)));
    this.set(this.fireMode, 'mode', fireModeLabel(w.mode) + (w.modes > 1 ? ' [B]' : ''));
    this.set(this.grenades, 'gren', `Granater ${w.grenades} [G]`);

    let hint = '';
    if (w.reloading) hint = 'Laddar om…';
    else if (w.mag === 0 && w.reserve === 0) hint = 'Slut på ammunition';
    else if (w.reserve > 0 && (w.mag === 0 || (w.magazine > 1 && w.mag <= Math.ceil(w.magazine * 0.25)))) hint = '[R] Ladda om';
    this.set(this.hint, 'hint', hint);

    this.set(this.prompt, 'prompt', prompt ?? '');
    this.prompt.style.opacity = prompt ? '1' : '0';

    if (this.toastTime > 0) {
      this.toastTime -= dt;
      if (this.toastTime <= 0) this.toast.classList.remove('show');
    }
  }

  private set(e: HTMLElement, key: string, text: string): void {
    if (this.last[key] === text) return;
    this.last[key] = text;
    e.textContent = text;
  }
}
