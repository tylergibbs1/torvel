// The product is Torvel. The old name may appear only in the migrations that read data saved
// under it (files named legacy-name.*), so a stale name from memory or an old branch fails here.
import { execFileSync } from "node:child_process";

const OLD = /unbuilt/i;
const ALLOWED =
  /(^|\/)legacy-name\.(test\.)?(ts|tsx|mjs)$|^scripts\/check-name\.mjs$|^pnpm-lock\.yaml$/;

// Tracked and untracked-but-not-ignored files, so a new file is checked before its first commit.
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  },
)
  .split("\0")
  .filter(Boolean);

const { readFileSync, statSync } = await import("node:fs");
const isFile = (f) => {
  try {
    return statSync(f).isFile();
  } catch {
    return false;
  }
};
const problems = [];
for (const file of files) {
  if (ALLOWED.test(file) || !isFile(file)) continue;
  if (OLD.test(file))
    problems.push(`${file}: the path uses the old product name; rename it to Torvel`);
  const buf = readFileSync(file);
  if (buf.subarray(0, 8000).includes(0)) continue;
  const lines = buf.toString("utf8").split("\n");
  lines.forEach((line, i) => {
    if (OLD.test(line))
      problems.push(`${file}:${i + 1}: old product name; use Torvel (or torvel / TORVEL)`);
  });
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    `\n${problems.length} use(s) of the old product name. Only legacy-name.* migrations may mention it.`,
  );
  process.exit(1);
}
console.log("name check: Torvel everywhere");
