import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * en.json is the human-edited catalog. TypeScript cannot read literal types from JSON, so this
 * mirrors it into en.gen.ts (`as const`) for typed t(). A test fails if the mirror is stale or
 * the catalog is not sorted.
 */
export function renderMessages(json: string): string {
  const data = JSON.parse(json) as Record<string, string>;
  const body = Object.keys(data)
    .sort()
    .map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(data[k])},`)
    .join("\n");
  return `// Generated from en.json by scripts/gen-messages.ts. Do not edit.\nexport const en = {\n${body}\n} as const;\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const src = fileURLToPath(new URL("../src/locales/en.json", import.meta.url));
  const out = fileURLToPath(new URL("../src/locales/en.gen.ts", import.meta.url));
  const json = readFileSync(src, "utf8");
  const sorted = `${JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(json) as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;
  writeFileSync(src, sorted);
  writeFileSync(out, renderMessages(sorted));
  console.log(`wrote ${out}`);
}
