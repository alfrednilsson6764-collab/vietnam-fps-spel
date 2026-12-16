import type { WebGLRenderer } from 'three';

/** FPS meter and render statistics, toggled with F3 (or ?debug in the URL). */
export class DebugOverlay {
  private readonly el: HTMLDivElement;
  private frames = 0;
  private acc = 0;
  private fps = 0;
  private frameMs = 0;
  private worstMs = 0;
  private extra: Record<string, string> = {};
  visible = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'debug-overlay';
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.style.display = v ? 'block' : 'none';
  }

  set(key: string, value: string): void {
    this.extra[key] = value;
  }

  update(dt: number, renderer: WebGLRenderer): void {
    this.frames++;
    this.acc += dt;
    this.worstMs = Math.max(this.worstMs, dt * 1000);
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.frameMs = (this.acc / this.frames) * 1000;
      if (this.visible) {
        const info = renderer.info;
        const lines = [
          `FPS ${this.fps.toFixed(0)}  (${this.frameMs.toFixed(1)} ms, värst ${this.worstMs.toFixed(1)} ms)`,
          `Draw calls ${info.render.calls}  Trianglar ${(info.render.triangles / 1000).toFixed(0)}k`,
          `Geometrier ${info.memory.geometries}  Texturer ${info.memory.textures}`,
          ...Object.entries(this.extra).map(([k, v]) => `${k}: ${v}`),
        ];
        this.el.textContent = lines.join('\n');
      }
      this.frames = 0;
      this.acc = 0;
      this.worstMs = 0;
    }
  }

  get currentFps(): number {
    return this.fps;
  }
}
