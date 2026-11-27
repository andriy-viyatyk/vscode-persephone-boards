---
id: US-022
kind: task
title: Chat tool and tree skeleton
status: done
epic: EPIC-005
priority: high
created: 2026-11-27
updated: 2026-11-27
completed: 2026-11-27
tags: [agent, chat-tool, ai-vision]
---

# US-022: Chat tool and tree skeleton

**Epic:** [EPIC-005](../../epics/EPIC-005.md) (its "Decisions" section is binding: tool name `persephone_call`,
`toolReferenceName` `persephone`, `canBeReferencedInPrompt: true`, module layout, Restricted Mode rule, length cap,
seen kinds). Roadmap: [Phase 4](../../roadmap.md).

## Goal

After this task, an agent in VS Code agent mode (and `#persephone` in a prompt) can call one language model tool,
`persephone_call`, with no path and get the overview of a small tree: a root node listing its members and a minimal
`guides` node. The tool, the transport-neutral call adapter and the root are built so that US-023..US-025 add one
node module each (`commands`, `settings`, `extensions`, `editors`, `tabs`, `workspace`, `terminals`, `tasks`,
`diagnostics`) by adding one line to one file, and Phase 5 adds an MCP transport that reuses the adapter unchanged.

Out of scope: any real node beyond `guides`; the MCP server; Copilot-login-dependent tests.

## Background (verified findings)

Sources: `node_modules/@types/vscode/index.d.ts` (1.101), the VS Code **1.101.0** bundle the tests download
(`.vscode-test/vscode-win32-x64-archive-1.101.0/resources/app/out/vs/workbench/workbench.desktop.main.js`, minified;
cited as "1.101 bundle"), the ai-vision source (`C:\projects\ai-vision`, v1.5.0, the npm `latest`), Persephone's source,
and a throwaway experiment in the session scratchpad (not in the repo).

### VS Code language model tools

- **API shape.** `lm.registerTool<T>(name, tool: LanguageModelTool<T>): Disposable` (index.d.ts:20398). `LanguageModelTool<T>`
  has `invoke(options: LanguageModelToolInvocationOptions<T>, token)` and optional `prepareInvocation(options:
  LanguageModelToolInvocationPrepareOptions<T>, token)` (index.d.ts:20720-20740). `prepareInvocation` "Must be free of
  side-effects" and "A call to `prepareInvocation` is not necessarily followed by a call to `invoke`" (:20731-20733).
  `PreparedToolInvocation` is `{ invocationMessage?, confirmationMessages? }` (:20758); `LanguageModelToolConfirmationMessages`
  is `{ title: string; message: string | MarkdownString }` (:20743), shown with "Continue" / "Cancel" buttons (:20740).
  `LanguageModelToolResult` takes `Array<LanguageModelTextPart | LanguageModelPromptTsxPart>` (:20612-20625); `LanguageModelTextPart`
  is at :20579.
- **Contribution is mandatory.** The 1.101 bundle's `registerToolImplementation` throws `Tool "<name>" was not contributed.`
  when the name is missing from `contributes.languageModelTools`. Required fields: `name`, `displayName`, `modelDescription`
  (bundle schema `required`). `name` must match `^[\w-]+$` and must not start with `copilot_` or `vscode_` (schema `pattern`
  `^(?!copilot_|vscode_)[\w-]+$`); `persephone_call` is valid. `toolReferenceName` must match `^[\w-]+$`, and
  `canBeReferencedInPrompt: true` without `toolReferenceName` is an error. Other fields: `userDescription`, `icon` (string
  or `{light, dark}`), `inputSchema` (JSON Schema object), `when` (context key expression), `tags` (strings, not starting with
  `copilot_`/`vscode_`). Doc: https://code.visualstudio.com/api/extension-guides/ai/tools (field list; it uses `{verb}_{noun}`
  names).
- **No `activationEvents` needed.** The extension point has an `activationEventsGenerator` that adds `onLanguageModelTool:<name>`
  for every contributed tool (1.101 bundle). The extension also already activates on `onStartupFinished` (package.json:25-29),
  so the implementation is registered before any chat request; the generated event is the safety net, and `invokeTool` itself
  calls `activateByEvent('onLanguageModelTool:<id>')` when no implementation is registered yet.
