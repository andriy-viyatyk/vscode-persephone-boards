// Permission flags on persephone's semantics (`src/shared/board/board-permissions.ts`): `fileSystem:
// false | "board" | "full"` (read and write: there is no read-only level), `execute`, `network: false |
// "internet" | "full"`, `openExternal` and `appScripting` (`persephone.call`, US-054) are the five flags the
// user grants. The other Persephone-only flags are parsed and ignored. One stricter rule than Persephone: there is no legacy/unrestricted
// mode, anything but a permissions object denies everything. Trust (the user's grant) is never read
// from the manifest.
// Pure: no `vscode` import.

/** What a board may touch. (`workspace` no longer exists for boards; the fs layer still has it for the agent.) */
export type FileSystemScope = 'board' | 'full';

export interface BoardPermissionFlags {
  execute: boolean;
  service: boolean;
  fileSystem: false | FileSystemScope;
  openExternal: boolean;
  appScripting: boolean;
  network: false | 'internet' | 'full';
  clipboardRead: boolean;
  camera: boolean;
  microphone: boolean;
  computerAudio: boolean;
  geolocation: boolean;
  notifications: boolean;
  themes: boolean;
}

export interface NormalizedBoardPermissions {
  /** True when the manifest `permissions` value was an object. */
  declared: boolean;
  flags: BoardPermissionFlags;
}

const DENY_ALL: BoardPermissionFlags = {
  execute: false,
  service: false,
  fileSystem: false,
  openExternal: false,
  appScripting: false,
  network: false,
  clipboardRead: false,
  camera: false,
  microphone: false,
  computerAudio: false,
  geolocation: false,
  notifications: false,
  themes: false,
};

/** Persephone flags that have no effect in VS Code. */
const IGNORED_FLAGS = [
  'service',
  'clipboardRead',
  'camera',
  'microphone',
  'computerAudio',
  'geolocation',
  'notifications',
  'themes',
] as const;

function isFileSystemScope(value: unknown): value is FileSystemScope {
  return value === 'board' || value === 'full';
}

/**
 * Parse a raw manifest `permissions` value. Only an object grants anything; absent, an array or any
 * other value denies everything (no legacy/unrestricted mode). Every flag defaults to false.
 */
export function normalizePermissions(raw: unknown): NormalizedBoardPermissions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { declared: false, flags: { ...DENY_ALL } };
  }
  const source = raw as Record<string, unknown>;
  const fileSystem = source.fileSystem;
  const network = source.network;
  return {
    declared: true,
    flags: {
      execute: source.execute === true,
      service: source.service === true,
      fileSystem: isFileSystemScope(fileSystem) ? fileSystem : false,
      openExternal: source.openExternal === true,
      appScripting: source.appScripting === true,
      network: network === 'internet' || network === 'full' ? network : false,
      clipboardRead: source.clipboardRead === true,
      camera: source.camera === true,
      microphone: source.microphone === true,
      computerAudio: source.computerAudio === true,
      geolocation: source.geolocation === true,
      notifications: source.notifications === true,
      themes: source.themes === true,
    },
  };
}

/** Read-only query surface over normalized permissions (what the manifest requests). */
export class BoardPermissionQuery {
  constructor(private readonly permissions: NormalizedBoardPermissions) {}

  static fromManifest(raw: unknown): BoardPermissionQuery {
    return new BoardPermissionQuery(normalizePermissions(raw));
  }

  /** True when the manifest declared a permissions object. */
  isDeclared(): boolean {
    return this.permissions.declared;
  }

  allows(flag: keyof BoardPermissionFlags): boolean {
    const value = this.permissions.flags[flag];
    return value === true || value === 'full' || value === 'board' || value === 'internet';
  }

  fileSystemMode(): false | FileSystemScope {
    return this.permissions.flags.fileSystem;
  }

  networkMode(): false | 'internet' | 'full' {
    return this.permissions.flags.network;
  }
}

