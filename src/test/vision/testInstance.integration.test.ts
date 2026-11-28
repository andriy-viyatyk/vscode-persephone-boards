/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Opt-in real launch (`npm run test:launch`, PBOARDS_LAUNCH_TEST=1): starts an isolated VS Code from inside the
// test host, checks it through the real CDP client, stops it and checks nothing is left. Not part of `npm test`.
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CdpClient } from '../../vision/cdpClient';
import { buildForwardExpression, createForwardClient, ForwardError } from '../../vision/forwardClient';
import { createInspectorEvaluator } from '../../vision/inspectorEvaluator';
import { findWorkbenchPage, listTargets, parseDevToolsActivePort } from '../../vision/cdpTargets';
import { portInUse } from '../../vision/localPort';
import { createNodeLauncherDeps } from '../../vision/nodeLauncherDeps';
import { isProcessAlive } from '../../vision/processControl';
import { TestInstanceLauncher } from '../../vision/testInstanceLauncher';
import { createScreenNode, type ScreenNode } from '../../agent/nodes/screenNode';
import type { TestInstancePort } from '../../agent/nodes/testInstanceNode';
import { FORWARDED_CONTENT_NOTICE } from '../../agent/pageContent';
import { createVsCodeScreenPort } from '../../agent/vscode/screenPort';
import { imageSize } from '../../vision/screenshotCapture';
import type { ForwardClient } from '../../vision/forwardClient';
import { decodePng } from './pngPixels';

const enabled =
  process.env.PBOARDS_LAUNCH_TEST === '1' && !(process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const fixture = path.join(repoRoot, 'test-fixtures', 'ws-open');

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

suite('test instance (real launch)', function () {
  this.timeout(120_000);
  let profileRoot: string;
  let launcher: TestInstanceLauncher;

  suiteSetup(function () {
    if (!enabled) {
      this.skip();
    }
    profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-launch-'));
    launcher = new TestInstanceLauncher(createNodeLauncherDeps({ execPath: process.execPath, extensionPath: repoRoot, profileRoot, log: () => undefined }));
  });

  teardown(async () => {
    await launcher?.stop();
  });

  suiteTeardown(async () => {
    await launcher?.stop();
    if (profileRoot) {
      // The profile is kept by design; this temp one is removed best effort (a log file can stay locked for a while).
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          fs.rmSync(profileRoot, { recursive: true, force: true });
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }
  });

  test('start, inspect through CDP, stop, start again on the same profile', async () => {
    const first = await launcher.start({ folder: fixture });
    assert.strictEqual(first.state, 'running');
    const pid = first.pid!;
    assert.notStrictEqual(pid, process.pid, 'a new process, not a hand-off to this window');
    assert.ok(isProcessAlive(pid));
    const cdpPort = first.cdpPort!;
    const inspectPort = first.inspectPort!;

    const portFile = parseDevToolsActivePort(fs.readFileSync(path.join(profileRoot, 'user', 'DevToolsActivePort'), 'utf8'));
    assert.strictEqual(portFile?.port, cdpPort);
    assert.ok(fs.existsSync(path.join(profileRoot, 'instance.lock')));

    const version = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()) as { webSocketDebuggerUrl?: string };
    assert.ok(version.webSocketDebuggerUrl?.startsWith(`ws://127.0.0.1:${cdpPort}/devtools/browser/`));

    const page = findWorkbenchPage(await listTargets(cdpPort));
    assert.ok(page?.webSocketDebuggerUrl, 'the workbench.html page target');
    const client = await CdpClient.connect(page.webSocketDebuggerUrl);
    try {
      const dom = (await client.send('Runtime.evaluate', { expression: "!!document.querySelector('.monaco-workbench')", returnByValue: true })) as { result: { value: unknown } };
      assert.strictEqual(dom.result.value, true);
      const title = (await client.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })) as { result: { value: unknown } };
      assert.strictEqual(typeof title.result.value, 'string');
    } finally {
      client.close();
    }
    assert.ok((await listTargets(inspectPort)).some((target) => target.type === 'node'), 'the extension host inspector target');
    assert.ok(launcher.connection()?.token);

    assert.deepStrictEqual(await launcher.stop(), { wasRunning: true, pid });
    assert.ok(await waitUntil(() => !isProcessAlive(pid), 15_000), 'the process is gone');
    assert.ok(await waitUntil(async () => !(await portInUse(cdpPort)), 10_000), 'the CDP port is closed');
    assert.ok(await waitUntil(async () => !(await portInUse(inspectPort)), 10_000), 'the inspector port is closed');
    assert.ok(!fs.existsSync(path.join(profileRoot, 'instance.lock')));
    assert.strictEqual(launcher.connection(), undefined);

    const second = await launcher.start({ folder: fixture });
    assert.strictEqual(second.state, 'running');
    assert.notStrictEqual(second.pid, pid);
    assert.deepStrictEqual(await launcher.stop(), { wasRunning: true, pid: second.pid });
    assert.ok(await waitUntil(() => !isProcessAlive(second.pid!), 15_000), 'the second process is gone');
  });

  test('forwarded calls: classify, a read, a refused mutation, a wrong token, no token in any string, not-running after stop', async () => {
    const started = await launcher.start({ folder: fixture });
    assert.strictEqual(started.state, 'running');
    const evaluator = createInspectorEvaluator();
    const client = createForwardClient({
      connection: () => {
        const connection = launcher.connection();
        return connection ? { inspectPort: connection.inspectPort, token: connection.token } : undefined;
      },
      state: () => launcher.snapshot().state,
      evaluator,
    });
    const token = launcher.connection()!.token;
    const strings: string[] = [];

    assert.strictEqual(await client.classify({ path: '' }), 'read');
    assert.strictEqual(await client.classify({ path: 'commands.execute', args: ['workbench.action.files.newUntitledFile'] }), 'method');
    const info = await client.invoke({ path: 'workspace.info', expect: 'read', timeoutMs: 20_000 });
    assert.strictEqual(info.isError, false);
    assert.ok(info.blocks.length > 0);
    strings.push(...info.blocks);
    const list = await client.invoke({ path: 'boards.list()', expect: 'read', timeoutMs: 20_000 });
    assert.strictEqual(list.isError, false);
    strings.push(...list.blocks);

    // a mutating path sent with expect "read" is refused by the hook and has no effect
    const refused = await client.invoke({ path: 'commands.execute', args: ['workbench.action.files.newUntitledFile'], expect: 'read', timeoutMs: 20_000 });
    assert.strictEqual(refused.isError, true);
    assert.ok(refused.blocks.join('').includes('no longer one'), refused.blocks.join(''));
    strings.push(...refused.blocks);

    // a wrong token, built by hand through the evaluator, is rejected without any detail
    const wrong = await evaluator.evaluate(
      launcher.connection()!.inspectPort,
      buildForwardExpression({ v: 1, token: 'e'.repeat(64), op: 'classify', path: '' }),
      { timeoutMs: 10_000 },
    );
    assert.ok('value' in wrong);
    assert.deepStrictEqual(JSON.parse(String(wrong.value)), { v: 1, ok: false, code: 'bad-token' });
    strings.push(String(wrong.value));

    assert.ok(strings.every((text) => !text.includes(token)), 'the token is in no returned string');

    await launcher.stop();
    await assert.rejects(client.classify({ path: '' }), (error: unknown) => error instanceof ForwardError && error.code === 'not-running');
  });
});

