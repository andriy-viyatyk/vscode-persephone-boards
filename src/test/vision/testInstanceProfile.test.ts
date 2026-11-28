import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FORCED_SETTINGS, ProfileLock, readLogTail, removeStalePortFile, SEEDED_SETTINGS, seedSettings } from '../../vision/testInstanceProfile';

suite('testInstanceProfile', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-profile-'));
  });
  teardown(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const settingsFile = () => path.join(dir, 'user', 'User', 'settings.json');

  test('seeded keys are added without overwriting a user value; forced keys always win', () => {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ 'workbench.startupEditor': 'welcomePage', 'security.workspace.trust.enabled': true, 'my.own': 1 }));
    assert.deepStrictEqual(seedSettings(path.join(dir, 'user'), fs), {});
    const written = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    assert.strictEqual(written['workbench.startupEditor'], 'welcomePage');
    assert.strictEqual(written['my.own'], 1);
    assert.strictEqual(written['security.workspace.trust.enabled'], FORCED_SETTINGS['security.workspace.trust.enabled']);
    assert.strictEqual(written['window.dialogStyle'], 'custom');
    for (const key of Object.keys(SEEDED_SETTINGS)) {
      assert.ok(key in written, key);
    }
  });

  test('a missing settings file is created; an unparsable one is left alone with a note', () => {
    seedSettings(path.join(dir, 'user'), fs);
    assert.ok(fs.existsSync(settingsFile()));
    fs.writeFileSync(settingsFile(), '{ // a comment\n "a": 1 }');
    const before = fs.readFileSync(settingsFile(), 'utf8');
    const result = seedSettings(path.join(dir, 'user'), fs);
    assert.ok(result.note?.includes('settings.json'));
    assert.strictEqual(fs.readFileSync(settingsFile(), 'utf8'), before);
  });

  test('the stale DevToolsActivePort file is removed', () => {
    const user = path.join(dir, 'user');
    fs.mkdirSync(user, { recursive: true });
    fs.writeFileSync(path.join(user, 'DevToolsActivePort'), '1\n/devtools/browser/x');
    removeStalePortFile(user, fs);
    assert.ok(!fs.existsSync(path.join(user, 'DevToolsActivePort')));
    removeStalePortFile(user, fs); // absent: no error
  });

  test('lock: acquire, live-pid conflict, stale takeover, release', () => {
    const file = path.join(dir, 'instance.lock');
    const alive = new Set<number>();
    const mine = new ProfileLock(file, fs, (pid) => alive.has(pid), 100);
    assert.deepStrictEqual(mine.acquire(), { ok: true });
    mine.setPid(555);
    alive.add(555);
    const other = new ProfileLock(file, fs, (pid) => alive.has(pid), 200);
    const conflict = other.acquire();
    assert.strictEqual(conflict.ok, false);
    assert.ok(!conflict.ok && conflict.message.includes('already running for this profile (pid 555'));
    assert.strictEqual(other.orphan()?.pid, 555);
    alive.delete(555); // the child is gone: the file is stale
    assert.deepStrictEqual(other.acquire(), { ok: true });
    mine.release(); // not ours any more: leaves the new owner's file
    assert.ok(fs.existsSync(file));
    other.release();
    assert.ok(!fs.existsSync(file));
  });

  test('lock: a launch in progress in another live window conflicts', () => {
    const file = path.join(dir, 'instance.lock');
    fs.writeFileSync(file, JSON.stringify({ pid: 0, ownerPid: 300, startedAt: 'x' }));
    const lock = new ProfileLock(file, fs, (pid) => pid === 300, 100);
    const result = lock.acquire();
    assert.ok(!result.ok && result.message.includes('being started'));
  });

  test('readLogTail returns the last lines of the newest main.log', () => {
    const user = path.join(dir, 'user');
    for (const [session, lines] of [['20200101T000000', 'old'], ['20240101T000000', 'a\nb\nc\nd']] as const) {
      fs.mkdirSync(path.join(user, 'logs', session), { recursive: true });
      fs.writeFileSync(path.join(user, 'logs', session, 'main.log'), lines);
    }
    assert.strictEqual(readLogTail(user, fs, 2), 'c\nd');
    assert.strictEqual(readLogTail(path.join(dir, 'nothing'), fs), '');
  });
});
