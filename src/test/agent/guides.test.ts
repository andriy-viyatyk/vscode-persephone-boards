import * as assert from 'assert';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import { createCallAdapter } from '../../agent/callAdapter';
import { GUIDE_PAGES } from '../../agent/guides/guidePages';
import { SeenKindsSession } from '../../agent/seenKindsSession';

function adapter() {
  return createCallAdapter({ root: createAgentTree(), isTrusted: () => true, session: new SeenKindsSession() });
}

function pathsIn(page: string): string[] {
  return [...page.matchAll(/path: `([^`]+)`/g)].map((match) => match[1]);
}

// The inner path of every `testInstance.call` step: the first JSON arg, without its literal call arguments.
function innerPathsIn(page: string): string[] {
  const inner: string[] = [];
  for (const match of page.matchAll(/path: `testInstance\.call` args: `([^`]+)`/g)) {
    const args = JSON.parse(match[1]) as unknown[];
    inner.push(String(args[0]).replace(/\(.*\)$/, ''));
  }
  return inner;
}

async function assertResolve(paths: string[]): Promise<void> {
  const call = adapter();
  for (const path of paths) {
    // Read the member (a method answers its description; nothing is run). Anything but an unknown member is fine.
    const text = (await call.invoke({ path })).blocks.join('\n');
    assert.ok(!/is not a member|Unknown member|not a member/i.test(text), `${path}: ${text.slice(0, 200)}`);
  }
}

suite('guides', () => {
  test('every page is non-empty and the node lists overview, conventions, recipes and boards', async () => {
    for (const [key, text] of Object.entries(GUIDE_PAGES)) {
      assert.ok(text.trim().length > 0, key);
    }
    const listing = (await adapter().invoke({ path: 'guides' })).blocks.join('\n');
    for (const key of ['overview', 'conventions', 'recipes', 'boards', 'boards-api', 'vision']) {
      assert.ok(listing.includes(key), key);
    }
  });

  test('the overview lists every area', () => {
    for (const entry of NODE_ENTRIES) {
      assert.ok(GUIDE_PAGES.overview.includes(`- ${entry.name}:`), entry.name);
    }
  });

  test('every recipe path resolves on the real tree', async () => {
    const paths = pathsIn(GUIDE_PAGES.recipes);
    assert.ok(paths.length >= 15, `found ${paths.length} recipe paths`);
    await assertResolve(paths);
    const inner = innerPathsIn(GUIDE_PAGES.recipes);
    assert.ok(inner.length >= 3, `found ${inner.length} inner paths`);
    await assertResolve(inner);
  });

  test('the recipe for changing the default editor of a file type is there and says what an agent needs', () => {
    const recipe = GUIDE_PAGES.recipes.slice(GUIDE_PAGES.recipes.indexOf('## Change the default editor of a file type'));
    assert.ok(recipe.startsWith('## Change the default editor of a file type'));
    const section = recipe.split('\n## ')[0];
    for (const word of ['settings["workbench.editorAssociations"]', 'settings.update', '"user"', '"default"', 'persephoneBoards.editor', 'never re-applied']) {
      assert.ok(section.includes(word), word);
    }
    assert.ok(section.includes('persephoneBoards.binaryEditor'));
    assert.ok(GUIDE_PAGES['boards-api'].includes('persephoneBoards.binaryEditor'));
    assert.ok(GUIDE_PAGES['boards-api'].includes('encoding: "binary"'));
    assert.ok(GUIDE_PAGES.boards.includes('bytes-board'));
    assert.ok(GUIDE_PAGES.boards.includes('guides["recipes"]'));
    assert.ok(!GUIDE_PAGES.boards.includes('asks to be the default editor'));
  });

  test('every vision guide path and inner forwarded path resolves on the real tree', async () => {
    const paths = pathsIn(GUIDE_PAGES.vision);
    assert.ok(paths.length >= 8, `found ${paths.length} vision paths`);
    await assertResolve(paths);
    const inner = innerPathsIn(GUIDE_PAGES.vision);
    assert.ok(inner.length >= 3, `found ${inner.length} inner paths`);
    await assertResolve(inner);
  });

  test('the vision guide teaches the in-window screenshot and when to use the test instance', () => {
    for (const word of ['boards.pages["p1"].screenshot()', 'Two ways to see a board', 'pixel exact', 'untrusted', 'fullPage']) {
      assert.ok(GUIDE_PAGES.vision.includes(word), word);
    }
    assert.ok(GUIDE_PAGES.overview.includes('boards.pages["p1"].screenshot()'));
  });

  test('the vision guide names the rules an agent must know', () => {
    for (const word of ['window_css', 'Restricted Mode', 'untrusted', 'w..', 'e..', 'not a sandbox', 'minimized', '3 s', 'JSON']) {
      assert.ok(GUIDE_PAGES.vision.toLowerCase().includes(word.toLowerCase()), word);
    }
  });

  test('guide page references and boards guide paths resolve on the real tree', async () => {
    const call = adapter();
    for (const page of Object.values(GUIDE_PAGES)) {
      for (const match of page.matchAll(/guides\["([^"]+)"\]/g)) {
        assert.ok(match[1] in GUIDE_PAGES, `unknown guide page ${match[1]}`);
      }
    }
    const paths = [...(GUIDE_PAGES.boards + GUIDE_PAGES['boards-api']).matchAll(/`(boards\.[A-Za-z$]+(?:\.[A-Za-z$]+)*)`/g)].map((match) => match[1]);
    assert.ok(paths.length >= 3, `found ${paths.length} boards paths`);
    for (const path of new Set(paths)) {
      const text = (await call.invoke({ path })).blocks.join('\n');
      assert.ok(!/is not a member|Unknown member|not a member/i.test(text), `${path}: ${text.slice(0, 200)}`);
    }
  });

  test('the boards guide names the manifest fields, the portability rules and the persephone entry points', () => {
    for (const word of [
      'permissions', 'fileMasks', 'editorPriority', 'editorKind', 'settings', 'minBridgeVersion', 'board-base.css', '--p-*',
      'persephone.storage', 'persephone.version', 'persephone.fetch', 'persephoneBoards.boardFolders',
    ]) {
      assert.ok(GUIDE_PAGES.boards.includes(word), word);
    }
    assert.ok(!GUIDE_PAGES.boards.includes('--vscode-'), 'the boards guide must not teach the VS Code theme variables');
    assert.ok(!GUIDE_PAGES.boards.includes(['board', 'Api'].join('')));
  });

  test('the boards-api guide has the absent list, the version table and the VS Code limits', () => {
    for (const word of ['absent', 'persephone.x?.()', 'minBridgeVersion', 'var.delete', 'ENOENT', 'content-host', 'persephone.fetch', 'Simple Browser', '64 MiB', 'node:sqlite', 'persephone.aiVision.expose']) {
      assert.ok(GUIDE_PAGES['boards-api'].includes(word), word);
    }
    assert.ok(!GUIDE_PAGES['boards-api'].includes(['board', 'Api'].join('')));
  });
});
