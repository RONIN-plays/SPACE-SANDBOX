import {
  ClampToEdgeWrapping, DataTexture, ImageBitmapLoader, LinearFilter, LinearMipmapLinearFilter, NoColorSpace,
  RepeatWrapping, SRGBColorSpace, Texture, type LoadingManager, type WebGLRenderer,
} from 'three';

const flat = (r: number, g: number, b: number, a = 255) => {
  const t = new DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true;
  return t;
};
/** Never disposed: one texel each, shared by every material. */
export const WHITE = flat(255, 255, 255);
export const BLACK = flat(0, 0, 0, 0);

let lastUploadFrame = -1;

/**
 * One image file. Decoding happens off the main thread; the GPU upload waits until the body is
 * actually visible, and at most one upload happens per frame so flights do not hitch.
 */
export class MapSlot {
  state: 'loading' | 'loaded' | 'ready' | 'failed' = 'loading';
  texture: Texture | null = null;
  /** Kept here because closing the bitmap zeroes its size. */
  width = 0;
  private dead = false;

  constructor(url: string, srgb: boolean, manager: LoadingManager, onFail?: () => void) {
    const loader = new ImageBitmapLoader(manager);
    loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    loader.load(url, (bitmap) => {
      if (this.dead) { bitmap.close(); return; }
      const t = new Texture(bitmap as unknown as HTMLImageElement);
      t.flipY = false; // already flipped while decoding
      t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      t.wrapS = RepeatWrapping;
      t.wrapT = ClampToEdgeWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      // The decoded copy of an 8k map is 128 MB; drop it once the GPU has it.
      t.onUpdate = () => { bitmap.close(); t.onUpdate = null; };
      this.width = bitmap.width;
      this.texture = t;
      this.state = 'loaded';
    }, undefined, () => {
      if (this.dead) return;
      this.state = 'failed';
      onFail?.();
    });
  }

  /** Returns the texture once it is on the GPU. */
  get(renderer: WebGLRenderer): Texture | null {
    if (this.state === 'loaded' && this.texture) {
      const frame = renderer.info.render.frame;
      if (frame === lastUploadFrame) return null;
      lastUploadFrame = frame;
      this.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      renderer.initTexture(this.texture);
      this.state = 'ready';
    }
    return this.state === 'ready' ? this.texture : null;
  }

  dispose(): void {
    this.dead = true;
    if (this.state === 'loaded') (this.texture?.image as ImageBitmap | undefined)?.close();
    this.texture?.dispose();
    this.texture = null;
  }
}
