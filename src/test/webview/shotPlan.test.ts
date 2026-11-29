import * as assert from 'assert';
import { SHOT_HARD_LIMIT_BYTES, SHOT_MAX_FULL_PAGE_EDGE, SHOT_SOFT_LIMIT_BYTES } from '../../debug/pageShotProtocol';
import type { PageLayout } from '../../webview/pageDom';
import type { RenderedImage } from '../../webview/shotRasterApi';
import { encodeWithLadder, isTransparentColor, outScaleFor, planShot } from '../../webview/shotPlan';

const layout = (extra: Partial<PageLayout> = {}): PageLayout => ({ scrollX: 0, scrollY: 0, innerWidth: 800, innerHeight: 600, scrollWidth: 800, scrollHeight: 2000, devicePixelRatio: 2, ...extra });

suite('shotPlan', () => {
  test('viewport region starts at the scroll offset; no upscaling', () => {
    const plan = planShot({ mode: 'viewport', layout: layout({ scrollX: 10, scrollY: 300 }), maxEdge: 1568 });
    assert.deepStrictEqual(plan, { captured: 'viewport', region: { x: 10, y: 300, width: 800, height: 600 }, outScale: 1, truncated: false });
  });

  test('outScale is min(1, maxEdge / longest side)', () => {
    assert.strictEqual(outScaleFor({ width: 800, height: 600 }, 400), 0.5);
    assert.strictEqual(outScaleFor({ width: 100, height: 50 }, 1568), 1);
    assert.strictEqual(planShot({ mode: 'fullPage', layout: layout(), maxEdge: 1000 }).outScale, 0.5);
  });

  test('fullPage covers the scroll area and is capped with truncated', () => {
    assert.deepStrictEqual(planShot({ mode: 'fullPage', layout: layout(), maxEdge: 4096 }).region, { x: 0, y: 0, width: 800, height: 2000 });
    const huge = planShot({ mode: 'fullPage', layout: layout({ scrollHeight: 50_000, scrollWidth: 900 }), maxEdge: 4096 });
    assert.strictEqual(huge.region.height, SHOT_MAX_FULL_PAGE_EDGE);
    assert.strictEqual(huge.truncated, true);
    assert.strictEqual(planShot({ mode: 'fullPage', layout: layout({ scrollHeight: SHOT_MAX_FULL_PAGE_EDGE }), maxEdge: 4096 }).truncated, false);
  });

  test('element region is in page coordinates', () => {
    const plan = planShot({ mode: 'element', layout: layout({ scrollY: 100 }), bounds: { x: 5, y: 20, width: 300, height: 50 }, maxEdge: 256 });
    assert.deepStrictEqual(plan.region, { x: 5, y: 120, width: 300, height: 50 });
    assert.ok(Math.abs(plan.outScale - 256 / 300) < 1e-9);
    assert.strictEqual(plan.captured, 'element');
  });

  test('transparent colors', () => {
    for (const color of ['rgba(0, 0, 0, 0)', 'transparent', '', 'rgb(0 0 0 / 0)']) {
      assert.strictEqual(isTransparentColor(color), true, color);
    }
    for (const color of ['rgb(30, 30, 30)', 'rgba(0, 0, 0, 0.5)', '#fff']) {
      assert.strictEqual(isTransparentColor(color), false, color);
    }
  });

  function fakeRender(sizes: { png?: number; jpeg: number }[]) {
    const renders: number[] = [];
    const encodes: string[] = [];
    const render = async (scale: number): Promise<RenderedImage> => {
      const at = renders.length;
      renders.push(scale);
      const size = sizes[Math.min(at, sizes.length - 1)];
      return {
        width: 10,
        height: 10,
        encode: async (format) => {
          encodes.push(format);
          return { byteLength: format === 'png' ? (size.png ?? size.jpeg) : size.jpeg, base64: 'AAAA' };
        },
      };
    };
    return { render, renders, encodes };
  }

  test('ladder: a small PNG is kept', async () => {
    const fake = fakeRender([{ png: 1000, jpeg: 100 }]);
    const result = await encodeWithLadder(fake.render, { format: 'png', scale: 1 });
    assert.strictEqual(result.format, 'png');
    assert.deepStrictEqual(fake.encodes, ['png']);
    assert.deepStrictEqual(result.notes, []);
    assert.strictEqual(result.quality, undefined);
  });

  test('ladder: a PNG over the soft limit becomes a JPEG of the same render', async () => {
    const fake = fakeRender([{ png: SHOT_SOFT_LIMIT_BYTES + 1, jpeg: 500 }]);
    const result = await encodeWithLadder(fake.render, { format: 'png', scale: 1 });
    assert.strictEqual(result.format, 'jpeg');
    assert.strictEqual(result.quality, 85);
    assert.deepStrictEqual(fake.encodes, ['png', 'jpeg']);
    assert.strictEqual(fake.renders.length, 1);
    assert.ok(result.notes[0].includes('JPEG'));
  });

  test('ladder: over the hard limit halves the scale, at most twice, and keeps the last picture', async () => {
    const fake = fakeRender([{ jpeg: SHOT_HARD_LIMIT_BYTES + 1 }]);
    const result = await encodeWithLadder(fake.render, { format: 'jpeg', quality: 60, scale: 1 });
    assert.deepStrictEqual(fake.renders, [1, 0.5, 0.25]);
    assert.strictEqual(result.scale, 0.25);
    assert.strictEqual(result.quality, 60);
    assert.strictEqual(result.notes.length, 2);
  });

  test('ladder: stops halving once the picture fits', async () => {
    const fake = fakeRender([{ jpeg: SHOT_HARD_LIMIT_BYTES + 1 }, { jpeg: 1000 }]);
    const result = await encodeWithLadder(fake.render, { format: 'jpeg', scale: 0.8 });
    assert.deepStrictEqual(fake.renders, [0.8, 0.4]);
    assert.strictEqual(result.quality, 80);
  });
});
