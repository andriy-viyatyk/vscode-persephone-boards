// A hand-made effective grant for `fs` / `execute` tests: pick the scope and the flags, flip them between calls.
// The fs layer keeps its own `workspace` scope (the agent uses it); a manifest can no longer request it, but
// these tests still drive the layer with it.
import { requestAllows, type FileSystemScope, type PrivilegedRequest } from '../../board/boardPermissions';
import type { FsScope } from '../../fs/boardPaths';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import type { EffectiveGrant } from '../../permissions/effectiveGrant';
import { SessionPicks } from '../../permissions/sessionPicks';

export function fakeGrant(
  fileSystem: false | FsScope,
  execute = false,
  network: false | 'internet' | 'full' = false,
  openExternal = false,
  appScripting = false,
): EffectiveGrant {
  const effective: PrivilegedRequest = { fileSystem: fileSystem as false | FileSystemScope, execute, network, openExternal, appScripting };
  const features = [...(fileSystem === false ? [] : ['fs']), ...(execute ? ['execute'] : []), ...(network !== false ? ['network'] : [])];
  return {
    state: fileSystem === false && !execute && network === false && !openExternal && !appScripting ? 'none' : 'granted',
    request: effective,
    effective,
    folderGrants: [],
    fileGrants: [],
    allows: (need) => requestAllows(effective, need),
    features: () => features,
    explainDenial: (need) => `needs "${need}", which was not granted`,
  };
}

/** A full `BridgeServices.permissions` over a fixed or changing grant: own picks, remembered paths recorded in a list. */
export function stubPermissions(grant: () => EffectiveGrant = () => fakeGrant(false)): BridgeServices['permissions'] & { remembered: Array<[string, string]> } {
  const picks = new SessionPicks();
  const remembered: Array<[string, string]> = [];
  return {
    effective: () => grant(),
    picks: () => picks,
    rememberPath: async (_entry, kind, path) => {
      remembered.push([kind, path]);
      return true;
    },
    remembered,
  };
}

/** `permissions` service whose grant can be replaced at any time. */
export class MutableGrant {
  grant: EffectiveGrant;
  constructor(fileSystem: false | FsScope, execute = false, network: false | 'internet' | 'full' = false, openExternal = false) {
    this.grant = fakeGrant(fileSystem, execute, network, openExternal);
  }
  set(fileSystem: false | FsScope, execute = false, network: false | 'internet' | 'full' = false, openExternal = false): void {
    this.grant = fakeGrant(fileSystem, execute, network, openExternal);
  }
  readonly permissions = stubPermissions(() => this.grant);
}
