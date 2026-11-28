import * as assert from 'assert';
import * as vscode from 'vscode';
import type { AssociationSettingsStore, ScopedValues } from '../../associations/editorAssociationsSettings';
import {
  ExtensionSettingsController,
  GENERIC_ERROR_MESSAGE,
  type ExtensionSettingsPage,
  type ExtensionSettingsPorts,
} from '../../extensionSettings/extensionSettingsController';
import type { HostMessage } from '../../extensionSettings/pageProtocol';
import type { McpServerStatus } from '../../mcp/mcpStatus';
import type { ClaudeRegistration } from '../../mcp/setup/claudeRegistration';
import { EDITOR_VIEW_TYPE } from '../../host/boardEditorProvider';

class FakePage implements ExtensionSettingsPage {
  readonly posted: HostMessage[] = [];
  reveals = 0;
  disposed = false;
  private readonly messages = new vscode.EventEmitter<unknown>();
  private readonly disposes = new vscode.EventEmitter<void>();
  readonly onMessage = this.messages.event;
  readonly onDispose = this.disposes.event;
  reveal(): void {
    this.reveals++;
  }
  async post(message: HostMessage): Promise<boolean> {
    this.posted.push(message);
    return true;
  }
  dispose(): void {
    this.disposed = true;
    this.disposes.fire();
  }
  send(raw: unknown): void {
    this.messages.fire(raw);
  }
  lastState(): Extract<HostMessage, { type: 'state' }>['state'] {
    const states = this.posted.filter((message): message is Extract<HostMessage, { type: 'state' }> => message.type === 'state');
    return states[states.length - 1].state;
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

function memoryStore(initial: { user?: Record<string, string>; workbench?: Record<string, string> } = {}): AssociationSettingsStore & { updates: unknown[] } {
  const values: Record<string, ScopedValues> = {
    persephoneBoards: { user: initial.user },
    workbench: { user: initial.workbench },
  };
  const updates: unknown[] = [];
  return {
    updates,
    inspect: (section) => values[section],
    update: async (section, target, value) => {
      updates.push([section, target, value]);
      values[section] = { ...values[section], [target]: value };
    },
    hasWorkspace: () => false,
  };
}

function setup(
  options: {
    store?: AssociationSettingsStore & { updates: unknown[] };
    remote?: string;
    picked?: string | undefined;
    failWrite?: boolean;
    setupDone?: boolean;
    claude?: ClaudeRegistration;
    folders?: string[];
  } = {},
) {
  const page = new FakePage();
  let created = 0;
  let mcpEnabled = false;
  let folders = options.folders ?? [];
  let status: McpServerStatus = { state: 'stopped', workspaceFolders: [] };
  const statusEmitter = new vscode.EventEmitter<void>();
  const registryEmitter = new vscode.EventEmitter<void>();
  const settingsEmitter = new vscode.EventEmitter<void>();
  const calls: string[] = [];
  const scheduled: (() => void)[] = [];
  const warnings: string[] = [];
  let bridgeGate: Promise<void> = Promise.resolve();
  const ports: ExtensionSettingsPorts = {
    createPanel: () => {
      created++;
      return page;
    },
    isMcpEnabled: () => mcpEnabled,
    setMcpEnabled: async (enabled) => {
      if (options.failWrite) {
        throw new Error('write failed');
      }
      calls.push(`mcp:${enabled}`);
      mcpEnabled = enabled;
    },
    readBoardFolders: () => folders,
    writeBoardFolders: async (value) => {
      calls.push(`folders:${JSON.stringify(value)}`);
      folders = value ?? [];
    },
    pickFolder: async () => {
      calls.push('pick');
      return 'picked' in options ? options.picked : '/data/boards';
    },
    homeDir: () => '/home/me',
    remoteName: () => options.remote,
    bridge: async () => {
      await bridgeGate;
      return { path: '/b/bridge.js', installed: true };
    },
    readClaude: async () => {
      calls.push('claude');
      return options.claude ?? { state: 'notRegistered' };
    },
    runSetup: async (id) => {
      calls.push(`setup:${id}`);
      return options.setupDone ?? true;
    },
    openVsCodeSettings: async () => {
      calls.push('openSettings');
    },
    onDidChangeSettings: (listener) => settingsEmitter.event(listener),
    schedule: (callback) => {
      scheduled.push(callback);
      return { dispose: () => undefined };
    },
  };
  const store = options.store ?? memoryStore();
  const controller = new ExtensionSettingsController({
    registry: { list: () => [{ id: 'a/todo', name: 'Todo' }] as never, onDidChange: registryEmitter.event },
    mcp: { status: () => status, onDidChangeStatus: statusEmitter.event },
    associationStore: store,
    ports,
    log: { warn: (message) => warnings.push(message) },
  });
  return {
    controller,
    page,
    calls,
    scheduled,
    warnings,
    store,
    created: () => created,
    setStatus: (next: McpServerStatus) => {
      status = next;
      statusEmitter.fire();
    },
    fireSettings: () => settingsEmitter.fire(),
    holdBridge: () => {
      let release!: () => void;
      bridgeGate = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
  };
}

suite('ExtensionSettingsController', () => {
  test('one panel only: a second open reveals it; closing allows a new one', () => {
    const { controller, page, created } = setup();
    controller.open();
    controller.open();
    assert.strictEqual(created(), 1);
    assert.strictEqual(page.reveals, 1);
    page.dispose();
    assert.strictEqual(controller.isOpen, false);
    controller.open();
    assert.strictEqual(created(), 2);
  });

  test('ready reads the Claude registration and renders', async () => {
    const { controller, page, calls } = setup({ claude: { state: 'registered' } });
    controller.open();
    page.send({ type: 'ready' });
    await tick();
    assert.deepStrictEqual(calls, ['claude']);
    assert.strictEqual(page.lastState().mcp.claudeState, 'registered');
  });

  test('the toggle writes the setting and the page follows', async () => {
    const { controller, page, calls } = setup();
    controller.open();
    page.send({ type: 'setMcpEnabled', enabled: true });
    await tick();
    assert.deepStrictEqual(calls, ['mcp:true']);
    assert.strictEqual(page.lastState().mcp.enabled, true);
  });

  test('a status event, a settings event and a registry change re-render', async () => {
    const { controller, page, setStatus, fireSettings } = setup();
    controller.open();
    setStatus({ state: 'running', port: 5555, workspaceFolders: ['/w'] });
    await tick();
    assert.strictEqual(page.lastState().mcp.statusText, 'Running on 127.0.0.1:5555');
    const before = page.posted.length;
    fireSettings();
    await tick();
    assert.strictEqual(page.posted.length, before + 1);
  });

  test('a stale render is dropped: only the latest posts', async () => {
    const { controller, page, setStatus, holdBridge } = setup();
    controller.open();
    const release = holdBridge();
    setStatus({ state: 'starting', workspaceFolders: [] });
    setStatus({ state: 'running', port: 7, workspaceFolders: [] });
    release();
    await tick();
    assert.strictEqual(page.posted.length, 1);
    assert.strictEqual(page.lastState().mcp.statusState, 'running');
  });

  test('an invalid message is ignored and logged', async () => {
    const { controller, page, calls, warnings } = setup();
    controller.open();
    page.send({ type: 'removeBoardFolder', value: 5 });
    page.send('nonsense');
    await tick();
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(page.posted.length, 0);
    assert.strictEqual(warnings.length, 2);
  });

  test('add folder writes the list; a cancelled picker writes nothing; a duplicate writes nothing', async () => {
    const added = setup();
    added.controller.open();
    added.page.send({ type: 'addBoardFolder' });
    await tick();
    assert.deepStrictEqual(added.calls, ['pick', 'folders:["/data/boards"]']);
    assert.deepStrictEqual(added.page.lastState().boardFolders, ['/data/boards']);

    const cancelled = setup({ picked: undefined });
    cancelled.controller.open();
    cancelled.page.send({ type: 'addBoardFolder' });
    await tick();
    assert.deepStrictEqual(cancelled.calls, ['pick']);

    const duplicate = setup({ folders: ['/data/boards'] });
    duplicate.controller.open();
    duplicate.page.send({ type: 'addBoardFolder' });
    await tick();
    assert.deepStrictEqual(duplicate.calls, ['pick']);
  });

  test('remove folder writes the rest, or undefined for the last one; an unknown value writes nothing', async () => {
    const { controller, page, calls } = setup({ folders: ['/a', '/b'] });
    controller.open();
    page.send({ type: 'removeBoardFolder', value: '/a' });
    await tick();
    page.send({ type: 'removeBoardFolder', value: '/b' });
    await tick();
    page.send({ type: 'removeBoardFolder', value: '/zzz' });
    await tick();
    assert.deepStrictEqual(calls, ['folders:["/b"]', 'folders:undefined']);
  });

  test('remove association goes through the shared store rules, only for a listed association', async () => {
    const store = memoryStore({ user: { '*.todo': 'a/todo' }, workbench: { '*.todo': EDITOR_VIEW_TYPE } });
    const { controller, page } = setup({ store });
    controller.open();
    page.send({ type: 'ready' });
    await tick();
    assert.strictEqual(page.lastState().associations[0].boardName, 'Todo');
    page.send({ type: 'removeAssociation', mask: '*.other', target: 'user' });
    await tick();
    assert.strictEqual(store.updates.length, 0);
    page.send({ type: 'removeAssociation', mask: '*.todo', target: 'user' });
    await tick();
    assert.deepStrictEqual(store.updates, [
      ['persephoneBoards', 'user', undefined],
      ['workbench', 'user', undefined],
    ]);
    assert.deepStrictEqual(page.lastState().associations, []);
  });

  test('each setup button calls the matching action; the terminal one re-checks later', async () => {
    const { controller, page, calls, scheduled } = setup();
    controller.open();
    for (const type of ['setupClaudeCode', 'copyClaudeCommand', 'copyCodexConfig', 'copyJson']) {
      page.send({ type });
      await tick();
    }
    assert.deepStrictEqual(calls, ['setup:claudeTerminal', 'setup:claudeCopy', 'setup:codexCopy', 'setup:jsonCopy']);
    assert.strictEqual(scheduled.length, 1);
    scheduled[0]();
    await tick();
    assert.strictEqual(calls[calls.length - 1], 'claude');
  });

  test('setup is ignored in a remote window; a refused setup schedules no re-check', async () => {
    const remote = setup({ remote: 'ssh-remote' });
    remote.controller.open();
    remote.page.send({ type: 'setupClaudeCode' });
    await tick();
    assert.deepStrictEqual(remote.calls, []);
    const refused = setup({ setupDone: false });
    refused.controller.open();
    refused.page.send({ type: 'setupClaudeCode' });
    await tick();
    assert.strictEqual(refused.scheduled.length, 0);
  });

  test('recheck and open settings run their actions', async () => {
    const { controller, page, calls } = setup();
    controller.open();
    page.send({ type: 'recheckClaude' });
    await tick();
    page.send({ type: 'openVsCodeSettings' });
    await tick();
    assert.deepStrictEqual(calls, ['claude', 'openSettings']);
  });

  test('a failing action posts a generic pageError and logs the detail', async () => {
    const { controller, page, warnings } = setup({ failWrite: true });
    controller.open();
    page.send({ type: 'setMcpEnabled', enabled: true });
    await tick();
    const last = page.posted[page.posted.length - 1];
    assert.deepStrictEqual(last, { type: 'pageError', message: GENERIC_ERROR_MESSAGE });
    assert.ok(warnings.some((warning) => warning.includes('write failed')));
    assert.ok(!JSON.stringify(page.posted).includes('write failed'));
  });
});
