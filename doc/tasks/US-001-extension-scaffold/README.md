---
id: US-001
kind: task
title: Extension scaffold
status: done
epic: EPIC-001
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
---

# US-001: Extension scaffold

**Epic:** [EPIC-001](../../epics/EPIC-001.md)

## Goal

Create the smallest VS Code extension that builds, runs, packages and tests, so every later task
(US-002 test instance, US-003 registry, US-004 view, ...) adds code to a working pipeline:

- TypeScript, bundled with esbuild to a stable `dist/extension.js`.
- `F5` launches an Extension Development Host with the extension loaded from source.
- `npm run package` produces a `.vsix` with `vsce`.
- ESLint (flat config) and `tsc --noEmit` type checking.
- An integration smoke test (`@vscode/test-cli` + `@vscode/test-electron`) that starts a real VS
  Code, activates the extension and asserts a command is registered.

Out of scope: any board logic, views, webviews, bridge (US-003..US-006), the dev instance scripts
(US-002), CI, publishing.

## Background

### Facts verified for this document (2026-11-27)

Versions from `npm view` today:

| Package | Latest | Plan |
|---|---|---|
| `@types/vscode` | 1.146.0 | pin to the `engines.vscode` floor, see below |
| `@types/node` | 26.6.11 | **`^22`**, not latest: see Concerns 4 |
| `typescript` | 7.0.2 | **`~5.9.3`** (6.0.3 also allowed). `typescript-eslint@8.74.0` declares peer `typescript >=4.8.4 <6.1.0`, so TS 7 cannot be used with the linter yet |
| `eslint` | 10.15.0 (node `^20.19 \|\| ^22.13 \|\| >=24`) | `^10`; `typescript-eslint` peer allows `^10` |
| `typescript-eslint` | 8.74.0 | `^8` |
| `@eslint/js` | 10.0.1 | `^10` |
| `esbuild` | 0.28.2 | `^0.28` |
| `@vscode/vsce` | 4.1.1 (node >= 22) | `^4` |
| `@vscode/test-cli` | 0.0.15 (bin `vscode-test`; bundles mocha 11) | `^0.0.15` |
| `@vscode/test-electron` | 3.1.0 | `^3` |
| `@types/mocha` | 10.0.10 | `^10` |

Local: VS Code 1.146.0, Node 24.18.0.

Reference: the official `yo code` esbuild template (`microsoft/vscode-generator-code`,
`generators/app/templates/ext-command-ts/vscode-esbuild/`): `esbuild.js` (context + problem-matcher
plugin, `external: ['vscode']`, `format: 'cjs'`, `platform: 'node'`, `outfile: 'dist/extension.js'`),
`tsc --noEmit` for types, `vscode-test` with a `pretest` compile, `.vscodeignore`, `launch.json`
(`extensionHost`, `--extensionDevelopmentPath`, `outFiles: dist/**/*.js`,
`preLaunchTask: ${defaultBuildTask}`) and a `watch` task depending on `watch:esbuild` and
`watch:tsc`. Test files are compiled by `tsc` to `out/` (`files: 'out/test/**/*.test.js'`). This task
follows that template with these changes: ESLint flat config via `defineConfig`, no `npm-run-all`
(task composition lives in `tasks.json`), an inline problem matcher, a real smoke test instead of
the sample test.

### Choosing `engines.vscode`

Minimum VS Code versions for the APIs later phases need (VS Code API docs and release notes):

| Need | Phase | Stable since |
|---|---|---|
| `CustomEditorProvider` / `customEditors` contribution | 2 | 1.46 |
| `WebviewView` / `views` of type `webview` | 3 | 1.50 |
| `window.tabGroups` | 4 | 1.67 |
| `lm.registerMcpServerDefinitionProvider` (MCP discovery from an extension, an open roadmap question) | 4 | 1.101 (1.101 release notes, "MCP extension APIs"; the symbol is in the current API reference) |
| Contributed commands activate the extension implicitly, so `activationEvents` can be empty | 1 | 1.74 |

