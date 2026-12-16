/** Persisted user settings and graphics presets. */
export type GraphicsQuality = 'low' | 'medium' | 'high';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type TimeOfDay = 'day' | 'dusk';

export interface GameSettings {
  sensitivity: number;
  invertY: boolean;
  fov: number;
  masterVolume: number;
  effectsVolume: number;
  ambienceVolume: number;
  graphics: GraphicsQuality;
  difficulty: Difficulty;
  timeOfDay: TimeOfDay;
  rain: boolean;
  showFps: boolean;
}

export interface GraphicsPreset {
  /** Upper bound for devicePixelRatio. */
  maxPixelRatio: number;
  /** Internal resolution multiplier applied on top of the pixel ratio. */
  renderScale: number;
  shadowCascades: number;
  shadowMapSize: number;
  shadowFar: number;
  ssao: boolean;
  ssaoHalfRes: boolean;
  bloom: boolean;
  godRays: boolean;
  smaa: boolean;
  /** Multiplier for the number of vegetation instances. */
  vegetationDensity: number;
  /** Distance where full detail vegetation switches to low detail. */
  lodDistance: number;
  /** Distance where low detail vegetation is culled. */
  vegetationDistance: number;
  /** Ground cover (grass, ferns) draw distance. */
  groundCoverDistance: number;
  textureSize: number;
  anisotropy: number;
  rainDrops: number;
  cameraFar: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPreset> = {
  low: {
    maxPixelRatio: 1,
    renderScale: 0.85,
    shadowCascades: 2,
    shadowMapSize: 1024,
    shadowFar: 70,
    ssao: false,
    ssaoHalfRes: true,
    bloom: true,
    godRays: false,
    smaa: false,
    vegetationDensity: 0.55,
    lodDistance: 38,
    vegetationDistance: 190,
    groundCoverDistance: 32,
    textureSize: 256,
    anisotropy: 2,
    rainDrops: 2500,
    cameraFar: 700,
  },
  medium: {
    maxPixelRatio: 1.25,
    renderScale: 1,
    shadowCascades: 3,
    shadowMapSize: 1024,
    shadowFar: 110,
    ssao: true,
    ssaoHalfRes: true,
    bloom: true,
    godRays: true,
    smaa: true,
    vegetationDensity: 0.8,
    lodDistance: 55,
    vegetationDistance: 260,
    groundCoverDistance: 48,
    textureSize: 512,
    anisotropy: 4,
    rainDrops: 5000,
    cameraFar: 900,
  },
  high: {
    maxPixelRatio: 2,
    renderScale: 1,
    shadowCascades: 4,
    shadowMapSize: 2048,
    shadowFar: 160,
    ssao: true,
    ssaoHalfRes: false,
    bloom: true,
    godRays: true,
    smaa: true,
    vegetationDensity: 1,
    lodDistance: 75,
    vegetationDistance: 340,
    groundCoverDistance: 65,
    textureSize: 1024,
    anisotropy: 8,
    rainDrops: 9000,
    cameraFar: 1200,
  },
};

const STORAGE_KEY = 'vietnam-fps-settings-v1';

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1,
  invertY: false,
  fov: 75,
  masterVolume: 0.8,
  effectsVolume: 1,
  ambienceVolume: 0.8,
  graphics: 'medium',
  difficulty: 'normal',
  timeOfDay: 'day',
  rain: false,
  showFps: false,
};

export class Settings {
  private data: GameSettings;
  private readonly listeners = new Set<(s: Readonly<GameSettings>, changed: (keyof GameSettings)[]) => void>();

  constructor() {
    this.data = { ...DEFAULT_SETTINGS, ...Settings.load() };
    const params = new URLSearchParams(window.location.search);
    if (params.has('debug')) this.data.showFps = true;
    const q = params.get('quality');
    if (q === 'low' || q === 'medium' || q === 'high') this.data.graphics = q;
  }

  get values(): Readonly<GameSettings> {
    return this.data;
  }

  get preset(): GraphicsPreset {
    return GRAPHICS_PRESETS[this.data.graphics];
  }

  update(patch: Partial<GameSettings>): void {
    const changed: (keyof GameSettings)[] = [];
    for (const key of Object.keys(patch) as (keyof GameSettings)[]) {
      if (patch[key] !== undefined && patch[key] !== this.data[key]) changed.push(key);
    }
    if (changed.length === 0) return;
    this.data = { ...this.data, ...patch };
    this.save();
    for (const fn of this.listeners) fn(this.data, changed);
  }

  onChange(fn: (s: Readonly<GameSettings>, changed: (keyof GameSettings)[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Storage may be unavailable (private mode); settings then only live for this session.
    }
  }

  private static load(): Partial<GameSettings> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return {};
      const out: Partial<GameSettings> = {};
      const src = parsed as Record<string, unknown>;
      for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof GameSettings)[]) {
        const v = src[key];
        if (v !== undefined && typeof v === typeof DEFAULT_SETTINGS[key]) {
          (out as Record<string, unknown>)[key] = v;
        }
      }
      return out;
    } catch {
      return {};
    }
  }
}
