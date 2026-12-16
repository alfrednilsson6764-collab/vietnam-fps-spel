import { Color, Vector3 } from 'three';
import type { EnemyManager } from '../ai/EnemyManager';
import { createAssaultWave, WAVE_COUNT } from '../ai/EnemySpawns';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { ParticleSpawn } from '../fx/ParticleSystem';
import type { Helicopter } from '../world/Helicopter';
import { POI, type P2 } from '../world/Layout';

/** Mission stages in order. */
type Stage = 'insertion' | 'river' | 'paddies' | 'village' | 'extraction' | 'hold' | 'board' | 'complete';

const TITLES: Record<Stage, string> = {
  insertion: 'Ta dig genom djungeln till vadstället',
  river: 'Slå ut ställningen vid vadstället',
  paddies: 'Följ stigen förbi risfälten mot byn',
  village: 'Säkra byn',
  extraction: 'Ta dig till hämtningsplatsen',
  hold: 'Håll landningszonen',
  board: 'Gå ombord på helikoptern',
  complete: 'Uppdraget slutfört',
};

const ORDER: Stage[] = ['insertion', 'river', 'paddies', 'village', 'extraction', 'hold', 'board', 'complete'];

/** Seconds the landing zone must be held before the helicopter is down. */
const HOLD_TIME = 80;
/** When (into the hold) each assault wave forms up. */
const WAVE_TIMES = [3, 26, 50];
/** When the helicopter starts its approach (about 25 s of flight and 7 s of descent). */
const HELI_APPROACH = HOLD_TIME - 32;
const RIVER_SQUAD = 'Flodbunkern';

export interface MissionDeps {
  events: EventBus<GameEvents>;
  enemies: EnemyManager;
  helicopter: Helicopter;
  heightAt(x: number, z: number): number;
  snapToNav(p: Vector3, out: Vector3): boolean;
  smoke(p: ParticleSpawn): void;
}

export interface Checkpoint {
  position: Vector3;
  yaw: number;
}

export interface MissionStats {
  time: number;
  kills: number;
  headshots: number;
  shots: number;
  hits: number;
  deaths: number;
}

const v3 = (p: P2, y = 0): Vector3 => new Vector3(p.x, y, p.z);

/** Where the insertion helicopter waits at the LZ (facing north), in view of the player's spawn. */
export const INSERTION_PAD: P2 = { x: POI.lz.x + 12, z: POI.lz.z - 10 };
export const INSERTION_YAW = Math.PI;

/**
 * The mission flow: insertion at the LZ, through the jungle to the river crossing, knock out the
 * position there, past the rice paddies to the village, secure it, reach the extraction LZ, hold it
 * against counter-attacks until the helicopter lands, and board. Tracks checkpoints for respawning,
 * feeds the objective HUD and compass, and sends radio messages.
 */
export class Mission {
  stage: Stage = 'insertion';
  started = false;
  /** Status line under the objective (distance, enemies left, countdown). */
  detail = '';
  /** Compass marker for the current objective (null = none). */
  readonly marker = new Vector3();
  hasMarker = false;
  readonly checkpoint: Checkpoint = { position: new Vector3(), yaw: 0 };
  readonly stats: MissionStats = { time: 0, kills: 0, headshots: 0, shots: 0, hits: 0, deaths: 0 };
  /** Called once the player is aboard and the helicopter lifts off. */
  onBoarded: (() => void) | null = null;

  private stageTime = 0;
  private holdTime = 0;
  private wavesSpawned = 0;
  private heliCalled = false;
  private heliLanded = false;
  private counterAttack = false;
  private smokeTimer = 0;
  private shotHit = true;
  private readonly extraction: Vector3;
  private readonly smokeSpawn: ParticleSpawn = {
    position: new Vector3(),
    velocity: new Vector3(),
    life: 8,
    size: 1.2,
    endSize: 7,
    color: new Color(0.42, 0.3, 0.55),
    alpha: 0.55,
    gravity: -0.035,
    drag: 0.35,
    collide: false,
  };
  /** Pending radio messages; `stage` drops a message once its objective is over. */
  private readonly queue: { at: number; speaker: string; text: string; duration: number; stage: Stage | null }[] = [];

