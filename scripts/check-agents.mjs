// Keeps the contributor guide for agents true (AGENTS.md, .agents/skills). Fails when:
//   - AGENTS.md or a SKILL.md names a path (in backticks) or a `pnpm <script>` that does not exist
//   - the skill table in AGENTS.md and the folders in .agents/skills disagree
//   - a SKILL.md has no front matter, or its `name` is not its folder
//   - AGENTS.md grows past AGENTS_MAX characters or a SKILL.md past SKILL_MAX
//   - CLAUDE.md is anything but the import of AGENTS.md plus one line (so the two cannot drift)
//   - .claude/skills is not a link to .agents/skills
//   - SECURITY.md, DISCLAIMER.md or NOTICE is missing, or README.md does not link the first two
// Before the real check it runs on planted probes and fails unless each is reported.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const AGENTS_MAX = 5600;
const SKILL_MAX = 3600;
const SKILLS_DIR = ".agents/skills";
const PROBE_DIR = "scripts/.agents-probe";
/** pnpm's own commands, which are not package.json scripts. */
const PNPM_BUILTINS = new Set(["install", "add", "exec", "dlx", "licenses", "why", "outdated"]);

const scripts = new Set(Object.keys(JSON.parse(readFileSync("package.json", "utf8")).scripts));

/** Backticked text that reads as a repository path: has a slash or a file extension, no placeholders. */
function pathsIn(text) {
  return [...text.matchAll(/`([^`\s]+)`/g)]
    .map((m) => m[1])
    .filter((t) => !/[<>*{}()"'=@:]/.test(t) && !t.startsWith("-"))
    .filter((t) => t.includes("/") || /\.(md|ts|tsx|mjs|json)$/.test(t))
    .filter((t) => !/^[a-z]+\.[a-z_]+$/.test(t) || /\.(md|ts|tsx|mjs|json)$/.test(t));
}

function checkFile(file, text, max) {
  const problems = [];
  if (text.length > max)
    problems.push(
      `${file} is ${text.length} characters, over its cap of ${max}; move detail into a skill.`,
    );
  for (const p of pathsIn(text))
    if (!existsSync(p)) problems.push(`${file} names \`${p}\`, which does not exist.`);
  for (const m of text.matchAll(/\bpnpm ([a-z][\w:-]*)/g))
    if (!scripts.has(m[1]) && !PNPM_BUILTINS.has(m[1]))
      problems.push(`${file} names \`pnpm ${m[1]}\`, which is not a script in package.json.`);
  return problems;
}

function checkSkills(agentsFile, agentsText, skillsDir) {
  const problems = checkFile(agentsFile, agentsText, AGENTS_MAX);
  const folders = existsSync(skillsDir)
    ? readdirSync(skillsDir).filter((n) => lstatSync(join(skillsDir, n)).isDirectory())
    : [];
  const routed = new Set(
    [...agentsText.matchAll(/^\| `\.agents\/skills\/([\w-]+)\/SKILL\.md` +\|/gm)].map((m) => m[1]),
  );
  for (const name of folders) {
    if (!routed.has(name))
      problems.push(`${agentsFile}: the skill table has no row for ${skillsDir}/${name}.`);
    const file = join(skillsDir, name, "SKILL.md");
    if (!existsSync(file)) {
      problems.push(`${file} is missing.`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
    if (!front) problems.push(`${file} needs front matter with name and description.`);
    else if (front[1].trim() !== name)
      problems.push(`${file}: name is "${front[1]}", not "${name}".`);
    problems.push(...checkFile(file, text, SKILL_MAX));
  }
  for (const name of routed)
    if (!folders.includes(name))
      problems.push(
        `${agentsFile}: the skill table routes to ${name}, which has no folder in ${skillsDir}.`,
      );
  return problems;
}

function checkRoot() {
  const problems = [];
  const claude = existsSync("CLAUDE.md") ? readFileSync("CLAUDE.md", "utf8") : "";
  const lines = claude.split("\n").filter((l) => l.trim() !== "");
  if (lines[0] !== "@AGENTS.md" || lines.length > 2)
    problems.push(
      "CLAUDE.md must be `@AGENTS.md` and at most one more line; put the content in AGENTS.md.",
    );
  const link = ".claude/skills";
  if (
    !existsSync(link) ||
    !lstatSync(link).isSymbolicLink() ||
    readlinkSync(link).replace(/\/$/, "") !== "../.agents/skills"
  )
    problems.push(
      `${link} must be a relative link to ../.agents/skills (ln -s ../.agents/skills ${link}).`,
    );
  for (const file of ["SECURITY.md", "DISCLAIMER.md", "NOTICE"])
    if (!existsSync(file)) problems.push(`${file} is missing.`);
  const readme = readFileSync("README.md", "utf8");
  for (const file of ["SECURITY.md", "DISCLAIMER.md"])
    if (!readme.includes(`](${file})`)) problems.push(`README.md must link ${file}.`);
  return problems;
}

let failed = false;
try {
  mkdirSync(join(PROBE_DIR, "skills", "probe-skill"), { recursive: true });
  writeFileSync(
    join(PROBE_DIR, "skills", "probe-skill", "SKILL.md"),
    "---\nname: probe-skill\ndescription: probe\n---\n\nRead `docs/missing-probe.md`, then run `pnpm no-such-script`.\n",
  );
  const table =
    "| Skill | When |\n| --- | --- |\n| `.agents/skills/probe-skill/SKILL.md` | probe |\n| `.agents/skills/ghost-skill/SKILL.md` | probe |\n";
  const probed = checkSkills(
    "probe/AGENTS.md",
    `${table}${"x".repeat(AGENTS_MAX)}`,
    join(PROBE_DIR, "skills"),
  );
  for (const expected of [
    "docs/missing-probe.md",
    "pnpm no-such-script",
    "ghost-skill",
    "over its cap",
  ])
    if (!probed.some((p) => p.includes(expected))) {
      console.error(`agents check did not report its probe: ${expected}`);
      failed = true;
    }
} finally {
  rmSync(PROBE_DIR, { recursive: true, force: true });
}

for (const p of [
  ...checkSkills("AGENTS.md", readFileSync("AGENTS.md", "utf8"), SKILLS_DIR),
  ...checkRoot(),
]) {
  console.error(p);
  failed = true;
}
if (failed) process.exit(1);
console.log("agents check fires on its probes and AGENTS.md and the skills are true");
