// Embeds the agent skills in skills/ into the MCP server (apps/mcp/src/skills.generated.ts), so
// `skill_reference` and `torvel skill` serve them without reading the filesystem at run time.
// Every skill is a folder with SKILL.md (front matter `name` equal to the folder, and
// `description`) plus any other .md files. `--check` writes nothing and exits 1 if stale.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../skills", import.meta.url));
const modulePath = fileURLToPath(new URL("../apps/mcp/src/skills.generated.ts", import.meta.url));

function markdownFiles(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return markdownFiles(path);
      return name.endsWith(".md") ? [path] : [];
    });
}

/** Fails loudly on a skill an agent could not find or choose by its description. */
function checkFrontMatter(skill: string, text: string): void {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
  const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(block ?? "")?.[1]?.trim();
  if (field("name") !== skill) {
    throw new Error(`skills/${skill}/SKILL.md: front matter needs "name: ${skill}"`);
  }
  if (!field("description")) {
    throw new Error(`skills/${skill}/SKILL.md: front matter needs a description`);
  }
}

/** A string literal in the quote style the formatter keeps: the one needing fewer escapes. */
function literal(text: string): string {
  const json = JSON.stringify(text);
  const doubles = text.split('"').length - 1;
  const singles = text.split("'").length - 1;
  if (doubles <= singles) return json;
  return `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

export function renderSkillsModule(): string {
  const skills = readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory())
    .sort();
  const entries = skills.map((skill) => {
    const dir = join(root, skill);
    const files = markdownFiles(dir).map((path) => [
      relative(dir, path),
      readFileSync(path, "utf8"),
    ]);
    const main = files.find(([name]) => name === "SKILL.md");
    if (!main) throw new Error(`skills/${skill} has no SKILL.md`);
    checkFrontMatter(skill, main[1] ?? "");
    const body = files
      .map(([name, text]) => `    ${JSON.stringify(name)}:\n      ${literal(text)},\n`)
      .join("");
    return `  ${JSON.stringify(skill)}: {\n${body}  },\n`;
  });
  return `// Generated from skills/ by \`pnpm gen:skills\`. Do not edit.\nexport const SKILL_FILES = {\n${entries.join("")}} as const;\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = renderSkillsModule();
  let current = "";
  try {
    current = readFileSync(modulePath, "utf8");
  } catch {
    current = "";
  }
  if (process.argv.includes("--check")) {
    if (current !== text) {
      console.error(`Stale: ${modulePath}\nRun \`pnpm gen:skills\` and commit the result.`);
      process.exit(1);
    }
  } else {
    writeFileSync(modulePath, text);
    console.log(`wrote ${modulePath}`);
  }
}
