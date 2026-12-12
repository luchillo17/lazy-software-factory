## Agent skills

### Issue tracker

GitHub Issues via `gh` (`luchillo17/lazy-software-factory`). See `docs/agents/issue-tracker.md`.

### Triage labels

Defaults: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `CONTEXT.md` + `docs/adr/`. See `docs/agents/domain.md`.

### Host isolation

Isolate via **SandboxProvider** when that backend isolates (classic Docker / later cloud). Host sandbox **is** the named cwd: run Host ADW in that tree; provision checks out `adw/<ticketId>` there (`docs/host-self-build.md`). `--cwd` aims; it does not isolate. Linked git worktree (#60) is untested — not a Host isolation path.

### Windows development

Use the native Windows checkout. Prefer Git Bash for shell scripts. From PowerShell, invoke `& 'C:\Program Files\Git\bin\bash.exe' -lc 'pnpm --version'` to select Git Bash explicitly when `bash` resolves to WSL. Use the repo's Corepack pin and `pnpm install --frozen-lockfile` for normal installs. See [CONTRIBUTING.md](CONTRIBUTING.md) for upgrades.

### Skills install (Claude + Cursor)

Canonical skills live in `.agents/skills/`. Claude Code uses `.claude/skills/` as **symlinks** to that tree — not copies. When adding or re-linking project skills, run `npx skills add <owner/repo> --agent claude-code cursor -y` (never Claude alone: the CLI copies). Full recipe and verify steps: `docs/agents/skills-install.md`.

### Effect (vendored reference)

Prefer stable Effect 4 for `packages/*` and `apps/*` when it fits (ADR-0008). Libraries and Node APIs are welcome. Thin root scripts can use plain TypeScript. Check `@stability` on the exports you use, especially for CLI, process and crypto APIs.

Before writing or reviewing Effect code, read `repos/effect/LLMS.md`, then consult the matching source and tests in `repos/effect/`. Keep the tree read-only and import application code from npm. Pin `effect`, `@effect/platform-node` and `@effect/vitest` to the same exact release. When changing that pin, run `node scripts/sync-effect-reference.ts` (ADR-0012). Record reusable patterns under `docs/agents/effect-patterns/`.

For quick feedback on an edited file, run `pnpm exec effect-tsgo diagnostics --file <path> --format json --list-files`. Check that the file reports Effect v4 and that `summary.filesWithoutPlugin` is zero. Use `pnpm exec nx run <project>:typecheck` for the full library check. Keep Effect warnings visible and review new unstable APIs individually.

### Effect Schema closed sets

**Default** for every closed wire set (any finite named values with stable strings/numbers): const object + `Schema.Enum`; call sites use map keys, never bare wire strings. Reach `docs/agents/effect-patterns/schema-enums.md` when adding, changing, or reviewing such sets (also `Schema.Literals`, hand-rolled `"a" | "b"` unions).

<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure
- **New** `packages/*` / `apps/*`: create with `pnpm nx g @nx/js:library` (or the matching app generator) — do not hand-scaffold
- Vendored `repos/` is ignored by Nx (`.nxignore`); not a workspace project

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->
