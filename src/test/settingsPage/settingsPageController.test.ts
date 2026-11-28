import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { grantKeyFor } from '../../permissions/grantStore';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import type { HostMessage, PageState } from '../../settingsPage/pageProtocol';
import { SettingsPageController, pageTitleOf, type PageHandle, type SettingsPagePorts } from '../../settingsPage/settingsPageController';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions, makeBoardEntry } from '../helpers/testPermissions';

const tick = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const asks = { execute: true, fileSystem: 'full' };
const declarations = [
  { id: 'flag', type: 'boolean', default: false },
  { id: 'count', type: 'number', default: 1 },
  { id: 'folder', type: 'string', format: 'folderPath', default: '' },
];

class FakePage implements PageHandle {
  readonly posts: HostMessage[] = [];
  readonly titles: string[] = [];
  reveals = 0;
  disposed = false;
  private readonly messages = new vscode.EventEmitter<unknown>();
  private readonly disposes = new vscode.EventEmitter<void>();
  readonly onMessage = this.messages.event;
  readonly onDispose = this.disposes.event;
  setTitle(title: string): void {
    this.titles.push(title);
  }
  reveal(): void {
    this.reveals++;
  }
  async post(message: HostMessage): Promise<boolean> {
    this.posts.push(message);
    return true;
  }
  dispose(): void {
    this.disposed = true;
    this.disposes.fire();
  }
  send(raw: unknown): void {
    this.messages.fire(raw);
  }
  states(): PageState[] {
    return this.posts.flatMap((message) => (message.type === 'state' ? [message.state] : []));
  }
  lastState(): PageState {
    const states = this.states();
    return states[states.length - 1];
  }
}

class FakeRegistry {
  readonly entries = new Map<string, BoardEntry>();
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  get(key: string): BoardEntry | undefined {
    return this.entries.get(key);
  }
  put(entry: BoardEntry): void {
    this.entries.set(entry.key, entry);
    this.emitter.fire();
  }
  remove(key: string): void {
    this.entries.delete(key);
    this.emitter.fire();
  }
}

function setup(options: { confirm?: boolean } = {}) {
  const registry = new FakeRegistry();
  const permissions = createTestPermissions();
  const settings = createFakeSettings();
  const livePanels = new LivePanelRegistry();
  const pages: FakePage[] = [];
  const calls = { commands: [] as unknown[][], manifests: [] as string[], confirms: 0, beside: [] as boolean[] };
  const state = { confirm: options.confirm ?? true, trusted: true, folder: undefined as string | undefined };
  const ports: SettingsPagePorts = {
    createPanel: ({ beside }) => {
      calls.beside.push(beside);
      const page = new FakePage();
      pages.push(page);
      return page;
    },
    executeCommand: async (command, ...args) => void calls.commands.push([command, ...args]),
    confirmResetAll: async () => {
      calls.confirms++;
      return state.confirm;
    },
    openManifest: async (entry) => void calls.manifests.push(entry.key),
    pickFolder: async () => state.folder,
    isTrusted: () => state.trusted,
  };
  const warnings: string[] = [];
  const controller = new SettingsPageController({
    registry,
    settings,
    permissions: permissions.service,
    livePanels,
    ports,
    log: { warn: (message) => void warnings.push(message) },
  });
  return { registry, permissions, settings, livePanels, pages, calls, state, controller, warnings };
}

