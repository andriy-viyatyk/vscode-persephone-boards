// A webview double for bridge tests: `call` sends a request and waits for its response; host events are collected.
import type * as vscode from 'vscode';
import type { BridgeWebview } from '../../bridge/boardBridge';
import type { BridgeEvent, BridgeResponse } from '../../bridge/protocol';

export class FakeBridgeWebview implements BridgeWebview {
  readonly responses: BridgeResponse[] = [];
  readonly events: BridgeEvent[] = [];
  private handler: ((message: unknown) => void) | undefined;
  private nextId = 1;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => (this.handler = undefined) };
  };
  async postMessage(message: unknown): Promise<boolean> {
    const value = message as BridgeResponse & BridgeEvent;
    if (typeof value.event === 'string') {
      this.events.push(value);
    } else {
      this.responses.push(value);
    }
    return true;
  }
  async call(method: string, params?: unknown): Promise<BridgeResponse> {
    const id = this.nextId++;
    this.handler?.({ channel: 'board', v: 1, id, method, params });
    for (let i = 0; i < 200; i++) {
      const found = this.responses.find((response) => response.id === id);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`no response to ${method}`);
  }
  eventsNamed(name: string): BridgeEvent[] {
    return this.events.filter((event) => event.event === name);
  }
}
