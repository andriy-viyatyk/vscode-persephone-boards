import { defineConfig } from '@vscode/test-cli';

const common = {
  version: '1.106.3',
  mocha: { ui: 'tdd', timeout: 20000 },
};

// Four launches (the last, `launch`, is opt-in: `npm run test:launch`): the main suite opens no workspace folder; the `fsworkspace` suite opens one
// (`workspace.findFiles` returns nothing without a workspace folder, so its behaviour needs a window that has one).
// `tasksworkspace` opens test-fixtures/ws-tasks (a tasks.json) so ws-open stays untouched.
export default defineConfig([
  {
    ...common,
    label: 'main',
    // vision: its unit tests run here; its *.integration.test.js (a real second VS Code) only in `launch`.
    files: ['out/test/*.test.js', 'out/test/!(fsworkspace|tasksworkspace|vision)/**/*.test.js', 'out/test/vision/!(*.integration).test.js'],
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
  {
    ...common,
    label: 'launch',
    files: 'out/test/vision/**/*.integration.test.js',
    env: { PBOARDS_LAUNCH_TEST: '1' },
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
    mocha: { ui: 'tdd', timeout: 120000 },
  },
]);
