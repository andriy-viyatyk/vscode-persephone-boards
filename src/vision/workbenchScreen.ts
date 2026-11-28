// One job: run one `screen` operation against the test window: preconditions, a short-lived CDP connection, the
// workbench session, the ref table, serialization. The other `src/vision` screen modules do the CDP work. The launch
// token is never used here, and ports and the websocket URL are scrubbed from every error. No `vscode` import.
import { CdpClosedError, CdpTimeoutError } from './cdpClient';
import { findWorkbenchPage, type CdpTarget } from './cdpTargets';
import { readMetrics, ScreenError, type CdpLike, type Rect, type SessionLike } from './screenCdp';
import { captureImage, type CaptureResult } from './screenshotCapture';
import { clickAt, clickRef, checkPoint, insertText, parseKeySpec, pressKey, type ClickOptions } from './workbenchInput';
import { takeOutline, type RefEntry } from './workbenchOutline';
import { locatePageFrame } from './webviewLocator';

export const SETTLE_MS = 150;

export interface ScreenConnection {
  browserWsUrl: string;
  /** Only to scrub it from messages; never used. */
  token?: string;
  cdpPort?: number;
  inspectPort?: number;
}

export interface WorkbenchScreenDeps {
  connection(): ScreenConnection | undefined;
  state(): string;
  /** Changes with every launch (pid and start time): the ref table does not survive a new launch. */
  launchId(): string | undefined;
  connect(url: string): Promise<CdpLike>;
  delay(ms: number): Promise<void>;
}

export interface ScreenshotRequest {
  format: 'png' | 'jpeg';
  quality?: number;
  maxEdge: number;
  rect?: Rect;
  /** A board page: its id (for messages) and the `board-load` marker read from the test instance. */
  page?: { id: string; marker: string };
}

export interface ScreenshotOutcome extends CaptureResult {
  captured: 'window' | 'page' | 'rect';
  origin: { x: number; y: number };
  cssSize: { width: number; height: number };
  devicePixelRatio: number;
  partlyOffscreen?: boolean;
}

export interface OutlineOutcome {
  text: string;
  number: number;
  refs: number;
  truncated: boolean;
}

export interface ClickRequest {
  ref?: string;
  x?: number;
  y?: number;
  options?: ClickOptions;
}

export interface WorkbenchScreen {
  screenshot(request: ScreenshotRequest): Promise<ScreenshotOutcome>;
  outline(request: { maxLength: number; maxDepth: number }): Promise<OutlineOutcome>;
  click(request: ClickRequest): Promise<{ x: number; y: number; ref?: string; role?: string; name?: string }>;
  type(request: { text: string; submit: boolean }): Promise<{ typed: number; submit: boolean }>;
  press(spec: string): Promise<{ pressed: string }>;
  /** In memory: the role and name behind a ref of the current outline. */
  refInfo(ref: string): { role: string; name: string } | undefined;
}

function notRunning(state: string): ScreenError {
  switch (state) {
    case 'starting':
      return new ScreenError('not-running', 'The test instance is still starting (state starting). Retry in a moment; read testInstance.status.');
    case 'exited':
    case 'crashed':
      return new ScreenError(
        'not-running',
        `The test instance is not running (it ${state === 'exited' ? 'was closed' : 'crashed'}; state ${state}). Read testInstance.status, then start it again with testInstance.start().`,
      );
    default:
      return new ScreenError('not-running', `The test instance is not running (state ${state}). Start it with testInstance.start().`);
  }
}

