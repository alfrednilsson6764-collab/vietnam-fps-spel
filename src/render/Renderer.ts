import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace, WebGLRenderer } from 'three';
import type { GraphicsPreset } from '../core/Settings';

/** Owns the WebGL renderer and canvas sizing. Post-processing is layered on top in PostProcessing. */
export class Renderer {
  readonly webgl: WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  private preset: GraphicsPreset;
  private readonly resizeListeners = new Set<(w: number, h: number) => void>();
  width = 1;
  height = 1;

  constructor(container: HTMLElement, preset: GraphicsPreset) {
    this.preset = preset;
    this.webgl = new WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
    });
    this.canvas = this.webgl.domElement;
    this.canvas.id = 'game-canvas';
    container.appendChild(this.canvas);
    this.webgl.outputColorSpace = SRGBColorSpace;
    // Tone mapping is applied in post-processing; keep a sane fallback when rendering directly.
    this.webgl.toneMapping = ACESFilmicToneMapping;
    this.webgl.shadowMap.enabled = true;
    this.webgl.shadowMap.type = PCFShadowMap;
    this.webgl.info.autoReset = false;
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  setPreset(preset: GraphicsPreset): void {
    this.preset = preset;
    this.resize();
  }

  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio) * this.preset.renderScale;
  }

  onResize(fn: (w: number, h: number) => void): void {
    this.resizeListeners.add(fn);
  }

  readonly resize = (): void => {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.webgl.setPixelRatio(this.pixelRatio);
    this.webgl.setSize(this.width, this.height);
    for (const fn of this.resizeListeners) fn(this.width, this.height);
  };
}
