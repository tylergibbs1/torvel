/**
 * docs/UI-ARCHITECTURE.md §3a: every component file in packages/ui must be shadcn or justified.
 *  - src/components/<name>.tsx must be listed in shadcn-registry.json or in CUSTOM-COMPONENTS.md.
 *  - src/<Kit>.tsx adapters must import a shadcn component ("#components/...") or be in CUSTOM-COMPONENTS.md.
 * Run: node packages/ui/scripts/check-components.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface ComponentInputs {
  shadcn: readonly string[];
  customFiles: readonly string[];
  primitives: readonly string[];
  kit: readonly { file: string; source: string }[];
  /** Sources of src/components/<name>.tsx, checked for shadcn idioms that clash with our tokens. */
  primitiveSources?: readonly { name: string; source: string }[];
}

/**
 * shadcn styles hovered and highlighted rows with `bg-accent` (its accent is a grey surface). In
 * Unbuilt `accent` is the violet selection colour, so that idiom would paint every hovered menu
 * row violet. Primitives use `bg-raised` / `bg-hover` instead.
 */
/**
 * cmdk writes data-selected / data-disabled as "true" or "false", and Tailwind's `data-selected:`
 * matches the attribute whatever its value, so every row would look selected. Use
 * `data-[selected=true]:` in anything built on cmdk.
 */
const CMDK_BARE_BOOLEAN = /(?<![\w-])data-(?:selected|disabled|checked)(?=[:/])/;
const SHADCN_ACCENT = /(?<![\w-])(?:bg-accent|text-accent-foreground)(?![\w-])/;

/** Files named in the CUSTOM-COMPONENTS.md table (second column, backticked path). */
export function customFilesFrom(markdown: string): string[] {
  return [...markdown.matchAll(/^\|[^|]+\|\s*`([^`]+)`/gm)].flatMap((m) => (m[1] ? [m[1]] : []));
}

export function checkComponents({
  shadcn,
  customFiles,
  primitives,
  kit,
  primitiveSources = [],
}: ComponentInputs): string[] {
  const custom = new Set(customFiles);
  const registry = new Set(shadcn);
  const errors: string[] = [];
  for (const name of primitives) {
    const file = `packages/ui/src/components/${name}.tsx`;
    if (!registry.has(name) && !custom.has(file))
      errors.push(`${file}: not in shadcn-registry.json and not justified in CUSTOM-COMPONENTS.md`);
  }
  for (const { file, source } of kit) {
    const path = `packages/ui/src/${file}`;
    if (!/from "#components\//.test(source) && !custom.has(path))
      errors.push(
        `${path}: builds on no shadcn component and is not justified in CUSTOM-COMPONENTS.md`,
      );
  }
  for (const { name, source } of primitiveSources) {
    const hit = SHADCN_ACCENT.exec(source);
    if (hit)
      errors.push(
        `packages/ui/src/components/${name}.tsx: "${hit[0]}" is shadcn's grey hover; in Unbuilt accent is the violet selection colour. Use bg-raised or bg-hover.`,
      );
    const bare = source.includes('from "cmdk"') ? CMDK_BARE_BOOLEAN.exec(source) : null;
    if (bare)
      errors.push(
        `packages/ui/src/components/${name}.tsx: "${bare[0]}:" matches cmdk's "false" too; use data-[${bare[0].slice(5)}=true]:`,
      );
  }
  for (const name of shadcn) {
    if (!primitives.includes(name))
      errors.push(`shadcn-registry.json lists "${name}" but src/components/${name}.tsx is missing`);
  }
  return errors;
}

function main() {
  const registry = JSON.parse(readFileSync(join(root, "shadcn-registry.json"), "utf8")) as {
    components: string[];
  };
  const tsx = (dir: string) => readdirSync(join(root, dir)).filter((f) => f.endsWith(".tsx"));
  const errors = checkComponents({
    shadcn: registry.components,
    customFiles: customFilesFrom(readFileSync(join(root, "CUSTOM-COMPONENTS.md"), "utf8")),
    primitives: tsx("src/components").map((f) => f.replace(/\.tsx$/, "")),
    primitiveSources: tsx("src/components").map((f) => ({
      name: f.replace(/\.tsx$/, ""),
      source: readFileSync(join(root, "src/components", f), "utf8"),
    })),
    kit: tsx("src").map((file) => ({
      file,
      source: readFileSync(join(root, "src", file), "utf8"),
    })),
  });
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    process.exit(1);
  }
  console.log("Components: every file is shadcn-based or justified");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
