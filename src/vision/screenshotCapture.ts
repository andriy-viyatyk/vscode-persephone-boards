// One job: take a screenshot of a CSS-pixel region of the workbench page. `planCapture` and `imageSize` are pure;
// `captureImage` runs the CDP call and the size ladder. Pixels: `clip.scale = outScale / devicePixelRatio`, so at
// outScale 1 one picture pixel is one CSS pixel (the space `Input.*` uses). No `vscode` import.
import { ScreenError, type Rect, type SessionLike, type Viewport } from './screenCdp';

export const DEFAULT_MAX_EDGE = 1568;
export const MIN_MAX_EDGE = 256;
export const MAX_MAX_EDGE = 4096;
export const DEFAULT_JPEG_QUALITY = 80;
/** A PNG over this many bytes is retaken as JPEG. */
export const SOFT_LIMIT_BYTES = 2 * 1024 * 1024;
/** Above this the image is downscaled; the hard stop is well below `MAX_IMAGE_BYTES` (8 MiB). */
export const HARD_LIMIT_BYTES = 6 * 1024 * 1024;
export const MAX_HALVINGS = 2;
const FALLBACK_JPEG_QUALITY = 85;

export interface PlanInput {
  viewport: Viewport;
  dpr: number;
  /** CSS pixels in the window; defaults to the whole viewport. */
  region?: Rect;
  maxEdge: number;
  /** Multiplies the output scale (the ladder's halving). */
  shrink?: number;
}

export interface CapturePlan {
  clip: { x: number; y: number; width: number; height: number; scale: number };
  /** Output pixels per CSS pixel (never above 1). */
  outScale: number;
  /** The size the image should have. */
  width: number;
  height: number;
  region: Rect;
  clamped: boolean;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Validates and clamps `region` to the viewport (fully outside is an error) and computes the CDP clip. */
export function planCapture(input: PlanInput): CapturePlan {
  const { viewport, dpr, maxEdge } = input;
  let region: Rect = input.region ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
  let clamped = false;
  if (input.region) {
    const { x, y, width, height } = input.region;
    if (![x, y, width, height].every(finite) || width < 1 || height < 1 || x < 0 || y < 0) {
      throw new ScreenError(
        'bad-args',
        '"rect" must be { x, y, width, height } in CSS pixels of the window: finite numbers, x and y >= 0, width and height >= 1. Example: screen.screenshot({ rect: { x: 0, y: 0, width: 400, height: 300 } })',
      );
    }
    if (x >= viewport.width || y >= viewport.height) {
      throw new ScreenError('bad-args', `"rect" starts outside the window, which is ${viewport.width}x${viewport.height} CSS pixels (0,0 is the top left).`);
    }
    const right = Math.min(x + width, viewport.width);
    const bottom = Math.min(y + height, viewport.height);
    clamped = right - x < width || bottom - y < height;
    region = { x, y, width: right - x, height: bottom - y };
    if (region.width < 1 || region.height < 1) {
      throw new ScreenError('bad-args', `"rect" is smaller than one pixel inside the ${viewport.width}x${viewport.height} window.`);
    }
  }
  const outScale = Math.min(1, maxEdge / Math.max(region.width, region.height)) * (input.shrink ?? 1);
  return {
    clip: { x: region.x, y: region.y, width: region.width, height: region.height, scale: outScale / dpr },
    outScale,
    width: Math.ceil(region.width * outScale),
    height: Math.ceil(region.height * outScale),
    region,
    clamped,
  };
}

/** Width and height from a PNG (IHDR) or JPEG (SOF) header; `undefined` for anything else. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.readUInt32BE(4) === 0x0d0a1a0a && buffer.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = buffer.readUInt16BE(offset + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

export interface CaptureRequest {
  format: 'png' | 'jpeg';
  /** JPEG only. */
  quality?: number;
  maxEdge: number;
  viewport: Viewport;
  dpr: number;
  region?: Rect;
}

export interface CaptureResult {
  bytes: Uint8Array;
  format: 'png' | 'jpeg';
  quality?: number;
  /** The actual size (from the image header; the plan's expectation when the header is unreadable). */
  width: number;
  height: number;
  outScale: number;
  region: Rect;
  clamped: boolean;
  notes: string[];
}

async function shoot(session: SessionLike, plan: CapturePlan, format: 'png' | 'jpeg', quality: number | undefined): Promise<Uint8Array> {
  const answer = (await session.send('Page.captureScreenshot', {
    format,
    ...(format === 'jpeg' && quality !== undefined ? { quality } : {}),
    clip: plan.clip,
  })) as { data?: unknown } | undefined;
  if (typeof answer?.data !== 'string' || answer.data === '') {
    throw new ScreenError('no-workbench', 'The test window returned no image. It may be minimized or busy; try again.');
  }
  return new Uint8Array(Buffer.from(answer.data, 'base64'));
}

/** Captures `request.region` (default: the viewport) and keeps the result small: see the size ladder in US-034. */
export async function captureImage(session: SessionLike, request: CaptureRequest): Promise<CaptureResult> {
  const notes: string[] = [];
  let format = request.format;
  let quality = format === 'jpeg' ? (request.quality ?? DEFAULT_JPEG_QUALITY) : undefined;
  let shrink = 1;
  const regionPart = request.region ? { region: request.region } : {};
  let plan = planCapture({ viewport: request.viewport, dpr: request.dpr, ...regionPart, maxEdge: request.maxEdge });
  let bytes = await shoot(session, plan, format, quality);
  if (format === 'png' && bytes.length > SOFT_LIMIT_BYTES) {
    notes.push(`The PNG was ${bytes.length} bytes, so the picture was retaken as JPEG (quality ${FALLBACK_JPEG_QUALITY}). Pass { format: "jpeg" } to ask for it.`);
    format = 'jpeg';
    quality = FALLBACK_JPEG_QUALITY;
    bytes = await shoot(session, plan, format, quality);
  }
  for (let halvings = 0; bytes.length > HARD_LIMIT_BYTES && halvings < MAX_HALVINGS; halvings++) {
    shrink /= 2;
    plan = planCapture({ viewport: request.viewport, dpr: request.dpr, ...regionPart, maxEdge: request.maxEdge, shrink });
    notes.push(`The image was still over ${HARD_LIMIT_BYTES} bytes, so it was captured at ${shrink} of the size (scale ${plan.outScale}).`);
    bytes = await shoot(session, plan, format, quality);
  }
  if (bytes.length > HARD_LIMIT_BYTES) {
    throw new ScreenError('too-large', `The image is still ${bytes.length} bytes after downscaling. Ask for a smaller area with { rect } or a smaller { maxEdge }.`);
  }
  const actual = imageSize(bytes);
  if (actual && (Math.abs(actual.width - plan.width) > 1 || Math.abs(actual.height - plan.height) > 1)) {
    notes.push(`The image is ${actual.width}x${actual.height}, not the expected ${plan.width}x${plan.height}; the scale and origin are approximate.`);
  }
  return {
    bytes,
    format,
    ...(quality !== undefined ? { quality } : {}),
    width: actual?.width ?? plan.width,
    height: actual?.height ?? plan.height,
    outScale: plan.outScale,
    region: plan.region,
    clamped: plan.clamped,
    notes,
  };
}
