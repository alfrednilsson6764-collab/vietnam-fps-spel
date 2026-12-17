import { type Camera, Vector3 } from 'three';
import type { Team } from '../combat/Teams';
import type { CapturePoint } from '../game/war/CapturePoint';
import type { KillFeedEntry } from '../game/war/WarMode';

const el = (cls: string, parent: HTMLElement, tag = 'div', text?: string): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
};

/** Everything the war HUD shows, gathered by the game each frame. */
export interface WarView {
  playerTeam: Team;
  tickets: Record<Team, number>;
  maxTickets: Record<Team, number>;
  points: readonly CapturePoint[];
  /** The point the player is standing in. */
  at: CapturePoint | null;
  feed: readonly KillFeedEntry[];
  time: number;
  /** Seconds until artillery is ready (null: the player's side has none). */
  artilleryIn: number | null;
  alive: Record<Team, number>;
  kills: Record<Team, number>;
  playerKills: number;
  playerDeaths: number;
  playerCaptures: number;
  allies: readonly Vector3[];
  scoreboard: boolean;
}

const TEAM_SHORT: Record<Team, string> = { us: 'USA', nva: 'NVA' };
const MAX_ALLY_MARKERS = 16;

interface PointWidget {
  chip: HTMLElement;
  fill: HTMLElement;
  marker: HTMLElement;
  dist: HTMLElement;
}

interface MarkerSlot {
  visible: boolean;
  dist: number;
  x: number;
  y: number;
}

/**
 * War mode HUD: tickets and capture points at the top, capture progress, the kill feed, the
 * artillery status, markers over the capture points and allies, and the scoreboard (Tab).
 */
export class WarHud {
  readonly root: HTMLElement;
  private readonly ticket: Record<Team, { box: HTMLElement; value: HTMLElement; bar: HTMLElement }>;
  private readonly pointWidgets: PointWidget[] = [];
  private readonly slots: MarkerSlot[] = [];
  private readonly order: MarkerSlot[] = [];
  private readonly capture: HTMLElement;
  private readonly captureText: HTMLElement;
  private readonly captureFill: HTMLElement;
  private readonly feed: HTMLElement;
  private readonly support: HTMLElement;
  private readonly allyMarkers: HTMLElement[] = [];
  private readonly score: HTMLElement;
  private readonly scoreBody: HTMLElement;
  private readonly last: Record<string, string> = {};
  private feedKey = '';
  private readonly v = new Vector3();
  private width = 1;
  private height = 1;

  constructor(container: HTMLElement, points: readonly CapturePoint[]) {
    this.root = el('warhud', container);
    const top = el('war-top', this.root);
    const ticketBox = (team: Team): { box: HTMLElement; value: HTMLElement; bar: HTMLElement } => {
      const box = el(`war-tickets ${team}`, top);
      el('war-team', box, 'span', TEAM_SHORT[team]);
      const value = el('war-ticket-value', box, 'span', '0');
      const track = el('war-ticket-track', box);
      const bar = el('war-ticket-bar', track);
      return { box, value, bar };
    };
    const us = ticketBox('us');
    const chips = el('war-points', top);
    const nva = ticketBox('nva');
    top.appendChild(nva.box);
    this.ticket = { us, nva };
    for (const p of points) {
      const chip = el('war-chip', chips);
      const fill = el('war-chip-fill', chip);
      el('war-chip-letter', chip, 'span', p.def.id);
      const marker = el('war-marker', this.root);
      el('war-marker-letter', marker, 'span', p.def.id);
      const dist = el('war-marker-dist', marker, 'span');
      this.pointWidgets.push({ chip, fill, marker, dist });
      this.slots.push({ visible: false, dist: 0, x: 0, y: 0 });
    }
    this.capture = el('war-capture', this.root);
    this.captureText = el('war-capture-text', this.capture);
    this.captureFill = el('war-capture-fill', el('war-capture-track', this.capture));
    this.feed = el('war-feed', this.root);
    this.support = el('war-support', this.root);
    for (let i = 0; i < MAX_ALLY_MARKERS; i++) this.allyMarkers.push(el('war-ally', this.root));
    this.score = el('war-score', this.root);
    el('war-score-head', this.score, 'div', 'Slaget om dalen');
    this.scoreBody = el('war-score-body', this.score);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
  }

