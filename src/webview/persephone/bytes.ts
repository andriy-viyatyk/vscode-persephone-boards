// Bytes over the bridge are base64 strings in both directions (US-041: a webview cannot probe whether `postMessage`
// carries an `ArrayBuffer` to the host). Chunked so a large file does not overflow `String.fromCharCode`. DOM-free
// (`btoa` / `atob` are globals of the webview and of Node).

const CHUNK = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Port of Persephone's `toBytes` (`rpc/file-bytes.ts`): the bytes of a `Uint8Array`, `ArrayBuffer` or typed-array view, else `undefined`. */
export function toBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return undefined;
}
