import {
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  type Texture,
  UnsignedByteType,
} from 'three';
import { bakeRecipe, type GeneratedMaps, type RecipeName } from './TextureRecipes';

export interface PBRTextureSet {
  map: Texture;
  normalMap: Texture;
  /** Packed AO (R), roughness (G), height (B). Use as aoMap and roughnessMap. */
  ormMap: Texture;
}

export interface ArrayTextureSet {
  albedo: DataArrayTexture;
  normal: DataArrayTexture;
  orm: DataArrayTexture;
  layers: number;
}

/**
 * Bakes procedural PBR textures, in parallel on a small Web Worker pool when available,
 * and turns them into three.js textures.
 */
export class TextureLibrary {
  private readonly cache = new Map<string, GeneratedMaps>();
  private readonly textures = new Map<string, PBRTextureSet>();
  private readonly workers: Worker[] = [];
  private nextId = 1;
  private readonly pending = new Map<number, (m: GeneratedMaps) => void>();
  private rr = 0;

  constructor(
    private readonly anisotropy: number,
    workerCount = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1)),
  ) {
    try {
      for (let i = 0; i < workerCount; i++) {
        const w = new Worker(new URL('./textureWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ id: number; maps: GeneratedMaps }>) => {
          const cb = this.pending.get(e.data.id);
          if (cb) {
            this.pending.delete(e.data.id);
            cb(e.data.maps);
          }
        };
        this.workers.push(w);
      }
    } catch (err) {
      console.warn('Texture workers unavailable, baking on the main thread', err);
    }
  }

  private key(name: RecipeName, size: number, seed: number): string {
    return `${name}:${size}:${seed}`;
  }

  /** Bakes several recipes in parallel; resolves once all are cached. */
  async bakeAll(jobs: { name: RecipeName; size: number; seed?: number }[], onProgress?: (done: number, total: number) => void): Promise<void> {
    let done = 0;
    const total = jobs.length;
    await Promise.all(
      jobs.map(async (j) => {
        await this.bake(j.name, j.size, j.seed ?? 1);
        done++;
        onProgress?.(done, total);
      }),
    );
  }

  private bake(name: RecipeName, size: number, seed: number): Promise<GeneratedMaps> {
    const k = this.key(name, size, seed);
    const hit = this.cache.get(k);
    if (hit) return Promise.resolve(hit);
    if (this.workers.length === 0) {
      const maps = bakeRecipe(name, size, seed);
      this.cache.set(k, maps);
      return Promise.resolve(maps);
    }
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.pending.set(id, (maps) => {
        this.cache.set(k, maps);
        resolve(maps);
      });
      const w = this.workers[this.rr++ % this.workers.length] as Worker;
      w.postMessage({ id, name, size, seed });
    });
  }

  private getMaps(name: RecipeName, size: number, seed: number): GeneratedMaps {
    const k = this.key(name, size, seed);
    let maps = this.cache.get(k);
    if (!maps) {
      maps = bakeRecipe(name, size, seed);
      this.cache.set(k, maps);
    }
    return maps;
  }

  /** Returns tileable PBR textures for a recipe (baked synchronously if it was not pre-baked). */
  get(name: RecipeName, size: number, seed = 1): PBRTextureSet {
    const k = this.key(name, size, seed);
    const existing = this.textures.get(k);
    if (existing) return existing;
    const maps = this.getMaps(name, size, seed);
    const set: PBRTextureSet = {
      map: this.makeTexture(maps.albedo, size, true),
      normalMap: this.makeTexture(maps.normal, size, false),
      ormMap: this.makeTexture(maps.orm, size, false),
    };
    this.textures.set(k, set);
    return set;
  }

  /** Packs several recipes of the same size into texture arrays (used by the terrain splat shader). */
  getArray(names: RecipeName[], size: number, seed = 1): ArrayTextureSet {
    const layers = names.length;
    const layerBytes = size * size * 4;
    const albedo = new Uint8Array(layerBytes * layers);
    const normal = new Uint8Array(layerBytes * layers);
    const orm = new Uint8Array(layerBytes * layers);
    names.forEach((n, i) => {
      const m = this.getMaps(n, size, seed + i);
      albedo.set(m.albedo, i * layerBytes);
      normal.set(m.normal, i * layerBytes);
      orm.set(m.orm, i * layerBytes);
    });
    const make = (data: Uint8Array, srgb: boolean): DataArrayTexture => {
      const t = new DataArrayTexture(data, size, size, layers);
      t.format = RGBAFormat;
      t.type = UnsignedByteType;
      t.wrapS = t.wrapT = RepeatWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = this.anisotropy;
      t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    return { albedo: make(albedo, true), normal: make(normal, false), orm: make(orm, false), layers };
  }

  private makeTexture(data: Uint8Array, size: number, srgb: boolean): DataTexture {
    const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = this.anisotropy;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.needsUpdate = true;
    return t;
  }

  /** Releases the CPU-side caches and terminates the workers once all textures were created. */
  finish(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.cache.clear();
  }
}
