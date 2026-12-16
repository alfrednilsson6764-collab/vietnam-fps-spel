import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { Input } from '../core/Input';
import { Physics } from '../core/Physics';
import { Settings } from '../core/Settings';
import { PlayerController } from '../player/PlayerController';
import { PlayerCamera } from '../player/PlayerCamera';
import { PostProcessing } from '../render/PostProcessing';
import { Renderer } from '../render/Renderer';
import { DebugOverlay } from '../ui/DebugOverlay';
import { LoadingScreen } from '../ui/LoadingScreen';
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

    // Warm up: place camera, fill vegetation buffers and compile shaders before the first frame.
    this.playerCamera.update(0, this.input, this.player, false);
    this.world.update(0, this.camera, 0);
    loading.set(0.94, 'Kompilerar shaders');
    await this.renderer.webgl.compileAsync(this.scene, this.camera);
    this.world.textures.finish();
    loading.set(1, 'Klar');
    loading.hide();
    this.state = 'menu';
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
    };
  }

  private readonly frame = (now: number): void => {
    const dt = Math.min((now - this.lastTime) / 1000, 1 / 15);
    this.lastTime = now;
    this.time += dt;
    const playing = this.state === 'playing';

    if (this.input.wasPressed('debug')) {
      this.debug.setVisible(!this.debug.visible);
      this.settings.update({ showFps: this.debug.visible });
    }

    if (playing) {
      this.player.update(dt, this.input, this.playerCamera.yaw);
      this.physics.step(dt);
    }
    this.playerCamera.update(dt, this.input, this.player, playing);
    if (this.freeCam) {
      this.camera.position.copy(this.freeCam.position);
      this.camera.rotation.set(this.freeCam.pitch, this.freeCam.yaw, 0, 'YXZ');
      this.camera.updateMatrixWorld();
    }
    this.world.update(dt, this.camera, this.time);
    this.post.updateSun(this.world.environment.sunDirection, 1);

    this.renderer.webgl.info.reset();
    this.post.render(dt);

    if (this.debug.visible) {
      const p = this.player.position;
      this.debug.set('Position', `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
      this.debug.set('Ställning', `${this.player.stance} · ${this.player.surface}`);
      const v = this.world.vegetation.stats;
      this.debug.set('Vegetation', `LOD0 ${v.lod0} · LOD1 ${v.lod1}`);
    }
    this.debug.update(dt, this.renderer.webgl);
    this.input.endFrame();
  };
}
