import { defineConfig, globalIgnores } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'out', '.vscode-test', 'node_modules']),
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      curly: 'error',
      eqeqeq: 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/naming-convention': [
        'warn',
        { selector: 'import', format: ['camelCase', 'PascalCase'] },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        AbortSignal: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
  },
  {
    // Plain CommonJS scripts the `execute` tests run as child processes.
    files: ['test-fixtures/**/scripts/*.js', 'samples/**/scripts/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        require: 'readonly',
        __dirname: 'readonly',
        setTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
  },
  {
    // Boards are plain browser scripts (no build step); `persephone` is injected by the bridge bootstrap.
    files: ['.boards/**/*.js', 'templates/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        persephone: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        requestAnimationFrame: 'readonly',
        module: 'writable',
      },
    },
  },
  {
    // Browser scripts of the fixture boards (loaded by `<script src>` in real webviews).
    files: ['test-fixtures/boards/*/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { setTimeout: 'readonly', window: 'readonly', document: 'readonly' },
    },
  },
  {
    files: ['esbuild.js', '.vscode-test.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        require: 'readonly',
        module: 'readonly',
      },
    },
  },
  {
    // Verbatim copies of Persephone's board-chrome contract (US-059): its single-line `if` statements are kept so a drift test can compare the files.
    files: ['src/webview/persephone/chrome/uiCatalog.ts', 'src/webview/persephone/chrome/boardChromeProtocol.ts'],
    rules: { curly: 'off' },
  },
]);
