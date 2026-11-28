import * as assert from 'assert';
import { parseOpenRawLink } from '../../opening/rawLink';
import * as nodePath from 'node:path';
import { pathToFileURL } from 'node:url';

const fail = (href: unknown, options?: unknown) => {
  try {
    parseOpenRawLink(href, options, 'linux');
  } catch (error: unknown) {
    const record = error as { message: string; boardCode?: string };
    return [record.boardCode, record.message];
  }
  throw new Error('expected a failure');
};

suite('opening rawLink', () => {
  test('blank, non-string, relative and unparsable links', () => {
    assert.deepStrictEqual(fail('  '), ['invalid-argument', 'A non-empty link is required.']);
    assert.deepStrictEqual(fail(5), ['invalid-argument', 'A non-empty link is required.']);
    assert.deepStrictEqual(fail('relative/file.md'), ['invalid-argument', 'openRawLink accepts only absolute paths or valid absolute URLs.']);
    assert.deepStrictEqual(fail('not a url'), ['invalid-argument', 'openRawLink accepts only absolute paths or valid absolute URLs.']);
  });

  test('every option message', () => {
    const cases: Array<[unknown, string]> = [
      [5, 'openRawLink options must be an object.'],
      [[], 'openRawLink options must be an object.'],
      [{ editor: 1 }, 'openRawLink editor must be a string.'],
      [{ revealLine: 0 }, 'openRawLink revealLine must be a positive integer.'],
      [{ revealLine: 1.5 }, 'openRawLink revealLine must be a positive integer.'],
      [{ revealLine: '3' }, 'openRawLink revealLine must be a positive integer.'],
      [{ highlightText: 1 }, 'openRawLink highlightText must be a string.'],
      [{ reuseKey: 1 }, 'openRawLink reuseKey must be a string.'],
      [{ inPlace: 'y' }, 'openRawLink inPlace must be a boolean.'],
      [{ inPlace: true, reuseKey: 'k' }, 'openRawLink inPlace cannot be combined with reuseKey.'],
    ];
    for (const [options, message] of cases) {
      assert.deepStrictEqual(fail('/abs/file.md', options), ['invalid-argument', message], JSON.stringify(options));
    }
  });

  test('classification: path, file URL, png data, external, unowned scheme', () => {
    assert.deepStrictEqual(parseOpenRawLink('/abs/file.md', { editor: 'md-view', revealLine: 3 }, 'linux'), {
      target: { kind: 'path', path: '/abs/file.md' },
      options: { editor: 'md-view', revealLine: 3, highlightText: undefined, reuseKey: undefined, inPlace: false },
    });
    assert.deepStrictEqual(parseOpenRawLink(pathToFileURL(nodePath.resolve('a b.txt')).href, undefined, process.platform).target, { kind: 'path', path: nodePath.resolve('a b.txt') });
    assert.deepStrictEqual(parseOpenRawLink('data:image/png;base64,iVBORw0KGgo=', undefined, 'linux').target, { kind: 'png', base64: 'iVBORw0KGgo=' });
    assert.deepStrictEqual(parseOpenRawLink(' https://example.com/x ', undefined, 'linux').target, { kind: 'external', url: 'https://example.com/x', scheme: 'https' });
    assert.deepStrictEqual(parseOpenRawLink('http://example.com', undefined, 'linux').target, { kind: 'external', url: 'http://example.com', scheme: 'http' });
    assert.deepStrictEqual(parseOpenRawLink('mailto:a@b.c', undefined, 'linux').target, { kind: 'external', url: 'mailto:a@b.c', scheme: 'mailto' });
    assert.deepStrictEqual(fail('ftp://example.com/x'), [undefined, 'The Board does not own this link scheme.']);
    assert.deepStrictEqual(fail('vscode://x/y'), [undefined, 'The Board does not own this link scheme.']);
  });

  test('a Windows drive path is an absolute path on win32; an invalid file URL is invalid-argument', () => {
    assert.deepStrictEqual(parseOpenRawLink('C:\\x\\y.txt', undefined, 'win32').target, { kind: 'path', path: 'C:\\x\\y.txt' });
    assert.strictEqual(fail('file:///a%2Fb')[0], 'invalid-argument');
  });
});
