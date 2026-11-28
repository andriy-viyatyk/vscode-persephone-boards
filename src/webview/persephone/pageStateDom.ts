// The webview-state port bound to the real `acquireVsCodeApi` result. The only file besides the bootstrap that
// touches `vscodeApi` for state; all logic is in `pageStateStore.ts`.
import { vscodeApi } from '../vscodeApi';
import { createWebviewPageState, type WebviewPageState } from './pageStateStore';

export function createDomPageState(): WebviewPageState {
  return createWebviewPageState(vscodeApi);
}
