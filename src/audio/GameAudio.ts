import { type Camera, MathUtils, PositionalAudio, Vector3 } from 'three';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { SurfaceType } from '../core/Physics';
import { WEAPONS, type WeaponId } from '../weapons/weaponConfig';
import type { Helicopter } from '../world/Helicopter';
import type { AudioSystem } from './AudioSystem';

/**
 * Game-level sound design: turns game events into sounds and runs the ambience (jungle beds for day
 * and dusk, birds and frogs, rain, the river, a far-off helicopter now and then, distant artillery),
 * the helicopter's rotor, the low-health heartbeat and blast deafness.
 */

export type AudioState = 'loading' | 'menu' | 'playing' | 'paused' | 'dead' | 'extracting' | 'won' | 'over';

export interface GameAudioDeps {
  audio: AudioSystem;
  events: EventBus<GameEvents>;
  helicopter: Helicopter;
  /** River centreline points (x/z) for the positional river loop. */
  river: readonly { x: number; z: number }[];
  /** Ground height (the river bed at the centreline is close enough for the river's position). */
  heightAt(x: number, z: number): number;
}

export interface AudioFrame {
  camera: Camera;
  state: AudioState;
  /** Player health 0..1. */
  health: number;
  alive: boolean;
  /** Rain intensity 0..1. */
  rain: number;
  dusk: boolean;
}

const IMPACT_SOUND: Record<SurfaceType, string> = {
  mud: 'imp_dirt',
  dirt: 'imp_dirt',
  grass: 'imp_dirt',
  sandbag: 'imp_sandbag',
  wood: 'imp_wood',
  thatch: 'imp_wood',
  metal: 'imp_metal',
  water: 'imp_water',
  flesh: 'imp_flesh',
  foliage: 'imp_foliage',
};

const STEP_SOUND: Record<SurfaceType, [string, number]> = {
  mud: ['step_mud', 1],
  dirt: ['step_dirt', 1],
  grass: ['step_grass', 1],
  sandbag: ['step_dirt', 0.85],
  wood: ['step_wood', 1],
  thatch: ['step_wood', 0.85],
  metal: ['step_wood', 1.5],
  water: ['step_water', 1],
  flesh: ['step_dirt', 0.9],
  foliage: ['step_foliage', 1],
};

