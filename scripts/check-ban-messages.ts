// Every ban names its replacement. A lint error that only says "don't" sends the reader searching;
// one that says what to use instead gets fixed in place. This reads every ban the repo defines:
// noRestricted* messages in each biome.json, GritQL diagnostics in lint/, and the rules of
// apps/web/scripts/check-ui-discipline.ts. A ban fails unless it gives an instruction (use, await,
// draw, return, render, import, call) and names something concrete: a path, a file, `code`, a
// call(), a <Component> or an { object }.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANALYSIS_RULES,
  CHROME_COLOUR,
  KIT_RULES,
  OWN_WHEEL,
  PROPERTY_ROW,
  RAMP_SAMPLING,
  RULES,
} from "../apps/web/scripts/check-ui-discipline.ts";

const ROOT = join(import.meta.dirname, "..");

const INSTRUCTION = /\b(?:use|await|draw|return|render|import|call)\b/i;
const CONCRETE = [
  /[\w.@-]+\/[\w./-]+/, // a path: apps/web/src/..., packages/ui/src/Field.tsx
  /\b[\w-]+\.(?:tsx?|css|json|md)\b/, // a file
  /`[^`]+`/, // code
  /\b\w+\(\)/, // a call
  /<[A-Z]\w*/, // a component
  /\{[^}]+\}/, // an object shape
];

function namesReplacement(message: string): boolean {
  return INSTRUCTION.test(message) && CONCRETE.some((re) => re.test(message));
}

interface Ban {
  where: string;
  message: string;
}

/** noRestricted* rule options anywhere in a biome.json, overrides included. */
function biomeBans(file: string): Ban[] {
  const bans: Ban[] = [];
  const visit = (node: unknown, rule: string | null, path: string): void => {
    if (typeof node === "string") {
      if (rule && /(?:^|\.)(?:message|paths\.[^.]+|deniedGlobals\.[^.]+)$/.test(path))
        bans.push({ where: `${file} ${rule} ${path}`, message: node });
      return;
    }
    if (typeof node !== "object" || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      const inRule = rule ?? (key.startsWith("noRestricted") ? key : null);
      visit(value, inRule, inRule && rule ? `${path}.${key}` : key);
    }
  };
  visit(JSON.parse(readFileSync(join(ROOT, file), "utf8")), null, "");
  return bans;
}

function gritBans(file: string): Ban[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  return [...source.matchAll(/message\s*=\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => ({
    where: file,
    message: m[1] ?? "",
  }));
}

const tracked = (pattern: string) =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", pattern], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);

// RULES includes KIT_RULES; the Set keeps each rule once.
const uiRules = new Set([
  ...KIT_RULES,
  ...RULES,
  PROPERTY_ROW,
  CHROME_COLOUR,
  ...ANALYSIS_RULES,
  RAMP_SAMPLING,
  OWN_WHEEL,
]);
const bans: Ban[] = [
  ...[...new Set([...tracked("biome.json"), ...tracked("**/biome.json")])].flatMap(biomeBans),
  ...tracked("lint/*.grit").flatMap(gritBans),
  // The check prints each violation with "use <rule.use>".
  ...[...uiRules].map((r) => ({ where: `check-ui-discipline ${r.rule}`, message: `use ${r.use}` })),
];

const errors: string[] = [];
// Probes: the test itself must tell a bare "don't" from a ban that names its replacement.
if (namesReplacement("Tests must not sleep."))
  errors.push("probe: a message naming no replacement passed");
if (!namesReplacement("Use the kit `<Field>` from packages/ui/src/Field.tsx."))
  errors.push("probe: a message naming its replacement failed");
for (const kind of ["noRestrictedImports", "noRestrictedGlobals", ".grit", "check-ui-discipline"])
  if (!bans.some((b) => b.where.includes(kind)))
    errors.push(`found no ${kind} bans: the scan is blind`);

for (const { where, message } of bans)
  if (!namesReplacement(message))
    errors.push(`${where}: "${message}" does not name what to use instead`);

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}
console.log(`Ban messages: all ${bans.length} name their replacement`);
