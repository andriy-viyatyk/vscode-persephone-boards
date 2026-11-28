import * as assert from 'assert';
import { SessionPicks } from '../../permissions/sessionPicks';

suite('SessionPicks', () => {
  test('files are exact; folders contain what is below them', () => {
    const picks = new SessionPicks('linux');
    assert.ok(!picks.hasFile('/ws/a.txt') && !picks.insideFolder('/ws/a.txt'));
    picks.addFile('/ws/a.txt');
    picks.addFolder('/ws/dir');
    assert.ok(picks.hasFile('/ws/a.txt'));
    assert.ok(!picks.hasFile('/ws/a.txt/child') && !picks.hasFile('/ws/b.txt'));
    assert.ok(!picks.insideFolder('/ws/a.txt'), 'a picked file is not a picked folder');
    assert.ok(picks.insideFolder('/ws/dir'));
    assert.ok(picks.insideFolder('/ws/dir/sub/deep.txt'));
    assert.ok(!picks.hasFile('/ws/dir/x.txt'), 'a file below a folder is not a picked file');
  });

  test('containment is on a separator boundary: /ws2 is not in /ws', () => {
    const picks = new SessionPicks('linux');
    picks.addFolder('/ws');
    assert.ok(picks.insideFolder('/ws/a'));
    assert.ok(!picks.insideFolder('/ws2'));
    assert.ok(!picks.insideFolder('/ws2/a'));
    assert.ok(!picks.insideFolder('/w'));
  });

  test('case-insensitive on win32 and darwin, case-sensitive elsewhere', () => {
    for (const platform of ['win32', 'darwin'] as const) {
      const picks = new SessionPicks(platform);
      picks.addFolder(platform === 'win32' ? 'C:\\Users\\Me\\Docs' : '/Users/Me/Docs');
      picks.addFile(platform === 'win32' ? 'C:\\Users\\Me\\a.TXT' : '/Users/Me/a.TXT');
      assert.ok(picks.insideFolder(platform === 'win32' ? 'c:\\users\\me\\docs\\x.md' : '/users/me/docs/x.md'), platform);
      assert.ok(picks.hasFile(platform === 'win32' ? 'c:\\users\\me\\A.txt' : '/users/me/a.txt'), platform);
    }
    const linux = new SessionPicks('linux');
    linux.addFolder('/Docs');
    linux.addFile('/A.txt');
    assert.ok(!linux.insideFolder('/docs/x'));
    assert.ok(!linux.hasFile('/a.txt'));
  });

  test('hasFolder is the exact picked folder, not something below it', () => {
    const picks = new SessionPicks('linux');
    picks.addFolder('/ws/dir');
    assert.ok(picks.hasFolder('/ws/dir'));
    assert.ok(!picks.hasFolder('/ws/dir/sub') && !picks.hasFolder('/ws'));
    const win = new SessionPicks('win32');
    win.addFolder('C:\\Docs');
    assert.ok(win.hasFolder('c:\\docs'));
  });

  test('clear forgets everything', () => {
    const picks = new SessionPicks('linux');
    picks.addFile('/a');
    picks.addFolder('/d');
    picks.clear();
    assert.ok(!picks.hasFile('/a') && !picks.insideFolder('/d/x'));
    picks.addFile('/a');
    assert.ok(picks.hasFile('/a'));
  });
});
