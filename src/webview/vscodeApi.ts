// The single place that calls `acquireVsCodeApi()`. Import this first; everything else imports `vscodeApi`.
import { acquireAndLock, type AcquireHost } from './acquireGuard';

export const vscodeApi = acquireAndLock(window as unknown as AcquireHost);
