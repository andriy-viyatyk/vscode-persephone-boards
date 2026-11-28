import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseBoardManifest } from '../../board/boardManifest';
import { DEFAULT_FILE_MASK, SHARED_DIRECTORY, SHARED_FILES, TEMPLATE_NAMES, TEMPLATES, isTemplateName, renderTemplateText } from '../../agent/boardTemplates';

const TEMPLATES_DIR = path.resolve(__dirname, '../../../templates');

function filesOf(name: string): string[] {
  return fs.readdirSync(path.join(TEMPLATES_DIR, name)).sort();
}

suite('boardTemplates', () => {
  test('substitutes {{name}} and {{fileMask}}', () => {
    assert.strictEqual(renderTemplateText('a {{name}} b {{name}} {{fileMask}}', { name: 'x', fileMask: '*.y' }), 'a x b x *.y');
  });

  test('a token without a value or an unknown token throws', () => {
    assert.throws(() => renderTemplateText('{{fileMask}}', { name: 'x' }), /fileMask/);
    assert.throws(() => renderTemplateText('{{other}}', { name: 'x', fileMask: '*.y' }), /other/);
  });

  test('the table and the files on disk agree', () => {
    assert.deepStrictEqual(fs.readdirSync(TEMPLATES_DIR).sort(), [...TEMPLATE_NAMES, SHARED_DIRECTORY].sort());
    assert.deepStrictEqual(fs.readdirSync(path.join(TEMPLATES_DIR, SHARED_DIRECTORY)).sort(), [...SHARED_FILES].sort());
    for (const name of TEMPLATE_NAMES) {
      assert.deepStrictEqual(filesOf(name), [...TEMPLATES[name].files].sort(), name);
      assert.ok(TEMPLATES[name].summary.length > 0);
      assert.ok(isTemplateName(name));
    }
    assert.strictEqual(isTemplateName('nope'), false);
  });

  test('every template file renders: only the two tokens, --p-* variables only, no external URL, inline handler or legacy API', () => {
    for (const name of TEMPLATE_NAMES) {
      for (const file of TEMPLATES[name].files) {
        const text = fs.readFileSync(path.join(TEMPLATES_DIR, name, file), 'utf8');
        const tokens = [...text.matchAll(/\{\{([^}]*)\}\}/g)].map((match) => match[1]);
        assert.ok(tokens.every((token) => token === 'name' || token === 'fileMask'), `${name}/${file} tokens ${tokens.join(',')}`);
        const rendered = renderTemplateText(text, { name: 'sample', fileMask: DEFAULT_FILE_MASK });
        assert.ok(!rendered.includes('{{'), `${name}/${file}`);
        assert.ok(!/[\s:,(]#[0-9a-fA-F]{3,8}\b/.test(rendered), `${name}/${file} has a hex colour`);
        assert.ok(!/\b(rgb|rgba|hsl|hsla)\(/.test(rendered), `${name}/${file} has an rgb/hsl colour`);
        assert.ok(!/https?:\/\//.test(rendered), `${name}/${file} has an external URL`);
        assert.ok(!/\son[a-z]+\s*=/.test(rendered), `${name}/${file} has an inline handler`);
        assert.ok(!/\beval\s*\(|new Function/.test(rendered), `${name}/${file} uses eval`);
        assert.ok(!rendered.includes('--vscode-'), `${name}/${file} uses a --vscode-* variable`);
        assert.ok(!rendered.includes(['board', 'Api'].join('')), `${name}/${file} uses the legacy API`);
        if (file.endsWith('.html')) {
          assert.ok(rendered.includes('var(--p-'), `${name}/${file} uses --p-* variables`);
          assert.ok(rendered.includes('<link rel="stylesheet" href="board-base.css">'), `${name}/${file} links board-base.css`);
          assert.ok(rendered.includes('<script src="app.js"></script>'), `${name}/${file} loads app.js`);
        }
      }
    }
  });

  test('each manifest parses cleanly with no permissions requested', () => {
    for (const name of TEMPLATE_NAMES) {
      const text = renderTemplateText(fs.readFileSync(path.join(TEMPLATES_DIR, name, 'board-manifest.json'), 'utf8'), { name: 'sample', fileMask: '*.note' });
      const parsed = parseBoardManifest(JSON.parse(text));
      assert.deepStrictEqual(parsed.issues, [], name);
      assert.ok((parsed.manifest.minBridgeVersion ?? '0').localeCompare('1.30.0', undefined, { numeric: true }) >= 0, `${name} minBridgeVersion`);
      assert.strictEqual(parsed.manifest.editorKind, name === 'editor' ? 'content-host' : 'simple', name);
      assert.strictEqual(parsed.manifest.name, 'sample');
      assert.strictEqual(parsed.manifest.author, 'local');
      assert.strictEqual(parsed.manifest.permissions.declared, true);
      assert.deepStrictEqual(parsed.manifest.fileMasks, name === 'editor' ? ['*.note'] : []);
    }
  });
});
