import { Color, DoubleSide, type Material, MeshStandardMaterial, type PerspectiveCamera, type Scene, Vector3, type WebGLRenderer } from 'three';
import { Group, groups, type Physics, type SurfaceType } from '../core/Physics';
import type { Settings } from '../core/Settings';
import { MaterialPatcher } from '../render/MaterialPatcher';
import type { GroundQuery } from '../player/PlayerController';
import { Environment } from './Environment';
import { POI } from './Layout';
import type { StructureMaterial } from './StructureBuilder';
import { Terrain } from './Terrain';
import { createTerrainMaterial } from './TerrainMaterial';
import { TextureLibrary, type PBRTextureSet } from './textures/TextureLibrary';
import type { RecipeName } from './textures/TextureRecipes';
import { createFoliageAtlas } from './vegetation/FoliageAtlas';
import { type FadeRange, type VegMaterialFactory, Vegetation } from './vegetation/Vegetation';
import type { VegMaterialKey } from './vegetation/VegetationModels';
import { Village } from './Village';
import { Water } from './Water';
import { Weather } from './Weather';

export interface WorldContext {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  physics: Physics;
  settings: Settings;
  onProgress: (fraction: number, label: string) => void;
}

const TERRAIN_LAYERS: RecipeName[] = ['jungleFloor', 'mud', 'grass', 'dirtPath', 'rock'];
const SEED = 1968;

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

/** Owns and builds the whole game world; answers ground/water/surface queries. */
export class World implements GroundQuery {
  terrain!: Terrain;
  vegetation!: Vegetation;
  water!: Water;
  village!: Village;
  environment!: Environment;
  weather!: Weather;
  patcher!: MaterialPatcher;
  textures!: TextureLibrary;
  /** Materials shared with other systems (weapons, enemies, effects). */
  readonly sharedMaterials = new Map<string, Material>();
  readonly playerSpawn = new Vector3();

  private constructor(private readonly ctx: WorldContext) {}

  static async create(ctx: WorldContext): Promise<World> {
    const w = new World(ctx);
    await w.build();
    return w;
  }

  private async build(): Promise<void> {
    const { scene, camera, renderer, physics, settings, onProgress } = this.ctx;
    const preset = settings.preset;
    const texSize = preset.textureSize;
    const propSize = Math.min(512, texSize);

    onProgress(0.02, 'Bakar procedurella texturer');
    this.textures = new TextureLibrary(preset.anisotropy);
    const jobs: { name: RecipeName; size: number; seed?: number }[] = [
      ...TERRAIN_LAYERS.map((name, i) => ({ name, size: texSize, seed: 1 + i })),
      ...(['bark', 'palmBark', 'bamboo', 'planks', 'thatch', 'weave', 'sandbag', 'logs', 'rock', 'metal', 'water', 'dirtPath'] as RecipeName[]).map((name) => ({
        name,
        size: propSize,
      })),
      ...(['gunWood', 'fabric', 'skin'] as RecipeName[]).map((name) => ({ name, size: 256 })),
    ];
    await this.textures.bakeAll(jobs, (d, t) => onProgress(0.02 + (d / t) * 0.33, 'Bakar procedurella texturer'));

    onProgress(0.36, 'Genererar terräng');
    await nextFrame();
    this.terrain = new Terrain(SEED);
    this.terrain.addCollider(physics);

    onProgress(0.45, 'Ljus och atmosfär');
    await nextFrame();
    this.environment = new Environment(scene, camera, renderer, preset, settings.values.timeOfDay);
    this.patcher = new MaterialPatcher(this.environment.csm);
    this.environment.attachPatcher(this.patcher);

    const terrainLayers = this.textures.getArray(TERRAIN_LAYERS, texSize, 1);
    const terrainMat = createTerrainMaterial(this.patcher, terrainLayers, this.terrain.splatTexture, Math.min(preset.lodDistance, preset.shadowFar));
    scene.add(this.terrain.buildMeshes(terrainMat, preset.shadowCascades >= 4));

    onProgress(0.5, 'Bygger byn');
    await nextFrame();
    this.village = new Village(this.terrain, physics);
    const structMats = this.createStructureMaterials(propSize);
    for (const m of this.village.build(structMats)) scene.add(m);

    onProgress(0.58, 'Planterar djungeln');
    await nextFrame();
    const vegMats = this.createVegetationMaterials(propSize, texSize >= 1024 ? 2048 : 1024);
    const exclusions = [...this.village.exclusions, { x: POI.lz.x, z: POI.lz.z, r: 26 }, { x: POI.extraction.x, z: POI.extraction.z, r: 22 }];
    this.vegetation = new Vegetation(this.terrain, preset, vegMats, exclusions, SEED);
    this.vegetation.generate(physics);
    scene.add(this.vegetation.root);

    onProgress(0.82, 'Vatten');
    await nextFrame();
    const waterTex = this.textures.get('water', propSize);
    this.water = new Water(this.terrain, this.patcher, waterTex.normalMap);
    scene.add(this.water.river, this.water.paddies);

    this.weather = new Weather(scene, preset.rainDrops);
    this.weather.setRain(settings.values.rain, true);
    this.environment.setRain(this.weather.wetness);

    this.playerSpawn.set(POI.lz.x + 4, this.terrain.heightAt(POI.lz.x + 4, POI.lz.z - 4) + 0.1, POI.lz.z - 4);
    onProgress(0.9, 'Kompilerar shaders');
    await nextFrame();
  }

