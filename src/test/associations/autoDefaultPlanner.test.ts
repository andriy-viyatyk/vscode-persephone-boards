import * as assert from 'assert';
import type * as vscode from 'vscode';
import { planAutoDefaults, type PlanInput } from '../../associations/autoDefaultPlanner';
import type { LedgerEntry } from '../../associations/autoDefaultLedger';
import type { BoardEntry, BoardSourceKind } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';

const uri = (fsPath: string): vscode.Uri => ({ fsPath, path: fsPath }) as vscode.Uri;
const TEXT = 'persephoneBoards.editor';
const OURS = 'persephoneBoards.binaryEditor';

function board(name: string, masks: string[], extra: Partial<BoardEntry> & { priority?: number; kind?: 'simple' | 'content-host' } = {}): BoardEntry {
  const { priority, kind, ...rest } = extra;
  const folder = rest.folder ?? uri(`/boards/${name}`);
  return {
    key: folder.fsPath,
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, fileMasks: masks, editorPriority: priority ?? 0, editorKind: kind ?? 'simple' }),
    issues: [],
    hasEntryHtml: true,
    ...rest,
  };
}

function input(entries: BoardEntry[], extra: Omit<Partial<PlanInput>, 'ledger'> & { ledger?: Record<string, LedgerEntry> } = {}): PlanInput {
  const { ledger, ...rest } = extra;
  return {
    entries,
    workbench: {},
    ledger: new Map(Object.entries(ledger ?? {})),
    trusted: true,
    workspaceKey: 'file:///work',
    exists: () => Promise.resolve(true),
    enabled: true,
    ...rest,
  };
}

const masksOf = (plan: { apply: { mask: string }[] }): string[] => plan.apply.map((item) => item.mask);

