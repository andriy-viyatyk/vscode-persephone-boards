// The portability guard: every board of this repo (the samples, the Tasks board, the templates) uses only
// `window.persephone` and `--p-*` variables, so it runs unchanged in Persephone. Source-level rules only: the boards
// themselves are exercised in the test instance.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { boardManifestCompatibility, parseBoardManifest } from '../../board/boardManifest';
import { DEFAULT_FILE_MASK, TEMPLATE_NAMES, renderTemplateText } from '../../agent/boardTemplates';

const ROOT = path.resolve(__dirname, '../../..');
const SHARED_CSS = path.join(ROOT, 'templates', '_shared', 'board-base.css');

interface BoardFolder {
  label: string;
  folder: string;
  /** Template files carry `{{name}}` / `{{fileMask}}` tokens. */
  template: boolean;
}

function subfolders(parent: string): string[] {
  return fs.readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

const BOARDS: BoardFolder[] = [
  ...subfolders(path.join(ROOT, 'samples', 'workspace', '.boards')).map((name) => ({ label: `sample ${name}`, folder: path.join(ROOT, 'samples', 'workspace', '.boards', name), template: false })),
  ...subfolders(path.join(ROOT, '.boards')).map((name) => ({ label: `board ${name}`, folder: path.join(ROOT, '.boards', name), template: false })),
  ...TEMPLATE_NAMES.map((name) => ({ label: `template ${name}`, folder: path.join(ROOT, 'templates', name), template: true })),
];

const render = (text: string): string => renderTemplateText(text, { name: 'sample', fileMask: DEFAULT_FILE_MASK });

/** The files a page loads: html, css and top-level scripts (a `scripts/` folder holds programs `executeNode` runs, not page code). */
function pageFiles(folder: string, template: boolean): { name: string; text: string }[] {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(html|css|js)$/.test(entry.name))
    .map((entry) => {
      const text = fs.readFileSync(path.join(folder, entry.name), 'utf8');
      return { name: entry.name, text: template ? render(text) : text };
    });
}

const normalizeLf = (text: string): string => text.replace(/\r\n/g, '\n');

// ---- the `persephone` members (doc/persephone-subset.md sections 2 and 3) ----

const SUPPORTED = new Set([
  'version', 'view', 'locale', 'i18n', 'storage', 'pageState', 'settings', 'var', 'notify', 'clipboard', 'theme', 'getTheme', 'tokens',
  'getTokens', 'onThemeChange', 'getFilePath', 'host', 'page', 'readFile', 'writeFile', 'trashFile',
  'listFolder', 'watch', 'getFileAccess', 'openFileDialog', 'saveFileDialog', 'openFolderDialog', 'rememberFolder', 'rememberFile',
  'openRawLink', 'openContent', 'execute', 'executeNode', 'getJobs', 'setBoardBusy', 'getBoardBusy', 'fetch', 'aiVision', 'call', 'toolbar', 'statusBar', 'setStatusText',
]);

/** The absent list (section 3): `undefined` here, so a board may use one only after a `?.` / `typeof` check. */
const ABSENT = new Set([
  'setWorking', 'getSourceUrl', 'source', 'getFolderPath', 'setWorkingFolder', 'content', 'state',
  'setSecondaryViews', 'navigation', 'themes', 'registerTypeScriptProject', 'unregisterTypeScriptProject',
  'openBoard', 'service', 'services', 'providers', 'intent', 'getCapability', 'capabilities', 'icons', 'voiceTyping',
  'onSaveRequest', 'onDiscardRequest',
]);

