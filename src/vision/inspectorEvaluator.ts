// One job: run one expression in the test instance's extension host through the (unauthenticated, localhost)
// inspector: `Runtime.evaluate` with `awaitPromise` and `returnByValue`, one connection per call. No `vscode` import.
import { CdpClient, CdpTimeoutError } from './cdpClient';
import type { CdpTarget } from './cdpTargets';
import { listTargets } from './cdpTargets';
import { ForwardError } from './forwardError';

export type EvaluateOutcome = { value: unknown } | { exception: string };

export interface EvaluateConnection {
  send(method: string, params: Record<string, unknown>, options: { timeoutMs: number }): Promise<unknown>;
  close(): void;
}

export interface InspectorEvaluatorDeps {
  listTargets(port: number): Promise<CdpTarget[]>;
  connect(url: string, timeoutMs: number): Promise<EvaluateConnection>;
}

export interface InspectorEvaluator {
  evaluate(inspectPort: number, expression: string, options: { timeoutMs: number }): Promise<EvaluateOutcome>;
}

export const realInspectorEvaluatorDeps: InspectorEvaluatorDeps = {
  listTargets: (port) => listTargets(port),
  connect: async (url, timeoutMs) => {
    const client = await CdpClient.connect(url, { connectTimeoutMs: timeoutMs });
    return { send: (method, params, options) => client.send(method, params, options), close: () => client.close() };
  },
};

interface EvaluateReply {
  result?: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } };
}

export function createInspectorEvaluator(deps: InspectorEvaluatorDeps = realInspectorEvaluatorDeps): InspectorEvaluator {
  const unreachable = (port: number, detail: string): ForwardError =>
    new ForwardError(
      'unreachable',
      `Cannot reach the test instance's extension host on port ${port} (${detail}). It may have exited or reloaded: read testInstance.status.`,
    );
  const timedOut = (timeoutMs: number): ForwardError =>
    new ForwardError('timeout', `Timed out after ${Math.round(timeoutMs / 1000)} s. The call may still be running in the test instance (it is not cancelled).`);
  const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  return {
    async evaluate(inspectPort, expression, { timeoutMs }) {
      let targets: CdpTarget[];
      try {
        targets = await deps.listTargets(inspectPort);
      } catch (error) {
        throw unreachable(inspectPort, describe(error));
      }
      const target = targets.find((candidate) => candidate.type === 'node' && candidate.webSocketDebuggerUrl);
      if (!target?.webSocketDebuggerUrl) {
        throw unreachable(inspectPort, 'no extension host target');
      }
      let connection: EvaluateConnection;
      try {
        connection = await deps.connect(target.webSocketDebuggerUrl, Math.min(timeoutMs, 5000));
      } catch (error) {
        throw error instanceof CdpTimeoutError ? timedOut(timeoutMs) : unreachable(inspectPort, describe(error));
      }
      try {
        const reply = (await connection.send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true, silent: true },
          { timeoutMs },
        )) as EvaluateReply | undefined;
        const details = reply?.exceptionDetails;
        if (details) {
          const thrown = details.exception?.description ?? (typeof details.exception?.value === 'string' ? details.exception.value : undefined);
          return { exception: thrown ?? details.text ?? 'the evaluation threw' };
        }
        return { value: reply?.result?.value };
      } catch (error) {
        throw error instanceof CdpTimeoutError ? timedOut(timeoutMs) : unreachable(inspectPort, describe(error));
      } finally {
        connection.close();
      }
    },
  };
}