  constructor(private readonly d: MissionDeps) {
    this.extraction = v3(POI.extraction, d.heightAt(POI.extraction.x, POI.extraction.z));
    const ev = d.events;
    ev.on('shot', (s) => {
      if (!s.byPlayer || this.stage === 'complete') return;
      this.stats.shots++;
      this.shotHit = false;
    });
    ev.on('hitConfirm', () => {
      // Shotgun pellets and splash count once per trigger pull.
      if (this.shotHit) return;
      this.shotHit = true;
      this.stats.hits++;
    });
    ev.on('enemyKilled', (k) => {
      if (!k.byPlayer) return;
      this.stats.kills++;
      if (k.headshot) this.stats.headshots++;
    });
  }

  get index(): number {
    return ORDER.indexOf(this.stage);
  }

  get title(): string {
    return TITLES[this.stage];
  }

  /** Total number of objectives (excluding the final "complete" state). */
  get count(): number {
    return ORDER.length - 1;
  }

  /** Starts the mission: the helicopter that brought the player lifts off. */
  start(playerPos: Vector3, yaw: number): void {
    this.started = true;
    this.setCheckpoint(playerPos, yaw);
    const heli = this.d.helicopter;
    const park = new Vector3(INSERTION_PAD.x, 0, INSERTION_PAD.z);
    if (heli.phase !== 'landed') heli.parkAt(park, INSERTION_YAW, 0.4);
    heli.spinUp();
    this.later(2.5, () => {
      heli.liftOff(14, () => {
        const h = (x: number, z: number, agl: number): Vector3 => new Vector3(x, Math.max(this.d.heightAt(x, z), 0) + agl, z);
        heli.fly([h(park.x - 20, park.z - 60, 35), h(park.x - 110, park.z - 120, 60), h(-520, 60, 90), h(-900, -60, 120)], () => heli.hide(), 0);
      });
    });
    this.radio(1.2, 'Helikoptern', 'Ni är nere. Vi lyfter – lycka till där ute.', 4, true);
    this.radio(6, 'Högkvarteret', 'Ta dig österut genom djungeln till vadstället. Fienden håller floden.', 6);
    this.d.events.emit('objective', { index: 0, title: TITLES.insertion });
  }

  private setCheckpoint(p: Vector3, yaw: number): void {
    this.checkpoint.position.copy(p);
    this.checkpoint.yaw = yaw;
  }

  /** Queues a radio message `delay` seconds from now (dropped if the objective changes first). */
  private radio(delay: number, speaker: string, text: string, duration = 5, anyStage = false): void {
    this.queue.push({ at: this.stats.time + delay, speaker, text, duration, stage: anyStage ? null : this.stage });
  }

  private readonly timers: { at: number; fn: () => void }[] = [];

  private later(delay: number, fn: () => void): void {
    this.timers.push({ at: this.stats.time + delay, fn });
  }

  /** Moves on to the next stage. */
  private advance(playerPos: Vector3, yaw: number): void {
    const done = this.stage;
    const next = ORDER[ORDER.indexOf(done) + 1] ?? 'complete';
    this.stage = next;
    this.stageTime = 0;
    this.d.events.emit('objectiveComplete', { index: ORDER.indexOf(done), title: TITLES[done] });
    if (next !== 'complete') {
      this.d.events.emit('objective', { index: ORDER.indexOf(next), title: TITLES[next] });
      this.setCheckpoint(playerPos, yaw);
    }
    this.enter(next);
  }

