import { Color, type Material, PerspectiveCamera, Scene, Vector3 } from 'three';
import { CoverIndex } from '../ai/CoverIndex';
import { EnemyManager } from '../ai/EnemyManager';
import { createSquadSpawns } from '../ai/EnemySpawns';
import { DIFFICULTY } from '../ai/EnemyTypes';
import { Navigation } from '../ai/navigation/Navigation';
import { collectNavSource } from '../ai/navigation/NavSource';
import { DamageSystem } from '../combat/Damage';
import { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { Input } from '../core/Input';
import { clamp, DEG2RAD } from '../core/math';
import { Group, groups, Physics } from '../core/Physics';
import { Settings } from '../core/Settings';
import { Effects } from '../fx/Effects';
import { PlayerController } from '../player/PlayerController';
import { PlayerCamera } from '../player/PlayerCamera';
import { PlayerHealth } from '../player/PlayerHealth';
import { PostProcessing } from '../render/PostProcessing';
import { Renderer } from '../render/Renderer';
import { DamageIndicator } from '../ui/DamageIndicator';
import { DebugOverlay } from '../ui/DebugOverlay';
import { Hud } from '../ui/Hud';
import { LoadingScreen } from '../ui/LoadingScreen';
import { Pickups } from '../weapons/Pickups';
import { Projectiles } from '../weapons/Projectiles';
import { Viewmodel } from '../weapons/Viewmodel';
import { SLOT_WEAPONS, type WeaponId } from '../weapons/weaponConfig';
import { createViewMaterials } from '../weapons/WeaponModels';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { POI } from '../world/Layout';
import { World } from '../world/World';

export type GameState = 'loading' | 'menu' | 'playing' | 'paused';

/** Top-level orchestrator: owns all systems and the main loop. */
export class Game {
  state: GameState = 'loading';
  readonly settings = new Settings();
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  /** Scene and camera for the first-person weapon (rendered on top of the world). */
  readonly viewScene = new Scene();
  readonly viewCamera: PerspectiveCamera;
  readonly renderer: Renderer;
  readonly input: Input;
  readonly debug: DebugOverlay;
  private physics!: Physics;
  private world!: World;
  private post!: PostProcessing;
  private player!: PlayerController;
  private playerCamera!: PlayerCamera;
  readonly events = new EventBus<GameEvents>();
  private damage!: DamageSystem;
  private effects!: Effects;
  private viewmodel!: Viewmodel;
  private projectiles!: Projectiles;
  private weapons!: WeaponSystem;
  private pickups!: Pickups;
  private hud!: Hud;
  private nav!: Navigation;
  private enemies!: EnemyManager;
  private health!: PlayerHealth;
  private damageUi!: DamageIndicator;
  /** Game time of the player's last shot (enemies notice muzzle flashes). */
  private lastPlayerShot = -99;
  /** Smoothed sun visibility at the camera (canopy, roofs) for the view model and particles. */
  private sunVis = 1;
  private skyVis = 1;
  private readonly particleLight = new Color();
  private readonly tmpC = new Color();
  private readonly tmpV = new Vector3();
  private lastTime = 0;
  private time = 0;
  /** Debug/test only: when set, the render camera is detached from the player. */
  private freeCam: { position: Vector3; yaw: number; pitch: number } | null = null;

  constructor(private readonly container: HTMLElement) {
    const preset = this.settings.preset;
    this.renderer = new Renderer(container, preset);
    this.camera = new PerspectiveCamera(this.settings.values.fov, 1, 0.06, preset.cameraFar);
    this.viewCamera = new PerspectiveCamera(55, 1, 0.01, 10);
    this.renderer.onResize((w, h) => {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.viewCamera.aspect = w / h;
      this.viewCamera.updateProjectionMatrix();
      this.post?.setSize(w, h);
    });
    this.renderer.resize();
    this.input = new Input(this.renderer.canvas);
    this.debug = new DebugOverlay(container);
    this.debug.setVisible(this.settings.values.showFps);
    this.input.onPointerLockLost = () => {
      if (this.state === 'playing') this.state = 'paused';
    };
  }

  async init(): Promise<void> {
    const loading = new LoadingScreen(this.container);
    this.physics = await Physics.create();
    this.world = await World.create({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer.webgl,
      physics: this.physics,
      settings: this.settings,
      onProgress: (f, label) => loading.set(f, label),
    });

    this.player = new PlayerController(this.physics, this.world, this.world.playerSpawn);
    this.playerCamera = new PlayerCamera(this.camera, this.physics);
    this.playerCamera.baseFov = this.settings.values.fov;
    this.playerCamera.sensitivity = this.settings.values.sensitivity;
    this.playerCamera.invertY = this.settings.values.invertY;
    // Face north-east towards the river.
    this.playerCamera.yaw = -Math.PI * 0.25;
    this.player.onLand = (v) => this.playerCamera.landed(v);

    this.post = new PostProcessing(this.renderer.webgl, this.scene, this.camera, this.viewScene, this.viewCamera, this.settings.preset);
    this.post.setSize(this.renderer.width, this.renderer.height);

    this.createCombat();
    loading.set(0.92, 'Fiender och navigering');
    await this.createEnemies();

    // Warm up: place camera, fill vegetation buffers and compile shaders before the first frame.
    this.playerCamera.update(0, this.input, this.player, false);
    this.world.update(0, this.camera, 0);
    loading.set(0.94, 'Kompilerar shaders');
    this.viewmodel.prewarm(true);
    this.projectiles.prewarm(true);
    this.enemies.renderer.prewarm(true);
    await this.renderer.webgl.compileAsync(this.scene, this.camera);
    await this.renderer.webgl.compileAsync(this.viewScene, this.viewCamera);
    this.viewmodel.prewarm(false);
    this.projectiles.prewarm(false);
    this.enemies.renderer.prewarm(false);
    this.world.textures.finish();
    loading.set(1, 'Klar');
    loading.hide();
    this.state = 'menu';
  }

  /** Weapons, effects, damage and the HUD. */
  private createCombat(): void {
    const world = this.world;
    this.damage = new DamageSystem(this.physics);
    this.effects = new Effects(this.physics, world, world.patcher);
    this.scene.add(this.effects.root);

    const propSize = Math.min(512, this.settings.preset.textureSize);
    const mats = createViewMaterials({
      metal: world.textures.get('metal', propSize),
      wood: world.textures.get('gunWood', 256),
      fabric: world.textures.get('fabric', 256),
      skin: world.textures.get('skin', 256),
    });
    const ids: WeaponId[] = [...SLOT_WEAPONS, 'grenade'];
    this.viewmodel = new Viewmodel(this.viewScene, mats, ids);

    const waterSurfaceAt = (x: number, z: number): number => world.water.surfaceAt(x, z);
    this.projectiles = new Projectiles(
      this.physics,
      { heightAt: (x, z) => world.heightAt(x, z), waterSurfaceAt },
      this.effects,
      this.damage,
      this.events,
      world.patcher,
      this.player.collider,
    );
    this.scene.add(this.projectiles.root);
    this.projectiles.onExplosion = (pos, radius) => {
      const d = pos.distanceTo(this.camera.position);
      const k = clamp(1 - d / (radius * 6), 0, 1);
      if (k > 0) this.playerCamera.addShake(0.3 + k * k * 1.2);
    };

    this.weapons = new WeaponSystem({
      physics: this.physics,
      player: this.player,
      playerCamera: this.playerCamera,
      camera: this.camera,
      viewCamera: this.viewCamera,
      viewmodel: this.viewmodel,
      effects: this.effects,
      projectiles: this.projectiles,
      events: this.events,
      world: { waterSurfaceAt },
    });

    // Ammunition caches: landing zone, along the route and in the village.
    const cachePos = (x: number, z: number, yaw: number): { position: Vector3; yaw: number } => ({
      position: new Vector3(x, world.heightAt(x, z), z),
      yaw,
    });
    const caches = [
      cachePos(POI.lz.x + 9, POI.lz.z - 2, 0.4),
      cachePos(POI.riverCrossing.x - 14, POI.riverCrossing.z + 12, 1.2),
      cachePos(POI.paddies.x - 30, POI.paddies.z + 34, -0.6),
      ...world.village.ammoCaches.map((p, i) => cachePos(p.x, p.z, i * 1.7)),
    ];
    const crateMat = world.sharedMaterials.get('crate') as Material;
    this.pickups = new Pickups(caches, crateMat, world.patcher, this.events);
    this.scene.add(this.pickups.crates, this.pickups.cans);

    this.hud = new Hud(this.container, this.events);
  }

  /** Player health, the navigation mesh, cover and the enemy squads. */
  private async createEnemies(): Promise<void> {
    const world = this.world;
    const events = this.events;
    this.health = new PlayerHealth(this.player, events);
    this.damage.register(this.health);
    const info = this.physics.getInfo(this.player.collider);
    if (info) info.owner = this.health;
    this.damageUi = new DamageIndicator(this.container, events);

    const spawns = createSquadSpawns({ heightAt: (x, z) => world.heightAt(x, z), grassAt: (x, z) => world.vegetation.grassAt(x, z), village: world.village });
    const source = collectNavSource(this.physics, { heights: world.terrain.heights, waterDepth: (x, z) => world.waterDepth(x, z) });
    // Cover is extracted before the source buffers move to the navigation worker.
    const cover = CoverIndex.build(source.obstacles, world.village.cover);
    const interest = [...Object.values(POI), ...spawns.flatMap((s) => s.members.map((m) => ({ x: m.position.x, z: m.position.z })))];
    this.nav = await Navigation.create(source, interest);

    const difficulty = DIFFICULTY[this.settings.values.difficulty];
    this.enemies = new EnemyManager({
      physics: this.physics,
      nav: this.nav,
      cover,
      effects: this.effects,
      events,
      damage: this.damage,
      patcher: world.patcher,
      textures: { fabric: world.textures.get('fabric', 256), skin: world.textures.get('skin', 256) },
      world: {
        heightAt: (x, z) => world.heightAt(x, z),
        waterSurfaceAt: (x, z) => world.water.surfaceAt(x, z),
        sightOcclusion: (a, b) => world.vegetation.sightOcclusion(a, b),
        grassAt: (x, z) => world.vegetation.grassAt(x, z),
      },
      difficulty,
      playerCollider: this.player.collider,
    });
    for (const s of spawns) this.enemies.spawnSquad(s);
    this.scene.add(this.enemies.renderer.root);

    this.player.onStep = (step) =>
      events.emit('footstep', { position: step.position, surface: step.surface, intensity: step.intensity, byPlayer: true });
    events.on('shot', (s) => {
      if (s.byPlayer) this.lastPlayerShot = this.time;
    });
    events.on('playerHit', (h) => {
      this.playerCamera.addShake(0.2 + Math.min(0.8, h.amount / 35));
      // Flinch (degrees): a sharp kick that mostly recovers.
      this.playerCamera.addRecoil((0.6 + Math.random() * 0.6) * DEG2RAD, (Math.random() - 0.5) * 1.4 * DEG2RAD, 6);
    });
    events.on('nearMiss', (n) => this.playerCamera.addShake(0.06 + 0.1 * (1 - n.distance / 2.5)));
    events.on('playerDied', () => {
      this.player.trySetStance('prone');
      this.player.enabled = false;
      // The weapon falls from view along with the crosshair and ammunition read-out.
      this.viewScene.visible = false;
      this.hud.root.classList.add('dead');
    });
  }

  start(): void {
    this.lastTime = performance.now();
    this.renderer.webgl.setAnimationLoop(this.frame);
  }

  async play(): Promise<void> {
    await this.input.lock();
    this.state = 'playing';
  }

  /** Test hook: start playing without pointer lock (used by automated browser tests via ?autoplay). */
  playUnlocked(): void {
    this.state = 'playing';
  }

  /** Test hook: teleports the player and sets the view direction. */
  debugTeleport(x: number, z: number, yaw: number, pitch = 0): void {
    const y = this.world.heightAt(x, z) + 0.2;
    this.player.teleport(new Vector3(x, y, z));
    this.playerCamera.yaw = yaw;
    this.playerCamera.pitch = pitch;
  }

  /** Test hook: detaches the camera and places it freely (pass null to reattach to the player). */
  debugCamera(view: { x: number; y: number; z: number; yaw: number; pitch: number } | null): void {
    this.freeCam = view ? { position: new Vector3(view.x, view.y, view.z), yaw: view.yaw, pitch: view.pitch } : null;
  }

  /**
   * Light reaching the player (canopy and roofs block the sun and part of the sky). Drives the
   * separately rendered view model and the particle shading.
   */
  private updateCombatLighting(dt: number): void {
    const env = this.world.environment;
    const cam = this.camera.position;
    const canopy = this.world.terrain.canopyAt(cam.x, cam.z);
    const toSun = this.tmpV.copy(env.sunDirection);
    const filter = groups(Group.PLAYER, Group.WORLD);
    const roofSun = this.physics.raycast(cam, toSun, 40, filter, this.player.collider) !== null;
    const roofSky = this.physics.raycast(cam, this.tmpV.set(0, 1, 0), 6, filter, this.player.collider) !== null;
    const sunTarget = (1 - canopy * 0.82) * (roofSun ? 0.12 : 1);
    const skyTarget = (1 - canopy * 0.4) * (roofSky ? 0.45 : 1);
    const k = Math.min(1, dt * 4);
    this.sunVis += (sunTarget - this.sunVis) * k;
    this.skyVis += (skyTarget - this.skyVis) * k;

    const sun = env.csm.lights[0];
    const sunColor = sun ? sun.color : new Color(1, 1, 1);
    const sunIntensity = sun ? sun.intensity : 0;
    const hemi = env.hemi;
    this.viewmodel.setLighting(
      this.camera,
      env.sunDirection,
      sunColor,
      sunIntensity * this.sunVis,
      hemi.color,
      hemi.groundColor,
      hemi.intensity * this.skyVis,
      this.scene.environment,
      this.scene.environmentIntensity * 1.6 * this.skyVis,
    );
    // Particles: rough diffuse response (albedo / PI) to sky and half-lit sun.
    this.particleLight
      .copy(hemi.color)
      .multiplyScalar(hemi.intensity * 0.85 * this.skyVis)
      .add(this.tmpC.copy(sunColor).multiplyScalar(sunIntensity * 0.5 * this.sunVis))
      .multiplyScalar(1 / Math.PI);
  }

  get debugInfo(): Record<string, unknown> {
    const p = this.player.position;
    return {
      position: [p.x, p.y, p.z],
      stance: this.player.stance,
      grounded: this.player.grounded,
      surface: this.player.surface,
      water: this.world.waterDepth(p.x, p.z),
      fps: this.debug.currentFps,
      calls: this.renderer.webgl.info.render.calls,
      triangles: this.renderer.webgl.info.render.triangles,
      veg: { ...this.world.vegetation.stats, total: this.world.vegetation.totalInstances },
      weapon: this.weapons.current,
      hud: this.weapons.hud,
      projectiles: this.projectiles.count,
      health: Math.round(this.health.health),
      alive: this.health.alive,
      enemies: this.enemies.stats,
      nav: { built: this.nav.builtTiles, total: this.nav.totalTiles, ms: Math.round(this.nav.buildMs), errors: this.nav.errors },
    };
  }

  private readonly frame = (now: number): void => {
    const rawDt = (now - this.lastTime) / 1000;
    const dt = Math.min(rawDt, 1 / 15);
    this.lastTime = now;
    if (!this.debugFrozen) this.simulate(dt);

    this.renderer.webgl.info.reset();
    this.post.render(dt);

    if (this.debug.visible) {
      const p = this.player.position;
      this.debug.set('Position', `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
      this.debug.set('Ställning', `${this.player.stance} · ${this.player.surface}`);
      const v = this.world.vegetation.stats;
      this.debug.set('Vegetation', `LOD0 ${v.lod0} · LOD1 ${v.lod1}`);
    }
    // The FPS meter uses the real frame time (the simulation step is clamped).
    this.debug.update(rawDt, this.renderer.webgl);
  };

  /** Test hook: when set, frames only render and the simulation advances through `debugAdvance`. */
  debugFrozen = false;

  /** Test hook: advances the simulation by `seconds` in fixed steps without rendering. */
  debugAdvance(seconds: number, step = 1 / 30): void {
    for (let t = 0; t < seconds - 1e-6; t += step) this.simulate(step);
  }

  /** One simulation step: input, player, weapons, effects, world streaming and HUD. */
  private simulate(dt: number): void {
    this.time += dt;
    const playing = this.state === 'playing';

    if (this.input.wasPressed('debug')) {
      this.debug.setVisible(!this.debug.visible);
      this.settings.update({ showFps: this.debug.visible });
    }

    const alive = this.health.alive;
    if (playing) {
      this.player.update(dt, this.input, this.playerCamera.yaw);
      this.physics.step(dt);
    }
    this.playerCamera.update(dt, this.input, this.player, playing && alive);
    if (this.freeCam) {
      this.camera.position.copy(this.freeCam.position);
      this.camera.rotation.set(this.freeCam.pitch, this.freeCam.yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
    }
    const simDt = playing ? dt : 0;
    this.weapons.update(simDt, this.input, playing && alive);
    this.projectiles.update(simDt);
    this.pickups.update(this.camera, playing && alive && this.input.wasPressed('interact'), this.weapons);
    this.health.update(simDt);
    this.nav.update(dt, this.player.position);
    const fog = this.world.environment.fog;
    this.enemies.perception.light = (this.settings.values.timeOfDay === 'dusk' ? 0.72 : 1) * (1 - this.world.weather.wetness * 0.15);
    this.enemies.setPlayer({
      position: this.player.position,
      eye: this.player.getEyePosition(this.tmpV),
      height: this.player.shape.height,
      stance: this.player.stance,
      speed: this.player.horizontalSpeed,
      sprinting: this.player.sprinting,
      sinceShot: this.time - this.lastPlayerShot,
      alive,
    });
    this.enemies.update(simDt, this.camera, fog.density);
    this.world.update(dt, this.camera, this.time);
    this.post.updateSun(this.world.environment.sunDirection, 1);
    this.updateCombatLighting(dt);
    this.effects.update(simDt, this.camera, this.particleLight, this.world.environment.fog.color, this.world.environment.fog.density, this.renderer.height);
    this.hud.update(dt, this.weapons.hud, this.camera.fov, this.renderer.height, this.pickups.prompt);
    this.damageUi.update(dt, this.camera, this.health.health, this.health.max, this.health.alive);
    this.input.endFrame();
  }
}
