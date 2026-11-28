import * as assert from 'assert';
import { DEBUG_CHANNEL, DEBUG_PROTOCOL_VERSION, parsePageMessage, type WireEntry } from '../../debug/debugProtocol';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import { SANITISED_ERROR_HINT, installDebugPage, type DebugConsole, type DebugPageEnv, type DebugPageOptions } from '../../webview/debugPage';

class FakeTarget {
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  fire(type: string, event: unknown): void {
    [...(this.listeners.get(type) ?? [])].forEach((listener) => listener(event));
  }
  count(): number {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }
}

function setup(options: { throwingOriginal?: boolean } = {}) {
  const target = new FakeTarget();
  const calls: { method: string; args: unknown[] }[] = [];
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args });
    if (options.throwingOriginal) {
      throw new Error('original failed');
    }
  };
  const fakeConsole: DebugConsole = {
    log: record('log'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    debug: record('debug'),
    assert: record('assert'),
    trace: record('trace'),
  };
  const originals = { ...fakeConsole };
  const posted: unknown[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const env: DebugPageEnv = {
    target,
    console: fakeConsole,
    post: (message) => posted.push(message),
    timers: {
      setTimeout: (callback) => {
        const handle = nextTimer++;
        timers.set(handle, callback);
        return handle;
      },
      clearTimeout: (handle) => void timers.delete(handle as number),
    },
    now: () => 5000,
    random: () => 0.123456,
    describePage: () => ({ readyState: 'complete', visibility: 'visible' }),
  };
  const installed = installDebugPage(env);
  const flush = (): WireEntry[] => {
    [...timers.values()].forEach((callback) => callback());
    timers.clear();
    return posted.flatMap((message) => {
      const parsed = parsePageMessage(message);
      return parsed?.type === 'entries' ? parsed.entries : [];
    });
  };
  return { target, fakeConsole, originals, calls, posted, flush, installed, env };
}

suite('installDebugPage', () => {
  test('hello is the first post and carries the load id on every message', () => {
    const { posted, installed, fakeConsole, flush } = setup();
    assert.strictEqual(parsePageMessage(posted[0])?.type, 'hello');
    fakeConsole.log('x');
    flush();
    assert.ok(posted.every((message) => (message as { load: string }).load === installed.loadId));
    assert.ok(posted.every((message) => (message as { channel: string }).channel === DEBUG_CHANNEL));
  });

  test('every console method forwards to the original and is recorded at its level', () => {
    const { fakeConsole, calls, flush } = setup();
    fakeConsole.log('l', 1);
    fakeConsole.info('i');
    fakeConsole.warn('w');
    fakeConsole.error('e');
    fakeConsole.debug('d');
    const entries = flush();
    assert.deepStrictEqual(entries.map((e) => [e.kind, e.level, e.text]), [
      ['console', 'log', 'l 1'],
      ['console', 'info', 'i'],
      ['console', 'warn', 'w'],
      ['console', 'error', 'e'],
      ['console', 'debug', 'd'],
    ]);
    assert.deepStrictEqual(calls.map((c) => c.method), ['log', 'info', 'warn', 'error', 'debug']);
    assert.deepStrictEqual(calls[0].args, ['l', 1]);
  });

  test('console.assert and console.trace', () => {
    const { fakeConsole, flush } = setup();
    fakeConsole.assert(true, 'fine');
    fakeConsole.assert(false, 'nope', 2);
    fakeConsole.assert(0);
    fakeConsole.trace('where');
    const entries = flush();
    assert.deepStrictEqual(entries.map((e) => [e.level, e.text]), [['error', 'Assertion failed: nope 2'], ['error', 'Assertion failed'], ['debug', 'where']]);
    assert.ok(entries[2].stack);
  });

  test('window error, element error, rejection and CSP events become the right kinds', () => {
    const { target, flush } = setup();
    target.fire('error', { message: 'Uncaught Error: x', filename: 'http://a/app.js', lineno: 3, colno: 4, error: new Error('x') });
    target.fire('error', { target: { tagName: 'IMG', src: 'http://a/missing.png' } });
    target.fire('error', { target: { tagName: 'LINK', href: 'http://a/s.css' } });
    target.fire('unhandledrejection', { reason: new Error('nope') });
    target.fire('unhandledrejection', { reason: 'text reason' });
    target.fire('securitypolicyviolation', {
      blockedURI: 'https://x.invalid/y.js',
      effectiveDirective: 'script-src-elem',
      violatedDirective: 'script-src',
      sourceFile: 'http://a/index.html',
      lineNumber: 7,
      columnNumber: 1,
    });
    const entries = flush();
    assert.deepStrictEqual(entries.map((e) => [e.kind, e.level]), [
      ['error', 'error'],
      ['resource', 'error'],
      ['resource', 'error'],
      ['rejection', 'error'],
      ['rejection', 'error'],
      ['csp', 'error'],
    ]);
    assert.deepStrictEqual(entries[0].source, { url: 'http://a/app.js', line: 3, col: 4 });
    assert.ok(entries[0].stack?.includes('x'));
    assert.strictEqual(entries[1].text, '<img src=http://a/missing.png>');
    assert.strictEqual(entries[2].text, '<link href=http://a/s.css>');
    assert.strictEqual(entries[3].text, 'Unhandled promise rejection: Error: nope');
    assert.strictEqual(entries[4].text, 'Unhandled promise rejection: text reason');
    assert.strictEqual(entries[5].text, 'Blocked by script-src-elem: https://x.invalid/y.js (policy: script-src)');
    assert.deepStrictEqual(entries[5].source, { url: 'http://a/index.html', line: 7, col: 1 });
  });

  test('a sanitised external-script error keeps its entry and says why the details are missing', () => {
    const { target, flush } = setup();
    target.fire('error', { message: 'Script error.', filename: '', lineno: 0, colno: 0, error: null });
    const [entry] = flush();
    assert.strictEqual(entry.text, `Script error.${SANITISED_ERROR_HINT}`);
    assert.strictEqual(entry.source, undefined);
  });

  test('a CSP-blocked script reports the csp entry only', () => {
    const { target, flush } = setup();
    target.fire('securitypolicyviolation', { blockedURI: 'https://x.invalid/y.js', effectiveDirective: 'script-src-elem', violatedDirective: 'script-src' });
    target.fire('error', { target: { tagName: 'SCRIPT', src: 'https://x.invalid/y.js' } });
    assert.deepStrictEqual(flush().map((e) => e.kind), ['csp']);
  });

  test('a throwing original or a hostile argument never throws into the page', () => {
    const { fakeConsole, flush } = setup({ throwingOriginal: true });
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    assert.doesNotThrow(() => fakeConsole.log('a', revoked.proxy));
    assert.doesNotThrow(() => fakeConsole.error('b'));
    assert.deepStrictEqual(flush().map((e) => e.text), ['a [Unserializable]', 'b']);
  });

  test('ping answers with the load and the page state; an unknown command answers unknown-command', () => {
    const { target, posted, installed } = setup();
    target.fire('message', { data: { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'command', id: 3, command: 'ping' } });
    target.fire('message', { data: { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'command', id: 4, command: 'zap' } });
    target.fire('message', { data: { channel: 'board', v: 1, id: 5, method: 'x' } });
    target.fire('message', { data: 'junk' });
    const answers = posted.map((message) => parsePageMessage(message)).filter((message) => message?.type === 'answer');
    assert.strictEqual(answers.length, 2);
    const [ping, unknown] = answers;
    assert.ok(ping?.type === 'answer' && ping.ok && ping.id === 3);
    assert.deepStrictEqual(ping.ok && ping.result, { load: installed.loadId, readyState: 'complete', visibility: 'visible' });
    assert.ok(unknown?.type === 'answer' && !unknown.ok && unknown.error.code === 'unknown-command');
  });

  test('pagehide flushes at once', () => {
    const { target, fakeConsole, posted } = setup();
    fakeConsole.log('late');
    const before = posted.length;
    target.fire('pagehide', {});
    assert.strictEqual(posted.length, before + 1);
  });

  test('dispose restores the console and removes the listeners', () => {
    const { target, fakeConsole, originals, installed } = setup();
    assert.notStrictEqual(fakeConsole.log, originals.log);
    installed.dispose();
    assert.strictEqual(fakeConsole.log, originals.log);
    assert.strictEqual(fakeConsole.trace, originals.trace);
    assert.strictEqual(target.count(), 0);
  });
});

suite('installDebugPage: page commands', () => {
  function build(options: DebugPageOptions) {
    const target = new FakeTarget();
    const posted: unknown[] = [];
    const noop = () => undefined;
    const fakeConsole: DebugConsole = { log: noop, info: noop, warn: noop, error: noop, debug: noop, assert: noop, trace: noop };
    const env: DebugPageEnv = {
      target,
      console: fakeConsole,
      post: (message) => posted.push(message),
      timers: { setTimeout: () => 1, clearTimeout: noop },
      now: () => 5000,
      random: () => 0.5,
      describePage: () => ({ readyState: 'complete', visibility: 'visible' }),
    };
    const installed = installDebugPage(env, options);
    const send = (id: number, command: string, args?: unknown) =>
      target.fire('message', { data: { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'command', id, command, args } });
    const answers = () => posted.map((message) => parsePageMessage(message)).filter((message) => message?.type === 'answer');
    return { target, posted, send, answers, installed };
  }

  test('emit posts an app message with the load id; registerCommand answers, refuses to shadow, unregisters', () => {
    const { send, answers, posted, installed } = build({ commands: { snapshot: () => 'page command' } });
    installed.emit('app', { event: 'notify', data: { text: 'hi' } });
    const parsed = parsePageMessage(posted[posted.length - 1]);
    assert.ok(parsed?.type === 'app' && parsed.event === 'notify' && parsed.load === installed.loadId);
    assert.deepStrictEqual((parsed as { data: unknown }).data, { text: 'hi' });
    const off = installed.registerCommand('aiVision.request', (args) => ({ ok: true, echo: args }));
    send(1, 'aiVision.request', { a: 1 });
    const [first] = answers();
    assert.ok(first?.type === 'answer' && first.ok && JSON.stringify(first.result) === '{"ok":true,"echo":{"a":1}}');
    assert.throws(() => installed.registerCommand('ping', () => 0), /already taken/);
    assert.throws(() => installed.registerCommand('snapshot', () => 0), /already taken/);
    assert.throws(() => installed.registerCommand('aiVision.request', () => 0), /already taken/);
    off();
    send(2, 'aiVision.request');
    const second = answers()[1];
    assert.ok(second?.type === 'answer' && !second.ok && second.error.code === 'unknown-command');
    send(3, 'snapshot');
    const third = answers()[2];
    assert.ok(third?.type === 'answer' && third.ok && third.result === 'page command');
  });

  test('a handler gets the args; its result or its thrown PageCommandError becomes the answer', () => {
    const { send, answers } = build({
      commands: {
        echo: (args) => ({ got: args }),
        boom: () => {
          throw new PageCommandError('not-found', 'nothing here');
        },
        crash: () => {
          throw new Error('bug');
        },
      },
    });
    send(1, 'echo', { a: 1 });
    send(2, 'boom');
    send(3, 'crash');
    send(4, 'missing');
    const [echo, boom, crash, missing] = answers();
    assert.ok(echo?.type === 'answer' && echo.ok && JSON.stringify(echo.result) === '{"got":{"a":1}}');
    assert.ok(boom?.type === 'answer' && !boom.ok && boom.error.code === 'not-found' && boom.error.message === 'nothing here');
    assert.ok(crash?.type === 'answer' && !crash.ok && crash.error.code === 'internal' && crash.error.message.includes('bug'));
    assert.ok(missing?.type === 'answer' && !missing.ok && missing.error.code === 'unknown-command');
  });

  test('an async handler answers when it settles; a rejection with a PageCommandError carries its code', async () => {
    const { send, answers } = build({
      commands: {
        later: () => Promise.resolve(7),
        later_fail: () => Promise.reject(new PageCommandError('timeout', 'too slow')),
      },
    });
    send(1, 'later');
    send(2, 'later_fail');
    assert.strictEqual(answers().length, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [ok, fail] = answers();
    assert.ok(ok?.type === 'answer' && ok.ok && ok.result === 7);
    assert.ok(fail?.type === 'answer' && !fail.ok && fail.error.code === 'timeout');
  });

  test('ping still works and commands cannot shadow inherited names', () => {
    const { send, answers } = build({ commands: {} });
    send(1, 'ping');
    send(2, 'toString');
    const [ping, inherited] = answers();
    assert.ok(ping?.type === 'answer' && ping.ok);
    assert.ok(inherited?.type === 'answer' && !inherited.ok && inherited.error.code === 'unknown-command');
  });

  test('ignoreError is consulted: true drops the error event, false (or a throwing hook) records it', () => {
    let ignore: boolean | 'throw' = true;
    const { target, posted } = build({
      ignoreError: () => {
        if (ignore === 'throw') {
          throw new Error('hook failed');
        }
        return ignore;
      },
    });
    const errorEntries = () => posted.flatMap((message) => {
      const parsed = parsePageMessage(message);
      return parsed?.type === 'entries' ? parsed.entries : [];
    });
    target.fire('error', { message: 'Uncaught SyntaxError: x', filename: '', lineno: 0, colno: 0 });
    assert.strictEqual(errorEntries().length, 0);
    ignore = false;
    target.fire('error', { message: 'real', filename: '', lineno: 0, colno: 0 });
    ignore = 'throw';
    target.fire('error', { message: 'real 2', filename: '', lineno: 0, colno: 0 });
    // the batcher flushes error entries on a timer that this env never fires; check what is queued via pagehide
    target.fire('pagehide', {});
    assert.deepStrictEqual(errorEntries().map((entry) => entry.text), ['real', 'real 2']);
  });
});
