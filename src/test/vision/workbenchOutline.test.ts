import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { MAX_REFS, buildOutline, takeOutline, type AxNode } from '../../vision/workbenchOutline';
import { FakeCdp } from './fakeCdp';

const fixturePath = path.resolve(__dirname, '..', '..', '..', 'src', 'test', 'vision', 'fixtures', 'workbench-ax.json');
const fixture = (JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as { nodes: AxNode[] }).nodes;
const viewport = { width: 1440, height: 902 };
const options = { maxLength: 30_000, maxDepth: 12, title: 'Welcome - sample - Visual Studio Code', viewport };

const GOLDEN = `outline #1 "Welcome - sample - Visual Studio Code" 23 refs w1-w23, 1440x902 css px
- RootWebArea "Welcome - sample - Visual Studio Code"
  - application "Code"
    - menubar "Application Menu"
      - menuitem "File" [w1] collapsed
      - menuitem "Edit" [w2] collapsed
      - menuitem "Selection" [w3] collapsed
      - menuitem "View" [w4] collapsed
      - menuitem "Go" [w5] collapsed
      - menuitem "Run" [w6] collapsed
      - menuitem "Terminal" [w7] collapsed
      - menuitem "Help" [w8] collapsed
    - tablist "Active View Switcher"
      - tab "Explorer" [w9] selected
      - tab "Search" [w10]
      - tab "Source Control" [w11]
    - heading "Explorer" level 2
    - tree "Files Explorer"
      - treeitem "lines.txt" [w12] focused selected level 1
      - treeitem "readme.md" [w13] level 1
      - treeitem "sub" [w14] expanded level 1
      - treeitem "nested.md" [w15] level 2
    - tablist "Editor Tabs"
      - tab "readme.md" [w16] selected
        - StaticText "Dirty"
      - tab "Network Board" [w17]
    - main "Editor"
      - webview (board page or view: use screen.screenshot, or pages[...].snapshot)
    - textbox "Search" disabled
    - button "Go" disabled
    - button "A very long label A very long label A very long label A very long label A very long label A very long label A very long ..." [w18]
    - dialog "Allow Network Board to use extra permissions?"
      - button "Allow" [w19]
      - button "Deny" [w20] focused
      - checkbox "Remember" [w21] checked
    - status "Status Bar"
      - button "Toggle Primary Side Bar" [w22]
      - button "Notifications" [w23]`;

