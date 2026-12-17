import { ad, fadeEdges, filter, loopify, mix, noise, normalize, render, Rng } from './dsp';

/**
 * Every sound in the game, synthesised at load time (no recorded assets): gunshots per weapon
 * profile, explosions, impacts and footsteps per surface, bullet whizzes, weapon handling, UI ticks,
 * the helicopter rotor, radio static and the jungle ambience (insects, birds, frogs, rain, river).
 */

interface GunParams {
  crack: number;
  crackHp: number;
  body: number;
  bodyF0: number;
  bodyF1: number;
  bodyTau: number;
  mid: number;
  midF: number;
  midTau: number;
  tail: number;
  tailTau: number;
  tailLp: number;
  dur: number;
}

const GUNS: Record<string, GunParams> = {
  rifle: { crack: 1, crackHp: 2000, body: 0.6, bodyF0: 110, bodyF1: 55, bodyTau: 0.05, mid: 0.8, midF: 1800, midTau: 0.035, tail: 0.4, tailTau: 0.24, tailLp: 1500, dur: 0.8 },
  ak: { crack: 0.9, crackHp: 1500, body: 0.8, bodyF0: 90, bodyF1: 45, bodyTau: 0.06, mid: 0.8, midF: 1200, midTau: 0.045, tail: 0.35, tailTau: 0.28, tailLp: 1100, dur: 0.85 },
  mg: { crack: 0.9, crackHp: 1400, body: 0.9, bodyF0: 80, bodyF1: 42, bodyTau: 0.07, mid: 0.8, midF: 1100, midTau: 0.05, tail: 0.35, tailTau: 0.3, tailLp: 1000, dur: 0.85 },
  rpd: { crack: 0.85, crackHp: 1600, body: 0.75, bodyF0: 95, bodyF1: 48, bodyTau: 0.06, mid: 0.8, midF: 1300, midTau: 0.045, tail: 0.32, tailTau: 0.26, tailLp: 1100, dur: 0.85 },
  pistol: { crack: 0.7, crackHp: 1800, body: 0.7, bodyF0: 130, bodyF1: 70, bodyTau: 0.04, mid: 0.9, midF: 1400, midTau: 0.03, tail: 0.2, tailTau: 0.15, tailLp: 1300, dur: 0.6 },
  shotgun: { crack: 0.8, crackHp: 1000, body: 1, bodyF0: 70, bodyF1: 38, bodyTau: 0.09, mid: 1, midF: 800, midTau: 0.08, tail: 0.5, tailTau: 0.35, tailLp: 900, dur: 1 },
  launcher: { crack: 0.15, crackHp: 2500, body: 1, bodyF0: 150, bodyF1: 80, bodyTau: 0.03, mid: 0.35, midF: 600, midTau: 0.02, tail: 0.1, tailTau: 0.1, tailLp: 800, dur: 0.5 },
};

type Mono = Float32Array;
type Stereo = [Float32Array, Float32Array];

const nextFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export class SoundBank {
  private readonly buffers = new Map<string, AudioBuffer[]>();
  private readonly sr: number;
  private seed = 1;

  private constructor(private readonly ctx: BaseAudioContext) {
    this.sr = ctx.sampleRate;
  }

  /** Synthesises everything, yielding between groups so the loading screen stays responsive. */
  static async create(ctx: BaseAudioContext, onProgress?: (f: number) => void): Promise<SoundBank> {
    const bank = new SoundBank(ctx);
    const groups: (() => void)[] = [
      () => bank.makeGuns(),
      () => bank.makeExplosions(),
      () => bank.makeImpacts(),
      () => bank.makeSteps(),
      () => bank.makeMechanical(),
      () => bank.makeBody(),
      () => bank.makeRadioAndRotor(),
      () => bank.makeBirds(),
      () => bank.makeAmbienceDay(),
      () => bank.makeAmbienceDusk(),
      () => bank.makeRainRiver(),
    ];
    for (let i = 0; i < groups.length; i++) {
      (groups[i] as () => void)();
      onProgress?.((i + 1) / groups.length);
      await nextFrame();
    }
    return bank;
  }

  /** All variants of a sound (empty if unknown). */
  get(name: string): AudioBuffer[] {
    return this.buffers.get(name) ?? [];
  }

  /** A random variant. */
  pick(name: string): AudioBuffer | null {
    const list = this.buffers.get(name);
    if (!list || list.length === 0) return null;
    return list[Math.floor(Math.random() * list.length)] as AudioBuffer;
  }

  // ---------------------------------------------------------------- helpers

  private rng(): Rng {
    return new Rng(this.seed++ * 7919);
  }

  private add(name: string, data: Mono | Stereo): void {
    const stereo = Array.isArray(data);
    const len = stereo ? data[0].length : data.length;
    const buf = this.ctx.createBuffer(stereo ? 2 : 1, len, this.sr);
    if (stereo) {
      buf.copyToChannel(data[0] as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(data[1] as Float32Array<ArrayBuffer>, 1);
    } else {
      buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    }
    const list = this.buffers.get(name) ?? [];
    list.push(buf);
    this.buffers.set(name, list);
  }

  /** Decaying sine partials (metallic clicks and pings). */
  private partials(dur: number, freqs: number[], tau: number, rng: Rng, amp = 1): Mono {
    const sr = this.sr;
    const det = freqs.map((f) => f * rng.range(0.97, 1.03));
    const taus = freqs.map((_, i) => tau * (1 - i * 0.12) * rng.range(0.8, 1.2));
    return render(dur, sr, (t) => {
      let s = 0;
      for (let k = 0; k < det.length; k++) s += Math.sin(2 * Math.PI * (det[k] as number) * t) * Math.exp(-t / (taus[k] as number)) / (k + 1);
      return s * amp;
    });
  }

  /** Band-limited noise burst with an attack/decay envelope. */
  private burst(dur: number, rng: Rng, type: 'lowpass' | 'highpass' | 'bandpass', freq: number | ((t: number) => number), q: number, attack: number, tau: number): Mono {
    const n = noise(Math.floor(dur * this.sr), rng);
    filter(n, type, freq, q, this.sr);
    for (let i = 0; i < n.length; i++) n[i] = (n[i] as number) * ad(i / this.sr, attack, tau);
    return n;
  }

  private click(rng: Rng, freqs: number[], tau: number, noiseAmt = 0.5, dur = 0.08): Mono {
    const out = this.partials(dur, freqs, tau, rng);
    mix(out, this.burst(dur, rng, 'highpass', 3000, 0.7, 0.0003, 0.004), noiseAmt);
    return out;
  }

  // ---------------------------------------------------------------- weapons

  private gunshot(p: GunParams, rng: Rng): Mono {
    const sr = this.sr;
    const n = Math.floor(p.dur * sr);
    const out = new Float32Array(n);
    mix(out, this.burst(0.08, rng, 'highpass', p.crackHp, 0.7, 0.0002, 0.006), p.crack * 1.4);
    // Broadband snap that carries the report on small speakers.
    mix(out, this.burst(0.2, rng, 'bandpass', 3500, 0.5, 0.0003, 0.018), p.crack * 0.9);
    mix(out, this.burst(0.4, rng, 'bandpass', p.midF * rng.range(0.92, 1.08), 0.8, 0.0005, p.midTau), p.mid * 2.2);
    let phase = 0;
    const body = render(0.4, sr, (t) => {
      const f = p.bodyF1 + (p.bodyF0 - p.bodyF1) * Math.exp(-t / 0.03);
      phase += (2 * Math.PI * f) / sr;
      return Math.sin(phase) * ad(t, 0.001, p.bodyTau);
    });
    mix(out, body, p.body);
    mix(out, this.burst(0.5, rng, 'lowpass', 400, 0.7, 0.001, p.bodyTau * 1.8), p.body * 0.9);
    mix(out, this.burst(p.dur, rng, 'lowpass', p.tailLp, 0.7, 0.002, p.tailTau), p.tail);
    return fadeEdges(normalize(out, 0.95), sr, 0.0002, 0.05);
  }

  private makeGuns(): void {
    for (const [name, p] of Object.entries(GUNS)) {
      for (let v = 0; v < 3; v++) this.add(`gun_${name}`, this.gunshot(p, this.rng()));
    }
    for (let v = 0; v < 2; v++) this.add('gun_rocket', this.rocketLaunch(this.rng()));
  }

  /** B40 launch: a hard bang from the booster charge, then the sustainer motor roaring away. */
  private rocketLaunch(rng: Rng): Mono {
    const sr = this.sr;
    const out = new Float32Array(Math.floor(1.8 * sr));
    mix(out, this.burst(0.08, rng, 'highpass', 1500, 0.7, 0.0002, 0.008), 1.2);
    mix(out, this.burst(0.6, rng, 'lowpass', 500, 0.7, 0.001, 0.07), 2.2);
    let ph = 0;
    mix(out, render(0.4, sr, (t) => {
      ph += (2 * Math.PI * (60 + 70 * Math.exp(-t / 0.03))) / sr;
      return Math.sin(ph) * ad(t, 0.001, 0.07);
    }), 1);
    // Roar fading out as the rocket flies off (pitch falling slightly).
    mix(out, this.burst(1.7, rng, 'bandpass', (t) => 1400 - 500 * t, 0.6, 0.05, 0.55), 1.1, Math.floor(0.03 * sr));
    mix(out, this.burst(1.7, rng, 'lowpass', 700, 0.7, 0.05, 0.6), 0.8, Math.floor(0.03 * sr));
    return fadeEdges(normalize(out, 0.95), sr, 0.0002, 0.25);
  }

  private makeExplosions(): void {
    const sr = this.sr;
    for (let v = 0; v < 2; v++) {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(2.8 * sr));
      mix(out, this.burst(0.1, rng, 'highpass', 1200, 0.7, 0.0003, 0.012), 1.2);
      mix(out, this.burst(2.2, rng, 'lowpass', (t) => 200 + 3800 * Math.exp(-t / 0.18), 0.8, 0.002, 0.35), 2.2);
      mix(out, this.burst(1.5, rng, 'bandpass', (t) => 450 + 900 * Math.exp(-t / 0.3), 0.7, 0.002, 0.28), 2.4);
      let ph = 0;
      mix(out, render(1.6, sr, (t) => {
        ph += (2 * Math.PI * (28 + 22 * Math.exp(-t / 0.15))) / sr;
        return Math.sin(ph) * ad(t, 0.004, 0.4);
      }), 0.9);
      mix(out, this.burst(2.8, rng, 'lowpass', 140, 0.7, 0.05, 0.9), 1.2);
      // Debris pattering down.
      for (let k = 0; k < 24; k++) {
        const at = Math.floor(rng.range(0.25, 1.8) * sr);
        mix(out, this.burst(0.03, rng, 'bandpass', rng.range(800, 3000), 1.2, 0.0005, 0.006), rng.range(0.05, 0.2) * (1 - at / out.length), at);
      }
      this.add('explosion', fadeEdges(normalize(out, 0.95), sr, 0.0002, 0.3));
    }
    // Far-off artillery for the ambience: only the rolling low end survives the distance.
    for (let v = 0; v < 2; v++) {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(3.5 * sr));
      mix(out, this.burst(3.5, rng, 'lowpass', 220, 0.7, 0.03, 0.7), 1.5);
      let ph = 0;
      mix(out, render(2, sr, (t) => {
        ph += (2 * Math.PI * 34) / sr;
        return Math.sin(ph) * ad(t, 0.02, 0.5);
      }), 0.8);
      // Echoes rolling back from the hills.
      mix(out, this.burst(2.5, rng, 'lowpass', 160, 0.7, 0.05, 0.6), 0.7, Math.floor(0.7 * sr));
      this.add('distant_boom', fadeEdges(normalize(out, 0.9), sr, 0.01, 0.5));
    }
    // Incoming artillery shell: a falling whistle with a little air noise, growing louder.
    for (let v = 0; v < 2; v++) {
      const rng = this.rng();
      const dur = 1.25;
      const f0 = rng.range(1500, 1800);
      const f1 = rng.range(520, 640);
      let ph = 0;
      const out = render(dur, sr, (t) => {
        const k = t / dur;
        ph += (2 * Math.PI * (f0 + (f1 - f0) * k * k)) / sr;
        return Math.sin(ph) * (0.15 + 0.85 * k * k) * (1 - Math.max(0, (t - dur + 0.04) / 0.04));
      });
      mix(out, this.burst(dur, rng, 'bandpass', (t) => 2400 - 1400 * (t / dur), 1.5, dur * 0.8, 0.05), 0.25);
      this.add('incoming', fadeEdges(normalize(out, 0.8), sr, 0.05, 0.01));
    }
  }

  private makeImpacts(): void {
    const sr = this.sr;
    for (let v = 0; v < 3; v++) {
      const rng = this.rng();
      const dirt = this.burst(0.15, rng, 'lowpass', 900, 0.7, 0.0005, 0.02);
      mix(dirt, render(0.1, sr, (t) => Math.sin(2 * Math.PI * 120 * t) * ad(t, 0.001, 0.03)), 0.6);
      mix(dirt, this.burst(0.05, rng, 'highpass', 3000, 0.7, 0.0003, 0.005), 0.4);
      this.add('imp_dirt', fadeEdges(normalize(dirt, 0.8), sr));
      const sand = this.burst(0.15, rng, 'lowpass', 500, 0.7, 0.0008, 0.03);
      mix(sand, this.burst(0.12, rng, 'bandpass', 1800, 1, 0.002, 0.03), 0.3);
      this.add('imp_sandbag', fadeEdges(normalize(sand, 0.8), sr));
    }
    for (let v = 0; v < 2; v++) {
      const rng = this.rng();
      const wood = this.burst(0.15, rng, 'bandpass', 700, 3, 0.0005, 0.03);
      mix(wood, this.partials(0.15, [420, 950, 1630], 0.04, rng), 0.5);
      this.add('imp_wood', fadeEdges(normalize(wood, 0.8), sr));
      const metal = this.partials(0.5, [1850, 3020, 4410, 6230], 0.22, rng);
      mix(metal, this.burst(0.05, rng, 'highpass', 4000, 0.7, 0.0002, 0.003), 0.7);
      this.add('imp_metal', fadeEdges(normalize(metal, 0.7), sr));
      let ph = 0;
      const water = render(0.3, sr, (t) => {
        ph += (2 * Math.PI * (400 + 1000 * Math.min(1, t / 0.03))) / sr;
        return Math.sin(ph) * ad(t, 0.002, 0.03);
      });
      mix(water, this.burst(0.3, rng, 'bandpass', 2500, 0.8, 0.002, 0.08), 0.8);
      this.add('imp_water', fadeEdges(normalize(water, 0.8), sr));
      const flesh = this.burst(0.15, rng, 'lowpass', 400, 0.8, 0.001, 0.04);
      mix(flesh, render(0.12, sr, (t) => Math.sin(2 * Math.PI * 90 * t) * ad(t, 0.001, 0.04)), 0.6);
      this.add('imp_flesh', fadeEdges(normalize(flesh, 0.8), sr));
      const leaf = this.burst(0.2, rng, 'highpass', 2500, 0.7, 0.001, 0.05);
      mix(leaf, this.burst(0.1, rng, 'lowpass', 600, 0.7, 0.001, 0.02), 0.4);
      this.add('imp_foliage', fadeEdges(normalize(leaf, 0.7), sr));
    }
    // Bullet passing close: a supersonic snap and a falling whizz.
    for (let v = 0; v < 3; v++) {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(0.35 * sr));
      const snapLen = Math.floor(0.0012 * sr);
      for (let i = 0; i < snapLen; i++) out[i] = i < snapLen / 2 ? 0.9 : -0.9;
      const f0 = rng.range(2400, 3200);
      mix(out, this.burst(0.32, rng, 'bandpass', (t) => f0 * (0.4 + 0.6 * Math.exp(-t / 0.08)), 2.5, 0.01, 0.06), 1.6, Math.floor(0.004 * sr));
      this.add('whiz', fadeEdges(normalize(out, 0.85), sr, 0.0001, 0.05));
    }
  }

  private makeSteps(): void {
    const sr = this.sr;
    for (let v = 0; v < 4; v++) {
      const rng = this.rng();
      // Dirt: a few grains of crunch over a soft heel thud.
      const dirt = render(0.2, sr, (t) => Math.sin(2 * Math.PI * 140 * t) * ad(t, 0.003, 0.025) * 0.5);
      for (let k = 0; k < 8; k++) mix(dirt, this.burst(0.02, rng, 'highpass', 2500, 0.7, 0.0005, 0.004), rng.range(0.15, 0.4), Math.floor(rng.range(0, 0.045) * sr));
      this.add('step_dirt', fadeEdges(normalize(dirt, 0.7), sr));
      const grass = this.burst(0.22, rng, 'bandpass', 3000, 0.8, 0.012, 0.05);
      mix(grass, this.burst(0.1, rng, 'lowpass', 250, 0.7, 0.003, 0.02), 0.5);
      this.add('step_grass', fadeEdges(normalize(grass, 0.6), sr));
      const foliage = this.burst(0.35, rng, 'bandpass', 2200, 0.7, 0.015, 0.1);
      if (rng.next() < 0.5) mix(foliage, this.partials(0.04, [1900, 3100], 0.006, rng), 0.5, Math.floor(rng.range(0.02, 0.08) * sr));
      this.add('step_foliage', fadeEdges(normalize(foliage, 0.6), sr));
      const mud = this.burst(0.25, rng, 'lowpass', 300, 0.8, 0.004, 0.04);
      mix(mud, this.burst(0.3, rng, 'bandpass', (t) => 300 + 2000 * t * t * 10, 3, 0.03, 0.06), 0.9, Math.floor(0.03 * sr));
      this.add('step_mud', fadeEdges(normalize(mud, 0.7), sr));
      const water = this.burst(0.4, rng, 'bandpass', (t) => 1300 - 1500 * t, 1, 0.006, 0.1);
      for (let k = 0; k < 4; k++) {
        const f = rng.range(600, 1500);
        let ph = 0;
        mix(water, render(0.04, sr, (t) => {
          ph += (2 * Math.PI * f * (1 + t * 8)) / sr;
          return Math.sin(ph) * ad(t, 0.002, 0.012);
        }), 0.3, Math.floor(rng.range(0.03, 0.2) * sr));
      }
      this.add('step_water', fadeEdges(normalize(water, 0.7), sr));
      const wood = this.partials(0.15, [180, 410, 870], 0.035, rng);
      mix(wood, this.burst(0.08, rng, 'bandpass', 900, 1.5, 0.0005, 0.015), 0.6);
      this.add('step_wood', fadeEdges(normalize(wood, 0.7), sr));
    }
  }

  private makeMechanical(): void {
    const sr = this.sr;
    const rng = this.rng();
    const at = (s: number): number => Math.floor(s * sr);
    this.add('dry', fadeEdges(normalize(this.click(rng, [2900, 4700, 7100], 0.012, 0.6, 0.06), 0.6), sr));
    const magOut = this.click(rng, [1800, 3300], 0.02, 0.6, 0.3);
    mix(magOut, this.burst(0.08, rng, 'bandpass', 2000, 1, 0.01, 0.025), 0.6, at(0.02));
    mix(magOut, this.click(rng, [900, 2100], 0.03, 0.3, 0.1), 0.6, at(0.14));
    this.add('mag_out', fadeEdges(normalize(magOut, 0.6), sr));
    const magIn = this.burst(0.06, rng, 'bandpass', 1800, 1, 0.01, 0.02);
    const magInLen = Math.floor(0.25 * sr);
    const magInFull = new Float32Array(magInLen);
    mix(magInFull, magIn, 0.5);
    mix(magInFull, this.click(rng, [1500, 2600, 4100], 0.025, 0.8, 0.12), 1, at(0.05));
    this.add('mag_in', fadeEdges(normalize(magInFull, 0.65), sr));
    const bolt = new Float32Array(at(0.4));
    mix(bolt, this.click(rng, [2200, 3700], 0.015, 0.6, 0.08), 0.7);
    mix(bolt, this.burst(0.09, rng, 'bandpass', 2600, 1.2, 0.01, 0.03), 0.4, at(0.01));
    mix(bolt, this.click(rng, [1400, 2900, 4600], 0.03, 0.9, 0.12), 1, at(0.16));
    this.add('bolt', fadeEdges(normalize(bolt, 0.65), sr));
    const pump = new Float32Array(at(0.45));
    mix(pump, this.burst(0.1, rng, 'bandpass', 1200, 1, 0.01, 0.035), 0.8);
    mix(pump, this.click(rng, [1100, 2300], 0.03, 0.6, 0.1), 0.8, at(0.07));
    mix(pump, this.burst(0.08, rng, 'bandpass', 1500, 1, 0.01, 0.03), 0.6, at(0.17));
    mix(pump, this.click(rng, [1300, 2700, 3900], 0.03, 0.8, 0.1), 1, at(0.24));
    this.add('pump', fadeEdges(normalize(pump, 0.7), sr));
    const shell = this.click(rng, [1700, 3100], 0.02, 0.5, 0.15);
    mix(shell, this.burst(0.06, rng, 'bandpass', 2400, 1, 0.005, 0.015), 0.4, at(0.03));
    this.add('shell_in', fadeEdges(normalize(shell, 0.55), sr));
    this.add('selector', fadeEdges(normalize(this.click(rng, [3500, 5900], 0.008, 0.4, 0.04), 0.45), sr));
    const cloth = this.burst(0.3, rng, 'bandpass', 1500, 0.8, 0.04, 0.07);
    mix(cloth, this.click(rng, [1200, 2500], 0.02, 0.3, 0.08), 0.5, at(0.18));
    this.add('switch', fadeEdges(normalize(cloth, 0.5), sr));
    const pin = this.partials(0.45, [3100, 5300, 7700], 0.14, rng);
    mix(pin, this.click(rng, [2000], 0.01, 0.4, 0.05), 0.5);
    this.add('pin', fadeEdges(normalize(pin, 0.5), sr));
    this.add('throw', fadeEdges(normalize(this.burst(0.35, rng, 'bandpass', (t) => 400 + 3500 * t, 1.2, 0.08, 0.08), 0.6), sr));
    for (let v = 0; v < 2; v++) {
      const r = this.rng();
      const b = this.partials(0.15, [900, 1700, 2600], 0.04, r);
      mix(b, this.burst(0.08, r, 'lowpass', 500, 0.7, 0.001, 0.015), 0.8);
      this.add('bounce', fadeEdges(normalize(b, 0.6), sr));
    }
    for (let v = 0; v < 4; v++) {
      const r = this.rng();
      const c = this.partials(0.18, [r.range(3800, 4600), r.range(6400, 7400), r.range(9000, 9800)], r.range(0.05, 0.1), r);
      this.add('casing', fadeEdges(normalize(c, 0.5), sr));
    }
    const pickup = this.burst(0.3, rng, 'bandpass', 1400, 0.8, 0.03, 0.06);
    mix(pickup, this.partials(0.2, [1600, 2900], 0.05, rng), 0.6, at(0.12));
    this.add('pickup', fadeEdges(normalize(pickup, 0.6), sr));
    this.add('tick', fadeEdges(normalize(this.click(rng, [1800, 3600], 0.012, 0.2, 0.05), 0.5), sr));
    const kill = this.click(rng, [1200, 2400], 0.03, 0.2, 0.1);
    mix(kill, render(0.1, sr, (t) => Math.sin(2 * Math.PI * 220 * t) * ad(t, 0.001, 0.03)), 0.6);
    this.add('tick_kill', fadeEdges(normalize(kill, 0.55), sr));
  }

  private makeBody(): void {
    const sr = this.sr;
    for (let v = 0; v < 2; v++) {
      const rng = this.rng();
      const hurt = this.burst(0.35, rng, 'lowpass', 220, 0.8, 0.002, 0.06);
      mix(hurt, render(0.3, sr, (t) => Math.sin(2 * Math.PI * (60 + 30 * Math.exp(-t / 0.03)) * t) * ad(t, 0.002, 0.07)), 0.9);
      this.add('hurt', fadeEdges(normalize(hurt, 0.8), sr));
      const fall = this.burst(0.6, rng, 'lowpass', 260, 0.8, 0.004, 0.08);
      mix(fall, this.burst(0.5, rng, 'bandpass', 1800, 0.7, 0.02, 0.1), 0.25);
      mix(fall, this.burst(0.3, rng, 'lowpass', 300, 0.8, 0.003, 0.05), 0.6, Math.floor(0.18 * sr));
      this.add('body_fall', fadeEdges(normalize(fall, 0.7), sr));
      const drop = new Float32Array(Math.floor(0.5 * sr));
      for (let k = 0; k < 3; k++) {
        mix(drop, this.partials(0.15, [rng.range(700, 1100), rng.range(1900, 2600)], 0.03, rng), 0.6 / (k + 1), Math.floor((k * 0.09 + rng.range(0, 0.03)) * sr));
        mix(drop, this.burst(0.08, rng, 'lowpass', 600, 0.7, 0.001, 0.015), 0.5 / (k + 1), Math.floor(k * 0.09 * sr));
      }
      this.add('gun_drop', fadeEdges(normalize(drop, 0.6), sr));
    }
    // Heartbeat: lub-dub.
    const beat = new Float32Array(Math.floor(0.6 * this.sr));
    const thump = render(0.2, sr, (t) => Math.sin(2 * Math.PI * 52 * t) * ad(t, 0.008, 0.045));
    mix(beat, thump, 1);
    mix(beat, thump, 0.7, Math.floor(0.16 * sr));
    this.add('heartbeat', fadeEdges(normalize(beat, 0.8), sr));
  }

  private makeRadioAndRotor(): void {
    const sr = this.sr;
    const rng = this.rng();
    const squelch = this.burst(0.16, rng, 'bandpass', 1800, 0.7, 0.002, 0.06);
    mix(squelch, render(0.05, sr, (t) => Math.sin(2 * Math.PI * 1250 * t) * ad(t, 0.001, 0.02)), 0.3);
    this.add('squelch', fadeEdges(normalize(squelch, 0.5), sr));
    // Radio static bed (loop).
    const L = Math.floor(2 * sr);
    const F = Math.floor(0.2 * sr);
    const st = this.burst((L + F) / sr, rng, 'bandpass', 1700, 0.6, 0, 1e9);
    for (let k = 0; k < 60; k++) mix(st, this.burst(0.01, rng, 'highpass', 2000, 0.7, 0.0002, 0.002), rng.range(0.5, 2), Math.floor(rng.range(0, (L + F) / sr) * sr));
    this.add('static', normalize(loopify(st, L, F), 0.4));

    // Rotor: 21 blade passes in exactly 2 s (10.5 Hz) plus turbine whine and tail rotor buzz.
    const len = 2 * sr;
    const over = Math.floor(0.3 * sr);
    const rot = new Float32Array(len + over);
    const period = len / 21;
    for (let k = 0; k < 21; k++) {
      const off = Math.floor(k * period);
      const r = this.rng();
      mix(rot, this.burst(0.25, r, 'lowpass', 520, 0.8, 0.004, 0.035), 1.1, off);
      // Blade slap: the mid-range chop that is heard on any speaker.
      mix(rot, this.burst(0.12, r, 'bandpass', 750, 0.9, 0.002, 0.018), 1.3, off);
      mix(rot, render(0.2, sr, (t) => Math.sin(2 * Math.PI * 78 * t) * ad(t, 0.003, 0.03)), 0.6, off);
    }
    const out = rot.slice(0, len);
    for (let i = 0; i < over; i++) out[i] = (out[i] as number) + (rot[len + i] as number);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      out[i] =
        (out[i] as number) +
        Math.sin(2 * Math.PI * 1150 * t) * 0.03 +
        Math.sin(2 * Math.PI * 2300 * t) * 0.015 +
        (((58 * t) % 1) * 2 - 1) * 0.05;
    }
    this.add('rotor', normalize(out, 0.9));
  }

  private makeBirds(): void {
    const sr = this.sr;
    // 0: descending whistles, repeated.
    {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(1.6 * sr));
      for (let k = 0; k < 3; k++) {
        const f0 = rng.range(2600, 3000);
        let ph = 0;
        mix(out, render(0.28, sr, (t) => {
          ph += (2 * Math.PI * (f0 - 700 * (t / 0.28) + 40 * Math.sin(2 * Math.PI * 30 * t))) / sr;
          return Math.sin(ph) * Math.sin((Math.PI * t) / 0.28);
        }), 0.6, Math.floor(k * 0.45 * sr));
      }
      this.add('bird', fadeEdges(out, sr));
    }
    // 1: fast rising chirps.
    {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(0.9 * sr));
      const n = 10;
      for (let k = 0; k < n; k++) {
        const f = rng.range(4000, 4600) + k * 60;
        let ph = 0;
        mix(out, render(0.025, sr, (t) => {
          ph += (2 * Math.PI * (f + 8000 * t)) / sr;
          return Math.sin(ph) * Math.sin((Math.PI * t) / 0.025);
        }), 0.5, Math.floor(k * 0.055 * sr));
      }
      this.add('bird', fadeEdges(out, sr));
    }
    // 2: two-note call rising in steps.
    {
      const out = new Float32Array(Math.floor(2.4 * sr));
      for (let k = 0; k < 3; k++) {
        const base = 900 * (1 + k * 0.12);
        for (let j = 0; j < 2; j++) {
          const f = j === 0 ? base : base * 1.42;
          mix(out, render(0.26, sr, (t) => Math.sin(2 * Math.PI * f * t) * Math.sin((Math.PI * t) / 0.26) * (1 + 0.3 * Math.sin(2 * Math.PI * 2 * f * t))), 0.45, Math.floor((k * 0.75 + j * 0.3) * sr));
        }
      }
      this.add('bird', fadeEdges(out, sr));
    }
    // 3: harsh squawks.
    {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(0.8 * sr));
      for (let k = 0; k < 2; k++) {
        const sq = render(0.18, sr, (t) => {
          const f = 620 - 200 * t;
          return ((((f * t) % 1) * 2 - 1) * 0.6 + rng.bi() * 0.3) * Math.sin((Math.PI * t) / 0.18);
        });
        filter(sq, 'bandpass', 1400, 1.2, sr);
        mix(out, sq, 1.2, Math.floor(k * 0.32 * sr));
      }
      this.add('bird', fadeEdges(normalize(out, 0.5), sr));
    }
    // 4: soft cooing.
    {
      const out = render(1.3, sr, (t) => {
        const seg = t < 0.5 ? t / 0.5 : t < 0.7 ? 0 : (t - 0.7) / 0.6;
        const env = t < 0.5 ? Math.sin(Math.PI * seg) : t < 0.7 ? 0 : Math.sin(Math.PI * Math.min(1, seg));
        const f = t < 0.5 ? 520 - 40 * seg : 480 - 50 * seg;
        return Math.sin(2 * Math.PI * f * t) * env * (0.7 + 0.3 * Math.sin(2 * Math.PI * 9 * t)) * 0.5;
      });
      this.add('bird', fadeEdges(out, sr));
    }
    // 5: rattle.
    {
      const rng = this.rng();
      const out = new Float32Array(Math.floor(0.7 * sr));
      for (let k = 0; k < 16; k++) mix(out, this.burst(0.02, rng, 'bandpass', 3200, 2, 0.001, 0.005), 0.5 * (1 - k / 20), Math.floor(k * 0.035 * sr));
      this.add('bird', fadeEdges(normalize(out, 0.45), sr));
    }
    // Frogs (dusk).
    for (let v = 0; v < 3; v++) {
      const rng = this.rng();
      const f = rng.range(280, 480);
      const out = new Float32Array(Math.floor(1.2 * sr));
      const croaks = 2 + Math.floor(rng.next() * 3);
      for (let k = 0; k < croaks; k++) {
        mix(out, render(0.22, sr, (t) => {
          const am = 0.5 + 0.5 * Math.sin(2 * Math.PI * rng.range(35, 45) * t);
          return (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * 2 * f * t)) * am * Math.sin((Math.PI * t) / 0.22);
        }), 0.5, Math.floor(k * rng.range(0.28, 0.36) * sr));
      }
      this.add('frog', fadeEdges(normalize(out, 0.5), sr));
    }
  }

  /** Stereo seamless loop from a per-channel generator. */
  private stereoLoop(seconds: number, gen: (rng: Rng, n: number) => Float32Array): Stereo {
    const sr = this.sr;
    const L = Math.floor(seconds * sr);
    const F = Math.floor(0.5 * sr);
    const left = loopify(gen(this.rng(), L + F), L, F);
    const right = loopify(gen(this.rng(), L + F), L, F);
    return [left, right];
  }

  private makeAmbienceDay(): void {
    const sr = this.sr;
    const day = this.stereoLoop(8, (rng, n) => {
      const out = new Float32Array(n);
      // Cicada layers: band-passed noise, pulsed and swelling.
      for (let layer = 0; layer < 3; layer++) {
        const c = noise(n, rng);
        filter(c, 'bandpass', rng.range(4300, 6200), 5, sr);
        const rate = rng.range(22, 34);
        const swell = rng.range(3, 7);
        const ph = rng.range(0, 6.28);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const pulse = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * rate * t), 2);
          const sw = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin((2 * Math.PI * t) / swell + ph), 3);
          c[i] = (c[i] as number) * pulse * sw;
        }
        mix(out, c, 0.5);
      }
      // Leaves and distant air.
      const air = noise(n, rng);
      filter(air, 'lowpass', 500, 0.7, sr);
      for (let i = 0; i < n; i++) air[i] = (air[i] as number) * (0.6 + 0.4 * Math.sin((2 * Math.PI * i) / sr / 5.3));
      mix(out, air, 0.5);
      return normalize(out, 0.5);
    });
    this.add('amb_day', day);
  }

  private makeAmbienceDusk(): void {
    const sr = this.sr;
    const dusk = this.stereoLoop(8, (rng, n) => {
      const out = new Float32Array(n);
      // Crickets: groups of short tone pulses.
      for (let c = 0; c < 4; c++) {
        const f = rng.range(3800, 5200);
        const groupEvery = rng.range(0.3, 0.6);
        const pulses = 2 + Math.floor(rng.next() * 3);
        const offset = rng.range(0, groupEvery);
        const amp = rng.range(0.2, 0.5);
        for (let i = 0; i < n; i++) {
          const t = i / sr + offset;
          const g = t % groupEvery;
          const p = g / 0.028;
          const inPulse = p < pulses && p % 1 < 0.6;
          if (inPulse) out[i] = (out[i] as number) + Math.sin(2 * Math.PI * f * t) * Math.sin(Math.PI * ((p % 1) / 0.6)) * amp;
        }
      }
      // Low insect drone.
      const drone = noise(n, rng);
      filter(drone, 'bandpass', 2600, 3, sr);
      mix(out, drone, 0.25);
      const air = noise(n, rng);
      filter(air, 'lowpass', 350, 0.7, sr);
      mix(out, air, 0.4);
      return normalize(out, 0.5);
    });
    this.add('amb_dusk', dusk);
  }

  private makeRainRiver(): void {
    const sr = this.sr;
    const rain = this.stereoLoop(6, (rng, n) => {
      const out = noise(n, rng);
      filter(out, 'highpass', 500, 0.7, sr);
      filter(out, 'lowpass', 9000, 0.7, sr);
      const low = noise(n, rng);
      filter(low, 'lowpass', 220, 0.7, sr);
      mix(out, low, 0.8);
      // Drips on leaves.
      for (let k = 0; k < n / sr / 0.025; k++) {
        const f = rng.range(1500, 4200);
        const at = Math.floor(rng.next() * (n - 0.02 * sr));
        for (let i = 0; i < 0.02 * sr; i++) {
          const t = i / sr;
          out[at + i] = (out[at + i] as number) + Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.004) * rng.range(0.2, 0.6);
        }
      }
      return normalize(out, 0.5);
    });
    this.add('rain', rain);
    const river = this.stereoLoop(6, (rng, n) => {
      const out = noise(n, rng);
      filter(out, 'lowpass', 700, 0.7, sr);
      const babble = noise(n, rng);
      filter(babble, 'bandpass', 1500, 1.5, sr);
      // Smooth random amplitude for the babbling.
      let a = 0.5;
      let target = 0.5;
      for (let i = 0; i < n; i++) {
        if (i % 2400 === 0) target = rng.range(0.1, 1);
        a += (target - a) * 0.0015;
        babble[i] = (babble[i] as number) * a;
      }
      mix(out, babble, 0.7);
      return normalize(out, 0.5);
    });
    this.add('river', river);
  }
}
