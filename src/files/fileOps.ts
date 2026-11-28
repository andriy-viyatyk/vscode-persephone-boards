// The bodies of `readFile`, `writeFile`, `trashFile` and `getFileAccess`: ports of Persephone's `rpc/files.ts:23-41,201-249`,
// over `node:fs/promises` so error codes and messages are Node's. Bytes cross the bridge as base64. No `vscode` import.
import * as nodeFs from 'node:fs/promises';
import { MAX_FILE_BYTES } from '../bridge/protocol';
import type { PathPlatform } from '../fs/boardPaths';
import type { BoardFileAccess } from './boardFileAccess';
import { coded, fileAccessError, plain } from './fileErrors';
import { pathModule } from './pathRules';

export type FileEncoding = 'utf8' | 'base64' | 'binary';

export interface TrashPort {
  trash(path: string): Promise<void>;
}

export const FILE_TOO_LARGE_MESSAGE = `File is larger than the VS Code board bridge limit (${MAX_FILE_BYTES} bytes).`;
export const BINARY_NEEDS_BYTES_MESSAGE = 'writeFile with encoding "binary" needs a Uint8Array or ArrayBuffer.';

/** Persephone's `fileEncoding`: nullish is `utf8`; anything unknown is a plain error. */
export function fileEncoding(value: unknown): FileEncoding {
  if (value === undefined || value === null) {
    return 'utf8';
  }
  if (value === 'utf8' || value === 'base64' || value === 'binary') {
    return value;
  }
  throw plain(`Unknown file encoding "${String(value)}" — expected "utf8", "base64" or "binary".`);
}

export interface ReadFileResult {
  text?: string;
  base64?: string;
}

export async function readFile(access: BoardFileAccess, requestedPath: unknown, rawEncoding: unknown): Promise<ReadFileResult> {
  let filePath: string;
  try {
    filePath = await access.authorizeHostedRead(requestedPath as string);
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
  const encoding = fileEncoding(rawEncoding);
  let buffer: Buffer;
  try {
    const stat = await nodeFs.stat(filePath);
    if (stat.isFile() && stat.size > MAX_FILE_BYTES) {
      throw coded('io-error', FILE_TOO_LARGE_MESSAGE);
    }
    buffer = await nodeFs.readFile(filePath);
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
  return encoding === 'utf8' ? { text: buffer.toString('utf8') } : { base64: buffer.toString('base64') };
}

export interface WriteFileParams {
  path: unknown;
  encoding?: unknown;
  /** A string for every encoding (for `binary` the base64 of the bytes). */
  data?: unknown;
  /** The page could not make bytes of `binary` data. */
  binaryInvalid?: unknown;
  /** The page found `utf8`/`base64` data that is neither a string nor nullish. */
  dataInvalid?: unknown;
}

function decodedLength(data: string, encoding: FileEncoding): number {
  return encoding === 'utf8' ? Buffer.byteLength(data, 'utf8') : Math.floor((data.length * 3) / 4);
}

export async function writeFile(access: BoardFileAccess, params: WriteFileParams, platform: PathPlatform): Promise<void> {
  const requestedPath = params.path as string;
  let filePath: string;
  try {
    filePath = await access.authorize(requestedPath, 'write');
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
  const encoding = fileEncoding(params.encoding);
  const pm = pathModule(platform);
  try {
    await access.authorize(pm.dirname(requestedPath), 'write');
    await nodeFs.mkdir(pm.dirname(filePath), { recursive: true });
  } catch {
    const parent = await nodeFs.stat(pm.dirname(filePath)).catch((): undefined => undefined);
    if (!parent?.isDirectory()) {
      throw coded('permission-denied', 'A file grant does not authorize creating its parent folder.');
    }
  }
  let checkedPath: string;
  try {
    checkedPath = await access.authorize(requestedPath, 'write');
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
  const existing = await nodeFs.lstat(checkedPath).catch((): undefined => undefined);
  if (existing && !existing.isFile()) {
    throw coded('permission-denied', 'The write target must be a regular file.');
  }
  let body: Buffer;
  if (encoding === 'binary') {
    if (params.binaryInvalid === true || typeof params.data !== 'string') {
      throw plain(BINARY_NEEDS_BYTES_MESSAGE);
    }
    if (decodedLength(params.data, 'base64') > MAX_FILE_BYTES) {
      throw coded('io-error', FILE_TOO_LARGE_MESSAGE);
    }
    body = Buffer.from(params.data, 'base64');
  } else {
    const data = params.data;
    if (params.dataInvalid === true || (data !== undefined && data !== null && typeof data !== 'string')) {
      throw coded(
        'ERR_INVALID_ARG_TYPE',
        'The "string" argument must be of type string or an instance of Buffer, TypedArray, or DataView.',
      );
    }
    const text = typeof data === 'string' ? data : '';
    if (decodedLength(text, encoding) > MAX_FILE_BYTES) {
      throw coded('io-error', FILE_TOO_LARGE_MESSAGE);
    }
    body = Buffer.from(text, encoding);
  }
  try {
    await nodeFs.writeFile(checkedPath, body);
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
}

export async function trashFile(access: BoardFileAccess, requestedPath: unknown, trash: TrashPort): Promise<void> {
  let checkedPath: string;
  try {
    await access.authorize(requestedPath as string, 'write');
    checkedPath = await access.authorize(requestedPath as string, 'write');
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
  const existing = await nodeFs.lstat(checkedPath).catch((): undefined => undefined);
  if (!existing) {
    throw coded('not-found', 'The file does not exist.');
  }
  if (!existing.isFile()) {
    throw coded('permission-denied', 'Only a regular file can be moved to the Recycle Bin.');
  }
  try {
    await trash.trash(checkedPath);
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
}

export async function getFileAccess(access: BoardFileAccess, requestedPath: unknown): Promise<{ read: boolean; write: boolean }> {
  if (typeof requestedPath !== 'string' || requestedPath.trim().length === 0) {
    throw coded('invalid-argument', 'A file path is required.');
  }
  try {
    const [read, write] = await Promise.all([access.canAccess(requestedPath, 'read'), access.canAccess(requestedPath, 'write')]);
    return { read, write };
  } catch (error: unknown) {
    throw fileAccessError(error);
  }
}
