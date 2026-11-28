// The method table. Handlers receive untrusted params and must validate them.
import type { BoardEntry } from '../board/boardEntry';
import type { PermissionNeed } from '../board/boardPermissions';
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import type { SessionPicks } from '../permissions/sessionPicks';
import type { BoardSettingsService } from '../settings/boardSettingsService';
import type { PersephoneServices } from '../host/persephonePorts';
import type { BoardStateStore } from './boardStateStore';
import { BridgeFailure, type ThemeKind } from './protocol';

export interface BridgeServices {
  state: BoardStateStore;
  settings: BoardSettingsService;
  themeKind(): ThemeKind;
  /** The one permission check: what the board may use right now (grant, trust, session deny). */
  permissions: {
    effective(entry: BoardEntry): EffectiveGrant;
    /** The files and folders this board picked in dialogs this session. */
    picks(entry: BoardEntry): SessionPicks;
    /** Stores a remembered folder or file grant (US-041); false when it could not be stored. */
    rememberPath(entry: BoardEntry, kind: 'folder' | 'file', canonicalPath: string): Promise<boolean>;
    /** Permission changes (a watch re-checks its target on one). */
    onDidChange?(listener: (change: { matches(entry: BoardEntry): boolean }) => unknown): { dispose(): unknown };
  };
  /** The host ports behind `window.persephone` (vars, clipboard, notifications); without them those methods are not offered. */
  persephone?: PersephoneServices;
}

export interface MethodContext {
  entry: BoardEntry;
  params: unknown;
  services: BridgeServices;
  /** The board's effective grant at call time (US-013 reads the fs scope from it). */
  grant: EffectiveGrant;
}

export interface BridgeMethod {
  name: string;
  /** The granted permission the board needs to call this method; checked in `BoardBridge.dispatch`. */
  requires?: PermissionNeed;
  handler(context: MethodContext): unknown;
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

export const BRIDGE_METHODS: readonly BridgeMethod[] = [
  {
    // The page-start signal: the host drops the previous page's watches and jobs (`hooks.onPageStart`). The answer is empty.
    name: 'hello',
    handler: () => ({}),
  },
  {
    name: 'state.get',
    handler: ({ entry, params, services }) => services.state.get(entry.id, paramsObject(params).key),
  },
  {
    name: 'state.set',
    handler: async ({ entry, params, services }) => {
      const { key, value } = paramsObject(params);
      await services.state.set(entry.id, key, value);
      return {};
    },
  },
  {
    name: 'state.delete',
    handler: async ({ entry, params, services }) => ({
      existed: await services.state.delete(entry.id, paramsObject(params).key),
    }),
  },
  {
    name: 'state.keys',
    handler: async ({ entry, services }) => ({ keys: await services.state.keys(entry.id) }),
  },
];
