// `persephone.execute.*` bridge methods over a port (US-042). None has `requires`: the denial text of a start is Persephone's
// own and is raised inside `JobSession`, and kill / ack / jobs must keep working after a revoke. Page -> host binary (stdin)
// arrives as base64 (`src/webview/persephone/bytes.ts`). A handler never throws anything but a `BridgeFailure`. No `vscode` import.
import { parseJobRequest, type JobRequest } from '../execute/jobRequest';
import type { BridgeMethod } from './bridgeMethods';
import { PERSEPHONE_METHODS, type PersephoneJobInfo } from './protocol';

export interface BoardJobsPort {
  start(request: JobRequest): Promise<unknown>;
  stdin(jobId: string, data: string | Uint8Array): void;
  endStdin(jobId: string): void;
  kill(jobId: string, signal?: unknown): void;
  ack(jobId: string, bytes: number): void;
  list(): PersephoneJobInfo[];
}

function record(params: unknown): Record<string, unknown> {
  return params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
}

function jobIdOf(params: unknown): string | undefined {
  const { jobId } = record(params);
  return typeof jobId === 'string' ? jobId : undefined;
}

export function createPersephoneExecuteMethods(port: BoardJobsPort): BridgeMethod[] {
  return [
    { name: PERSEPHONE_METHODS.executeStart, handler: async ({ params }) => port.start(parseJobRequest(params)) },
    {
      name: PERSEPHONE_METHODS.executeStdin,
      handler: ({ params }) => {
        const jobId = jobIdOf(params);
        const { text, base64 } = record(params);
        if (jobId !== undefined) {
          if (typeof text === 'string') {
            port.stdin(jobId, text);
          } else if (typeof base64 === 'string') {
            port.stdin(jobId, new Uint8Array(Buffer.from(base64, 'base64')));
          }
        }
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.executeEndStdin,
      handler: ({ params }) => {
        const jobId = jobIdOf(params);
        if (jobId !== undefined) {
          port.endStdin(jobId);
        }
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.executeKill,
      handler: ({ params }) => {
        const jobId = jobIdOf(params);
        if (jobId !== undefined) {
          port.kill(jobId, record(params).signal);
        }
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.executeAck,
      handler: ({ params }) => {
        const jobId = jobIdOf(params);
        const { bytes } = record(params);
        if (jobId !== undefined && typeof bytes === 'number') {
          port.ack(jobId, bytes);
        }
        return {};
      },
    },
    { name: PERSEPHONE_METHODS.executeJobs, handler: () => ({ jobs: port.list() }) },
  ];
}
