/**
 * lint-staged → Nx Prettier (`nx format:write`).
 * Nx wants `--files=a,b`; it does not take positional paths.
 */
import { relative } from "node:path";

export default {
  "*": (filenames) => {
    // A release snapshot contains thousands of files. Keep the upstream
    // bytes intact and avoid passing them all to Nx on the command line.
    const files = filenames.filter(
      (file) => !/^repos[/\\]/.test(relative(process.cwd(), file))
    );
    return files.length === 0
      ? []
      : [`pnpm nx format:write --files=${files.join(",")}`];
  },
};
