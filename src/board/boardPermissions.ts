// Permission flag names and value rules adapted from persephone `src/shared/board/board-permissions.ts`
// @ 7a20ab7d; may diverge. Unlike Persephone there is no legacy/unrestricted mode: anything but a
// permissions object denies everything. Trust (the user's grant) is never read from the manifest.
// Pure: no `vscode` import.

export interface BoardPermissionFlags {
  execute: boolean;
  service: boolean;
  fileSystem: false | 'board' | 'full';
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
      fileSystem: fileSystem === 'board' || fileSystem === 'full' ? fileSystem : false,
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

  fileSystemMode(): false | 'board' | 'full' {
    return this.permissions.flags.fileSystem;
  }

  networkMode(): false | 'internet' | 'full' {
    return this.permissions.flags.network;
  }
}
