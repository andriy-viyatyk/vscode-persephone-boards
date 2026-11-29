// `window.persephone` in a real BoardHost and webview: the fixture board reports what it sees through
// `persephone.storage.set('__report', ...)` into a store the test reads (the pattern of boardBridge.integration.test.ts).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PERSEPHONE_BRIDGE_VERSION } from '../../bridge/persephoneVersion';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import { createPersephoneBootFragment } from '../../host/persephoneBootFragment';
import { P_COLORS, P_TOKENS } from '../../theme/pThemeContract';
import { BoardVarsStore, type SecretsPort } from '../../vars/boardVarsStore';
import { normalizeCssColor } from '../../webview/persephone/themeColor';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };

class MemorySecrets implements SecretsPort {
  readonly data = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }
  async store(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 20000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out waiting for the board');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

suite('window.persephone core in a real webview', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  const secrets = new MemorySecrets();
  const notices: string[] = [];
  const clipboard: string[] = [];
  const bootWarnings: string[] = [];

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-persephone-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'persephone-core')], globalDir), log);
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const permissions = createTestPermissions().service;
    const services: BridgeServices = {
      state: store,
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions,
      persephone: {
        vars: new BoardVarsStore(secrets),
        clipboard: { writeText: async (text) => void clipboard.push(text) },
        window: { info: (message) => void notices.push(message), warning: (message) => void notices.push(message), error: (message) => void notices.push(message) },
      },
    };
    // The test instance speaks English; force German so the `lang/de.json` pack is exercised.
    const bootFragment = createPersephoneBootFragment({ language: () => 'de', themeKind: () => 'dark', log: { warn: (message) => void bootWarnings.push(message) } });
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        themeKind: () => 'dark',
        headFragments: async (entry) => [await bootFragment(entry)],
        attach: (panel, entry, hostContext) => attachBoardBridge(panel, entry, hostContext, services, log),
      },
      false,
    );
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  test('the shim composes, every member answers, and the legacy global does not exist', async () => {
    const entry = registry.list().find((candidate) => candidate.name === 'Fixture Persephone Core');
    assert.ok(entry);
    await host.open(entry);
    const report = (await waitFor(async () => {
      const found = await store.get(entry.id, '__report');
      return found.found ? found.value : undefined;
    })) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

    assert.strictEqual(report.failure, undefined, String(report.failure));
    assert.strictEqual(report.type, 'object');
    assert.deepStrictEqual(report.keys, [
      'aiVision', 'call', 'clipboard', 'execute', 'executeNode', 'fetch', 'getBoardBusy', 'getFileAccess', 'getFilePath', 'getJobs', 'getTheme', 'getTokens', 'host', 'i18n', 'listFolder', 'locale', 'notify', 'onThemeChange', 'openContent', 'openFileDialog',
      'openFolderDialog', 'openRawLink', 'page', 'pageState', 'readFile', 'rememberFile', 'rememberFolder', 'saveFileDialog', 'setBoardBusy', 'setStatusText', 'settings', 'statusBar', 'storage', 'theme', 'tokens', 'toolbar',
      'trashFile', 'var', 'version', 'view', 'watch', 'writeFile',
    ]);
    assert.strictEqual(report.legacyGlobal, 'undefined', 'the removed legacy global is gone');
    assert.strictEqual(report.frozen, false);
    assert.strictEqual(report.version, PERSEPHONE_BRIDGE_VERSION);
    assert.strictEqual(report.view, 'main');
    assert.strictEqual(report.locale, 'de');
    assert.strictEqual(report.localeFrozen, true);

    assert.deepStrictEqual(report.i18n, {
      hello: 'Hallo Ann',
      one: '1 Element',
      many: '2 Elemente',
      fallback: 'only in English',
      missing: 'nope',
      has: true,
      hasMissing: false,
    });

    assert.strictEqual(report.theme.sameObject, true);
    assert.strictEqual(report.theme.varCount, 37);
    assert.deepStrictEqual(report.theme.graphKeys, ['bg', 'borderDefault', 'borderHighlight', 'borderSelected', 'borderSpecial', 'groupBorder', 'labelBg', 'labelText', 'linkDefault', 'linkSelected', 'nodeDefault', 'nodeHighlight', 'nodeSelected', 'nodeSpecial']);
    assert.strictEqual(report.theme.shapesOk, true, 'every colour is #rrggbb or rgba(r, g, b, a)');
    assert.strictEqual(report.theme.isDark, 'boolean');
    assert.strictEqual(report.theme.replayed, true, 'onThemeChange replays inside the call');
    assert.strictEqual(normalizeCssColor(report.theme.bodyBg), report.theme.pBg, 'the parse-time --p-bg paints the body with the colour getTheme() reports');
    assert.ok(P_COLORS.length === 37);

    assert.deepStrictEqual(report.tokens, { space: P_TOKENS['--p-space-md'], count: 32, frozen: true, backingFrozen: false });

    assert.strictEqual(report.notify, 'ok');
    assert.strictEqual(report.clipboardBad, 'clipboard.writeText needs a string.');
    assert.strictEqual(report.clipboardBadCode, 'undefined');
    assert.deepStrictEqual(clipboard, ['copied text']);
    await waitFor(async () => (notices.length > 0 ? true : undefined));
    assert.deepStrictEqual(notices, ['hello from the board'], 'the empty-message notify was dropped');

    assert.strictEqual(report.pageState, 'page-value');
    assert.strictEqual(report.pageStateMissing, 'undefined');
    assert.strictEqual(report.pageStateBad, 'TypeError');
    assert.strictEqual(report.setting, 'fast');
    assert.strictEqual(report.settingBad, 'Unknown or malformed board setting "nope".');

    assert.deepStrictEqual(report.var, { get: 'abc', prod: 'prod-abc', missing: 'undefined', list: ['token'], keys: ['token'], afterDelete: 'undefined' });
    assert.ok([...secrets.data.keys()].every((key) => key === 'persephoneBoards.vars.test/Fixture Persephone Core'), 'one secret per board namespace');

    assert.deepStrictEqual(report.storage, { value: { a: [1, null] }, keys: ['plain'] });
    assert.strictEqual(report.storageBad, 'Invalid board storage value: numbers must be finite.');

    assert.deepStrictEqual(report.absent, ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
    assert.strictEqual(report.varShow, 'undefined');
    assert.strictEqual(report.writeImage, 'undefined');
    assert.deepStrictEqual(bootWarnings.filter((warning) => /de\.json|en\.json/.test(warning)), []);
    host.get(entry.key)?.dispose();
  });
});
