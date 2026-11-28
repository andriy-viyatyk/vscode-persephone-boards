import * as assert from 'assert';
import { ScreenError } from '../../vision/screenCdp';
import { HARD_LIMIT_BYTES, SOFT_LIMIT_BYTES, captureImage, imageSize, planCapture } from '../../vision/screenshotCapture';
import { FakeCdp, jpegBytes, pngBytes } from './fakeCdp';

const viewport = { width: 1440, height: 902 };

suite('planCapture', () => {
  test('clip scale is outScale / dpr for DPR 1, 1.25 and 2; the size is ceil(css * outScale)', () => {
    for (const dpr of [1, 1.25, 2]) {
      const plan = planCapture({ viewport, dpr, maxEdge: 1568 });
      assert.strictEqual(plan.outScale, 1);
      assert.ok(Math.abs(plan.clip.scale - 1 / dpr) < 1e-12, `dpr ${dpr}`);
      assert.deepStrictEqual([plan.width, plan.height], [1440, 902]);
      assert.deepStrictEqual(plan.clip, { x: 0, y: 0, width: 1440, height: 902, scale: plan.clip.scale });
      assert.strictEqual(plan.clamped, false);
    }
  });

  test('a large window is downscaled to maxEdge and never upscaled', () => {
    const plan = planCapture({ viewport: { width: 3840, height: 2160 }, dpr: 2, maxEdge: 1568 });
    assert.ok(plan.outScale < 0.41 && plan.outScale > 0.4);
    assert.ok(Math.abs(plan.width - 1568) <= 1);
    assert.ok(Math.abs(plan.clip.scale - plan.outScale / 2) < 1e-12);
    const small = planCapture({ viewport, dpr: 1, maxEdge: 4096 });
    assert.strictEqual(small.outScale, 1);
    assert.strictEqual(planCapture({ viewport, dpr: 1, maxEdge: 720, region: { x: 0, y: 0, width: 360, height: 200 } }).outScale, 1);
  });

  test('a rect is clamped to the viewport; fully outside, tiny and invalid ones are rejected', () => {
    const plan = planCapture({ viewport, dpr: 1.25, maxEdge: 1568, region: { x: 1000, y: 800, width: 1000, height: 500 } });
    assert.deepStrictEqual(plan.region, { x: 1000, y: 800, width: 440, height: 102 });
    assert.strictEqual(plan.clamped, true);
    assert.deepStrictEqual([plan.width, plan.height], [440, 102]);
    const exact = planCapture({ viewport, dpr: 1, maxEdge: 1568, region: { x: 10, y: 10, width: 400, height: 300 } });
    assert.strictEqual(exact.clamped, false);
    const bad = (region: { x: number; y: number; width: number; height: number }, pattern: RegExp): void =>
      assert.throws(() => planCapture({ viewport, dpr: 1, maxEdge: 1568, region }), (error: unknown) => error instanceof ScreenError && error.code === 'bad-args' && pattern.test(error.message));
    bad({ x: 1500, y: 0, width: 10, height: 10 }, /outside the window/);
    bad({ x: 0, y: 902, width: 10, height: 10 }, /outside the window/);
    bad({ x: 0, y: 0, width: 0.5, height: 10 }, /"rect" must be/);
    bad({ x: -1, y: 0, width: 10, height: 10 }, /"rect" must be/);
    bad({ x: Number.NaN, y: 0, width: 10, height: 10 }, /"rect" must be/);
    bad({ x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 }, /"rect" must be/);
  });
});

suite('imageSize', () => {
  test('reads PNG and JPEG headers; anything else is undefined', () => {
    assert.deepStrictEqual(imageSize(pngBytes(1440, 902)), { width: 1440, height: 902 });
    assert.deepStrictEqual(imageSize(jpegBytes(500, 375)), { width: 500, height: 375 });
    assert.strictEqual(imageSize(Buffer.from('not an image at all, just text')), undefined);
    assert.strictEqual(imageSize(new Uint8Array(0)), undefined);
    assert.strictEqual(imageSize(Buffer.from([0xff, 0xd8, 0xff])), undefined);
  });
});

