// Types only: the contract between the page's main bundle (`pageShot.ts`) and the lazily loaded rasterizer bundle
// (`shotRasterizer.ts`). The main bundle never imports the rasterizer library.
import type { ShotFormat } from '../debug/pageShotProtocol';

export interface RasterRequest {
  /** The DOM element to draw (`document.documentElement` or a target). */
  root: object;
  /** CSS pixels the root is laid out at, and the canvas scale (output pixels per CSS pixel). */
  width: number;
  height: number;
  scale: number;
  backgroundColor?: string;
  timeoutMs: number;
  /** Called with each ORIGINAL node before it is cloned; false drops it (and its subtree). */
  filter(node: unknown): boolean;
  /** Called with each element CLONE after its children are cloned. */
  onCloneEachNode(clone: unknown): void;
}

export interface EncodedImage {
  byteLength: number;
  /** Base64 without a `data:` prefix. */
  base64: string;
}

export interface RenderedImage {
  /** Canvas size in output pixels. */
  width: number;
  height: number;
  encode(format: ShotFormat, quality: number | undefined): Promise<EncodedImage>;
}

export interface RasterApi {
  render(request: RasterRequest): Promise<RenderedImage>;
}
