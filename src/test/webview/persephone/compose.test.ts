import * as assert from 'assert';
import { PERSEPHONE_BRIDGE_VERSION } from '../../../bridge/persephoneVersion';
import { FRAGMENTS, createPersephoneApi } from '../../../webview/persephone/composePersephone';
import { makeDeps } from './helpers';

/** Sections 2.1 and 2.2 of doc/persephone-subset.md: exactly these top-level members belong to US-039 and US-040. */
const OWN_KEYS = [
  'aiVision', 'call', 'clipboard', 'execute', 'executeNode', 'fetch', 'getBoardBusy', 'getFileAccess', 'getFilePath', 'getJobs', 'getTheme', 'getTokens', 'host', 'i18n', 'listFolder', 'locale', 'notify', 'onThemeChange', 'openContent', 'openFileDialog',
  'openFolderDialog', 'openRawLink', 'page', 'pageState', 'readFile', 'rememberFile', 'rememberFolder', 'saveFileDialog', 'setBoardBusy', 'setStatusText', 'settings', 'statusBar', 'storage', 'theme', 'tokens', 'toolbar',
  'trashFile', 'var', 'version', 'view', 'watch', 'writeFile',
];

suite('createPersephoneApi', () => {
  test('own keys are exactly the section 2.1 members', () => {
    const api = createPersephoneApi(makeDeps().deps);
    assert.deepStrictEqual(Object.keys(api).sort(), OWN_KEYS);
  });

  test('sub-members: no var.show, no clipboard.writeImage; none of the absent list', () => {
    const api = createPersephoneApi(makeDeps().deps) as Record<string, Record<string, unknown> | undefined>;
    assert.deepStrictEqual(Object.keys(api.var ?? {}).sort(), ['delete', 'get', 'keys', 'list', 'set']);
    assert.deepStrictEqual(Object.keys(api.clipboard ?? {}), ['writeText']);
    assert.deepStrictEqual(Object.keys(api.storage ?? {}).sort(), ['delete', 'get', 'keys', 'set']);
    assert.deepStrictEqual(Object.keys(api.pageState ?? {}).sort(), ['get', 'remove', 'set']);
    assert.deepStrictEqual(Object.keys(api.settings ?? {}).sort(), ['get', 'onChange']);
    assert.deepStrictEqual(Object.keys(api.i18n ?? {}).sort(), ['has', 't']);
    for (const absent of ['state', 'themes', 'navigation', 'setSecondaryViews', 'service', 'onSaveRequest', 'onDiscardRequest', 'setWorking', 'getFolderPath', 'getSourceUrl', 'source', 'content']) {
      assert.strictEqual((api as Record<string, unknown>)[absent], undefined, absent);
    }
  });

  test('toolbar, statusBar and setStatusText are provided (US-059) with exactly Persephone members', () => {
    const api = createPersephoneApi(makeDeps().deps) as Record<string, Record<string, unknown>>;
    assert.deepStrictEqual(Object.keys(api.toolbar).sort(), ['onAction', 'set', 'setText', 'update']);
    assert.deepStrictEqual(Object.keys(api.statusBar).sort(), ['onAction', 'set', 'update']);
    assert.strictEqual(typeof (api as unknown as Record<string, unknown>).setStatusText, 'function');
  });

  test('host and page hold only the supported members', () => {
    const api = createPersephoneApi(makeDeps().deps) as Record<string, Record<string, unknown>>;
    assert.deepStrictEqual(Object.keys(api.host).sort(), ['getContent', 'getLanguage', 'onContentChange', 'save', 'setContent']);
    assert.strictEqual(api.host.streamUrl, undefined);
    assert.deepStrictEqual(Object.keys(api.page).sort(), ['onVisibilityChange', 'visible']);
    for (const absent of ['setModified', 'onSaveRequest', 'onDiscardRequest', 'setMuted', 'onMuteToggle']) {
      assert.strictEqual(api.page[absent], undefined, absent);
    }
  });

  test('version and view are the compiled-in constants; the api is a plain, non-frozen object', () => {
    const api = createPersephoneApi(makeDeps().deps) as { version: string; view: string };
    assert.strictEqual(api.version, PERSEPHONE_BRIDGE_VERSION);
    assert.strictEqual(api.view, 'main');
    assert.ok(!Object.isFrozen(api) && !Object.isSealed(api));
    assert.strictEqual(Object.getPrototypeOf(api), Object.prototype);
  });

  test('theme stays a getter on the composed object', () => {
    const api = createPersephoneApi(makeDeps().deps);
    assert.ok(Object.getOwnPropertyDescriptor(api, 'theme')?.get);
  });

  test('a second fragment claiming a key throws', () => {
    const { deps } = makeDeps();
    assert.throws(
      () => createPersephoneApi(deps, [...FRAGMENTS, () => ({ api: { notify: () => undefined } })]),
      { message: 'Duplicate board API member notify.' },
    );
  });
});
