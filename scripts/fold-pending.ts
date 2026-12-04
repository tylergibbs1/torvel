// Folds pending files into the shared lists they extend, then deletes them:
//   apps/web/src/locales/pending/*.json  → apps/web/src/locales/en.json (then regenerates en.gen.ts)
//   provenance.pending/*.json            → provenance.json
// Run on main after merging (`pnpm fold:pending`). Branches add pending files only, so two
// changes never conflict on one sorted list. A key or entry defined twice stops the fold.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  LOCALES_DIR,
  mergeCatalog,
  PENDING_DIR,
  readPending,
  writeMessages,
} from "../apps/web/scripts/gen-messages.ts";

type Entry = { path?: string; package?: string };
type Manifest = Record<string, unknown> & Record<"original" | "thirdParty" | "bundled", Entry[]>;

function foldLocales(): number {
  const pending = readPending();
  if (pending.length === 0) return 0;
  const src = `${LOCALES_DIR}en.json`;
  const { catalog, problems } = mergeCatalog(JSON.parse(readFileSync(src, "utf8")), pending);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  writeFileSync(src, `${JSON.stringify(catalog, null, 2)}\n`);
  for (const [file] of pending) rmSync(`${PENDING_DIR}${file.slice("pending/".length)}`);
  writeMessages();
  return pending.length;
}

function foldProvenance(): number {
  const dir = "provenance.pending";
  if (!existsSync(dir)) return 0;
  const files = readdirSync(dir).filter((n) => n.endsWith(".json"));
  const manifest = JSON.parse(readFileSync("provenance.json", "utf8")) as Manifest;
  const lists = ["original", "thirdParty", "bundled"] as const;
  const key = (e: Entry) => e.package ?? e.path;
  for (const name of files) {
    const data = JSON.parse(readFileSync(`${dir}/${name}`, "utf8")) as Partial<Manifest>;
    for (const list of lists)
      for (const entry of data[list] ?? []) {
        if (manifest[list].some((e) => key(e) === key(entry)))
          throw new Error(`${dir}/${name}: ${list} entry ${key(entry)} is already listed.`);
        manifest[list].push(entry);
      }
  }
  writeFileSync("provenance.json", `${JSON.stringify(manifest, null, 2)}\n`);
  for (const name of files) rmSync(`${dir}/${name}`);
  return files.length;
}

const locales = foldLocales();
const provenance = foldProvenance();
console.log(`folded ${locales} locale and ${provenance} provenance pending file(s)`);
