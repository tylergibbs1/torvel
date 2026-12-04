// Strips the types from the replay player (packages/replay/src/player.ts, type-checked with the
// DOM library by tsc -b) into packages/replay/src/player.gen.ts, which replayHtml inlines
// into every exported replay file. `--check` writes nothing and exits 1 if the copy is stale.
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../packages/replay/src/player.ts", import.meta.url));
const target = fileURLToPath(new URL("../packages/replay/src/player.gen.ts", import.meta.url));

export function renderPlayerModule(): string {
  const js = stripTypeScriptTypes(readFileSync(source, "utf8"), { mode: "strip" });
  // The script is inlined in the page: it must import nothing and never close its element.
  if (/^\s*(import|export)\b/m.test(js)) {
    throw new Error("player.ts may only use `import type`; it runs inlined with no modules");
  }
  if (/<\/script/i.test(js)) throw new Error("player.ts must not contain a closing script tag");
  const body = js
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return `// Generated from player.ts by \`pnpm gen:replay-player\`. Do not edit.\nexport const PLAYER_JS = ${JSON.stringify(`${body}\n`)};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = renderPlayerModule();
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    current = "";
  }
  if (process.argv.includes("--check")) {
    if (current !== text) {
      console.error(`Stale: ${target}\nRun \`pnpm gen:replay-player\` and commit the result.`);
      process.exit(1);
    }
  } else {
    writeFileSync(target, text);
    console.log(`wrote ${target}`);
  }
}
