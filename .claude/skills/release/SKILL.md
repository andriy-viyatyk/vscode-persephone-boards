---
name: release
description: Publish a new version of the Persephone Boards extension to the Visual Studio Marketplace and Open VSX. Use when the user asks to release, publish, ship a new version, or bump the extension version. Covers the pre-release checks, the version bump and tag push that trigger the GitHub Actions release workflow, watching it, and checking both listings.
---

# Releasing the extension

Publishing is automatic: pushing a `vX.Y.Z` tag runs
[`.github/workflows/release.yml`](../../../.github/workflows/release.yml), which publishes the same
`.vsix` to the Visual Studio Marketplace and Open VSX and creates a GitHub Release with it. Both
registries use **Trusted Publishing** (GitHub OIDC); there are no tokens or secrets to handle.
Background and where each registration lives: [doc/releasing.md](../../../doc/releasing.md).

Publishing is public and cannot be undone (a version number can never be reused). Release only when
the user asks for it, and confirm the version bump (patch / minor / major) if they did not say.

## Steps

1. **Clean tree on `main`, up to date.** `git status --short` shows only the known untracked
   files (`.boards/tasks-board/ui.log`, `samples/workspace/.boards/test.todo`); commit what belongs
   in the release first (only when the user asked for commits). `git pull --ff-only`.
2. **Checks pass locally.** `npm test` (compiles, lints, runs the VS Code integration tests). The
   workflow only runs typecheck, lint and the production build (`vscode:prepublish`), not the
   integration tests.
3. **Bump and tag.** `npm version patch -m "Release v%s"` (or `minor` / `major`). It updates
   `package.json` and `package-lock.json`, commits them with that message and creates tag
   `vX.Y.Z`. The bump commit is mechanical, so it carries no co-author line.
4. **Push with the tag.** `git push --follow-tags origin main`.
5. **Watch the run.** `gh run list --workflow release.yml --limit 1`, then
   `gh run watch <id> --exit-status`. On failure: `gh run view <id> --log-failed`.
6. **Check the listings** (they can lag a few minutes):
   - `npx vsce show andriy-viyatyk.persephone-boards --json` → `versions[0].version`
   - `curl -s https://open-vsx.org/api/andriy-viyatyk/persephone-boards` → `.version`
   - `gh release view vX.Y.Z` (has the `.vsix` asset)
7. Report the version, the run result and both listing versions to the user.

## When the run fails

- **"Tag does not match package.json"**: the tag was created by hand. Delete it
  (`git push origin :refs/tags/vX.Y.Z`, `git tag -d vX.Y.Z`) and use `npm version`.
- **Marketplace 401/403 on `--oidc`**: the Marketplace Trusted Publishing policy no longer matches
  (repository, workflow file name `release.yml`, environment `release`). The user fixes it at
  `https://marketplace.visualstudio.com/manage/publishers/andriy-viyatyk` → Trusted Publishing.
- **Open VSX trusted-publishing error**: same check at
  `https://open-vsx.org/user-settings/namespaces` → `andriy-viyatyk` → Trusted Publishers.
- **Partial publish** (Marketplace succeeded, Open VSX failed): do not bump the version. Fix the
  cause, then `gh run rerun <id>`. The run is safe to repeat: both publish steps use
  `--skip-duplicate`, and the GitHub Release step skips an existing release.
- **Never** fall back to a Personal Access Token: Azure DevOps global PATs were retired on
  2026-12-01.

## Don't

- Don't publish from a local machine with `vsce publish` / `ovsx publish` unless the user asks;
  the workflow is the single publishing path.
- Don't add `"preview": true` back to `package.json` (removed in US-066).
- Don't rename `release.yml` or the `release` environment without updating both registrations.
