import { CanvasTexture, LinearMipmapLinearFilter, LinearFilter, NoColorSpace, SRGBColorSpace, type Texture } from 'three';
import { Random } from '../../core/Random';

/** UV rectangle inside the atlas (v grows upwards). */
export interface AtlasRegion {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** Atlas layout shared by all foliage geometry. */
export const ATLAS: Record<'broadleaf' | 'palm' | 'fern' | 'grass' | 'bamboo' | 'bigleaf' | 'rice' | 'vine', AtlasRegion> = {
  broadleaf: { u0: 0, v0: 0.5, u1: 0.5, v1: 1 },
  palm: { u0: 0.5, v0: 0, u1: 0.75, v1: 1 },
  fern: { u0: 0.75, v0: 0, u1: 1, v1: 1 },
  grass: { u0: 0, v0: 0, u1: 0.25, v1: 0.5 },
  bamboo: { u0: 0.25, v0: 0.25, u1: 0.5, v1: 0.5 },
  bigleaf: { u0: 0.25, v0: 0, u1: 0.375, v1: 0.25 },
  rice: { u0: 0.375, v0: 0, u1: 0.4375, v1: 0.25 },
  vine: { u0: 0.4375, v0: 0, u1: 0.5, v1: 0.25 },
};

type Ctx = CanvasRenderingContext2D;

const leafColor = (rng: Random, dark = 0): string => {
  const h = 78 + rng.range(-14, 18);
  const s = 38 + rng.range(-8, 14);
  const l = 24 + rng.range(-5, 9) - dark;
  return `hsl(${h.toFixed(0)} ${s.toFixed(0)}% ${l.toFixed(0)}%)`;
};

/** Draws one leaf blade centred at the origin pointing up (-y in canvas space). */
function drawLeaf(ctx: Ctx, length: number, width: number, color: string, vein: boolean): void {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(width * 0.9, -length * 0.25, width * 0.6, -length * 0.8, 0, -length);
  ctx.bezierCurveTo(-width * 0.6, -length * 0.8, -width * 0.9, -length * 0.25, 0, 0);
  ctx.fillStyle = color;
  ctx.fill();
  if (vein) {
    ctx.strokeStyle = 'rgba(200,220,140,0.35)';
    ctx.lineWidth = Math.max(1, width * 0.06);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -length * 0.95);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.5, width * 0.025);
    for (let i = 1; i < 6; i++) {
      const y = -length * (i / 6.5);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width * 0.55, y - length * 0.08);
      ctx.moveTo(0, y);
      ctx.lineTo(-width * 0.55, y - length * 0.08);
      ctx.stroke();
    }
  }
}

function withRegion(ctx: Ctx, size: number, r: AtlasRegion, fn: (w: number, h: number) => void): void {
  const x = r.u0 * size;
  const y = (1 - r.v1) * size;
  const w = (r.u1 - r.u0) * size;
  const h = (r.v1 - r.v0) * size;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.translate(x, y);
  fn(w, h);
  ctx.restore();
}

function drawBroadleaf(ctx: Ctx, w: number, h: number, rng: Random): void {
  // A branch tip with many overlapping leaves, filling the square.
  ctx.strokeStyle = '#3a2c1c';
  ctx.lineWidth = w * 0.012;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h);
  ctx.quadraticCurveTo(w * 0.45, h * 0.55, w * 0.5, h * 0.12);
  ctx.stroke();
  for (let i = 0; i < 70; i++) {
    const t = rng.next();
    const cx = w * 0.5 + rng.range(-0.38, 0.38) * w * (0.5 + t * 0.6);
    const cy = h * (0.1 + t * 0.85);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rng.range(-2.4, 2.4));
    drawLeaf(ctx, w * rng.range(0.13, 0.2), w * rng.range(0.05, 0.075), leafColor(rng, t * 6), true);
    ctx.restore();
  }
}

function drawFrond(ctx: Ctx, w: number, h: number, rng: Random, leaflets: number, leafLen: number, leafW: number, dark: number): void {
  // Rachis along the vertical centre; leaflets angled towards the tip.
  ctx.strokeStyle = '#5f6a2c';
  ctx.lineWidth = w * 0.035;
  ctx.beginPath();
  ctx.moveTo(w / 2, h);
  ctx.lineTo(w / 2, h * 0.02);
  ctx.stroke();
  for (let i = 0; i < leaflets; i++) {
    const t = i / leaflets;
    const y = h * (0.97 - t * 0.94);
    const len = leafLen * w * (0.55 + Math.sin(t * Math.PI) * 0.6) * (1 - t * 0.35);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(w / 2, y);
      ctx.rotate(side * (1.05 + rng.range(-0.08, 0.08)) - 0.0);
      drawLeaf(ctx, len, leafW * w, leafColor(rng, dark), false);
      ctx.restore();
    }
  }
}

function drawGrass(ctx: Ctx, w: number, h: number, rng: Random, blades: number, color: () => string): void {
  for (let i = 0; i < blades; i++) {
    const x = rng.range(0.08, 0.92) * w;
    const top = rng.range(0.02, 0.3) * h;
    const bw = rng.range(0.025, 0.05) * w;
    const lean = rng.range(-0.15, 0.15) * w;
    ctx.beginPath();
    ctx.moveTo(x - bw, h);
    ctx.quadraticCurveTo(x - bw * 0.5 + lean * 0.5, (h + top) / 2, x + lean, top);
    ctx.quadraticCurveTo(x + bw * 0.5 + lean * 0.5, (h + top) / 2, x + bw, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, h, 0, top);
    grad.addColorStop(0, 'hsl(75 30% 11%)');
    grad.addColorStop(0.45, color());
    grad.addColorStop(1, 'hsl(64 30% 40%)');
    ctx.fillStyle = grad;
    ctx.fill();
  }
}

