// The method table. Handlers receive untrusted params and must validate them.
import type { BoardEntry } from '../board/boardEntry';
import type { PermissionNeed } from '../board/boardPermissions';
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import type { BoardSettingsService } from '../settings/boardSettingsService';
import type { BoardStateStore } from './boardStateStore';
import { BASE_FEATURES, BRIDGE_API_VERSION, BridgeFailure, type BoardFeature, type ThemeKind } from './protocol';

export interface BridgeServices {
  state: BoardStateStore;
  settings: BoardSettingsService;
  /** The Board Settings page (US-019 sets it); until then `settings.openPage` rejects with `not-found`. */
  settingsPage?: { open(entry: BoardEntry): void | Promise<void> };
  themeKind(): ThemeKind;
  /** The one permission check: what the board may use right now (grant, trust, session deny). */
  permissions: { effective(entry: BoardEntry): EffectiveGrant };
  /** Features of this panel's bridge, evaluated per `hello` (default: the base set). */
  features?: () => readonly BoardFeature[];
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
    name: 'hello',
    handler: ({ params, services }) => {
      const { clientVersion } = paramsObject(params);
      if (clientVersion !== undefined && typeof clientVersion !== 'string') {
        throw new BridgeFailure('invalid-params', 'clientVersion must be a string');
      }
      return { version: BRIDGE_API_VERSION, features: [...(services.features?.() ?? BASE_FEATURES)], themeKind: services.themeKind() };
    },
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
