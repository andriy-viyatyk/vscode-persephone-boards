// One job: the pure planning of a screenshot: which region, at what scale, and the encoding ladder. No DOM.
import {
  SHOT_DEFAULT_JPEG_QUALITY,
  SHOT_FALLBACK_JPEG_QUALITY,
  SHOT_HARD_LIMIT_BYTES,
  SHOT_MAX_FULL_PAGE_EDGE,
  SHOT_MAX_HALVINGS,
  SHOT_SOFT_LIMIT_BYTES,
  type ShotCaptured,
  type ShotFormat,
  type ShotRegion,
} from '../debug/pageShotProtocol';
import type { PageBounds, PageLayout } from './pageDom';
import type { EncodedImage, RenderedImage } from './shotRasterApi';

export interface PlannedShot {
  captured: ShotCaptured;
  /** CSS pixels, in page coordinates (the viewport region starts at the scroll offset). */
  region: ShotRegion;
  /** Output pixels per CSS pixel, never above 1. */
  outScale: number;
  truncated: boolean;
}

/** `min(1, maxEdge / longest side)`: one image pixel per CSS pixel at scale 1, never upscaled. */
export function outScaleFor(region: { width: number; height: number }, maxEdge: number): number {
  return Math.min(1, maxEdge / Math.max(region.width, region.height));
}

export function planShot(input: { mode: ShotCaptured; layout: PageLayout; bounds?: PageBounds; maxEdge: number }): PlannedShot {
  const { layout } = input;
  let region: ShotRegion;
  let truncated = false;
  if (input.mode === 'element' && input.bounds) {
    region = { x: input.bounds.x + layout.scrollX, y: input.bounds.y + layout.scrollY, width: input.bounds.width, height: input.bounds.height };
  } else if (input.mode === 'fullPage') {
    const width = Math.min(layout.scrollWidth, SHOT_MAX_FULL_PAGE_EDGE);
    const height = Math.min(layout.scrollHeight, SHOT_MAX_FULL_PAGE_EDGE);
    truncated = width < layout.scrollWidth || height < layout.scrollHeight;
    region = { x: 0, y: 0, width, height };
  } else {
    region = { x: layout.scrollX, y: layout.scrollY, width: layout.innerWidth, height: layout.innerHeight };
  }
  return { captured: input.mode, region, outScale: outScaleFor(region, input.maxEdge), truncated };
}

/** `rgba(0, 0, 0, 0)` and `transparent` paint nothing. */
export function isTransparentColor(color: string): boolean {
  const value = color.trim().toLowerCase();
  if (value === '' || value === 'transparent') {
    return true;
  }
  const match = /^rgba?\(([^)]*)\)$/.exec(value);
  if (!match) {
    return false;
  }
  const parts = match[1].split(/[,/\s]+/).filter(Boolean);
  return parts.length >= 4 && Number(parts[3]) === 0;
}

export interface LadderRequest {
  format: ShotFormat;
  quality?: number;
  /** The starting scale (`outScale` of the plan). */
  scale: number;
}

export interface LadderResult {
  encoded: EncodedImage;
  image: RenderedImage;
  format: ShotFormat;
  quality?: number;
  scale: number;
  notes: string[];
}

/**
 * Renders and encodes within the size caps, like `screenshotCapture.ts`: a PNG over the soft limit is retaken as JPEG (the
 * same render), a result over the hard limit is rendered again at half the scale, at most `SHOT_MAX_HALVINGS` times.
 * `render(scale)` and `encode` are the only side effects, so tests drive it with fakes.
 */
export async function encodeWithLadder(render: (scale: number) => Promise<RenderedImage>, request: LadderRequest): Promise<LadderResult> {
  const notes: string[] = [];
  let scale = request.scale;
  let format = request.format;
  let quality = format === 'jpeg' ? (request.quality ?? SHOT_DEFAULT_JPEG_QUALITY) : undefined;
  let image = await render(scale);
  let encoded = await image.encode(format, quality);
  if (format === 'png' && encoded.byteLength > SHOT_SOFT_LIMIT_BYTES) {
    notes.push(`The PNG was ${encoded.byteLength} bytes, so the picture was encoded as JPEG (quality ${SHOT_FALLBACK_JPEG_QUALITY}). Pass { format: "jpeg" } to ask for it.`);
    format = 'jpeg';
    quality = SHOT_FALLBACK_JPEG_QUALITY;
    encoded = await image.encode(format, quality);
  }
  let halvings = 0;
  while (encoded.byteLength > SHOT_HARD_LIMIT_BYTES && halvings < SHOT_MAX_HALVINGS) {
    halvings++;
    scale /= 2;
    notes.push(`The picture was ${encoded.byteLength} bytes, so it was rendered again at ${Math.round(scale * 1000) / 1000} pixels per CSS pixel.`);
    image = await render(scale);
    encoded = await image.encode(format, quality);
  }
  return { encoded, image, format, ...(quality !== undefined ? { quality } : {}), scale, notes };
}
