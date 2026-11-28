import * as assert from 'assert';
import { locatePageFrame, webviewUuid } from '../../vision/webviewLocator';
import { FakeCdp } from './fakeCdp';

const UUID_TAB = '11111111-1111-4111-8111-111111111111';
const UUID_HIDDEN = '22222222-2222-4222-8222-222222222222';
const UUID_SIDEBAR = '33333333-3333-4333-8333-333333333333';
const viewport = { width: 1440, height: 902 };

function webviewTarget(targetId: string, uuid: string, extra = ''): { targetId: string; type: string; url: string } {
  return { targetId, type: 'iframe', url: `vscode-webview://abc/index.html?id=${uuid}&parentId=${extra}` };
}

interface Element {
  found: boolean;
  visibility?: string;
  rect?: { x: number; y: number; width: number; height: number };
}

function build(elements: Record<string, Element>, markers: Record<string, string | null | Error>): FakeCdp {
  const cdp = new FakeCdp();
  cdp.on('Target.getTargets', () => ({
    targetInfos: [
      webviewTarget('t-tab', UUID_TAB),
      webviewTarget('t-hidden', UUID_HIDDEN),
      webviewTarget('t-side', UUID_SIDEBAR),
      { targetId: 't-other', type: 'iframe', url: 'https://example.com/?id=' + UUID_TAB },
      { targetId: 't-worker', type: 'worker', url: `vscode-webview://abc/index.html?id=${UUID_TAB}` },
      { targetId: 't-odd', type: 'iframe', url: 'vscode-webview://abc/index.html?id=not%20a%20uuid' },
    ],
  }));
  for (const [targetId, marker] of Object.entries(markers)) {
    cdp.onTarget(targetId, 'Runtime.evaluate', () => {
      if (marker instanceof Error) {
        throw marker;
      }
      return { result: { value: marker } };
    });
  }
  cdp.onTarget('workbench', 'Runtime.evaluate', (params) => {
    const expression = String(params?.expression);
    const uuid = [UUID_TAB, UUID_HIDDEN, UUID_SIDEBAR].find((candidate) => expression.includes(JSON.stringify(candidate)));
    return { result: { value: { ...(uuid ? (elements[uuid] ?? { found: false }) : { found: false }), viewport, dpr: 1.25 } } };
  });
  return cdp;
}

async function locate(cdp: FakeCdp, marker: string): ReturnType<typeof locatePageFrame> {
  const workbench = await cdp.attach('workbench');
  return locatePageFrame(cdp, workbench, marker);
}

const visibleTab: Element = { found: true, visibility: 'visible', rect: { x: 353.4, y: 68, width: 1082.2, height: 801 } };

suite('locatePageFrame', () => {
  test('the marker picks the right webview and the rect is rounded', async () => {
    const cdp = build(
      { [UUID_TAB]: visibleTab, [UUID_SIDEBAR]: { found: true, visibility: 'visible', rect: { x: 49, y: 491, width: 297, height: 373 } } },
      { 't-tab': 'aaaaaaaaaaaaaaaa', 't-hidden': 'bbbbbbbbbbbbbbbb', 't-side': 'cccccccccccccccc' },
    );
    const tab = await locate(cdp, 'aaaaaaaaaaaaaaaa');
    assert.deepStrictEqual(tab, { status: 'ok', rect: { x: 353, y: 68, width: 1082, height: 801 }, viewport, dpr: 1.25, partlyOffscreen: false });
    const side = await locate(cdp, 'cccccccccccccccc');
    assert.strictEqual(side.status === 'ok' && side.rect.x, 49);
    // only webview iframes were attached: not the foreign iframe, the worker or the odd uuid
    assert.deepStrictEqual([...new Set(cdp.attached)].filter((id) => id.startsWith('t-')).sort(), ['t-hidden', 't-side', 't-tab']);
  });

  test('a hidden webview has its visible sibling\'s rect but is reported hidden (the measured trap)', async () => {
    const cdp = build(
      { [UUID_TAB]: visibleTab, [UUID_HIDDEN]: { found: true, visibility: 'hidden', rect: visibleTab.rect } },
      { 't-tab': 'aaaaaaaaaaaaaaaa', 't-hidden': 'bbbbbbbbbbbbbbbb', 't-side': 'cccccccccccccccc' },
    );
    assert.deepStrictEqual(await locate(cdp, 'bbbbbbbbbbbbbbbb'), { status: 'hidden', viewport, dpr: 1.25 });
    assert.strictEqual((await locate(cdp, 'aaaaaaaaaaaaaaaa')).status, 'ok');
  });

  test('no matching marker, a missing element, a throwing target and null markers', async () => {
    const cdp = build({ [UUID_TAB]: { found: false } }, { 't-tab': 'aaaaaaaaaaaaaaaa', 't-hidden': new Error('target crashed'), 't-side': null });
    assert.deepStrictEqual(await locate(cdp, 'zzzzzzzzzzzzzzzz'), { status: 'not-found', reason: 'no-webview-target' });
    assert.deepStrictEqual(await locate(cdp, 'aaaaaaaaaaaaaaaa'), { status: 'not-found', reason: 'no-element' });
  });

  test('a partly offscreen webview reports the visible intersection; zero size and offscreen are hidden', async () => {
    const cdp = build(
      {
        [UUID_TAB]: { found: true, visibility: 'visible', rect: { x: 1000, y: 800, width: 800, height: 400 } },
        [UUID_HIDDEN]: { found: true, visibility: 'visible', rect: { x: 0, y: 0, width: 0, height: 0 } },
        [UUID_SIDEBAR]: { found: true, visibility: 'visible', rect: { x: 2000, y: 0, width: 100, height: 100 } },
      },
      { 't-tab': 'aaaaaaaaaaaaaaaa', 't-hidden': 'bbbbbbbbbbbbbbbb', 't-side': 'cccccccccccccccc' },
    );
    assert.deepStrictEqual(await locate(cdp, 'aaaaaaaaaaaaaaaa'), {
      status: 'ok',
      rect: { x: 1000, y: 800, width: 440, height: 102 },
      viewport,
      dpr: 1.25,
      partlyOffscreen: true,
    });
    assert.strictEqual((await locate(cdp, 'bbbbbbbbbbbbbbbb')).status, 'hidden');
    assert.strictEqual((await locate(cdp, 'cccccccccccccccc')).status, 'hidden');
  });

  test('every attached session is detached, also when a target throws', async () => {
    const cdp = build({ [UUID_TAB]: visibleTab }, { 't-tab': 'aaaaaaaaaaaaaaaa', 't-hidden': new Error('x'), 't-side': 'cccccccccccccccc' });
    await locate(cdp, 'aaaaaaaaaaaaaaaa');
    const targets = cdp.attached.filter((id) => id.startsWith('t-')).sort();
    assert.deepStrictEqual(cdp.detached.filter((id) => id.startsWith('t-')).sort(), targets);
  });
});

suite('webviewUuid', () => {
  test('accepts a uuid id and rejects anything else', () => {
    assert.strictEqual(webviewUuid(`vscode-webview://x/index.html?id=${UUID_TAB}&parentId=`), UUID_TAB);
    assert.strictEqual(webviewUuid('vscode-webview://x/index.html?id=a%22%29%3Balert%281%29'), undefined);
    assert.strictEqual(webviewUuid('vscode-webview://x/index.html'), undefined);
    assert.strictEqual(webviewUuid(`https://x/index.html?id=${UUID_TAB}`), undefined);
    assert.strictEqual(webviewUuid('vscode-webview://'), undefined);
  });
});
