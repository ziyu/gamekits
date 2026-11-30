# Changesets

GameKits uses Changesets to automate package version PRs and release publishing.

- Current prerelease mode: `alpha`.
- Current publish scope: `@gamekits/*`.
- Each public package keeps its own manifest version; internal workspace ranges resolve against the referenced package version.
- Public packages are independently versioned (`fixed: []`, `linked: []`). Only changed packages and dependents that require a dependency update receive new versions.
- `@gamekits/platform-tauri` stays ignored until the Wave 4 Tauri validation path is ready.

Ordinary PRs receive an automatic changeset for their changed packages. Use `changeset:major`, `changeset:minor`, or `changeset:patch` labels to override the bump. Keep `.changeset/pre.json` consumption history when changing release configuration so previously released changesets are not replayed.

See [the release runbook](../docs/release.md) for the Version PR, selective publication and recovery workflow.

When the alpha phase is ready to become a stable release, run:

```bash
corepack pnpm changeset pre exit
```