suite('planAutoDefaults: apply', () => {
  test('applies a board with editorPriority 0 and one with 10', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa']), board('b', ['*.bb'], { priority: 10 })]));
    assert.deepStrictEqual(masksOf(plan), ['*.aa', '*.bb']);
    assert.strictEqual(plan.apply[0].boardId, 't/a');
    assert.strictEqual(plan.apply[0].folder, '/boards/a');
  });

  test('applies *.md and *.json; skips * and *.* (logged once)', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.md', '*.json', '*', '*.*']), board('b', ['*'])]));
    assert.deepStrictEqual(masksOf(plan), ['*.md', '*.json']);
    assert.strictEqual(plan.log.length, 2);
  });

  test('masks the manual command cannot set are not applied either', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.{x,y}', 'sub/*.z'])]));
    assert.deepStrictEqual(plan.apply, []);
  });

  test('a ledger key (applied once, or removed by the user) is never applied again', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa', '*.bb'])], { ledger: { '*.aa': { by: 'auto', boardId: 't/a' }, '*.bb': { by: 'manual' } } }));
    assert.deepStrictEqual(plan.apply, []);
    assert.deepStrictEqual(plan.record, []);
  });

  test('an entry naming another editor is never overwritten and is not recorded', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'])], { workbench: { '*.aa': 'other.editor' } }));
    assert.deepStrictEqual(plan.apply, []);
    assert.deepStrictEqual(plan.record, []);
  });

  test('our own entry without a ledger key is recorded manual and not written', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'])], { workbench: { '*.aa': OURS } }));
    assert.deepStrictEqual(plan.apply, []);
    assert.deepStrictEqual(plan.record, [{ mask: '*.aa', entry: { by: 'manual' } }]);
  });

  test('apply items carry the view type of the board kind (a cross-kind tie gives the text editor)', async () => {
    const plan = await planAutoDefaults(
      input([
        board('s', ['*.ss']),
        board('c', ['*.cc'], { kind: 'content-host' }),
        board('t1', ['*.tt'], { priority: 5 }),
        board('t2', ['*.tt'], { priority: 5, kind: 'content-host' }),
        board('w1', ['*.ww'], { priority: 9 }),
        board('w2', ['*.ww'], { priority: 5, kind: 'content-host' }),
      ]),
    );
    assert.deepStrictEqual(plan.apply.map((item) => [item.mask, item.viewType]), [['*.ss', OURS], ['*.cc', TEXT], ['*.tt', TEXT], ['*.ww', OURS]]);
  });

  test('a mask naming either of our ids is recorded manual', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'])], { workbench: { '*.aa': TEXT } }));
    assert.deepStrictEqual(plan.record, [{ mask: '*.aa', entry: { by: 'manual' } }]);
    assert.deepStrictEqual(plan.apply, []);
  });

  test('retarget: auto ledger entry on the other of our ids; not for manual, foreign or unwritten entries', async () => {
    const auto = (id: string): LedgerEntry => ({ by: 'auto', boardId: id, source: 'folders', folder: `/boards/${id.slice(2)}` });
    const plan = await planAutoDefaults(
      input([board('a', ['*.aa', '*.bb', '*.cc', '*.dd'])], {
        workbench: { '*.aa': TEXT, '*.bb': TEXT, '*.cc': 'other.editor', '*.dd': OURS },
        ledger: { '*.aa': auto('t/a'), '*.bb': { by: 'manual' }, '*.cc': auto('t/a'), '*.dd': auto('t/a') },
      }),
    );
    assert.deepStrictEqual(plan.retarget, [{ mask: '*.aa', viewType: OURS }]);
    assert.deepStrictEqual(plan.apply, []);
  });

  test('two boards on one mask give one write, caused by the first', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa']), board('b', ['*.aa'], { priority: 5 })]));
    assert.deepStrictEqual(plan.apply.map((item) => [item.mask, item.boardId]), [['*.aa', 't/a']]);
  });

  test('a board that is not openable is not applied', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'], { hasEntryHtml: false }), board('b', ['*.bb'], { incompatible: 'no' })]));
    assert.deepStrictEqual(plan.apply, []);
  });

  test('setting off: nothing at all', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'])], { enabled: false, ledger: { '*.gone': { by: 'auto', boardId: 't/x', source: 'folders', folder: '/x' } } }));
    assert.deepStrictEqual(plan, { apply: [], retarget: [], record: [], cleanup: [], log: [] });
  });

  test('untrusted workspace: workspace boards wait, folders and global boards apply; workspace boards carry the workspace key', async () => {
    const entries = [board('w', ['*.ww'], { source: 'workspace' }), board('f', ['*.ff']), board('g', ['*.gg'], { source: 'global' })];
    const untrusted = await planAutoDefaults(input(entries, { trusted: false }));
    assert.deepStrictEqual(masksOf(untrusted), ['*.ff', '*.gg']);
    const trusted = await planAutoDefaults(input(entries));
    assert.deepStrictEqual(masksOf(trusted), ['*.ww', '*.ff', '*.gg']);
    assert.strictEqual(trusted.apply[0].workspace, 'file:///work');
    assert.strictEqual(trusted.apply[1].workspace, undefined);
  });
});

suite('planAutoDefaults: cleanup', () => {
  const auto = (boardId: string, source: BoardSourceKind, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
    by: 'auto',
    boardId,
    source,
    folder: `/boards/${boardId.slice(2)}`,
    ...extra,
  });

  test('removes when the causing board is present and no longer lists the mask', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.other'])], { ledger: { '*.aa': auto('t/a', 'folders') } }));
    assert.deepStrictEqual(plan.cleanup, ['*.aa']);
  });

  test('keeps while the causing board still lists the mask, even when it is not openable', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'], { hasEntryHtml: false })], { ledger: { '*.aa': auto('t/a', 'folders') } }));
    assert.deepStrictEqual(plan.cleanup, []);
  });

  test('keeps while another openable board lists the mask and updates the cause', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.other']), board('b', ['*.aa'])], { ledger: { '*.aa': auto('t/a', 'folders') } }));
    assert.deepStrictEqual(plan.cleanup, []);
    assert.deepStrictEqual(plan.record, [{ mask: '*.aa', entry: { by: 'auto', boardId: 't/b', source: 'folders', folder: '/boards/b' } }]);
  });

  test('keeps a workspace-source entry whose board is absent here when the workspace differs', async () => {
    const ledger = { '*.aa': auto('t/a', 'workspace', { workspace: 'file:///other' }) };
    const plan = await planAutoDefaults(input([], { ledger, exists: () => Promise.resolve(false) }));
    assert.deepStrictEqual(plan.cleanup, []);
  });

  test('removes a workspace entry only from the same workspace with the folder gone', async () => {
    const ledger = { '*.aa': auto('t/a', 'workspace', { workspace: 'file:///work' }) };
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, exists: () => Promise.resolve(false) }))).cleanup, ['*.aa']);
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, exists: () => Promise.resolve(true) }))).cleanup, []);
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, workspaceKey: undefined, exists: () => Promise.resolve(false) }))).cleanup, []);
  });

  test('removes a folders entry only when the folder is gone and its container exists', async () => {
    const ledger = { '*.aa': auto('t/a', 'folders') };
    const exists = (gone: string[]) => (fsPath: string) => Promise.resolve(!gone.includes(fsPath));
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, exists: exists(['/boards/a']) }))).cleanup, ['*.aa']);
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, exists: exists(['/boards/a', '/boards']) }))).cleanup, []);
    assert.deepStrictEqual((await planAutoDefaults(input([], { ledger, exists: exists([]) }))).cleanup, []);
  });

  test('never cleans manual entries', async () => {
    const plan = await planAutoDefaults(input([], { ledger: { '*.aa': { by: 'manual' } }, exists: () => Promise.resolve(false) }));
    assert.deepStrictEqual(plan.cleanup, []);
  });

  test('no cleanup while a board is invalid', async () => {
    const invalid = board('bad', [], { status: 'invalid', manifest: undefined, error: 'x' });
    const plan = await planAutoDefaults(input([board('a', ['*.other']), invalid], { ledger: { '*.aa': auto('t/a', 'folders') } }));
    assert.deepStrictEqual(plan.cleanup, []);
  });

  test('the plan never carries a target: every write is the user scope', async () => {
    const plan = await planAutoDefaults(input([board('a', ['*.aa'])]));
    assert.ok(plan.apply.every((item) => !('target' in item)));
  });
});
