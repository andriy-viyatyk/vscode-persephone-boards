// One job: the host end of one page's `board-debug` channel: validate what the page sends (load ids, rate gate),
// feed the buffer, track reloads, and send requests to the page. The bridge channel is not involved.
import type * as vscode from 'vscode';
import type { DebugBuffer } from './debugBuffer';
import { DEBUG_CHANNEL, DEBUG_PROTOCOL_VERSION, parsePageMessage, type AppEvent, type HostCommand, type PageMessage } from './debugProtocol';
import { DebugRequestError, type DebugRequestTracker } from './debugRequests';

/** The part of `vscode.Webview` the channel uses (a fake in unit tests). */
export interface DebugWebview {
  onDidReceiveMessage: vscode.Event<unknown>;
  postMessage(message: unknown): Thenable<boolean>;
}

export interface PageDebugChannelOptions {
  now?: () => number;
  /** Accepted entries per second per page; the rest is counted as suppressed. */
  maxEntriesPerSecond?: number;
  /** A `type: 'app'` message of the current load (a registration or a note of the page's exposed model). */
  onApp?: (event: AppEvent, data: unknown) => void;
}

export const DEFAULT_MAX_ENTRIES_PER_SECOND = 500;

export class PageDebugChannel implements vscode.Disposable {
  private readonly subscription: vscode.Disposable;
  private readonly now: () => number;
  private readonly maxPerSecond: number;
  private readonly onApp: ((event: AppEvent, data: unknown) => void) | undefined;
  private currentLoad: string | undefined;
  private hadLoad = false;
  private awaitingHello = false;
  private windowStart = 0;
  private accepted = 0;
  private disposed = false;

  constructor(
    private readonly webview: DebugWebview,
    private readonly buffer: DebugBuffer,
    private readonly tracker: DebugRequestTracker,
    options: PageDebugChannelOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.maxPerSecond = options.maxEntriesPerSecond ?? DEFAULT_MAX_ENTRIES_PER_SECOND;
    this.onApp = options.onApp;
    this.subscription = webview.onDidReceiveMessage((raw) => this.handle(raw));
  }

  /** The current document has said hello and has not been replaced. */
  get loaded(): boolean {
    return this.currentLoad !== undefined;
  }

  /** Call immediately before assigning `webview.html`: the current document is about to be replaced. */
  noteReload(): void {
    if (this.disposed) {
      return;
    }
    if (this.hadLoad && !this.awaitingHello) {
      this.buffer.markReload('page reloaded', this.now());
    }
    this.awaitingHello = true;
    this.currentLoad = undefined;
    this.tracker.rejectAll('page-reloaded', 'the page was reloaded');
  }

  /** Sends `command` to the page and resolves with its answer; rejects with a `DebugRequestError`. */
  request(command: string, args?: unknown, timeoutMs?: number): Promise<unknown> {
    if (this.disposed) {
      return Promise.reject(new DebugRequestError('page-closed', 'the page is closed'));
    }
    return this.tracker.start((id) => {
      const message: HostCommand = { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'command', id, command, args };
      const unavailable = (): void => this.tracker.fail(id, new DebugRequestError('page-unavailable', 'the page cannot receive messages'));
      this.webview.postMessage(message).then((posted) => {
        if (!posted) {
          unavailable();
        }
      }, unavailable);
    }, timeoutMs);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.subscription.dispose();
    this.tracker.rejectAll('page-closed', 'the page is closed');
  }

  private handle(raw: unknown): void {
    if (this.disposed) {
      return;
    }
    const message = parsePageMessage(raw);
    if (!message) {
      return;
    }
    if (message.type === 'hello') {
      this.onHello(message.load);
      return;
    }
    if (message.load !== this.currentLoad) {
      return; // a stale document, or one that never said hello
    }
    if (message.type === 'entries') {
      this.onEntries(message);
    } else if (message.type === 'app') {
      this.onApp?.(message.event, message.data);
    } else if (message.ok) {
      this.tracker.resolve(message.id, { ok: true, result: message.result });
    } else {
      this.tracker.resolve(message.id, { ok: false, error: message.error });
    }
  }

  private onHello(load: string): void {
    if (this.currentLoad !== undefined && this.currentLoad !== load) {
      // The page restarted itself (location.reload, "Reload Webviews").
      this.buffer.markReload('page reloaded (the page restarted itself)', this.now());
      this.tracker.rejectAll('page-reloaded', 'the page was reloaded');
    }
    this.currentLoad = load;
    this.hadLoad = true;
    this.awaitingHello = false;
  }

  private onEntries(message: Extract<PageMessage, { type: 'entries' }>): void {
    if (message.suppressed) {
      this.buffer.addSuppressed(message.suppressed);
    }
    const now = this.now();
    if (now - this.windowStart >= 1000 || now < this.windowStart) {
      this.windowStart = now;
      this.accepted = 0;
    }
    for (const entry of message.entries) {
      if (this.accepted >= this.maxPerSecond) {
        this.buffer.addSuppressed(1);
        continue;
      }
      this.accepted++;
      this.buffer.push({
        time: entry.t,
        kind: entry.kind,
        level: entry.level,
        text: entry.text,
        stack: entry.stack,
        source: entry.source,
        repeat: entry.repeat,
      });
    }
  }
}