  /** Positions the point markers, stacking those that would overlap (nearest stays in place). */
  private placeMarkers(): void {
    const order = this.order;
    order.length = 0;
    for (const s of this.slots) if (s.visible) order.push(s);
    order.sort((a, b) => a.dist - b.dist);
    for (let i = 0; i < order.length; i++) {
      const s = order[i] as MarkerSlot;
      for (let guard = 0; guard < 4; guard++) {
        let hit = false;
        for (let j = 0; j < i; j++) {
          const o = order[j] as MarkerSlot;
          if (Math.abs(o.x - s.x) < 48 && Math.abs(o.y - s.y) < 34) {
            s.y = o.y - 36;
            hit = true;
          }
        }
        if (!hit) break;
      }
    }
    this.slots.forEach((s, i) => {
      if (s.visible) (this.pointWidgets[i] as PointWidget).marker.style.transform = `translate(${s.x.toFixed(0)}px, ${s.y.toFixed(0)}px)`;
    });
  }

  private set(node: HTMLElement, key: string, text: string): void {
    if (this.last[key] === text) return;
    this.last[key] = text;
    node.textContent = text;
  }

  update(camera: Camera, view: WarView): void {
    const mine = view.playerTeam;
    for (const t of ['us', 'nva'] as Team[]) {
      const w = this.ticket[t];
      this.set(w.value, `t-${t}`, String(Math.max(0, Math.ceil(view.tickets[t]))));
      w.bar.style.width = `${(100 * Math.max(0, view.tickets[t])) / Math.max(1, view.maxTickets[t])}%`;
      w.box.classList.toggle('mine', t === mine);
      w.box.classList.toggle('low', view.tickets[t] < view.maxTickets[t] * 0.2);
    }

    view.points.forEach((p, i) => {
      const w = this.pointWidgets[i] as PointWidget;
      const holder = p.owner ?? (p.control > 0 ? 'us' : p.control < 0 ? 'nva' : null);
      w.chip.className = `war-chip ${p.owner ? `own-${p.owner === mine ? 'friend' : 'foe'}` : 'neutral'}${p.contested ? ' contested' : ''}`;
      w.fill.className = `war-chip-fill ${holder ? (holder === mine ? 'friend' : 'foe') : ''}`;
      w.fill.style.height = `${Math.abs(p.control) * 100}%`;
      // World marker over the flag.
      this.v.copy(p.position).setY(p.position.y + 7.5);
      const dist = camera.position.distanceTo(p.position);
      const vis = this.project(this.v, camera);
      w.marker.style.display = vis ? '' : 'none';
      const slot = this.slots[i] as MarkerSlot;
      slot.visible = vis;
      slot.dist = dist;
      slot.x = this.v.x;
      slot.y = this.v.y;
      if (vis) {
        w.marker.className = `war-marker ${p.owner ? (p.owner === mine ? 'friend' : 'foe') : 'neutral'}${p.contested ? ' contested' : ''}`;
        this.set(w.dist, `d-${i}`, dist < 25 ? '' : `${Math.round(dist)} m`);
      }
    });
    this.placeMarkers();

    // Capture status while standing in a point.
    const at = view.at;
    if (at) {
      const enemy = mine === 'us' ? 'nva' : 'us';
      let text: string;
      if (at.contested) text = `${at.def.id} · ${at.def.name} – omstridd`;
      else if (at.owner === mine && Math.abs(at.control) >= 1) text = `${at.def.id} · ${at.def.name} – hålls`;
      else if (at.owner === enemy) text = `Neutraliserar ${at.def.id} · ${at.def.name}`;
      else text = `Erövrar ${at.def.id} · ${at.def.name}`;
      this.set(this.captureText, 'cap', text);
      const k = mine === 'us' ? at.control : -at.control;
      this.captureFill.style.width = `${Math.abs(at.control) * 100}%`;
      this.captureFill.className = `war-capture-fill ${k >= 0 ? 'friend' : 'foe'}`;
      this.capture.classList.add('show');
      this.capture.classList.toggle('contested', at.contested);
    } else {
      this.capture.classList.remove('show');
    }

    this.updateFeed(view);

    if (view.artilleryIn === null) {
      this.set(this.support, 'sup', 'Tunnlar: återinträde även vid omstridda punkter');
      this.support.classList.remove('ready');
    } else if (view.artilleryIn <= 0) {
      this.set(this.support, 'sup', 'Artilleri redo – tryck V och sikta');
      this.support.classList.add('ready');
    } else {
      this.set(this.support, 'sup', `Artilleri laddar · ${Math.ceil(view.artilleryIn)} s`);
      this.support.classList.remove('ready');
    }

    // Allies: small chevrons over their heads (nearest first, within 120 m).
    let n = 0;
    for (const a of view.allies) {
      if (n >= MAX_ALLY_MARKERS) break;
      const d = camera.position.distanceTo(a);
      if (d > 120 || d < 2) continue;
      this.v.copy(a).setY(a.y + 2.15 + d * 0.004);
      if (!this.project(this.v, camera)) continue;
      const m = this.allyMarkers[n++] as HTMLElement;
      m.style.display = '';
      m.style.transform = `translate(${this.v.x.toFixed(0)}px, ${this.v.y.toFixed(0)}px)`;
      m.style.opacity = String(Math.max(0.35, 1 - d / 140));
    }
    for (let i = n; i < MAX_ALLY_MARKERS; i++) (this.allyMarkers[i] as HTMLElement).style.display = 'none';

    this.score.classList.toggle('show', view.scoreboard);
    if (view.scoreboard) this.updateScore(view);
  }

