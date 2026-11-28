// One job: a Chrome DevTools Protocol connection over an abstract socket: requests with timeouts, events,
// flat sessions. Generic: no VS Code, no launcher knowledge, no `vscode` import. Timers and the socket are injected.

export interface CdpSocket {
  send(data: string): void;
  close(): void;
  onMessage(callback: (data: string) => void): void;
  onClose(callback: () => void): void;
  onError(callback: (error: Error) => void): void;
}

/** Resolves when the socket is open, rejects when it cannot be opened. */
export type CdpSocketFactory = (url: string) => Promise<CdpSocket>;

export interface Clock {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const REAL_CLOCK: Clock = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

export class CdpError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    message: string,
  ) {
    super(`CDP ${method} failed (${code}): ${message}`);
    this.name = 'CdpError';
  }
}

export class CdpTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`CDP ${what} timed out after ${ms} ms`);
    this.name = 'CdpTimeoutError';
  }
}

export class CdpClosedError extends Error {
  constructor(reason = 'the connection is closed') {
    super(`CDP: ${reason}`);
    this.name = 'CdpClosedError';
  }
}

/** The subset of the global `WebSocket` the adapter uses (no DOM lib needed). */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (event: { data?: unknown; message?: string }) => void): void;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

export function createWebSocketFactory(ctor: WebSocketCtor | undefined = (globalThis as { WebSocket?: WebSocketCtor }).WebSocket): CdpSocketFactory {
  return (url) =>
    new Promise<CdpSocket>((resolve, reject) => {
      if (!ctor) {
        reject(new Error('WebSocket is not available in this runtime'));
        return;
      }
      const ws = new ctor(url);
      let opened = false;
      const messageCallbacks: Array<(data: string) => void> = [];
      const closeCallbacks: Array<() => void> = [];
      const errorCallbacks: Array<(error: Error) => void> = [];
      const socket: CdpSocket = {
        send: (data) => ws.send(data),
        close: () => ws.close(),
        onMessage: (callback) => messageCallbacks.push(callback),
        onClose: (callback) => closeCallbacks.push(callback),
        onError: (callback) => errorCallbacks.push(callback),
      };
      ws.addEventListener('open', () => {
        opened = true;
        resolve(socket);
      });
      ws.addEventListener('message', (event) => messageCallbacks.forEach((callback) => callback(String(event.data))));
      ws.addEventListener('close', () => {
        if (!opened) {
          reject(new Error(`WebSocket closed before it opened: ${url}`));
        }
        closeCallbacks.forEach((callback) => callback());
      });
      ws.addEventListener('error', (event) => {
        const error = new Error(event.message ?? `WebSocket error: ${url}`);
        if (!opened) {
          reject(error);
        }
        errorCallbacks.forEach((callback) => callback(error));
      });
    });
}

export interface SendOptions {
  sessionId?: string;
  timeoutMs?: number;
}

export interface EventOptions {
  sessionId?: string;
}

export interface WaitOptions extends EventOptions {
  timeoutMs?: number;
}

export interface CdpClientOptions {
  socketFactory?: CdpSocketFactory;
  clock?: Clock;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
}

type EventHandler = (params: unknown) => void;
interface Listener {
  sessionId: string | undefined;
  handler: EventHandler;
}
interface Pending {
  method: string;
  sessionId: string | undefined;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: unknown;
}
interface Waiter {
  sessionId: string | undefined;
  reject: (error: Error) => void;
}

/** One flat-protocol session on a target; every message carries its `sessionId`. */
export interface CdpSession {
  readonly sessionId: string;
  readonly targetId: string;
  send(method: string, params?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<unknown>;
  on(method: string, handler: EventHandler): () => void;
  waitForEvent(method: string, predicate?: (params: unknown) => boolean, options?: { timeoutMs?: number }): Promise<unknown>;
  detach(): Promise<void>;
}

export class CdpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly waiters = new Set<Waiter>();
  private readonly sessions = new Map<string, string>();
  private readonly closeHandlers = new Set<() => void>();
  private isClosed = false;
  /** Malformed or unmatched messages, ignored; counted for tests. */
  ignoredMessages = 0;

