// Test doubles for the permission layer: a controllable trust state, a scripted prompt and a recording toast.
import * as vscode from 'vscode';
import type { BoardEntry, BoardSourceKind } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import type { PrivilegedRequest } from '../../board/boardPermissions';
import { GrantStore } from '../../permissions/grantStore';
import { PermissionService } from '../../permissions/permissionService';
import type { TrustState } from '../../permissions/workspaceTrust';
import { FakeMemento } from './fakeMemento';

export function makeBoardEntry(
  id: string,
  permissions: unknown = {},
  options: { source?: BoardSourceKind; folder?: string; name?: string; settings?: unknown } = {},
): BoardEntry {
  const folder = options.folder ?? `/boards/${id}`;
  return {
    key: folder,
    id,
    folder: { fsPath: folder } as vscode.Uri,
    source: options.source ?? 'folders',
    status: 'ok',
    name: options.name ?? id,
    manifest: parseBoardManifest({ schemaVersion: 1, name: id, author: 'test', minBridgeVersion: '1.30.0', permissions, ...(options.settings === undefined ? {} : { settings: options.settings }) }),
    issues: [],
    hasEntryHtml: true,
  };
}

export class FakeTrust implements TrustState {
  trusted = true;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidGrantTrust = this.emitter.event;
  isTrusted(): boolean {
    return this.trusted;
  }
  grant(): void {
    this.trusted = true;
    this.emitter.fire();
  }
}

export interface TestPermissions {
  service: PermissionService;
  memento: FakeMemento;
  trust: FakeTrust;
  prompts: { entry: BoardEntry; request: PrivilegedRequest }[];
  toasts: string[];
  /** The answer of the next prompts (default: deny). */
  answers: { prompt: boolean; toast: boolean; promptDelayMs: number };
  newService(): PermissionService;
}

export function createTestPermissions(memento = new FakeMemento()): TestPermissions {
  const trust = new FakeTrust();
  const prompts: TestPermissions['prompts'] = [];
  const toasts: string[] = [];
  const answers = { prompt: false, toast: false, promptDelayMs: 0 };
  const newService = (): PermissionService =>
    new PermissionService({
      store: new GrantStore(memento),
      trust,
      prompt: async (entry, request) => {
        prompts.push({ entry, request });
        if (answers.promptDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, answers.promptDelayMs));
        }
        return answers.prompt;
      },
      toast: async (message) => {
        toasts.push(message);
        return answers.toast;
      },
      log: { info: () => undefined, warn: () => undefined },
    });
  return { service: newService(), memento, trust, prompts, toasts, answers, newService };
}
