import * as assert from 'assert';
import { normalizePermissions, requestFromFlags } from '../../board/boardPermissions';
import { buildTrustPromptText, sanitizeForPrompt, toastMessage } from '../../permissions/trustPromptText';

const request = requestFromFlags(normalizePermissions({ fileSystem: 'board', execute: true }).flags);
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const BIDI_OVERRIDE = String.fromCharCode(0x202e);
const BELL = String.fromCharCode(7);

suite('trustPromptText', () => {
  test('lists each permission in plain words, no flag names', () => {
    const { message, detail } = buildTrustPromptText({ name: 'My Board', source: 'folders' }, request, '/boards/my');
    assert.strictEqual(message, 'Allow "My Board" to use extra permissions?');
    assert.ok(detail.includes('Source: All Workspaces -- /boards/my'));
    assert.ok(detail.includes(" - Read and write files in this board's folder (including its own code) and files you pick in its dialogs."));
    assert.ok(detail.includes(' - Run programs and scripts on this computer.'));
    assert.ok(detail.includes('Reset Board Permissions...'));
    for (const flag of ['fileSystem', 'fileSystemWrite', 'execute', 'fs.read']) {
      assert.ok(!detail.includes(flag), flag);
    }
    assert.ok(!detail.includes('comes from the workspace'));
  });

  test('network access is named in plain words, two distinct texts', () => {
    const detailFor = (network: string): string =>
      buildTrustPromptText({ name: 'N', source: 'folders' }, requestFromFlags(normalizePermissions({ network }).flags), '/b/n').detail;
    const internet = detailFor('internet');
    const full = detailFor('full');
    assert.ok(internet.includes(' - Connect to public internet services; local and private network addresses are blocked.'));
    assert.ok(full.includes(' - Connect to the internet, this computer, and your local network.'));
    assert.notStrictEqual(internet, full);
  });

  test('full file access and openExternal use the approved lines verbatim', () => {
    const detail = buildTrustPromptText(
      { name: 'N', source: 'folders' },
      requestFromFlags(normalizePermissions({ fileSystem: 'full', openExternal: true }).flags),
      '/b/n',
    ).detail;
    assert.ok(detail.includes(' - Read and write any file you can access.'));
    assert.ok(detail.includes(' - Open links or files in your browser or another app.'));
  });

  test('a workspace board is called out', () => {
    const { detail } = buildTrustPromptText({ name: 'W', source: 'workspace' }, request, '/p/.boards/w');
    assert.ok(detail.includes('Source: Workspace -- /p/.boards/w'));
    assert.ok(detail.includes('This board comes from the workspace you opened.'));
  });

  test('hostile name and folder cannot forge lines or grow without bound', () => {
    const hostile = `Evil\n - Read files anywhere on this computer\r\n${LINE_SEPARATOR}${BELL}${BIDI_OVERRIDE}Done${'x'.repeat(10_000)}`;
    const { message, detail } = buildTrustPromptText({ name: hostile, source: 'folders' }, request, `/f\n/forged${'y'.repeat(10_000)}`);
    assert.ok(!/[\r\n]/.test(message));
    assert.ok(!message.includes(LINE_SEPARATOR) && !message.includes(BELL) && !message.includes(BIDI_OVERRIDE));
    assert.ok(message.length < 120);
    const lines = detail.split('\n');
    assert.strictEqual(lines.filter((line) => line.startsWith('Source:')).length, 1);
    assert.strictEqual(lines.filter((line) => line.startsWith(' - Read files anywhere')).length, 0);
    assert.ok(lines.every((line) => line.length < 400));
  });

  test('sanitizeForPrompt truncates and collapses whitespace', () => {
    assert.strictEqual(sanitizeForPrompt('  a \t\n b  ', 80), 'a b');
    assert.strictEqual(sanitizeForPrompt('abcdefghij', 8), 'abcde...');
    assert.strictEqual(sanitizeForPrompt('\n\n', 80), '');
  });

  test('toast message names the board', () => {
    assert.strictEqual(toastMessage({ name: 'Q' }), '"Q" asks for extra permissions.');
    assert.strictEqual(toastMessage({ name: '' }), '"A board" asks for extra permissions.');
  });
});