suite('buildOutline', () => {
  test('golden text for the trimmed workbench tree', () => {
    const outline = buildOutline(fixture, options, 0);
    assert.strictEqual(outline.text, GOLDEN);
  });

  test('refs only on clickable, enabled elements; numbered from w1; the table matches the text', () => {
    const outline = buildOutline(fixture, options, 0);
    const lines = outline.text.split('\n');
    const withRef = lines.filter((line) => /\[w\d+\]/.test(line));
    assert.strictEqual(withRef.length, outline.refs.size);
    assert.ok(outline.refs.has('w1') && outline.refs.has(`w${outline.refs.size}`) && !outline.refs.has(`w${outline.refs.size + 1}`));
    for (const line of lines) {
      if (/disabled/.test(line)) {
        assert.ok(!/\[w\d+\]/.test(line), line);
      }
    }
    const first = outline.refs.get('w1');
    assert.deepStrictEqual([first?.role, first?.name], ['menuitem', 'File']);
    assert.strictEqual(typeof first?.backendNodeId, 'number');
    assert.ok(lines[0].startsWith('outline #1 "Welcome - sample - Visual Studio Code" '));
    assert.ok(lines[0].includes(`${outline.refs.size} refs w1-w${outline.refs.size}`) && lines[0].endsWith('1440x902 css px'));
  });

  test('StaticText that repeats its parent and InlineTextBox / LineBreak / empty text are dropped; a name that differs stays', () => {
    const text = buildOutline(fixture, options, 0).text;
    assert.ok(!text.includes('InlineTextBox') && !text.includes('LineBreak'));
    assert.strictEqual(text.split('\n').filter((line) => line.includes('StaticText "File"')).length, 0);
    assert.ok(text.includes('StaticText "Dirty"'));
    assert.ok(!text.includes('StaticText ""'));
  });

  test('icon-font glyphs (private-use characters) are not text: a StaticText of only a codicon is dropped', () => {
    const nodes: AxNode[] = [
      { nodeId: '1', role: { value: 'button' }, name: { value: 'Close' }, childIds: ['2'] } as AxNode,
      { nodeId: '2', parentId: '1', role: { value: 'StaticText' }, name: { value: '' } } as AxNode,
    ];
    const text = buildOutline(nodes, options, 0).text;
    assert.ok(text.includes('button "Close"'), text);
    assert.ok(!text.includes('StaticText'), text);
  });

  test('an ignored node is skipped but its children are walked; generic wrappers do not indent', () => {
    const text = buildOutline(fixture, options, 0).text;
    assert.ok(/\n {4}- heading "Explorer" level 2\n/.test(text), text);
    assert.ok(/\n {4}- menubar "Application Menu"\n/.test(text));
  });

  test('an Iframe is one line and its children are never walked', () => {
    const text = buildOutline(fixture, options, 0).text;
    assert.ok(text.includes('- webview (board page or view: use screen.screenshot, or pages[...].snapshot)'));
    assert.ok(!text.includes('Increment') && !text.includes('"Board"'));
  });

  test('states: selected, focused, expanded, collapsed, checked, level', () => {
    const text = buildOutline(fixture, options, 0).text;
    assert.ok(text.includes('treeitem "lines.txt"') && /treeitem "lines\.txt" \[w\d+\] focused selected level 1/.test(text));
    assert.ok(/treeitem "sub" \[w\d+\] expanded level 1/.test(text));
    assert.ok(/menuitem "File" \[w1\] collapsed/.test(text));
    assert.ok(/checkbox "Remember" \[w\d+\] checked/.test(text));
  });

  test('long names are cut at 120 characters', () => {
    const text = buildOutline(fixture, options, 0).text;
    const line = text.split('\n').find((candidate) => candidate.includes('A very long label'))!;
    assert.ok(line.includes('...') && line.length < 200, line);
  });

  test('maxLength drops lines from the end, with their refs, and says how many', () => {
    const full = buildOutline(fixture, options, 0);
    const cut = buildOutline(fixture, { ...options, maxLength: 800 }, 0);
    assert.strictEqual(cut.truncated, true);
    assert.match(cut.text, /\.\.\. truncated: \d+ more lines \(raise maxLength or maxDepth\)$/);
    assert.ok(cut.refs.size < full.refs.size);
    assert.ok(cut.text.split('\n').filter((line) => /\[w\d+\]/.test(line)).length === cut.refs.size);
    assert.ok(cut.text.length < 1100);
  });

  test('maxDepth cuts the tree and says so', () => {
    const shallow = buildOutline(fixture, { ...options, maxDepth: 2 }, 0);
    assert.strictEqual(shallow.truncated, true);
    assert.match(shallow.text, /some nodes below depth 2 are not shown/);
    assert.ok(!shallow.text.includes('menuitem'));
  });

  test('refs are capped at 400 with a note; numbering restarts per outline and the outline number counts up', () => {
    const wide: AxNode[] = [{ nodeId: 'r', role: { value: 'RootWebArea' }, childIds: [], backendDOMNodeId: 1 }];
    for (let i = 0; i < 450; i++) {
      wide[0].childIds!.push(`b${i}`);
      wide.push({ nodeId: `b${i}`, parentId: 'r', role: { value: 'button' }, name: { value: `B${i}` }, childIds: [], backendDOMNodeId: 1000 + i });
    }
    const capped = buildOutline(wide, options, 3);
    assert.strictEqual(capped.number, 4);
    assert.strictEqual(capped.refs.size, MAX_REFS);
    assert.match(capped.text, /\.\.\. refs capped at 400$/);
    assert.ok(capped.text.includes('[w400]') && !capped.text.includes('[w401]'));
    assert.ok(buildOutline(fixture, options, capped.number).text.includes('[w1]'));
  });
});

suite('takeOutline', () => {
  test('enables the domain, reads the tree and the title, and always disables it again', async () => {
    const cdp = new FakeCdp()
      .onTarget('w', 'Accessibility.enable', () => ({}))
      .onTarget('w', 'Accessibility.getFullAXTree', () => ({ nodes: fixture }))
      .onTarget('w', 'Runtime.evaluate', () => ({ result: { value: 'Title X' } }))
      .onTarget('w', 'Accessibility.disable', () => ({}));
    const session = await cdp.attach('w');
    const outline = await takeOutline(session, { maxLength: 12_000, maxDepth: 12, viewport }, 0);
    assert.ok(outline.text.startsWith('outline #1 "Title X"'));
    assert.deepStrictEqual(cdp.calls.map((call) => call.method), ['Accessibility.enable', 'Accessibility.getFullAXTree', 'Runtime.evaluate', 'Accessibility.disable']);

    const failing = new FakeCdp()
      .onTarget('w', 'Accessibility.enable', () => ({}))
      .onTarget('w', 'Accessibility.getFullAXTree', () => {
        throw new Error('boom');
      })
      .onTarget('w', 'Accessibility.disable', () => ({}));
    await assert.rejects(takeOutline(await failing.attach('w'), { maxLength: 12_000, maxDepth: 12, viewport }, 0), /boom/);
    assert.strictEqual(failing.callsOf('Accessibility.disable').length, 1);
  });
});