suite('SettingsPageController', () => {
  test('one panel per key; the second open reveals; two boards give two panels', async () => {
    const t = setup();
    const a = makeBoardEntry('a');
    const b = makeBoardEntry('b');
    t.registry.put(a);
    t.registry.put(b);
    await t.controller.open(a, { beside: true });
    await t.controller.open(a);
    await t.controller.open(b);
    assert.strictEqual(t.pages.length, 2);
    assert.strictEqual(t.pages[0].reveals, 1);
    assert.deepStrictEqual(t.calls.beside, [true, false]);
  });

  test('title uses the sanitized name and follows a rename', async () => {
    const t = setup();
    const a = { ...makeBoardEntry('a'), name: 'Evil\nName\u202e' };
    assert.strictEqual(pageTitleOf(a), 'Settings: Evil Name');
    t.registry.put(a);
    await t.controller.open(a);
    t.pages[0].send({ type: 'ready' });
    await tick();
    t.registry.put({ ...a, name: 'Renamed' });
    await tick();
    assert.strictEqual(t.pages[0].titles[t.pages[0].titles.length - 1], 'Settings: Renamed');
  });

  test('ready yields state; no state is posted before ready', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    await tick();
    assert.strictEqual(t.pages[0].posts.length, 0);
    t.pages[0].send({ type: 'ready' });
    await tick();
    const state = t.pages[0].lastState();
    assert.ok(state.kind === 'board' && state.sections);
    assert.strictEqual(state.sections!.settings.length, 3);
  });

  test('setSetting calls set and re-renders', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    page.send({ type: 'setSetting', id: 'flag', value: true });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'flag'), true);
    const state = page.lastState();
    assert.ok(state.kind === 'board' && state.sections);
    const rows = state.sections!.settings;
    assert.strictEqual(rows[0].value, true);
  });

  test('pickFolder fills only a folderPath setting; a cancelled picker changes nothing', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    page.send({ type: 'pickFolder', id: 'folder' });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'folder'), '');
    t.state.folder = '/picked/folder';
    page.send({ type: 'pickFolder', id: 'count' });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'count'), 1, 'a setting that is not a folderPath string is not filled');
    page.send({ type: 'pickFolder', id: 'folder' });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'folder'), '/picked/folder');
  });

  test('a BridgeFailure becomes settingError with its message; other failures are generic', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    page.send({ type: 'setSetting', id: 'flag', value: 'not a boolean' });
    page.send({ type: 'setSetting', id: 'ghost', value: 1 });
    await tick(60);
    const errors = page.posts.filter((message) => message.type === 'settingError');
    assert.strictEqual(errors.length, 2);
    assert.ok(errors.every((message) => message.type === 'settingError' && message.message.length > 0));
    assert.ok(errors.some((message) => message.type === 'settingError' && message.id === 'ghost'));
    t.settings.set = async () => {
      throw new Error('disk exploded at C:\\secret\\path');
    };
    page.send({ type: 'setSetting', id: 'flag', value: true });
    await tick(60);
    const last = page.posts[page.posts.length - 1];
    assert.strictEqual(last.type, 'pageError');
    assert.ok(last.type === 'pageError' && !last.message.includes('secret'));
  });

  test('resetSetting and resetAllSettings (cancelled = nothing)', async () => {
    const t = setup({ confirm: false });
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await t.settings.set(a, 'count', 5);
    await t.settings.set(a, 'folder', '/x');
    page.send({ type: 'resetSetting', id: 'count' });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'count'), 1);
    await t.settings.set(a, 'count', 6);
    page.send({ type: 'resetAllSettings' });
    await tick(60);
    assert.strictEqual(t.calls.confirms, 1);
    assert.strictEqual(await t.settings.get(a, 'count'), 6);
    assert.strictEqual(await t.settings.get(a, 'folder'), '/x');
    t.state.confirm = true;
    page.send({ type: 'resetAllSettings' });
    await tick(60);
    assert.strictEqual(await t.settings.get(a, 'count'), 1);
    assert.strictEqual(await t.settings.get(a, 'folder'), '');
  });

  test('Revoke clears the grant and the session deny and reloads a live panel silently', async () => {
    const t = setup();
    const a = makeBoardEntry('a', asks);
    t.registry.put(a);
    t.permissions.answers.prompt = true;
    await t.permissions.service.ensure(a, 'ask');
    assert.strictEqual(t.permissions.service.effective(a).state, 'granted');
    const reloads: string[] = [];
    t.livePanels.register(a, async (mode) => void reloads.push(mode));
    t.permissions.service.onDidChange((change) => {
      if (change.reloadMode) {
        void t.livePanels.reloadWhere(change.matches, change.reloadMode);
      }
    });
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    page.send({ type: 'revokePermissions' });
    await tick(60);
    assert.strictEqual(t.permissions.service.effective(a).state, 'ungranted');
    assert.deepStrictEqual(reloads, ['silent']);
    const state = page.lastState();
    assert.ok(state.kind === 'board' && state.sections);
    assert.strictEqual(state.sections!.permissions.state, 'ungranted');
    assert.strictEqual(t.permissions.prompts.length, 1, 'revoke does not prompt');
  });

  test('Ask again prompts after a session deny; yes stores the grant and reloads, no keeps the deny', async () => {
    const t = setup();
    const a = makeBoardEntry('a', asks);
    t.registry.put(a);
    await t.permissions.service.ensure(a, 'ask');
    assert.strictEqual(t.permissions.service.effective(a).state, 'denied');
    const reloads: string[] = [];
    t.livePanels.register(a, async (mode) => void reloads.push(mode));
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    page.send({ type: 'askAgain' });
    await tick(80);
    assert.strictEqual(t.permissions.prompts.length, 2);
    assert.strictEqual(t.permissions.service.effective(a).state, 'denied');
    assert.deepStrictEqual(reloads, []);
    t.permissions.answers.prompt = true;
    page.send({ type: 'askAgain' });
    await tick(80);
    assert.strictEqual(t.permissions.service.effective(a).state, 'granted');
    assert.deepStrictEqual(reloads, ['silent']);
    const state = page.lastState();
    assert.ok(state.kind === 'board' && state.sections);
    assert.strictEqual(state.sections!.permissions.state, 'granted');
    assert.ok(state.sections!.permissions.canRevoke);
  });

  test('restricted: both buttons are off and the commands do nothing', async () => {
    const t = setup();
    t.permissions.trust.trusted = false;
    t.state.trusted = false;
    const a = makeBoardEntry('a', asks, { source: 'workspace' });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    const state = page.lastState();
    assert.ok(state.kind === 'board' && state.sections);
    assert.ok(!state.sections!.permissions.canRevoke && !state.sections!.permissions.canAskAgain);
    page.send({ type: 'askAgain' });
    page.send({ type: 'revokePermissions' });
    await tick(60);
    assert.strictEqual(t.permissions.prompts.length, 0);
    assert.strictEqual(t.permissions.service.effective(a).state, 'restricted');
  });

  test('host actions are fixed per type and take no argument from the page', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { folder: '/boards/a' });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'revealFolder', path: 'C:\\evil', command: 'x' });
    page.send({ type: 'manageTrust', args: ['evil'] });
    page.send({ type: 'openManifest', uri: 'file:///evil' });
    await tick(60);
    assert.deepStrictEqual(t.calls.commands, [['revealFileInOS', a.folder], ['workbench.trust.manage']]);
    assert.deepStrictEqual(t.calls.manifests, ['/boards/a']);
  });

  test('a settings change for the board refreshes; another board does not', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    const b = makeBoardEntry('b', {}, { settings: declarations });
    t.registry.put(a);
    t.registry.put(b);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    const before = page.posts.length;
    await t.settings.set(b, 'flag', true);
    await tick(60);
    assert.strictEqual(page.posts.length, before);
    await t.settings.set(a, 'folder', '/some/folder');
    await tick(60);
    assert.ok(page.posts.length > before);
  });

  test('a permission change for another board does not refresh', async () => {
    const t = setup();
    const a = makeBoardEntry('a', asks);
    const b = makeBoardEntry('b', asks);
    t.registry.put(a);
    t.registry.put(b);
    await t.controller.open(a);
    t.pages[0].send({ type: 'ready' });
    await tick();
    const before = t.pages[0].posts.length;
    await t.permissions.service.ensure(b, 'ask');
    await tick(60);
    assert.strictEqual(t.pages[0].posts.length, before);
    await t.permissions.service.ensure(a, 'ask');
    await tick(60);
    assert.ok(t.pages[0].posts.length > before);
  });

  test('a registry change with new declarations refreshes; removal gives missing, restore brings it back', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations.slice(0, 1) });
    t.registry.put(a);
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' });
    await tick();
    t.registry.put(makeBoardEntry('a', {}, { settings: declarations }));
    await tick(60);
    let state = page.lastState();
    assert.ok(state.kind === 'board' && state.sections);
    assert.strictEqual(state.sections!.settings.length, 3);
    t.registry.remove(a.key);
    await tick(60);
    assert.strictEqual(page.lastState().kind, 'missing');
    page.send({ type: 'setSetting', id: 'flag', value: true });
    await tick(30);
    t.registry.put(a);
    await tick(60);
    state = page.lastState();
    assert.strictEqual(state.kind, 'board');
  });

  test('an invalid board gets details and no sections', async () => {
    const t = setup();
    const invalid = { ...makeBoardEntry('a'), status: 'invalid' as const, manifest: undefined, error: 'broken' };
    t.registry.put(invalid);
    await t.controller.open(invalid);
    t.pages[0].send({ type: 'ready' });
    await tick();
    const state = t.pages[0].lastState();
    assert.ok(state.kind === 'board');
    assert.strictEqual(state.sections, undefined);
  });

  test('garbage messages are ignored', async () => {
    const t = setup();
    const a = makeBoardEntry('a');
    t.registry.put(a);
    await t.controller.open(a);
    for (const raw of [null, 'x', 5, [], {}, { type: 'drop table' }, { type: 'setSetting', id: '__proto__', value: 1 }]) {
      t.pages[0].send(raw);
    }
    await tick(40);
    assert.strictEqual(t.pages[0].posts.length, 0);
    assert.strictEqual(t.warnings.length, 7);
  });

  test('panel dispose frees the key; controller dispose clears subscriptions', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    await t.controller.open(a);
    t.pages[0].dispose();
    assert.strictEqual(t.controller.size, 0);
    await t.controller.open(a);
    assert.strictEqual(t.pages.length, 2);
    t.pages[1].send({ type: 'ready' });
    await tick();
    const before = t.pages[1].posts.length;
    t.controller.dispose();
    assert.ok(t.pages[1].disposed);
    t.registry.put({ ...a, name: 'Other' });
    await t.settings.set(a, 'flag', true);
    await tick(60);
    assert.strictEqual(t.pages[1].posts.length, before);
  });

  test('a stale render does not overwrite a newer state', async () => {
    const t = setup();
    const a = makeBoardEntry('a', {}, { settings: declarations });
    t.registry.put(a);
    const realList = t.settings.list.bind(t.settings);
    let first = true;
    t.settings.list = async (entry) => {
      if (first) {
        first = false;
        await tick(80);
        return [];
      }
      return realList(entry);
    };
    await t.controller.open(a);
    const page = t.pages[0];
    page.send({ type: 'ready' }); // slow render, stale
    await tick(5);
    page.send({ type: 'ready' }); // fast render, current
    await tick(150);
    const states = page.states();
    assert.strictEqual(states.length, 1);
    const state = states[0];
    assert.ok(state.kind === 'board' && state.sections);
    assert.strictEqual(state.sections!.settings.length, 3);
  });

  test('grant key identity: reload matches by place', () => {
    assert.strictEqual(grantKeyFor(makeBoardEntry('a')), grantKeyFor(makeBoardEntry('a')));
  });
});
