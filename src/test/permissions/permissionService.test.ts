import * as assert from 'assert';
import { buildResetItems } from '../../permissions/resetPermissionsCommand';
import { createTestPermissions, makeBoardEntry } from '../helpers/testPermissions';

const asks = { execute: true, fileSystem: 'full' };
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

suite('PermissionService', () => {
  test('ensure(ask): Allow stores the grant, no prompt next time, also in a new service', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 1);
    assert.strictEqual(t.service.effective(entry).state, 'granted');
    await t.service.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 1);
    const later = t.newService();
    assert.strictEqual(later.effective(entry).state, 'granted');
    await later.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 1);
  });

  test('ensure(ask): Deny and dismissal are denied for the session only', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    await t.service.ensure(entry, 'ask');
    assert.strictEqual(t.service.effective(entry).state, 'denied');
    const fresh = t.newService();
    assert.strictEqual(fresh.effective(entry).state, 'ungranted');
    await fresh.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 2);
  });

  test('deny dead-end: ask does not re-prompt, ask-again does and Allow clears the deny', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    await t.service.ensure(entry, 'ask');
    await t.service.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 1, 'an editor resolve after a deny does not prompt');
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask-again');
    assert.strictEqual(t.prompts.length, 2);
    assert.strictEqual(t.service.effective(entry).state, 'granted');
    assert.deepStrictEqual(t.service.listDenied(), []);
  });

  test('listDenied lists the board and a reset of it makes the next ask prompt', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    await t.service.ensure(entry, 'ask');
    const denied = t.service.listDenied();
    assert.strictEqual(denied.length, 1);
    const items = buildResetItems(t.service.listGrants(), denied, [entry]);
    assert.deepStrictEqual(items.map((item) => item.label), ['All boards', 'a']);
    assert.strictEqual(items[1].description, 'denied this session');
    await t.service.reset(items[1].target);
    assert.deepStrictEqual(t.service.listDenied(), []);
    await t.service.ensure(entry, 'ask');
    assert.strictEqual(t.prompts.length, 2);
  });

  test('the reset picker lists stored grants with the board name', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks, { name: 'Pretty' });
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask');
    const items = buildResetItems(t.service.listGrants(), t.service.listDenied(), [entry]);
    assert.strictEqual(items[1].label, 'Pretty');
    assert.strictEqual(items[1].description, 'Read and write any file you can access.; Run programs and scripts on this computer.');
    const orphan = buildResetItems(t.service.listGrants(), [], []);
    assert.strictEqual(orphan[1].label, 'a');
  });

  test('concurrent ensure calls are coalesced into one modal', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    t.answers.prompt = true;
    t.answers.promptDelayMs = 20;
    await Promise.all([t.service.ensure(entry, 'ask'), t.service.ensure(entry, 'ask'), t.service.ensure(entry, 'ask-again')]);
    assert.strictEqual(t.prompts.length, 1);
  });

  test('prompts for different boards are one at a time', async () => {
    const t = createTestPermissions();
    t.answers.prompt = true;
    t.answers.promptDelayMs = 20;
    const entries = ['a', 'b', 'c'].map((id) => makeBoardEntry(id, asks));
    const started = Date.now();
    await Promise.all(entries.map((entry) => t.service.ensure(entry, 'ask')));
    assert.strictEqual(t.prompts.length, 3);
    assert.ok(Date.now() - started >= 55, 'three 20 ms prompts ran back to back');
  });

  test('toast and silent never open the modal; one toast per board', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    await t.service.ensure(entry, 'toast');
    await t.service.ensure(entry, 'toast');
    await t.service.ensure(entry, 'silent');
    assert.strictEqual(t.prompts.length, 0);
    assert.strictEqual(t.toasts.length, 1);
    assert.match(t.toasts[0], /asks for extra permissions/);
    assert.strictEqual(t.service.effective(entry).state, 'ungranted');
  });

  test('toast Review... runs the modal and a grant asks open panels to reload silently', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    t.answers.toast = true;
    t.answers.prompt = true;
    const changes: (string | undefined)[] = [];
    t.service.onDidChange((change) => changes.push(change.reloadMode));
    await t.service.ensure(entry, 'toast');
    for (let i = 0; i < 50 && !changes.includes('silent'); i++) {
      await tick(10);
    }
    assert.strictEqual(t.prompts.length, 1);
    assert.strictEqual(t.service.effective(entry).state, 'granted');
    assert.ok(changes.includes('silent'));
  });

  test('boards that ask nothing never prompt; "board" and openExternal do', async () => {
    const t = createTestPermissions();
    for (const permissions of [{}, { themes: true }]) {
      await t.service.ensure(makeBoardEntry('a', permissions), 'ask');
      await t.service.ensure(makeBoardEntry('a', permissions), 'toast');
    }
    assert.strictEqual(t.prompts.length, 0);
    assert.strictEqual(t.toasts.length, 0);
    await t.service.ensure(makeBoardEntry('b', { fileSystem: 'board' }), 'ask');
    await t.service.ensure(makeBoardEntry('c', { openExternal: true }), 'ask');
    await t.service.ensure(makeBoardEntry('d', { appScripting: true }), 'ask');
    assert.strictEqual(t.prompts.length, 3);
    assert.strictEqual(t.prompts[2].request.appScripting, true);
    assert.strictEqual(t.prompts[0].request.fileSystem, 'board');
    assert.strictEqual(t.prompts[1].request.openExternal, true);
  });

  test('Restricted Mode: no prompt, no toast; trust granted flips effective and asks for a toast reload', async () => {
    const t = createTestPermissions();
    t.trust.trusted = false;
    const entry = makeBoardEntry('ws', asks, { source: 'workspace' });
    const other = makeBoardEntry('own', asks);
    await t.service.ensure(entry, 'ask');
    await t.service.ensure(entry, 'toast');
    assert.strictEqual(t.prompts.length, 0);
    assert.strictEqual(t.toasts.length, 0);
    assert.strictEqual(t.service.effective(entry).state, 'restricted');
    const changes: { reloadMode?: string; workspace: boolean; own: boolean }[] = [];
    t.service.onDidChange((change) =>
      changes.push({ reloadMode: change.reloadMode, workspace: change.matches(entry), own: change.matches(other) }),
    );
    t.trust.grant();
    assert.deepStrictEqual(changes, [{ reloadMode: 'toast', workspace: true, own: false }]);
    assert.strictEqual(t.service.effective(entry).state, 'ungranted');
  });

  test('reset one and all; open panels reload silently', async () => {
    const t = createTestPermissions();
    const one = makeBoardEntry('one', asks);
    const two = makeBoardEntry('two', asks);
    t.answers.prompt = true;
    await t.service.ensure(one, 'ask');
    await t.service.ensure(two, 'ask');
    const changes: { mode?: string; one: boolean; two: boolean }[] = [];
    t.service.onDidChange((change) => changes.push({ mode: change.reloadMode, one: change.matches(one), two: change.matches(two) }));
    await t.service.reset(one);
    assert.strictEqual(t.service.effective(one).state, 'ungranted');
    assert.strictEqual(t.service.effective(two).state, 'granted');
    await t.service.reset('all');
    assert.strictEqual(t.service.effective(two).state, 'ungranted');
    assert.deepStrictEqual(changes, [
      { mode: 'silent', one: true, two: false },
      { mode: 'silent', one: true, two: true },
    ]);
  });

  test('a changed manifest request asks again', async () => {
    const t = createTestPermissions();
    t.answers.prompt = true;
    await t.service.ensure(makeBoardEntry('a', { execute: true }), 'ask');
    const changed = makeBoardEntry('a', { execute: true, fileSystem: 'full' });
    assert.strictEqual(t.service.effective(changed).state, 'ungranted');
    await t.service.ensure(changed, 'ask');
    assert.strictEqual(t.prompts.length, 2);
  });

  test('a network-only board prompts, stores the grant, and adding network to a granted board asks again', async () => {
    const t = createTestPermissions();
    t.answers.prompt = true;
    const internet = makeBoardEntry('n', { network: 'internet' });
    assert.strictEqual(t.service.effective(internet).state, 'ungranted');
    await t.service.ensure(internet, 'ask');
    assert.strictEqual(t.prompts.length, 1);
    assert.strictEqual(t.prompts[0].request.network, 'internet');
    assert.strictEqual(t.service.effective(internet).state, 'granted');
    assert.strictEqual(t.service.effective(internet).effective.network, 'internet');
    const widened = makeBoardEntry('n', { network: 'full' });
    assert.strictEqual(t.service.effective(widened).state, 'ungranted');
    await t.service.ensure(widened, 'ask');
    assert.strictEqual(t.prompts.length, 2);
    assert.strictEqual(t.prompts[1].request.network, 'full');
    const items = buildResetItems(t.service.listGrants(), [], [widened]);
    assert.strictEqual(items[1].description, 'Connect to the internet, this computer, and your local network.');
  });

  test('changing any of the four flags re-prompts', async () => {
    const t = createTestPermissions();
    t.answers.prompt = true;
    await t.service.ensure(makeBoardEntry('a', { fileSystem: 'board' }), 'ask');
    for (const changed of [{ fileSystem: 'full' }, { fileSystem: 'board', execute: true }, { fileSystem: 'board', network: 'internet' }, { fileSystem: 'board', openExternal: true }]) {
      assert.strictEqual(t.service.effective(makeBoardEntry('a', changed)).state, 'ungranted', JSON.stringify(changed));
    }
    assert.strictEqual(t.service.effective(makeBoardEntry('a', { fileSystem: 'board', themes: true })).state, 'granted');
  });

  test('session picks: one set per board place; reset and Deny clear them; Allow keeps them', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    const other = makeBoardEntry('b', asks);
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask');
    const picks = t.service.picks(entry);
    assert.strictEqual(t.service.picks(entry), picks);
    assert.notStrictEqual(t.service.picks(other), picks);
    picks.addFile('/x/a.txt');
    picks.addFolder('/x/dir');
    t.service.picks(other).addFile('/y/b.txt');
    assert.ok(picks.hasFile('/x/a.txt') && picks.insideFolder('/x/dir/sub/f'));
    await t.service.reset(entry);
    assert.ok(!picks.hasFile('/x/a.txt') && !picks.insideFolder('/x/dir/sub/f'), 'reset clears');
    assert.ok(t.service.picks(other).hasFile('/y/b.txt'), 'another board is untouched');
    // a Deny clears too
    t.answers.prompt = false;
    picks.addFile('/x/a.txt');
    await t.service.ensure(entry, 'ask-again');
    assert.strictEqual(t.service.effective(entry).state, 'denied');
    assert.ok(!picks.hasFile('/x/a.txt'), 'deny clears');
    // reset all
    t.service.picks(other).addFolder('/z');
    await t.service.reset('all');
    assert.ok(!t.service.picks(other).hasFile('/y/b.txt') && !t.service.picks(other).insideFolder('/z/q'));
  });

  test('describe lines per state', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', asks);
    assert.deepStrictEqual(t.service.describe(makeBoardEntry('p', {})), []);
    assert.match(t.service.describe(entry)[0], /^Asks for \(not granted\): Read and write any file you can access\.; Run programs/);
    await t.service.ensure(entry, 'ask');
    assert.deepStrictEqual(t.service.describe(entry), ['Denied for this session']);
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask-again');
    assert.match(t.service.describe(entry)[0], /^Granted: /);
    t.trust.trusted = false;
    assert.match(t.service.describe(makeBoardEntry('ws', asks, { source: 'workspace' }))[0], /not trusted/);
  });

  test('rememberPath stores folder and file grants, shows them in the effective grant, fires a change without a reload, and reset clears them', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', { fileSystem: 'board' });
    const changes: Array<string | undefined> = [];
    t.service.onDidChange((change) => void changes.push(change.reloadMode));
    assert.strictEqual(await t.service.rememberPath(entry, 'folder', '/x'), false, 'no stored record yet');
    t.answers.prompt = true;
    await t.service.ensure(entry, 'ask');
    changes.length = 0;
    assert.strictEqual(await t.service.rememberPath(entry, 'folder', '/x'), true);
    assert.strictEqual(await t.service.rememberPath(entry, 'file', '/y.txt'), true);
    assert.deepStrictEqual(changes, [undefined, undefined]);
    const grant = t.service.effective(entry);
    assert.deepStrictEqual([grant.folderGrants, grant.fileGrants], [['/x'], ['/y.txt']]);
    await t.service.reset(entry);
    assert.deepStrictEqual(t.service.effective(entry).folderGrants, []);
  });

  test('picks are per board place and cleared by a reset', async () => {
    const t = createTestPermissions();
    const entry = makeBoardEntry('a', { fileSystem: 'board' });
    t.service.picks(entry).addFile('/f.txt');
    assert.ok(t.service.picks(entry).hasFile('/f.txt'));
    assert.ok(!t.service.picks(makeBoardEntry('other', { fileSystem: 'board' })).hasFile('/f.txt'));
    await t.service.reset(entry);
    assert.ok(!t.service.picks(entry).hasFile('/f.txt'));
  });
});
