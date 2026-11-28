// `persephone.var.get/set/list/keys/delete` (contract 2.1; `show` is absent, decision 9.11). Persephone keeps these in
// `shared-state-api.ts`, which does not exist here, so they have a file of their own. DOM-free.
// `env` is sent only when the board gave one. Coded host failures (`board-vars-unavailable`, `untrusted`) keep their `.code`.
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import { VAR_TIMEOUT_MS, toBoardError } from './errors';
import type { PersephoneFragment } from './types';

export const createVarsApi: PersephoneFragment = ({ client }) => {
  const call = async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    try {
      return ((await client.request(method, params, { timeoutMs: VAR_TIMEOUT_MS })) ?? {}) as Record<string, unknown>;
    } catch (failure: unknown) {
      throw toBoardError(failure);
    }
  };
  const withEnv = (params: Record<string, unknown>, env: string | undefined): Record<string, unknown> =>
    env === undefined ? params : { ...params, env };
  const names = (result: Record<string, unknown>): string[] => (Array.isArray(result.names) ? (result.names as string[]) : []);
  return {
    api: {
      var: {
        get: async (name: string, env?: string): Promise<string | undefined> => {
          const value = (await call(PERSEPHONE_METHODS.varGet, withEnv({ name }, env))).value;
          return typeof value === 'string' ? value : undefined;
        },
        set: async (name: string, value: string, env?: string): Promise<void> => {
          await call(PERSEPHONE_METHODS.varSet, withEnv({ name, value }, env));
        },
        list: async (env?: string): Promise<string[]> => names(await call(PERSEPHONE_METHODS.varList, withEnv({}, env))),
        keys: async (env?: string): Promise<string[]> => names(await call(PERSEPHONE_METHODS.varKeys, withEnv({}, env))),
        delete: async (name: string, env?: string): Promise<void> => {
          await call(PERSEPHONE_METHODS.varDelete, withEnv({ name }, env));
        },
      },
    },
  };
};
