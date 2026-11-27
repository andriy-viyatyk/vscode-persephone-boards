import { defineConfig } from '@vscode/test-cli';

const common = {
  version: '1.101.0',
  mocha: { ui: 'tdd', timeout: 20000 },
};

// Two launches: the main suite opens no workspace folder; the `fsworkspace` suite opens one
// (`workspace.findFiles` returns nothing without a workspace folder, so its behaviour needs a window that has one).
export default defineConfig([
  {
    ...common,
    label: 'main',
    files: ['out/test/*.test.js', 'out/test/!(fsworkspace)/**/*.test.js'],
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  },
  {
    ...common,
    label: 'fsworkspace',
    files: 'out/test/fsworkspace/**/*.test.js',
    workspaceFolder: './test-fixtures/ws-open',
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  },
]);