  /** Projects to screen pixels in `p` (x, y); false when behind the camera. */
  private project(p: Vector3, camera: Camera): boolean {
    p.project(camera);
    if (p.z > 1 || p.z < -1) return false;
    p.x = (p.x * 0.5 + 0.5) * this.width;
    p.y = (-p.y * 0.5 + 0.5) * this.height;
    return p.x > -40 && p.x < this.width + 40 && p.y > -40 && p.y < this.height + 40;
  }

  private updateFeed(view: WarView): void {
    const visible = view.feed.filter((f) => view.time - f.time < 7);
    const key = visible.map((f) => `${f.time}`).join('|');
    if (key === this.feedKey) return;
    this.feedKey = key;
    this.feed.replaceChildren();
    const side = (t: Team | null): string => (t === null ? '' : t === view.playerTeam ? 'friend' : 'foe');
    for (const f of visible) {
      const row = el(`war-feed-row${f.player ? ' player' : ''}`, this.feed);
      if (f.killer) el(`war-feed-name ${side(f.killerTeam)}`, row, 'span', f.killer);
      el('war-feed-weapon', row, 'span', `[${f.weapon || '–'}${f.headshot ? ' · huvud' : ''}]`);
      el(`war-feed-name ${side(f.victimTeam)}`, row, 'span', f.victim);
    }
  }

  private updateScore(view: WarView): void {
    const rows: [string, string, string][] = [
      ['', 'USA', 'NVA'],
      ['Förstärkningar', String(Math.ceil(view.tickets.us)), String(Math.ceil(view.tickets.nva))],
      ['Soldater i strid', String(view.alive.us), String(view.alive.nva)],
      ['Nedkämpade fiender', String(view.kills.us), String(view.kills.nva)],
      ['Punkter', String(view.points.filter((p) => p.owner === 'us').length), String(view.points.filter((p) => p.owner === 'nva').length)],
    ];
    const key = rows.map((r) => r.join(',')).join(';') + `${view.playerKills},${view.playerDeaths},${view.playerCaptures}`;
    if (this.last.score === key) return;
    this.last.score = key;
    this.scoreBody.replaceChildren();
    const table = el('war-score-table', this.scoreBody);
    for (const r of rows) {
      const row = el('war-score-row', table);
      for (const [i, c] of r.entries()) {
        const cell = el(`war-score-cell c${i}`, row, 'span', c);
        if (i > 0 && (i === 1 ? 'us' : 'nva') === view.playerTeam) cell.classList.add('mine');
      }
    }
    el('war-score-you', this.scoreBody, 'div', `Du: ${view.playerKills} nedkämpade · ${view.playerDeaths} stupad · ${view.playerCaptures} erövringar`);
  }
}
