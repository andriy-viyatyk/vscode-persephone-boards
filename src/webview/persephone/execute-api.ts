// `persephone.execute`, `executeNode` and `getJobs` (contract 2.4), a port of Persephone's `board-shim/execute-api.ts` over the
// bridge: `start` is one request whose rejection IS the handle's `error` event; stdin / end / kill / ack are fire-and-forget; output
// and exit arrive as one host event dispatched by job id. Chunks are acknowledged on arrival so the host's pause / resume window
// (D4) keeps the page's memory bounded without dropping output. DOM-free.
import { NO_TIMEOUT_MS, PERSEPHONE_EXECUTE_EVENT, PERSEPHONE_METHODS, type PersephoneExecuteEvent, type PersephoneJobInfo } from '../../bridge/protocol';
import { PAGE_BUFFER_CAP_BYTES } from '../../execute/executeLimits';
import { base64ToBytes, bytesToBase64, toBytes } from './bytes';
import { toBoardError } from './errors';
import { createExecuteHandle } from './executeHandle';
import { RunnerChannel } from './executeTypes';
import type { IExecuteHandle, IExecuteOptions, RunnerInboundChannel, RunnerInboundMsg, RunnerOutboundChannel, RunnerOutboundMsg, RunnerStartMsg } from './executeTypes';
import type { PersephoneFragment } from './types';

/** A job the board can still control after it lost the handle (`getJobs()`). */
export type JobControl = PersephoneJobInfo & { kill(signal?: string): void; write(data: string | Uint8Array): void; endStdin(): void };

type Deliver = (channel: RunnerInboundChannel, msg: RunnerInboundMsg) => void;

function chunkOf(value: unknown): Uint8Array {
  if (typeof value === 'string') {
    return base64ToBytes(value);
  }
  return toBytes(value) ?? new Uint8Array(0);
}

export const createExecuteApi: PersephoneFragment = ({ client }) => {
  let idCounter = 0;
  const handlers = new Map<string, Deliver>();
  client.onEvent(PERSEPHONE_EXECUTE_EVENT, (data) => {
    const event = (data ?? {}) as Partial<PersephoneExecuteEvent>;
    const deliver = typeof event.jobId === 'string' ? handlers.get(event.jobId) : undefined;
    if (!deliver || typeof event.jobId !== 'string') {
      return;
    }
    if (event.kind === 'stdout' || event.kind === 'stderr') {
      const chunk = chunkOf(event.chunk);
      // Acknowledged before the board's callback runs: a slow callback cannot stall the host.
      client.fire(PERSEPHONE_METHODS.executeAck, { jobId: event.jobId, bytes: chunk.length });
      deliver(event.kind === 'stdout' ? RunnerChannel.stdout : RunnerChannel.stderr, { jobId: event.jobId, chunk });
    } else if (event.kind === 'exit') {
      deliver(RunnerChannel.exit, { jobId: event.jobId, code: event.code ?? null, signal: event.signal ?? null });
    }
  });

  const sendControl = (channel: RunnerOutboundChannel, message: RunnerOutboundMsg): void => {
    const { jobId } = message;
    if (channel === RunnerChannel.stdin) {
      const data = (message as { data: unknown }).data;
      if (typeof data === 'string') {
        client.fire(PERSEPHONE_METHODS.executeStdin, { jobId, text: data });
        return;
      }
      const bytes = toBytes(data);
      if (bytes) {
        client.fire(PERSEPHONE_METHODS.executeStdin, { jobId, base64: bytesToBase64(bytes) });
      }
    } else if (channel === RunnerChannel.endStdin) {
      client.fire(PERSEPHONE_METHODS.executeEndStdin, { jobId });
    } else if (channel === RunnerChannel.kill) {
      client.fire(PERSEPHONE_METHODS.executeKill, { jobId, signal: (message as { signal?: string }).signal });
    }
  };

  function createHandle(command: string, options?: IExecuteOptions, extra?: { node?: boolean; args?: string[] }): IExecuteHandle {
    const jobId = `b_${++idCounter}_${Date.now()}`;
    return createExecuteHandle(
      {
        jobId,
        label: 'persephone.execute',
        send: (channel, message) => {
          if (channel !== RunnerChannel.start) {
            sendControl(channel, message);
            return;
          }
          const startMessage = message as RunnerStartMsg;
          const { jobId: id, ...payload } = startMessage;
          client.request(PERSEPHONE_METHODS.executeStart, { jobId: id, ...payload }, { timeoutMs: NO_TIMEOUT_MS }).then(undefined, (failure: unknown) => {
            // Persephone's `error` event: permission denial, validation, a missing script, a spawn failure or a cap.
            handlers.get(id)?.(RunnerChannel.error, { jobId: id, message: toBoardError(failure).message });
          });
        },
        subscribe: (deliver) => {
          handlers.set(jobId, deliver);
          return () => handlers.delete(jobId);
        },
      },
      { command, opts: options, ...extra },
      { maxBufferedBytes: PAGE_BUFFER_CAP_BYTES },
    );
  }

  return {
    api: {
      execute(command: string, options?: IExecuteOptions): IExecuteHandle {
        return createHandle(command, options);
      },
      executeNode(script: string, args?: string[], options?: IExecuteOptions): IExecuteHandle {
        const opts: IExecuteOptions = { ...options };
        delete opts.shell; // Persephone strips `shell`: scripts always run without one
        return createHandle(script, opts, { node: true, args });
      },
      async getJobs(): Promise<JobControl[]> {
        let answer: unknown;
        try {
          answer = await client.request(PERSEPHONE_METHODS.executeJobs, {});
        } catch (failure: unknown) {
          throw toBoardError(failure);
        }
        const jobs = (answer as { jobs?: PersephoneJobInfo[] } | undefined)?.jobs ?? [];
        return jobs.map((job) => ({
          ...job,
          kill(signal?: string): void {
            sendControl(RunnerChannel.kill, { jobId: job.jobId, signal });
          },
          write(data: string | Uint8Array): void {
            sendControl(RunnerChannel.stdin, { jobId: job.jobId, data });
          },
          endStdin(): void {
            sendControl(RunnerChannel.endStdin, { jobId: job.jobId });
          },
        }));
      },
    },
  };
};
