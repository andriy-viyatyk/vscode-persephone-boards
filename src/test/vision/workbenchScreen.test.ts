import * as assert from 'assert';
import { CdpClosedError, CdpTimeoutError } from '../../vision/cdpClient';
import { ScreenError } from '../../vision/screenCdp';
import { createWorkbenchScreen, type ScreenConnection } from '../../vision/workbenchScreen';
import type { AxNode } from '../../vision/workbenchOutline';
import { FakeCdp, pngBytes } from './fakeCdp';

const TOKEN = 'f'.repeat(64);
const connection: ScreenConnection = { browserWsUrl: 'ws://127.0.0.1:9555/devtools/browser/abc-def', token: TOKEN, cdpPort: 9555, inspectPort: 9556 };
const metrics = { width: 1440, height: 902, dpr: 1.25 };

function tree(): AxNode[] {
  return [
    { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'T' }, childIds: ['2', '3'], backendDOMNodeId: 1 },
    { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'Allow' }, childIds: [], backendDOMNodeId: 11, properties: [{ name: 'focusable', value: { value: true } }] },
    { nodeId: '3', parentId: '1', role: { value: 'button' }, name: { value: 'Deny' }, childIds: [], backendDOMNodeId: 12, properties: [{ name: 'focusable', value: { value: true } }] },
  ];
}

interface Harness {
  state: string;
  hasConnection: boolean;
  launch: string | undefined;
  cdps: FakeCdp[];
  connectError: Error | undefined;
  delays: number[];
  /** Customizes each new FakeCdp (e.g. to delay a handler). */
  tweak?: (cdp: FakeCdp) => void;
}

function setup(): { screen: ReturnType<typeof createWorkbenchScreen>; harness: Harness } {
  const harness: Harness = { state: 'running', hasConnection: true, launch: '1@a', cdps: [], connectError: undefined, delays: [] };
  const screen = createWorkbenchScreen({
    connection: () => (harness.hasConnection ? connection : undefined),
    state: () => harness.state,
    launchId: () => harness.launch,
    connect: async () => {
      if (harness.connectError) {
        throw harness.connectError;
      }
      const cdp = new FakeCdp()
        .on('Target.getTargets', () => ({ targetInfos: [{ targetId: 'workbench', type: 'page', url: 'vscode-file://vscode-app/x/workbench.html', title: 'W' }] }))
        .onTarget('workbench', 'Runtime.evaluate', (params) => ({ result: { value: String(params?.expression).includes('document.title') ? 'T' : metrics } }))
        .onTarget('workbench', 'Page.captureScreenshot', () => ({ data: pngBytes(1440, 902, 500).toString('base64') }))
        .onTarget('workbench', 'Accessibility.enable', () => ({}))
        .onTarget('workbench', 'Accessibility.disable', () => ({}))
        .onTarget('workbench', 'Accessibility.getFullAXTree', () => ({ nodes: tree() }))
        .onTarget('workbench', 'DOM.scrollIntoViewIfNeeded', () => ({}))
        .onTarget('workbench', 'DOM.getContentQuads', () => ({ quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }))
        .onTarget('workbench', 'Input.dispatchMouseEvent', () => ({}))
        .onTarget('workbench', 'Input.dispatchKeyEvent', () => ({}))
        .onTarget('workbench', 'Input.insertText', () => ({}));
      harness.tweak?.(cdp);
      harness.cdps.push(cdp);
      return cdp;
    },
    delay: async (ms) => {
      harness.delays.push(ms);
    },
  });
  return { screen, harness };
}

const shot = { format: 'png' as const, maxEdge: 1568 };