- **Confirmation: the tool decides in 1.101.** In the bundle's `invokeTool`, a confirmation is requested only when the object
  returned by `prepareInvocation` has `confirmationMessages` (`g?.confirmationMessages` in the chat-session branch). With no
  `confirmationMessages` the tool runs without a prompt. This contradicts the docs page, which says "A generic confirmation
  dialog will always be shown for tools from extensions" and does not say a tool can skip it; the d.ts (:20766-20769) says
  "The presence of this property indicates that the user should be asked to confirm". **Source wins for 1.101, but the docs
  suggest the behaviour may not be a stable contract**; see Concerns 1. When a confirmation is shown, VS Code adds
  `allowAutoConfirm = true` (users get "Always Allow" per tool), and `chat.tools.autoApprove` (setting) can approve it
  without a prompt (1.101 bundle).
- **Invoking outside chat.** `lm.invokeTool(name, { toolInvocationToken: undefined, input }, token?)` (index.d.ts:20432,
  :20635-20649): "If the tool is being invoked outside of a chat request, `undefined` should be passed instead, and no special
  UI except for confirmations will be shown." In the bundle the no-chat-context branch (`else`) shows a **modal**
  `dialogService.confirm` if `confirmationMessages` is set, which would block a test. **Tests may only `invokeTool` read-only
  inputs (no confirmation); mutating behaviour is covered at adapter level.** `lm.tools` lists registered tools
  (:20405). Neither the d.ts nor the bundle's `invokeTool` validates the input against `inputSchema` on the main thread
  (the d.ts says it is validated; not observed in the bundle), so the adapter must validate its own input.
- **Visibility gate.** Extension tools appear to models only when setting `chat.extensionTools.enabled` is on (bundle
  `getTools`; `nm.ExtensionToolsEnabled = "chat.extensionTools.enabled"`). Document it in the README; do not work around it.
- **Workspace Trust.** `workspace.isTrusted: boolean` (index.d.ts:14376). The repo already wraps it:
  `TrustState { isTrusted(); onDidGrantTrust }` and `createVsCodeTrustState()` in `src/permissions/workspaceTrust.ts:4-15`
  (used at `src/extension.ts:40`); tests use `FakeTrust` (`src/test/helpers/testPermissions.ts:29`). The manifest already
  declares `capabilities.untrustedWorkspaces.supported: "limited"` (package.json:19-24), so the extension activates in
  Restricted Mode and the tool is registered there; the rule in this task is the gate.
- **Test host.** `.vscode-test.mjs` runs VS Code 1.101.0 with `--disable-extensions --disable-workspace-trust` in two
  launches; the `main` suite globs `out/test/*.test.js` and `out/test/!(fsworkspace)/**/*.test.js`, so new tests under
  `src/test/agent/` and `src/test/chatTool/` run with no config change. `src/test/extension.test.ts` is the smoke pattern
  (`getExtension(...).activate()`). The Restricted Mode rule cannot be tested with real trust in this host; use a fake
  `isTrusted`.

### ai-vision (v1.5.0)

- **API.** `resolveCall(root, request: ICallRequest, seenKinds?: SeenKinds): Promise<ICallResult>`
  (`C:\projects\ai-vision\src\core\resolver.ts:72`). `ICallRequest = { path, args?, value?, hints?, maxLength? }` (:27-35).
  `ICallResult = { path, result?, hint?: {kind,text}, warning?, error?, code?, resolvedUpTo?, truncated?, totalLength?,
  shown?, total?, ... }` (:37-61). `SeenKinds = Set<string>` (:63).
