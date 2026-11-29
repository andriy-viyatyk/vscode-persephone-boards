import * as assert from 'assert';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import { createPageCommands } from '../../webview/pageCommands';
import { createShotCommand } from '../../webview/pageShot';
import { RefTable } from '../../webview/pageTargets';
import { createShotLoader, type ShotLoader } from '../../webview/shotLoader';
import type { RasterApi, RasterRequest, RenderedImage } from '../../webview/shotRasterApi';
import { el, setup, type FakeEnv } from './fakeDom';

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : `other:${String(error)}`;
  }
  return undefined;
}

class FakeRasterizer implements RasterApi {
  requests: RasterRequest[] = [];
  /** Original nodes the fake "clones", in tree order (pre-order filter, post-order clone hook). */
  walk: unknown[] = [];
  clones: { style: Record<string, string>; getPropertyValue(name: string): string; setProperty(name: string, value: string): void }[] = [];
  gate: Promise<void> | undefined;
  /** Initial style of a clone by upper case tag name. */
  initialStyle: Record<string, Record<string, string>> = {};
  size = { png: 1000, jpeg: 300 };
  async render(request: RasterRequest): Promise<RenderedImage> {
    this.requests.push(request);
    if (this.gate) {
      await this.gate;
    }
    const visit = (node: { nodeType: number; childNodes: ArrayLike<never> }): void => {
      if (!request.filter(node)) {
        return;
      }
      for (let index = 0; index < node.childNodes.length; index++) {
        visit(node.childNodes[index]);
      }
      if (node.nodeType === 1) {
        const style: Record<string, string> = { ...(this.initialStyle[(node as { tagName?: string }).tagName ?? ''] ?? {}) };
        const clone = {
          style,
          tagName: (node as { tagName?: string }).tagName,
          textContent: '',
          setAttribute: () => undefined,
          removeAttribute: () => undefined,
          getPropertyValue: (name: string) => style[name] ?? '',
          setProperty: (name: string, value: string) => {
            style[name] = value;
          },
        };
        this.clones.push(clone);
        request.onCloneEachNode({ ...clone, style: { getPropertyValue: clone.getPropertyValue, setProperty: clone.setProperty } });
      }
    };
    for (const node of this.walk) {
      visit(node as { nodeType: number; childNodes: ArrayLike<never> });
    }
    return {
      width: Math.ceil(request.width * request.scale),
      height: Math.ceil(request.height * request.scale),
      encode: async (format) => ({ byteLength: this.size[format], base64: format === 'png' ? 'UE5H' : 'SlBH' }),
    };
  }
}

function loaderOf(api: RasterApi): ShotLoader {
  return { load: async () => api };
}

function command(env: FakeEnv, api: RasterApi) {
  return createShotCommand(env, new RefTable(), loaderOf(api));
}

