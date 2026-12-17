import { type Camera, Vector3 } from 'three';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';

const el = (cls: string, parent: HTMLElement, tag = 'div'): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  parent.appendChild(e);
  return e;
};

/** Visible half-width of the compass in degrees. */
const HALF_SPAN = 80;
const COMPASS_WIDTH = 460;
const PX_PER_DEG = COMPASS_WIDTH / (HALF_SPAN * 2);
const CARDINALS: Record<number, string> = { 0: 'N', 45: 'NO', 90: 'O', 135: 'SO', 180: 'S', 225: 'SV', 270: 'V', 315: 'NV' };

interface RadioLine {
  speaker: string;
  text: string;
  duration: number;
}

export interface ObjectiveView {
  index: number;
  count: number;
  title: string;
  detail: string;
  /** World position of the objective marker, or null. */
  marker: Vector3 | null;
  /** Replaces the "objective n/m" label (war mode). */
  label?: string;
}

/**
 * Mission HUD: the current objective with a status line, a banner when objectives change, radio
 * subtitles and a compass strip with cardinal points and the objective marker (north is -Z).
 */
export class ObjectiveHud {
  readonly root: HTMLElement;
  private readonly label: HTMLElement;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly bannerKicker: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly radio: HTMLElement;
  private readonly radioSpeaker: HTMLElement;
  private readonly radioText: HTMLElement;
  private readonly strip: HTMLElement;
  private readonly marker: HTMLElement;
  private readonly markerDist: HTMLElement;
  private readonly heading: HTMLElement;
  private bannerTime = 0;
  private readonly bannerQueue: { kicker: string; title: string; done: boolean }[] = [];
  private radioTime = 0;
  private readonly radioQueue: RadioLine[] = [];
  private readonly fwd = new Vector3();
  private readonly last: Record<string, string> = {};

  constructor(container: HTMLElement, events: EventBus<GameEvents>) {
    this.root = el('objhud', container);
    const panel = el('obj-panel', this.root);
    this.label = el('obj-label', panel);
    this.title = el('obj-title', panel);
    this.detail = el('obj-detail', panel);

    this.banner = el('obj-banner', this.root);
    this.bannerKicker = el('obj-banner-kicker', this.banner);
    this.bannerTitle = el('obj-banner-title', this.banner);

    this.radio = el('radio', this.root);
    this.radioSpeaker = el('radio-speaker', this.radio, 'span');
    this.radioText = el('radio-text', this.radio, 'span');

    const compass = el('compass', this.root);
    compass.style.width = `${COMPASS_WIDTH}px`;
    this.strip = el('compass-strip', compass);
    // Ticks from -180° to 540° so the strip can slide over a full turn either way.
    for (let deg = -180; deg <= 540; deg += 5) {
      const norm = ((deg % 360) + 360) % 360;
      const card = CARDINALS[norm];
      const tick = el(card ? 'ct ct-major' : norm % 15 === 0 ? 'ct ct-mid' : 'ct', this.strip);
      tick.style.left = `${(deg + 180) * PX_PER_DEG}px`;
      if (card) el('ct-label ct-card', tick).textContent = card;
      else if (norm % 15 === 0) el('ct-label', tick).textContent = String(norm);
    }
    el('compass-caret', compass);
    this.marker = el('compass-marker', compass);
    el('compass-diamond', this.marker);
    this.markerDist = el('compass-dist', this.marker);
    this.heading = el('compass-heading', compass);

    events.on('objective', (o) => this.queueBanner('Nytt mål', o.title, false));
    events.on('objectiveComplete', (o) => this.queueBanner('Mål uppnått', o.title, true));
    events.on('radio', (r) => {
      this.radioQueue.push({ speaker: r.speaker, text: r.text, duration: r.duration });
    });
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  private queueBanner(kicker: string, title: string, done: boolean): void {
    this.bannerQueue.push({ kicker, title, done });
  }

  private set(node: HTMLElement, key: string, text: string): void {
    if (this.last[key] === text) return;
    this.last[key] = text;
    node.textContent = text;
  }

  update(dt: number, camera: Camera, view: ObjectiveView | null): void {
    // Objective panel.
    if (view) {
      this.set(this.label, 'label', view.label ?? `Mål ${Math.min(view.index + 1, view.count)}/${view.count}`);
      this.set(this.title, 'title', view.title);
      this.set(this.detail, 'detail', view.detail);
    }

    // Banner: one at a time, ~3.5 s each.
    if (this.bannerTime > 0) {
      this.bannerTime -= dt;
      if (this.bannerTime <= 0) this.banner.classList.remove('show');
    } else if (this.bannerQueue.length > 0 && this.bannerTime <= -0.4) {
      const b = this.bannerQueue.shift() as { kicker: string; title: string; done: boolean };
      this.bannerKicker.textContent = b.kicker;
      this.bannerTitle.textContent = b.title;
      this.banner.classList.toggle('done', b.done);
      this.banner.classList.add('show');
      this.bannerTime = b.done ? 2.4 : 3.6;
    } else {
      this.bannerTime -= dt;
    }

    // Radio subtitles.
    if (this.radioTime > 0) {
      this.radioTime -= dt;
      if (this.radioTime <= 0) this.radio.classList.remove('show');
    } else if (this.radioQueue.length > 0 && this.radioTime <= -0.35) {
      const r = this.radioQueue.shift() as RadioLine;
      this.radioSpeaker.textContent = `${r.speaker}: `;
      this.radioText.textContent = r.text;
      this.radio.classList.add('show');
      this.radioTime = r.duration;
    } else {
      this.radioTime -= dt;
    }

    // Compass: heading is clockwise from north (-Z), east is +X.
    camera.getWorldDirection(this.fwd);
    const heading = ((Math.atan2(this.fwd.x, -this.fwd.z) * 180) / Math.PI + 360) % 360;
    this.strip.style.transform = `translateX(${(COMPASS_WIDTH / 2 - (heading + 180) * PX_PER_DEG).toFixed(1)}px)`;
    this.set(this.heading, 'heading', String(Math.round(heading) % 360).padStart(3, '0'));
    if (view?.marker) {
      const p = camera.position;
      const dx = view.marker.x - p.x;
      const dz = view.marker.z - p.z;
      const bearing = (Math.atan2(dx, -dz) * 180) / Math.PI;
      let rel = bearing - heading;
      rel = ((rel + 540) % 360) - 180;
      // Off-strip markers stay just inside the faded edges, pointing the way to turn.
      const edge = HALF_SPAN * 0.8;
      const clamped = Math.max(-edge, Math.min(edge, rel));
      this.marker.style.display = '';
      this.marker.style.transform = `translateX(${(COMPASS_WIDTH / 2 + clamped * PX_PER_DEG).toFixed(1)}px)`;
      this.marker.classList.toggle('edge', Math.abs(rel) > edge);
      this.marker.classList.toggle('left', rel < 0);
      const dist = Math.hypot(dx, dz);
      this.set(this.markerDist, 'mdist', dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`);
    } else {
      this.marker.style.display = 'none';
    }
  }
}