export function createWorkbenchScreen(deps: WorkbenchScreenDeps): WorkbenchScreen {
  let tail: Promise<unknown> = Promise.resolve();
  let refs = new Map<string, RefEntry>();
  let outlineNumber = 0;
  let refsLaunch: string | undefined;

  const syncLaunch = (): void => {
    const launch = deps.launchId();
    if (launch !== refsLaunch) {
      refs = new Map();
      outlineNumber = 0;
      refsLaunch = launch;
    }
  };

  const requireRunning = (): ScreenConnection => {
    const state = deps.state();
    const connection = deps.connection();
    if (state !== 'running' || !connection) {
      throw notRunning(state);
    }
    return connection;
  };

  const scrub = (message: string, connection: ScreenConnection): string => {
    let out = message.split(connection.browserWsUrl).join('(the test window)');
    if (connection.token) {
      out = out.split(connection.token).join('(token)');
    }
    for (const port of [connection.cdpPort, connection.inspectPort]) {
      if (port !== undefined) {
        out = out.split(`127.0.0.1:${port}`).join('(local port)').split(`localhost:${port}`).join('(local port)');
      }
    }
    return out;
  };

  async function execute<T>(work: (context: { browser: CdpLike; session: SessionLike }) => Promise<T>): Promise<T> {
    const connection = requireRunning();
    syncLaunch();
    let browser: CdpLike | undefined;
    let session: SessionLike | undefined;
    try {
      try {
        browser = await deps.connect(connection.browserWsUrl);
      } catch (error) {
        if (error instanceof CdpTimeoutError) {
          throw error;
        }
        throw new ScreenError('connect-failed', `Could not connect to the test window: ${scrub(error instanceof Error ? error.message : String(error), connection)}. Read testInstance.status.`);
      }
      const listed = (await browser.send('Target.getTargets')) as { targetInfos?: { targetId?: string; type?: string; url?: string; title?: string }[] } | undefined;
      const targets: CdpTarget[] = (listed?.targetInfos ?? []).map((info) => ({ id: String(info.targetId ?? ''), type: String(info.type ?? ''), url: String(info.url ?? ''), title: String(info.title ?? '') }));
      const workbench = findWorkbenchPage(targets);
      if (!workbench) {
        throw new ScreenError('no-workbench', 'The test window has no workbench page yet (it may still be loading or reloading). Try again in a moment; read testInstance.status.');
      }
      session = await browser.attach(workbench.id);
      return await work({ browser, session });
    } catch (error) {
      if (error instanceof ScreenError) {
        throw error;
      }
      if (error instanceof CdpTimeoutError) {
        throw new ScreenError('timeout', 'The test window did not answer in time (it may be minimized, busy or closed): read testInstance.status.');
      }
      if (error instanceof CdpClosedError) {
        throw new ScreenError('closed', 'The test window closed the connection (it may have been closed or reloaded): read testInstance.status.');
      }
      throw new Error(scrub(error instanceof Error ? error.message : String(error), connection), { cause: error });
    } finally {
      await session?.detach().catch(() => undefined);
      browser?.close();
    }
  }

  /** One operation at a time, in call order; a failure does not block the next. */
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run;
  }

  return {
    refInfo: (ref) => {
      syncLaunch();
      const entry = refs.get(ref);
      return entry ? { role: entry.role, name: entry.name } : undefined;
    },

    screenshot: (request) =>
      enqueue(() =>
        execute(async ({ browser, session }) => {
          let region = request.rect;
          let captured: ScreenshotOutcome['captured'] = request.rect ? 'rect' : 'window';
          let partlyOffscreen = false;
          let metrics;
          if (request.page) {
            const found = await locatePageFrame(browser, session, request.page.marker);
            if (found.status === 'not-found') {
              throw new ScreenError(
                'page-not-found',
                found.reason === 'no-webview-target'
                  ? `The webview of page ${request.page.id} is not in the test window: the page may have been closed or reloaded. Read testInstance.call("boards.pages") for the live pages.`
                  : `The webview of page ${request.page.id} was not found in the workbench (it may have been moved or closed). Read testInstance.call("boards.pages") for the live pages.`,
              );
            }
            if (found.status === 'hidden') {
              throw new ScreenError(
                'page-hidden',
                `Page ${request.page.id} is in a hidden tab or view, so there is nothing to capture. Show it with { "path": "testInstance.call", "args": ["boards[\\"<id>\\"].open()"] } (asks the user), then screenshot again.`,
              );
            }
            region = found.rect;
            captured = 'page';
            partlyOffscreen = found.partlyOffscreen;
            metrics = { viewport: found.viewport, dpr: found.dpr };
          } else {
            metrics = await readMetrics(session);
          }
          const image = await captureImage(session, {
            format: request.format,
            ...(request.quality !== undefined ? { quality: request.quality } : {}),
            maxEdge: request.maxEdge,
            viewport: metrics.viewport,
            dpr: metrics.dpr,
            ...(region ? { region } : {}),
          });
          return {
            ...image,
            captured,
            origin: { x: image.region.x, y: image.region.y },
            cssSize: { width: image.region.width, height: image.region.height },
            devicePixelRatio: metrics.dpr,
            ...(partlyOffscreen ? { partlyOffscreen: true } : {}),
          };
        }),
      ),

    outline: (request) =>
      enqueue(() =>
        execute(async ({ session }) => {
          const { viewport } = await readMetrics(session);
          const outline = await takeOutline(session, { ...request, viewport }, outlineNumber);
          refs = outline.refs;
          outlineNumber = outline.number;
          return { text: outline.text, number: outline.number, refs: outline.refs.size, truncated: outline.truncated };
        }),
      ),

    click: (request) =>
      enqueue(async () => {
        requireRunning();
        syncLaunch();
        let entry: RefEntry | undefined;
        if (request.ref !== undefined) {
          entry = refs.get(request.ref);
          if (!entry) {
            throw new ScreenError(
              'unknown-ref',
              outlineNumber === 0
                ? `Unknown ref ${request.ref}: no outline has been taken in this test window yet. Call screen.snapshot().`
                : `Unknown ref ${request.ref}; the current outline is #${outlineNumber} (w1-w${refs.size}). Call screen.snapshot().`,
            );
          }
        }
        const result = await execute(async ({ session }) => {
          if (entry && request.ref !== undefined) {
            const center = await clickRef(session, request.ref, entry, request.options);
            return { ...center, ref: request.ref, role: entry.role, name: entry.name };
          }
          const point = { x: request.x as number, y: request.y as number };
          checkPoint(point, (await readMetrics(session)).viewport);
          await clickAt(session, point, request.options);
          return point;
        });
        await deps.delay(SETTLE_MS);
        return result;
      }),

    type: (request) =>
      enqueue(async () => {
        const result = await execute(async ({ session }) => {
          await insertText(session, request.text, request.submit);
          return { typed: request.text.length, submit: request.submit };
        });
        await deps.delay(SETTLE_MS);
        return result;
      }),

    press: (spec) =>
      enqueue(async () => {
        const key = parseKeySpec(spec);
        const result = await execute(async ({ session }) => {
          await pressKey(session, key);
          return { pressed: key.normalized };
        });
        await deps.delay(SETTLE_MS);
        return result;
      }),
  };
}