  private enter(stage: Stage): void {
    switch (stage) {
      case 'river':
        this.radio(0.8, 'Högkvarteret', 'Bunker och skyttevärn på östra stranden. Slå ut dem innan du korsar.', 6);
        break;
      case 'paddies':
        this.radio(0.8, 'Högkvarteret', 'Bra jobbat. Följ stigen förbi risfälten – byn ligger nordost om fälten.', 6);
        break;
      case 'village':
        this.radio(0.5, 'Högkvarteret', 'Byn används som förråd. Rensa den: hyddor, bunkrar och tornet.', 6);
        break;
      case 'extraction':
        this.radio(1, 'Högkvarteret', 'Byn är säkrad. Ta dig norrut till hämtningsplatsen – vi skickar en helikopter.', 6, true);
        break;
      case 'hold':
        this.holdTime = 0;
        this.radio(0.5, 'Helikoptern', 'Fågel två på väg. Håll landningszonen – vi letar efter er rök.', 6);
        break;
      case 'board':
        this.radio(0, 'Helikoptern', 'Vi är nere! Kom ombord, nu!', 5, true);
        break;
      case 'complete':
        this.radio(0.3, 'Helikoptern', 'Alla ombord – vi lyfter!', 4, true);
        this.d.events.emit('missionComplete', { time: this.stats.time });
        this.onBoarded?.();
        break;
      default:
        break;
    }
  }

  /** The player respawned at the checkpoint: enemies lose track of him. */
  respawned(): void {
    this.stats.deaths++;
    this.d.enemies.forgetPlayer();
    this.radio(0.6, 'Högkvarteret', 'Samla dig. Fortsätt uppdraget.', 3.5);
  }

