// One job: the live board pages of this window, with short session ids (`p1`, `p2`, ...) that are never reused.
import * as vscode from 'vscode';
import type { RequestTimers } from './debugRequests';
import { LivePage, type PageRegistration } from './livePage';
import type { PageAppLib } from './pageApp';

export interface PageRegistryOptions {
  timers?: RequestTimers;
  now?: () => number;
  /** Loads `ai-vision` for board models (`extension.ts` passes `loadAiVision`, so `src/debug` never imports `src/agent`). */
  aiVision?: () => Promise<PageAppLib>;
  /** Workspace trust; absent means untrusted (model methods and assignments are refused). */
  isTrusted?: () => boolean;
}

const REMEMBERED_CLOSED = 20;

export class PageRegistry implements vscode.Disposable {
  private readonly pages = new Map<string, LivePage>();
  private readonly closed: string[] = [];
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private counter = 0;

  readonly onDidChange = this.changeEmitter.event;

  constructor(private readonly options: PageRegistryOptions = {}) {}

  /** Registers a live page; the owner disposes the returned page when the webview goes away. */
  register(registration: PageRegistration): LivePage {
    const page = new LivePage(`p${++this.counter}`, registration, {
      timers: this.options.timers,
      now: this.options.now,
      aiVision: this.options.aiVision,
      isTrusted: this.options.isTrusted,
      onDispose: (done) => this.remove(done),
    });
    this.pages.set(page.id, page);
    this.changeEmitter.fire();
    return page;
  }

  /** Live pages in registration order. */
  list(): readonly LivePage[] {
    return [...this.pages.values()];
  }

  get(id: string): LivePage | undefined {
    return this.pages.get(id);
  }

  forBoard(entryKey: string): readonly LivePage[] {
    return this.list().filter((page) => page.entry.key === entryKey);
  }

  /** True for one of the last closed pages, so "p3 was closed" can be told apart from "unknown page". */
  wasClosed(id: string): boolean {
    return this.closed.includes(id);
  }

  dispose(): void {
    for (const page of [...this.pages.values()]) {
      page.dispose();
    }
    this.changeEmitter.dispose();
  }

  private remove(page: LivePage): void {
    if (!this.pages.delete(page.id)) {
      return;
    }
    this.closed.push(page.id);
    if (this.closed.length > REMEMBERED_CLOSED) {
      this.closed.shift();
    }
    this.changeEmitter.fire();
  }
}
