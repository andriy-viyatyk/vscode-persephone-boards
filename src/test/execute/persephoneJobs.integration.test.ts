// `persephone.execute.*` end to end below the webview (US-042): the real bridge, `JobSession` and runner over a fake webview, with
// real child processes. The fake webview acts as the page: it acknowledges output (or deliberately does not). The real-webview
// round trip is in src/test/bridge/persephoneProcessesNetwork.integration.test.ts.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PERSEPHONE_EXECUTE_EVENT, PERSEPHONE_METHODS } from '../../bridge/protocol';
import { boardDataPath } from '../../execute/boardDataPath';
import { ProcessRegistry } from '../../execute/processRegistry';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { EXEC_FIXTURE, SCRIPTS, isAlive, waitUntil } from '../helpers/processProbe';
import { makeBoardEntry } from '../helpers/testPermissions';

const PEXEC_SCRIPTS = path.resolve(__dirname, '../../../test-fixtures/boards/persephone-exec/scripts');
const DENIED = 'permission-denied: "execute" is not enabled in board-manifest.json';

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
  /** The fake page acknowledges output right away unless this is set. */
  autoAck: ((jobId: string, bytes: number) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => (this.handler = undefined) };
  };
  async postMessage(message: unknown): Promise<boolean> {
    const posted = message as Message;
    this.sent.push(posted);
    if (posted.event === PERSEPHONE_EXECUTE_EVENT && (posted.data.kind === 'stdout' || posted.data.kind === 'stderr')) {
      this.autoAck?.(posted.data.jobId, (posted.data.chunk as Uint8Array).length);
    }
    return true;
  }
  fire(method: string, params?: unknown): void {
    this.handler?.({ channel: 'board', v: 1, id: this.nextId++, method, params });
  }
  async call(method: string, params?: unknown): Promise<Message> {
    const id = this.nextId++;
    this.handler?.({ channel: 'board', v: 1, id, method, params });
    for (let i = 0; i < 2000; i++) {
      const found = this.sent.find((message) => message.id === id);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`no response to ${method}`);
  }
  events(jobId: string, kind?: string): Message[] {
    return this.sent.filter((message) => message.event === PERSEPHONE_EXECUTE_EVENT && message.data.jobId === jobId && (kind === undefined || message.data.kind === kind));
  }
}

let counter = 0;
const nextId = (): string => `pj${++counter}`;
const NODE_ENV = { ELECTRON_RUN_AS_NODE: '1' };