const screenFixture = path.join(repoRoot, 'test-fixtures', 'ws-screen');

suite('screen (real launch)', function () {
  this.timeout(120_000);
  let profileRoot: string;
  let launcher: TestInstanceLauncher;
  let node: ScreenNode;
  let forward: ForwardClient;

  async function inWorkbench<T>(expression: string): Promise<T> {
    const cdpPort = launcher.connection()!.cdpPort;
    const page = findWorkbenchPage(await listTargets(cdpPort));
    const client = await CdpClient.connect(page!.webSocketDebuggerUrl!);
    try {
      const answer = (await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T } };
      return answer.result.value;
    } finally {
      client.close();
    }
  }

  async function forwardJson(innerPath: string, expect: 'read' | 'mutation'): Promise<any> {
    const outcome = await forward.invoke({ path: innerPath, expect, timeoutMs: 30_000 });
    assert.strictEqual(outcome.isError, false, outcome.blocks.join('\n'));
    return JSON.parse(outcome.blocks[0]);
  }

  const sidebarWidth = (): Promise<number> => inWorkbench<number>("document.querySelector('.part.sidebar')?.getBoundingClientRect().width ?? 0");
  const quickInputVisible = (): Promise<boolean> =>
    inWorkbench<boolean>("(() => { const w = document.querySelector('.quick-input-widget'); return !!w && getComputedStyle(w).display !== 'none'; })()");

  suiteSetup(async function () {
    if (!enabled) {
      this.skip();
    }
    profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-screen-'));
    launcher = new TestInstanceLauncher(createNodeLauncherDeps({ execPath: process.execPath, extensionPath: repoRoot, profileRoot, log: () => undefined }));
    forward = createForwardClient({
      connection: () => {
        const connection = launcher.connection();
        return connection ? { inspectPort: connection.inspectPort, token: connection.token } : undefined;
      },
      state: () => launcher.snapshot().state,
      evaluator: createInspectorEvaluator(),
    });
    // Only `forwardInvoke` is used by the screen port; the rest of the test-instance port is not needed here.
    const testInstance = { forwardInvoke: (request: Parameters<ForwardClient['invoke']>[0]) => forward.invoke(request) } as unknown as TestInstancePort;
    node = createScreenNode({ port: createVsCodeScreenPort({ launcher, testInstance }) });
    const started = await launcher.start({ folder: screenFixture });
    assert.strictEqual(started.state, 'running');
  });

  suiteTeardown(async () => {
    await launcher?.stop();
    if (profileRoot) {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          fs.rmSync(profileRoot, { recursive: true, force: true });
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }
  });

  test('snapshot, window screenshot and rect: outline text, PNG size equals the CSS viewport, a rect has its size', async () => {
    const snapshot = (await node.snapshot()) as any;
    assert.strictEqual(snapshot.untrusted, FORWARDED_CONTENT_NOTICE);
    if (process.platform !== 'darwin') {
      assert.ok(snapshot.outline.includes('menubar'), snapshot.outline);
    }
    assert.ok(/- tab /.test(snapshot.outline), snapshot.outline);
    assert.ok(snapshot.refs > 0);

    const viewport = await inWorkbench<{ w: number; h: number; dpr: number }>('({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio })');
    const shot = (await node.screenshot()) as any;
    const bytes = Buffer.from(shot.data, 'base64');
    assert.deepStrictEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.deepStrictEqual(imageSize(bytes), { width: shot.width, height: shot.height });
    assert.deepStrictEqual([shot.captured, shot.origin, shot.devicePixelRatio], ['window', { x: 0, y: 0 }, viewport.dpr]);
    if (Math.max(viewport.w, viewport.h) <= 1568) {
      assert.deepStrictEqual([shot.scale, shot.width, shot.height], [1, viewport.w, viewport.h], 'CSS resolution whatever the display scale');
    } else {
      assert.ok(shot.scale < 1 && Math.abs(shot.width - Math.ceil(viewport.w * shot.scale)) <= 1);
    }
    const rect = (await node.screenshot({ rect: { x: 10, y: 20, width: 200, height: 100 } })) as any;
    assert.deepStrictEqual([rect.captured, rect.width, rect.height, rect.origin, rect.scale], ['rect', 200, 100, { x: 10, y: 20 }, 1]);
    const jpeg = (await node.screenshot({ format: 'jpeg', quality: 60, maxEdge: 600 })) as any;
    assert.strictEqual(jpeg.mimeType, 'image/jpeg');
    assert.ok(Math.max(jpeg.width, jpeg.height) <= 601);
  });

  test('input: click by ref and Ctrl+B toggle the side bar; F1, type and Escape drive the Command Palette', async () => {
    assert.ok((await sidebarWidth()) > 0, 'the side bar starts visible');
    // VS Code re-renders the layout controls when the side bar toggles, so the ref is looked up again each time.
    const toggleRef = async (): Promise<string> => {
      const outline = ((await node.snapshot()) as any).outline as string;
      const line = outline.split('\n').find((candidate) => /Toggle Primary Side Bar/.test(candidate));
      assert.ok(line, `no Toggle Primary Side Bar element in the outline:\n${outline}`);
      const found = /\[(w\d+)\]/.exec(line)?.[1];
      assert.ok(found, line);
      return found;
    };
    await node.click(await toggleRef());
    assert.ok(await waitUntil(async () => (await sidebarWidth()) === 0, 5000), 'the click hid the side bar');
    await node.click(await toggleRef());
    assert.ok(await waitUntil(async () => (await sidebarWidth()) > 0, 5000), 'the second click restored it');

    await node.press('Ctrl+B');
    assert.ok(await waitUntil(async () => (await sidebarWidth()) === 0, 5000), 'Ctrl+B hid the side bar');
    await node.press('Ctrl+B');
    assert.ok(await waitUntil(async () => (await sidebarWidth()) > 0, 5000), 'Ctrl+B restored it');

    await node.press('F1');
    assert.ok(await waitUntil(quickInputVisible, 5000), 'F1 opened the Command Palette');
    await node.type('Boards: Open');
    assert.ok(
      await waitUntil(async () => (await inWorkbench<string>("document.querySelector('.quick-input-box input')?.value ?? ''")).includes('Boards: Open'), 5000),
      'the typed text is in the input',
    );
    await node.press('Escape');
    assert.ok(await waitUntil(async () => !(await quickInputVisible()), 5000), 'Escape closed it');
    await assert.rejects(node.click({ x: 100000, y: 5 }), /outside the test window/);
    await assert.rejects(node.click('w99999'), /Unknown ref/);
  });

  test('page screenshot: exactly the page, the swatch is where it should be; a hidden page is refused without wrong pixels', async () => {
    await forwardJson('boards["swatch-board"].open()', 'mutation');
    let first = '';
    assert.ok(
      await waitUntil(async () => {
        const pages = await forwardJson('boards.pages', 'read');
        const swatch = pages.items.find((item: { board: string }) => item.board === 'Swatch Board');
        if (!swatch) {
          return false;
        }
        const frame = await forwardJson(`boards.pages["${swatch.id}"].frame`, 'read');
        first = swatch.id;
        return frame.loaded === true && typeof frame.marker === 'string';
      }, 30_000),
      'the swatch page loaded',
    );
    const cssRect = await inWorkbench<{ x: number; y: number; w: number; h: number }>(
      "(() => { const f = [...document.querySelectorAll('iframe.webview')].find((e) => getComputedStyle(e).visibility === 'visible'); const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()",
    );
    const shot = (await node.screenshot({ page: first })) as any;
    assert.deepStrictEqual([shot.captured, shot.page, shot.board], ['page', first, 'Swatch Board']);
    assert.ok(Math.abs(shot.origin.x - cssRect.x) <= 1 && Math.abs(shot.origin.y - cssRect.y) <= 1, `${JSON.stringify(shot.origin)} vs ${JSON.stringify(cssRect)}`);
    assert.ok(Math.abs(shot.cssSize.width - cssRect.w) <= 1 && Math.abs(shot.cssSize.height - cssRect.h) <= 1);
    assert.ok(Math.abs(shot.width - Math.ceil(shot.cssSize.width * shot.scale)) <= 1);
    const page = decodePng(Buffer.from(shot.data, 'base64'));
    const at = (cssX: number, cssY: number): number[] => page.pixelAt(Math.round(cssX * shot.scale), Math.round(cssY * shot.scale));
    const swatch = at(100, 100);
    const background = at(5, 5);
    assert.notDeepStrictEqual(swatch, background, 'the swatch differs from the page background');
    assert.deepStrictEqual(at(60, 80), swatch, 'the block is solid');
    assert.deepStrictEqual(at(150, 130), swatch, 'the block is solid');
    // the same place, captured at window level, has the same colour
    const window20 = decodePng(Buffer.from(((await node.screenshot({ rect: { x: shot.origin.x + 90, y: shot.origin.y + 90, width: 20, height: 20 } })) as any).data, 'base64'));
    assert.deepStrictEqual(window20.pixelAt(10, 10), swatch);

    await forwardJson('boards["second-board"].open()', 'mutation');
    let second = '';
    assert.ok(
      await waitUntil(async () => {
        const pages = await forwardJson('boards.pages', 'read');
        const found = pages.items.find((item: { board: string }) => item.board === 'Second Board');
        if (!found) {
          return false;
        }
        const frame = await forwardJson(`boards.pages["${found.id}"].frame`, 'read');
        second = found.id;
        return frame.loaded === true && typeof frame.marker === 'string';
      }, 30_000),
      'the second page loaded',
    );
    await assert.rejects(node.screenshot({ page: first }), /hidden tab or view/);
    const other = (await node.screenshot({ page: second })) as any;
    assert.strictEqual(other.page, second);
    const otherPixels = decodePng(Buffer.from(other.data, 'base64'));
    assert.notDeepStrictEqual(otherPixels.pixelAt(Math.round(100 * other.scale), Math.round(100 * other.scale)), swatch, 'the other board has no swatch');
    await assert.rejects(node.screenshot({ page: 'p9999' }), /p9999/);
  });

  test('after stop every operation says not running', async () => {
    await launcher.stop();
    for (const run of [() => node.screenshot(), () => node.snapshot(), () => node.click({ x: 1, y: 1 }), () => node.type('a'), () => node.press('Enter')]) {
      await assert.rejects(run(), /not running/);
    }
  });
});
