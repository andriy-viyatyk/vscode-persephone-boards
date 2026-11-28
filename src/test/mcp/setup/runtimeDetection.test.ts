import * as assert from 'assert';
import { detectRuntime } from '../../../mcp/setup/runtimeDetection';

const execPath = '/vscode/code';

suite('runtimeDetection', () => {
  test('node 24 is node', async () => {
    assert.deepStrictEqual(await detectRuntime({ execPath, run: async () => ({ stdout: 'v24.18.0\n' }) }), { kind: 'node', version: '24.18.0' });
  });

  test('node 16 and a failing command are the VS Code fallback', async () => {
    assert.deepStrictEqual(await detectRuntime({ execPath, run: async () => ({ stdout: 'v16.20.0' }) }), { kind: 'electron', execPath });
    assert.deepStrictEqual(await detectRuntime({ execPath, run: async () => Promise.reject(new Error('ENOENT')) }), { kind: 'electron', execPath });
    assert.deepStrictEqual(await detectRuntime({ execPath, run: async () => ({ stdout: 'garbage' }) }), { kind: 'electron', execPath });
  });

  test('a command that never answers hits the timeout', async () => {
    const runtime = await detectRuntime({ execPath, timeoutMs: 20, run: () => new Promise(() => undefined) });
    assert.deepStrictEqual(runtime, { kind: 'electron', execPath });
  });
});
