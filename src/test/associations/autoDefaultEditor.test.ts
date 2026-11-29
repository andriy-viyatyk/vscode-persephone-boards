import * as assert from 'assert';
import type * as vscode from 'vscode';
import { AutoDefaultEditor, type AutoDefaultEditorDeps, type Trigger } from '../../associations/autoDefaultEditor';
import { AutoDefaultLedger } from '../../associations/autoDefaultLedger';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { FakeMemento } from '../helpers/fakeMemento';
import { FakeStore } from './fakeAssociationStore';

const TEXT = 'persephoneBoards.editor';
const OURS = 'persephoneBoards.binaryEditor';
const uri = (fsPath: string): vscode.Uri => ({ fsPath, path: fsPath }) as vscode.Uri;

function board(name: string, masks: string[], editorKind: 'simple' | 'content-host' = 'simple'): BoardEntry {
  const folder = uri(`/boards/${name}`);
  return {
    key: folder.fsPath,
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, fileMasks: masks, editorKind }),
    issues: [],
    hasEntryHtml: true,
  };
}

interface Harness {
  store: FakeStore;
  ledger: AutoDefaultLedger;
  entries: BoardEntry[];
  warnings: string[];
  fire(): void;
  editor: AutoDefaultEditor;
}

function harness(entries: BoardEntry[], extra: Partial<AutoDefaultEditorDeps> = {}): Harness {
  const store = new FakeStore();
  const ledger = new AutoDefaultLedger(new FakeMemento());
  const warnings: string[] = [];
  const listeners: (() => void)[] = [];
  const trigger: Trigger = (listener) => {
    listeners.push(listener);
    return { dispose: () => undefined };
  };
  const state = { entries };
  const editor = new AutoDefaultEditor({
    registry: { list: () => state.entries },
    store,
    ledger,
    trust: { isTrusted: () => true },
    enabled: () => true,
    workspaceKey: () => 'file:///work',
    exists: () => Promise.resolve(true),
    log: { info: () => undefined, warn: (message) => warnings.push(message) },
    triggers: [trigger],
    ...extra,
  });
  return {
    store,
    ledger,
    get entries() {
      return state.entries;
    },
    set entries(value: BoardEntry[]) {
      state.entries = value;
    },
    warnings,
    fire: () => listeners.forEach((listener) => listener()),
    editor,
  } as Harness;
}

