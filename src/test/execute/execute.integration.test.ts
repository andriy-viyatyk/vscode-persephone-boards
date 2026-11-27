// `execute` end to end below the webview: the real bridge, session and runner over a fake webview, with real child
// processes. The workspace is a temp folder injected through the `fsRoots` seam; the grant is a mutable fake.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { featuresForHost } from '../../bridge/bootContext';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { EXECUTE_EXIT_EVENT, EXECUTE_OUTPUT_EVENT, type BoardExecuteResult } from '../../bridge/protocol';
import { ProcessRegistry } from '../../execute/processRegistry';
import { rootFromUri, type FsRootsProvider } from '../../fs/workspaceRoots';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeLink } from '../helpers/links';
import { EXEC_FIXTURE, isAlive, SCRIPTS, waitUntil } from '../helpers/processProbe';
import { makeBoardEntry } from '../helpers/testPermissions';
import { createFakeSettings } from '../helpers/fakeSettings';

interface Message {
  id?: number;
  result?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  error?: { code: string; message: string };
  event?: string;
  data?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

class FakeWebview {
  readonly sent: Message[] = [];
  private handler: ((message: unknown) => void) | undefined;
  private nextId = 1;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => (this.handler = undefined) };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as Message);
    return true;
  }
  async call(method: string, params?: unknown): Promise<Message> {
    const id = this.nextId++;
    this.handler?.({ channel: 'board', v: 1, id, method, params });
    for (let i = 0; i < 1000; i++) {
      const found = this.sent.find((message) => message.id === id);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`no response to ${method}`);
  }
  events(name: string, id?: string): Message[] {
    return this.sent.filter((message) => message.event === name && (id === undefined || message.data?.id === id));
  }
}

const boardRoot = rootFromUri('board', vscode.Uri.file(EXEC_FIXTURE));
let counter = 0;
const nextId = (): string => `t${++counter}`;

