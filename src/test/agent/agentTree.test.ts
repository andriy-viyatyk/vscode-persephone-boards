import * as assert from 'assert';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import type { AgentMember } from '../../agent/agentMember';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall } from '../../agent/callClassifier';
import { SeenKindsSession } from '../../agent/seenKindsSession';

function adapterFor(root: IAiVisible) {
  return createCallAdapter({ root, isTrusted: () => true, session: new SeenKindsSession() });
}

suite('agentTree', () => {
  test('every member has a summary and appears in the overview', () => {
    const { aiVision } = createAgentTree();
    assert.ok(aiVision.members.length >= 1);
    for (const member of aiVision.members) {
      assert.ok(member.summary.length > 0, member.name);
      assert.ok(aiVision.overview?.includes(member.name), member.name);
    }
    assert.strictEqual(aiVision.members.length, NODE_ENTRIES.length);
  });

  test('guides lists overview and returns its text; unknown key errors', async () => {
    const adapter = adapterFor(createAgentTree());
    const listing = (await adapter.invoke({ path: 'guides' })).blocks.join('\n');
    assert.ok(listing.includes('overview'), listing);
    const page = await adapter.invoke({ path: 'guides["overview"]' });
    assert.strictEqual(page.isError, false);
    assert.ok(page.blocks[0].includes('persephone_call'));
    const missing = await adapter.invoke({ path: 'guides["nope"]' });
    assert.strictEqual(missing.isError, true);
  });

  test('a node is added by one entry in a list', async () => {
    const extra: IAiVisible = { aiVision: { kind: 'Extra', summary: 'Extra node', members: [], help: 'extra help' } };
    const tree = createAgentTree([...NODE_ENTRIES, { name: 'extra', summary: 'Extra node', create: () => extra }]);
    const adapter = adapterFor(tree);
    const overview = (await adapter.invoke({})).blocks.join('\n');
    assert.ok(overview.includes('extra'), overview);
    assert.strictEqual((await adapter.invoke({ path: 'extra.$help' })).isError, false);
  });
  test('commands, settings and extensions: members, $help and the overview', async () => {
    const adapter = adapterFor(createAgentTree());
    const overview = (await adapter.invoke({})).blocks.join('\n');
    for (const example of ['commands.search("split editor")', 'settings["editor.fontSize"]', 'extensions.search("is:user")']) {
      assert.ok(overview.includes(example), example);
    }
    const indexForms: Record<string, string> = { commands: 'commands[', settings: 'settings[', extensions: 'extensions[' };
    for (const name of ['commands', 'settings', 'extensions']) {
      const { aiVision } = NODE_ENTRIES.find((entry) => entry.name === name)!.create();
      assert.ok(aiVision.summary.length > 0, name);
      for (const member of aiVision.members) {
        assert.ok(member.summary.length > 0 && (member.kind === 'property' || member.signature), `${name}.${member.name}`);
      }
      const help = (await adapter.invoke({ path: `${name}.$help` })).blocks.join('\n');
      assert.ok(help.includes(indexForms[name]), `${name} $help mentions the index form`);
      const readOnly = aiVision.members.filter((member) => (member as AgentMember).readOnly);
      assert.deepStrictEqual(readOnly.map((member) => member.name), ['search'], name);
    }
  });

  test('searches, index reads and count read through the adapter; mutating members are refused in Restricted Mode', async () => {
    const restricted = createCallAdapter({ root: createAgentTree(), isTrusted: () => false, session: new SeenKindsSession() });
    for (const request of [
      { path: 'commands.search', args: ['split'] },
      { path: 'settings.search', args: ['font size', 5] },
      { path: 'extensions.search', args: ['git'] },
      { path: 'commands.search("split")' },
      { path: 'settings["editor.fontSize"]' },
      { path: 'extensions["vscode.git"]' },
      { path: 'extensions.count' },
    ]) {
      const outcome = await restricted.invoke(request);
      assert.ok(!outcome.blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
    }
    for (const request of [
      { path: 'commands.execute', args: ['workbench.action.splitEditor'] },
      { path: 'settings.update', args: ['editor.fontSize', 15] },
      { path: 'settings.reset', args: ['editor.fontSize'] },
      { path: 'extensions.activate', args: ['vscode.git'] },
    ]) {
      const outcome = await restricted.invoke(request);
      assert.strictEqual(outcome.isError, true, JSON.stringify(request));
      assert.ok(outcome.blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
      assert.strictEqual(await classifyCall({ path: request.path, args: request.args }, createAgentTree()), 'method');
    }
    assert.strictEqual(await classifyCall({ path: 'commands.search', args: ['x'] }, createAgentTree()), 'read');
    assert.strictEqual(await classifyCall({ path: 'settings["a.b"]' }, createAgentTree()), 'read');
  });
  test('editors, tabs and workspace: members, $help, examples and classification', async () => {
    const adapter = adapterFor(createAgentTree());
    const overview = (await adapter.invoke({})).blocks.join('\n');
    for (const example of ['editors.active', 'tabs.list()', 'workspace.info']) {
      assert.ok(overview.includes(example), example);
    }
    const readOnlyNames: Record<string, string[]> = { editors: ['read'], tabs: ['list', 'getLayout'], workspace: ['find'] };
    for (const name of ['editors', 'tabs', 'workspace']) {
      const { aiVision } = NODE_ENTRIES.find((entry) => entry.name === name)!.create();
      assert.ok(aiVision.summary.length > 0, name);
      for (const member of aiVision.members) {
        assert.ok(member.summary.length > 0 && (member.kind === 'property' || member.signature), `${name}.${member.name}`);
      }
      const help = (await adapter.invoke({ path: `${name}.$help` })).blocks.join('\n');
      assert.ok(help.length > 100, name);
      const readOnly = aiVision.members.filter((member) => (member as AgentMember).readOnly).map((member) => member.name);
      assert.deepStrictEqual(readOnly, readOnlyNames[name], name);
    }
    for (const name of ['editors', 'tabs']) {
      assert.ok(((await adapter.invoke({ path: `${name}.$help` })).blocks.join('\n')).includes('0-based'), name);
    }
    const cautions = (name: string) => NODE_ENTRIES.find((entry) => entry.name === name)!.create().aiVision.members.filter((member) => member.caution).map((member) => member.name);
    assert.ok(cautions('editors').includes('save'));
    assert.deepStrictEqual(cautions('tabs'), ['close', 'closeGroup']);
    assert.deepStrictEqual(cautions('workspace'), []);
  });

  test('editors, tabs and workspace reads need no confirmation; mutating members are refused in Restricted Mode', async () => {
    const tree = createAgentTree();
    const restricted = createCallAdapter({ root: tree, isTrusted: () => false, session: new SeenKindsSession() });
    for (const path of ['editors.active', 'editors.visible', 'editors.documents', 'tabs.groups', 'workspace.info']) {
      assert.strictEqual(await classifyCall({ path }, tree), 'read', path);
      assert.ok(!(await restricted.invoke({ path })).blocks.join('\n').includes('Restricted Mode'), path);
    }
    for (const request of [
      { path: 'editors.read', args: ['a'] },
      { path: 'tabs.list', args: [] },
      { path: 'tabs.getLayout', args: [] },
      { path: 'workspace.find', args: ['*'] },
      { path: 'editors.read("a")' },
      { path: 'workspace.find("*")' },
    ]) {
      assert.strictEqual(await classifyCall(request, tree), 'read', JSON.stringify(request));
      assert.ok(!(await restricted.invoke(request)).blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
    }
    for (const request of [
      { path: 'editors.open', args: ['a'] },
      { path: 'editors.openUntitled', args: [] },
      { path: 'editors.diff', args: ['a', 'b'] },
      { path: 'editors.select', args: [[0, 0, 0, 1]] },
      { path: 'editors.save', args: [] },
      { path: 'tabs.focus', args: [1] },
      { path: 'tabs.split', args: [] },
      { path: 'tabs.setLayout', args: ['grid'] },
      { path: 'tabs.close', args: ['a'] },
      { path: 'tabs.closeGroup', args: [1] },
    ]) {
      assert.strictEqual(await classifyCall(request, tree), 'method', JSON.stringify(request));
      const outcome = await restricted.invoke(request);
      assert.strictEqual(outcome.isError, true, JSON.stringify(request));
      assert.ok(outcome.blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
    }
  });

  test('terminals, tasks and diagnostics: overview, $help, read-only flags, classification and Restricted Mode', async () => {
    const tree = createAgentTree();
    const adapter = adapterFor(tree);
    const overview = (await adapter.invoke({})).blocks.join('\n');
    for (const example of ['terminals.list', 'tasks.search("build")', 'diagnostics.summary']) {
      assert.ok(overview.includes(example), example);
    }
    const readOnlyNames: Record<string, string[]> = { terminals: ['output'], tasks: ['search'], diagnostics: ['query'] };
    for (const name of ['terminals', 'tasks', 'diagnostics']) {
      const { aiVision } = NODE_ENTRIES.find((entry) => entry.name === name)!.create();
      assert.ok(aiVision.summary.length > 0, name);
      for (const member of aiVision.members) {
        assert.ok(member.summary.length > 0 && (member.kind === 'property' || member.signature), `${name}.${member.name}`);
        if (member.kind === 'method' && !(member as AgentMember).readOnly) {
          assert.ok(member.caution, `${name}.${member.name} needs a caution`);
        }
      }
      const help = (await adapter.invoke({ path: `${name}.$help` })).blocks.join('\n');
      assert.ok(help.length > 100 && help.includes('0-based'), name);
      assert.deepStrictEqual(aiVision.members.filter((member) => (member as AgentMember).readOnly).map((member) => member.name), readOnlyNames[name], name);
    }
    const restricted = createCallAdapter({ root: tree, isTrusted: () => false, session: new SeenKindsSession() });
    for (const request of [
      { path: 'diagnostics.summary' },
      { path: 'diagnostics.query', args: [{ severity: 'error' }] },
      { path: 'diagnostics["src/a.ts"]' },
      { path: 'tasks.search', args: ['build'] },
      { path: 'tasks.running' },
      { path: 'terminals.list' },
      { path: 'terminals.active' },
      { path: 'terminals.output', args: [] },
      { path: 'terminals["t1"]' },
    ]) {
      assert.strictEqual(await classifyCall(request, tree), 'read', JSON.stringify(request));
      assert.ok(!(await restricted.invoke(request)).blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
    }
    for (const request of [
      { path: 'terminals.run', args: ['echo hi'] },
      { path: 'terminals.create', args: [] },
      { path: 'terminals.sendText', args: ['t1', 'x'] },
      { path: 'terminals.interrupt', args: ['t1'] },
      { path: 'terminals.show', args: [] },
      { path: 'terminals.dispose', args: ['t1'] },
      { path: 'tasks.run', args: ['build'] },
      { path: 'tasks.stop', args: ['build'] },
    ]) {
      assert.strictEqual(await classifyCall(request, tree), 'method', JSON.stringify(request));
      const outcome = await restricted.invoke(request);
      assert.strictEqual(outcome.isError, true, JSON.stringify(request));
      assert.ok(outcome.blocks.join('\n').includes('Restricted Mode'), JSON.stringify(request));
    }
  });
});
