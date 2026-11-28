// `persephone.settings.get`: Persephone's exact failure messages, in Persephone's order, all plain (no `.code`).
// Over a port, no `vscode` import. No permission is needed: a board only ever reaches its own settings.
import { missingIdentityMessage, usableStoredValue } from '../board/boardSettings';
import type { BoardEntry } from '../board/boardEntry';
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from './protocol';

export interface PersephoneSettingsPort {
  /** The stored value as written, `undefined` when the board never set it. */
  readStored(entry: BoardEntry, id: string): Promise<unknown>;
}

const fail = (message: string): BridgeFailure => new BridgeFailure('invalid-params', message);

export function createPersephoneSettingsMethods(port: PersephoneSettingsPort): BridgeMethod[] {
  return [
    {
      name: PERSEPHONE_METHODS.settingsGet,
      handler: async ({ entry, params }) => {
        const raw = params && typeof params === 'object' ? (params as { id?: unknown }).id : undefined;
        if (typeof raw !== 'string' || raw.trim().length === 0) {
          throw fail('Board setting id must be a non-empty string.');
        }
        const id = raw.trim();
        const manifest = entry.manifest?.manifest;
        const identity = missingIdentityMessage({ author: manifest?.author, name: manifest?.name });
        if (identity) {
          throw fail(identity);
        }
        const declaration = manifest?.settings.find((candidate) => candidate.id === id);
        if (!declaration) {
          throw fail(`Unknown or malformed board setting ${JSON.stringify(id)}.`);
        }
        const stored = await port.readStored(entry, declaration.id);
        if (stored === undefined) {
          return { value: declaration.default };
        }
        const usable = usableStoredValue(declaration, stored);
        if (usable === undefined) {
          throw fail(`Value for board setting ${JSON.stringify(id)} does not match type ${declaration.type}.`);
        }
        return { value: usable };
      },
    },
  ];
}
