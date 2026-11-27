// One panel's view of its text document: edits, save, and change/dirty events with echo suppression.
import * as vscode from 'vscode';
import type { FsRoot } from '../fs/boardPaths';
import { documentBoardPath } from '../fs/workspacePath';
import type { BoardDocumentPort } from './documentMethods';
import { DocumentEchoTracker } from './documentEchoTracker';
import { MAX_DOCUMENT_CHARS, minimalReplace, normalizeEol } from './documentText';
import {
  BridgeFailure,
  DOCUMENT_CHANGE_EVENT,
  DOCUMENT_DIRTY_EVENT,
  type BoardDocumentChange,
  type BoardDocumentInfo,
} from './protocol';

export interface BoardDocumentSyncOptions {
  debounceMs?: number;
  /** Workspace folders for `info().path` (default: the open ones; a test seam). */
  folders?: () => readonly Pick<FsRoot, 'name' | 'uri'>[];
  log?: { info(message: string): void; warn(message: string): void };
}

export class BoardDocumentSync implements BoardDocumentPort, vscode.Disposable {
  private readonly tracker = new DocumentEchoTracker();
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly debounceMs: number;
  private readonly uri: string;
  private readonly folders: () => readonly Pick<FsRoot, 'name' | 'uri'>[];
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pendingReason: BoardDocumentChange['reason'] = 'edit';
  private lastDirty: boolean;
  private closed = false;

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly post: (event: string, data?: unknown) => void,
    options: BoardDocumentSyncOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 50;
    this.folders =
      options.folders ??
      (() =>
        (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
          name: folder.name,
          uri: { scheme: folder.uri.scheme, authority: folder.uri.authority, path: folder.uri.path },
        })));
    this.uri = document.uri.toString();
    this.lastDirty = document.isDirty;
    this.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => this.onChanged(event)),
      vscode.workspace.onDidCloseTextDocument((closed) => {
        if (closed.uri.toString() === this.uri) {
          this.dispose();
        }
      }),
    );
  }

  info(): Promise<BoardDocumentInfo> {
    return this.enqueue(() => this.snapshotInfo());
  }

  getText(): Promise<string> {
    return this.enqueue(() => {
      this.ensureOpen();
      const text = normalizeEol(this.document.getText());
      if (text.length > MAX_DOCUMENT_CHARS) {
        throw new BridgeFailure('limit-exceeded', `document is longer than ${MAX_DOCUMENT_CHARS} characters`);
      }
      this.tracker.seen(text, this.document.version);
      return text;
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
      const saved = await this.document.save();
      this.checkDirty();
      return saved;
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

  private snapshotInfo(): BoardDocumentInfo {
    this.ensureOpen();
    const document = this.document;
    const path = document.isUntitled
      ? undefined
      : documentBoardPath({ scheme: document.uri.scheme, authority: document.uri.authority, path: document.uri.path }, this.folders());
    const info: BoardDocumentInfo = {
      fileName: document.uri.path.split('/').pop() ?? '',
      languageId: document.languageId,
      isUntitled: document.isUntitled,
      isDirty: document.isDirty,
      version: document.version,
      eol: document.eol === vscode.EndOfLine.CRLF ? 'crlf' : 'lf',
    };
    if (path !== undefined) {
      info.path = path;
    }
    return info;
  }

  private onChanged(event: vscode.TextDocumentChangeEvent): void {
    if (this.closed || event.document.uri.toString() !== this.uri) {
      return;
    }
    if (event.contentChanges.length > 0) {
      this.pendingReason =
        event.reason === vscode.TextDocumentChangeReason.Undo
          ? 'undo'
          : event.reason === vscode.TextDocumentChangeReason.Redo
            ? 'redo'
            : 'edit';
      if (this.timer) {
        clearTimeout(this.timer);
      }
      this.timer = setTimeout(() => this.flush(), this.debounceMs);
    }
    this.checkDirty();
  }

  private checkDirty(): void {
    if (this.closed) {
      return;
    }
    const dirty = this.document.isDirty;
    if (dirty !== this.lastDirty) {
      this.lastDirty = dirty;
      this.post(DOCUMENT_DIRTY_EVENT, { isDirty: dirty });
    }
  }

  private flush(): void {
    this.timer = undefined;
    if (this.closed || this.document.isClosed) {
      return;
    }
    const text = normalizeEol(this.document.getText());
    const version = this.document.version;
    if (!this.tracker.shouldNotify(text, version)) {
      return;
    }
    const change: BoardDocumentChange =
      text.length > MAX_DOCUMENT_CHARS
        ? { version, reason: this.pendingReason, tooLarge: true }
        : { version, reason: this.pendingReason, text };
    this.pendingReason = 'edit';
    this.post(DOCUMENT_CHANGE_EVENT, change);
  }
}