  private pbr(set: PBRTextureSet, opts: { color?: number; roughness?: number; metalness?: number; repeat?: number } = {}): MeshStandardMaterial {
    const m = new MeshStandardMaterial({
      map: set.map,
      normalMap: set.normalMap,
      roughnessMap: set.ormMap,
      aoMap: set.ormMap,
      aoMapIntensity: 1,
      roughness: opts.roughness ?? 1,
      metalness: opts.metalness ?? 0,
      color: new Color(opts.color ?? 0xffffff),
    });
    return m;
  }

  private createStructureMaterials(size: number): Record<StructureMaterial, Material> {
    const p = this.patcher;
    const t = this.textures;
    const mats: Record<StructureMaterial, Material> = {
      planks: p.patch(this.pbr(t.get('planks', size)), { wetness: true }),
      weave: p.patch(this.pbr(t.get('weave', size)), { wetness: true }),
      thatch: p.patch(this.pbr(t.get('thatch', size)), { wetness: true }),
      pole: p.patch(this.pbr(t.get('bark', size), { color: 0xb8a890 }), { wetness: true }),
      sandbag: p.patch(this.pbr(t.get('sandbag', size)), { wetness: true }),
      logs: p.patch(this.pbr(t.get('logs', size)), { wetness: true }),
      dirt: p.patch(this.pbr(t.get('dirtPath', size), { color: 0x9a8a78 }), { wetness: true }),
      metal: p.patch(this.pbr(t.get('metal', size), { metalness: 0.6, color: 0x55584a }), { wetness: true }),
      crate: p.patch(this.pbr(t.get('planks', size), { color: 0x8f9a68 }), { wetness: true }),
    };
    for (const [k, v] of Object.entries(mats)) this.sharedMaterials.set(k, v);
    return mats;
  }

  /**
   * Returns a factory for vegetation materials. Species with a short draw distance get their own
   * variant that fades instances out with distance (same shader program, different uniforms).
   */
  private createVegetationMaterials(size: number, atlasSize: number): VegMaterialFactory {
    const p = this.patcher;
    const t = this.textures;
    const atlas = createFoliageAtlas(atlasSize);
    const make = (key: VegMaterialKey, fade: FadeRange | null): Material => {
      const opts = { wind: true, wetness: true, fade: fade ?? undefined };
      switch (key) {
        case 'bark':
        case 'palmBark':
        case 'bamboo': {
          const m = this.pbr(t.get(key, size));
          m.vertexColors = true;
          return p.patch(m, opts);
        }
        case 'rock': {
          const m = this.pbr(t.get('rock', size));
          m.vertexColors = true;
          return p.patch(m, opts);
        }
        case 'foliage': {
          const m = new MeshStandardMaterial({
            map: atlas.map,
            alphaTest: 0.42,
            side: DoubleSide,
            roughness: 0.72,
            metalness: 0,
            vertexColors: true,
            color: new Color(0.95, 1.0, 0.92),
          });
          m.shadowSide = DoubleSide;
          return p.patch(m, { ...opts, foliage: true });
        }
      }
    };
    const cache = new Map<string, Material>();
    return (key, fade) => {
      const id = fade ? `${key}|${fade.near.toFixed(1)}|${fade.far.toFixed(1)}` : key;
      let m = cache.get(id);
      if (!m) {
        m = make(key, fade);
        cache.set(id, m);
        this.sharedMaterials.set(`veg-${id}`, m);
      }
      return m;
    };
  }

  // ------------------------------------------------------------------ GroundQuery

  waterDepth(x: number, z: number): number {
    return this.water.depthAt(x, z);
  }

  surfaceAt(x: number, z: number, y?: number): SurfaceType {
    if (y !== undefined && y - this.terrain.heightAt(x, z) > 0.2) {
      const hit = this.ctx.physics.raycast(new Vector3(x, y + 0.3, z), new Vector3(0, -1, 0), 0.8, groups(Group.PLAYER, Group.WORLD));
      if (hit?.info) return hit.info.surface;
    }
    return this.terrain.surfaceAt(x, z);
  }

  heightAt(x: number, z: number): number {
    return this.terrain.heightAt(x, z);
  }

  // ------------------------------------------------------------------ runtime

  update(dt: number, camera: PerspectiveCamera, time: number): void {
    this.patcher.uniforms.uTime.value = time;
    this.weather.update(dt, camera);
    this.environment.setRain(this.weather.wetness);
    this.environment.update(camera, time);
    this.terrain.update(camera);
    this.vegetation.update(camera);
  }
}