suite('pageShot', () => {
  test('a hidden page gives not-visible and never loads the rasterizer', async () => {
    const { env } = setup(el('p', {}, ['x']));
    env.bodyRect = { width: 0, height: 0 };
    let loaded = 0;
    const shot = createShotCommand(env, new RefTable(), { load: async () => ((loaded++, new FakeRasterizer())) });
    assert.strictEqual(await codeOf(shot.run({ format: 'png', maxEdge: 1568 })), 'not-visible');
    assert.strictEqual(loaded, 0);
  });

  test('a loader failure is shot-unavailable', async () => {
    const { env } = setup(el('p'));
    const shot = createShotCommand(env, new RefTable(), {
      load: () => Promise.reject(new PageCommandError('shot-unavailable', 'no script')),
    });
    assert.strictEqual(await codeOf(shot.run({ format: 'png', maxEdge: 1568 })), 'shot-unavailable');
  });

  test('viewport answer: region, scale, sizes, mime and the read-only guarantee', async () => {
    const { env, body } = setup(el('p', {}, ['hello']));
    env.pageLayout = { scrollX: 0, scrollY: 0, innerWidth: 3136, innerHeight: 1000, scrollWidth: 3136, scrollHeight: 1000, devicePixelRatio: 2 };
    env.backgrounds.set(body, 'rgb(30, 30, 30)');
    const api = new FakeRasterizer();
    api.walk = [env.root];
    const answer = await command(env, api).run({ format: 'png', maxEdge: 1568 });
    assert.strictEqual(answer.captured, 'viewport');
    assert.strictEqual(answer.scale, 0.5);
    assert.strictEqual(answer.width, 1568);
    assert.strictEqual(answer.height, 500);
    assert.deepStrictEqual(answer.cssSize, { width: 3136, height: 1000 });
    assert.strictEqual(answer.devicePixelRatio, 2);
    assert.strictEqual(answer.mimeType, 'image/png');
    assert.strictEqual(answer.data, 'UE5H');
    assert.strictEqual(api.requests[0].backgroundColor, 'rgb(30, 30, 30)');
    assert.strictEqual(api.requests[0].root, env.root);
    assert.deepStrictEqual(env.calls, [], 'no focus, no scrollIntoView');
    assert.deepStrictEqual(env.events, [], 'no events');
  });

  test('a scrolled document: the rasterizer shifts children of <html>; viewport keeps it for body, fullPage undoes it', async () => {
    // The real rasterizer (restoreScrollPosition) moves every child of the scrolled <html> by the scroll offset.
    // Viewport: body keeps that shift, a fixed descendant is counter-shifted. fullPage: every child of <html> is counter-shifted.
    const { env, body } = setup(el('div', {}, ['bar']));
    body.parentNode = env.root;
    env.pageLayout = { scrollX: 5, scrollY: 400, innerWidth: 800, innerHeight: 600, scrollWidth: 800, scrollHeight: 3000, devicePixelRatio: 1 };
    const api = new FakeRasterizer();
    api.initialStyle = { DIV: { position: 'fixed' } };
    api.walk = [body];
    await command(env, api).run({ format: 'png', maxEdge: 1568 });
    assert.deepStrictEqual(
      api.clones.map((clone) => clone.style.translate),
      ['5px 400px', undefined],
    );
    const full = new FakeRasterizer();
    full.initialStyle = { DIV: { position: 'fixed' } };
    full.walk = [body];
    await command(env, full).run({ format: 'png', maxEdge: 1568, fullPage: true });
    assert.deepStrictEqual(
      full.clones.map((clone) => clone.style.translate),
      [undefined, '5px 400px'],
    );
    const flat = setup(el('div'));
    flat.env.pageLayout = { ...flat.env.pageLayout };
    const unscrolled = new FakeRasterizer();
    unscrolled.walk = [flat.body];
    await command(flat.env, unscrolled).run({ format: 'png', maxEdge: 1568 });
    assert.ok(unscrolled.clones.every((clone) => clone.style.translate === undefined), 'nothing is shifted at scroll 0');
  });

  test('target: bounds in page coordinates, only that subtree, ref and selector', async () => {
    const box = el('div', { id: 'box' }, ['inner']);
    const { env } = setup(box);
    env.pageLayout = { scrollX: 0, scrollY: 50, innerWidth: 800, innerHeight: 600, scrollWidth: 800, scrollHeight: 900, devicePixelRatio: 1 };
    env.bounds.set(box, { x: 10, y: 20, width: 300, height: 80 });
    const api = new FakeRasterizer();
    const answer = await command(env, api).run({ target: '#box', format: 'png', maxEdge: 1568 });
    assert.strictEqual(answer.captured, 'element');
    assert.deepStrictEqual(answer.region, { x: 10, y: 70, width: 300, height: 80 });
    assert.strictEqual(api.requests[0].root, box);
    assert.strictEqual(api.requests[0].width, 300);
  });

  test('target errors: not-found, invalid selector, no-snapshot ref, zero size', async () => {
    const box = el('div', { id: 'box' });
    const { env } = setup(box);
    const shot = command(env, new FakeRasterizer());
    assert.strictEqual(await codeOf(shot.run({ target: '#nope', format: 'png', maxEdge: 1568 })), 'not-found');
    assert.strictEqual(await codeOf(shot.run({ target: '!!', format: 'png', maxEdge: 1568 })), 'invalid-selector');
    assert.strictEqual(await codeOf(shot.run({ target: 'e1', format: 'png', maxEdge: 1568 })), 'no-snapshot');
    env.bounds.set(box, { x: 0, y: 0, width: 0, height: 0 });
    assert.strictEqual(await codeOf(shot.run({ target: '#box', format: 'png', maxEdge: 1568 })), 'not-visible');
  });

  test('fullPage renders the scroll area; iframes are dropped and noted', async () => {
    const frame = el('iframe');
    const { env } = setup(frame, el('p', {}, ['x']));
    env.pageLayout = { scrollX: 0, scrollY: 0, innerWidth: 800, innerHeight: 600, scrollWidth: 800, scrollHeight: 1800, devicePixelRatio: 1 };
    const api = new FakeRasterizer();
    api.walk = [env.documentBody()];
    const answer = await command(env, api).run({ fullPage: true, format: 'png', maxEdge: 1568 });
    assert.strictEqual(answer.captured, 'fullPage');
    assert.deepStrictEqual(answer.region, { x: 0, y: 0, width: 800, height: 1800 });
    assert.ok(answer.notes.some((note) => note.includes('1 iframe not drawn')));
    assert.strictEqual(api.clones.length, 2, 'the iframe was filtered out: body and p remain');
  });

  test("the rasterizer's own sandbox iframe (not in the page before the render) is dropped without a note", async () => {
    const { env } = setup(el('p', {}, ['x']));
    const api = new FakeRasterizer();
    api.walk = [env.documentBody(), el('iframe', { id: '__SANDBOX__x' })];
    const answer = await command(env, api).run({ format: 'png', maxEdge: 1568 });
    assert.ok(!answer.notes.some((note) => note.includes('iframe')), 'no iframe note');
    assert.strictEqual(api.clones.length, 2, 'body and p cloned; the sandbox iframe filtered out');
  });

  test('a PNG over the soft limit comes back as a JPEG with a note', async () => {
    const { env } = setup(el('p'));
    const api = new FakeRasterizer();
    api.size = { png: 3 * 1024 * 1024, jpeg: 400_000 };
    const answer = await command(env, api).run({ format: 'png', maxEdge: 1568 });
    assert.strictEqual(answer.format, 'jpeg');
    assert.strictEqual(answer.mimeType, 'image/jpeg');
    assert.strictEqual(answer.quality, 85);
    assert.ok(answer.notes.some((note) => note.includes('JPEG')));
  });

  test('a render failure is shot-failed', async () => {
    const { env } = setup(el('p'));
    const shot = command(env, {
      render: () => Promise.reject(new Error('Tainted canvases may not be exported.')),
    });
    const error = await shot.run({ format: 'png', maxEdge: 1568 }).catch((reason: unknown) => reason);
    assert.ok(error instanceof PageCommandError);
    assert.strictEqual(error.code, 'shot-failed');
    assert.ok(error.message.includes('Tainted'));
  });

  test('a concurrent second call gets busy; the page is free again afterwards', async () => {
    const { env } = setup(el('p'));
    const api = new FakeRasterizer();
    let release: () => void = () => undefined;
    api.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const shot = command(env, api);
    const first = shot.run({ format: 'png', maxEdge: 1568 });
    assert.strictEqual(await codeOf(shot.run({ format: 'png', maxEdge: 1568 })), 'busy');
    release();
    await first;
    api.gate = undefined;
    assert.strictEqual(await codeOf(shot.run({ format: 'png', maxEdge: 1568 })), undefined);
  });

  test('the command is registered, validates its arguments and shares the RefTable', async () => {
    const { env } = setup(el('button', {}, ['Go']));
    const api = new FakeRasterizer();
    const commands = createPageCommands(env, { shotLoader: loaderOf(api) });
    assert.strictEqual(await codeOf(Promise.resolve().then(() => commands.handlers.screenshot({ maxEdge: 10 }))), 'invalid-params');
    assert.strictEqual(await codeOf(Promise.resolve().then(() => commands.handlers.screenshot({ target: '#a', fullPage: true }))), 'invalid-params');
    assert.strictEqual(await codeOf(commands.handlers.screenshot({ target: 'e1' }) as Promise<unknown>), 'no-snapshot');
    commands.handlers.snapshot({});
    const answer = (await commands.handlers.screenshot({ target: 'e1' })) as { captured: string };
    assert.strictEqual(answer.captured, 'element');
  });
});

