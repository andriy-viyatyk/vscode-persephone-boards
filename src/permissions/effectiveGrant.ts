// What a board may use right now: the manifest request, the stored grant, Workspace Trust and the
// session deny combined into one answer. Pure: no `vscode` import.
import type { BoardEntry } from '../board/boardEntry';
import {
  NO_REQUEST,
  isPrivileged,
  requestAllows,
  requestFromFlags,
  type PermissionNeed,
  type PrivilegedRequest,
} from '../board/boardPermissions';
import { requestHash, type StoredGrant } from './grantStore';

export type GrantState =
  | 'none' // board asks nothing privileged
  | 'granted' // stored grant matches
  | 'ungranted' // privileged request, no valid grant, prompt not answered
  | 'denied' // denied this session
  | 'restricted'; // workspace-source board in Restricted Mode

export interface EffectiveGrant {
  readonly state: GrantState;
  /** What the manifest asks. */
  readonly request: PrivilegedRequest;
  /** What the board may use now. */
  readonly effective: PrivilegedRequest;
  allows(need: PermissionNeed): boolean;
  /** Remembered folder grants (canonical paths); only populated when the state is `granted`. */
  readonly folderGrants: readonly string[];
  /** Remembered file grants (canonical paths); only populated when the state is `granted`. */
  readonly fileGrants: readonly string[];
  /** Feature names the effective grant would add (`fs`, `execute`); the caller filters to registered ones. */
  features(): string[];
  /** A message fragment for `permission-denied`, e.g. `needs "execute", which was not granted`. */
  explainDenial(need: PermissionNeed): string;
}

/** Persephone's denial message for a flag the manifest does not enable (`shared/board/board-grant.ts:39-44`). */
export function permissionDeniedMessage(flag: string): string {
  return `permission-denied: "${flag}" is not enabled in board-manifest.json`;
}

export const RESET_HINT =
  'open the board again from the Boards view to be asked again, or run "Persephone Boards: Reset Board Permissions..."';

/**
 * @param trusted Workspace Trust state.
 * @param deniedHash The request hash the user denied this session for this board place, if any.
 */
export function computeEffectiveGrant(
  entry: Pick<BoardEntry, 'source' | 'status' | 'manifest'>,
  stored: StoredGrant | undefined,
  trusted: boolean,
  deniedHash: string | undefined,
): EffectiveGrant {
  const flags = entry.status === 'ok' ? entry.manifest?.manifest.permissions.flags : undefined;
  const request = flags ? requestFromFlags(flags) : NO_REQUEST;
  let state: GrantState;
  let effective: PrivilegedRequest = NO_REQUEST;
  if (!isPrivileged(request)) {
    state = 'none';
  } else if (entry.source === 'workspace' && !trusted) {
    state = 'restricted';
  } else {
    const hash = requestHash(request);
    if (stored && stored.hash === hash) {
      state = 'granted';
      effective = request;
    } else {
      state = deniedHash === hash ? 'denied' : 'ungranted';
    }
  }
  const granted = effective;
  return {
    state,
    request,
    effective: granted,
    folderGrants: state === 'granted' ? (stored?.folderGrants ?? []) : [],
    fileGrants: state === 'granted' ? (stored?.fileGrants ?? []) : [],
    allows: (need) => requestAllows(granted, need),
    features: () => {
      const names: string[] = [];
      if (granted.fileSystem !== false) {
        names.push('fs');
      }
      if (granted.execute) {
        names.push('execute');
      }
      if (granted.network !== false) {
        names.push('network');
      }
      // `appScripting` has no bridge feature to register: its handler checks the live grant itself.
      return names;
    },
    explainDenial: (need) => {
      if (!requestAllows(request, need)) {
        return `needs "${need}", which the manifest does not request`;
      }
      switch (state) {
        case 'restricted':
          return `needs "${need}", which is unavailable because the workspace is in Restricted Mode`;
        case 'denied':
          return `needs "${need}", which was denied for this session (${RESET_HINT})`;
        default:
          return `needs "${need}", which was not granted`;
      }
    },
  };
}
