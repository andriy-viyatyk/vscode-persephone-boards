// The requests of one panel: caps, id registry, cancel, kill-all, grant backstop, logging. Mirrors `JobSession`.
// Pure: no `vscode` import (the runner and the proxy hint are injectable).
import type { BridgeLog } from '../bridge/boardBridge';
import { BridgeFailure } from '../bridge/protocol';
import { FetchFailure, type FailureClass, type NetworkMode } from './fetchErrors';
import { describeRedirect, describeResult, describeStart } from './fetchLog';
import type { FetchRequest } from './fetchRequest';
import { runFetch, type FetchResult, type RunnerDeps } from './fetchRunner';
import type { LookupFunction } from './checkedLookup';
import { MAX_CONCURRENT_PER_PANEL } from './networkLimits';

export const PROXY_HINT = 'a proxy is configured; proxies are not supported by board network requests yet';
const PROXY_CLASSES: ReadonlySet<FailureClass> = new Set<FailureClass>([
  'connection refused',
  'connection failed',
  'connection reset',
  'name not found',
  'timed out',
]);

export interface FetchSessionDeps {
  boardName: string;
  log: BridgeLog;
  /** Live grant check: before the request and again before the answer is returned. */
  isAllowed(): boolean;
  /** `PersephoneBoards/<version>`. */
  userAgent: string;
  /** Default `runFetch`. A test seam. */
  run?: (request: FetchRequest, deps: RunnerDeps) => Promise<FetchResult>;
  lookup?: LookupFunction;
  /** True when a proxy looks configured; appended to connection failures (the check needs `vscode`, so it is injected). */
  proxyHint?: () => boolean;
  now?: () => number;
}

interface ActiveRequest {
  controller: AbortController;
  /** No answer at all: the page that asked is gone (reload), its ids may be reused. */
  silent: boolean;
}

export class FetchSession {
  private readonly active = new Map<string, ActiveRequest>();
  private disposed = false;
  private seq = 0;

  constructor(private readonly deps: FetchSessionDeps) {}

  /** `window.persephone.fetch`: the same caps, grant backstop, cancel and logging, with the body left as bytes. */
  async fetchBinary(request: FetchRequest, mode: NetworkMode): Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }> {
    const result = await this.run(request, mode, true);
    return { status: result.status, statusText: result.statusText, headers: result.headers, body: result.raw };
  }

  private async run(request: FetchRequest, mode: NetworkMode, binary: boolean): Promise<FetchResult> {
    const { deps } = this;
    if (this.disposed) {
      throw new BridgeFailure('io-error', 'the board panel is closing');
    }
    if (this.active.has(request.id)) {
      throw new BridgeFailure('invalid-params', `a request with id "${request.id}" is already active`);
    }
    if (this.active.size >= MAX_CONCURRENT_PER_PANEL) {
      throw new FetchFailure(
        'limit-exceeded',
        `at most ${MAX_CONCURRENT_PER_PANEL} network requests at once`,
        'too many requests',
        undefined,
        `Too many network requests at once (${MAX_CONCURRENT_PER_PANEL}) (VS Code limit).`,
      );
    }
    if (!deps.isAllowed()) {
      throw new BridgeFailure('permission-denied', 'network access is not granted');
    }
    const now = deps.now ?? Date.now;
    const seq = ++this.seq;
    const record: ActiveRequest = { controller: new AbortController(), silent: false };
    this.active.set(request.id, record);
    deps.log.info(describeStart(deps.boardName, seq, request.method, request.url, request.body?.length));
    const started = now();
    const run = deps.run ?? runFetch;
    let outcome: { response: FetchResult } | { error: unknown };
    try {
      const result = await run(request, {
        mode,
        userAgent: deps.userAgent,
        lookup: deps.lookup,
        signal: record.controller.signal,
        onRedirect: (host) => deps.log.info(describeRedirect(deps.boardName, seq, host)),
        binary,
      });
      if (!record.silent && !deps.isAllowed()) {
        deps.log.info(describeResult(deps.boardName, seq, { durationMs: now() - started, failure: 'revoked' }));
        outcome = { error: new BridgeFailure('permission-denied', 'network access was revoked') };
      } else {
        deps.log.info(
          describeResult(deps.boardName, seq, {
            status: result.status,
            durationMs: now() - started,
            bytes: result.bytes,
            redirected: result.redirected,
          }),
        );
        outcome = { response: result };
      }
    } catch (error) {
      outcome = { error: record.silent ? error : this.report(error, seq, now() - started) };
    } finally {
      this.active.delete(request.id);
    }
    if (record.silent) {
      return this.never();
    }
    if ('error' in outcome) {
      throw outcome.error;
    }
    return outcome.response;
  }

  /** A killed request of a gone page never answers: the new page may reuse its request id for something else. */
  private never(): Promise<never> {
    return new Promise<never>(() => undefined);
  }

  private report(error: unknown, seq: number, durationMs: number): unknown {
    const { deps } = this;
    if (!(error instanceof FetchFailure)) {
      if (!(error instanceof BridgeFailure)) {
        deps.log.warn(`[${deps.boardName}] network #${seq} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
      return error;
    }
    deps.log.info(
      describeResult(deps.boardName, seq, {
        durationMs,
        failure: error.refusal ? undefined : error.message,
        refusal: error.refusal,
        timedOut: error.failureClass === 'timed out',
        cancelled: error.failureClass === 'cancelled',
      }),
    );
    if (error.code === 'io-error' && PROXY_CLASSES.has(error.failureClass) && deps.proxyHint?.()) {
      return new FetchFailure(
        'io-error',
        `${error.message} (${PROXY_HINT})`,
        error.failureClass,
        undefined,
        error.detail === undefined ? undefined : `${error.detail} (${PROXY_HINT})`,
      );
    }
    return error;
  }

  cancel(id: string): boolean {
    const record = this.active.get(id);
    if (!record) {
      return false;
    }
    record.controller.abort();
    return true;
  }

  /** Aborts every request. `silent`: the page is gone, nothing answers. */
  killAll(reason: string, options: { silent?: boolean } = {}): void {
    for (const record of this.active.values()) {
      record.silent = options.silent === true;
      record.controller.abort();
    }
    if (this.active.size > 0) {
      this.deps.log.info(`[${this.deps.boardName}] network: ${this.active.size} request(s) aborted (${reason})`);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.killAll('panel closed', { silent: true });
  }
}
