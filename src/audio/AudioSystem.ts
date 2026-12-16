import { AudioListener, type Camera, MathUtils, Quaternion, Vector3 } from 'three';
import { Rng } from './dsp';
import { SoundBank } from './SoundBank';

/**
 * Low-level audio engine: a Three.js AudioListener that follows the camera, effect and ambience
 * buses, a procedural outdoor reverb (with late echoes off the hills), a master muffle filter for
 * pause/death/blast deafness and a limiter. One-shots are cheap Web Audio graphs with distance
 * low-pass filtering and a speed-of-sound delay so far gunfire arrives late and dull.
 */

export type Bus = 'fx' | 'ambience';

export interface PlayOptions {
  /** World position; omit for non-positional (the player's own sounds, UI). */
  position?: Vector3;
  volume?: number;
  rate?: number;
  /** Distance (m) where attenuation starts (inverse model). */
  ref?: number;
  rolloff?: number;
  /** Extra start delay in seconds. */
  delay?: number;
  /** Delay by distance / speed of sound. */
  sonic?: boolean;
  /** Reverb send at close range (grows with distance for positional sounds). */
  reverb?: number;
  /** Air absorption: low-pass that closes with distance. */
  air?: boolean;
  /** Fixed low-pass cutoff (Hz). */
  lowpass?: number;
  bus?: Bus;
  /** Skip the sound when it is further away than this (m). */
  maxDistance?: number;
  /** Lower priority sounds are dropped first when the voice limit is reached. */
  priority?: number;
}

const MAX_VOICES = 40;
const SPEED_OF_SOUND = 343;

export class AudioSystem {
  readonly listener = new AudioListener();
  readonly ctx: AudioContext;
  readonly fx: GainNode;
  readonly ambience: GainNode;
  /** Wet input of the outdoor reverb. */
  readonly reverb: GainNode;
  private readonly muffle: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private voices = 0;
  private muffleFreq = 20000;
  private readonly camPos = new Vector3();
  private readonly camQuat = new Quaternion();
  bank!: SoundBank;

  /** Creates the audio graph and synthesises the sound bank. */
  static async create(onProgress?: (f: number) => void): Promise<AudioSystem> {
    const sys = new AudioSystem();
    sys.bank = await SoundBank.create(sys.ctx, onProgress);
    return sys;
  }

