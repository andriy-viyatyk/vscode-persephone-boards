// `fs.*` bridge methods over a port. No `vscode` import: the port hides the file system.
import type { FsScope } from '../fs/boardPaths';
import { MAX_FIND_EXCLUDES, MAX_FIND_PATTERN_LENGTH, MAX_FIND_RESULTS } from '../fs/fsLimits';
import type { BridgeMethod, MethodContext } from './bridgeMethods';
import { BridgeFailure, type BoardFsEntry, type BoardFsInfo, type BoardFsStat } from './protocol';

/** What the live grant allows for this call (read from `ctx.grant`, never cached). */
export interface FsAccess {
  scope: FsScope;
  canWrite: boolean;
}

export interface FsFindParams {
  pattern: string;
  base?: string;
  exclude?: string[];
  maxResults?: number;
}

export interface BoardFsPort {
  info(access: FsAccess): Promise<BoardFsInfo>;
  stat(access: FsAccess, path: string): Promise<BoardFsStat | undefined>;
  readDirectory(access: FsAccess, path: string): Promise<BoardFsEntry[]>;
  findFiles(access: FsAccess, params: FsFindParams): Promise<{ files: string[]; truncated: boolean }>;
  readText(access: FsAccess, path: string, maxBytes?: number): Promise<string>;
  writeText(access: FsAccess, path: string, text: string, createParents: boolean): Promise<{ size: number }>;
  watch(access: FsAccess, pattern: string, base?: string): Promise<string>;
  unwatch(watchId: string): void;
  openInEditor(access: FsAccess, path: string, options: { beside: boolean; preview: boolean }): Promise<void>;
}

function paramsObject(params: unknown): Record<string, unknown> {
  if (params === undefined) {
    return {};
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new BridgeFailure('invalid-params', 'params must be an object');
  }
  return params as Record<string, unknown>;
}

function accessOf(context: MethodContext): FsAccess {
  const scope = context.grant.effective.fileSystem;
  if (scope === false) {
    throw new BridgeFailure('permission-denied', 'no file-system scope is granted');
  }
  return { scope, canWrite: context.grant.allows('fs.write') };
}

function pathParam(record: Record<string, unknown>, name = 'path'): string {
  const value = record[name];
  if (typeof value !== 'string') {
    throw new BridgeFailure('invalid-params', `${name} must be a string`);
  }
  return value;
}

function optionalString(record: Record<string, unknown>, name: string): string | undefined {
  const value = record[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new BridgeFailure('invalid-params', `${name} must be a string`);
  }
  return value;
}

function globParam(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new BridgeFailure('invalid-params', `${name} must be a non-empty string`);
  }
  if (value.length > MAX_FIND_PATTERN_LENGTH) {
    throw new BridgeFailure('invalid-params', `${name} is longer than ${MAX_FIND_PATTERN_LENGTH} characters`);
  }
  if (value.includes('\\')) {
    throw new BridgeFailure('invalid-params', `${name} must use "/" (no backslash)`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new BridgeFailure('invalid-params', `${name} contains a control character`);
  }
  if (value.startsWith('/')) {
    throw new BridgeFailure('invalid-params', `${name} must be relative (no leading "/")`);
  }
  if (value.split('/').includes('..')) {
    throw new BridgeFailure('invalid-params', `${name} may not contain ".."`);
  }
  return value;
}

function findParams(record: Record<string, unknown>): FsFindParams {
  const params: FsFindParams = { pattern: globParam(record.pattern, 'pattern') };
  const base = optionalString(record, 'base');
  if (base !== undefined) {
    params.base = base;
  }
  if (record.exclude !== undefined) {
    const exclude = record.exclude;
    if (!Array.isArray(exclude) || exclude.length > MAX_FIND_EXCLUDES || exclude.some((item) => typeof item !== 'string')) {
      throw new BridgeFailure('invalid-params', `exclude must be an array of at most ${MAX_FIND_EXCLUDES} strings`);
    }
    params.exclude = exclude.map((item, index) => globParam(item, `exclude[${index}]`));
  }
  if (record.maxResults !== undefined) {
    const max = record.maxResults;
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_FIND_RESULTS) {
      throw new BridgeFailure('invalid-params', `maxResults must be an integer from 1 to ${MAX_FIND_RESULTS}`);
    }
    params.maxResults = max;
  }
  return params;
}

export function createFsMethods(port: BoardFsPort): BridgeMethod[] {
  return [
    { name: 'fs.info', requires: 'fs.read', handler: (context) => port.info(accessOf(context)) },
    {
      name: 'fs.stat',
      requires: 'fs.read',
      handler: async (context) => {
        const path = pathParam(paramsObject(context.params));
        const stat = await port.stat(accessOf(context), path);
        return stat ? { found: true, stat } : { found: false };
      },
    },
    {
      name: 'fs.readDirectory',
      requires: 'fs.read',
      handler: async (context) => ({ entries: await port.readDirectory(accessOf(context), pathParam(paramsObject(context.params))) }),
    },
    {
      name: 'fs.findFiles',
      requires: 'fs.read',
      handler: (context) => port.findFiles(accessOf(context), findParams(paramsObject(context.params))),
    },
    {
      name: 'fs.readText',
      requires: 'fs.read',
      handler: async (context) => {
        const record = paramsObject(context.params);
        const path = pathParam(record);
        let maxBytes: number | undefined;
        if (record.maxBytes !== undefined) {
          if (typeof record.maxBytes !== 'number' || !Number.isInteger(record.maxBytes) || record.maxBytes < 1) {
            throw new BridgeFailure('invalid-params', 'maxBytes must be a positive integer');
          }
          maxBytes = record.maxBytes;
        }
        return { text: await port.readText(accessOf(context), path, maxBytes) };
      },
    },
    {
      name: 'fs.writeText',
      requires: 'fs.write',
      handler: (context) => {
        const record = paramsObject(context.params);
        const path = pathParam(record);
        if (typeof record.text !== 'string') {
          throw new BridgeFailure('invalid-params', 'text must be a string');
        }
        if (record.createParents !== undefined && typeof record.createParents !== 'boolean') {
          throw new BridgeFailure('invalid-params', 'createParents must be a boolean');
        }
        return port.writeText(accessOf(context), path, record.text, record.createParents === true);
      },
    },
    {
      name: 'fs.watch',
      requires: 'fs.read',
      handler: async (context) => {
        const record = paramsObject(context.params);
        const pattern = globParam(record.pattern, 'pattern');
        return { watchId: await port.watch(accessOf(context), pattern, optionalString(record, 'base')) };
      },
    },
    {
      name: 'fs.openInEditor',
      requires: 'fs.read',
      handler: async (context) => {
        const record = paramsObject(context.params);
        const path = pathParam(record);
        for (const name of ['beside', 'preview']) {
          if (record[name] !== undefined && typeof record[name] !== 'boolean') {
            throw new BridgeFailure('invalid-params', `${name} must be a boolean`);
          }
        }
        await port.openInEditor(accessOf(context), path, { beside: record.beside === true, preview: record.preview === true });
        return {};
      },
    },
    {
      name: 'fs.unwatch',
      requires: 'fs.read',
      handler: (context) => {
        port.unwatch(pathParam(paramsObject(context.params), 'watchId'));
        return {};
      },
    },
  ];
}