- **Descriptor contract** (`src/core/types.ts`): `aiVision: { kind, summary, members[], overview?, help?, children?,
  restricted?, index?, provide?, suggest?, summarize? }`; member `{ name, kind: 'property'|'method', summary, signature?,
  caution?, writable?, node?, hidden? }`. `overview` is printed only in the empty-path hint (`hint.ts`: `if (path === "" &&
  descriptor.overview)`). Members are an allow-list (`resolver.ts:136`: unknown name returns the valid list, with "Did you
  mean"). `restricted()` stops a whole subtree (`resolver.ts:117-119`).
- **Seen kinds.** The member list of a kind is sent once per set (`resolver.ts:247-248`, `includeMembers = mode === "always" ||
  !seenKinds.has(kind)`). Persephone clears its set whenever `path` is empty ("A root call is an agent orienting itself"):
  `C:\projects\persephone\src\main\mcp\tools\call-tools.ts` (`if (path.trim() === "") seenKinds.clear()`), and its tool
  description tells the agent so. The VS Code tool API (1.101) gives no chat-session id in `invoke`/`prepareInvocation` options
  (d.ts :20635-20665, :20710), so a set cannot be keyed per conversation.
- **`maxLength`.** Default `DEFAULT_MAX_LENGTH = 20_000` (`result-shaper.ts:10`); it bounds strings and collections
  (`shown`/`total`, `totalLength`). It does not bound the whole serialized envelope (hint text, deep objects), hence the
  adapter's own cap.
- **Method calls come in two forms.** `args: [...]`, **or** parentheses in the path (`path: "settings.update(\"a\",1)"`):
  the parser yields a `call` segment (`path-parser.ts` `PathSegment`: member | index | call | help | describe) and the
  resolver invokes it (`resolver.ts:169-176`, `const args = isLast && request.args ? request.args : segment.args`). A method
  path without `args` or `()` only describes the method (`resolver.ts:177-190`). Assignment is `value` (`resolver.ts:140-165`;
  only when `value !== undefined`, the `hasValue` check at :84-85). **The Restricted Mode check must therefore use `parsePath(path)` and reject
  any `call` segment, plus `args` and `value`, not only the two parameters** (Concerns 3).
- **Packaging: ESM-only.** `package.json` of ai-vision: `"type": "module"`, `exports["."] = { types, import }` (no `require`
  condition), zero runtime dependencies, `sideEffects: false`. Experiment results (scratch project with this repo's
  `tsconfig.json` shape: `module: Node16`, CommonJS output, TS 5.9.3, esbuild 0.28):
  - `import { resolveCall } from 'ai-vision'` in a CJS TS file: **`tsc` error TS1479** (CJS file cannot `require` an ES module).
  - `import type { ICallResult } from 'ai-vision'` alone: error TS1541 (needs a resolution mode).
  - **Works:** `import type { ICallResult, IAiVisionDescriptor } from 'ai-vision' with { 'resolution-mode': 'import' };` for
    types, and `const { resolveCall } = await import('ai-vision')` for values. `tsc --noEmit` is clean; `tsc` emit keeps a real
    `import()`, which Node resolves through the `import` condition; `esbuild --bundle --platform=node --format=cjs` inlines the
    package (about 30 KB of source in the bundle) and the bundled output runs. A plain `require('ai-vision')` fails at runtime
    with `ERR_PACKAGE_PATH_NOT_EXPORTED`, so the dynamic import is also what lets tests in `out/` (tsc output, no bundling) use
    the adapter.
  - `.vscodeignore` excludes `node_modules/**` and `src/**` and `npm run package` uses `vsce package --no-dependencies`, so the
    package must be fully bundled into `dist/extension.js` (it is, by the above).
  - Still to confirm at implementation time (cannot be proven without writing the code): the extension host loads a real
    `import()` of `node_modules/ai-vision` from `out/` (tests) and ESLint (typescript-eslint 8) parses the `with { ... }`
    attribute. Fallback if the test host cannot `import()` it: esbuild-bundle the tests' entry for the adapter tests; see
    Concerns 5.
- **Guides.** ai-vision has no guides feature; Persephone's `guides` is an ordinary node (`GuidesNode implements IAiVisible`,
  `C:\projects\persephone\src\main\mcp\ai-vision\guides.ts`) that the root lists as a member
  (`main-root.ts`: `{ name: "guides", kind: "property", node: true, summary: ... }`) and that uses `children()`, `index(key)`
  and `provide(name)` over a corpus. We copy only the idea: a small static-page node, no search, no filesystem.
