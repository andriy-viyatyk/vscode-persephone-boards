// One job: run an MCP call through the confirmation gate, then the call adapter. A denied call never reaches the adapter.
// No `vscode` import.
import type { CallAdapter, CallOutcome } from '../agent/callAdapter';
import type { ConfirmationGate } from './confirmationPolicy';

export interface GatedInvoker {
  invoke(raw: unknown): Promise<CallOutcome>;
}

export function createGatedInvoker(deps: { adapter: CallAdapter; gate: ConfirmationGate }): GatedInvoker {
  return {
    async invoke(raw: unknown): Promise<CallOutcome> {
      const decision = await deps.gate.decide(raw);
      if (!decision.run) {
        return decision.outcome;
      }
      return deps.adapter.invoke(raw, decision.readsOnly ? { readsOnly: true } : undefined);
    },
  };
}
