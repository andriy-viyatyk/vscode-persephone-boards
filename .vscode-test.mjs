import { defineConfig } from '@vscode/test-cli';

const common = {
  version: '1.101.0',
  mocha: { ui: 'tdd', timeout: 20000 },
};

// Three launches: the main suite opens no workspace folder; the `fsworkspace` suite opens one
// (`workspace.findFiles` returns nothing without a workspace folder, so its behaviour needs a window that has one).
// `tasksworkspace` opens test-fixtures/ws-tasks (a tasks.json) so ws-open stays untouched.
export default defineConfig([
  {
    ...common,
    label: 'main',
    files: ['out/test/*.test.js', 'out/test/!(fsworkspace|tasksworkspace)/**/*.test.js'],
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  },
  {
    ...common,
    label: 'fsworkspace',
    files: 'out/test/fsworkspace/**/*.test.js',
    workspaceFolder: './test-fixtures/ws-open',
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  },
  {
    ...common,
    label: 'tasksworkspace',
    files: 'out/test/tasksworkspace/**/*.test.js',
    workspaceFolder: './test-fixtures/ws-tasks',
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  },
]);
