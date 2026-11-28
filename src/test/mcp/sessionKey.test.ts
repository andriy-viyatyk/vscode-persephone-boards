import * as assert from 'assert';
import { createAgentTree } from '../../agent/agentTree';
import type { AgentMember } from '../../agent/agentMember';
import { loadAiVision } from '../../agent/aiVisionLoader';
import { isSessionEligible, SESSION_ELIGIBLE_KEYS, sessionKeyOf } from '../../mcp/sessionKey';
import { boardRecord, FakeBoardsPort, FakePagesPort, pageRecord } from '../agent/fakeBoardPorts';

suite('sessionKey', () => {
  test('indexes and literal arguments are not part of the key; boards[] and boards.pages[] stay distinct', async () => {
    const { parsePath } = await loadAiVision();
    assert.strictEqual(sessionKeyOf({ path: 'boards["a"].pages["p1"].click' }, parsePath), 'boards[].pages[].click');
    assert.strictEqual(sessionKeyOf({ path: 'boards["b"].pages["p9"].click("x", 1)' }, parsePath), 'boards[].pages[].click');
    assert.strictEqual(sessionKeyOf({ path: 'boards.pages["p1"].click' }, parsePath), 'boards.pages[].click');
    assert.strictEqual(sessionKeyOf({ path: 'boards.create', args: ['anything'] }, parsePath), 'boards.create');
  });

  test('an assignment is prefixed with = and a syntax error has no key', async () => {
    const { parsePath } = await loadAiVision();
    assert.strictEqual(sessionKeyOf({ path: 'settings["editor.fontSize"]', value: 14 }, parsePath), '=settings[]');
    assert.strictEqual(sessionKeyOf({ path: 'boards.(', args: [] }, parsePath), undefined);
  });

  test('eligibility: listed key, a method, no detail', () => {
    assert.ok(isSessionEligible('boards.create', { kind: 'method' }));
    assert.ok(!isSessionEligible('commands.execute', { kind: 'method' }));
    assert.ok(!isSessionEligible('boards.create', { kind: 'assign' }));
    assert.ok(!isSessionEligible('boards.create', { kind: 'method', detail: { text: 'x' } }));
    assert.ok(!isSessionEligible(undefined, { kind: 'method' }));
    assert.ok(!SESSION_ELIGIBLE_KEYS.some((key) => key.startsWith('=')));
  });

  test('every listed key resolves to a method in the real agent tree', async () => {
    const boards = new FakeBoardsPort();
    boards.records = [boardRecord('alpha', { pageIds: ['p1'] })];
    const pages = new FakePagesPort();
    pages.records = [pageRecord('p1', 'alpha')];
    const root = createAgentTree(undefined, { boards, pages });
    const { getAiVision } = await loadAiVision();
    for (const key of SESSION_ELIGIBLE_KEYS) {
      const tokens = key.match(/[A-Za-z]+|\[\]/g) ?? [];
      let current: unknown = root;
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const descriptor = getAiVision(current as object);
        assert.ok(descriptor, `${key}: no descriptor at ${token}`);
        if (token === '[]') {
          const fake = tokens[i - 1] === 'pages' ? 'p1' : 'alpha';
          const next = descriptor.index?.(fake);
          assert.ok(next && !(next instanceof Promise), `${key}: no index at ${i}`);
          current = next;
          continue;
        }
        const member = descriptor.members.find((candidate) => candidate.name === token) as AgentMember | undefined;
        assert.ok(member, `${key}: no member ${token}`);
        if (i === tokens.length - 1) {
          assert.strictEqual(member.kind, 'method', `${key} must be a method`);
          break;
        }
        const provided = descriptor.provide?.(token);
        current = provided ? provided.value : (current as Record<string, unknown>)[token];
        assert.ok(current !== undefined, `${key}: ${token} has no value`);
      }
    }
  });
});
