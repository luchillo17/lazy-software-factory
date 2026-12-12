# Vendor Effect source for coding agents

Keep the full source tree from [Effect-TS/effect](https://github.com/Effect-TS/effect) under `repos/effect` at the release tag matching the exact npm pin. Every checkout then has the same [agent guide](../../repos/effect/LLMS.md), implementations and tests, even offline. This tree is **read-only**. Applications import the npm packages. Nx, Prettier and editor search exclude the reference.

## Status

accepted

## Refreshing the reference

1. Update the exact versions of `effect`, `@effect/platform-node` and `@effect/vitest` together. Leave `repos/effect` clean.
2. Run `node scripts/sync-effect-reference.ts`. The script reads the root pin, fetches the corresponding `effect@<version>` tag in a temporary bare clone, checks its package version and stages only the reference tree. It verifies the staged tree against upstream, including file modes. It makes no commit.
3. Record the reported tag and upstream commit in the refresh commit message. Review the application changes separately with `git diff HEAD -- . ':!repos/effect'`. Run the workspace type checks and tests.

The initial import used `git subtree`. Subsequent refreshes replace the entire snapshot, so the original subtree merge metadata alone cannot identify the current release. Compare `git rev-parse HEAD:repos/effect` on a committed checkout (or `git write-tree --prefix=repos/effect/` for the index) with the release's Git tree ID.

## Considered Options

- **Docs / web search only** — rejected; agents need patterns and surrounding structure, and docs often lag or omit idiomatic usage (Effect team guidance).
- **Rely on `node_modules/effect`** — rejected; published artifacts are often compiled/flattened, and agents commonly skip gitignored dependency trees.
- **Git submodule** — workable but rejected for day-to-day friction (explicit init on clone, indirection, `.gitmodules`); subtree keeps reference files in-tree.
- **Shared clone only** requires per-machine setup and can drift from the npm pin when projects use different versions.
- **Tracking upstream main** would give agents examples that can depend on unreleased APIs.
- **Import or edit code under `repos/`** — rejected; vendored tree is reference only, not an app source root.
