# Contributing

Thanks for helping shape **lazy-software-factory**.

## Principles

1. **Agents propose, code disposes** — agents **can** run lint, format, typecheck, and tests while building if that helps them (e.g. TDD / `/implement`). We don't prescribe how agents work. What matters is **pass/fail routing**: orchestration still runs those checks as hard gates after (or between) agent steps — green advances, red routes back. Code decides whether the workflow may continue.
2. **Skills = behavior, Runtime = isolation/agents, ADW = routing** — process lives in skills/prompts; sandbox + agent providers live in `packages/runtime`; pass/fail graphs live in `packages/adw`. Sandcastle is not in our stack (prior art only).
3. **Keep the control plane thin and inspectable** — prefer small TypeScript workflows over one opaque agent session.
4. **Defer product lock-in** — Nx + extractable packages are decided (ADR-0002); don't assume a hosted cloud product until there's a clear need.
5. **Self-building** — after bootstrap, prefer changing this repo through the factory’s own ADWs (ADR-0006, ADR-0007).

## How to help

- Open an issue for ADW designs, gate designs, or Runtime provider ideas before large PRs.
- Prefer vertical slices with tests over broad scaffolding.
- Use clear PR descriptions: problem → approach → how to verify.

## Local setup (recommended)

- **Windows with Git Bash**, or Linux/WSL2, with Git and `gh`
- **Node.js 24 LTS** recommended. See `engines` in the root `package.json` for supported versions.
- **pnpm 12** via Corepack. Run `corepack enable pnpm` once and use the version pinned in `package.json`.
- **Docker** (classic daemon for local warm sandboxes — ADR-0008)

TypeScript is **erasable-syntax only** (`erasableSyntaxOnly` in `tsconfig.json`) so scripts run with `node *.ts`. `pnpm install` runs `postinstall` → installs the `github/gh-stack` gh extension when missing (skips cleanly if already present or `gh` is absent). Enable stacked PRs on the GitHub repo if `gh stack` exits 9.

```bash
cp .env.example .env
# fill CURSOR_API_KEY + GH_TOKEN (Issues/Contents/PRs — see .env.example)
pnpm install --frozen-lockfile
pnpm typecheck
pnpm nx show projects
# optional re-check:
pnpm ensure:gh-stack
```

### Effect language server

Open the repository root in Cursor or VS Code with the recommended [TypeScript 7 extension](https://marketplace.visualstudio.com/items?itemName=TypeScriptTeam.native-preview). After installing dependencies, reload the editor if it was already open. If prompted, choose the workspace TypeScript version under `node_modules/@typescript/native/bin`. The `typescript` package name is reserved for Nx's compatibility API.

Run `pnpm exec tsc --version` and look for `+effect-tsgo`. If missing, run `pnpm run prepare` and restart the TypeScript server. You can also check a single file outside the editor.

```sh
pnpm exec effect-tsgo diagnostics --file packages/adw-worker/src/framing.ts --format json --list-files
```

Look for `detectedEffect` set to `v4` and `filesWithoutPlugin` set to zero. For a manual editor check, add an unused `Effect.succeed(42)` statement to a TypeScript file that imports `Effect`. Look for the `floatingEffect` diagnostic and undo the edit. The [vendored source](repos/effect/LLMS.md) stays available on disk for coding agents even though the editor hides it from search, file watching and auto-imports.

### Toolchain upgrades

Use `pnpm exec nx migrate <version>` to update Nx and its plugins together. Review the plan, install with `pnpm install --no-frozen-lockfile`, run `pnpm exec nx migrate --run-migrations` and check any follow-up instructions. Verify the graph and run `pnpm exec nx run-many -t typecheck test --skipNxCache`.

Follow [Nx's TypeScript guidance](https://nx.dev/docs/kb/typescript-7). The `@typescript/native` alias provides TypeScript 7 for `tsc`. The `typescript` alias provides the TypeScript 6 API for project analysis. Keep the compiler version compatible with [Effect's native tooling](https://github.com/Effect-TS/tsgo). The prepare script patches the compiler so Nx typechecks include Effect diagnostics. See [ADR-0012](./docs/adr/0012-vendor-effect-source-for-agents.md) when updating Effect.

Language and ADRs: [CONTEXT.md](./CONTEXT.md), [docs/adr](./docs/adr/). Depending on extractable packages from outside this monorepo’s apps: [docs/extractability.md](./docs/extractability.md). Compact `gh stack` agent skill: [`luchillo17/gh-stack-compact`](https://github.com/luchillo17/gh-stack-compact) (`npx skills add luchillo17/gh-stack-compact`).

## Code of conduct

Be respectful. Assume good intent. Disagreement is fine; dismissiveness isn't.
