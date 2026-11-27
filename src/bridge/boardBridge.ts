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
      response = { channel: BRIDGE_CHANNEL, v: BRIDGE_PROTOCOL_VERSION, id: request.id, error: this.toBridgeError(request, error) };
    }
    this.send(response);
  }

  private async dispatch(request: BridgeRequest): Promise<unknown> {
    const method = this.methods.get(request.method);
    if (!method) {
      throw new BridgeFailure('unknown-method', `unknown method "${request.method}"`);
    }
    if (method.permission && !this.entry.manifest?.manifest.permissions.flags[method.permission]) {
      throw new BridgeFailure('permission-denied', `"${request.method}" needs the "${method.permission}" permission`);
    }
    return method.handler({ entry: this.entry, params: request.params, services: this.services });
  }

  private toBridgeError(request: BridgeRequest, error: unknown): BridgeError {
    if (error instanceof BridgeFailure) {
      return { code: error.code, message: error.message };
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
