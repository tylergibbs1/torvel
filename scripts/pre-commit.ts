// Staged checks, in order, so lint reads what format accepted and knip runs last (it reads the
// whole repo). Every step only checks: fix with `pnpm format`, stage again, commit again.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const bin = (name: string) => join(ROOT, "node_modules/.bin", name);
const git = spawnSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], {
  cwd: ROOT,
  encoding: "utf8",
});
const staged = git.stdout.split("\0").filter(Boolean);

// Any code or manifest change can leave a file, export or dependency unused.
const KNIP_INPUT = /\.(?:[cm]?[jt]sx?)$|(?:^|\/)package\.json$|^knip\.(?:jsonc|baseline\.json)$/;

const steps: { name: string; command: string; args: string[]; when: boolean }[] = [
  {
    name: "biome format",
    command: bin("biome"),
    args: ["format", "--staged", "--no-errors-on-unmatched"],
    when: staged.length > 0,
  },
  {
    name: "biome lint",
    command: bin("biome"),
    args: ["lint", "--staged", "--no-errors-on-unmatched"],
    when: staged.length > 0,
  },
  {
    name: "knip",
    command: process.execPath,
    args: [join(ROOT, "scripts/check-knip.ts")],
    when: staged.some((file) => KNIP_INPUT.test(file)),
  },
];

for (const step of steps.filter((s) => s.when)) {
  const { status } = spawnSync(step.command, step.args, { cwd: ROOT, stdio: "inherit" });
  if (status !== 0) {
    console.error(
      `\npre-commit: ${step.name} failed. Fix it (\`pnpm format\` for formatting), stage, commit.`,
    );
    process.exit(status ?? 1);
  }
}
