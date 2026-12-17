import { Color, type Material, PerspectiveCamera, Scene, Vector3 } from 'three';
import { CoverIndex } from '../ai/CoverIndex';
import { AudioSystem } from '../audio/AudioSystem';
import { GameAudio } from '../audio/GameAudio';
import { EnemyManager } from '../ai/EnemyManager';
import { createSquadSpawns } from '../ai/EnemySpawns';
import { DIFFICULTY } from '../ai/EnemyTypes';
import { Navigation } from '../ai/navigation/Navigation';
import { collectNavSource } from '../ai/navigation/NavSource';
import { DamageSystem } from '../combat/Damage';
import { enemyOf, TEAM_NAME, type Team } from '../combat/Teams';
import { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { Input } from '../core/Input';
import { clamp, DEG2RAD } from '../core/math';
import { Group, groups, Physics } from '../core/Physics';
import { type GameSettings, Settings } from '../core/Settings';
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
import { Menus } from '../ui/Menus';
import { ObjectiveHud } from '../ui/ObjectiveHud';
import { WarHud } from '../ui/WarHud';
import { Pickups } from '../weapons/Pickups';
import { Projectiles } from '../weapons/Projectiles';
import { Viewmodel } from '../weapons/Viewmodel';
import { ALL_WEAPONS } from '../weapons/weaponConfig';
import { createViewMaterials } from '../weapons/WeaponModels';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { Helicopter } from '../world/Helicopter';
import { POI } from '../world/Layout';
import { World } from '../world/World';
import { INSERTION_PAD, INSERTION_YAW, Mission } from './Mission';
import { FACTIONS, WAR_BASES, WAR_POINTS, WEAPON_SHORT } from './war/WarConfig';
import { WarMode } from './war/WarMode';

/**
 * `menu`: main menu over a slow camera orbit of the LZ. `playing` / `paused`. `dead`: death screen
 * buttons. `extracting`: the closing flight in the helicopter. `won`: debrief screen.
 */
export type GameState = 'loading' | 'menu' | 'playing' | 'paused' | 'dead' | 'extracting' | 'won' | 'over';

/** `campaign`: the story mission. `war`: war mode (player and AI soldiers against AI soldiers). */
export type GameMode = 'campaign' | 'war';

/** Seconds of the death overlay before the buttons appear. */
const DEATH_DELAY = 2.8;
/** Seconds of the extraction flight before the debrief. */
const EXTRACT_FADE = 11;
const EXTRACT_END = 12.6;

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
  private helicopter!: Helicopter;
  private mission!: Mission;
  private objectives!: ObjectiveHud;
  private menus!: Menus;
  private war!: WarMode;
  private warHud!: WarHud;
  mode: GameMode = 'campaign';
  private fade!: HTMLElement;
  private sound!: GameAudio;
  /** Counts down from DEATH_DELAY after dying. */
  private deathTimer = 0;
  /** Seconds of invulnerability left after a checkpoint respawn. */
  private spawnProtect = 0;
  private extractTime = 0;
  private extractYaw0 = 0;
  /** Test mode (?autoplay): no pointer lock. */
  private unlocked = false;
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
      this.warHud?.setSize(w, h);
    });
    this.renderer.resize();
    this.input = new Input(this.renderer.canvas);
    this.debug = new DebugOverlay(container);
    this.debug.setVisible(this.settings.values.showFps);
    this.input.onPointerLockLost = () => {
      if (this.state === 'playing') this.pause();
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
    this.createMission();
    loading.set(0.93, 'Syntetiserar ljud');
    await this.createAudio((f) => loading.set(0.93 + f * 0.01, 'Syntetiserar ljud'));

    // Warm up: place camera, fill vegetation buffers and compile shaders before the first frame.
    this.playerCamera.update(0, this.input, this.player, false);
    this.world.update(0, this.camera, 0);
    loading.set(0.94, 'Kompilerar shaders');
    this.viewmodel.prewarm(true);
    this.projectiles.prewarm(true);
    this.enemies.renderer.prewarm(true);
    this.helicopter.root.visible = true;
    await this.renderer.webgl.compileAsync(this.scene, this.camera);
    await this.renderer.webgl.compileAsync(this.viewScene, this.viewCamera);
    this.viewmodel.prewarm(false);
    this.projectiles.prewarm(false);
    this.enemies.renderer.prewarm(false);
    this.world.textures.finish();
    loading.set(1, 'Klar');
    loading.hide();
    this.showMainMenu();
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
    this.viewmodel = new Viewmodel(this.viewScene, mats, ALL_WEAPONS);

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
      // War mode bases.
      cachePos(WAR_BASES.us.x + 7, WAR_BASES.us.z - 3, 0.3),
      cachePos(WAR_BASES.nva.x - 6, WAR_BASES.nva.z + 4, 2.1),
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
    const interest = [
      ...Object.values(POI),
      ...WAR_POINTS,
      ...Object.values(WAR_BASES),
      ...spawns.flatMap((s) => s.members.map((m) => ({ x: m.position.x, z: m.position.z }))),
    ];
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
        surfaceAt: (x, z) => world.surfaceAt(x, z),
      },
      difficulty,
      playerCollider: this.player.collider,
    });
    for (const s of spawns) this.enemies.spawnSquad(s);
    this.scene.add(this.enemies.renderer.root);
    // Soldiers' grenade launchers and rockets (war mode) go through the projectile system.
    this.enemies.gunner.launcher = (def, pos, vel, shooter) => this.projectiles.launch(def, pos, vel, 'enemy', shooter.team, shooter.name);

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
      if (this.mode === 'war') this.war.playerDied(this.health.lastHit);
      this.deathTimer = this.mode === 'war' ? 1.6 : DEATH_DELAY;
      this.objectives?.setVisible(false);
      this.player.trySetStance('prone');
      this.player.enabled = false;
      // The weapon falls from view along with the crosshair and ammunition read-out.
      this.viewScene.visible = false;
      this.hud.root.classList.add('dead');
    });
  }

  /** Procedural sound bank, the audio engine and the game's sound design. */
  private async createAudio(onProgress: (f: number) => void): Promise<void> {
    const audio = await AudioSystem.create(onProgress);
    const world = this.world;
    this.sound = new GameAudio({
      audio,
      events: this.events,
      helicopter: this.helicopter,
      river: world.terrain.river.centre,
      heightAt: (x, z) => world.heightAt(x, z),
    });
    const v = this.settings.values;
    this.sound.setVolumes(v.masterVolume, v.effectsVolume, v.ambienceVolume);
    this.effects.casings.onBounce = (position, speed, kind) =>
      this.events.emit('bounce', { position: position.clone(), speed, kind: kind === 'shell' ? 'shell' : 'casing' });
  }

  /** Helicopter, mission flow, objective HUD, menus and live settings. */
  private createMission(): void {
    const world = this.world;
    this.helicopter = new Helicopter(world.patcher, {
      heightAt: (x, z) => world.heightAt(x, z),
      waterSurfaceAt: (x, z) => world.water.surfaceAt(x, z),
    });
    this.scene.add(this.helicopter.root);
    const smoke = this.effects.smoke;
    this.mission = new Mission({
      events: this.events,
      enemies: this.enemies,
      helicopter: this.helicopter,
      heightAt: (x, z) => world.heightAt(x, z),
      snapToNav: (p, out) => this.nav.closestPoint(p, out, true) !== null,
      smoke: (p) => smoke.spawn(p),
    });
    this.mission.onBoarded = () => this.startExtraction();
    this.objectives = new ObjectiveHud(this.container, this.events);
    this.war = new WarMode({
      enemies: this.enemies,
      nav: this.nav,
      events: this.events,
      damage: this.damage,
      effects: this.effects,
      patcher: world.patcher,
      parent: this.scene,
      heightAt: (x, z) => world.heightAt(x, z),
      waterSurfaceAt: (x, z) => world.water.surfaceAt(x, z),
      onExplosion: (pos, radius) => this.projectiles.onExplosion?.(pos, radius),
    });
    this.war.onEnd = (winner) => this.endWar(winner);
    this.warHud = new WarHud(this.container, this.war.points);
    this.warHud.setSize(this.renderer.width, this.renderer.height);
    this.fade = document.createElement('div');
    this.fade.className = 'fade';
    this.container.appendChild(this.fade);
    this.menus = new Menus(this.container, this.settings, {
      start: () => void this.startMission(),
      resume: () => void this.resume(),
      checkpoint: () => this.respawn(),
      restart: () => window.location.reload(),
      mainMenu: () => window.location.reload(),
      war: (team) => void this.startWar(team),
      warRespawn: (id) => this.warRespawn(id),
    });
    this.settings.onChange((v, changed) => this.applySettings(v, changed));
  }

  private applySettings(v: Readonly<GameSettings>, changed: (keyof GameSettings)[]): void {
    for (const key of changed) {
      switch (key) {
        case 'fov':
          this.playerCamera.baseFov = v.fov;
          break;
        case 'sensitivity':
          this.playerCamera.sensitivity = v.sensitivity;
          break;
        case 'invertY':
          this.playerCamera.invertY = v.invertY;
          break;
        case 'difficulty':
          this.enemies.setDifficulty(DIFFICULTY[v.difficulty]);
          break;
        case 'timeOfDay':
          this.world.environment.setTimeOfDay(v.timeOfDay);
          break;
        case 'rain':
          this.world.weather.setRain(v.rain);
          break;
        case 'showFps':
          this.debug.setVisible(v.showFps);
          break;
        case 'masterVolume':
        case 'effectsVolume':
        case 'ambienceVolume':
          this.sound?.setVolumes(v.masterVolume, v.effectsVolume, v.ambienceVolume);
          break;
        default:
          // Graphics quality applies after a reload.
          break;
      }
    }
  }

  /** Main menu over the insertion helicopter at the LZ. */
  private showMainMenu(): void {
    this.state = 'menu';
    const pad = new Vector3(INSERTION_PAD.x, 0, INSERTION_PAD.z);
    this.helicopter.parkAt(pad, INSERTION_YAW, 0.25);
    this.setHudVisible(false);
    this.menus.show('main');
  }

  private setHudVisible(v: boolean): void {
    this.hud.setVisible(v);
    this.damageUi.setVisible(v);
    this.objectives.setVisible(v);
  }

  /** Starts the mission from the main menu (pointer lock needs the click that called this). */
  private async startMission(): Promise<void> {
    if (this.state !== 'menu') return;
    this.sound.resume();
    this.menus.show('none');
    this.setHudVisible(true);
    this.state = 'playing';
    this.mission.start(this.player.position, this.playerCamera.yaw);
    if (!this.unlocked) await this.input.lock();
  }

  /** Starts war mode on `team` from the main menu. */
  private async startWar(team: Team): Promise<void> {
    if (this.state !== 'menu') return;
    this.mode = 'war';
    this.sound.resume();
    this.menus.show('none');
    this.war.start(team);
    this.weapons.setLoadout(team);
    this.health.team = team;
    this.projectiles.playerTeam = team;
    // The insertion helicopter has no part in the battle.
    this.helicopter.hide();
    this.objectives.root.classList.add('war');
    this.setHudVisible(true);
    this.warHud.setVisible(true);
    this.placePlayerAt('base');
    this.events.emit('radio', {
      speaker: team === 'us' ? 'Kompanichefen' : 'Politruken',
      text: team === 'us' ? 'Alla grupper: ta vadstället och risfälten. Artilleriet står till ert förfogande.' : 'Kamrater: driv ut amerikanerna ur dalen. Tunnlarna för er tillbaka till fronten.',
      duration: 5,
    });
    this.state = 'playing';
    if (!this.unlocked) await this.input.lock();
  }

  /** Puts the player at a war mode spawn point with full health and ammunition. */
  private placePlayerAt(id: string): void {
    const options = this.war.spawnOptions(this.war.playerTeam);
    const option = options.find((o) => o.id === id) ?? (options[0] as (typeof options)[number]);
    const spawn = this.war.playerSpawn(option);
    this.player.teleport(spawn.position.setY(this.world.heightAt(spawn.position.x, spawn.position.z) + 0.1));
    this.player.enabled = true;
    this.player.trySetStance('stand');
    this.playerCamera.yaw = spawn.yaw;
    this.playerCamera.pitch = 0;
    this.health.reset();
    this.health.invulnerable = true;
    this.spawnProtect = 2.5;
    this.weapons.restock();
  }

  /** War mode: back into the fight after dying. */
  private warRespawn(id: string): void {
    if (this.state !== 'dead' || this.mode !== 'war' || this.war.playerRespawnIn > 0 || this.war.winner) return;
    this.sound.resume();
    this.placePlayerAt(id);
    this.viewScene.visible = true;
    this.hud.root.classList.remove('dead');
    this.objectives.setVisible(true);
    this.warHud.setVisible(true);
    this.menus.show('none');
    this.fadeFlash();
    this.state = 'playing';
    if (!this.unlocked) void this.input.lock();
  }

  private endWar(winner: Team): void {
    if (this.state === 'over') return;
    const won = winner === this.war.playerTeam;
    this.state = 'over';
    this.input.unlock();
    this.warHud.setVisible(false);
    this.objectives.setVisible(false);
    this.hud.setVisible(false);
    this.damageUi.setVisible(false);
    const w = this.war;
    const mine = w.playerTeam;
    const sub = won
      ? `${TEAM_NAME[enemyOf(mine)]}s förstärkningar tog slut.`
      : `${TEAM_NAME[mine]}s förstärkningar tog slut.`;
    const held = w.points.filter((p) => p.owner === mine).length;
    this.menus.showWarEnd(won, sub, [
      ['Din sida', TEAM_NAME[mine]],
      ['Förstärkningar kvar', `${Math.ceil(w.tickets[mine])} mot ${Math.ceil(w.tickets[enemyOf(mine)])}`],
      ['Punkter vid slutet', `${held} av ${w.points.length}`],
      ['Du nedkämpade', String(w.playerKills)],
      ['Du stupade', String(w.playerDeaths)],
      ['Dina erövringar', String(w.playerCaptures)],
      ['Svårighetsgrad', { easy: 'Lätt', normal: 'Normal', hard: 'Svår' }[this.settings.values.difficulty]],
    ]);
  }

  /** V in war mode: an artillery mission where the player is looking. */
  private callArtillery(): void {
    const w = this.war;
    if (!w.playerHasArtillery) {
      this.hud.showToast('Nordvietnam har inget artilleri – använd tunnlarna');
      return;
    }
    if (w.artilleryIn > 0) {
      this.hud.showToast(`Artilleriet laddar · ${Math.ceil(w.artilleryIn)} s`);
      return;
    }
    this.camera.getWorldDirection(this.tmpV);
    const hit = this.physics.raycast(this.camera.position, this.tmpV, 600, groups(Group.PLAYER, Group.WORLD), this.player.collider);
    if (!hit || hit.distance < 25) {
      this.hud.showToast(hit ? 'För nära – sikta längre bort' : 'Inget mål – sikta på marken');
      return;
    }
    if (w.callArtillery(hit.point, true)) {
      this.events.emit('radio', { speaker: 'Eldledning', text: `Uppfattat, eld mot ${Math.round(hit.distance)} meter. Granater på väg – ta skydd!`, duration: 3.5 });
    }
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.unlock();
    this.menus.show('pause');
  }

  private async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    this.sound.resume();
    this.menus.show('none');
    this.state = 'playing';
    if (this.unlocked) return;
    await this.input.lock();
    // The browser refuses to re-lock right after Esc; stay paused until the next click.
    if (!this.input.isLocked && this.state === 'playing') {
      this.state = 'paused';
      this.menus.show('pause');
    }
  }

  /** Back to the last checkpoint with full health and restocked weapons. */
  private respawn(): void {
    if (this.state !== 'dead') return;
    this.sound.resume();
    const cp = this.mission.checkpoint;
    this.player.teleport(this.tmpV.copy(cp.position).setY(this.world.heightAt(cp.position.x, cp.position.z) + 0.1));
    this.player.enabled = true;
    this.player.trySetStance('stand');
    this.playerCamera.yaw = cp.yaw;
    this.playerCamera.pitch = 0;
    this.health.reset();
    this.health.invulnerable = true;
    this.spawnProtect = 3;
    this.weapons.restock();
    this.viewScene.visible = true;
    this.hud.root.classList.remove('dead');
    this.mission.respawned();
    this.objectives.setVisible(true);
    this.menus.show('none');
    this.fadeFlash();
    this.state = 'playing';
    if (!this.unlocked) void this.input.lock();
  }

  /** Brief black fade (respawn). */
  private fadeFlash(): void {
    this.fade.style.transition = 'none';
    this.fade.classList.add('on');
    void this.fade.offsetWidth;
    this.fade.style.transition = '';
    this.fade.classList.remove('on');
  }

  /** The player is aboard: fly out over the jungle, then the debrief. */
  private startExtraction(): void {
    this.state = 'extracting';
    this.extractTime = 0;
    this.player.enabled = false;
    this.health.invulnerable = true;
    this.viewScene.visible = false;
    this.hud.setVisible(false);
    this.damageUi.setVisible(false);
    this.objectives.root.classList.add('cinematic');
    const heli = this.helicopter;
    // Sit in the left door looking out.
    const out = new Vector3(Math.cos(heli.yaw), 0, -Math.sin(heli.yaw));
    this.playerCamera.yaw = Math.atan2(-out.x, -out.z);
    this.playerCamera.pitch = -0.12;
    this.extractYaw0 = heli.yaw;
    const ex = POI.extraction;
    const h = (x: number, z: number, agl: number): Vector3 => new Vector3(x, Math.max(this.world.heightAt(x, z), 0) + agl, z);
    heli.liftOff(10, () => heli.fly([h(ex.x - 50, ex.z + 70, 35), h(ex.x - 170, ex.z + 260, 65), h(-120, 120, 95), h(-650, 420, 140)], () => heli.hide(), 0));
  }

  private finishExtraction(): void {
    this.state = 'won';
    this.input.unlock();
    this.objectives.setVisible(false);
    const st = this.mission.stats;
    this.menus.showWin({
      time: st.time,
      kills: st.kills,
      headshots: st.headshots,
      accuracy: this.mission.accuracy,
      deaths: st.deaths,
      difficulty: this.settings.values.difficulty,
    });
  }

  start(): void {
    this.lastTime = performance.now();
    this.renderer.webgl.setAnimationLoop(this.frame);
  }

  /** Test hook: start the mission without pointer lock (used by automated browser tests via ?autoplay). */
  playUnlocked(): void {
    this.unlocked = true;
    void this.startMission();
  }

  /** Test hook: start war mode without pointer lock (`?autoplay&war=us|nva`). */
  playWarUnlocked(team: Team): void {
    this.unlocked = true;
    void this.startWar(team);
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
      state: this.state,
      mode: this.mode,
      war: this.mode === 'war'
        ? {
            tickets: { ...this.war.tickets },
            points: this.war.points.map((q) => `${q.def.id}:${q.owner ?? '-'}:${q.control.toFixed(2)}:${q.count.us}/${q.count.nva}`),
            alive: { us: this.war.aliveCount('us'), nva: this.war.aliveCount('nva') },
            kills: { ...this.war.kills },
            orders: [...this.war.squads.us, ...this.war.squads.nva].map((sq) => `${sq.team}:${sq.name}:${sq.objective ?? '-'}:${sq.aliveCount}`),
          }
        : null,
      mission: { stage: this.mission.stage, detail: this.mission.detail, ...this.mission.stats },
      heli: { phase: this.helicopter.phase, y: Math.round(this.helicopter.position.y), alt: Math.round(this.helicopter.altitude) },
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
    const extracting = this.state === 'extracting';
    const war = this.mode === 'war';
    // In war mode the battle goes on while the player waits to rejoin.
    const running = playing || extracting || (war && this.state === 'dead');

    if (this.input.wasPressed('debug')) {
      this.debug.setVisible(!this.debug.visible);
      this.settings.update({ showFps: this.debug.visible });
    }
    if (playing && this.input.wasPressed('pause') && !this.unlocked) this.pause();

    const alive = this.health.alive;
    if (playing) this.player.update(dt, this.input, this.playerCamera.yaw);
    if (running) this.physics.step(dt);
    this.playerCamera.update(dt, this.input, this.player, (playing && alive) || extracting);
    const simDt = running ? dt : 0;
    this.helicopter.update(this.state === 'paused' ? 0 : dt, (p) => this.effects.smoke.spawn(p));
    if (running && !war) this.mission.update(simDt, this.player.position, this.playerCamera.yaw, alive && playing);
    if (war) {
      this.war.update(simDt, alive && playing ? this.player.position : null);
      if (playing && alive && this.input.wasPressed('support')) this.callArtillery();
    }
    this.updateStateTimers(dt);
    this.placeSpecialCamera();
    if (this.freeCam) {
      this.camera.position.copy(this.freeCam.position);
      this.camera.rotation.set(this.freeCam.pitch, this.freeCam.yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
    }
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
      alive: alive && !extracting,
    });
    this.enemies.update(simDt, this.camera, fog.density);
    this.world.update(dt, this.camera, this.time);
    this.post.updateSun(this.world.environment.sunDirection, 1);
    this.updateCombatLighting(dt);
    this.effects.update(simDt, this.camera, this.particleLight, this.world.environment.fog.color, this.world.environment.fog.density, this.renderer.height);
    this.hud.update(dt, this.weapons.hud, this.camera.fov, this.renderer.height, this.pickups.prompt);
    this.damageUi.update(dt, this.camera, this.health.health, this.health.max, this.health.alive);
    const m = this.mission;
    if (war) this.updateWarHud(dt);
    else this.objectives.update(dt, this.camera, m.started ? { index: m.index, count: m.count, title: m.title, detail: m.detail, marker: m.hasMarker ? m.marker : null } : null);
    this.sound.update(dt, {
      camera: this.camera,
      state: this.state,
      health: this.health.health / this.health.max,
      alive: this.health.alive,
      rain: this.world.weather.intensity,
      dusk: this.settings.values.timeOfDay === 'dusk',
    });
    this.input.endFrame();
  }

  /** War HUD, plus the objective panel and compass pointing at the nearest point to take. */
  private updateWarHud(dt: number): void {
    const w = this.war;
    const mine = w.playerTeam;
    const p = this.player.position;
    const target = w.pointsFrom(mine).find((q) => q.owner !== mine) ?? null;
    let nearest = target;
    if (target) {
      // The nearest point that is not ours (a flank may be closer than the front).
      let best = Infinity;
      for (const q of w.points) {
        if (q.owner === mine) continue;
        const d = q.position.distanceTo(p);
        if (d < best) {
          best = d;
          nearest = q;
        }
      }
    }
    const held = w.points.filter((q) => q.owner === mine).length;
    const goal = nearest ?? w.points.find((q) => q.threatened(mine)) ?? null;
    this.objectives.update(dt, this.camera, {
      index: 0,
      count: 1,
      label: `Krigsläge · ${TEAM_NAME[mine]}`,
      title: nearest ? `Ta ${nearest.def.id} · ${nearest.def.name}` : 'Håll alla punkter',
      detail: `Ni håller ${held} av ${w.points.length} punkter`,
      marker: goal ? goal.position : null,
    });
    const allies = w.allies();
    this.warHud.update(this.camera, {
      playerTeam: mine,
      tickets: w.tickets,
      maxTickets: { us: FACTIONS.us.tickets, nva: FACTIONS.nva.tickets },
      points: w.points,
      at: w.playerAt,
      feed: w.feed,
      time: w.time,
      artilleryIn: w.playerHasArtillery ? w.artilleryIn : null,
      alive: { us: w.aliveCount('us'), nva: w.aliveCount('nva') },
      kills: w.kills,
      playerKills: w.playerKills,
      playerDeaths: w.playerDeaths,
      playerCaptures: w.playerCaptures,
      allies: allies.map((a) => a.position),
      scoreboard: this.input.isDown('scoreboard') && this.state === 'playing',
    });
  }

  /** Death screen delay, spawn protection and the extraction flight's timeline. */
  private updateStateTimers(dt: number): void {
    if (this.state === 'playing' && !this.health.alive) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) {
        this.state = 'dead';
        this.input.unlock();
        if (this.mode === 'war') this.showWarRespawn();
        else this.menus.show('death');
      }
    }
    if (this.state === 'dead' && this.mode === 'war') this.menus.updateWarRespawn(this.war.playerRespawnIn);
    if (this.spawnProtect > 0) {
      this.spawnProtect -= dt;
      if (this.spawnProtect <= 0 && this.state === 'playing') this.health.invulnerable = false;
    }
    if (this.state === 'extracting') {
      this.extractTime += dt;
      if (this.extractTime > EXTRACT_FADE) this.fade.classList.add('on');
      if (this.extractTime > EXTRACT_END) this.finishExtraction();
    }
  }

  private showWarRespawn(): void {
    const hit = this.health.lastHit;
    let killer = 'Du stupade.';
    if (hit?.source === 'player') killer = 'Du dödade dig själv.';
    else if (hit?.attacker) killer = `Dödad av ${hit.attacker} (${WEAPON_SHORT[hit.weapon] ?? hit.weapon}).`;
    this.warHud.setVisible(false);
    this.objectives.setVisible(false);
    const options = this.war.spawnOptions(this.war.playerTeam);
    this.menus.showWarRespawn(killer, options.map((o) => ({ id: o.id, name: o.name })));
  }

  /** Menu backdrop orbit around the parked helicopter, or the seat in the helicopter's door. */
  private placeSpecialCamera(): void {
    const heli = this.helicopter;
    if (this.state === 'menu') {
      const a = this.time * 0.035 + 2.2;
      const target = this.tmpV.copy(heli.position);
      target.y += 2.2;
      const cx = target.x + Math.cos(a) * 21;
      const cz = target.z + Math.sin(a) * 21;
      const cy = Math.max(target.y + 1.2, this.world.heightAt(cx, cz) + 1.7);
      this.camera.position.set(cx, cy, cz);
      // Turned a little left so the helicopter sits to the right of the briefing.
      const yaw = Math.atan2(cx - target.x, cz - target.z) + 0.55;
      const pitch = Math.atan2(target.y - cy, Math.hypot(cx - target.x, cz - target.z));
      this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
    } else if (this.state === 'extracting' || (this.state === 'won' && heli.phase !== 'away')) {
      heli.root.updateMatrixWorld();
      heli.seatPosition(this.camera.position);
      const yaw = this.playerCamera.yaw + (heli.yaw - this.extractYaw0);
      this.camera.rotation.set(this.playerCamera.pitch, yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
    }
  }
}