- **Tool description.** Persephone's `call` description (`call-tools.ts`, "name: call" block) is: overview-first, an examples
  table, "Put method arguments in `args` and assignments in `value`", "To CALL a method, pass `args` — even when it takes none:
  `args: []`", "An unknown member returns the valid member list", and a note that member lists are sent once per session and a
  no-path call resets that memory. The ai-vision README gives the generalized wording (README "Put it behind one `call` tool").
  Our `modelDescription` is a short, VS Code-specific adaptation of those, not a copy.

### Existing code this task touches

- `src/extension.ts:33-141`: `activate` only wires modules and pushes disposables into `context.subscriptions`; the new
  registration is one more call there (CLAUDE.md "Layout": `extension.ts` only wires).
- `package.json`: `activationEvents` (no change), `contributes` (add `languageModelTools`), `devDependencies`/`dependencies`
  (add `ai-vision`), `engines.vscode: ^1.101.0` (the API exists; no bump).
- No existing `src/agent/`, `src/chatTool/`, `lm.` use (grep of `src` for `lm.registerTool`/`languageModelTools`: none).

## Design

### Module layout (one job per module, direct imports, no barrels)

`src/agent/` (transport-neutral: no `vscode` import in the adapter modules):

| Module | Job |
|---|---|
| `src/agent/aiVisionLoader.ts` | Lazy `import('ai-vision')`, memoized; re-exports the needed **types** (with the `resolution-mode` attribute) so nothing else touches the ESM import. |
| `src/agent/callInput.ts` | `CallInput` type, `parseCallInput(unknown): CallInput \| { error }` (path string, args array, value any, maxLength positive integer; unknown keys ignored; `args` + `value` together is an error), and `classifyCall(input): 'read' \| 'method' \| 'assign'` using `parsePath` for inline `()`. Used by both the adapter and the chat tool's confirmation, so they cannot disagree. |
| `src/agent/callAdapter.ts` | `createCallAdapter({ root, isTrusted, session, maxResultChars })` returning `invoke(input: unknown): Promise<CallOutcome>`; `CallOutcome = { blocks: string[]; isError: boolean }` (plain text blocks, no vscode types). Does validation, the Restricted Mode refusal, `resolveCall`, formatting and the cap. |
| `src/agent/resultText.ts` | `ICallResult` to text blocks (compact JSON of `result` or of `{ error, code?, resolvedUpTo? }`; then `warning`; then `hint.text`) and the total length cap with a "truncated" note. Pure. |
| `src/agent/seenKindsSession.ts` | The seen-kinds policy: one `Set` per window, cleared on an empty-path call and after an idle period (injectable clock). |
| `src/agent/agentTree.ts` | `createAgentTree(deps): IAiVisible`: builds the root descriptor from an explicit list of node entries (`{ name, summary, create }`), imported one by one; **the only file later tasks edit besides their own node module**. Root `kind: "VsCode"`, `overview` text, members generated from the list (`node: true`). |
| `src/agent/nodes/guidesNode.ts` | `guides` node: static built-in pages. |
| `src/agent/guides/guidePages.ts` | The page texts (a `Record<string, string>`); initially `overview` only (how to use `call`: no path first, `args: []`, `value`, `$help`, the Restricted Mode rule). |

`src/chatTool/`:

| Module | Job |
|---|---|
| `src/chatTool/persephoneCallTool.ts` | `class PersephoneCallTool implements vscode.LanguageModelTool<CallToolInput>`: `invoke` (adapter outcome to `LanguageModelToolResult` of `LanguageModelTextPart`s) and `prepareInvocation`. `registerPersephoneCallTool(adapter): vscode.Disposable` calls `vscode.lm.registerTool(TOOL_NAME, ...)`. |
| `src/chatTool/confirmationText.ts` | Pure: `describeCall(input): { invocationMessage, confirmation?: { title, message } }` from `classifyCall` (path, "method call", "assignment"). |

`src/extension.ts`: build the root and adapter, push `registerPersephoneCallTool(...)` to `context.subscriptions`. The adapter's `isTrusted`
is `createVsCodeTrustState().isTrusted` (existing helper).

`src/test/agent/`, `src/test/chatTool/`: tests (below).

### Behaviour

- **Input schema** (contribution `inputSchema`, matches the epic): `path` string; `args` array; `value` (any: schema `{}` with a
  description); `maxLength` integer, minimum 1. No required properties. `hints` and `timeoutMs` are not exposed (epic
  decision lists four parameters).