const ENEMY_GUN: Record<string, [string, number]> = {
  ak: ['gun_ak', 1],
  rifle: ['gun_rifle', 0.9],
  rpd: ['gun_rpd', 1],
  mg: ['gun_mg', 1],
  pistol: ['gun_pistol', 1],
  shotgun: ['gun_shotgun', 1],
  launcher: ['gun_launcher', 1],
  rocket: ['gun_rocket', 1],
};

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export class GameAudio {
  private readonly a: AudioSystem;
  private readonly rotor: PositionalAudio;
  private readonly rotorFilter: BiquadFilterNode;
  private readonly day: Loop | null;
  private readonly dusk: Loop | null;
  private readonly rain: Loop | null;
  private readonly river: Loop | null;
  private readonly riverPanner: PannerNode;
  private readonly ring: GainNode;
  private staticLoop: Loop | null = null;
  private riverTimer = 0;
  private birdTimer = 3;
  private frogTimer = 2;
  private distantHeliTimer = rand(25, 50);
  private artilleryTimer = rand(18, 40);
  private heartTimer = 0;
  /** Recent gunfire nearby: silences the birds and ducks the insects. */
  private combat = 0;
  /** Blast deafness 0..1. */
  private deafen = 0;
  private deathTime = 0;
  private dayMix = 1;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(private readonly d: GameAudioDeps) {
    const a = d.audio;
    this.a = a;
    const ctx = a.ctx;

    // Helicopter rotor: a Three.js PositionalAudio riding on the helicopter.
    this.rotor = new PositionalAudio(a.listener);
    this.rotor.gain.disconnect();
    this.rotor.gain.connect(a.fx);
    const rotorBuffer = a.bank.pick('rotor');
    if (rotorBuffer) this.rotor.setBuffer(rotorBuffer);
    this.rotor.setLoop(true);
    this.rotor.setRefDistance(14);
    this.rotor.setRolloffFactor(0.85);
    this.rotor.setDistanceModel('inverse');
    this.rotor.setMaxDistance(10000);
    this.rotorFilter = ctx.createBiquadFilter();
    this.rotorFilter.type = 'lowpass';
    this.rotorFilter.frequency.value = 12000;
    this.rotor.setFilter(this.rotorFilter);
    this.rotor.position.set(0, 3, 0);
    d.helicopter.root.add(this.rotor);

    this.day = this.loop('amb_day', 0);
    this.dusk = this.loop('amb_dusk', 0);
    this.rain = this.loop('rain', 0);
    this.riverPanner = ctx.createPanner();
    this.riverPanner.panningModel = 'equalpower';
    this.riverPanner.distanceModel = 'inverse';
    this.riverPanner.refDistance = 9;
    this.riverPanner.rolloffFactor = 1.3;
    this.river = this.loop('river', 0.55, this.riverPanner);

    // Blast tinnitus: a quiet high tone that bypasses the muffle filter.
    const osc = ctx.createOscillator();
    osc.frequency.value = 3700;
    this.ring = ctx.createGain();
    this.ring.gain.value = 0;
    osc.connect(this.ring);
    this.ring.connect(a.listener.getInput());
    osc.start();

    this.subscribe();
  }

  setVolumes(master: number, effects: number, ambience: number): void {
    this.a.setVolumes(master, effects, ambience);
  }

  resume(): void {
    this.a.resume();
  }

  private loop(name: string, volume: number, through?: AudioNode): Loop | null {
    const buffer = this.a.bank.pick(name);
    if (!buffer) return null;
    const ctx = this.a.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    if (through) {
      gain.connect(through);
      through.connect(this.a.ambience);
    } else {
      gain.connect(this.a.ambience);
    }
    // Random start offset so the loops do not line up.
    src.start(ctx.currentTime, Math.random() * buffer.duration);
    return { src, gain };
  }

  private setGain(l: Loop | null, v: number, smooth = 0.5): void {
    if (l) l.gain.gain.setTargetAtTime(v, this.a.time, smooth);
  }

  // ------------------------------------------------------------------ events

  private subscribe(): void {
    const ev = this.d.events;
    const a = this.a;
    ev.on('shot', (s) => {
      if (s.profile === 'throw') return;
      const near = s.position.distanceTo(a.listenerPosition);
      if (near < 160) this.combat = Math.min(1, this.combat + (s.byPlayer ? 0.12 : 0.08));
      if (s.byPlayer) {
        const def = WEAPONS[s.weapon as WeaponId];
        a.play(`gun_${s.profile}`, { volume: 0.85 * def.sound.volume, rate: def.sound.pitch * rand(0.97, 1.03), reverb: 0.55, priority: 3 });
        return;
      }
      const [name, rate] = ENEMY_GUN[s.profile] ?? ['gun_ak', 1];
      a.play(name, { position: s.position, volume: 1.05 * s.loudness, rate: rate * rand(0.96, 1.04), ref: 9, sonic: true, air: true, reverb: 0.35, maxDistance: 1200, priority: near < 80 ? 2 : 1 });
    });
    ev.on('impact', (i) => {
      a.play(IMPACT_SOUND[i.surface], { position: i.position, volume: i.byPlayer ? 0.5 : 0.75, rate: rand(0.9, 1.1), ref: 2.5, air: true, maxDistance: 70, priority: i.byPlayer ? 0 : 1 });
    });
    ev.on('incoming', (x) => {
      a.play('incoming', { position: x.position, volume: 1.2, rate: rand(0.95, 1.05), ref: 30, air: true, maxDistance: 400, priority: 2 });
    });
    ev.on('nearMiss', (n) => {
      a.play('whiz', { position: n.position, volume: 0.35 + 0.55 * (1 - n.distance / 2.5), rate: rand(0.9, 1.15), ref: 1, priority: 2 });
    });
    ev.on('explosion', (x) => {
      const dist = x.position.distanceTo(a.listenerPosition);
      this.combat = 1;
      a.play('explosion', { position: x.position, volume: 1.5, rate: rand(0.92, 1.05), ref: 16, sonic: true, air: true, reverb: 0.6, priority: 3 });
      const deaf = 1 - dist / (x.radius * 3);
      if (deaf > 0) this.deafen = Math.max(this.deafen, Math.min(1, deaf * 1.3));
    });
    ev.on('footstep', (f) => {
      const [name, rate] = STEP_SOUND[f.surface];
      if (f.byPlayer) {
        a.play(name, { volume: 0.13 + 0.25 * f.intensity, rate: rate * rand(0.92, 1.08), priority: 1 });
      } else {
        a.play(name, { position: f.position, volume: 0.25 + 0.45 * f.intensity, rate: rate * rand(0.9, 1.1), ref: 2, air: true, maxDistance: 40, priority: 0 });
      }
    });
    ev.on('reload', (r) => {
      const def = WEAPONS[r.weapon];
      const tube = def.reloadPerRound > 0;
      switch (r.stage) {
        case 'start':
          a.play('switch', { volume: 0.3 });
          break;
        case 'magOut':
          a.play('mag_out', { volume: 0.55 });
          break;
        case 'magIn':
          a.play('mag_in', { volume: 0.6 });
          break;
        case 'round':
          a.play('shell_in', { volume: 0.5, rate: def.kind === 'launcher' ? 0.75 : rand(0.95, 1.05) });
          break;
        case 'end':
          if (!tube && def.kind !== 'launcher') a.play('bolt', { volume: 0.55, rate: def.casing === 'pistol' ? 1.25 : def.magazine >= 100 ? 0.85 : 1 });
          break;
      }
    });
    ev.on('enemyReload', (r) => {
      const o = { position: r.position, volume: 0.6, ref: 2, air: true, maxDistance: 35, priority: 0 };
      a.play('mag_out', o);
      a.play('mag_in', { ...o, delay: r.duration * 0.55 });
      a.play('bolt', { ...o, delay: r.duration * 0.85 });
    });
    ev.on('pump', () => a.play('pump', { volume: 0.6 }));
    ev.on('dryFire', () => a.play('dry', { volume: 0.5 }));
    ev.on('weaponSwitch', () => a.play('switch', { volume: 0.45 }));
    ev.on('fireMode', () => a.play('selector', { volume: 0.5 }));
    ev.on('grenadeThrow', () => {
      a.play('pin', { volume: 0.25 });
      a.play('throw', { volume: 0.5, delay: 0.05 });
    });
    ev.on('bounce', (b) => {
      if (b.kind === 'grenade') {
        a.play('bounce', { position: b.position, volume: Math.min(1, b.speed / 7), rate: rand(0.9, 1.1), ref: 3, maxDistance: 60, priority: 1 });
      } else {
        const shell = b.kind === 'shell';
        a.play('casing', { position: b.position, volume: Math.min(shell ? 0.25 : 0.4, b.speed / 10), rate: shell ? rand(0.5, 0.6) : rand(0.9, 1.15), ref: 1.5, maxDistance: 25, priority: 0 });
      }
    });
    ev.on('pickup', (p) => a.play(p.label === 'Ammunition påfylld' ? 'pickup' : 'tick', { volume: 0.6 }));
    ev.on('hitConfirm', (h) => a.play(h.kill ? 'tick_kill' : 'tick', { volume: h.kill ? 0.35 : 0.2, rate: h.headshot ? 1.2 : 1 }));
    ev.on('enemyKilled', (k) => {
      const o = { position: k.position, ref: 3, air: true, maxDistance: 60, priority: 1 };
      a.play('gun_drop', { ...o, volume: 0.45, delay: 0.2 });
      a.play('body_fall', { ...o, volume: 0.7, delay: 0.45 });
    });
    ev.on('playerHit', (h) => {
      a.play('hurt', { volume: Math.min(1, 0.45 + h.amount / 50), rate: rand(0.9, 1.1), priority: 3 });
      a.play('imp_flesh', { volume: 0.35, priority: 2 });
      if (h.explosive) this.deafen = Math.max(this.deafen, 0.9);
    });
    ev.on('playerDied', () => {
      this.deathTime = 0.001;
    });
    ev.on('radio', (r) => this.radio(r.duration));
  }

  /** Squelch, a bed of static for the length of the message, squelch. */
  private radio(duration: number): void {
    const a = this.a;
    if (!a.running) return;
    a.play('squelch', { volume: 0.3 });
    if (this.staticLoop) this.staticLoop.src.stop();
    const buffer = a.bank.pick('static');
    if (!buffer) return;
    const ctx = a.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    const end = t + Math.min(duration, 6);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.1);
    gain.gain.setValueAtTime(0.045, end - 0.15);
    gain.gain.linearRampToValueAtTime(0, end);
    src.connect(gain);
    gain.connect(a.fx);
    src.start(t + 0.08);
    src.stop(end + 0.05);
    a.play('squelch', { volume: 0.25, delay: end - t, rate: 0.9 });
    const loop = { src, gain };
    this.staticLoop = loop;
    src.onended = () => {
      gain.disconnect();
      if (this.staticLoop === loop) this.staticLoop = null;
    };
  }

  // ------------------------------------------------------------------ per frame

  update(dt: number, f: AudioFrame): void {
    const a = this.a;
    a.update(f.camera);
    const t = a.time;
    const active = f.state === 'playing' || f.state === 'extracting';

    // Master muffle: pause, death, blast deafness, very low health.
    if (f.state === 'playing' && !f.alive) this.deathTime += dt;
    else if (f.state !== 'dead') this.deathTime = 0;
    this.deafen = Math.max(0, this.deafen - dt / 4);
    let cutoff = 20000 * Math.pow(0.03, this.deafen * this.deafen);
    if (f.state === 'paused') cutoff = Math.min(cutoff, 650);
    if (this.deathTime > 0 || f.state === 'dead') cutoff = Math.min(cutoff, Math.max(320, 20000 * Math.exp(-this.deathTime * 3)));
    if (f.state === 'playing' && f.alive && f.health < 0.3) cutoff = Math.min(cutoff, 4500 + 15500 * (f.health / 0.3));
    a.setMuffle(cutoff);
    this.ring.gain.setTargetAtTime(this.deafen > 0.2 ? Math.pow(this.deafen, 2) * 0.035 : 0, t, 0.1);

    // Heartbeat at low health.
    if (f.state === 'playing' && f.alive && f.health < 0.35) {
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        const k = f.health / 0.35;
        this.heartTimer = MathUtils.lerp(0.55, 1.0, k);
        a.play('heartbeat', { volume: 0.35 + 0.45 * (1 - k), priority: 3 });
      }
    } else {
      this.heartTimer = 0;
    }

    this.updateRotor();
    this.updateAmbience(dt, f, active);
  }

  private updateRotor(): void {
    const heli = this.d.helicopter;
    const r = heli.rotor;
    const audible = heli.phase !== 'away' && r > 0.03 && this.a.running;
    if (audible && !this.rotor.isPlaying && this.rotor.buffer) this.rotor.play();
    else if (!audible && this.rotor.isPlaying) this.rotor.stop();
    if (!this.rotor.isPlaying) return;
    this.rotor.setPlaybackRate(0.45 + 0.55 * r);
    this.rotor.setVolume(1.5 * Math.pow(r, 1.3));
    const dist = heli.distanceTo(this.a.listenerPosition);
    const cutoff = MathUtils.clamp(14000 * Math.exp(-dist / 220), 700, 14000);
    this.rotorFilter.frequency.setTargetAtTime(cutoff, this.a.time, 0.1);
  }

  private updateAmbience(dt: number, f: AudioFrame, active: boolean): void {
    const a = this.a;
    const lp = a.listenerPosition;
    this.combat = Math.max(0, this.combat - dt * 0.035);
    this.dayMix += ((f.dusk ? 0 : 1) - this.dayMix) * Math.min(1, dt * 0.5);
    const rain = f.rain;
    // Insects duck during and after firefights and under heavy rain.
    const insects = (1 - 0.45 * this.combat) * (1 - 0.45 * rain);
    // High above the canopy (extraction flight) the jungle fades away.
    const height = lp.y - Math.max(this.d.heightAt(lp.x, lp.z), 0);
    const ground = MathUtils.clamp(1 - (height - 15) / 40, 0, 1);
    this.setGain(this.day, 0.5 * this.dayMix * insects * ground);
    this.setGain(this.dusk, 0.55 * (1 - this.dayMix) * insects * ground);
    this.setGain(this.rain, 0.75 * rain * (0.35 + 0.65 * ground));

    this.riverTimer -= dt;
    if (this.riverTimer <= 0) {
      this.riverTimer = 0.3;
      this.placeRiver(lp);
    }

    if (!a.running || f.state === 'loading') return;
    const quiet = 1 - this.combat;

    // Birds (mostly by day) and frogs (dusk) around the listener.
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = f.dusk ? rand(6, 15) : rand(1.8, 6.5);
      if (Math.random() < quiet * (1 - rain * 0.7) && ground > 0.2) {
        a.play('bird', {
          position: this.around(lp, 15, 60, 6, 20),
          volume: rand(0.25, 0.6) * (f.dusk ? 0.6 : 1),
          rate: rand(0.9, 1.12),
          ref: 10,
          air: true,
          reverb: 0.2,
          bus: 'ambience',
          priority: 0,
        });
      }
    }
    this.frogTimer -= dt;
    if (this.frogTimer <= 0) {
      this.frogTimer = f.dusk ? rand(0.8, 3) : rand(6, 14);
      if (Math.random() < 0.5 + 0.5 * quiet && ground > 0.3) {
        a.play('frog', { position: this.around(lp, 8, 40, 0, 0.5), volume: rand(0.2, 0.45), rate: rand(0.85, 1.15), ref: 6, air: true, bus: 'ambience', priority: 0 });
      }
    }

    // A helicopter passing far away, and the odd artillery barrage over the hills.
    if (active || f.state === 'menu') {
      this.distantHeliTimer -= dt;
      if (this.distantHeliTimer <= 0) {
        this.distantHeliTimer = rand(70, 150);
        this.distantHelicopter(lp);
      }
      this.artilleryTimer -= dt;
      if (this.artilleryTimer <= 0) {
        this.artilleryTimer = rand(35, 90);
        const dir = Math.random() * Math.PI * 2;
        const rounds = 1 + Math.floor(Math.random() * 4);
        let delay = 0;
        for (let i = 0; i < rounds; i++) {
          const p = this.tmp.set(lp.x + Math.cos(dir) * 900 + rand(-80, 80), lp.y + 30, lp.z + Math.sin(dir) * 900 + rand(-80, 80));
          a.play('distant_boom', { position: p, volume: rand(0.5, 0.9), rate: rand(0.85, 1.1), ref: 320, bus: 'ambience', delay, priority: 0 });
          delay += rand(0.8, 3);
        }
      }
    }
  }

  /** Moves the river loop's panner to the closest point on the river centreline. */
  private placeRiver(lp: Vector3): void {
    if (!this.river) return;
    let best = Infinity;
    let bx = 0;
    let bz = 0;
    for (const p of this.d.river) {
      const dx = p.x - lp.x;
      const dz = p.z - lp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        bx = p.x;
        bz = p.z;
      }
    }
    const y = this.d.heightAt(bx, bz) + 1;
    const t = this.a.time;
    this.riverPanner.positionX.setTargetAtTime(bx, t, 0.15);
    this.riverPanner.positionY.setTargetAtTime(y, t, 0.15);
    this.riverPanner.positionZ.setTargetAtTime(bz, t, 0.15);
  }

  private around(c: Vector3, rMin: number, rMax: number, hMin: number, hMax: number): Vector3 {
    const ang = Math.random() * Math.PI * 2;
    const r = rand(rMin, rMax);
    return this.tmp2.set(c.x + Math.cos(ang) * r, c.y + rand(hMin, hMax), c.z + Math.sin(ang) * r);
  }

  /** A rotor loop flying a straight line a few hundred metres away. */
  private distantHelicopter(lp: Vector3): void {
    const a = this.a;
    const buffer = a.bank.pick('rotor');
    if (!buffer || !a.running) return;
    const ctx = a.ctx;
    const ang = Math.random() * Math.PI * 2;
    const side = rand(350, 650);
    const dur = 40;
    const speed = 45;
    const cx = lp.x + Math.cos(ang) * side;
    const cz = lp.z + Math.sin(ang) * side;
    const tx = -Math.sin(ang);
    const tz = Math.cos(ang);
    const half = (dur * speed) / 2;
    const y = lp.y + 150;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rand(0.9, 1.0);
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 650;
    const gain = ctx.createGain();
    const pan = ctx.createPanner();
    pan.panningModel = 'equalpower';
    pan.distanceModel = 'inverse';
    pan.refDistance = 90;
    const t = ctx.currentTime;
    pan.positionX.setValueAtTime(cx - tx * half, t);
    pan.positionZ.setValueAtTime(cz - tz * half, t);
    pan.positionY.setValueAtTime(y, t);
    pan.positionX.linearRampToValueAtTime(cx + tx * half, t + dur);
    pan.positionZ.linearRampToValueAtTime(cz + tz * half, t + dur);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.9, t + 6);
    gain.gain.setValueAtTime(0.9, t + dur - 6);
    gain.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(lpf).connect(gain).connect(pan).connect(a.ambience);
    src.start(t);
    src.stop(t + dur + 0.1);
    src.onended = () => {
      src.disconnect();
      lpf.disconnect();
      gain.disconnect();
      pan.disconnect();
    };
  }
}