suite('shotLoader', () => {
  const API: RasterApi = { render: () => Promise.reject(new Error('unused')) };

  test('hands the API to a one-shot global from the script URL hash and removes the global', async () => {
    const { env } = setup();
    env.loadHandler = (url, _onError, fake) => {
      const name = new URL(url).hash.slice(1);
      (fake.globals.get(name) as (api: RasterApi) => void)(API);
    };
    const loader = createShotLoader(env, 'https://host.invalid/dist/webview/bootstrap.js');
    assert.strictEqual(await loader.load(), API);
    assert.strictEqual(env.loadedScripts.length, 1);
    assert.ok(env.loadedScripts[0].startsWith('https://host.invalid/dist/webview/shot-rasterizer.js#__shot_'));
    assert.strictEqual(env.globals.size, 0, 'no global stays behind');
    assert.strictEqual(await loader.load(), API);
    assert.strictEqual(env.loadedScripts.length, 1, 'memoised: one load');
  });

  test('a script error is shot-unavailable and the next call retries', async () => {
    const { env } = setup();
    let fail = true;
    env.loadHandler = (url, onError, fake) => {
      if (fail) {
        onError();
      } else {
        (fake.globals.get(new URL(url).hash.slice(1)) as (api: RasterApi) => void)(API);
      }
    };
    const loader = createShotLoader(env, 'https://host.invalid/dist/webview/bootstrap.js');
    assert.strictEqual(await codeOf(loader.load()), 'shot-unavailable');
    assert.strictEqual(env.globals.size, 0);
    fail = false;
    assert.strictEqual(await loader.load(), API);
    assert.strictEqual(env.loadedScripts.length, 2);
  });

  test('a script that never answers times out after 5 s', async () => {
    const { env } = setup();
    const loader = createShotLoader(env, 'https://host.invalid/dist/webview/bootstrap.js');
    const pending = codeOf(loader.load());
    env.timers.advance(5000);
    assert.strictEqual(await pending, 'shot-unavailable');
    assert.strictEqual(env.globals.size, 0);
  });

  test('without a bootstrap URL it is unavailable', async () => {
    const { env } = setup();
    assert.strictEqual(await codeOf(createShotLoader(env, undefined).load()), 'shot-unavailable');
    assert.strictEqual(env.loadedScripts.length, 0);
  });
});