- **Adapter flow:** parse input (invalid shape: error block, `isError: true`) -> if `path` is empty, reset the session's seen
  kinds -> `classifyCall` -> if not `read` and `!isTrusted()`, refuse with a text naming the path and saying the workspace is
  not trusted (Restricted Mode), without calling `resolveCall` -> `resolveCall(root, { path, args?, value?, maxLength? },
  session.kinds())` -> format blocks -> cap. A thrown exception becomes an error block (never rejects).
- **Result:** `LanguageModelToolResult([new LanguageModelTextPart(block), ...])`, one part per block. `isError` outcomes are
  still returned as text parts (the model reads the message), not thrown, as in the ai-vision adapter.
- **Length cap:** `MAX_RESULT_CHARS` constant in `resultText.ts` (proposed 60_000 characters across all blocks); the
  requested `maxLength` is clamped to [1, 50_000]. Over the cap: cut, then append
  `[output truncated: N of M characters; narrow the path or lower maxLength]`.
- **Seen kinds:** one `Set` per window (extension host instance); cleared on every empty-path call (Persephone's behaviour, and
  the description tells the agent) and when the last call was more than the idle period ago (proposed 10 minutes, constant).
- **Confirmation (`prepareInvocation`):** `read` returns `{ invocationMessage: 'Reading <path or "overview">' }` with no
  `confirmationMessages` (no prompt in 1.101, see Concerns 1); `method` and `assign` return `invocationMessage` plus
  `confirmationMessages: { title: 'Persephone: run a VS Code action', message: <markdown-safe text naming the path, "method
  call" or "assignment", and the argument/value preview truncated to ~300 chars> }`. The message is built from the input with
  Markdown escaped (agent-controlled text must not inject links or formatting; use plain text in a `MarkdownString` with
  `appendText`, or a `string`). In Restricted Mode `prepareInvocation` still shows the confirmation (it has no side effects and the
  refusal happens in `invoke`); Concerns 3 covers the alternative of an `invocationMessage` saying it will be refused.
- **Contribution** (`package.json`, `contributes.languageModelTools[0]`): `name: "persephone_call"`, `toolReferenceName:
  "persephone"`, `canBeReferencedInPrompt: true`, `displayName: "Persephone: call"`, `userDescription`, `modelDescription`
  (the adapted description: overview first with no path, examples for read / `args: []` call / `value` assignment, "unknown
  member returns the valid list", "calling with no path resets the member-list memory"), `icon: "$(tools)"` (to be checked
  visually; Concerns 6), `tags: ["vscode", "editor", "agent"]` (free vocabulary; not defined by the docs), no `when`
  (no gating; the epic wants it on from install), `inputSchema` as above.
- **Root node** (`agentTree.ts`): kind `VsCode`, summary "The live VS Code window this agent is in", `overview` = a compact map
  of areas (generated from the members list, so a node added later appears automatically) plus one example path per area
  and the line "Mutating calls (args / value / `()`) ask the user to confirm and are refused in Restricted Mode". Members
  now: `guides`. A member entry type: `{ name: string; summary: string; example?: string; create: () => IAiVisible }`.
- **`guides` node:** kind `Guides`, members `[]` plus `children()` listing the page keys and `index(key)` returning the page
  text (or `undefined` for an unknown key: ai-vision then answers "No item ..."); `provide`-style `guides.overview` is not added
  (bracket form `guides["overview"]` is the one documented path); `help` explains it.
- **Reads must be side-effect free.** Every property getter on every node reached through `read` calls can run with no
  confirmation, so a node must never do real work in a getter (CLAUDE.md "Agent surface = ai-vision tree" plus this task's
  rule). Put this in the `agentTree.ts` header comment and in the PR checklist of US-023..US-025.

## Implementation plan

- [x] **Dependency and bundle**
  - [x] `package.json`: add `ai-vision` (proposed exact range `~1.5.0`; **`devDependencies`** because it is bundled and
        `vsce package --no-dependencies` ships `dist` only, see Concerns 4); `npm install` updates `package-lock.json`.
  - [x] `src/agent/aiVisionLoader.ts`: memoized `loadAiVision()` with `await import('ai-vision')`; type re-exports with
        `with { 'resolution-mode': 'import' }`.
  - [x] No `esbuild.js` change expected (the experiment bundled with the same flags as `esbuild.js:35-44`); confirm `npm run compile`
        output contains the package (grep `dist/extension.js` for `resolveCall`) and `npm run typecheck` / `npm run lint` pass.
