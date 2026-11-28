// A webview double for the debug channel: `emit` plays a page message, `posted` records what the host sent.
import type * as vscode from 'vscode';
import type { DebugWebview } from '../../debug/pageDebugChannel';

export class FakeDebugWebview implements DebugWebview {
  readonly posted: unknown[] = [];
  /** What `postMessage` resolves with; false simulates a webview that cannot receive. */
  postResult = true;
  listeners = 0;
  private handler: ((message: unknown) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.listeners++;
    this.handler = listener as (message: unknown) => void;
    return {
      dispose: () => {
        this.listeners--;
        this.handler = undefined;
      },
    };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.posted.push(message);
    return this.postResult;
  }
  emit(message: unknown): void {
    this.handler?.(message);
  }
}
