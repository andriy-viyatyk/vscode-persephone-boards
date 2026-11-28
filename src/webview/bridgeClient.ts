// Webview side of the RPC: pending-request map, timeout, event dispatch. DOM-free so it is unit-testable.
import {
  BRIDGE_CHANNEL,
  BRIDGE_PROTOCOL_VERSION,
  isEvent,
  isResponse,
  type BridgeErrorCode,
} from '../bridge/protocol';

export const REQUEST_TIMEOUT_MS = 30_000;
/** The message of the `internal` error a timed-out request rejects with (the `persephone` shim tells a timeout from a host failure by it). */
export const HOST_TIMEOUT_MESSAGE = 'host did not answer';

export interface MessageSink {
  postMessage(message: unknown): void;
}

export class BoardBridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
    /** The Persephone `.code` of a coded host failure, when there is one. */
    readonly boardCode?: string,
  ) {
    super(message);
    this.name = 'BoardBridgeError';
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export class BridgeClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<(data: unknown) => void>>();

  constructor(
    private readonly sink: MessageSink,
    private readonly timeoutMs = REQUEST_TIMEOUT_MS,
  ) {}

  /** `options.timeoutMs` overrides the client's answer timeout for this one call (a call the host may legitimately answer late). */
  request(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<unknown> {
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BoardBridgeError('internal', HOST_TIMEOUT_MESSAGE));
      }, options?.timeoutMs ?? this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sink.postMessage({ channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, id, method, params });
    });
  }

  /** Fire-and-forget: a normal request envelope with no pending entry and no timer; the host's answer is dropped. */
  fire(method: string, params?: unknown): void {
    const id = this.nextId++;
    this.sink.postMessage({ channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, id, method, params });
  }

  onEvent(name: string, callback: (data: unknown) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(callback);
    return () => void set.delete(callback);
  }

  /** Feed every `message` event data here; anything that is not bridge traffic is ignored. */
  handleMessage(data: unknown): void {
    if (isResponse(data)) {
      const pending = this.pending.get(data.id);
      if (!pending) {
        return;
      }
      this.pending.delete(data.id);
      clearTimeout(pending.timer);
      if (data.error) {
        pending.reject(new BoardBridgeError(data.error.code, data.error.message, data.error.boardCode));
      } else {
        pending.resolve(data.result);
      }
      return;
    }
    if (isEvent(data)) {
      for (const callback of this.listeners.get(data.event) ?? []) {
        callback(data.data);
      }
    }
  }
}