/** The bridge version that introduced a member (section 4.3); every board declares at least the highest one it uses. */
const MEMBER_VERSION: Record<string, string> = {
  // US-059: the undated base of the toolbar, the 1.27.0 status bar and setStatusText are all at or below the floor an object `permissions` forces.
  toolbar: '1.30.0',
  statusBar: '1.30.0',
  setStatusText: '1.30.0',
  call: '1.59.0', // documented by 1.59.0 (`$help` / `$describe`); the exact introduction is not recorded, so the conservative one
  'var.delete': '1.67.0',
  'var.keys': '1.67.0',
  page: '1.40.0',
  trashFile: '1.41.0',
  watch: '1.39.0',
  listFolder: '1.38.0',
  rememberFolder: '1.38.0',
  rememberFile: '1.38.0',
  getFileAccess: '1.38.0',
  openFolderDialog: '1.38.0',
  locale: '1.36.0',
  i18n: '1.36.0',
  pageState: '1.34.0',
  settings: '1.13.0',
  clipboard: '1.12.0',
};

/**
 * The bridge version that introduced each toolbar / status-bar feature (doc/persephone-subset.md section 2.8), found by its source shape.
 * `segmented` (1.28.0) and the base are at the 1.30.0 floor an object `permissions` forces, so only the later ones can raise it.
 */
