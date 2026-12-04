// `pnpm test`: the whole suite runs the heavy project after the rest, alone, so CPU contention
// can't turn its timing suites into timeouts. `pnpm test <files or flags>` is one `vitest run`;
// the root config then sets up only the projects that own the named files.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const vitest = join(import.meta.dirname, "..", "node_modules", ".bin", "vitest");
const run = (args: readonly string[]) =>
  spawnSync(vitest, ["run", ...args], { stdio: "inherit" }).status ?? 1;

const args = process.argv.slice(2);
const phases =
  args.length > 0
    ? [args]
    : [
        ["--project", "!heavy"],
        ["--project", "heavy"],
      ];
for (const phase of phases) {
  const status = run(phase);
  if (status !== 0) process.exit(status);
}
