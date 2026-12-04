// Regenerates the DESIGN.md frontmatter from packages/ui/src/tokens.ts and the module that serves
// the document over MCP and the CLI (`design.get`). `--check` writes nothing and exits 1 if stale.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderDesignMd, renderDesignModule } from "../packages/ui/scripts/design-md.ts";

const docPath = fileURLToPath(new URL("../docs/DESIGN.md", import.meta.url));
const modulePath = fileURLToPath(
  new URL("../packages/commands/src/design.generated.ts", import.meta.url),
);
const read = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

const doc = renderDesignMd(read(docPath));
const outputs = [
  [docPath, doc],
  [modulePath, renderDesignModule(doc)],
] as const;

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([path, text]) => read(path) !== text).map(([path]) => path);
  if (stale.length > 0) {
    console.error(`Stale: ${stale.join(", ")}\nRun \`pnpm gen:design-md\` and commit the result.`);
    process.exit(1);
  }
} else {
  for (const [path, text] of outputs) {
    writeFileSync(path, text);
    console.log(`wrote ${path}`);
  }
}
