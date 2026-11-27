import * as assert from 'assert';
import { ExecutionLog } from '../../agent/executionLog';
import { ControlStripper, OutputTail, stripTerminalControl } from '../../agent/terminalOutput';

const ESC = '\u001b';
const BEL = '\u0007';

suite('terminalOutput', () => {
  test('CSI colours, cursor movement and erase are removed', () => {
    assert.strictEqual(stripTerminalControl(`${ESC}[38;5;9mred${ESC}[m plain ${ESC}[2K${ESC}[1;1Hdone`), 'red plain done');
  });

  test('OSC 633, title and hyperlink sequences, BEL and ST terminated', () => {
    assert.strictEqual(stripTerminalControl(`${ESC}]633;C${BEL}hi${ESC}]0;title${ESC}\\!${ESC}]8;;http://x${BEL}link${ESC}]8;;${BEL}`), 'hi!link');
    assert.strictEqual(stripTerminalControl(`a${BEL}b`), 'ab');
  });

  test('other ESC sequences and CRLF', () => {
    assert.strictEqual(stripTerminalControl(`${ESC}(Bx${ESC}=y\r\nz\r\n`), 'xy\nz\n');
  });

  test('a progress line redrawn with carriage returns collapses to its last state', () => {
    assert.strictEqual(stripTerminalControl('10%\r50%\r100%\r\nready\r\n'), '100%\nready\n');
    assert.strictEqual(stripTerminalControl('a\r\r\nb'), 'a\nb');
  });

  test('an escape cut at a chunk boundary is held back', () => {
    const stripper = new ControlStripper();
    const parts = [`x${ESC}`, '[38;5', ';9my', `${ESC}]633;`, `C${BEL}z`];
    assert.strictEqual(parts.map((part) => stripper.push(part)).join(''), 'xyz');
    const tail = new OutputTail(100);
    tail.push(`ab${ESC}[3`);
    tail.push('1mcd');
    assert.strictEqual(tail.text(), 'abcd');
  });

  test('OutputTail keeps head and tail and counts the dropped middle', () => {
    const tail = new OutputTail(40);
    tail.push('H'.repeat(10));
    tail.push('m'.repeat(100));
    tail.push('T'.repeat(30));
    assert.strictEqual(tail.droppedChars, 100);
    const text = tail.text();
    assert.ok(text.startsWith('H'.repeat(10)), text);
    assert.ok(text.endsWith('T'.repeat(30)), text);
    assert.ok(text.includes('100 characters omitted'), text);
    const small = new OutputTail(40);
    small.push('hello\r\n');
    assert.strictEqual(small.text(), 'hello');
    assert.strictEqual(small.droppedChars, 0);
  });

  test('ExecutionLog: per-terminal cap, total cap drops the oldest, clear', () => {
    const record = (command: string, size = 1) => ({ command, startedAt: 1, endedAt: 2, exitCode: 0, output: 'x'.repeat(size), droppedChars: 0 });
    const log = new ExecutionLog(3, 1000);
    for (let i = 0; i < 5; i++) {
      log.add('t1', record(`c${i}`));
    }
    assert.deepStrictEqual(log.get('t1').map((item) => item.command), ['c2', 'c3', 'c4']);
    log.add('t2', record('other', 400));
    log.add('t1', record('big', 400));
    log.add('t2', record('last', 400));
    assert.ok(log.totalChars() <= 1000, String(log.totalChars()));
    assert.ok(!log.get('t1').some((item) => item.command === 'c2'), 'the oldest went first');
    assert.strictEqual(log.get('t2').at(-1)?.command, 'last');
    log.clear('t2');
    assert.strictEqual(log.count('t2'), 0);
    log.clear();
    assert.strictEqual(log.count('t1'), 0);
  });
});