- [x] **Adapter (`src/agent/`)**
  - [x] `callInput.ts` (parse + classify via `parsePath`; inline `()` counts as `method`; `args` array (even empty) counts as `method`;
        `value !== undefined` counts as `assign`; `$help` / `$describe` / bare method names are `read`).
  - [x] `resultText.ts` (blocks, cap, truncation note).
  - [x] `seenKindsSession.ts` (reset on empty path, idle expiry, injectable `now`).
  - [x] `callAdapter.ts` (flow above; no `vscode` import).
  - [x] `agentTree.ts`, `nodes/guidesNode.ts`, `guides/guidePages.ts` (`overview` page).
- [x] **Chat tool (`src/chatTool/`)**
  - [x] `confirmationText.ts`.
  - [x] `persephoneCallTool.ts` (`invoke`, `prepareInvocation`, `registerPersephoneCallTool`; honour the cancellation token before and
        after `resolveCall`).
  - [x] `package.json` `contributes.languageModelTools`.
- [x] **Wiring:** `src/extension.ts` (create tree + adapter with `createVsCodeTrustState().isTrusted`, register the tool, push the
      disposable).
- [x] **Tests** (mocha `tdd`, `out/test/...` discovered by the existing globs)
  - [x] `src/test/agent/callInput.test.ts`: shape validation (non-string path, non-array args, `args` + `value`, bad `maxLength`),
        `classifyCall` table (empty path, `guides`, `guides.$help`, `a.b()` inline call, `a.b` with `args: []`, `value`, `value: null`,
        `value: 0`, parse error path stays `read`).
  - [x] `src/test/agent/callAdapter.test.ts` (fake root built from plain `aiVision` descriptors, fake `isTrusted`): no path returns
        the overview and the member list; unknown member returns the valid list and "Did you mean"; second root call after a kind was
        seen repeats the members (reset), a non-root repeat does not; `maxLength` honoured and clamped; total cap and note; Restricted
        Mode refuses `args`, inline `()` and `value` with the path in the text and does **not** run the member (spy), but reads work and
        `$help` works; exceptions become error blocks; idle expiry with a fake clock.
  - [x] `src/test/agent/agentTree.test.ts`: every member has a non-empty summary and `$help`/overview mention it; `guides` lists
        `overview`, `guides["overview"]` returns text, unknown key errors.
  - [x] `src/test/chatTool/confirmationText.test.ts`: read: no confirmation; method and assign: title/message contain the path and
        kind; Markdown characters in a hostile path/value are escaped or in plain text; long value preview truncated.
  - [x] `src/test/chatTool/persephoneCallTool.test.ts` (in the extension host): `lm.tools` contains `persephone_call` after
        `extension.activate()`; `lm.invokeTool('persephone_call', { toolInvocationToken: undefined, input: {} })` returns text parts whose
        first part parses as JSON and whose hint text mentions `guides`; `input: { path: 'nope' }` returns an error part with the member
        list; **no mutating input is invoked here** (it would open a modal confirmation, see Background). If `invokeTool` is not
        usable in the test host, replace with a check of `lm.tools` plus a direct call of `PersephoneCallTool.invoke`.
  - [x] Existing `src/test/extension.test.ts` activation test still passes.
- [ ] **Verify (main session, isolated test instance):** `npm run compile`, `npm test`, `npm run lint`, `npm run typecheck`; in the dev instance
      (`npm run dev:start`, see `doc/dev-instance.md`) confirm the contribution loads (no Extension Host error, `lm.tools`),
      and with Copilot unavailable there, run the adapter-level checks. A live chat check with `#persephone` belongs to the epic
      exit check (item 6), not this task.
- [x] **Docs:** README section "Agent control" gets a short "Chat tool" paragraph (tool name, `#persephone`, `chat.extensionTools.enabled`,
      confirmation behaviour, Restricted Mode); the full README section is US-026. Check `rg -il "persephone_call|MCP" README.md doc`.

