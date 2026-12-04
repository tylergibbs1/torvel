import { TorvelError } from "@torvel/contracts";

export interface ParsedArgs {
  readonly positionals: readonly string[];
  /** Command input fields from `--some-flag value` (camel-cased, JSON-parsed when possible). */
  readonly input: Record<string, unknown>;
  readonly json: boolean;
  readonly save: boolean;
  readonly help: boolean;
  readonly project: string | null;
  readonly sample: string | null;
  /** `--read-only`: open --project (or `torvel run`'s folder) in viewer mode. */
  readonly readOnly: boolean;
}

const RESERVED = new Set(["json", "save", "help", "project", "sample", "input", "read-only"]);

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function value(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * `--name value`, `--name=value`, bare `--flag` (true). `--input '<json>'`
 * supplies a whole input object that individual flags then override.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq > 0) flags.set(arg.slice(2, eq), arg.slice(eq + 1));
    else {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(arg.slice(2), next);
        i++;
      } else flags.set(arg.slice(2), true);
    }
  }
  const str = (k: string) => {
    const v = flags.get(k);
    if (v === true) throw new TorvelError("invalid_input", `--${k} needs a value`);
    return v ?? null;
  };
  const rawInput = str("input");
  let input: Record<string, unknown> = {};
  if (rawInput !== null) {
    const parsed = value(rawInput);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new TorvelError("invalid_input", "--input must be a JSON object");
    }
    input = parsed as Record<string, unknown>;
  }
  for (const [k, v] of flags) {
    if (!RESERVED.has(k)) input[camel(k)] = v === true ? true : value(v);
  }
  return {
    positionals,
    input,
    json: flags.get("json") === true,
    save: flags.get("save") === true,
    help: flags.get("help") === true,
    project: str("project"),
    sample: str("sample"),
    readOnly: flags.get("read-only") === true,
  };
}
