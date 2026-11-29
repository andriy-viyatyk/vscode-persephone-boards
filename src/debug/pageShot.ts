// One job: the host side of the `screenshot` page command: send it, then validate the page's answer. The page is untrusted:
// nothing in the answer is believed until checked (size cap, mime allow-list, image header, header dimensions).
// `vscode`-free (a fake page in tests).
import { PageCommandError } from './pageCommandProtocol';
import { call, type PageRequester } from './pageCommands';
import {
  parseShotArgs,
  SHOT_CAPTURED,
  SHOT_COMMAND,
  SHOT_FORMATS,
  SHOT_HOST_TIMEOUT_MS,
  SHOT_MAX_ANSWER_BYTES,
  type ShotAnswer,
  type ShotArgs,
  type ShotCaptured,
  type ShotFormat,
  type ShotRegion,
} from './pageShotProtocol';
import { imageSize } from '../vision/screenshotCapture';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_BASE64_CHARS = Math.ceil((SHOT_MAX_ANSWER_BYTES * 4) / 3) + 4;
const MAX_NOTES = 20;
const MAX_NOTE_CHARS = 500;

function internal(message: string): never {
  throw new PageCommandError('internal', `the page's screenshot answer is invalid: ${message}`);
}

function finite(value: unknown, what: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    return internal(`${what} is not a valid number`);
  }
  return value;
}

function regionOf(value: unknown): ShotRegion {
  if (typeof value !== 'object' || value === null) {
    return internal('no region');
  }
  const record = value as Record<string, unknown>;
  return { x: finite(record.x, 'region.x', -1e9), y: finite(record.y, 'region.y', -1e9), width: finite(record.width, 'region.width'), height: finite(record.height, 'region.height') };
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

/** Checks an answer from the page and returns the host's own view of it. */
export function validateShotAnswer(answer: Record<string, unknown>): ShotAnswer {
  const { data, mimeType } = answer;
  if (typeof data !== 'string' || data.length === 0) {
    return internal('no image data');
  }
  if (data.length > MAX_BASE64_CHARS || data.length % 4 !== 0 || !BASE64.test(data)) {
    return internal(data.length > MAX_BASE64_CHARS ? 'the picture is larger than the 8 MiB cap' : 'the image data is not base64');
  }
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') {
    return internal('the mime type is not image/png or image/jpeg');
  }
  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  if (bytes.length === 0 || bytes.length > SHOT_MAX_ANSWER_BYTES) {
    return internal('the picture is empty or larger than the 8 MiB cap');
  }
  const isPng = startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
  const isJpeg = startsWith(bytes, [0xff, 0xd8]);
  if ((mimeType === 'image/png' && !isPng) || (mimeType === 'image/jpeg' && !isJpeg)) {
    return internal('the bytes are not the image type the page claims');
  }
  const size = imageSize(bytes);
  if (!size || size.width < 1 || size.height < 1) {
    return internal('the image header is unreadable');
  }
  const format = (mimeType === 'image/png' ? 'png' : 'jpeg') as ShotFormat;
  if (!(SHOT_FORMATS as readonly string[]).includes(format)) {
    return internal('unknown format');
  }
  const captured = answer.captured as ShotCaptured;
  if (!(SHOT_CAPTURED as readonly string[]).includes(captured)) {
    return internal('"captured" is unknown');
  }
  const cssSize = answer.cssSize as { width?: unknown; height?: unknown } | undefined;
  const scale = finite(answer.scale, 'scale');
  if (scale <= 0 || scale > 1) {
    return internal('scale is outside (0, 1]');
  }
  const notes = Array.isArray(answer.notes)
    ? answer.notes.filter((note): note is string => typeof note === 'string').slice(0, MAX_NOTES).map((note) => note.slice(0, MAX_NOTE_CHARS))
    : [];
  return {
    bytes,
    mimeType,
    width: size.width,
    height: size.height,
    scale,
    cssSize: { width: finite(cssSize?.width, 'cssSize.width'), height: finite(cssSize?.height, 'cssSize.height') },
    devicePixelRatio: finite(answer.devicePixelRatio, 'devicePixelRatio'),
    format,
    ...(format === 'jpeg' && typeof answer.quality === 'number' && Number.isFinite(answer.quality) ? { quality: answer.quality } : {}),
    captured,
    region: regionOf(answer.region),
    ...(answer.truncated === true ? { truncated: true } : {}),
    notes,
  };
}

export async function screenshotPage(page: PageRequester, args: Partial<ShotArgs> = {}): Promise<ShotAnswer> {
  const parsed = parseShotArgs(args);
  const answer = await call(page, SHOT_COMMAND, parsed, SHOT_HOST_TIMEOUT_MS);
  return validateShotAnswer(answer);
}
