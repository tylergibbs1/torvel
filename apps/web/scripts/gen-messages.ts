import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * en.json is the human-edited catalog. TypeScript cannot read literal types from JSON, so this
 * mirrors it into en.gen.ts (`as const`) for typed t(). A test fails if the mirror is stale or
 * the catalog is not sorted.
 *
 * New strings go in `locales/pending/<topic>.json` instead of en.json, so parallel changes
 * never conflict on one sorted file. The mirror includes them at once; `pnpm fold:pending`
 * moves them into en.json. A key in two places is an error, not a silent override.
 */
type Catalog = Record<string, unknown>;

export const LOCALES_DIR = fileURLToPath(new URL("../src/locales/", import.meta.url));
export const PENDING_DIR = `${LOCALES_DIR}pending/`;

const sortKeys = (data: Catalog): Catalog =>
  Object.fromEntries(Object.entries(data).sort(([a], [b]) => (a < b ? -1 : 1)));

/** en.json plus every pending file, and one line per key defined twice. */
export function mergeCatalog(
  main: Catalog,
  pending: readonly (readonly [string, Catalog])[],
): { catalog: Catalog; problems: string[] } {
  const owner = new Map(Object.keys(main).map((k) => [k, "en.json"]));
  const catalog: Catalog = { ...main };
  const problems: string[] = [];
  for (const [file, data] of pending)
    for (const [key, value] of Object.entries(data)) {
      const first = owner.get(key);
      if (first) problems.push(`${file}: "${key}" is already defined in ${first}; keep one.`);
      else {
        owner.set(key, file);
        catalog[key] = value;
      }
    }
  return { catalog: sortKeys(catalog), problems };
}

/** The pending files on disk, by file name, in name order. */
export function readPending(dir = PENDING_DIR): [string, Catalog][] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => [`pending/${n}`, JSON.parse(readFileSync(`${dir}${n}`, "utf8")) as Catalog]);
}

export function renderMessages(
  json: string,
  pending: readonly (readonly [string, Catalog])[] = [],
) {
  const { catalog, problems } = mergeCatalog(JSON.parse(json) as Catalog, pending);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const body = Object.keys(catalog)
    .map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(catalog[k])},`)
    .join("\n");
  return `// Generated from en.json and locales/pending by scripts/gen-messages.ts. Do not edit.\nexport const en = {\n${body}\n} as const;\n`;
}

/** Rewrites en.json sorted and regenerates en.gen.ts from it and the pending files. */
export function writeMessages() {
  const src = `${LOCALES_DIR}en.json`;
  const out = `${LOCALES_DIR}en.gen.ts`;
  const sorted = `${JSON.stringify(sortKeys(JSON.parse(readFileSync(src, "utf8")) as Catalog), null, 2)}\n`;
  writeFileSync(src, sorted);
  writeFileSync(out, renderMessages(sorted, readPending()));
  console.log(`wrote ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) writeMessages();
