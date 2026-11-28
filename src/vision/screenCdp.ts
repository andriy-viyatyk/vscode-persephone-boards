// One job: the small CDP surface and the error type shared by the `screen` modules (capture, locator, outline,
// input, session). `CdpLike` is the subset of `CdpClient` they use, so fakes fit in tests. No `vscode` import.

export interface SessionLike {
  send(method: string, params?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<unknown>;
  detach(): Promise<void>;
}

export interface CdpLike {
  send(method: string, params?: Record<string, unknown>, options?: { sessionId?: string; timeoutMs?: number }): Promise<unknown>;
  attach(targetId: string): Promise<SessionLike>;
  close(): void;
}

export type ScreenErrorCode =
  | 'not-running'
  | 'connect-failed'
  | 'no-workbench'
  | 'timeout'
  | 'closed'
  | 'page-not-found'
  | 'page-hidden'
  | 'unknown-ref'
  | 'stale-ref'
  | 'bad-args'
  | 'too-large';

/** An error whose message is already written for the agent (what happened, what to do next). */
export class ScreenError extends Error {
  constructor(
    readonly code: ScreenErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ScreenError';
  }
}

export interface Viewport {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowMetrics {
  viewport: Viewport;
  dpr: number;
}

/** Reads the CSS viewport and the device pixel ratio of the workbench page. */
export async function readMetrics(session: SessionLike): Promise<WindowMetrics> {
  const result = (await session.send('Runtime.evaluate', {
    expression: '({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio })',
    returnByValue: true,
  })) as { result?: { value?: { width?: unknown; height?: unknown; dpr?: unknown } } } | undefined;
  const value = result?.result?.value;
  const width = Number(value?.width);
  const height = Number(value?.height);
  const dpr = Number(value?.dpr);
  if (!(width >= 1) || !(height >= 1) || !(dpr > 0)) {
    throw new ScreenError('no-workbench', 'The test window did not report its size; it may still be loading. Try again in a moment.');
  }
  return { viewport: { width, height }, dpr };
}