## Decisions (reviewer, 2026-11-27)

- **Concern 1:** skip the confirmation for `read` calls; confirm `method` and `assign`. Reads only describe and return
  data, VS Code's own read tools do not confirm either, and a click per hop would make the tool unusable. The rule
  "reads must be side-effect free" is binding for every node.
- **Concern 3:** in Restricted Mode, `prepareInvocation` for a mutating call shows no confirmation; its `invocationMessage`
  says the call is refused because the workspace is not trusted (`isTrusted` is passed to the tool).
- **Concern 4:** `devDependencies`, `~1.5.0`.
- **Concerns 2, 5, 6, 7:** proposals accepted as written (seen-kinds dedupe with reset + 10 min idle; `import()` with
  the bundling fallback; `$(tools)` icon, checked in verification; 60 000 / 50 000 caps).

## Follow-up: target-aware classification

Reviewer decision 2026-11-27: read-only methods (for example `commands.search("split editor")`) must run without
confirmation and be allowed in Restricted Mode.

Design:
- `src/agent/agentMember.ts`: `AgentMember extends IAiMember { readOnly?: boolean }`; a `readOnly` method must have no side
  effects (same rule as getters).
- `src/agent/callClassifier.ts` (`classifyCall(input, root)`, moved out of `callInput.ts`): walks the path to its target
  without invoking anything (members, `provide`, own properties, `index`), mirroring the resolver. `value` is `assign`;
  `$help`/`$describe` and a call on a property are `read`; a method is `read` only when `readOnly === true`, else `method`.
  Anything it cannot follow (unknown member, mid-path call, async index or value, errors) falls back to the syntax result
  (`args` / `()` is `method`), so the worst case is an extra confirmation. It never touches `seenKinds`.
- The adapter (Restricted Mode gate) and `prepareInvocation` (confirmation) both pass the root to it.
- The confirmation message is a `MarkdownString` built with `appendText`; `confirmationText.ts` stays pure.

Checklist:
- [x] `agentMember.ts`, `callClassifier.ts`, adapter and tool use the classifier
- [x] Tests in `src/test/agent/callClassifier.test.ts` (table, no invocation, Restricted Mode, real `createAgentTree`)
- [x] `MarkdownString.appendText` for the confirmation, test updated

## Concerns / Open questions