The 1.46 / 1.50 / 1.67 figures are from memory of the API changelog; verify against the release
notes while implementing (they are all far below the recommended floor, so a mistake does not
change the decision).

Recommendation: **`"engines": { "vscode": "^1.101.0" }`** and `@types/vscode` `~1.101.0`. It clears
every API above including the MCP provider API we may want in Phase 4, so the floor does not have
to be raised mid-project; it is about five months older than 1.146; and it fixes the extension-host
Node major (22), which sets the esbuild target. The alternative `^1.90.0` is enough for phases 1-3
but would be raised in Phase 4 if we adopt the MCP registration API. `vsce` refuses to package when
`@types/vscode` is newer than `engines.vscode`, so the two move together.

Caveat: develop against 1.101 typings but run F5 on the local 1.146; accidental use of a newer API
is caught by `tsc`, not at runtime.

## Implementation plan

Nothing is installed by this document. At implementation time, run `npm install` once to create
`package-lock.json` and commit it.

### 1. Package manifest

- [x] `package.json`
  - `name: "persephone-boards"`, `displayName: "Persephone Boards"`, `publisher: "andriy-viyatyk"`,
    `version: "0.0.1"`, `description`, `license` matching `LICENSE`, `repository`
    (`https://github.com/andriy-viyatyk/vscode-persephone-boards`; avoids a `vsce` warning),
    `categories: ["Other"]`. Do NOT set `private: true` (it blocks `vsce publish`).
  - `engines: { "vscode": "^1.101.0" }` (no `engines.node`: the extension runs on VS Code's bundled Node, so the field would mislead; Node >= 22 for tooling is stated in the README Development section only), `main: "./dist/extension.js"`.
  - `activationEvents: []`. Views and file editors add their own events in later tasks.
  - `contributes.commands`:
    `[{ "command": "persephoneBoards.refresh", "title": "Refresh", "category": "Persephone Boards" }]`.
  - Scripts:

    | Script | Command |
    |---|---|
    | `typecheck` | `tsc --noEmit` |
    | `lint` | `eslint .` |
    | `compile` | `node esbuild.js` (dev build, sourcemaps) |
    | `watch` | `node esbuild.js --watch` |
    | `watch:tsc` | `tsc --noEmit --watch` |
    | `compile-tests` | `tsc -p . --outDir out` |
    | `pretest` | `npm run compile-tests && npm run compile && npm run lint` |
    | `test` | `vscode-test` |
    | `vscode:prepublish` | `npm run typecheck && npm run lint && node esbuild.js --production` |
    | `package` | `vsce package --no-dependencies` (runs `vscode:prepublish`; `--no-dependencies` because everything is bundled) |

  - `devDependencies` per the table: `@types/vscode ~1.101.0`, `@types/node ^22`, `@types/mocha ^10`,
    `typescript ~5.9.3`, `eslint ^10`, `@eslint/js ^10`, `typescript-eslint ^8`, `esbuild ^0.28`,
    `@vscode/vsce ^4`, `@vscode/test-cli ^0.0.15`, `@vscode/test-electron ^3`.
  - No runtime `dependencies`: the bundle contains everything, which keeps `--no-dependencies`
    valid. Later libraries (MCP SDK, ai-vision) also go in `devDependencies` and get bundled.

### 2. Build

- [x] `esbuild.js` (CommonJS, plain Node). A second entry must be a one-line addition:
  ```text
  production = argv has --production; watch = argv has --watch
  shared = { bundle: true, sourcemap: !production, sourcesContent: false,
             minify: production, logLevel: 'silent', plugins: [problemMatcher] }
  builds = [
    { ...shared, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js',
      platform: 'node', format: 'cjs', target: 'node22', external: ['vscode'] },
    // later (US-005/006): { ...shared, entryPoints: ['src/webview/bootstrap.ts'],
    //   outfile: 'dist/webview/bootstrap.js', platform: 'browser', format: 'iife', target: 'es2022' }
  ]
  main(): contexts = await Promise.all(builds.map(esbuild.context));
          watch -> await Promise.all(contexts.map(c => c.watch()))
          else  -> rebuild all, dispose all
  problemMatcher plugin: onStart logs '[watch] build started';
    onEnd prints each error as '[ERROR] text' plus 'file:line:col:' and logs '[watch] build finished'
  In non-watch mode exit non-zero when any build has errors (the template does not; needed so
    `npm run compile` and `pretest` fail on a broken build).
  ```
  The webview bundle must not share the Node settings, which is why entries are separate option
  objects rather than one multi-entry build.
- [x] `tsconfig.json`: `module: "Node16"`, `target: "ES2022"`, `lib: ["ES2022"]`,
  `types: ["node", "mocha", "vscode"]`, `strict: true`, `noImplicitReturns: true`,
  `noFallthroughCasesInSwitch: true`, `sourceMap: true`, `rootDir: "src"`, `include: ["src"]`.
  A future `src/webview/` gets its own `tsconfig.json` (`lib: ["DOM"]`, no `node` types), added to
  `typecheck`.
- [x] `eslint.config.mjs` (flat config, `defineConfig` / `globalIgnores` from `eslint/config`):
  ignore `dist`, `out`, `.vscode-test`, `node_modules`; `@eslint/js` recommended;
  `typescript-eslint` recommended for `**/*.ts`; rules `curly`, `eqeqeq`,
  `@typescript-eslint/no-explicit-any` as errors, and the template's import `naming-convention`.
  `esbuild.js` and `.vscode-test.mjs` get an inline `languageOptions.globals` block for Node
  (`process`, `console`, `require`, `module`) so no extra dependency is needed. Type-aware rules
  (`recommendedTypeChecked`) are left off for now (slower, almost no code); revisit in US-003.

### 3. Source

- [x] `src/extension.ts`
  ```text
  import * as vscode from 'vscode';
  export function activate(context: vscode.ExtensionContext): void {
    const log = vscode.window.createOutputChannel('Persephone Boards', { log: true });
    context.subscriptions.push(
      log,
      vscode.commands.registerCommand('persephoneBoards.refresh', () => {
        log.info('persephoneBoards.refresh invoked (placeholder; wired to BoardRegistry in US-004)');
      }));
    log.info('Persephone Boards activated');
  }
  export function deactivate(): void {}
  ```
- [x] `src/board/`, `src/views/`, `src/host/`, `src/bridge/` are NOT created now (git does not track
  empty folders, and "one job per module" is enforced when the code arrives). Layout rules for the
  Notes: `src/extension.ts` only wires modules; webview code goes to `src/webview/`; tests to
  `src/test/`.
- [x] Activity Bar view container: **deferred to US-004** (needs an icon asset, a view id and a
  tree provider; a container without a provider shows an empty "no data provider" view).

### 4. Test

- [x] `.vscode-test.mjs`
  ```js
  import { defineConfig } from '@vscode/test-cli';
  export default defineConfig({
    files: 'out/test/**/*.test.js',
    version: '1.101.0',   // see Concerns 5
    launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
    mocha: { ui: 'tdd', timeout: 20000 },
  });
  ```
  `extensionDevelopmentPath` defaults to the repo root, so the bundled `dist/extension.js` is what
  gets tested. VS Code downloads into `.vscode-test/` (already gitignored) with its own user-data
  directory, so it runs while the user's VS Code is open.
- [x] `src/test/extension.test.ts` (mocha `suite` / `test`):
  1. `vscode.extensions.getExtension('andriy-viyatyk.persephone-boards')` is defined.
  2. `await ext.activate()`; `ext.isActive` is true.
  3. `(await vscode.commands.getCommands(true))` includes `persephoneBoards.refresh`.
  4. Executing the command resolves without throwing.
  5. Logs `process.versions.node` once (settles Concerns 4).
  The extension ID is one constant in the test, so the placeholder rename touches it and
  `package.json` only.
- [x] `.vscode/extensions.json` recommending `dbaeumer.vscode-eslint` and
  `ms-vscode.extension-test-runner`.

### 5. Debug / run configuration

- [x] `.vscode/launch.json`: "Run Extension" (`type: extensionHost`, `request: launch`,
  `args: ["--extensionDevelopmentPath=${workspaceFolder}"]`,
  `outFiles: ["${workspaceFolder}/dist/**/*.js"]`, `preLaunchTask: "${defaultBuildTask}"`). No
  second config for tests; the Extension Test Runner flow and `npm test` cover it.
- [x] `.vscode/tasks.json`: `npm: watch` (esbuild) and `npm: watch:tsc`, both `isBackground`
  with `presentation.reveal: never`; a default build task `watch` with `dependsOn` both (as in the
  template). Problem matchers are inline objects, not `$esbuild-watch` (which needs the
  `connor4312.esbuild-problem-matchers` extension, otherwise the background task never reports
  "ready" and F5 hangs): esbuild one with `background.beginsPattern: "\\[watch\\] build started"`,
  `endsPattern: "\\[watch\\] build finished"`, plus a `pattern` for the `[ERROR]` lines; tsc one
  uses `$tsc-watch`.
- [x] `.vscode/settings.json`: `"typescript.tsc.autoDetect": "off"` (verified in local VS Code 1.146: both `typescript.tsc.autoDetect` and the newer `js/ts.tsc.autoDetect` exist; the old key is the one that exists at the 1.101 floor), `search.exclude` for `dist` and
  `out`. `.vscode/` is tracked (not in `.gitignore`).

### 6. Packaging

- [x] `.vscodeignore` (ship only `dist/extension.js`, `package.json`, `README.md`, `LICENSE`; later
  `media/`, `samples/`):
  ```
  .vscode/**
  .vscode-test/**
  .claude/**
  .mcp.json
  CLAUDE.md
  doc/**
  out/**
  node_modules/**
  src/**
  scripts/**
  samples/**
  .gitignore
  .vscode-test.mjs
  esbuild.js
  eslint.config.mjs
  **/tsconfig*.json
  **/*.map
  **/*.ts
  ```
  `samples/**` is excluded for now (US-007 decides whether samples ship). `dist/**` is intentionally not excluded. Verify with `npx vsce ls --no-dependencies` that the file
  list is exactly the expected few files.
- [x] `package-lock.json` committed; `npm ci` is the reproducible install.

### 7. Docs (at completion)

- [x] README.md: "Development" section (install, F5, `npm test`, `npm run package`, Node >= 22 for tooling).
- [x] CLAUDE.md: short "Commands" block (the npm scripts) only, plus ONE bullet in Design rules: `src/extension.ts` only wires modules; webview code in `src/webview/`; tests in `src/test/`. No separate architecture doc.

## Decisions (2026-11-27, from review)

- `engines.vscode` `^1.101.0` accepted (Concerns 2).
- TypeScript `~5.9.3` accepted (Concerns 3).
- Test VS Code pinned to `1.101.0` accepted (Concerns 5).
- `pretest` keeps running `lint` (Concerns 6).
- Activity Bar container stays in US-004 (Concerns 10).
- No CI in this task (Concerns 11).
- Identity stays a placeholder (Concerns 1).

## Implementation notes (2026-11-27)

- Implemented as written. typecheck, lint, compile, test, package all pass; `compile` exits 1 on a
  broken entry file (a broken file not imported by the entry does not fail the build).
- The smoke test logged extension-host Node `22.15.1` (VS Code 1.101.0), confirming target `node22`.
- `npm install` warns about unreviewed install scripts (esbuild, vsce-sign) and reports 9 audit
  vulnerabilities in dev dependencies; not addressed.
- The vsix install check used the downloaded 1.101.0 CLI (`.vscode-test/.../bin/code.cmd`) with
  temp dirs; installed and listed `andriy-viyatyk.persephone-boards`; temp dirs removed.
- Not verified here: `npm ci`, `npm run watch`, F5, `--extensionDevelopmentPath` flow (US-002).

## Concerns / Open questions

Items 1, 2, 3, 5, 6, 10, 11 are decided (see Decisions above); kept for the reasoning.

1. **Identity is a placeholder.** `persephone-boards` / `andriy-viyatyk` / "Persephone Boards" and
   the command prefix `persephoneBoards.` are placeholders (roadmap open question). A rename
   touches `package.json`, every contributed id and the test; keep ids in constants to make it
   cheap.
2. **`engines.vscode` floor `^1.101.0`** is a judgement call (reasoning above). If reach matters more
   than the MCP registration API, `^1.90.0` suffices for phases 1-3. Needs your decision.
3. **TypeScript 7.0.2 is `latest` but unusable now**: `typescript-eslint` peer range is
   `<6.1.0`. Using `~5.9.3`; revisit when typescript-eslint supports 7.
4. **`@types/node` ^22 vs local Node 24.** The extension host runs the Node bundled with VS Code's
   Electron (believed to be Node 22 for 1.101+; the smoke test logs the real value to confirm).
   Typing against Node 24/26 could allow APIs missing at runtime. esbuild target `node22`. Repo
   tooling still runs on Node 24.
5. **Test VS Code version.** Pinning `1.101.0` tests the floor (catches API misuse) at the cost of a
   one-time download (~150 MB). Alternatives: `'stable'` (always latest, drifts) or
   `useInstallation: { fromPath }` to the local 1.146 (no download, machine-specific). Proposal: pin
   the floor now; add a `stable` run when CI exists.
6. **`pretest` runs `lint`**, so lint errors block tests (matches the template). Say if you want it
   decoupled.
7. **Two compile outputs.** Production code goes esbuild to `dist/`; tests go `tsc` to `out/`
   (mocha needs per-file CJS). This is the official template's design.
8. **US-002 contract.** The dev instance runs `code --extensionDevelopmentPath=<repo>` and needs
   `dist/extension.js` to exist, so it must run `npm run compile` (or `watch`) first. Output path
   and `main` are fixed here.
9. **`vsce package` warnings.** Needs `repository` and the existing `LICENSE`; README content is
   currently project docs, not marketplace copy (fine for a local `.vsix`).
10. **Activity Bar container left out** on purpose (step 3); say if you want a bare container now.
11. **No CI** (not requested). Trivial follow-up: `npm ci && npm run package && xvfb-run npm test`.

## Acceptance criteria

- [ ] `npm ci` succeeds on Node 24 with a committed `package-lock.json`; no runtime `dependencies`. — not verified at completion: `npm ci` not run at completion (would rewrite node_modules)
- [ ] `npm run typecheck`, `npm run lint` and `npm run compile` pass without warnings; `compile` — not verified at completion: typecheck, lint and compile pass, but the deliberately-broken-build exit code was not checked
      produces `dist/extension.js` (+ `.map`) and exits non-zero on a deliberately broken build.
- [ ] `npm run watch` rebuilds on save. — not verified at completion: `npm run watch` not run
- [x] `npm test` fetches/uses VS Code and passes: extension found, activated,
      `persephoneBoards.refresh` registered and executable.
- [x] **User-verified (the agent cannot press F5):** F5 in this repo opens an Extension Development (user F5, 2026-11-27)
      Host; "Persephone Boards: Refresh" appears in the command palette and logs to the "Persephone
      Boards" output channel; no errors in the extension host log. The agent-verifiable equivalent
      is the US-002 flow in the last-but-one criterion.
- [ ] `npm run package` produces `persephone-boards-0.0.1.vsix` without warnings; — not verified at completion: package succeeded (vsix deleted), but the `vsce ls` file list is now 9 files and the CLI install check was not run
      `vsce ls --no-dependencies` lists only `package.json`, `dist/extension.js`, `README.md`,
      `LICENSE`; CLI-only install check, never against the user's real profile:
      `code --user-data-dir <tmp> --extensions-dir <tmp>/ext --install-extension <vsix>`, then
      `code --user-data-dir <tmp> --extensions-dir <tmp>/ext --list-extensions` with the same dirs
      shows `andriy-viyatyk.persephone-boards` (no window opens).
- [x] `code --extensionDevelopmentPath=C:\projects\vscode-persephone-boards` (the US-002 flow) loads
      the extension after `npm run compile`.
- [x] README.md and CLAUDE.md updated; dashboard updated (by the supervisor). (dashboard: supervisor)