suite('AutoDefaultEditor', () => {
  test('applies the user workbench entry and records auto; a second pass writes nothing', async () => {
    const h = harness([board('a', ['*.aa'])]);
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': OURS });
    assert.strictEqual(h.store.values.persephoneBoards.user, undefined);
    assert.strictEqual(h.store.values.workbench.workspace, undefined);
    assert.deepStrictEqual(h.ledger.get('*.aa'), { by: 'auto', boardId: 't/a', source: 'folders', folder: '/boards/a' });
    const writes = h.store.writes.length;
    await h.editor.reconcile();
    assert.strictEqual(h.store.writes.length, writes);
  });

  test('a content-host board maps to the text editor, a simple board to the binary editor', async () => {
    const h = harness([board('a', ['*.aa'], 'content-host'), board('b', ['*.bb'])]);
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': TEXT, '*.bb': OURS });
  });

  test('retarget: an auto mapping written for the text editor of a simple board moves to the binary editor and stays auto', async () => {
    const h = harness([board('a', ['*.aa'])]);
    h.store.values.workbench.user = { '*.aa': TEXT, '*.keep': 'x.editor' };
    const entry = { by: 'auto' as const, boardId: 't/a', source: 'folders' as const, folder: '/boards/a' };
    await h.ledger.set('*.aa', entry);
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': OURS, '*.keep': 'x.editor' });
    assert.deepStrictEqual(h.ledger.get('*.aa'), entry);
    const writes = h.store.writes.length;
    await h.editor.reconcile();
    assert.strictEqual(h.store.writes.length, writes);
  });

  test('retarget follows the winner changing kind', async () => {
    const h = harness([board('a', ['*.aa'])]);
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': OURS });
    h.entries = [board('c', ['*.aa'], 'content-host')];
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': TEXT });
    assert.strictEqual(h.ledger.get('*.aa')?.boardId, 't/c');
  });

  test('retarget never touches another editor or an entry we did not write', async () => {
    const h = harness([board('a', ['*.aa', '*.bb'])]);
    await h.ledger.set('*.aa', { by: 'auto', boardId: 't/a', source: 'folders', folder: '/boards/a' });
    h.store.values.workbench.user = { '*.aa': 'other.editor', '*.bb': TEXT };
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': 'other.editor', '*.bb': TEXT });
    assert.deepStrictEqual(h.ledger.get('*.bb'), { by: 'manual' });
  });

  test('a pinned mask is retargeted in its own scope only', async () => {
    const h = harness([board('a', ['*.aa'])]);
    h.store.values.persephoneBoards.workspace = { '*.aa': 't/a' };
    h.store.values.workbench.workspace = { '*.aa': TEXT };
    h.store.values.workbench.user = { '*.aa': TEXT };
    await h.ledger.set('*.aa', { by: 'manual' });
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.workspace, { '*.aa': OURS });
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': TEXT });
  });

  test('a user removal or change is never restored', async () => {
    const h = harness([board('a', ['*.aa'])]);
    await h.editor.reconcile();
    h.store.values.workbench.user = undefined;
    await h.editor.reconcile();
    assert.strictEqual(h.store.values.workbench.user, undefined);
    h.store.values.workbench.user = { '*.aa': 'other.editor' };
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': 'other.editor' });
  });

  test('cleanup removes the entry and key when the causing board no longer lists the mask', async () => {
    const h = harness([board('a', ['*.aa'])]);
    await h.editor.reconcile();
    h.entries = [board('a', ['*.other'])];
    await h.editor.reconcile();
    assert.ok(!('*.aa' in ((h.store.values.workbench.user as Record<string, string> | undefined) ?? {})));
    assert.strictEqual(h.ledger.get('*.aa'), undefined);
    assert.deepStrictEqual(h.ledger.get('*.other'), { by: 'auto', boardId: 't/a', source: 'folders', folder: '/boards/a' });
  });

  test('a write failure is logged once and not thrown; the next pass retries', async () => {
    const h = harness([board('a', ['*.aa'])]);
    h.store.failOn = 'workbench';
    await h.editor.reconcile();
    await h.editor.reconcile();
    assert.strictEqual(h.warnings.length, 1);
    assert.strictEqual(h.ledger.get('*.aa'), undefined);
    h.store.failOn = undefined;
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.aa': OURS });
  });

  test('a non-object user value is skipped with one warning', async () => {
    const h = harness([board('a', ['*.aa'])]);
    h.store.values.workbench.user = 'broken';
    await h.editor.reconcile();
    assert.strictEqual(h.store.writes.length, 0);
    assert.strictEqual(h.warnings.length, 1);
  });

  test('triggers run passes, serialized: a trigger during a run causes exactly one rerun; whenIdle waits', async () => {
    let listCalls = 0;
    const entries = [board('a', ['*.aa'])];
    const h = harness(entries, {
      registry: {
        list: () => {
          listCalls++;
          return entries;
        },
      },
    });
    const first = h.editor.reconcile();
    h.fire();
    h.fire();
    const idle = h.editor.whenIdle();
    await idle;
    await first;
    assert.strictEqual(listCalls, 2, 'one run plus one rerun');
    await h.editor.whenIdle();
    h.fire();
    await h.editor.whenIdle();
    assert.strictEqual(listCalls, 3);
  });

  test('disabled: nothing is written; untrusted: a workspace board waits', async () => {
    const off = harness([board('a', ['*.aa'])], { enabled: () => false });
    await off.editor.reconcile();
    assert.strictEqual(off.store.writes.length, 0);
    const workspaceBoard = { ...board('w', ['*.ww']), source: 'workspace' as const };
    let trusted = false;
    const h = harness([workspaceBoard], { trust: { isTrusted: () => trusted } });
    await h.editor.reconcile();
    assert.strictEqual(h.store.writes.length, 0);
    trusted = true;
    await h.editor.reconcile();
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.ww': OURS });
    assert.strictEqual(h.ledger.get('*.ww')?.workspace, 'file:///work');
  });

  test('dispose stops later passes', async () => {
    const h = harness([board('a', ['*.aa'])]);
    h.editor.dispose();
    await h.editor.reconcile();
    assert.strictEqual(h.store.writes.length, 0);
  });
});
