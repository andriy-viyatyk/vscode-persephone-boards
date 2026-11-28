import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { installBridge } from '../../../mcp/bridgeInstaller';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-bridge-'));
  return { sourcePath: path.join(dir, 'source.js'), targetPath: path.join(dir, 'home', 'bin', 'bridge.js') };
}

suite('bridgeInstaller', () => {
  test('the first install copies, an equal second install changes nothing, a changed source overwrites', () => {
    const { sourcePath, targetPath } = setup();
    fs.writeFileSync(sourcePath, 'one');
    assert.deepStrictEqual(installBridge({ sourcePath, targetPath }), { path: targetPath, changed: true });
    assert.strictEqual(fs.readFileSync(targetPath, 'utf8'), 'one');
    const before = fs.statSync(targetPath).mtimeMs;
    assert.strictEqual(installBridge({ sourcePath, targetPath }).changed, false);
    assert.strictEqual(fs.statSync(targetPath).mtimeMs, before);
    fs.writeFileSync(sourcePath, 'two');
    assert.strictEqual(installBridge({ sourcePath, targetPath }).changed, true);
    assert.strictEqual(fs.readFileSync(targetPath, 'utf8'), 'two');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(targetPath)), ['bridge.js'], 'no temp file is left');
  });

  test('a missing source writes nothing and logs', () => {
    const { sourcePath, targetPath } = setup();
    const logs: string[] = [];
    assert.strictEqual(installBridge({ sourcePath, targetPath, log: (message) => logs.push(message) }).changed, false);
    assert.ok(!fs.existsSync(targetPath));
    assert.strictEqual(logs.length, 1);
  });
});
