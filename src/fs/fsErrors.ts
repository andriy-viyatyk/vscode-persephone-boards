// Maps VS Code `FileSystemError` and Node errno shapes to bridge failures with fixed messages. Pure.
// The original message embeds absolute paths, so it is logged (by the caller) and never forwarded.
import { BridgeFailure } from '../bridge/protocol';

const NOT_FOUND = new Set(['FileNotFound', 'EntryNotFound', 'ENOENT']);
const WRONG_TYPE = new Set(['FileNotADirectory', 'FileIsADirectory', 'EntryNotADirectory', 'EntryIsADirectory', 'ENOTDIR', 'EISDIR']);

function codeOf(error: unknown): string | undefined {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) {
      return code;
    }
  }
  return undefined;
}

/**
 * A `BridgeFailure` passes through. An error with a string `code` becomes `not-found`, `wrong-type` or `io-error`
 * (message: only the board path the board sent). Anything else is returned unchanged so the bridge logs it and
 * answers `internal`.
 */
export function mapFsError(error: unknown, boardPath: string, warn?: (message: string) => void): Error {
  if (error instanceof BridgeFailure) {
    return error;
  }
  const code = codeOf(error);
  if (code === undefined) {
    return error instanceof Error ? error : new Error(String(error));
  }
  warn?.(`fs error ${code} for "${boardPath}": ${error instanceof Error ? error.message : String(error)}`);
  if (NOT_FOUND.has(code)) {
    return new BridgeFailure('not-found', `"${boardPath}" does not exist`);
  }
  if (WRONG_TYPE.has(code)) {
    return new BridgeFailure('wrong-type', `"${boardPath}" is not the kind of entry this call needs (file versus folder)`);
  }
  return new BridgeFailure('io-error', `the operating system refused or failed the operation on "${boardPath}"`);
}

export function isNotFound(error: unknown): boolean {
  const code = codeOf(error);
  return code !== undefined && NOT_FOUND.has(code);
}