suite('execute (integration, real processes)', () => {
  let temp: string;
  let workspace: string;
  let folders: ReturnType<typeof rootFromUri>[];
  const grants = new MutableGrant(false, false, true);
  let registry: ProcessRegistry;
  let panels: { webview: FakeWebview; dispose(): void }[];
  let logLines: { level: string; text: string }[];
  const strays: number[] = [];

  const log = {
    info: (text: string) => logLines.push({ level: 'info', text }),
    warn: (text: string) => logLines.push({ level: 'warn', text }),
    debug: (text: string) => logLines.push({ level: 'debug', text }),
  };

  const open = (host: Parameters<typeof attachBoardBridge>[2] = { kind: 'tab' }): { webview: FakeWebview; dispose(): void } => {
    const webview = new FakeWebview();
    const roots: FsRootsProvider = { boardRoot: () => boardRoot, workspaceRoots: () => folders };
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    const entry = makeBoardEntry('exec', { execute: true }, { folder: EXEC_FIXTURE, name: 'Exec Board' });
    const disposable = attachBoardBridge({ webview: webview as unknown as vscode.Webview }, entry, host, services, log, {
      fsRoots: roots,
      processes: registry,
      execute: { flushMs: 5 },
    });
    const panel = { webview, dispose: () => disposable.dispose() };
    panels.push(panel);
    return panel;
  };

  setup(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-exec-'));
    workspace = path.join(temp, 'ws');
    fs.mkdirSync(workspace);
    fs.cpSync(SCRIPTS, path.join(workspace, 'scripts'), { recursive: true });
    folders = [rootFromUri('ws', vscode.Uri.file(workspace))];
    grants.set(false, false, true);
    registry = new ProcessRegistry();
    panels = [];
    logLines = [];
  });

  teardown(async () => {
    for (const panel of panels) {
      panel.dispose();
    }
    registry.killAll({ sync: true });
    for (const pid of strays.splice(0)) {
      try {
        process.kill(pid);
      } catch {
        // gone already
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {
      // A just-killed process may still hold the folder on Windows: the OS temp cleanup takes it.
    }
  });

  // --- helpers
  const params = (extra: Record<string, unknown>): Record<string, unknown> => ({ id: nextId(), ...extra });
  const runNode = (panel: { webview: FakeWebview }, script: string, args: string[] = [], extra: Record<string, unknown> = {}) =>
    panel.webview.call('execute.run', params({ kind: 'node', script, args, ...extra }));
  const waitExit = async (panel: { webview: FakeWebview }, id: string, timeoutMs = 15000): Promise<BoardExecuteResult> => {
    assert.ok(await waitUntil(() => panel.webview.events(EXECUTE_EXIT_EVENT, id).length > 0, timeoutMs), `no exit event for ${id}`);
    return panel.webview.events(EXECUTE_EXIT_EVENT, id)[0].data.result;
  };
  const outputOf = (panel: { webview: FakeWebview }, id: string, stream: 'stdout' | 'stderr' = 'stdout'): string =>
    panel.webview
      .events(EXECUTE_OUTPUT_EVENT, id)
      .filter((event) => event.data.stream === stream)
      .map((event) => event.data.text)
      .join('');
  /** Runs to the end; returns the request id with the exit result and the output. */
  const runToEnd = async (panel: { webview: FakeWebview }, method: 'node' | 'program', extra: Record<string, unknown>) => {
    const id = nextId();
    const response = await panel.webview.call('execute.run', { id, kind: method, ...extra });
    if (response.error) {
      return { id, response, result: undefined, stdout: '', stderr: '' };
    }
    const result = await waitExit(panel, id);
    return { id, response, result, stdout: outputOf(panel, id), stderr: outputOf(panel, id, 'stderr') };
  };
  const expectError = (response: Message, code: string, pattern?: RegExp) => {
    assert.strictEqual(response.error?.code, code, JSON.stringify(response));
    if (pattern) {
      assert.match(response.error?.message ?? '', pattern);
    }
  };

  // --- runNode and run
  test('runNode: output events, exit code 0, host Node, no inherited internals, cwd is the workspace', async () => {
    const panel = open();
    const { response, result, stdout, stderr } = await runToEnd(panel, 'node', { script: 'scripts/print.js', args: ['a b'] });
    assert.ok(typeof response.result.pid === 'number');
    assert.strictEqual(result?.exitCode, 0);
    const seen = JSON.parse(stdout) as { argv: string[]; cwd: string; electron: string | null; internal: string[] };
    assert.deepStrictEqual(seen.argv, ['a b']);
    assert.ok(seen.electron);
    assert.deepStrictEqual(seen.internal, ['ELECTRON_RUN_AS_NODE']);
    assert.strictEqual(fs.realpathSync.native(seen.cwd), fs.realpathSync.native(workspace));
    assert.strictEqual(stderr, 'to-stderr\n');
  });

  test('exit code 3 is a normal result; root board starts in the board folder; env override reaches the child', async () => {
    const panel = open();
    assert.strictEqual((await runToEnd(panel, 'node', { script: 'scripts/exit.js', args: ['3'] })).result?.exitCode, 3);
    const { stdout } = await runToEnd(panel, 'node', { script: 'scripts/print.js', root: 'board', env: { TEST_VAR: 'from-board' } });
    const seen = JSON.parse(stdout) as { cwd: string; testVar: string };
    assert.strictEqual(fs.realpathSync.native(seen.cwd), fs.realpathSync.native(EXEC_FIXTURE));
    assert.strictEqual(seen.testVar, 'from-board');
  });

  test('stdin: input is delivered and the pipe closed', async () => {
    const panel = open();
    const { stdout } = await runToEnd(panel, 'node', { script: 'scripts/stdin-echo.js', input: 'h\u00e9llo' });
    assert.strictEqual(stdout, 'got:h\u00e9llo');
  });

  test('run without a shell: absolute shell program with forward slashes; a missing program is not-found without an exit event', async () => {
    const panel = open();
    const win = process.platform === 'win32';
    const program = win ? (process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe').replace(/\\/g, '/') : '/bin/sh';
    const { result, stdout } = await runToEnd(panel, 'program', { command: program, args: win ? ['/c', 'echo hi'] : ['-c', 'echo hi'] });
    assert.strictEqual(result?.exitCode, 0);
    assert.match(stdout, /hi/);
    const missing = nextId();
    expectError(await panel.webview.call('execute.run', { id: missing, kind: 'program', command: 'pb-no-such-program-xyz' }), 'not-found');
    assert.deepStrictEqual(panel.webview.events(EXECUTE_EXIT_EVENT, missing), []);
  });

  test('run: a relative command is a board path under root', async () => {
    const panel = open();
    const bin = path.join(workspace, 'bin');
    fs.mkdirSync(bin);
    let command: string;
    if (process.platform === 'win32') {
      fs.copyFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe'), path.join(bin, 'hostname.exe'));
      command = 'bin/hostname.exe';
    } else {
      fs.writeFileSync(path.join(bin, 'tool.sh'), '#!/bin/sh\necho relative-ok\n', { mode: 0o755 });
      command = 'bin/tool.sh';
    }
    const { result, stdout } = await runToEnd(panel, 'program', { command });
    assert.strictEqual(result?.exitCode, 0);
    assert.strictEqual(stdout.trim().toLowerCase(), process.platform === 'win32' ? os.hostname().toLowerCase() : 'relative-ok');
    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: 'bin/missing' }), 'not-found');
    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: '../x' }), 'permission-denied');
  });

  test('shell: true runs one command line as written; args are refused', async () => {
    const panel = open();
    const { result, stdout } = await runToEnd(panel, 'program', { command: 'echo hello && exit 3', shell: true });
    assert.match(stdout, /hello/);
    assert.strictEqual(result?.exitCode, 3);
    const two = await runToEnd(panel, 'program', { command: 'echo one & echo two', shell: true });
    assert.match(two.stdout, /one\s*[\r\n]+two/);
    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: 'echo', args: ['x'], shell: true }), 'invalid-params');
  });

  // --- cancel and timeout
  test('cancel after the first output: cancelled within a few seconds; cancel again and after the exit are idempotent', async () => {
    const panel = open();
    const id = nextId();
    assert.ok(!(await panel.webview.call('execute.run', { id, kind: 'node', script: 'scripts/sleep.js', args: ['30000'] })).error);
    assert.ok(await waitUntil(() => outputOf(panel, id).includes('ready'), 10000));
    const started = Date.now();
    assert.deepStrictEqual((await panel.webview.call('execute.cancel', { id })).result, { cancelled: true });
    assert.deepStrictEqual((await panel.webview.call('execute.cancel', { id })).result.cancelled, true);
    const result = await waitExit(panel, id);
    assert.strictEqual(result.cancelled, true);
    assert.ok(Date.now() - started < 8000);
    assert.deepStrictEqual((await panel.webview.call('execute.cancel', { id })).result, { cancelled: false });
    assert.strictEqual(panel.webview.events(EXECUTE_EXIT_EVENT, id).length, 1);
  });

  test('timeoutMs ends the run with timedOut', async () => {
    const panel = open();
    const { result } = await runToEnd(panel, 'node', { script: 'scripts/sleep.js', args: ['30000'], timeoutMs: 400 });
    assert.strictEqual(result?.timedOut, true);
    assert.strictEqual(result?.cancelled, false);
  });

  test('cancel sent right after run (before the host resolved the paths) cancels', async () => {
    const panel = open();
    const id = nextId();
    const run = panel.webview.call('execute.run', { id, kind: 'node', script: 'scripts/sleep.js', args: ['30000'] });
    const cancel = panel.webview.call('execute.cancel', { id });
    assert.deepStrictEqual((await cancel).result, { cancelled: true });
    assert.ok(!(await run).error);
    const result = await waitExit(panel, id);
    assert.strictEqual(result.cancelled, true);
  });

  test('tree kill: the grandchild dies with its parent on cancel', async () => {
    const panel = open();
    const pidFile = path.join(temp, 'gc.pid');
    const id = nextId();
    await panel.webview.call('execute.run', { id, kind: 'node', script: 'scripts/grandchild.js', args: [pidFile] });
    assert.ok(await waitUntil(() => fs.existsSync(pidFile) && outputOf(panel, id).includes('ready'), 10000));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild);
    assert.ok(isAlive(grandchild));
    await panel.webview.call('execute.cancel', { id });
    await waitExit(panel, id);
    assert.ok(await waitUntil(() => !isAlive(grandchild), 5000), 'grandchild still alive');
  });

  // --- lifetime
  test('dispose kills every run (grandchildren included) and delivers nothing afterwards', async () => {
    const panel = open();
    const pidFile = path.join(temp, 'gc2.pid');
    const sleeper = await runNode(panel, 'scripts/sleep.js', ['30000']);
    await runNode(panel, 'scripts/grandchild.js', [pidFile]);
    assert.ok(await waitUntil(() => fs.existsSync(pidFile), 10000));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild, sleeper.result.pid);
    panel.dispose();
    assert.ok(await waitUntil(() => !isAlive(sleeper.result.pid) && !isAlive(grandchild), 8000), 'processes survived dispose');
    const count = panel.webview.sent.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.strictEqual(panel.webview.sent.length, count);
  });

  test('view host: hello reports the view features, document.* is unknown, runs work and die with the page', async () => {
    const panel = open({ kind: 'view', slot: 'sidebar1' });
    const hello = await panel.webview.call('hello', {});
    assert.deepStrictEqual(hello.result.features, featuresForHost('view').concat('execute'));
    expectError(await panel.webview.call('document.read'), 'unknown-method');
    const sleeper = await runNode(panel, 'scripts/sleep.js', ['30000']);
    strays.push(sleeper.result.pid);
    assert.ok(isAlive(sleeper.result.pid));
    panel.dispose();
    assert.ok(await waitUntil(() => !isAlive(sleeper.result.pid), 8000), 'process survived the view dispose');
  });

  test('hello (a page reload) kills the runs and reports nothing to the new page', async () => {
    const panel = open();
    const started = await runNode(panel, 'scripts/sleep.js', ['30000']);
    strays.push(started.result.pid);
    await panel.webview.call('hello', {});
    assert.ok(await waitUntil(() => !isAlive(started.result.pid), 8000), 'process survived the reload');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepStrictEqual(panel.webview.events(EXECUTE_EXIT_EVENT), []);
  });

  test('ProcessRegistry.killAll({ sync: true }) kills the runs of two panels', async () => {
    const a = open();
    const b = open();
    const first = await runNode(a, 'scripts/sleep.js', ['30000']);
    const second = await runNode(b, 'scripts/sleep.js', ['30000']);
    strays.push(first.result.pid, second.result.pid);
    assert.strictEqual(registry.count, 2);
    registry.killAll({ sync: true });
    assert.ok(await waitUntil(() => !isAlive(first.result.pid) && !isAlive(second.result.pid), 8000));
  });

  // --- caps
  test('output cap: 5 MiB flood keeps exactly 4 MiB, stdoutTruncated, exit 0', async () => {
    const panel = open();
    const { result, stdout } = await runToEnd(panel, 'node', { script: 'scripts/flood.js', args: [String(5 * 1024 * 1024)] });
    assert.strictEqual(result?.exitCode, 0);
    assert.strictEqual(result?.stdoutTruncated, true);
    assert.strictEqual(result?.stderrTruncated, false);
    assert.strictEqual(Buffer.byteLength(stdout, 'utf8'), 4 * 1024 * 1024);
  });

  test('the 9th concurrent run in a panel is limit-exceeded', async () => {
    const panel = open();
    for (let i = 0; i < 8; i++) {
      const started = await runNode(panel, 'scripts/sleep.js', ['30000']);
      assert.ok(!started.error, JSON.stringify(started));
      strays.push(started.result.pid);
    }
    expectError(await runNode(panel, 'scripts/sleep.js', ['30000']), 'limit-exceeded', /8/);
  });

  test('a multi-byte character split across writes arrives whole', async () => {
    const panel = open();
    const { stdout } = await runToEnd(panel, 'node', { script: 'scripts/utf8-split.js' });
    assert.strictEqual(stdout, '\u20ac');
  });

  // --- paths
  test('paths: .. , absolute cwd / script, a link out, a file as cwd, a folder as script', async () => {
    const panel = open();
    const outside = path.join(temp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'x.js'), 'console.log(1)');
    const linked = makeLink(outside, path.join(workspace, 'link'), 'dir');
    expectError(await runNode(panel, 'scripts/print.js', [], { cwd: '..' }), 'permission-denied');
    expectError(await runNode(panel, 'scripts/print.js', [], { cwd: workspace.replace(/\\/g, '/') }), 'permission-denied');
    expectError(await runNode(panel, workspace.replace(/\\/g, '/') + '/scripts/print.js'), 'permission-denied');
    expectError(await runNode(panel, '../outside/x.js'), 'permission-denied');
    if (linked) {
      expectError(await runNode(panel, 'scripts/print.js', [], { cwd: 'link' }), 'permission-denied');
      expectError(await runNode(panel, 'link/x.js'), 'permission-denied');
    }
    expectError(await runNode(panel, 'scripts/print.js', [], { cwd: 'scripts/print.js' }), 'wrong-type');
    expectError(await runNode(panel, 'scripts'), 'wrong-type');
    expectError(await runNode(panel, 'scripts/missing.js'), 'not-found');
    assert.strictEqual(panel.webview.events(EXECUTE_EXIT_EVENT).length, 0);
  });

  test('paths: several folders need the folder prefix; none open: not-found for workspace, fine for board', async () => {
    const panel = open();
    const second = path.join(temp, 'ws2');
    fs.mkdirSync(second);
    folders = [folders[0], rootFromUri('lib', vscode.Uri.file(second))];
    expectError(await runNode(panel, 'ws/scripts/print.js'), 'invalid-params', /ws, lib/);
    expectError(await runNode(panel, 'ws/scripts/print.js', [], { cwd: 'scripts' }), 'invalid-params');
    const { result, stdout } = await runToEnd(panel, 'node', { script: 'ws/scripts/print.js', cwd: 'lib' });
    assert.strictEqual(result?.exitCode, 0);
    assert.strictEqual(fs.realpathSync.native((JSON.parse(stdout) as { cwd: string }).cwd), fs.realpathSync.native(second));

    folders = [];
    expectError(await runNode(panel, 'scripts/print.js'), 'not-found', /root: "board"/);
    const board = await runToEnd(panel, 'node', { script: 'scripts/print.js', root: 'board' });
    assert.strictEqual(board.result?.exitCode, 0);
    const info = await panel.webview.call('execute.info');
    assert.strictEqual(info.result.hasWorkspace, false);
    assert.strictEqual(info.result.maxConcurrent, 8);
  });

  // --- permission
  test('without the grant nothing starts; revoking mid-run kills at the next flush; cancel still answers', async () => {
    const panel = open();
    const marker = path.join(temp, 'marker.txt');
    grants.set(false, false, false);
    expectError(await runNode(panel, 'scripts/marker.js', [marker]), 'permission-denied');
    expectError(await panel.webview.call('execute.info'), 'permission-denied');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(!fs.existsSync(marker));

    grants.set(false, false, true);
    const id = nextId();
    const started = await panel.webview.call('execute.run', { id, kind: 'node', script: 'scripts/ticker.js', args: ['30000'] });
    strays.push(started.result.pid);
    assert.ok(await waitUntil(() => outputOf(panel, id).includes('tick'), 10000));
    grants.set(false, false, false);
    assert.ok(await waitUntil(() => !isAlive(started.result.pid), 8000), 'run survived the revoke');
    assert.ok(!(await panel.webview.call('execute.cancel', { id })).error);
  });

  test('env: blocked names are invalid-params', async () => {
    const panel = open();
    for (const name of ['ELECTRON_RUN_AS_NODE', 'VSCODE_X', 'NODE_OPTIONS']) {
      expectError(await runNode(panel, 'scripts/print.js', [], { env: { [name]: '1' } }), 'invalid-params');
    }
  });

  // --- log
  test('log: redacted start line with the board name, exit line, output only at debug', async () => {
    const panel = open();
    await runToEnd(panel, 'node', { script: 'scripts/print.js', args: ['--token', 'abc'], env: { SECRET_VALUE_NAME: 'hunter2' }, input: 'zzz-input' });
    const start = logLines.find((line) => line.text.includes('start (node script)'));
    assert.ok(start);
    assert.strictEqual(start.level, 'info');
    assert.match(start.text, /^\[Exec Board\] execute #t\d+ start \(node script\): /);
    assert.match(start.text, /--token \*\*\*/);
    assert.ok(!start.text.includes('abc') && !start.text.includes('hunter2') && !start.text.includes('zzz-input'));
    assert.match(start.text, /env=SECRET_VALUE_NAME/);
    assert.ok(logLines.some((line) => line.level === 'info' && /\[Exec Board\] execute exit #t\d+: code=0/.test(line.text)));
    assert.ok(logLines.some((line) => line.level === 'debug' && /err\| to-stderr/.test(line.text)));
    assert.ok(!logLines.some((line) => line.level !== 'debug' && line.text.includes('to-stderr')));
  });

  // --- win32 only
  test('win32: .cmd needs a shell; a look-alike exe in cwd is never run; the npm-style ENOENT carries the hint', async function () {
    if (process.platform !== 'win32') {
      this.skip();
    }
    const panel = open();
    const cmdFile = path.join(workspace, 'hello.cmd');
    fs.writeFileSync(cmdFile, '@echo off\r\necho from-cmd\r\n');
    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: 'hello.cmd' }), 'invalid-params', /shell: true/);
    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: './hello.cmd' }), 'invalid-params', /shell: true/);
    const viaShell = await runToEnd(panel, 'program', { command: '.\\hello.cmd', shell: true });
    assert.match(viaShell.stdout, /from-cmd/);

    // `whoami.exe` that is really hostname.exe sits in the working folder: the real whoami must still run.
    fs.copyFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe'), path.join(workspace, 'whoami.exe'));
    const whoami = await runToEnd(panel, 'program', { command: 'whoami' });
    assert.strictEqual(whoami.result?.exitCode, 0);
    assert.notStrictEqual(whoami.stdout.trim().toLowerCase(), os.hostname().toLowerCase());
    const viaShellWhoami = await runToEnd(panel, 'program', { command: 'whoami', shell: true });
    assert.notStrictEqual(viaShellWhoami.stdout.trim().toLowerCase(), os.hostname().toLowerCase());

    expectError(await panel.webview.call('execute.run', { id: nextId(), kind: 'program', command: 'pb-fake-npm-xyz' }), 'not-found', /shell: true/);
  });
});
