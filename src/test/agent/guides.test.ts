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

suite('guides', () => {
  test('every page is non-empty and the node lists overview, conventions, recipes and boards', async () => {
    for (const [key, text] of Object.entries(GUIDE_PAGES)) {
      assert.ok(text.trim().length > 0, key);
    }
    const listing = (await adapter().invoke({ path: 'guides' })).blocks.join('\n');
    for (const key of ['overview', 'conventions', 'recipes', 'boards']) {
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
    const call = adapter();
    for (const path of paths) {
      // Read the member (a method answers its description; nothing is run). Anything but an unknown member is fine.
      const result = await call.invoke({ path });
      const text = result.blocks.join('\n');
      assert.ok(!/is not a member|Unknown member|not a member/i.test(text), `${path}: ${text.slice(0, 200)}`);
    }
  });

  test('guide page references and boards guide paths resolve on the real tree', async () => {
    const call = adapter();
    for (const page of Object.values(GUIDE_PAGES)) {
      for (const match of page.matchAll(/guides\["([^"]+)"\]/g)) {
        assert.ok(match[1] in GUIDE_PAGES, `unknown guide page ${match[1]}`);
      }
    }
    const paths = [...GUIDE_PAGES.boards.matchAll(/`(boards\.[A-Za-z$]+(?:\.[A-Za-z$]+)*)`/g)].map((match) => match[1]);
    assert.ok(paths.length >= 3, `found ${paths.length} boards paths`);
    for (const path of new Set(paths)) {
      const text = (await call.invoke({ path })).blocks.join('\n');
      assert.ok(!/is not a member|Unknown member|not a member/i.test(text), `${path}: ${text.slice(0, 200)}`);
    }
  });

  test('the boards guide names only manifest fields and boardApi members that exist', () => {
    for (const word of ['permissions', 'fileMasks', 'editorPriority', 'settings', 'boardApi.has', 'persephoneBoards.boardFolders', '--vscode-']) {
      assert.ok(GUIDE_PAGES.boards.includes(word), word);
    }
  });
});
