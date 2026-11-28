// One job: dispatch webview requests to methods and answer each exactly once.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BridgeMethod, BridgeServices } from './bridgeMethods';
import {
  BRIDGE_CHANNEL,
  BRIDGE_PROTOCOL_VERSION,
  BridgeFailure,
  isRequest,
  type BridgeError,
  type BridgeErrorCode,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
} from './protocol';

/** The part of `vscode.Webview` the bridge uses (a fake in unit tests). */
export interface BridgeWebview {
  onDidReceiveMessage: vscode.Event<unknown>;
  postMessage(message: unknown): Thenable<boolean>;
}

export interface BridgeLog {
  info(message: string): void;
  warn(message: string): void;
  /** Optional (the real output channel has it): command output of the `execute` feature goes here. */
  debug?(message: string): void;
}

/** A failed bridge call as the debug buffer records it. Never carries params or results (file content, secrets). */
export interface BridgeErrorInfo {
  method: string;
  code: BridgeErrorCode;
  message: string;
}

export interface BoardBridgeHooks {
  /** Called synchronously when the page sends `hello` (a new page load in this panel). */
  onPageStart?(): void;
  /** Called with every error answer, with the same code and message the page receives. */
  onError?(info: BridgeErrorInfo): void;
}

export class BoardBridge implements vscode.Disposable {
  private readonly methods: Map<string, BridgeMethod>;
  private readonly subscription: vscode.Disposable;
  private disposed = false;

  constructor(
    private readonly webview: BridgeWebview,
    private readonly entry: BoardEntry,
    methods: readonly BridgeMethod[],
    private readonly services: BridgeServices,
    private readonly log: BridgeLog,
    private readonly hooks: BoardBridgeHooks = {},
  ) {
    this.methods = new Map(methods.map((method) => [method.name, method]));
    this.subscription = webview.onDidReceiveMessage((message) => void this.handle(message));
  }

  /** Host -> webview event. */
  post(event: string, data?: unknown): void {
    const message: BridgeEvent = { channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, event, data };
    this.send(message);
  }

  dispose(): void {
    this.disposed = true;
    this.subscription.dispose();
  }

  private async handle(message: unknown): Promise<void> {
    if (!isRequest(message)) {
      return;
    }
    const request: BridgeRequest = message;
    let response: BridgeResponse;
    try {
      response = { channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, id: request.id, result: await this.dispatch(request) };
    } catch (error) {
      const bridgeError = this.toBridgeError(request, error);
      response = { channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, id: request.id, error: bridgeError };
      try {
        this.hooks.onError?.({ method: request.method, code: bridgeError.code, message: bridgeError.message });
      } catch {
        // a failing observer must not stop the answer
      }
    }
    this.send(response);
  }

  private async dispatch(request: BridgeRequest): Promise<unknown> {
    if (request.method === 'hello') {
      this.hooks.onPageStart?.(); // before any await, so message order holds
    }
    const method = this.methods.get(request.method);
    if (!method) {
      throw new BridgeFailure('unknown-method', `unknown method "${request.method}"`);
    }
    const grant = this.services.permissions.effective(this.entry); // live: Reset or a deny applies at once
    if (method.requires && !grant.allows(method.requires)) {
      throw new BridgeFailure('permission-denied', `"${request.method}" ${grant.explainDenial(method.requires)}`);
    }
    return method.handler({ entry: this.entry, params: request.params, services: this.services, grant });
  }

  private toBridgeError(request: BridgeRequest, error: unknown): BridgeError {
    if (error instanceof BridgeFailure) {
      return error.boardCode === undefined
        ? { code: error.code, message: error.message }
        : { code: error.code, message: error.message, boardCode: error.boardCode };
    }
    this.log.warn(
      `Bridge method "${request.method}" failed for ${this.entry.name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    return { code: 'internal', message: 'internal error' };
  }

  private send(message: BridgeResponse | BridgeEvent): void {
    if (this.disposed) {
      return;
    }
    this.webview.postMessage(message).then(undefined, () => undefined);
  }
}
