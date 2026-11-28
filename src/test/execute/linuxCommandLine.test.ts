import * as assert from 'assert';
import { parseLinuxDirectCommand } from '../../execute/linuxCommandLine';

suite('parseLinuxDirectCommand', () => {
  test('splits on spaces and tabs, collapsing runs', () => {
    assert.deepStrictEqual(parseLinuxDirectCommand('node  -e\t"x"'), ['node', '-e', 'x']);
  });

  test('double quotes group text and keep spaces', () => {
    assert.deepStrictEqual(parseLinuxDirectCommand('echo "a b  c" d'), ['echo', 'a b  c', 'd']);
  });

  test('an empty quoted argument is an empty word', () => {
    assert.deepStrictEqual(parseLinuxDirectCommand('prog "" x'), ['prog', '', 'x']);
  });

  test('a backslash-escaped quote is literal; backslash runs follow the Windows argv rules', () => {
    assert.deepStrictEqual(parseLinuxDirectCommand('prog a\\"b'), ['prog', 'a"b']);
    assert.deepStrictEqual(parseLinuxDirectCommand('prog "a\\\\" b'), ['prog', 'a\\', 'b']);
    assert.deepStrictEqual(parseLinuxDirectCommand('prog C:\\dir\\file'), ['prog', 'C:\\dir\\file']);
  });

  test('single quotes and shell syntax are literal', () => {
    assert.deepStrictEqual(parseLinuxDirectCommand("prog 'a b' | x"), ['prog', "'a", "b'", '|', 'x']);
  });

  test('an unmatched quote and an empty line throw the two documented texts', () => {
    assert.throws(() => parseLinuxDirectCommand('prog "x'), /Unmatched double quote in Linux direct command line\./);
    assert.throws(() => parseLinuxDirectCommand('   '), /must include a non-empty executable/);
    assert.throws(() => parseLinuxDirectCommand('"" x'), /must include a non-empty executable/);
  });
});
