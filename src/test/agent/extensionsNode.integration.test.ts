/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import * as vscode from 'vscode';
import { createExtensionsNode } from '../../agent/nodes/extensionsNode';
import { createVsCodeExtensionsPort } from '../../agent/vscode/extensionsPort';

const OWN_ID = 'andriy-viyatyk.persephone-boards';

suite('extensionsNode (extension host)', () => {
  const node = () => createExtensionsNode({ port: createVsCodeExtensionsPort() });

  test('the extension under test is active, found by search and by id (case-insensitive)', async () => {
    await vscode.extensions.getExtension(OWN_ID)!.activate();
    const detail: any = node().aiVision.index!(OWN_ID.toUpperCase());
    assert.strictEqual(detail.id, OWN_ID);
    assert.strictEqual(detail.isActive, true);
    assert.ok(detail.contributes.commands > 0);
    const found: any = node().search('persephone');
    assert.ok(found.items.some((item: any) => item.id === OWN_ID));
    assert.ok(node().count.total > 1);
  });

  test('activate of an already-active extension is a no-op result', async () => {
    assert.deepStrictEqual(await node().activate(OWN_ID), { id: OWN_ID, isActive: true, alreadyActive: true });
  });

  test('an unknown id is "No item"', () => {
    assert.strictEqual(node().aiVision.index!('no.such-extension'), undefined);
  });
});
