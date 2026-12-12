/**
 * Seam: packages/adw-worker/runner/stage-cursor-sdk-deps.mjs
 * Stages the lockfile-derived @cursor/sdk production closure for the runner image.
 */
import { describe, expect, it } from "@effect/vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const monorepoRoot = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../.."
);
const stageScript = resolve(
  monorepoRoot,
  "packages/adw-worker/runner/stage-cursor-sdk-deps.mjs"
);

const hostLinuxNative = (): string => {
  const arch = process.arch;
  if (arch === "x64") return "sdk-linux-x64";
  if (arch === "arm64") return "sdk-linux-arm64";
  throw new Error(`unsupported arch for linux native staging: ${arch}`);
};

describe("stage-cursor-sdk-deps", () => {
  it(
    "stages a self-contained SDK and only the target Linux helpers",
    { timeout: 30_000 },
    async () => {
      const runner = await mkdtemp(join(tmpdir(), "cursor-mods-"));
      const staged = join(runner, "cursor-mods");
      const dest = join(runner, "node_modules");
      const linuxNative = hostLinuxNative();
      try {
        execFileSync(
          process.execPath,
          [
            stageScript,
            "--root",
            monorepoRoot,
            "--dest",
            staged,
            "--linux-native",
            linuxNative,
          ],
          { cwd: monorepoRoot, stdio: "pipe" }
        );

        // Mirror the Dockerfile's COPY into the runner's node_modules.
        await rename(staged, dest);
        execFileSync(
          process.execPath,
          ["--input-type=module", "-e", "import { Agent } from '@cursor/sdk';"],
          {
            cwd: runner,
            stdio: "pipe",
          }
        );

        const sdk = JSON.parse(
          await readFile(join(dest, "@cursor/sdk/package.json"), "utf8")
        );
        for (const dep of Object.keys(sdk.dependencies)) {
          expect((await stat(join(dest, dep, "package.json"))).isFile()).toBe(
            true
          );
        }
        expect((await readdir(join(dest, "@cursor"))).sort()).toEqual([
          "sdk",
          linuxNative,
        ]);
        const helper = JSON.parse(
          await readFile(
            join(dest, "@cursor", linuxNative, "package.json"),
            "utf8"
          )
        );
        expect(helper.version).toBe(
          sdk.optionalDependencies[`@cursor/${linuxNative}`]
        );
        const entries = await readdir(dest, {
          recursive: true,
          withFileTypes: true,
        });
        expect(entries.filter((entry) => entry.isSymbolicLink())).toEqual([]);
      } finally {
        await rm(runner, { recursive: true, force: true });
      }
    }
  );
});
