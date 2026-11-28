// One job: describe a tool result part as one text line for the dev invoke hook. Pure; the file writer is injected.
export interface DataPartLike {
  mimeType: string;
  data: Uint8Array;
}

export type SaveImage = (bytes: Uint8Array, mimeType: string) => string;

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp', 'image/gif': 'gif' };

export function imageExtension(mimeType: string): string {
  return EXTENSIONS[mimeType] ?? 'bin';
}

export function dataPartLine(part: DataPartLike, save: SaveImage): string {
  if (part.mimeType.startsWith('image/')) {
    return `[image ${part.mimeType}, ${part.data.length} bytes, saved to ${save(part.data, part.mimeType)}]`;
  }
  return `[data ${part.mimeType}, ${part.data.length} bytes]`;
}
