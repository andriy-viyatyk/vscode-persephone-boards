const esbuild = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').Plugin} */
const problemMatcher = {
  name: 'problem-matcher',
  setup(build) {
    build.onStart(() => {
      console.log('[watch] build started');
    });
    build.onEnd((result) => {
      for (const { text, location } of result.errors) {
        console.error(`[ERROR] ${text}`);
        if (location) {
          console.error(`    ${location.file}:${location.line}:${location.column}:`);
        }
      }
      console.log('[watch] build finished');
    });
  },
};

const shared = {
  bundle: true,
  sourcemap: !production,
  sourcesContent: false,
  minify: production,
  logLevel: 'silent',
  plugins: [problemMatcher],
};

/** @type {import('esbuild').BuildOptions[]} */
const builds = [
  {
    ...shared,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['vscode'],
  },
  {
    // The stdio bridge of the persephone-vscode MCP server: plain node, no `vscode`, no dependencies.
    ...shared,
    entryPoints: ['src/mcp/bridge/bridgeMain.ts'],
    outfile: 'dist/mcp/persephone-vscode-mcp.js',
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    sourcemap: false,
    banner: { js: '#!/usr/bin/env node' },
    define: { BRIDGE_VERSION: JSON.stringify(require('./package.json').version) },
  },
  {
    ...shared,
    entryPoints: ['src/webview/bootstrap.ts'],
    outfile: 'dist/webview/bootstrap.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
  {
    ...shared,
    entryPoints: ['src/webview/settingsPage.ts'],
    outfile: 'dist/webview/settingsPage.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
  {
    ...shared,
    entryPoints: ['src/webview/extensionSettingsPage.ts'],
    outfile: 'dist/webview/extensionSettingsPage.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
];

async function main() {
  const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
  if (watch) {
    await Promise.all(contexts.map((context) => context.watch()));
    return;
  }
  let failed = false;
  for (const context of contexts) {
    try {
      await context.rebuild();
    } catch {
      failed = true;
    }
  }
  await Promise.all(contexts.map((context) => context.dispose()));
  if (failed) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