  private constructor(
    private readonly socket: CdpSocket,
    private readonly clock: Clock,
    private readonly requestTimeoutMs: number,
  ) {
    socket.onMessage((data) => this.handleMessage(data));
    socket.onClose(() => this.handleClose());
    socket.onError(() => undefined); // a failure also closes the socket; nothing to do here
    this.on('Target.detachedFromTarget', (params) => {
      const sessionId = (params as { sessionId?: unknown } | undefined)?.sessionId;
      if (typeof sessionId === 'string') {
        this.endSession(sessionId, 'the target detached');
      }
    });
    this.on('Target.targetDestroyed', (params) => {
      const targetId = (params as { targetId?: unknown } | undefined)?.targetId;
      for (const [sessionId, owner] of [...this.sessions]) {
        if (owner === targetId) {
          this.endSession(sessionId, 'the target was destroyed');
        }
      }
    });
  }

  static async connect(url: string, options: CdpClientOptions = {}): Promise<CdpClient> {
    const clock = options.clock ?? REAL_CLOCK;
    const factory = options.socketFactory ?? createWebSocketFactory();
    const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const opening = factory(url);
    let timedOut = false;
    let timer: unknown;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = clock.setTimeout(() => {
        timedOut = true;
        reject(new CdpTimeoutError(`connect to ${url}`, connectTimeoutMs));
      }, connectTimeoutMs);
    });
    // A socket that opens after the timeout is closed, and a late failure is not an unhandled rejection.
    opening.then(
      (socket) => {
        if (timedOut) {
          socket.close();
        }
      },
      () => undefined,
    );
    try {
      const socket = await Promise.race([opening, timeout]);
      return new CdpClient(socket, clock, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    } finally {
      clock.clearTimeout(timer);
    }
  }

  get closed(): boolean {
    return this.isClosed;
  }

  send(method: string, params?: Record<string, unknown>, options: SendOptions = {}): Promise<unknown> {
    if (this.isClosed) {
      return Promise.reject(new CdpClosedError());
    }
    if (options.sessionId !== undefined && !this.sessions.has(options.sessionId)) {
      return Promise.reject(new CdpClosedError('the session has ended'));
    }
    const id = this.nextId++;
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    return new Promise<unknown>((resolve, reject) => {
      const timer = this.clock.setTimeout(() => {
        this.pending.delete(id);
        reject(new CdpTimeoutError(method, timeoutMs));
      }, timeoutMs);
      this.pending.set(id, { method, sessionId: options.sessionId, resolve, reject, timer });
      const message: Record<string, unknown> = { id, method };
      if (params !== undefined) {
        message.params = params;
      }
      if (options.sessionId !== undefined) {
        message.sessionId = options.sessionId;
      }
      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        this.clock.clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Subscribe to an event; `sessionId` absent = browser-level events only. Returns a disposer. */
  on(method: string, handler: EventHandler, options: EventOptions = {}): () => void {
    const listener: Listener = { sessionId: options.sessionId, handler };
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    const target = set;
    target.add(listener);
    return () => {
      target.delete(listener);
    };
  }

  waitForEvent(method: string, predicate?: (params: unknown) => boolean, options: WaitOptions = {}): Promise<unknown> {
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    if (this.isClosed) {
      return Promise.reject(new CdpClosedError());
    }
    return new Promise<unknown>((resolve, reject) => {
      let done = false;
      const finish = (settle: () => void): void => {
        if (done) {
          return;
        }
        done = true;
        dispose();
        this.clock.clearTimeout(timer);
        this.waiters.delete(waiter);
        settle();
      };
      const waiter: Waiter = { sessionId: options.sessionId, reject: (error) => finish(() => reject(error)) };
      const dispose = this.on(
        method,
        (params) => {
          if (!predicate || predicate(params)) {
            finish(() => resolve(params));
          }
        },
        { sessionId: options.sessionId },
      );
      const timer = this.clock.setTimeout(() => finish(() => reject(new CdpTimeoutError(`waiting for ${method}`, timeoutMs))), timeoutMs);
      this.waiters.add(waiter);
    });
  }

  /** Attach a flat session to a target. */
  async attach(targetId: string): Promise<CdpSession> {
    const result = (await this.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId?: unknown } | undefined;
    if (typeof result?.sessionId !== 'string') {
      throw new Error(`Target.attachToTarget returned no sessionId for ${targetId}`);
    }
    return this.session(result.sessionId, targetId);
  }

  /** A session handle for a sessionId obtained elsewhere (for example from `Target.setAutoAttach` events). */
  session(sessionId: string, targetId = ''): CdpSession {
    this.sessions.set(sessionId, targetId);
    return {
      sessionId,
      targetId,
      send: (method, params, options) => this.send(method, params, { ...options, sessionId }),
      on: (method, handler) => this.on(method, handler, { sessionId }),
      waitForEvent: (method, predicate, options) => this.waitForEvent(method, predicate, { ...options, sessionId }),
      detach: async () => {
        if (!this.sessions.has(sessionId) || this.isClosed) {
          return;
        }
        try {
          await this.send('Target.detachFromTarget', { sessionId });
        } finally {
          this.endSession(sessionId, 'detached');
        }
      },
    };
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => {
      this.closeHandlers.delete(handler);
    };
  }

  close(): void {
    if (this.isClosed) {
      return;
    }
    try {
      this.socket.close();
    } finally {
      this.handleClose();
    }
  }

  private handleMessage(data: string): void {
    let message: {
      id?: unknown;
      method?: unknown;
      params?: unknown;
      result?: unknown;
      error?: { code?: unknown; message?: unknown };
      sessionId?: unknown;
    } | null;
    try {
      message = JSON.parse(data);
    } catch {
      this.ignoredMessages++;
      return;
    }
    if (typeof message !== 'object' || message === null) {
      this.ignoredMessages++;
      return;
    }
    if (typeof message.id === 'number') {
      const entry = this.pending.get(message.id);
      if (!entry) {
        this.ignoredMessages++;
        return;
      }
      this.pending.delete(message.id);
      this.clock.clearTimeout(entry.timer);
      if (message.error) {
        entry.reject(new CdpError(entry.method, Number(message.error.code ?? 0), String(message.error.message ?? 'unknown error')));
      } else {
        entry.resolve(message.result);
      }
      return;
    }
    if (typeof message.method === 'string') {
      const sessionId = typeof message.sessionId === 'string' ? message.sessionId : undefined;
      for (const listener of [...(this.listeners.get(message.method) ?? [])]) {
        if (listener.sessionId === sessionId) {
          try {
            listener.handler(message.params);
          } catch {
            // a handler's failure must not break the socket callback
          }
        }
      }
      return;
    }
    this.ignoredMessages++;
  }

  private endSession(sessionId: string, reason: string): void {
    if (!this.sessions.delete(sessionId)) {
      return;
    }
    const error = new CdpClosedError(`the session ended (${reason})`);
    for (const [id, entry] of [...this.pending]) {
      if (entry.sessionId === sessionId) {
        this.pending.delete(id);
        this.clock.clearTimeout(entry.timer);
        entry.reject(error);
      }
    }
    for (const waiter of [...this.waiters]) {
      if (waiter.sessionId === sessionId) {
        waiter.reject(error);
      }
    }
  }

  private handleClose(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    const error = new CdpClosedError();
    for (const [id, entry] of [...this.pending]) {
      this.pending.delete(id);
      this.clock.clearTimeout(entry.timer);
      entry.reject(error);
    }
    for (const waiter of [...this.waiters]) {
      waiter.reject(error);
    }
    this.sessions.clear();
    for (const handler of [...this.closeHandlers]) {
      try {
        handler();
      } catch {
        // ignore
      }
    }
  }
}