const CHROME_FEATURE_VERSIONS: readonly (readonly [feature: string, pattern: RegExp, version: string])[] = [
  ['segmented control', /type:\s*['"]segmented['"]/, '1.28.0'],
  ['placement "board-menu"', /placement:\s*['"]board-menu['"]/, '1.35.0'],
  ['placement "start"', /placement:\s*['"]start['"]/, '1.38.0'],
  ['input control', /type:\s*['"]input['"]/, '1.38.0'],
  ['status-bar chip', /variant:\s*['"]chip['"]/, '1.42.0'],
  ['breadcrumb control', /type:\s*['"]breadcrumb['"]/, '1.49.0'],
];

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

interface Use {
  member: string;
  sub?: string;
  guarded: boolean;
}

/** Every `persephone.x` / `persephone.x.y` access of a script; `P` counts when the script aliases it (`const P = persephone`). */
function memberUses(script: string): Use[] {
  const aliased = /\b(?:const|let|var)\s+P\s*=\s*(?:window\.)?persephone\b/.test(script);
  const root = aliased ? '(?:persephone|\\bP)' : 'persephone';
  const pattern = new RegExp(`(typeof\\s+)?(?:window\\.)?${root}(\\?)?\\.([A-Za-z_]\\w*)(\\?)?(?:\\.([A-Za-z_]\\w*))?`, 'g');
  const uses: Use[] = [];
  for (const match of script.matchAll(pattern)) {
    // `window.persephone` on its own line in a comment is not an access; a leading `.` means a property of something else.
    const before = script[(match.index ?? 0) - 1];
    if (before === '.' || before === '_' || before === '$') {
      continue;
    }
    uses.push({ member: match[3], sub: match[5], guarded: match[1] !== undefined || match[4] === '?' });
  }
  return uses;
}

suite('portable boards', () => {
  test('the shared board-base.css exists', () => {
    assert.ok(fs.existsSync(SHARED_CSS));
  });

  for (const board of BOARDS) {
    suite(board.label, () => {
      const files = pageFiles(board.folder, board.template);
      const scripts = files.filter((file) => file.name.endsWith('.js') || file.name.endsWith('.html'));

      test('no legacy API, no VS Code theme variables, no host-specific or blocking calls', () => {
        const legacy = ['board', 'Api'].join('');
        const banned: [string, RegExp][] = [
          ['the legacy board global', new RegExp(legacy)],
          ['a --vscode-* variable', /--vscode-/],
          ['acquireVsCodeApi', /acquireVsCodeApi/],
          ['localStorage', /\blocalStorage\b/],
          ['sessionStorage', /\bsessionStorage\b/],
          ['a Web Worker', /new\s+(?:Shared)?Worker\b/],
          ['an iframe', /<iframe\b/i],
          ['alert/confirm/prompt', /(?:^|[^\w.$])(?:window\.)?(?:alert|confirm|prompt)\s*\(/],
          ['eval', /\beval\s*\(/],
          ['new Function', /new\s+Function\b/],
          ['a remote src/href', /\b(?:src|href)\s*=\s*["']https?:/i],
          ['a remote url()', /url\(\s*["']?https?:/i],
        ];
        for (const file of files) {
          if (file.name === 'board-base.css') {
            continue;
          }
          for (const [what, pattern] of banned) {
            assert.ok(!pattern.test(file.text), `${board.label}/${file.name} uses ${what}`);
          }
        }
      });

      test('no hex or rgb() colour outside board-base.css; html links board-base.css before its own styles', () => {
        for (const file of files) {
          if (file.name === 'board-base.css' || file.name.endsWith('.js')) {
            continue;
          }
          assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(file.text), `${board.label}/${file.name} has a hardcoded colour`);
        }
        const html = files.find((file) => file.name === 'index.html');
        assert.ok(html, 'index.html exists');
        const link = html.text.indexOf('<link rel="stylesheet" href="board-base.css">');
        assert.ok(link >= 0, 'links board-base.css');
        const style = html.text.indexOf('<style');
        assert.ok(style < 0 || link < style, 'board-base.css comes first');
      });

      test('uses only supported persephone members; absent ones only behind ?. or typeof', () => {
        for (const file of scripts) {
          for (const use of memberUses(file.text)) {
            if (ABSENT.has(use.member)) {
              assert.ok(use.guarded, `${board.label}/${file.name}: persephone.${use.member} is absent here and must be used with ?.`);
            } else {
              assert.ok(SUPPORTED.has(use.member), `${board.label}/${file.name}: persephone.${use.member} is not a supported member`);
            }
          }
        }
      });

      test('minBridgeVersion is at least the highest version of the members used', () => {
        const manifestText = fs.readFileSync(path.join(board.folder, 'board-manifest.json'), 'utf8');
        const parsed = parseBoardManifest(JSON.parse(board.template ? render(manifestText) : manifestText));
        assert.deepStrictEqual(parsed.issues, [], 'the manifest parses without issues');
        assert.deepStrictEqual(boardManifestCompatibility(parsed.manifest), { compatible: true });
        const declared = parsed.manifest.minBridgeVersion ?? '0';
        assert.ok(compareVersions(declared, '1.30.0') >= 0, 'at least the floor 1.30.0');
        for (const file of scripts) {
          for (const use of memberUses(file.text)) {
            const needed = (use.sub !== undefined && MEMBER_VERSION[`${use.member}.${use.sub}`]) || MEMBER_VERSION[use.member];
            if (needed) {
              assert.ok(
                compareVersions(declared, needed) >= 0,
                `${board.label}/${file.name}: persephone.${use.member}${use.sub ? `.${use.sub}` : ''} needs ${needed}, the manifest says ${declared}`,
              );
            }
          }
        }
      });

      test('minBridgeVersion covers the toolbar / status-bar features the board declares (US-059)', () => {
        const manifestText = fs.readFileSync(path.join(board.folder, 'board-manifest.json'), 'utf8');
        const declared = parseBoardManifest(JSON.parse(board.template ? render(manifestText) : manifestText)).manifest.minBridgeVersion ?? '0';
        for (const file of scripts) {
          for (const [feature, pattern, needed] of CHROME_FEATURE_VERSIONS) {
            if (pattern.test(file.text)) {
              assert.ok(compareVersions(declared, needed) >= 0, `${board.label}/${file.name}: ${feature} needs ${needed}, the manifest says ${declared}`);
            }
          }
        }
      });

      if (!board.template) {
        test('its board-base.css is a copy of the master', () => {
          const copy = path.join(board.folder, 'board-base.css');
          assert.ok(fs.existsSync(copy), 'board-base.css exists');
          assert.strictEqual(normalizeLf(fs.readFileSync(copy, 'utf8')), normalizeLf(fs.readFileSync(SHARED_CSS, 'utf8')));
        });
      }
    });
  }
});
