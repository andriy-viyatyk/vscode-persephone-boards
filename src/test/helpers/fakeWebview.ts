// Test doubles for webview hosting: a fake Webview / WebviewView and a board entry backed by a real temp folder.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { makeBoardEntry } from './testPermissions';

export class FakeWebview {
  readonly htmlHistory: string[] = [];
  options: vscode.WebviewOptions = {};
  readonly cspSource = 'fake-csp';
  private current = '';
  /** The debug channel subscribes here; nothing is ever sent by this double. */
  readonly onDidReceiveMessage: vscode.Event<unknown> = () => ({ dispose: () => undefined });
  async postMessage(): Promise<boolean> {
    return true;
  }
  get html(): string {
    return this.current;
  }
  set html(value: string) {
    this.current = value;
    this.htmlHistory.push(value);
  }
  asWebviewUri(uri: vscode.Uri): vscode.Uri {
    return uri;
  }
}

export class FakeWebviewView {
  readonly webview = new FakeWebview();
  title: string | undefined;
  shown = 0;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidDispose = this.emitter.event;
  show(): void {
    this.shown++;
  }
  /** What VS Code does when the user hides the view. */
  hide(): void {
    this.emitter.fire();
  }
  asView(): vscode.WebviewView {
    return this as unknown as vscode.WebviewView;
  }
}

/** A temp folder per call (removed by the OS temp cleanup); `index.html` is written unless `html` is false. */
export function makeBoardFolder(label: string, html: string | false = '<html><head></head><body>board</body></html>'): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `pboards-${label}-`));
  if (html !== false) {
    fs.writeFileSync(path.join(folder, 'index.html'), html);
  }
  return folder;
}

export function boardEntryAt(folder: string, id: string, name = id, permissions: unknown = {}): BoardEntry {
  const uri = vscode.Uri.file(folder);
  return { ...makeBoardEntry(id, permissions, { folder: uri.fsPath, name }), folder: uri };
}