export interface FoliageTextures {
  map: Texture;
  normalMap: Texture;
}

/** Draws the foliage atlas and derives a normal map from its luminance. */
export function createFoliageAtlas(size: number): FoliageTextures {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Ctx;
  const rng = new Random(4242);
  ctx.clearRect(0, 0, size, size);

  withRegion(ctx, size, ATLAS.broadleaf, (w, h) => drawBroadleaf(ctx, w, h, rng));
  withRegion(ctx, size, ATLAS.palm, (w, h) => drawFrond(ctx, w, h, rng, 34, 0.5, 0.05, 2));
  withRegion(ctx, size, ATLAS.fern, (w, h) => drawFrond(ctx, w, h, rng, 26, 0.42, 0.1, -3));
  withRegion(ctx, size, ATLAS.grass, (w, h) =>
    drawGrass(ctx, w, h, rng, 26, () => `hsl(${(76 + rng.range(-10, 10)).toFixed(0)} 34% ${(25 + rng.range(-6, 6)).toFixed(0)}%)`),
  );
  withRegion(ctx, size, ATLAS.rice, (w, h) =>
    drawGrass(ctx, w, h, rng, 9, () => `hsl(${(84 + rng.range(-6, 6)).toFixed(0)} 44% ${(28 + rng.range(-4, 5)).toFixed(0)}%)`),
  );
  withRegion(ctx, size, ATLAS.bamboo, (w, h) => {
    for (let i = 0; i < 26; i++) {
      ctx.save();
      ctx.translate(rng.range(0.15, 0.85) * w, rng.range(0.2, 0.95) * h);
      ctx.rotate(rng.range(-2.6, 2.6));
      drawLeaf(ctx, w * rng.range(0.3, 0.45), w * rng.range(0.035, 0.05), leafColor(rng, -2), false);
      ctx.restore();
    }
  });
  withRegion(ctx, size, ATLAS.bigleaf, (w, h) => {
    ctx.save();
    ctx.translate(w / 2, h * 0.98);
    drawLeaf(ctx, h * 0.95, w * 0.62, 'hsl(96 42% 24%)', true);
    ctx.restore();
  });
  withRegion(ctx, size, ATLAS.vine, (w, h) => {
    ctx.strokeStyle = '#4a4a22';
    ctx.lineWidth = w * 0.08;
    ctx.beginPath();
    ctx.moveTo(w / 2, h);
    for (let y = h; y > 0; y -= h / 12) ctx.lineTo(w / 2 + Math.sin(y * 0.1) * w * 0.12, y);
    ctx.stroke();
    for (let i = 0; i < 16; i++) {
      ctx.save();
      ctx.translate(w / 2 + rng.range(-0.1, 0.1) * w, rng.range(0.05, 0.95) * h);
      ctx.rotate(rng.range(-2, 2));
      drawLeaf(ctx, w * 0.45, w * 0.22, leafColor(rng, 2), false);
      ctx.restore();
    }
  });

  // Normal map from luminance (leaf veins and edges create relief).
  const img = ctx.getImageData(0, 0, size, size);
  const src = img.data;
  const lum = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const a = (src[i * 4 + 3] as number) / 255;
    lum[i] = (((src[i * 4] as number) * 0.3 + (src[i * 4 + 1] as number) * 0.59 + (src[i * 4 + 2] as number) * 0.11) / 255) * 0.6 + a * 0.4;
  }
  const nCanvas = document.createElement('canvas');
  nCanvas.width = nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d') as Ctx;
  const nImg = nCtx.createImageData(size, size);
  const dst = nImg.data;
  const k = 3.0 * (size / 1024);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = Math.max(x - 1, 0);
      const xp = Math.min(x + 1, size - 1);
      const ym = Math.max(y - 1, 0);
      const yp = Math.min(y + 1, size - 1);
      const dx = ((lum[y * size + xp] as number) - (lum[y * size + xm] as number)) * k;
      // Canvas y grows downwards while texture v grows upwards (flipY), so invert dy.
      const dy = -((lum[yp * size + x] as number) - (lum[ym * size + x] as number)) * k;
      const len = Math.hypot(dx, dy, 1);
      const p = (y * size + x) * 4;
      dst[p] = (-dx / len) * 127.5 + 127.5;
      dst[p + 1] = (-dy / len) * 127.5 + 127.5;
      dst[p + 2] = (1 / len) * 127.5 + 127.5;
      dst[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  // Bleed colour into transparent texels so mipmaps do not get dark fringes.
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = 'hsl(80 35% 22%)';
  ctx.globalAlpha = 0.004;
  ctx.fillRect(0, 0, size, size);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 4;
  const normalMap = new CanvasTexture(nCanvas);
  normalMap.colorSpace = NoColorSpace;
  normalMap.minFilter = LinearMipmapLinearFilter;
  return { map, normalMap };
}