1. **Skipping the confirmation for read-only calls (user decision).** Verified for 1.101 in the bundle (no
   `confirmationMessages` means no prompt), but the official docs page says a generic confirmation "will always be shown for
   tools from extensions" and the d.ts only says the property "indicates that the user should be asked". Proposal: skip for
   `read` (reading the overview and walking the tree would otherwise need a click per hop, making the tool unusable), confirm for
   `method` and `assign`. Risk: a later VS Code may always confirm (then every hop asks; harmless, only slower) or a node getter
   may have a side effect (a bug under this design; see the "reads must be side-effect free" rule). Alternative: confirm
   every call (safe, poor experience; "Always Allow" per tool is then the user's choice). Needs a decision before implementation.
2. **Seen kinds without a session id.** One set per window can serve a different chat's agent a short hint it never received.
   Mitigation (decided in the epic, mechanics here): reset on every empty-path call, the description tells the agent to call
   with no path after a context loss, plus idle expiry (10 min proposed). Alternative: `hints: "always"` forced (no dedupe; larger
   results, simplest, never wrong). Proposal keeps the dedupe; flip to always-on if the first live chat test shows confusion.
3. **Restricted Mode must parse the path.** `args`/`value` alone are not enough: `path: "x.y()"` invokes the method. The adapter
   classifies with `parsePath` from ai-vision (the same parser the resolver uses), so there is no second grammar. A path that fails to
   parse is `read` (the resolver returns a syntax error, nothing runs). Open: should `prepareInvocation` in Restricted Mode skip the
   confirmation and show "refused: workspace not trusted" as the invocation message? It needs `isTrusted` in the tool (already an
   adapter dependency); proposal: yes, no confirmation for a call that will be refused. Note VS Code may not offer agent mode in
   Restricted Mode at all; the rule is for Phase 5.
4. **`dependencies` vs `devDependencies`.** The package is bundled, so `devDependencies` is enough and keeps `vsce` from
   warning about unbundled dependencies; the epic text says "dependency". Proposal: `devDependencies`, version `~1.5.0` (additive
   within 1.x per its README; pin the minor because the descriptor contract is ours to track). Check `npm run package` output.
5. **ESM-only import in tests.** The `import()` approach compiles under `module: Node16`, but the test host loading it from `out/`
   is only to be confirmed by running the first adapter test. If it fails, fall back to bundling the test entries with esbuild
   (a new `esbuild.js` target for `src/test/**` adapter tests, or running them against `dist/extension.js` through an exported test
   API). Do not change `tsconfig.json` `module` for the whole repo (it would change the test emit that `vscode-test` runs).
6. **Cosmetics and wording.** `icon: "$(tools)"` is a guess from the codicon set (not checked visually); `displayName`,
   `userDescription` and the `modelDescription` text need the user's eye. `tags` vocabulary is free.
7. **Length cap values** (60 000 chars total, `maxLength` clamp 50 000, idle 10 minutes) are proposals; the epic only says "a length
   cap". Token-aware trimming via `LanguageModelToolInvocationOptions.tokenizationOptions` (d.ts :20659) is not used: it is
   optional and only a hint, characters are deterministic.
8. **`persephone_call` visibility:** governed by `chat.extensionTools.enabled` and the user's tool picker; nothing for us to
   configure. If the user's Copilot does not list it, check those first (README note).

## Acceptance criteria

- [ ] `npm run typecheck`, `npm run lint`, `npm run compile`, `npm test` all pass; `dist/extension.js` contains the bundled
      ai-vision (no runtime `require('ai-vision')`), and `npm run package` produces a `.vsix` that activates.
- [ ] `package.json` contributes `persephone_call` (`toolReferenceName` `persephone`, `canBeReferencedInPrompt: true`, `inputSchema`
      with `path`, `args`, `value`, `maxLength`); `lm.tools` lists it after activation; the extension host log shows no errors.
- [ ] `lm.invokeTool('persephone_call', { toolInvocationToken: undefined, input: {} })` returns the overview text part listing
      `guides`, and a hint part; an unknown member returns the valid member list.
- [ ] Adapter (no `vscode` import under `src/agent/` except `nodes/` that need it later): input validation, seen-kinds reset and expiry,
      `maxLength` clamp, total length cap with note, thrown errors as text.
- [ ] Restricted Mode (fake `isTrusted() === false`): `args`, inline `()` and `value` are refused with a message naming the path
      and the reason, the target member is not executed; reads and `$help` work. In a trusted workspace the same calls run.
- [ ] `prepareInvocation`: no confirmation for reads; a confirmation naming the path and "method call" / "assignment" for mutating
      calls; hostile text in path/args/value cannot inject Markdown links.
- [ ] Adding a node needs only a new `src/agent/nodes/<name>Node.ts` and one entry in `src/agent/agentTree.ts` (shown by the
      `agentTree` test building a root from a fake list).
- [ ] README has the Chat tool paragraph; the dashboard and the epic's task table are current.
- [ ] No regressions in the existing suites.

## Files to modify or create

- Modify: `package.json`, `package-lock.json`, `src/extension.ts`, `README.md`.
- Create: `src/agent/{aiVisionLoader,callInput,callAdapter,resultText,seenKindsSession,agentTree}.ts`,
  `src/agent/nodes/guidesNode.ts`, `src/agent/guides/guidePages.ts`, `src/chatTool/{persephoneCallTool,confirmationText}.ts`,
  `src/test/agent/*.test.ts`, `src/test/chatTool/*.test.ts`.

## Related

- Epic: [EPIC-005](../../epics/EPIC-005.md); roadmap [Phase 4](../../roadmap.md); next tasks US-023..US-025 add nodes.
- Persephone reference (read only): `C:\projects\persephone\src\main\mcp\tools\call-tools.ts`, `...\mcp\ai-vision\guides.ts`,
  `...\mcp\ai-vision\main-root.ts`.
- ai-vision: `C:\projects\ai-vision\README.md`, `src\core\resolver.ts`, `src\core\types.ts`, `src\core\path-parser.ts`.
