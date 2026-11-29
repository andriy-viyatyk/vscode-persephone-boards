const esbuild = require('esbuild');
const fs = require('fs');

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
    // The lazily loaded in-page rasterizer (`screenshot`): a separate script, fetched on the first screenshot only.
    entryPoints: ['src/webview/shotRasterizer.ts'],
    outfile: 'dist/webview/shot-rasterizer.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    banner: { js: '/*! modern-screenshot 4.7.0 - MIT License, Copyright (c) 2021-present wxm. See THIRD-PARTY-NOTICES.md. */' },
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

/** Writes `dist/webview/chrome-icons.json` (the lazily loaded chrome icons) from the single source, `iconSet.ts`. */
async function writeIconSet() {
  const result = await esbuild.build({
    stdin: {
      contents: "export { ICON_SET } from './iconSet'; export { CORE_ICONS } from './coreIcons';",
      resolveDir: 'src/webview/persephone/chrome',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', result.outputFiles[0].text)(module, module.exports);
  const core = Object.keys(module.exports.CORE_ICONS ?? {});
  const icons = {};
  for (const [name, entry] of Object.entries(module.exports.ICON_SET)) {
    if (!core.includes(name)) {
      icons[name] = entry;
    }
  }
  fs.mkdirSync('dist/webview', { recursive: true });
  fs.writeFileSync('dist/webview/chrome-icons.json', JSON.stringify(icons));
}

async function main() {
  await writeIconSet();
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
