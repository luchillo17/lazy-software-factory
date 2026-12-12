/** Refresh the read-only release snapshot without importing upstream history (ADR-0012). */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "https://github.com/Effect-TS/effect.git";
const path = "repos/effect";
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version: string = manifest.devDependencies.effect;
if (!/^4\.\d+\.\d+$/.test(version)) {
  throw new Error("Expected an exact stable Effect 4 pin in package.json");
}
const tag = `effect@${version}`;

function git(args: string[], input?: string): string {
  return execFileSync("git", args, {
    cwd: root,
    input,
    encoding: "utf8",
  }).trim();
}

const temp = mkdtempSync(join(tmpdir(), "effect-source-"));
try {
  git([
    "clone",
    "--quiet",
    "--bare",
    "--depth=1",
    "--branch",
    tag,
    source,
    temp,
  ]);
  const release = (...args: string[]) => git(["-C", temp, ...args]);
  const commit = release("rev-parse", `refs/tags/${tag}^{commit}`);
  const tree = release("rev-parse", `${commit}^{tree}`);
  const pkg = JSON.parse(
    release("show", `${commit}:packages/effect/package.json`)
  );
  if (pkg.name !== "effect" || pkg.version !== version) {
    throw new Error(`Mismatched package at ${tag}`);
  }

  const stagedTree = () => git(["write-tree", `--prefix=${path}/`]);
  if (stagedTree() !== tree) {
    if (git(["status", "--porcelain", "--ignored", "-uall", "--", path])) {
      throw new Error(`Refusing to overwrite local changes under ${path}`);
    }
    // Fetch only the tree and preserve file modes by staging via Git.
    git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", temp, tree]);
    const wrap = (name: string, id: string) =>
      git(["mktree"], `040000 tree ${id}\t${name}\n`);
    const snapshot = wrap("repos", wrap("effect", tree));
    git([
      "restore",
      "--staged",
      "--worktree",
      `--source=${snapshot}`,
      "--",
      path,
    ]);
    if (stagedTree() !== tree) {
      throw new Error(`Staged ${path} does not match ${tag}`);
    }
  }
  git(["diff", "--quiet", "--", path]);
  console.log(`${tag} at ${commit} verified in ${path} (tree ${tree})`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
