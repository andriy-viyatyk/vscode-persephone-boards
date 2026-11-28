import * as assert from 'assert';
import { MAX_REFS, PageCommandError, parseSnapshotArgs } from '../../debug/pageCommandProtocol';
import { takeSnapshot } from '../../webview/pageSnapshot';
import { RefTable } from '../../webview/pageTargets';
import { el, setup, type FakeNode } from './fakeDom';

function snap(env: ReturnType<typeof setup>['env'], args: Record<string, unknown> = {}, table = new RefTable()) {
  return { table, result: takeSnapshot(parseSnapshotArgs(args), table, env) };
}

function lines(text: string): string[] {
  return text.split('\n');
}

suite('pageSnapshot', () => {
  test('reproduces the documented outline', () => {
    const newTask = el('input', { type: 'text', placeholder: '...' }, [], { value: 'Buy milk' });
    newTask.labels = [el('label', {}, ['New task'])];
    const done = el('input', { type: 'checkbox' }, [], { checked: true });
    done.labels = [el('label', {}, ['done'])];
    const filter = el('select', {}, [], { value: 'all' });
    filter.labels = [el('label', {}, ['Filter'])];
    filter.options = [el('option', { value: 'all' }, ['all']), el('option', { value: 'open' }, ['open'])];
    const { env } = setup(
      el('h1', {}, ['Tasks']),
      newTask,
      el('button', {}, ['Add']),
      el('ul', {}, [el('li', {}, ['Buy milk', done, el('a', { href: 'docs.html#x' }, ['docs'])])]),
      filter,
      el('button', { disabled: '' }, ['Save']),
      el('div', {}, [el('span', {}, ['3 items left'])]),
    );
    env.pageTitle = 'Counter';
    const { result } = snap(env);
    assert.strictEqual(
      result.text,
      [
        'snapshot #1 "Counter" 6 refs  e1-e6',
        '- heading "Tasks" level=1',
        '- textbox "New task" [e1] value="Buy milk" placeholder="..."',
        '- button "Add" [e2]',
        '- list',
        '  - listitem "Buy milk"',
        '    - checkbox "done" [e3] checked',
        '    - link "docs" [e4] href="docs.html#x"',
        '- combobox "Filter" [e5] value="all" options=["all","open"]',
        '- button "Save" [e6] disabled',
        '- text "3 items left"',
      ].join('\n'),
    );
    assert.strictEqual(result.refs, 6);
    assert.strictEqual(result.truncated, false);
    assert.strictEqual(result.title, 'Counter');
  });

  test('names: aria-label, labelledby, label, alt, title, placeholder, content, 80-char cut', () => {
    const labelled = el('input', { type: 'text', 'aria-labelledby': 'lbl' });
    const { env } = setup(
      el('span', { id: 'lbl' }, ['From id']),
      el('button', { 'aria-label': 'Aria wins', title: 'ignored' }, ['text']),
      labelled,
      el('img', { alt: 'A cat' }),
      el('button', { title: 'Tip' }, []),
      el('input', { type: 'text', placeholder: 'Type here' }),
      el('button', {}, ['x'.repeat(100)]),
    );
    const out = lines(snap(env).result.text);
    assert.ok(out.includes('- button "Aria wins" [e1]'));
    assert.ok(out.includes('- textbox "From id" [e2]'));
    assert.ok(out.includes('- img "A cat"'));
    assert.ok(out.includes('- button "Tip" [e3]'));
    assert.ok(out.includes('- textbox "Type here" [e4]'));
    assert.ok(out.includes(`- button "${'x'.repeat(80)}..." [e5]`));
  });

  test('states: disabled, readonly, required, expanded, pressed, selected, href, iframe src; password value never printed', () => {
    const { env } = setup(
      el('input', { type: 'password', 'aria-label': 'Secret' }, [], { value: 'hunter2' }),
      el('input', { type: 'text', 'aria-label': 'Ro', readonly: '', required: '' }, [], { value: 'v' }),
      el('button', { 'aria-expanded': 'false', 'aria-pressed': 'true' }, ['Menu']),
      el('iframe', { src: 'inner.html' }),
      el('textarea', { 'aria-label': 'Notes' }, [], { value: 'n'.repeat(100) }),
    );
    const text = snap(env).result.text;
    assert.ok(!text.includes('hunter2'));
    assert.ok(text.includes('- textbox "Secret" [e1]\n'));
    assert.ok(text.includes('- textbox "Ro" [e2] value="v" readonly required'));
    assert.ok(text.includes('- button "Menu" [e3] expanded=false pressed'));
    assert.ok(text.includes('- iframe src="inner.html"'));
    assert.ok(text.includes(`value="${'n'.repeat(80)}..."`));
  });

  test('bare wrappers collapse; their text prints at the parent indent', () => {
    const { env } = setup(el('div', {}, [el('div', {}, [el('p', {}, ['Hello'])])]), el('section', {}, [el('button', {}, ['Go'])]));
    assert.deepStrictEqual(lines(snap(env).result.text).slice(1), ['- text "Hello"', '- button "Go" [e1]']);
  });

  test('ref rule: what gets a ref and what does not', () => {
    const pointerParent = el('div', {}, [el('span', {}, ['child'])]);
    const { env } = setup(
      el('a', { href: '#x' }, ['link']),
      el('a', {}, ['no href']),
      el('input', { type: 'hidden' }),
      el('div', { contenteditable: '' }, ['edit']),
      el('div', { contenteditable: 'false' }, ['no edit']),
      el('div', { tabindex: '0' }, ['tab0']),
      el('div', { tabindex: '-1' }, ['tabneg']),
      el('div', { role: 'tab' }, ['role tab']),
      el('div', { role: 'heading' }, ['role heading']),
      el('div', { onclick: 'x()' }, ['onclick']),
      el('label', { for: 'q' }, ['label']),
      el('summary', {}, ['sum']),
      pointerParent,
    );
    env.styles.set(pointerParent, { cursor: 'pointer' });
    env.styles.set(pointerParent.childNodes[0], { cursor: 'pointer' });
    const text = snap(env).result.text;
    assert.ok(text.includes('link "link" [e1]'));
    assert.ok(!text.includes('no href" ['));
    assert.ok(text.includes('div "edit" [e2]'));
    assert.ok(!text.includes('no edit" ['));
    assert.ok(text.includes('div "tab0" [e3]'));
    assert.ok(!text.includes('tabneg" ['));
    assert.ok(text.includes('tab "role tab" [e4]'));
    assert.ok(!text.includes('role heading" ['));
    assert.ok(text.includes('div "onclick" [e5]'));
    assert.ok(!text.includes('label" ['));
    assert.ok(text.includes('button "sum" [e6]'));
    // the pointer-cursor parent gets the ref, its pointer-cursor child does not
    assert.ok(text.includes('div "child" [e7]'));
    assert.strictEqual(text.split('\n').filter((line) => line.includes('[e')).length, 7);
  });

  test('hidden elements are absent (every rule); a visibility:hidden parent still shows its visible child', () => {
    const hiddenParent = el('div', {}, [el('button', {}, ['child shown'])]);
    const hiddenText = el('p', {}, ['H5 hidden text']);
    const zero = el('button', {}, ['zero size']);
    const { env } = setup(
      el('button', { hidden: '' }, ['H1']),
      el('button', { 'aria-hidden': 'true' }, ['H2']),
      el('button', { inert: '' }, ['H3']),
      el('button', {}, ['H4']),
      el('script', {}, ['var s']),
      hiddenParent,
      hiddenText,
      zero,
      el('button', {}, ['shown']),
    );
    env.styles.set(env.body.childNodes[3], { display: 'none' });
    env.styles.set(hiddenParent, { visibility: 'hidden' });
    env.styles.set(hiddenText, { visibility: 'hidden' });
    env.rects.set(zero, { width: 0, height: 0 });
    const text = snap(env).result.text;
    for (const word of ['H1', 'H2', 'H3', 'H4', 'H5', 'var s', 'zero size']) {
      assert.ok(!text.includes(word), word);
    }
    assert.ok(text.includes('button "child shown"'));
    assert.ok(text.includes('button "shown"'));
  });

  test('page not laid out: size rule off and the header says so', () => {
    const zero = el('button', {}, ['zero']);
    const { env } = setup(zero);
    env.bodyRect = { width: 0, height: 0 };
    env.rects.set(zero, { width: 0, height: 0 });
    const { result } = snap(env);
    assert.ok(result.text.startsWith('snapshot #1 "Test page" 1 refs  e1 (page not laid out, size check skipped)'));
    assert.ok(result.text.includes('button "zero"'));
  });

  test('selector root, and its errors', () => {
    const { env } = setup(el('div', { id: 'box' }, [el('button', {}, ['in'])]), el('button', {}, ['out']));
    const text = snap(env, { selector: '#box' }).result.text;
    assert.ok(text.includes('"in"') && !text.includes('"out"'));
    assert.throws(() => snap(env, { selector: '#nope' }), (error: unknown) => error instanceof PageCommandError && error.code === 'not-found');
    assert.throws(() => snap(env, { selector: 'a!!b' }), (error: unknown) => error instanceof PageCommandError && error.code === 'invalid-selector');
  });

  test('a failed snapshot does not invalidate the refs of the last good one', () => {
    const { env } = setup(el('button', {}, ['b']));
    const table = new RefTable();
    snap(env, {}, table);
    assert.throws(() => snap(env, { selector: '#nope' }, table));
    assert.ok(table.resolve('e1'));
  });

  test('maxDepth counts printed levels; collapsed wrappers are free', () => {
    const { env } = setup(el('ul', {}, [el('li', {}, [el('div', {}, [el('div', {}, [el('ul', {}, [el('li', {}, ['deep'])])])])])]));
    const shallow = snap(env, { maxDepth: 2 }).result;
    assert.ok(shallow.truncated);
    assert.ok(shallow.text.includes('maxDepth 2 reached'));
    assert.ok(!shallow.text.includes('listitem "deep"'));
    const full = snap(env, { maxDepth: 4 }).result;
    assert.ok(full.text.includes('listitem "deep"'));
    assert.ok(!full.truncated);
  });

  test('truncation is line-aligned, counts the omitted lines and issues refs only for printed lines', () => {
    const buttons: FakeNode[] = [];
    for (let index = 0; index < 100; index++) {
      buttons.push(el('button', {}, [`Button number ${index}`]));
    }
    const { env } = setup(...buttons);
    const { result, table } = snap(env, { maxLength: 600 });
    const all = lines(result.text);
    const note = all[all.length - 1];
    assert.ok(result.truncated);
    const printed = all.length - 2;
    assert.ok(/^\.\.\. truncated: (\d+) more lines/.test(note), note);
    assert.strictEqual(Number(/(\d+) more lines/.exec(note)?.[1]) + printed, 100);
    assert.strictEqual(result.refs, printed);
    assert.ok(all[0].endsWith(`e1-e${printed}`));
    assert.throws(() => table.resolve(`e${printed + 1}`), (error: unknown) => error instanceof PageCommandError);
    assert.ok(all.slice(1, -1).every((line) => line.startsWith('- button')), 'no partial line');
  });

  test('the ref cap is 300 and says so', () => {
    const buttons: FakeNode[] = [];
    for (let index = 0; index < MAX_REFS + 20; index++) {
      buttons.push(el('button', {}, ['b']));
    }
    const { env } = setup(...buttons);
    const { result } = snap(env, { maxLength: 40_000 });
    assert.strictEqual(result.refs, MAX_REFS);
    assert.ok(result.text.includes(`refs capped at ${MAX_REFS}`));
  });

  test('select prints at most 10 options; text is cut at 120 characters', () => {
    const select = el('select', { 'aria-label': 'S' }, [], { value: 'o0' });
    select.options = Array.from({ length: 12 }, (_, index) => el('option', { value: `o${index}` }, [`o${index}`]));
    const { env } = setup(select, el('p', {}, ['t'.repeat(150)]));
    const text = snap(env).result.text;
    assert.ok(text.includes('options=["o0","o1","o2","o3","o4","o5","o6","o7","o8","o9",...+2]'));
    assert.ok(text.includes(`text "${'t'.repeat(120)}..."`));
  });

  test('refs continue across snapshots and each snapshot replaces the table', () => {
    const { env } = setup(el('button', {}, ['one']));
    const table = new RefTable();
    snap(env, {}, table);
    const second = snap(env, {}, table).result;
    assert.ok(second.text.startsWith('snapshot #2 "Test page" 1 refs  e2'));
    assert.throws(() => table.resolve('e1'), (error: unknown) => error instanceof PageCommandError && error.code === 'stale-ref');
  });
});
