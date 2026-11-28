import * as assert from 'assert';
import { claudeCodeCommand, codexToml, mcpJson } from '../../../mcp/setup/mcpSetupSnippets';
import type { Runtime } from '../../../mcp/setup/runtimeDetection';
import { performSetupChoice, prepareSetup, runSetupMcp, type SetupPickItem, type SetupPorts } from '../../../mcp/setup/setupMcpFlow';

const BRIDGE = '/home/me/.persephone-vscode/bin/persephone-vscode-mcp.js';

function setup(options: { remote?: string; enabled?: boolean; pick?: SetupPickItem['id'] | 'escape'; runtime?: Runtime; installError?: boolean } = {}) {
  const events: string[] = [];
  const copied: string[] = [];
  const terminal: string[] = [];
  const messages: string[] = [];
  let items: SetupPickItem[] = [];
  const runtime = options.runtime ?? { kind: 'node', version: '24.0.0' };
  const ports: SetupPorts = {
    remoteName: () => options.remote,
    isEnabled: () => options.enabled ?? false,
    enable: async () => {
      events.push('enable');
    },
    installBridge: () => {
      events.push('install');
      if (options.installError) {
        throw new Error('disk full');
      }
      return { path: BRIDGE, changed: true };
    },
    detectRuntime: async () => runtime,
    pick: async (shown) => {
      events.push('pick');
      items = shown;
      return options.pick === undefined || options.pick === 'escape' ? undefined : shown.find((item) => item.id === options.pick);
    },
    runInTerminal: (command) => terminal.push(command),
    copy: async (text) => {
      copied.push(text);
    },
    info: (message) => messages.push(`info:${message}`),
    warn: (message) => messages.push(`warn:${message}`),
    error: (message) => messages.push(`error:${message}`),
  };
  return { ports, events, copied, terminal, messages, items: () => items };
}

suite('setupMcpFlow', () => {
  test('a remote window stops with a warning and changes nothing', async () => {
    const { ports, events, messages } = setup({ remote: 'ssh-remote' });
    await runSetupMcp(ports);
    assert.deepStrictEqual(events, []);
    assert.ok(messages[0].startsWith('warn:'));
  });

  test('the setting is turned on only when it is off, and the bridge is installed before the pick', async () => {
    const off = setup({ enabled: false, pick: 'escape' });
    await runSetupMcp(off.ports);
    assert.deepStrictEqual(off.events, ['enable', 'install', 'pick']);
    const on = setup({ enabled: true, pick: 'escape' });
    await runSetupMcp(on.ports);
    assert.deepStrictEqual(on.events, ['install', 'pick']);
  });

  test('four choices, the runtime is named, and each delivers the right text', async () => {
    const runtime: Runtime = { kind: 'node', version: '24.0.0' };
    const input = { runtime, bridgePath: BRIDGE };
    const terminalPick = setup({ pick: 'claudeTerminal' });
    await runSetupMcp(terminalPick.ports);
    assert.deepStrictEqual(terminalPick.items().map((item) => item.id), ['claudeTerminal', 'claudeCopy', 'codexCopy', 'jsonCopy']);
    assert.ok(terminalPick.items()[0].description.includes('node on PATH'));
    assert.deepStrictEqual(terminalPick.terminal, [claudeCodeCommand(input)]);
    assert.strictEqual(terminalPick.copied.length, 0);

    for (const [pick, expected] of [
      ['claudeCopy', claudeCodeCommand(input)],
      ['codexCopy', codexToml(input)],
      ['jsonCopy', mcpJson(input)],
    ] as const) {
      const copy = setup({ pick });
      await runSetupMcp(copy.ports);
      assert.deepStrictEqual(copy.copied, [expected], pick);
      assert.strictEqual(copy.terminal.length, 0);
    }
  });

  test('without node the pick says VS Code runtime is used', async () => {
    const shown = setup({ pick: 'escape', runtime: { kind: 'electron', execPath: '/vscode/code' } });
    await runSetupMcp(shown.ports);
    assert.ok(shown.items()[0].description.includes("VS Code's own runtime"));
  });

  test('escape does nothing further and an install failure shows an error and stops', async () => {
    const escape = setup({ pick: 'escape' });
    await runSetupMcp(escape.ports);
    assert.strictEqual(escape.copied.length + escape.terminal.length, 0);
    const failing = setup({ installError: true });
    await runSetupMcp(failing.ports);
    assert.ok(failing.messages[0].startsWith('error:'));
    assert.ok(!failing.events.includes('pick'));
  });
});

suite('setupMcpFlow prepare and perform', () => {
  test('enable: false never turns the setting on and warns that the server is off', async () => {
    const off = setup({ enabled: false });
    const prepared = await prepareSetup(off.ports, { enable: false });
    assert.ok(prepared);
    assert.deepStrictEqual(off.events, ['install']);
    assert.ok(off.messages.some((message) => message.startsWith('warn:') && message.includes('off')));
    await performSetupChoice(off.ports, prepared, 'jsonCopy');
    assert.deepStrictEqual(off.copied, [mcpJson(prepared.input)]);
  });

  test('enable: true turns it on; an enabled server gets no warning', async () => {
    const off = setup({ enabled: false });
    await prepareSetup(off.ports, { enable: true });
    assert.deepStrictEqual(off.events, ['enable', 'install']);
    const on = setup({ enabled: true });
    await prepareSetup(on.ports, { enable: false });
    assert.deepStrictEqual(on.messages, []);
  });

  test('a remote window or an install failure gives no prepared setup', async () => {
    assert.strictEqual(await prepareSetup(setup({ remote: 'ssh-remote' }).ports, { enable: false }), undefined);
    assert.strictEqual(await prepareSetup(setup({ installError: true }).ports, { enable: true }), undefined);
  });

  test('performSetupChoice runs the terminal command for claudeTerminal', async () => {
    const terminal = setup();
    const prepared = await prepareSetup(terminal.ports, { enable: true });
    assert.ok(prepared);
    await performSetupChoice(terminal.ports, prepared, 'claudeTerminal');
    assert.deepStrictEqual(terminal.terminal, [prepared.claudeCommand]);
  });
});
