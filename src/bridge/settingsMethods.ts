// `settings.*` bridge methods over a port. No `vscode` import. No permission is needed: a board only ever
// reaches its own settings (the port is bound to the board's entry, never to a param).
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, type BoardSettingValue } from './protocol';

export interface BoardSettingsPort {
  getAll(): Promise<Record<string, BoardSettingValue>>;
  get(id: unknown): Promise<BoardSettingValue>;
  set(id: unknown, value: unknown): Promise<void>;
  openPage(): Promise<void>;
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

export function createSettingsMethods(port: BoardSettingsPort): BridgeMethod[] {
  return [
    { name: 'settings.getAll', handler: async () => ({ values: await port.getAll() }) },
    {
      name: 'settings.get',
      handler: async ({ params }) => ({ value: await port.get(paramsObject(params).id) }),
    },
    {
      name: 'settings.set',
      handler: async ({ params }) => {
        const { id, value } = paramsObject(params);
        await port.set(id, value);
        return {};
      },
    },
    {
      name: 'settings.openPage',
      handler: async () => {
        await port.openPage();
        return {};
      },
    },
  ];
}
