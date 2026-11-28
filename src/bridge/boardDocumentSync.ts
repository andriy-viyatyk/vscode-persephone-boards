// One content-host panel's view of its text document: raw reads, edits, save, and change events with echo suppression.
import * as vscode from 'vscode';
import type { ContentHostPort } from './persephoneHostMethods';
import { DocumentEchoTracker } from './documentEchoTracker';
import { MAX_DOCUMENT_CHARS, minimalReplace, normalizeEol } from './documentText';
import { BridgeFailure, type PersephoneContent, type PersephoneContentChange } from './protocol';

export interface BoardDocumentSyncOptions {
  debounceMs?: number;
  log?: { info(message: string): void; warn(message: string): void };
  /** Receives every reported change with the document's raw text (own EOL). */
  onContent: (change: PersephoneContentChange) => void;
}

export class BoardDocumentSync implements ContentHostPort, vscode.Disposable {
  private readonly tracker = new DocumentEchoTracker();
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly debounceMs: number;
  private readonly uri: string;
  private readonly onContent: (change: PersephoneContentChange) => void;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly document: vscode.TextDocument,
    options: BoardDocumentSyncOptions,
  ) {
    this.debounceMs = options.debounceMs ?? 50;
    this.onContent = options.onContent;
    this.uri = document.uri.toString();
    this.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => this.onChanged(event)),
      vscode.workspace.onDidCloseTextDocument((closed) => {
        if (closed.uri.toString() === this.uri) {
          this.dispose();
        }
      }),
    );
  }

  /** `persephone.host.content`: the raw document text (CRLF kept), the language id and the version. */
  readContent(): Promise<PersephoneContent> {
    return this.enqueue(() => {
      this.ensureOpen();
      const content = this.document.getText();
      if (content.length > MAX_DOCUMENT_CHARS) {
        throw new BridgeFailure('limit-exceeded', `The document is longer than ${MAX_DOCUMENT_CHARS} characters.`);
      }
      this.tracker.seen(normalizeEol(content), this.document.version);
      return { content, language: this.document.languageId, version: this.document.version };
    });
  }

  setText(text: string): Promise<{ changed: boolean; version: number }> {
    return this.enqueue(async () => {
      this.ensureOpen();
      const document = this.document;
      const current = document.getText();
      const wanted = normalizeEol(text);
      if (wanted === normalizeEol(current)) {
        return { changed: false, version: document.version };
      }
      const target = document.eol === vscode.EndOfLine.CRLF ? wanted.replace(/\n/g, '\r\n') : wanted;
      const replacement = minimalReplace(current, target);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        document.uri,
        new vscode.Range(document.positionAt(replacement.start), document.positionAt(replacement.end)),
        replacement.text,
      );
      this.tracker.beginOwn(wanted);
      let applied: boolean;
      try {
        applied = await vscode.workspace.applyEdit(edit);
      } catch (error) {
        this.tracker.failedOwn();
        throw error;
      }
      if (!applied) {
        this.tracker.failedOwn();
        throw new BridgeFailure('internal', 'the edit was not applied');
      }
      this.ensureOpen();
      return { changed: true, version: document.version };
    });
  }

  save(): Promise<boolean> {
    return this.enqueue(async () => {
      this.ensureOpen();
      return this.document.save();
    });
  }

  dispose(): void {
    this.closed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    for (const subscription of this.subscriptions.splice(0)) {
      subscription.dispose();
    }
  }

  private enqueue<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.chain.then(work);
    this.chain = result.catch(() => undefined);
    return result;
  }

  private ensureOpen(): void {
    if (this.closed || this.document.isClosed) {
      throw new BridgeFailure('internal', 'document is closed');
    }
  }

  private onChanged(event: vscode.TextDocumentChangeEvent): void {
    if (this.closed || event.document.uri.toString() !== this.uri) {
      return;
    }
    if (event.contentChanges.length > 0) {
      if (this.timer) {
        clearTimeout(this.timer);
      }
      this.timer = setTimeout(() => this.flush(), this.debounceMs);
    }
  }

  private flush(): void {
    this.timer = undefined;
    if (this.closed || this.document.isClosed) {
      return;
    }
    const raw = this.document.getText();
    const text = normalizeEol(raw);
    const version = this.document.version;
    if (!this.tracker.shouldNotify(text, version)) {
      return;
    }
    const language = this.document.languageId;
    this.onContent(raw.length > MAX_DOCUMENT_CHARS ? { language, version, tooLarge: true } : { content: raw, language, version });
  }
}
