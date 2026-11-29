import * as assert from 'assert';
import type * as vscode from 'vscode';
import {
  stopUsingAsDefaultEditor,
  useAsDefaultEditor,
  type AssociationPickers,
  type RemovalItem,
} from '../../associations/associationCommands';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { AutoDefaultLedger } from '../../associations/autoDefaultLedger';
import { FakeMemento } from '../helpers/fakeMemento';
import { FakeStore } from './fakeAssociationStore';

const uri = (fsPath: string): vscode.Uri => ({ fsPath, path: fsPath }) as vscode.Uri;

function entry(name: string, fileMasks: string[], extra: Partial<BoardEntry> = {}): BoardEntry {
  const folder = uri(`/boards/${name}`);
  return {
    key: folder.fsPath,
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, fileMasks }),
    issues: [],
    hasEntryHtml: true,
    ...extra,
  };
}

interface Harness {
  store: FakeStore;
  ledger: AutoDefaultLedger;
  calls: string[];
  messages: string[];
  deps: { registry: { list(): readonly BoardEntry[] }; store: FakeStore; ledger: AutoDefaultLedger; log: { warn(message: string): void }; pickers: AssociationPickers };
}

function harness(entries: BoardEntry[], overrides: Partial<AssociationPickers> = {}): Harness {
  const store = new FakeStore();
  const ledger = new AutoDefaultLedger(new FakeMemento());
  const calls: string[] = [];
  const messages: string[] = [];
  const pickers: AssociationPickers = {
    pickBoard: (candidates) => {
      calls.push('board');
      return Promise.resolve(candidates[0]);
    },
    pickMask: (_board, masks) => {
      calls.push('mask');
      return Promise.resolve(masks[0]);
    },
    pickTarget: () => {
      calls.push('target');
      return Promise.resolve('user' as const);
    },
    confirmReplace: () => {
      calls.push('confirm');
      return Promise.resolve(true);
    },
    pickRemovals: (items) => {
      calls.push('removals');
      return Promise.resolve(items as readonly RemovalItem[]);
    },
    info: (message) => messages.push(message),
    error: (message) => messages.push(`ERROR ${message}`),
    ...overrides,
  };
  return { store, ledger, calls, messages, deps: { registry: { list: () => entries }, store, ledger, log: { warn: () => undefined }, pickers } };
}