function fakeShots(answer: (params: Record<string, unknown>, call: number) => Buffer): FakeCdp {
  const cdp = new FakeCdp();
  let call = 0;
  cdp.onTarget('w', 'Page.captureScreenshot', (params) => ({ data: answer(params ?? {}, call++).toString('base64') }));
  return cdp;
}

async function capture(cdp: FakeCdp, request: Partial<Parameters<typeof captureImage>[1]> = {}): Promise<Awaited<ReturnType<typeof captureImage>>> {
  const session = await cdp.attach('w');
  return captureImage(session, { format: 'png', maxEdge: 1568, viewport, dpr: 1.25, ...request });
}

suite('captureImage', () => {
  test('a normal capture sends png with the clip and reports the real size', async () => {
    const cdp = fakeShots(() => pngBytes(1440, 902, 90_000));
    const result = await capture(cdp);
    const [call] = cdp.callsOf('Page.captureScreenshot');
    assert.strictEqual(call.params?.format, 'png');
    assert.deepStrictEqual(call.params?.clip, { x: 0, y: 0, width: 1440, height: 902, scale: 1 / 1.25 });
    assert.deepStrictEqual([result.width, result.height, result.outScale, result.format, result.notes], [1440, 902, 1, 'png', []]);
    assert.strictEqual(result.bytes.length, 90_000);
  });

  test('jpeg passes its quality (default 80); png never does', async () => {
    const cdp = fakeShots(() => jpegBytes(1440, 902, 5000));
    await capture(cdp, { format: 'jpeg' });
    await capture(cdp, { format: 'jpeg', quality: 55 });
    const [first, second] = cdp.callsOf('Page.captureScreenshot');
    assert.strictEqual(first.params?.quality, 80);
    assert.strictEqual(second.params?.quality, 55);
  });

  test('a PNG over the soft limit is retaken as JPEG and the note says why', async () => {
    const cdp = fakeShots((params) => (params.format === 'png' ? pngBytes(1440, 902, SOFT_LIMIT_BYTES + 1) : jpegBytes(1440, 902, 80_000)));
    const result = await capture(cdp);
    assert.deepStrictEqual(cdp.callsOf('Page.captureScreenshot').map((call) => call.params?.format), ['png', 'jpeg']);
    assert.strictEqual(result.format, 'jpeg');
    assert.strictEqual(result.quality, 85);
    assert.match(result.notes.join(' '), /retaken as JPEG/);
  });

  test('still over the hard limit: the scale is halved at most twice, then too-large', async () => {
    const cdp = fakeShots(() => jpegBytes(100, 100, HARD_LIMIT_BYTES + 10));
    await assert.rejects(capture(cdp, { format: 'jpeg' }), (error: unknown) => error instanceof ScreenError && error.code === 'too-large');
    const scales = cdp.callsOf('Page.captureScreenshot').map((call) => (call.params?.clip as { scale: number }).scale);
    assert.deepStrictEqual(scales, [1 / 1.25, 0.5 / 1.25, 0.25 / 1.25]);
  });

  test('halving can bring the image under the limit, with a note', async () => {
    const cdp = fakeShots((_params, call) => jpegBytes(1440, 902, call === 0 ? HARD_LIMIT_BYTES + 10 : 100_000));
    const result = await capture(cdp, { format: 'jpeg' });
    assert.strictEqual(result.outScale, 0.5);
    assert.match(result.notes.join(' '), /captured at 0\.5 of the size/);
  });

  test('a region is clamped and reported; an image of an unexpected size gets a note', async () => {
    const cdp = fakeShots(() => pngBytes(300, 300));
    const result = await capture(cdp, { region: { x: 1000, y: 800, width: 1000, height: 500 } });
    assert.strictEqual(result.clamped, true);
    assert.deepStrictEqual(result.region, { x: 1000, y: 800, width: 440, height: 102 });
    assert.match(result.notes.join(' '), /not the expected 440x102/);
  });

  test('an empty answer is an error', async () => {
    const cdp = new FakeCdp().onTarget('w', 'Page.captureScreenshot', () => ({ data: '' }));
    await assert.rejects(capture(cdp), /returned no image/);
  });
});
