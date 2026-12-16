import { AmbientLight, Color, DirectionalLight, Fog, PerspectiveCamera, Scene, Vector3 } from 'three';
import { Input } from '../core/Input';
import { Physics } from '../core/Physics';
import { Settings } from '../core/Settings';
import { PlayerController } from '../player/PlayerController';
import { PlayerCamera } from '../player/PlayerCamera';
import { Renderer } from '../render/Renderer';
import { DebugOverlay } from '../ui/DebugOverlay';
import { TestGround } from '../world/TestGround';

export type GameState = 'loading' | 'menu' | 'playing' | 'paused';

/** Top-level orchestrator: owns all systems and the main loop. */
export class Game {
  state: GameState = 'loading';
  readonly settings = new Settings();
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly renderer: Renderer;
  readonly input: Input;
  readonly debug: DebugOverlay;
  private physics!: Physics;
  private player!: PlayerController;
  private playerCamera!: PlayerCamera;
  private lastTime = 0;

  constructor(container: HTMLElement) {
    this.renderer = new Renderer(container, this.settings.preset);
    this.camera = new PerspectiveCamera(this.settings.values.fov, 1, 0.05, this.settings.preset.cameraFar);
    this.renderer.onResize((w, h) => {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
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
    this.physics = await Physics.create();
    this.scene.background = new Color(0x9fb3a8);
    this.scene.fog = new Fog(0x9fb3a8, 30, 180);
    this.scene.add(new AmbientLight(0xbfd0c0, 0.8));
    const sun = new DirectionalLight(0xfff0d8, 2.5);
    sun.position.set(30, 60, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -40;
    sc.right = sc.top = 40;
    this.scene.add(sun);

    const level = new TestGround(this.scene, this.physics);
    this.player = new PlayerController(this.physics, level, new Vector3(0, 0.1, 0));
    this.playerCamera = new PlayerCamera(this.camera, this.physics);
    this.playerCamera.baseFov = this.settings.values.fov;
    this.playerCamera.sensitivity = this.settings.values.sensitivity;
    this.player.onLand = (v) => this.playerCamera.landed(v);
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

  get debugInfo(): { position: number[]; stance: string; grounded: boolean } {
    const p = this.player.position;
    return { position: [p.x, p.y, p.z], stance: this.player.stance, grounded: this.player.grounded };
  }

  private readonly frame = (now: number): void => {
    const dt = Math.min((now - this.lastTime) / 1000, 1 / 15);
    this.lastTime = now;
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

    this.renderer.webgl.info.reset();
    this.renderer.webgl.render(this.scene, this.camera);
    this.debug.set('Position', `${this.player.position.x.toFixed(1)}, ${this.player.position.y.toFixed(1)}, ${this.player.position.z.toFixed(1)}`);
    this.debug.set('Ställning', this.player.stance);
    this.debug.update(dt, this.renderer.webgl);
    this.input.endFrame();
  };
}
