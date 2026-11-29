import * as assert from 'assert';
import { DebugRequestError } from '../../debug/debugRequests';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import type { PageRequester } from '../../debug/pageCommands';
import { screenshotPage } from '../../debug/pageShot';
import { SHOT_HOST_TIMEOUT_MS, SHOT_MAX_ANSWER_BYTES } from '../../debug/pageShotProtocol';
import { TINY_PNG_BASE64 } from '../agent/fakeBoardPorts';

function pngWithSize(width: number, height: number): Buffer {
  const bytes = Buffer.from(TINY_PNG_BASE64, 'base64');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

/** A minimal JPEG: SOI, a SOF0 frame header (height then width), EOI. */
function jpegWithSize(width: number, height: number): Buffer {
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(8), Buffer.from([0xff, 0xd9])]);
}

function answerFor(bytes: Buffer, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    data: bytes.toString('base64'),
    mimeType: 'image/png',
    width: 999,
    height: 999,
    scale: 1,
    cssSize: { width: 800, height: 600 },
    devicePixelRatio: 2,
    format: 'png',
    captured: 'viewport',
    region: { x: 0, y: 0, width: 800, height: 600 },
    notes: ['a note'],
    ...extra,
  };
}

class FakePage implements PageRequester {
  requests: { command: string; args: unknown; timeoutMs?: number }[] = [];
  constructor(private readonly answer: () => unknown | Promise<unknown>) {}
  async request(command: string, args?: unknown, timeoutMs?: number): Promise<unknown> {
    this.requests.push({ command, args, timeoutMs });
    return this.answer();
  }
}

async function failure(promise: Promise<unknown>): Promise<PageCommandError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof PageCommandError, String(error));
    return error;
  }
  throw new Error('expected a failure');
}

suite('pageShot (host)', () => {
  test('a valid answer: args sent, header dimensions win over the page numbers', async () => {
    const page = new FakePage(() => answerFor(pngWithSize(640, 480)));
    const answer = await screenshotPage(page, { target: '#a', format: 'png', maxEdge: 800 });
    assert.deepStrictEqual(page.requests[0], { command: 'screenshot', args: { target: '#a', format: 'png', maxEdge: 800 }, timeoutMs: SHOT_HOST_TIMEOUT_MS });
    assert.strictEqual(answer.width, 640);
    assert.strictEqual(answer.height, 480);
    assert.strictEqual(answer.mimeType, 'image/png');
    assert.deepStrictEqual(answer.notes, ['a note']);
    assert.strictEqual(answer.bytes.length, pngWithSize(1, 1).length);
  });

  test('a real JPEG header is read too', async () => {
    const page = new FakePage(() => answerFor(jpegWithSize(321, 123), { mimeType: 'image/jpeg', format: 'jpeg', quality: 80 }));
    const answer = await screenshotPage(page);
    assert.deepStrictEqual([answer.width, answer.height, answer.format, answer.quality], [321, 123, 'jpeg', 80]);
  });

  test('bad arguments fail before anything is sent', async () => {
    const page = new FakePage(() => answerFor(pngWithSize(1, 1)));
    assert.strictEqual((await failure(screenshotPage(page, { target: '#a', fullPage: true }))).code, 'invalid-params');
    assert.strictEqual(page.requests.length, 0);
  });

  test('rejected answers: bad base64, wrong mime, a JPEG body labelled PNG, oversize, bad scale, unreadable header', async () => {
    const bytes = pngWithSize(10, 10);
    const cases: [string, Record<string, unknown>][] = [
      ['not base64', answerFor(bytes, { data: 'not base64!!' })],
      ['empty data', answerFor(bytes, { data: '' })],
      ['wrong mime', answerFor(bytes, { mimeType: 'image/gif' })],
      ['a script mime', answerFor(bytes, { mimeType: 'text/html' })],
      ['jpeg body labelled png', answerFor(jpegWithSize(10, 10))],
      ['png body labelled jpeg', answerFor(bytes, { mimeType: 'image/jpeg' })],
      ['oversize', answerFor(Buffer.alloc(SHOT_MAX_ANSWER_BYTES + 1, 0x41))],
      ['bad scale', answerFor(bytes, { scale: 2 })],
      ['unknown captured', answerFor(bytes, { captured: 'window' })],
      ['bad region', answerFor(bytes, { region: { x: 0, y: 0, width: 'a', height: 1 } })],
      ['truncated header', answerFor(bytes.subarray(0, 12))],
    ];
    for (const [name, answer] of cases) {
      const error = await failure(screenshotPage(new FakePage(() => answer)));
      assert.strictEqual(error.code, 'internal', name);
    }
  });

  test('a non-object answer is internal; a timeout becomes no-answer; page errors keep their code', async () => {
    assert.strictEqual((await failure(screenshotPage(new FakePage(() => 'text')))).code, 'internal');
    const timeout = await failure(
      screenshotPage(
        new FakePage(() => {
          throw new DebugRequestError('timeout', 'timed out');
        }),
      ),
    );
    assert.strictEqual(timeout.code, 'no-answer');
    for (const code of ['not-visible', 'shot-unavailable', 'shot-failed', 'busy']) {
      const error = await failure(
        screenshotPage(
          new FakePage(() => {
            throw new DebugRequestError(code, `page said ${code}`, true);
          }),
        ),
      );
      assert.strictEqual(error.code, code);
    }
  });

  test('notes are bounded', async () => {
    const page = new FakePage(() => answerFor(pngWithSize(2, 2), { notes: Array.from({ length: 50 }, () => 'x'.repeat(2000)) }));
    const answer = await screenshotPage(page);
    assert.strictEqual(answer.notes.length, 20);
    assert.strictEqual(answer.notes[0].length, 500);
  });
});