/** Manifest problems with the permission values (shown as tooltip warnings). */
export function permissionIssues(raw: unknown): { field: string; message: string }[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return [];
  }
  const source = raw as Record<string, unknown>;
  const issues: { field: string; message: string }[] = [];
  const fileSystem = source.fileSystem;
  if (fileSystem === 'workspace') {
    issues.push({
      field: 'permissions.fileSystem',
      message: '"workspace" no longer exists; treated as false. Use openFolderDialog + rememberFolder, or "full".',
    });
  } else if (fileSystem !== undefined && fileSystem !== false && !isFileSystemScope(fileSystem)) {
    issues.push({ field: 'permissions.fileSystem', message: 'Unknown value; use false, "board" or "full". Treated as false.' });
  }
  if (Object.prototype.hasOwnProperty.call(source, 'fileSystemWrite')) {
    issues.push({
      field: 'permissions.fileSystemWrite',
      message: '"fileSystemWrite" has no effect; fileSystem "board" includes write.',
    });
  }
  const network = source.network;
  if (network !== undefined && network !== false && network !== 'internet' && network !== 'full') {
    issues.push({ field: 'permissions.network', message: 'Unknown value; use false, "internet" or "full". Treated as false.' });
  }
  for (const flag of IGNORED_FLAGS) {
    if (source[flag] === true) {
      issues.push({ field: `permissions.${flag}`, message: `"${flag}" has no effect in VS Code.` });
    }
  }
  return issues;
}

// ---- What the user is asked to grant -------------------------------------------------------------

export type PermissionNeed = 'fs.read' | 'fs.write' | 'execute' | 'network' | 'openExternal' | 'appScripting';

/** The part of the manifest the user grants. */
export interface PrivilegedRequest {
  fileSystem: false | FileSystemScope;
  execute: boolean;
  network: false | 'internet' | 'full';
  openExternal: boolean;
  /** `persephone.call`: full control of VS Code through the agent tree (US-054). */
  appScripting: boolean;
}

export const NO_REQUEST: PrivilegedRequest = {
  fileSystem: false,
  execute: false,
  network: false,
  openExternal: false,
  appScripting: false,
};

export function requestFromFlags(flags: BoardPermissionFlags): PrivilegedRequest {
  return {
    fileSystem: flags.fileSystem,
    execute: flags.execute,
    network: flags.network,
    openExternal: flags.openExternal,
    appScripting: flags.appScripting,
  };
}

/** True when the request needs a user grant: any of the five flags. */
export function isPrivileged(request: PrivilegedRequest): boolean {
  return request.execute || request.network !== false || request.openExternal || request.appScripting || request.fileSystem !== false;
}

export function requestAllows(request: PrivilegedRequest, need: PermissionNeed): boolean {
  switch (need) {
    case 'fs.read':
    case 'fs.write': // write is implied by any scope (no read-only level)
      return request.fileSystem !== false;
    case 'execute':
      return request.execute;
    case 'network':
      return request.network !== false;
    case 'openExternal':
      return request.openExternal;
    case 'appScripting':
      return request.appScripting;
  }
}

/**
 * Stable text form, e.g. `v2|fs=board;exec;net=internet;ext`. Also the input of the grant hash: the
 * `v2|` prefix invalidates every grant stored before fileSystem became read-and-write.
 */
export function canonicalRequestKey(request: PrivilegedRequest): string {
  const parts: string[] = [];
  if (request.fileSystem !== false) {
    parts.push(`fs=${request.fileSystem}`);
  }
  if (request.execute) {
    parts.push('exec');
  }
  if (request.network !== false) {
    parts.push(`net=${request.network}`);
  }
  if (request.openExternal) {
    parts.push('ext');
  }
  if (request.appScripting) {
    parts.push('app'); // appended last: the keys, and so the stored grant hashes, of boards without the flag are unchanged
  }
  return parts.length > 0 ? `v2|${parts.join(';')}` : 'none';
}

/** Persephone's approved prompt lines (assets/guides/agents/boards/permissions.md), one per permission. */
export function describeRequest(request: PrivilegedRequest): string[] {
  const lines: string[] = [];
  if (request.fileSystem === 'board') {
    lines.push("Read and write files in this board's folder (including its own code) and files you pick in its dialogs.");
  } else if (request.fileSystem === 'full') {
    lines.push('Read and write any file you can access.');
  }
  if (request.execute) {
    lines.push('Run programs and scripts on this computer.');
  }
  if (request.network === 'internet') {
    lines.push('Connect to public internet services; local and private network addresses are blocked.');
  } else if (request.network === 'full') {
    lines.push('Connect to the internet, this computer, and your local network.');
  }
  if (request.openExternal) {
    lines.push('Open links or files in your browser or another app.');
  }
  if (request.appScripting) {
    lines.push('Control VS Code: run commands, change settings, use terminals and tasks, and drive other boards.');
  }
  return lines;
}
