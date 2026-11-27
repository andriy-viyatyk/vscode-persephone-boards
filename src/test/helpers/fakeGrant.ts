// A hand-made effective grant for `fs` / `execute` tests: pick the scope, write and execute flags, flip them between calls.
import type { BoardEntry } from '../../board/boardEntry';
import { requestAllows, type FileSystemScope, type PrivilegedRequest } from '../../board/boardPermissions';
import type { EffectiveGrant } from '../../permissions/effectiveGrant';

export function fakeGrant(fileSystem: false | FileSystemScope, fileSystemWrite = false, execute = false): EffectiveGrant {
  const effective: PrivilegedRequest = { fileSystem, fileSystemWrite: fileSystem !== false && fileSystemWrite, execute };
  const features = [...(fileSystem === false ? [] : ['fs']), ...(execute ? ['execute'] : [])];
  return {
    state: fileSystem === false && !execute ? 'none' : 'granted',
    request: effective,
    effective,
    allows: (need) => requestAllows(effective, need),
    features: () => features,
    explainDenial: (need) => `needs "${need}", which was not granted`,
  };
}

/** `permissions` service whose grant can be replaced at any time. */
export class MutableGrant {
  grant: EffectiveGrant;
  constructor(fileSystem: false | FileSystemScope, fileSystemWrite = false, execute = false) {
    this.grant = fakeGrant(fileSystem, fileSystemWrite, execute);
  }
  set(fileSystem: false | FileSystemScope, fileSystemWrite = false, execute = false): void {
    this.grant = fakeGrant(fileSystem, fileSystemWrite, execute);
  }
  readonly permissions = { effective: (entry: BoardEntry): EffectiveGrant => (void entry, this.grant) };
}