suite('workbenchScreen', () => {
  test('every operation refuses when the test instance is not running, each state with its own message', async () => {
    const { screen, harness } = setup();
    const expectations: Record<string, RegExp> = {
      stopped: /not running \(state stopped\)\. Start it with testInstance\.start\(\)/,
      starting: /still starting/,
      exited: /was closed.*testInstance\.status/,
      crashed: /crashed.*testInstance\.status/,
      stopping: /not running \(state stopping\)/,
    };
    for (const [state, pattern] of Object.entries(expectations)) {
      harness.state = state;
      await assert.rejects(screen.screenshot(shot), pattern, state);
      await assert.rejects(screen.outline({ maxLength: 5000, maxDepth: 5 }), pattern, state);
      await assert.rejects(screen.click({ x: 1, y: 1 }), pattern, state);
      await assert.rejects(screen.type({ text: 'a', submit: false }), pattern, state);
      await assert.rejects(screen.press('Enter'), pattern, state);
    }
    harness.state = 'running';
    harness.hasConnection = false;
    await assert.rejects(screen.screenshot(shot), /not running/);
    assert.strictEqual(harness.cdps.length, 0, 'nothing connected');
  });

  test('a window screenshot reports CSS size, scale 1, origin 0,0 and the dpr; everything is closed afterwards', async () => {
    const { screen, harness } = setup();
    const result = await screen.screenshot(shot);
    assert.deepStrictEqual([result.captured, result.width, result.height, result.outScale, result.origin, result.cssSize, result.devicePixelRatio], ['window', 1440, 902, 1, { x: 0, y: 0 }, { width: 1440, height: 902 }, 1.25]);
    const cdp = harness.cdps[0];
    assert.strictEqual(cdp.closed, true);
    assert.deepStrictEqual(cdp.detached, ['workbench']);
  });

  test('a rect capture has that origin; a page capture without a webview target is a clear error', async () => {
    const { screen, harness } = setup();
    const rect = await screen.screenshot({ ...shot, rect: { x: 100, y: 50, width: 400, height: 300 } });
    assert.deepStrictEqual([rect.captured, rect.origin, rect.cssSize], ['rect', { x: 100, y: 50 }, { width: 400, height: 300 }]);
    harness.tweak = (cdp) => cdp.on('Target.getTargets', () => ({ targetInfos: [{ targetId: 'workbench', type: 'page', url: 'x/workbench.html', title: '' }] }));
    await assert.rejects(screen.screenshot({ ...shot, page: { id: 'p2', marker: 'aaaaaaaaaaaaaaaa' } }), (error: unknown) => error instanceof ScreenError && error.code === 'page-not-found' && /page p2/.test(error.message));
  });

  test('a hidden page is reported, not raised, and its pixels are never captured', async () => {
    const { screen, harness } = setup();
    const uuid = '11111111-1111-4111-8111-111111111111';
    harness.tweak = (cdp) => {
      cdp.on('Target.getTargets', () => ({
        targetInfos: [
          { targetId: 'workbench', type: 'page', url: 'x/workbench.html', title: '' },
          { targetId: 'wv', type: 'iframe', url: `vscode-webview://a/index.html?id=${uuid}&parentId=` },
        ],
      }));
      cdp.onTarget('wv', 'Runtime.evaluate', () => ({ result: { value: 'aaaaaaaaaaaaaaaa' } }));
      cdp.onTarget('workbench', 'Runtime.evaluate', () => ({
        result: { value: { found: true, visibility: 'hidden', rect: { x: 10, y: 10, width: 500, height: 400 }, viewport: { width: 1440, height: 902 }, dpr: 1.25 } },
      }));
    };
    await assert.rejects(screen.screenshot({ ...shot, page: { id: 'p2', marker: 'aaaaaaaaaaaaaaaa' } }), (error: unknown) => error instanceof ScreenError && error.code === 'page-hidden' && /Page p2 is in a hidden tab or view/.test(error.message) && /open\(\)/.test(error.message));
    assert.strictEqual(harness.cdps[0].callsOf('Page.captureScreenshot').length, 0);
  });

  test('outline fills the ref table; click by ref uses it; unknown refs say which outline is current', async () => {
    const { screen } = setup();
    await assert.rejects(screen.click({ ref: 'w1' }), /no outline has been taken in this test window yet/);
    const outline = await screen.outline({ maxLength: 5000, maxDepth: 5 });
    assert.deepStrictEqual([outline.number, outline.refs], [1, 2]);
    assert.deepStrictEqual(screen.refInfo('w2'), { role: 'button', name: 'Deny' });
    assert.strictEqual(screen.refInfo('w3'), undefined);
    const clicked = await screen.click({ ref: 'w1' });
    assert.deepStrictEqual([clicked.ref, clicked.role, clicked.name, clicked.x, clicked.y], ['w1', 'button', 'Allow', 5, 5]);
    await assert.rejects(screen.click({ ref: 'w9' }), (error: unknown) => error instanceof ScreenError && error.code === 'unknown-ref' && /outline is #1 \(w1-w2\)/.test(error.message));
    assert.strictEqual((await screen.outline({ maxLength: 5000, maxDepth: 5 })).number, 2);
  });

  test('click by coordinates validates against the viewport and settles after input', async () => {
    const { screen, harness } = setup();
    await assert.rejects(screen.click({ x: 5000, y: 5 }), /1440x902/);
    assert.deepStrictEqual(harness.delays, []);
    const result = await screen.click({ x: 100, y: 200 });
    assert.deepStrictEqual([result.x, result.y], [100, 200]);
    await screen.type({ text: 'abc', submit: true });
    await screen.press('Ctrl+B');
    assert.deepStrictEqual(harness.delays, [150, 150, 150]);
  });

  test('type and press report what was done and never echo the text', async () => {
    const { screen } = setup();
    assert.deepStrictEqual(await screen.type({ text: 'top secret words', submit: false }), { typed: 16, submit: false });
    assert.deepStrictEqual(await screen.press('shift+ctrl+p'), { pressed: 'Ctrl+Shift+P' });
    await assert.rejects(screen.press('Banana'), /Unknown key/);
  });

  test('the ref table is cleared by a new launch', async () => {
    const { screen, harness } = setup();
    await screen.outline({ maxLength: 5000, maxDepth: 5 });
    assert.ok(screen.refInfo('w1'));
    harness.launch = '2@b';
    assert.strictEqual(screen.refInfo('w1'), undefined);
    await assert.rejects(screen.click({ ref: 'w1' }), /no outline has been taken/);
    assert.strictEqual((await screen.outline({ maxLength: 5000, maxDepth: 5 })).number, 1);
  });

  test('operations run one at a time in call order', async () => {
    const { screen, harness } = setup();
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.tweak = (cdp) => {
      cdp.onTarget('workbench', 'Accessibility.getFullAXTree', async () => {
        order.push('outline-start');
        await gate;
        order.push('outline-end');
        return { nodes: tree() };
      });
      cdp.onTarget('workbench', 'Input.dispatchMouseEvent', () => {
        order.push('mouse');
        return {};
      });
    };
    const first = screen.outline({ maxLength: 5000, maxDepth: 5 });
    const second = screen.click({ x: 10, y: 10 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepStrictEqual(order, ['outline-start'], 'the click waits for the outline');
    release();
    await Promise.all([first, second]);
    assert.deepStrictEqual(order.slice(0, 3), ['outline-start', 'outline-end', 'mouse']);
    assert.strictEqual(harness.cdps.length, 2);
  });

  test('a failed operation does not block the next one', async () => {
    const { screen, harness } = setup();
    let first = true;
    harness.tweak = (cdp) =>
      cdp.onTarget('workbench', 'Page.captureScreenshot', () => {
        if (first) {
          first = false;
          throw new Error('the first capture fails');
        }
        return { data: pngBytes(1440, 902, 500).toString('base64') };
      });
    const bad = screen.screenshot(shot);
    const good = screen.screenshot(shot);
    await assert.rejects(bad);
    assert.strictEqual((await good).width, 1440);
  });

  test('timeouts, closed connections, no workbench and connect failures map to clear messages; the connection is always closed', async () => {
    const { screen, harness } = setup();
    harness.tweak = (cdp) => cdp.onTarget('workbench', 'Page.captureScreenshot', () => {
      throw new CdpTimeoutError('Page.captureScreenshot', 10000);
    });
    await assert.rejects(screen.screenshot(shot), (error: unknown) => error instanceof ScreenError && error.code === 'timeout' && /did not answer in time.*minimized.*testInstance\.status/.test(error.message));
    assert.strictEqual(harness.cdps[0].closed, true);
    harness.tweak = (cdp) => cdp.onTarget('workbench', 'Page.captureScreenshot', () => {
      throw new CdpClosedError();
    });
    await assert.rejects(screen.screenshot(shot), (error: unknown) => error instanceof ScreenError && error.code === 'closed');
    harness.tweak = (cdp) => cdp.on('Target.getTargets', () => ({ targetInfos: [] }));
    await assert.rejects(screen.screenshot(shot), (error: unknown) => error instanceof ScreenError && error.code === 'no-workbench');
    assert.ok(harness.cdps.every((cdp) => cdp.closed));
    harness.tweak = undefined;
    harness.connectError = new CdpTimeoutError(`connect to ${connection.browserWsUrl}`, 10000);
    await assert.rejects(screen.screenshot(shot), (error: unknown) => error instanceof ScreenError && error.code === 'timeout');
  });

  test('the launch token, the websocket url and the ports never appear in an error', async () => {
    const { screen, harness } = setup();
    const messages: string[] = [];
    const collect = async (work: Promise<unknown>): Promise<void> => {
      try {
        await work;
      } catch (error) {
        messages.push(error instanceof Error ? error.message : String(error));
      }
    };
    harness.connectError = new Error(`connect ECONNREFUSED 127.0.0.1:9555 while talking to ${connection.browserWsUrl} with ${TOKEN}`);
    await collect(screen.screenshot(shot));
    harness.connectError = undefined;
    harness.tweak = (cdp) => cdp.onTarget('workbench', 'Page.captureScreenshot', () => {
      throw new Error(`failed at ws://127.0.0.1:9556 / ${connection.browserWsUrl} token ${TOKEN} 127.0.0.1:9555`);
    });
    await collect(screen.screenshot(shot));
    assert.strictEqual(messages.length, 2);
    for (const message of messages) {
      assert.ok(!message.includes(TOKEN) && !message.includes(connection.browserWsUrl) && !message.includes('9555') && !message.includes('9556'), message);
    }
    const ok = await screen.screenshot({ ...shot, format: 'png' }).catch(() => undefined);
    assert.strictEqual(ok, undefined);
    harness.tweak = undefined;
    const result = await screen.screenshot(shot);
    assert.ok(!JSON.stringify({ ...result, bytes: undefined }).includes(TOKEN));
  });
});
