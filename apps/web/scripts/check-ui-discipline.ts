/**
 * UI discipline check for apps/web/src (docs/UI-ARCHITECTURE.md). Fails on:
 *  - raw interactive elements (<button>, <input>, <select>, <textarea>, <dialog>): use @unbuilt/ui
 *  - hex colours: use tokens (cssVar / Tailwind theme classes)
 *  - arbitrary px values in class names (e.g. w-[13px]): use the spacing scale or kit sizes
 *  - user-facing literals in JSX text or label-like attributes: use t() and en.json
 *  - state or accent fills used as text colour: use text-success / -warning / -danger / -accent-ink
 *  - retired tokens (the orange `brand` family): an unknown colour class renders nothing, silently
 *    (state colours are tuned for 6 px glyphs, not for text; icons sized with size-* are fine)
 * Usage: node apps/web/scripts/check-ui-discipline.ts [root]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
}

const RULES: readonly { rule: string; re: RegExp }[] = [
  {
    rule: "raw-element",
    re: /<(button|input|select|textarea|dialog|table|thead|tbody|tr|th|td)(?=[\s>]|$)/g,
  },
  {
    rule: "hex-colour",
    re: /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?![\w-])/g,
  },
  { rule: "arbitrary-px", re: /\b[a-z-]+-\[[^\]\s]*\d+px[^\]\s]*\]/g },
  {
    rule: "jsx-literal",
    re: /(?<![=-])>\s*[A-Za-z][A-Za-z ,.'’!?:;()-]*[a-z][A-Za-z ,.'’!?:;()-]*\s*</g,
  },
  {
    rule: "jsx-text-line",
    re: /^\s*(?!(?:return|const|let|await|throw|case|export|import|type|if|else|new|yield|typeof)\b)(?=[A-Z]|[a-z]+ )[A-Za-z][A-Za-z ,.'’!?:;()–—-]*[a-z.?!)]\s*$/g,
  },
  {
    rule: "fill-as-text",
    re: /^(?!.*\bsize-).*?(?<![\w-])(text-(?:busy|idle|blocked|starved|down|setup|off-shift|accent))(?![\w-])/g,
  },
  {
    rule: "retired-token",
    re: /(?<![\w-])(?:[a-z-]+-)?brand(?:-(?:fg|soft|text))?(?![\w-])|var\(--brand[a-z-]*\)|\.brand\b/g,
  },
  {
    rule: "attr-literal",
    re: /\b(?:label|aria-label|title|placeholder|description|content|hint)="[A-Za-z][^"]*[a-z ][^"]*"/g,
  },
];

/** A line may opt out with `// ui-discipline-ignore: <reason>` on the line above. */
const IGNORE = /ui-discipline-ignore:\s*\S/;

export function checkSource(file: string, source: string): Violation[] {
  const lines = source.split("\n");
  const out: Violation[] = [];
  lines.forEach((text, i) => {
    if (IGNORE.test(lines[i - 1] ?? "") || IGNORE.test(text)) return;
    const trimmed = text.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    for (const { rule, re } of RULES) {
      if (
        (rule === "jsx-literal" || rule === "jsx-text-line" || rule === "attr-literal") &&
        !file.endsWith(".tsx")
      )
        continue;
      for (const m of text.matchAll(re)) out.push({ file, line: i + 1, rule, text: m[0].trim() });
    }
  });
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.(ts|tsx|css)$/.test(name) && !name.endsWith(".gen.ts") ? [p] : [];
  });
}

if (import.meta.main) {
  const root = process.argv[2] ?? join(import.meta.dirname, "..", "src");
  const violations = walk(root).flatMap((f) =>
    checkSource(relative(process.cwd(), f), readFileSync(f, "utf8")),
  );
  for (const v of violations) console.log(`${v.file}:${v.line}  ${v.rule}  ${v.text}`);
  if (violations.length) {
    console.error(`\n${violations.length} UI discipline violations`);
    process.exit(1);
  }
  console.log("UI discipline: clean");
}
