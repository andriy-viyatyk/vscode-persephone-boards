# Releasing

Pushing a version tag publishes the extension to the Visual Studio Marketplace and Open VSX and
creates a GitHub Release with the `.vsix` attached ([`.github/workflows/release.yml`](../.github/workflows/release.yml)).

```sh
npm version patch        # or minor / major: bumps package.json, commits, creates tag vX.Y.Z
git push --follow-tags
```

The workflow fails before publishing if the tag does not match `package.json`'s version.
`vscode:prepublish` runs typecheck, lint and the production build; the VS Code integration tests
are not run in the workflow, so run `npm test` locally before tagging.

## Authentication: Trusted Publishing, no stored tokens

Both registries trust the GitHub Actions OIDC token of this workflow; there are no publishing
secrets in the repository.

| Where | Registration |
|---|---|
| GitHub | Environment `release` (Settings → Environments), deployment rule: tags `v*` |
| Visual Studio Marketplace | Publisher `andriy-viyatyk` → Trusted Publishing → policy "Release workflow": owner `andriy-viyatyk`, repository `vscode-persephone-boards`, workflow `release.yml`, environment `release` |
| Open VSX | Namespace `andriy-viyatyk` → Trusted Publishers → GitHub, extension `persephone-boards`, same repository, workflow and environment |

Renaming the workflow file or the environment breaks publishing until both registrations are
updated. Azure DevOps global Personal Access Tokens were retired on 2026-12-01, so the Marketplace
cannot be published with a PAT from CI.