suite('associationCommands', () => {
  const todo = entry('todo', ['*.todo']);
  const multi = entry('multi', ['*.aa', '*.bb', '*.{x,y}']);

  test('a tree argument skips the board pick; one mask skips the mask pick; no workspace skips the target pick', async () => {
    const h = harness([todo, multi]);
    await useAsDefaultEditor(h.deps, { kind: 'board', key: todo.key });
    assert.deepStrictEqual(h.calls, []);
    assert.deepStrictEqual(h.store.values.persephoneBoards.user, { '*.todo': 't/todo' });
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.todo': 'persephoneBoards.binaryEditor' });
    assert.ok(h.messages[0].includes('*.todo'));
  });

  test('pin writes the view type of the board kind: content-host to the text editor', async () => {
    const host = entry('host', ['*.hh'], { manifest: parseBoardManifest({ schemaVersion: 1, name: 'host', permissions: {}, fileMasks: ['*.hh'], editorKind: 'content-host' }) });
    const h = harness([host]);
    await useAsDefaultEditor(h.deps, { kind: 'board', key: host.key });
    assert.deepStrictEqual(h.store.values.workbench.user, { '*.hh': 'persephoneBoards.editor' });
  });

  test('palette flow asks for board and mask; unsupported masks are not offered', async () => {
    let offered: readonly string[] = [];
    const h = harness([multi], {
      pickMask: (_board, masks) => {
        offered = masks;
        return Promise.resolve(masks[1]);
      },
    });
    await useAsDefaultEditor(h.deps);
    assert.deepStrictEqual(offered, ['*.aa', '*.bb']);
    assert.deepStrictEqual(h.store.values.persephoneBoards.user, { '*.bb': 't/multi' });
  });

  test('an incompatible board is not a candidate for the palette flow', async () => {
    const incompatible = entry('late', ['*.late'], { incompatible: 'Requires bridge 9.0.0 or newer (current 1.67.0).' });
    const h = harness([incompatible]);
    await useAsDefaultEditor(h.deps);
    assert.strictEqual(h.store.writes.length, 0);
    assert.ok(h.messages[0].includes('No board with an editable file mask'));
    const both = harness([incompatible, todo]);
    await useAsDefaultEditor(both.deps);
    assert.deepStrictEqual(both.store.values.persephoneBoards.user, { '*.todo': 't/todo' });
  });

  test('a workspace asks for the target', async () => {
    const h = harness([todo], { pickTarget: () => Promise.resolve('workspace' as const) });
    h.store.workspace = true;
    await useAsDefaultEditor(h.deps, todo.key);
    assert.deepStrictEqual(h.store.values.persephoneBoards.workspace, { '*.todo': 't/todo' });
    assert.strictEqual(h.store.values.persephoneBoards.user, undefined);
  });

  test('a board with only unsupported masks explains and writes nothing', async () => {
    const h = harness([entry('glob', ['*.{x,y}'])]);
    await useAsDefaultEditor(h.deps, { key: '/boards/glob' });
    assert.strictEqual(h.store.writes.length, 0);
    assert.ok(h.messages[0].includes('not supported'));
  });

  test('a foreign association asks for confirmation; cancel writes nothing', async () => {
    const h = harness([todo], { confirmReplace: () => Promise.resolve(false) });
    h.store.values.workbench.user = { '*.todo': 'other.editor' };
    await useAsDefaultEditor(h.deps, todo.key);
    assert.strictEqual(h.store.writes.length, 0);

    const confirmed = harness([todo]);
    confirmed.store.values.workbench.user = { '*.todo': 'other.editor' };
    await useAsDefaultEditor(confirmed.deps, todo.key);
    assert.deepStrictEqual(confirmed.calls, ['confirm']);
    assert.deepStrictEqual(confirmed.store.values.workbench.user, { '*.todo': 'persephoneBoards.binaryEditor' });
  });

  test('a write error is reported, not thrown', async () => {
    const h = harness([todo]);
    h.store.failOn = 'persephoneBoards';
    await useAsDefaultEditor(h.deps, todo.key);
    assert.ok(h.messages[0].startsWith('ERROR'));
  });

  test('stop with a board argument filters by that board; palette stop lists all', async () => {
    const other = entry('other', ['*.oth']);
    const seed = (h: Harness) => {
      h.store.values.persephoneBoards.user = { '*.todo': 't/todo', '*.oth': 't/other', '*.gone': 't/missing' };
      h.store.values.workbench.user = { '*.todo': 'persephoneBoards.editor', '*.oth': 'persephoneBoards.editor' };
    };
    let listed: readonly RemovalItem[] = [];
    const record = (items: readonly RemovalItem[]) => {
      listed = items;
      return Promise.resolve(items);
    };
    const filtered = harness([todo, other], { pickRemovals: record });
    seed(filtered);
    await stopUsingAsDefaultEditor(filtered.deps, todo.key);
    assert.deepStrictEqual(listed.map((item) => item.mask), ['*.todo']);
    assert.deepStrictEqual(filtered.store.values.persephoneBoards.user, { '*.oth': 't/other', '*.gone': 't/missing' });

    const all = harness([todo, other], { pickRemovals: record });
    seed(all);
    await stopUsingAsDefaultEditor(all.deps);
    assert.deepStrictEqual(listed.map((item) => [item.mask, item.boardName]), [
      ['*.todo', 'todo'],
      ['*.oth', 'other'],
      ['*.gone', 't/missing'],
    ]);
    assert.strictEqual(all.store.values.persephoneBoards.user, undefined);
  });

  test('use records the mask as manual; stop records manual and offers automatic entries', async () => {
    const h = harness([todo]);
    await useAsDefaultEditor(h.deps, todo.key);
    assert.deepStrictEqual(h.ledger.get('*.todo'), { by: 'manual' });

    let listed: readonly RemovalItem[] = [];
    const stopper = harness([todo], {
      pickRemovals: (items) => {
        listed = items;
        return Promise.resolve(items);
      },
    });
    stopper.store.values.workbench.user = { '*.todo': 'persephoneBoards.editor', '*.md': 'other.editor' };
    await stopper.ledger.set('*.todo', { by: 'auto', boardId: 't/todo', source: 'folders' });
    await stopUsingAsDefaultEditor(stopper.deps, todo.key);
    assert.deepStrictEqual(listed.map((item) => [item.mask, item.auto]), [['*.todo', true]]);
    assert.deepStrictEqual(stopper.store.values.workbench.user, { '*.md': 'other.editor' });
    assert.strictEqual(stopper.store.values.persephoneBoards.user, undefined);
    assert.deepStrictEqual(stopper.ledger.get('*.todo'), { by: 'manual' });
  });

  test('nothing to stop shows a message only', async () => {
    const h = harness([todo]);
    await stopUsingAsDefaultEditor(h.deps);
    assert.deepStrictEqual(h.calls, []);
    assert.strictEqual(h.messages.length, 1);
  });
});