  private constructor() {
    const ctx = this.listener.context;
    this.ctx = ctx;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 8;
    this.compressor.ratio.value = 8;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.2;
    this.listener.setFilter(this.compressor);

    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    this.muffle.Q.value = 0.5;
    this.muffle.connect(this.listener.getInput());

    this.fx = ctx.createGain();
    this.fx.connect(this.muffle);
    this.ambience = ctx.createGain();
    this.ambience.connect(this.muffle);

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createImpulse();
    this.reverb = ctx.createGain();
    this.reverb.gain.value = 0.7;
    this.reverb.connect(convolver);
    convolver.connect(this.fx);

    // Browsers start the context suspended; any user gesture may resume it.
    const resume = (): void => {
      if (ctx.state !== 'running') void ctx.resume();
    };
    window.addEventListener('pointerdown', resume, true);
    window.addEventListener('keydown', resume, true);
    // Silence the jungle while the tab is hidden.
    let wasRunning = false;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        wasRunning = ctx.state === 'running';
        if (wasRunning) void ctx.suspend();
      } else if (wasRunning) {
        void ctx.resume();
      }
    });
  }

  /** Call from a user gesture (menu buttons) to make sure sound starts. */
  resume(): void {
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  get time(): number {
    return this.ctx.currentTime;
  }

  get running(): boolean {
    return this.ctx.state === 'running';
  }

  setVolumes(master: number, effects: number, ambience: number): void {
    this.listener.setMasterVolume(master);
    this.fx.gain.setTargetAtTime(effects, this.ctx.currentTime, 0.02);
    this.ambience.gain.setTargetAtTime(ambience, this.ctx.currentTime, 0.02);
  }

  /** Master low-pass cutoff (Hz); 20000 is open. */
  setMuffle(freq: number, smooth = 0.08): void {
    if (Math.abs(freq - this.muffleFreq) / this.muffleFreq < 0.02) return;
    this.muffleFreq = freq;
    this.muffle.frequency.setTargetAtTime(freq, this.ctx.currentTime, smooth);
  }

  /** Moves the listener to the camera (once per frame). */
  update(camera: Camera): void {
    camera.getWorldPosition(this.camPos);
    camera.getWorldQuaternion(this.camQuat);
    this.listener.position.copy(this.camPos);
    this.listener.quaternion.copy(this.camQuat);
    this.listener.updateMatrixWorld(true);
  }

  get listenerPosition(): Vector3 {
    return this.camPos;
  }

  /** Plays a random variant of `name`. Returns the source (or null when skipped). */
  play(name: string, o: PlayOptions = {}): AudioBufferSourceNode | null {
    const buffer = this.bank.pick(name);
    if (!buffer) return null;
    return this.playBuffer(buffer, o);
  }

  playBuffer(buffer: AudioBuffer, o: PlayOptions = {}): AudioBufferSourceNode | null {
    if (!this.running) return null;
    const ctx = this.ctx;
    const dist = o.position ? o.position.distanceTo(this.camPos) : 0;
    if (o.maxDistance !== undefined && dist > o.maxDistance) return null;
    const priority = o.priority ?? 1;
    // Important sounds (own weapon, close gunfire) may exceed the soft limit, up to a hard cap.
    if (this.voices >= (priority < 2 ? MAX_VOICES : MAX_VOICES * 1.6)) return null;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = o.rate ?? 1;
    const gain = ctx.createGain();
    gain.gain.value = o.volume ?? 1;
    src.connect(gain);
    let node: AudioNode = gain;

    let cutoff = o.lowpass ?? 22000;
    if (o.air && o.position) cutoff = Math.min(cutoff, MathUtils.clamp(20000 * Math.exp(-dist / 110), 700, 20000));
    if (cutoff < 16000) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cutoff;
      lp.Q.value = 0.6;
      node.connect(lp);
      node = lp;
    }

    if (o.position) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = o.ref ?? 4;
      p.rolloffFactor = o.rolloff ?? 1;
      p.maxDistance = 10000;
      p.positionX.value = o.position.x;
      p.positionY.value = o.position.y;
      p.positionZ.value = o.position.z;
      node.connect(p);
      node = p;
    }
    node.connect(o.bus === 'ambience' ? this.ambience : this.fx);

    const baseSend = o.reverb ?? 0;
    const send = o.position ? baseSend + (baseSend > 0 ? MathUtils.clamp(dist / 220, 0, 0.6) : 0) : baseSend;
    if (send > 0.001) {
      const s = ctx.createGain();
      s.gain.value = send;
      node.connect(s);
      s.connect(this.reverb);
    }

    const delay = (o.delay ?? 0) + (o.sonic && o.position ? dist / SPEED_OF_SOUND : 0);
    src.start(ctx.currentTime + delay);
    this.voices++;
    src.onended = () => {
      this.voices--;
      src.disconnect();
      gain.disconnect();
      node.disconnect();
    };
    return src;
  }

  get activeVoices(): number {
    return this.voices;
  }

  /**
   * Outdoor impulse response: a damped diffuse tail (jungle absorbs highs quickly) plus a few
   * discrete late reflections from the surrounding hills, different per ear.
   */
  private createImpulse(): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(3.2 * sr);
    const buf = this.ctx.createBuffer(2, len, sr);
    const rng = new Rng(4242);
    for (let ch = 0; ch < 2; ch++) {
      const d = new Float32Array(len);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        // One-pole low-pass that darkens with time.
        const k = Math.exp((-2 * Math.PI * (7000 * Math.exp(-t / 0.35) + 500)) / sr);
        lp = lp * k + rng.bi() * (1 - k);
        const env = t < 0.01 ? t / 0.01 : Math.exp(-t / 0.42);
        d[i] = lp * env * 1.6;
      }
      const echoes = ch === 0 ? [0.19, 0.47, 0.83, 1.35] : [0.23, 0.55, 0.96, 1.5];
      for (let e = 0; e < echoes.length; e++) {
        const at = Math.floor((echoes[e] as number) * sr);
        const amp = 0.38 / (e + 1.2);
        // Each echo is a short, increasingly dull smear.
        let s = 0;
        const smear = Math.floor((0.025 + e * 0.02) * sr);
        const kk = Math.exp((-2 * Math.PI * (2200 / (e + 1))) / sr);
        for (let i = 0; i < smear * 3 && at + i < len; i++) {
          s = s * kk + rng.bi() * (1 - kk);
          d[at + i] = (d[at + i] as number) + s * amp * 6 * Math.exp(-i / smear);
        }
      }
      buf.copyToChannel(d, ch);
    }
    return buf;
  }
}