suite('persephone.execute (integration, real processes)', () => {
  let temp: string;
  let boardDir: string;
  let dataRoot: string;
  const grants = new MutableGrant(false, true);
  let registry: ProcessRegistry;
  let panels: Array<{ webview: FakeWebview; entry: BoardEntry; dispose(): void }>;
  const strays: number[] = [];

  const open = (extra: { windowHigh?: number; windowLow?: number } = {}) => {
    const webview = new FakeWebview();
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    const entry = { ...makeBoardEntry('pexec', { execute: true }, { folder: boardDir, name: 'PExec Board' }), folder: vscode.Uri.file(boardDir) };
    const disposable = attachBoardBridge({ webview: webview as unknown as vscode.Webview }, entry, { kind: 'tab' }, services, { info: () => undefined, warn: () => undefined }, {
      processes: registry,
      boardDataRoot: dataRoot,
      execute: { flushMs: 5, ...extra },
    });
    const panel = { webview, entry, dispose: () => disposable.dispose() };
    panels.push(panel);
    return panel;
  };

  setup(() => {
    temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pjobs-')));
    boardDir = path.join(temp, 'board');
    dataRoot = path.join(temp, 'global');
    fs.mkdirSync(path.join(boardDir, 'scripts'), { recursive: true });
    for (const folder of [SCRIPTS, PEXEC_SCRIPTS]) {
      fs.cpSync(folder, path.join(boardDir, 'scripts'), { recursive: true });
    }
    fs.writeFileSync(
      path.join(boardDir, 'scripts', 'sigint.js'),
      "process.on('SIGINT', () => { console.log('got-sigint'); process.exit(7); });\nconsole.log('ready');\nsetTimeout(() => undefined, 30000);\n",
    );
    grants.set(false, true);
    registry = new ProcessRegistry();
    panels = [];
    void EXEC_FIXTURE;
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
      // a just-killed process may still hold the folder on Windows: the OS temp cleanup takes it
    }
  });

  // --- helpers
  type Panel = ReturnType<typeof open>;
  const start = (panel: Panel, command: string, extra: Record<string, unknown> = {}): Promise<Message> =>
    panel.webview.call(PERSEPHONE_METHODS.executeStart, { jobId: (extra.jobId as string | undefined) ?? nextId(), command, ...extra });
  const startNode = (panel: Panel, script: string, args: string[] = [], opts: Record<string, unknown> = {}) => {
    const jobId = nextId();
    return start(panel, script, { jobId, node: true, args, opts }).then((response) => ({ jobId, response }));
  };
  const text = (panel: Panel, jobId: string, kind: 'stdout' | 'stderr' = 'stdout'): string =>
    Buffer.concat(panel.webview.events(jobId, kind).map((event) => Buffer.from(event.data.chunk as Uint8Array))).toString();
  const bytesOf = (panel: Panel, jobId: string): number => panel.webview.events(jobId, 'stdout').reduce((sum, event) => sum + (event.data.chunk as Uint8Array).length, 0);
  const exited = (panel: Panel, jobId: string, timeoutMs = 20000): Promise<boolean> => waitUntil(() => panel.webview.events(jobId, 'exit').length > 0, timeoutMs);
  const runToEnd = async (panel: Panel, command: string, extra: Record<string, unknown> = {}) => {
    const jobId = nextId();
    const response = await start(panel, command, { jobId, ...extra });
    assert.strictEqual(response.error, undefined, JSON.stringify(response));
    assert.ok(await exited(panel, jobId), `no exit for ${command}`);
    return { jobId, code: panel.webview.events(jobId, 'exit')[0].data.code as number | null, stdout: text(panel, jobId) };
  };

  test('shell:true: a pipeline between two commands runs through the default shell, in the board folder', async () => {
    const panel = open();
    const exe = `"${process.execPath}"`;
    const { code, stdout } = await runToEnd(panel, `${exe} -e "process.stdout.write('abc')" | ${exe} scripts/stdin-echo.js`, { opts: { env: NODE_ENV } });
    assert.strictEqual(code, 0);
    assert.strictEqual(stdout, 'got:abc');
  });

  test('shell:false runs the executable directly; a string shell picks the shell', async () => {
    const panel = open();
    // the extension host as plain Node reads the script from stdin: no command-line splitting needed on any platform
    const jobId = nextId();
    assert.strictEqual((await start(panel, process.execPath, { jobId, opts: { shell: false, env: NODE_ENV } })).error, undefined);
    panel.webview.fire(PERSEPHONE_METHODS.executeStdin, { jobId, text: 'console.log(6 * 7)' });
    panel.webview.fire(PERSEPHONE_METHODS.executeEndStdin, { jobId });
    assert.ok(await exited(panel, jobId));
    assert.strictEqual(text(panel, jobId).trim(), '42');

    const shell = process.platform === 'win32' ? (process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe') : '/bin/sh';
    const { stdout } = await runToEnd(panel, 'echo via-shell', { opts: { shell } });
    assert.match(stdout, /via-shell/);
  });

  test('stdin: write and endStdin round trip, text and bytes', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/stdin-hex.js');
    panel.webview.fire(PERSEPHONE_METHODS.executeStdin, { jobId, text: 'hi' });
    panel.webview.fire(PERSEPHONE_METHODS.executeStdin, { jobId, base64: Buffer.from([0, 1, 254, 255]).toString('base64') });
    panel.webview.fire(PERSEPHONE_METHODS.executeEndStdin, { jobId });
    assert.ok(await exited(panel, jobId));
    assert.strictEqual(text(panel, jobId), '686900' + '01feff');
  });

  test('binary output is byte exact and arrives as typed arrays; exit carries code and (for node jobs) a null signal', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/bytes.js', ['70000']);
    assert.ok(await exited(panel, jobId));
    const chunks = panel.webview.events(jobId, 'stdout').map((event) => event.data.chunk);
    assert.ok(chunks.every((chunk) => chunk instanceof Uint8Array));
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk as Uint8Array)));
    assert.strictEqual(bytes.length, 70000);
    assert.ok(bytes.every((value, index) => value === index % 256));
    assert.deepStrictEqual({ ...panel.webview.events(jobId, 'exit')[0].data }, { jobId, kind: 'exit', code: 0, signal: null });
    // exit is the last event of the job
    assert.strictEqual(panel.webview.sent.filter((message) => message.data?.jobId === jobId).at(-1)?.data.kind, 'exit');
  });

  test('flow control: 40 MiB reach a slow acknowledging page lossless, in order, with a bounded in-flight window', async function () {
    this.timeout(120000);
    const panel = open();
    const total = 40 * 1024 * 1024;
    let inFlight = 0;
    let maxInFlight = 0;
    let received = 0;
    let wrong = 0;
    panel.webview.autoAck = (id, bytes) => {
      inFlight += bytes;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const lastChunk = panel.webview.events(id, 'stdout').at(-1)?.data.chunk as Uint8Array;
      for (let i = 0; i < lastChunk.length; i++) {
        if (lastChunk[i] !== (received + i) % 256) {
          wrong++;
        }
      }
      received += lastChunk.length;
      // a slow page: the acknowledgement comes a little later
      setTimeout(() => {
        inFlight -= bytes;
        panel.webview.fire(PERSEPHONE_METHODS.executeAck, { jobId: id, bytes });
      }, 2);
    };
    const { jobId } = await startNode(panel, 'scripts/bytes.js', [String(total)]);
    assert.ok(await exited(panel, jobId, 110000), 'the job finished');
    assert.strictEqual(received, total);
    assert.strictEqual(wrong, 0);
    assert.ok(maxInFlight <= 5 * 1024 * 1024, `in-flight bytes stayed bounded (max ${maxInFlight})`);
  });

  test('a page that never acknowledges stalls the child without dropping bytes; acknowledging resumes it', async function () {
    this.timeout(60000);
    const panel = open();
    const total = 20 * 1024 * 1024;
    const { jobId } = await startNode(panel, 'scripts/bytes.js', [String(total)]);
    await waitUntil(() => bytesOf(panel, jobId) > 3 * 1024 * 1024, 15000);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const stalled = bytesOf(panel, jobId);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.strictEqual(bytesOf(panel, jobId), stalled, 'the output stopped growing');
    assert.ok(stalled < 8 * 1024 * 1024, `stalled near the window (${stalled})`);
    assert.strictEqual(panel.webview.events(jobId, 'exit').length, 0);
    // now acknowledge as chunks arrive, and everything comes through
    panel.webview.autoAck = (id, bytes) => panel.webview.fire(PERSEPHONE_METHODS.executeAck, { jobId: id, bytes });
    panel.webview.fire(PERSEPHONE_METHODS.executeAck, { jobId, bytes: stalled });
    assert.ok(await exited(panel, jobId, 50000));
    const all = Buffer.concat(panel.webview.events(jobId, 'stdout').map((event) => Buffer.from(event.data.chunk as Uint8Array)));
    assert.strictEqual(all.length, total);
    assert.ok(all.every((value, index) => value === index % 256));
  });

  test('kill() ends the whole tree (the grandchild too) and reports the exit', async () => {
    const panel = open();
    const pidFile = path.join(temp, 'grandchild.pid');
    const { jobId } = await startNode(panel, 'scripts/grandchild.js', [pidFile]);
    assert.ok(await waitUntil(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild);
    assert.ok(isAlive(grandchild));
    panel.webview.fire(PERSEPHONE_METHODS.executeKill, { jobId });
    assert.ok(await exited(panel, jobId));
    assert.ok(await waitUntil(() => !isAlive(grandchild), 10000), 'the grandchild is gone');
  });

  test('kill("SIGINT") delivers exactly that signal on POSIX', async function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/sigint.js');
    assert.ok(await waitUntil(() => text(panel, jobId).includes('ready')));
    panel.webview.fire(PERSEPHONE_METHODS.executeKill, { jobId, signal: 'SIGINT' });
    assert.ok(await exited(panel, jobId));
    assert.match(text(panel, jobId), /got-sigint/);
    assert.strictEqual(panel.webview.events(jobId, 'exit')[0].data.code, 7);
  });

  test('getJobs lists the live jobs with name and the absolute script; a finished job disappears', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/sleep.js', ['30000'], { name: 'sleeper' });
    const listed = (await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs;
    assert.strictEqual(listed.length, 1);
    assert.strictEqual(listed[0].jobId, jobId);
    assert.strictEqual(listed[0].name, 'sleeper');
    assert.strictEqual(listed[0].command.toLowerCase(), path.join(boardDir, 'scripts', 'sleep.js').toLowerCase());
    panel.webview.fire(PERSEPHONE_METHODS.executeKill, { jobId });
    assert.ok(await exited(panel, jobId));
    assert.deepStrictEqual((await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs, []);
  });

  test('page reload (hello) kills the jobs silently; closing the panel kills them too', async () => {
    const panel = open();
    const pidFile = path.join(temp, 'reload.pid');
    const { jobId } = await startNode(panel, 'scripts/grandchild.js', [pidFile]);
    assert.ok(await waitUntil(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild);
    await panel.webview.call('hello', { clientVersion: '1.0.0' });
    assert.ok(await waitUntil(() => !isAlive(grandchild), 10000), 'reload killed the tree');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.strictEqual(panel.webview.events(jobId, 'exit').length, 0, 'no events for the dead job');
    assert.deepStrictEqual((await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs, []);

    const second = open();
    const pidFile2 = path.join(temp, 'dispose.pid');
    await startNode(second, 'scripts/grandchild.js', [pidFile2]);
    assert.ok(await waitUntil(() => fs.existsSync(pidFile2) && fs.readFileSync(pidFile2, 'utf8').length > 0));
    const grandchild2 = Number(fs.readFileSync(pidFile2, 'utf8'));
    strays.push(grandchild2);
    second.dispose();
    assert.ok(await waitUntil(() => !isAlive(grandchild2), 10000), 'closing the panel killed the tree');
  });

  test('busy page reload (hello) keeps the jobs, silently: getJobs lists them, kill works, busy true survives; a later non-busy reload kills the rest', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/sleep.js', ['30000'], { name: 'sleeper' });
    const init = (): Promise<Message> => panel.webview.call(PERSEPHONE_METHODS.init, {});
    assert.strictEqual((await init()).result.busy, false);
    panel.webview.fire(PERSEPHONE_METHODS.setBusy, { busy: 'true' }); // not a boolean: ignored
    assert.strictEqual((await init()).result.busy, false);
    panel.webview.fire(PERSEPHONE_METHODS.setBusy, { busy: true });
    assert.strictEqual((await init()).result.busy, true);

    await panel.webview.call('hello', { clientVersion: '1.0.0' });
    await panel.webview.call('hello', { clientVersion: '1.0.0' }); // several reloads while busy
    const listed = (await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs;
    assert.deepStrictEqual(listed.map((job: { jobId: string; name: string }) => [job.jobId, job.name]), [[jobId, 'sleeper']]);
    assert.strictEqual((await init()).result.busy, true, 'the new page reads the earlier state');

    const other = await startNode(panel, 'scripts/sleep.js', ['30000'], { name: 'second' });
    panel.webview.fire(PERSEPHONE_METHODS.executeKill, { jobId });
    let remaining = 2;
    for (let i = 0; i < 200 && remaining !== 1; i++) {
      remaining = (await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs.length;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.strictEqual(remaining, 1, 'the retained job was killed through the new page');
    assert.strictEqual(panel.webview.events(jobId, 'exit').length, 0, 'a retained job reports nothing');

    panel.webview.fire(PERSEPHONE_METHODS.setBusy, { busy: false });
    await panel.webview.call('hello', { clientVersion: '1.0.0' });
    assert.deepStrictEqual((await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs, []);
    assert.strictEqual(panel.webview.events(other.jobId, 'exit').length, 0);
  });

  test('busy but execute revoked: the reload kills the jobs; closing a busy panel kills them too', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/sleep.js', ['30000']);
    panel.webview.fire(PERSEPHONE_METHODS.setBusy, { busy: true });
    grants.set(false, false);
    await panel.webview.call('hello', { clientVersion: '1.0.0' });
    assert.deepStrictEqual((await panel.webview.call(PERSEPHONE_METHODS.executeJobs, {})).result.jobs, []);
    assert.strictEqual(panel.webview.events(jobId, 'exit').length, 0);

    grants.set(false, true);
    const second = open();
    const pidFile = path.join(temp, 'busy-dispose.pid');
    await startNode(second, 'scripts/grandchild.js', [pidFile]);
    assert.ok(await waitUntil(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild);
    second.webview.fire(PERSEPHONE_METHODS.setBusy, { busy: true });
    await second.webview.call('hello', { clientVersion: '1.0.0' });
    assert.ok(isAlive(grandchild), 'kept by the busy reload');
    second.dispose();
    assert.ok(await waitUntil(() => !isAlive(grandchild), 10000), 'closing the busy panel killed the tree');
  });

  test('a grant revoked mid-run kills the job at the next flush', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/ticker.js', ['20000']);
    assert.ok(await waitUntil(() => text(panel, jobId).includes('tick')));
    grants.set(false, false);
    assert.ok(await exited(panel, jobId, 10000), 'the job was killed');
  });

  test('a denied start: Persephone text, no process, no events', async () => {
    grants.set(false, false);
    const panel = open();
    const jobId = nextId();
    const response = await start(panel, 'echo nope', { jobId });
    assert.deepStrictEqual(response.error, { code: 'permission-denied', message: DENIED });
    assert.strictEqual(registry.count, 0);
    assert.strictEqual(panel.webview.events(jobId).length, 0);
  });

  test('a missing node script and a malformed command are the documented error texts', async () => {
    const panel = open();
    const missing = await startNode(panel, 'scripts/nope.js');
    assert.match(missing.response.error?.message ?? '', /^Node script not found: .*nope\.js$/);
    assert.strictEqual(path.isAbsolute((missing.response.error?.message ?? '').replace('Node script not found: ', '')), true);
    const bad = await panel.webview.call(PERSEPHONE_METHODS.executeStart, { jobId: nextId(), command: 7 });
    assert.strictEqual(bad.error?.message, 'persephone.execute() requires a command string.');
  });

  test('environment: PERSEPHONE_BOARD_DATA is forced, ELECTRON_* / VSCODE_* inheritance is stripped, the board env is kept, cwd rules', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/env.js', [], { env: { MY_VAR: 'mine', PERSEPHONE_BOARD_DATA: 'caller' } });
    assert.ok(await exited(panel, jobId));
    const seen = JSON.parse(text(panel, jobId));
    assert.strictEqual(seen.data, boardDataPath(dataRoot, panel.entry.id));
    assert.strictEqual(seen.runAsNode, '1');
    assert.strictEqual(seen.noWarnings, '1');
    assert.deepStrictEqual(seen.internal, []);
    assert.strictEqual(seen.own, 'mine');
    assert.strictEqual(fs.realpathSync.native(seen.cwd), fs.realpathSync.native(boardDir), 'default cwd is the board folder');
    const relative = await startNode(panel, 'scripts/env.js', [], { cwd: 'scripts' });
    assert.ok(await exited(panel, relative.jobId));
    assert.strictEqual(fs.realpathSync.native(JSON.parse(text(panel, relative.jobId)).cwd), fs.realpathSync.native(path.join(boardDir, 'scripts')), 'a relative cwd resolves against the board folder');
  });

  test('no timeout: a job past the old 300 s default would still run (the runner arms no timer)', async () => {
    const panel = open();
    const { jobId } = await startNode(panel, 'scripts/sleep.js', ['1200']);
    assert.ok(await waitUntil(() => text(panel, jobId).includes('ready'), 5000));
    assert.strictEqual(panel.webview.events(jobId, 'exit').length, 0);
    assert.ok(await exited(panel, jobId, 10000), 'it ends by itself, not by a timer');
    assert.strictEqual(panel.webview.events(jobId, 'exit')[0].data.code, 0);
  });
});
