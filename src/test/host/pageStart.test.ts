// The page-start signal survives the removal of the old board global: `hello` still reaches the host once per page load
// and drops the previous page's watches (the jobs and requests are covered by persephoneJobs.integration.test.ts and
// fetchSession.test.ts).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { FakeBridgeWebview } from '../helpers/fakeBridgeWebview';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { makeBoardEntry } from '../helpers/testPermissions';

const log = { info: () => undefined, warn: () => undefined };

suite('page start (hello)', () => {
  test('a hello after a page reload disposes the watches of the old page', async () => {
    const grant = new MutableGrant('full');
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions: grant.permissions,
    };
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-start-'));
    const disposed: string[] = [];
    const watcherSource = {
      watch: (watched: string) => ({ dispose: () => void disposed.push(watched) }),
    };
    const webview = new FakeBridgeWebview();
    const disposable = attachBoardBridge({ webview } as never, makeBoardEntry('b', { fileSystem: 'full' }, { folder: fs.realpathSync.native(folder) }), { kind: 'tab' }, services, log, {
      files: { watcherSource },
    });
    try {
      const reply = await webview.call(PERSEPHONE_METHODS.watch, { watchId: 1, path: fs.realpathSync.native(folder), options: { recursive: false } });
      assert.strictEqual(reply.error, undefined, reply.error?.message);
      assert.deepStrictEqual(disposed, []);
      assert.deepStrictEqual((await webview.call('hello', {})).result, {});
      assert.strictEqual(disposed.length, 1, 'the old page watch is gone after hello');
    } finally {
      disposable.dispose();
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
