// One job: decide whether an MCP call runs now, needs the user's confirmation, or is denied. Pure decision logic over
// injected ports (classify, trust, the confirm dialog). No `vscode` import.
import type { CallOutcome } from '../agent/callAdapter';
import type { PathSegment } from '../agent/aiVisionLoader';
import type { CallClassification } from '../agent/callClassifier';
import type { CallInput } from '../agent/callInput';
import { parseCallInput } from '../agent/callInput';
import { isSessionEligible, sessionKeyOf } from './sessionKey';

export const CONFIRMATION_TIMEOUT_MS = 120_000;

export type ConfirmationAnswer = 'once' | 'session' | 'deny' | 'timeout' | 'busy';

export interface ConfirmationRequest {
  input: CallInput;
  classification: CallClassification;
  /** Set only when "Allow for this session" is offered. */
  sessionKey?: string;
}

/** `recheck` is asked after the dialog waited in a queue: true means a session allow now covers the call (no dialog). */
export type ConfirmPort = (request: ConfirmationRequest, recheck: () => boolean) => Promise<ConfirmationAnswer>;

export type GateDecision = { run: true; readsOnly: boolean } | { run: false; outcome: CallOutcome };

export interface ConfirmationGate {
  decide(raw: unknown): Promise<GateDecision>;
  /** Forgets every session allow (the server stopped). */
  reset(): void;
}

export interface ConfirmationGateDeps {
  classify: (input: CallInput) => Promise<CallClassification>;
  isTrusted: () => boolean;
  confirm: ConfirmPort;
  parsePath: (path: string) => PathSegment[];
}

function plainPath(path: string): string {
  // eslint-disable-next-line no-control-regex
  const collapsed = path.replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return collapsed === '' ? '(no path)' : collapsed;
}

function deny(message: string): GateDecision {
  return { run: false, outcome: { blocks: [message], images: [], isError: true } };
}

export function denialMessage(answer: 'deny' | 'timeout' | 'busy', path: string): string {
  const shown = plainPath(path);
  switch (answer) {
    case 'deny':
      return `Denied: the user did not allow "${shown}" in VS Code. Do not repeat the call; ask the user what to do instead.`;
    case 'timeout':
      return `Denied: no answer from the user within ${CONFIRMATION_TIMEOUT_MS / 1000} s for "${shown}". Ask the user to confirm in VS Code, then try again.`;
    case 'busy':
      return 'Denied: too many confirmations are waiting in VS Code. Wait for the user to answer them.';
  }
}

export function createConfirmationGate(deps: ConfirmationGateDeps): ConfirmationGate {
  const allowed = new Set<string>();
  return {
    reset(): void {
      allowed.clear();
    },
    async decide(raw: unknown): Promise<GateDecision> {
      const input = parseCallInput(raw);
      if ('error' in input) {
        // The adapter answers the validation error; nothing runs.
        return { run: true, readsOnly: false };
      }
      const classification = await deps.classify(input);
      if (classification.kind === 'read') {
        return { run: true, readsOnly: true };
      }
      if (!deps.isTrusted()) {
        // The adapter returns the Restricted Mode refusal; no dialog.
        return { run: true, readsOnly: false };
      }
      const key = sessionKeyOf(input, deps.parsePath);
      const eligible = isSessionEligible(key, classification);
      const covered = (): boolean => eligible && key !== undefined && allowed.has(key);
      if (covered()) {
        return { run: true, readsOnly: false };
      }
      const answer = await deps.confirm({ input, classification, ...(eligible ? { sessionKey: key } : {}) }, covered);
      if (answer === 'once') {
        return { run: true, readsOnly: false };
      }
      if (answer === 'session') {
        if (eligible && key !== undefined) {
          allowed.add(key);
        }
        return { run: true, readsOnly: false };
      }
      return deny(denialMessage(answer, input.path));
    },
  };
}
