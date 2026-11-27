// Permission flag names adapted from persephone `src/shared/board/board-permissions.ts` @ 7a20ab7d, but
// the value model is this extension's own: `fileSystem: false | "board" | "workspace" | "full"` (read
// only), `fileSystemWrite`, `execute`. The Persephone-only flags are still parsed but unused: they are
// never part of a grant. There is no legacy/unrestricted mode: anything but a permissions object denies
// everything. Trust (the user's grant) is never read from the manifest.
// Pure: no `vscode` import.

export type FileSystemScope = 'board' | 'workspace' | 'full';

export interface BoardPermissionFlags {
  execute: boolean;
  service: boolean;
  fileSystem: false | FileSystemScope;
  /** Write access within the `fileSystem` scope; only meaningful when `fileSystem` is not false. */
  fileSystemWrite: boolean;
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
  fileSystemWrite: false,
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

function isFileSystemScope(value: unknown): value is FileSystemScope {
  return value === 'board' || value === 'workspace' || value === 'full';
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
      fileSystemWrite: source.fileSystemWrite === true,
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
    return value === true || value === 'full' || value === 'workspace' || value === 'board' || value === 'internet';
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
  if (fileSystem !== undefined && fileSystem !== false && !isFileSystemScope(fileSystem)) {
    issues.push({ field: 'permissions.fileSystem', message: 'Unknown value; use false, "board", "workspace" or "full". Treated as false.' });
  }
  const hasScope = isFileSystemScope(fileSystem);
  if (source.fileSystemWrite === true && !hasScope) {
    issues.push({ field: 'permissions.fileSystemWrite', message: 'Needs "fileSystem" to be set; ignored.' });
  }
  return issues;
}

// ---- What the user is asked to grant -------------------------------------------------------------

export type PermissionNeed = 'fs.read' | 'fs.write' | 'execute' | 'network';

/** The part of the manifest the user grants. */
export interface PrivilegedRequest {
  fileSystem: false | FileSystemScope;
  fileSystemWrite: boolean;
  execute: boolean;
  network: false | 'internet' | 'full';
}

export const NO_REQUEST: PrivilegedRequest = { fileSystem: false, fileSystemWrite: false, execute: false, network: false };

export function requestFromFlags(flags: BoardPermissionFlags): PrivilegedRequest {
  return {
    fileSystem: flags.fileSystem,
    fileSystemWrite: flags.fileSystem !== false && flags.fileSystemWrite,
    execute: flags.execute,
    network: flags.network,
  };
}

/** True when the request needs a user grant (anything beyond reading the board's own folder). */
export function isPrivileged(request: PrivilegedRequest): boolean {
  return request.execute || request.network !== false || request.fileSystemWrite || request.fileSystem === 'workspace' || request.fileSystem === 'full';
}

/** What a board may always use: read-only access to its own folder, when requested. */
export function unprivilegedPart(request: PrivilegedRequest): PrivilegedRequest {
  return { fileSystem: request.fileSystem === 'board' ? 'board' : false, fileSystemWrite: false, execute: false, network: false };
}

export function requestAllows(request: PrivilegedRequest, need: PermissionNeed): boolean {
  switch (need) {
    case 'fs.read':
      return request.fileSystem !== false;
    case 'fs.write':
      return request.fileSystem !== false && request.fileSystemWrite;
    case 'execute':
      return request.execute;
    case 'network':
      return request.network !== false;
  }
}

/** Stable text form, e.g. `fs=workspace;write;exec`. Also the input of the grant hash. */
export function canonicalRequestKey(request: PrivilegedRequest): string {
  const parts: string[] = [];
  if (request.fileSystem !== false) {
    parts.push(`fs=${request.fileSystem}`);
    if (request.fileSystemWrite) {
      parts.push('write');
    }
  }
  if (request.execute) {
    parts.push('exec');
  }
  if (request.network !== false) {
    parts.push(`net=${request.network}`);
  }
  return parts.length > 0 ? parts.join(';') : 'none';
}

/** Plain-word lines, one per permission. No flag names. */
export function describeRequest(request: PrivilegedRequest): string[] {
  const lines: string[] = [];
  if (request.fileSystem === 'board') {
    lines.push("Read files inside the board's own folder");
  } else if (request.fileSystem === 'workspace') {
    lines.push('Read files in the open workspace folders');
  } else if (request.fileSystem === 'full') {
    lines.push('Read files anywhere on this computer');
  }
  if (request.fileSystem !== false && request.fileSystemWrite) {
    lines.push('Change those files as well, which can change what runs in this workspace');
  }
  if (request.execute) {
    lines.push('Run programs and scripts on this computer, including shell commands');
  }
  if (request.network === 'internet') {
    lines.push('Load data from the internet (not from this computer or your local network)');
  } else if (request.network === 'full') {
    lines.push('Connect to any network address, including this computer and your local network');
  }
  return lines;
}
