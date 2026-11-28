// `persephone.var.*` over a port: Persephone's coercion (`String(x ?? "")`, `board-vars-bridge.ts:59-70`) and coded
// failures. The namespace is the board's identity (`entry.id`: `author/name`, else the folder key); a board never names it.
// No `vscode` import. No permission: only the live-trust check below.
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from './protocol';

export interface BoardVarsPort {
  get(namespace: string, name: string, env?: string): Promise<string | undefined>;
  set(namespace: string, name: string, value: string, env?: string): Promise<void>;
  list(namespace: string, env?: string): Promise<string[]>;
  delete(namespace: string, name: string, env?: string): Promise<void>;
}

function paramsObject(params: unknown): Record<string, unknown> {
  return params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
}

const text = (value: unknown): string => String(value ?? '');

/** `env` is only passed when the page gave one. */
function envOf(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : String(value);
}

export function createVarsMethods(port: BoardVarsPort): BridgeMethod[] {
  const methods: BridgeMethod[] = [];
  const add = (name: string, run: (namespace: string, params: Record<string, unknown>) => Promise<unknown>): void => {
    methods.push({
      name,
      handler: ({ entry, params, grant }) => {
        if (grant.state === 'restricted') {
          throw new BridgeFailure('permission-denied', 'This board is no longer trusted.', 'untrusted');
        }
        return run(entry.id, paramsObject(params));
      },
    });
  };
  add(PERSEPHONE_METHODS.varGet, async (ns, p) => ({ value: await port.get(ns, text(p.name), envOf(p.env)) }));
  add(PERSEPHONE_METHODS.varSet, async (ns, p) => {
    await port.set(ns, text(p.name), text(p.value), envOf(p.env));
    return {};
  });
  add(PERSEPHONE_METHODS.varList, async (ns, p) => ({ names: await port.list(ns, envOf(p.env)) }));
  add(PERSEPHONE_METHODS.varKeys, async (ns, p) => ({ names: await port.list(ns, envOf(p.env)) }));
  add(PERSEPHONE_METHODS.varDelete, async (ns, p) => {
    await port.delete(ns, text(p.name), envOf(p.env));
    return {};
  });
  return methods;
}
