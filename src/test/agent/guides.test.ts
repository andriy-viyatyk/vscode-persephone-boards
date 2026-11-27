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
  test('every page is non-empty and the node lists overview, conventions and recipes', async () => {
    for (const [key, text] of Object.entries(GUIDE_PAGES)) {
      assert.ok(text.trim().length > 0, key);
    }
    const listing = (await adapter().invoke({ path: 'guides' })).blocks.join('\n');
    for (const key of ['overview', 'conventions', 'recipes']) {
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
});