  update(dt: number, playerPos: Vector3, yaw: number, alive: boolean): void {
    if (!this.started) return;
    this.stats.time += dt;
    this.stageTime += dt;
    // Timers and radio queue.
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i] as { at: number; fn: () => void };
      if (this.stats.time >= t.at) {
        this.timers.splice(i, 1);
        t.fn();
      }
    }
    for (let i = 0; i < this.queue.length; i++) {
      const r = this.queue[i] as (typeof this.queue)[number];
      if (r.stage !== null && r.stage !== this.stage) {
        this.queue.splice(i--, 1);
        continue;
      }
      if (this.stats.time >= r.at) {
        this.queue.splice(i, 1);
        this.d.events.emit('radio', { speaker: r.speaker, text: r.text, duration: r.duration });
        break;
      }
    }
    if (this.stage === 'hold' || this.stage === 'board') this.emitSmoke(dt);
    if (!alive) return;
    // Evaluate objectives (several may complete in one frame, e.g. the bunker taken out early).
    for (let guard = 0; guard < 4 && this.check(playerPos); guard++) this.advance(playerPos, yaw);
    this.describe(playerPos);
  }

  /** True when the current stage's goal is met. */
  private check(p: Vector3): boolean {
    const e = this.d.enemies;
    switch (this.stage) {
      case 'insertion':
        return dist2(p, POI.riverCrossing) < 26;
      case 'river':
        return e.aliveInSquad(RIVER_SQUAD) <= 0;
      case 'paddies':
        return dist2(p, POI.village) < 115;
      case 'village': {
        const left = e.aliveInZone('village');
        if (left <= 3 && left > 0 && !this.counterAttack) {
          this.counterAttack = true;
          e.hunt('village', p.clone());
          this.radio(0.4, 'Högkvarteret', 'Bara några kvar – de verkar gå till motanfall.', 4.5);
        }
        return left === 0;
      }
      case 'extraction':
        return dist2(p, POI.extraction) < 20;
      case 'hold':
        this.updateHold();
        return this.heliLanded;
      case 'board':
        return this.d.helicopter.distanceTo(p) < 5.5;
      default:
        return false;
    }
  }

  private updateHold(): void {
    // Runs inside check() once per frame while holding.
    this.holdTime = this.stageTime;
    const t = this.holdTime;
    while (this.wavesSpawned < WAVE_COUNT && t >= (WAVE_TIMES[this.wavesSpawned] as number)) {
      const wave = createAssaultWave(this.wavesSpawned, POI.extraction, this.d.heightAt, this.d.snapToNav);
      if (wave) {
        this.d.enemies.spawnAssault(wave, this.extraction);
        const from = ['söder', 'öster', 'väster och sydost'][this.wavesSpawned] ?? 'flera håll';
        this.radio(0.2, 'Högkvarteret', `Fiender rör sig mot landningszonen från ${from}!`, 4.5);
      }
      this.wavesSpawned++;
    }
    if (!this.heliCalled && t >= HELI_APPROACH) {
      this.heliCalled = true;
      const ex = POI.extraction;
      const h = (x: number, z: number, agl: number): Vector3 => new Vector3(x, Math.max(this.d.heightAt(x, z), 0) + agl, z);
      const route = [h(ex.x + 520, ex.z + 380, 120), h(ex.x + 260, ex.z + 210, 80), h(ex.x + 90, ex.z + 70, 45)];
      const yaw = Math.atan2(ex.x - (ex.x + 90), ex.z - (ex.z + 70));
      this.d.helicopter.approach(route, this.extraction, yaw, () => {
        this.heliLanded = true;
      });
      this.radio(0.5, 'Helikoptern', 'Vi ser röken. Går in för landning – håll huvudet nere!', 5);
    }
  }

  private describe(p: Vector3): void {
    const e = this.d.enemies;
    this.hasMarker = true;
    switch (this.stage) {
      case 'insertion':
        this.marker.copy(v3(POI.riverCrossing));
        this.detail = `${Math.round(dist2(p, POI.riverCrossing))} m`;
        break;
      case 'river': {
        const left = Math.max(0, e.aliveInSquad(RIVER_SQUAD));
        const nearest = e.nearestInZone('river', p);
        if (nearest) this.marker.copy(nearest.position);
        else this.marker.set(24, 0, 100);
        this.detail = `Fiender kvar: ${left}`;
        break;
      }
      case 'paddies':
        this.marker.copy(v3(POI.village));
        this.detail = `${Math.round(dist2(p, POI.village))} m`;
        break;
      case 'village': {
        const left = e.aliveInZone('village');
        const nearest = left <= 3 ? e.nearestInZone('village', p) : null;
        if (nearest) this.marker.copy(nearest.position);
        else this.marker.copy(v3(POI.village));
        this.detail = `Fiender kvar: ${left}`;
        break;
      }
      case 'extraction':
        this.marker.copy(this.extraction);
        this.detail = `${Math.round(dist2(p, POI.extraction))} m`;
        break;
      case 'hold': {
        this.marker.copy(this.extraction);
        const left = Math.max(0, Math.ceil(HOLD_TIME - this.holdTime));
        this.detail = left > 0 ? `Helikoptern landar om ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Helikoptern landar…';
        break;
      }
      case 'board':
        this.marker.copy(this.d.helicopter.position);
        this.detail = `${Math.round(this.d.helicopter.distanceTo(p))} m`;
        break;
      default:
        this.hasMarker = false;
        this.detail = '';
    }
  }

  /** Violet smoke grenade marking the extraction LZ. */
  private emitSmoke(dt: number): void {
    this.smokeTimer -= dt;
    if (this.smokeTimer > 0) return;
    this.smokeTimer = 0.12;
    const s = this.smokeSpawn;
    const ex = this.extraction;
    // The rotor wash pushes the smoke flat once the helicopter is close.
    const heli = this.d.helicopter;
    const wash = heli.phase === 'descending' || heli.phase === 'landed' ? 1 : 0;
    s.position.set(ex.x + 6, ex.y + 0.2, ex.z + 4);
    const a = Math.random() * Math.PI * 2;
    const spread = 0.4 + wash * 4;
    s.velocity.set(Math.cos(a) * spread + 0.6, 1.4 + Math.random() * 0.8 - wash * 1.1, Math.sin(a) * spread + 0.2);
    s.life = 7 + Math.random() * 3;
    s.size = 0.8 + Math.random() * 0.5;
    s.endSize = 6 + Math.random() * 3;
    s.alpha = 0.5;
    this.d.smoke(s);
  }

  /** Accuracy in percent (0 when no shots were fired). */
  get accuracy(): number {
    return this.stats.shots > 0 ? Math.round((this.stats.hits / this.stats.shots) * 100) : 0;
  }
}

function dist2(a: Vector3, b: P2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
