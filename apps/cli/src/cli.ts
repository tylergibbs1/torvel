import { readFile } from "node:fs/promises";
import { type Actor, createSession, type Session } from "@unbuilt/commands";
import { type ErrorInfo, UnbuiltError } from "@unbuilt/contracts";
import { createThreadExecutor } from "@unbuilt/experiments/thread-executor";
import { parseDurationExpr } from "@unbuilt/model";
import { parseArgs } from "./args.ts";
import { EXIT, EXIT_CODE_FOR } from "./exit-codes.ts";
import { formatOutput } from "./format.ts";
import { resolveRefs, Script, scriptSteps } from "./script.ts";

export const CLI: Actor = { kind: "cli" };

export interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export const USAGE = `unbuilt — run it before you build it.

Usage:
  unbuilt <command> [--field value ...] [--input '<json>'] [--project <dir> | --sample <name>] [--save] [--json]
  unbuilt run <projectDir> [--scenario id] [--replications n] [--seed n] [--horizon "8 h"] [--warmup "1 h"] [--json]
  unbuilt catalog [--json]           every command with scope and description
  unbuilt script <file.json> [--json] run a JSON list of {command, input} in one session
  unbuilt mcp [--allow write,run,export] [--connect url --token t]
  unbuilt serve [server options]     local HTTP/WebSocket server for the GUI

Commands are the registry's (see \`unbuilt catalog\`), e.g. model.validate, model.apply, simulation.start.
Flags become input fields (--expected-revision 3 → expectedRevision: 3; values are JSON when they parse).
Write commands get expectedRevision filled in from the opened project; --save saves after success.

Exit codes: 0 ok · 1 internal/io · 2 usage or invalid input · 3 validation failed
            4 not found / no project · 5 conflict / unsaved changes · 6 permission or path refused
            7 unreadable or unsupported file · 8 run cancelled or failed`;

class Failure extends Error {
  readonly info: ErrorInfo;
  constructor(info: ErrorInfo) {
    super(info.message);
    this.info = info;
  }
}

async function call(session: Session, command: string, input: unknown): Promise<unknown> {
  const entry = session.commands.find((c) => c.name === command);
  const filled =
    entry?.revisioned &&
    typeof input === "object" &&
    input !== null &&
    !("expectedRevision" in input)
      ? { ...input, expectedRevision: session.revision }
      : input;
  const r = await session.dispatch(command, filled, CLI);
  if (!r.ok) throw new Failure(r.error);
  return r.output;
}

function duration(flag: string, v: unknown) {
  if (v === undefined) return undefined;
  const r = parseDurationExpr(String(v));
  if (!r.ok) throw new UnbuiltError("invalid_input", `--${flag}: ${r.message}`);
  return r.value;
}

/** Runs one CLI invocation and returns the exit code. */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const [first, ...rest] = argv;
  if (first === "mcp") {
    const { runMcp } = await import("@unbuilt/mcp");
    await runMcp(rest);
    return EXIT.ok;
  }
  if (first === "serve") {
    const { main } = await import("@unbuilt/server/main");
    await main(rest);
    return EXIT.ok;
  }
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err));
    return EXIT.usage;
  }
  const [name, ...positionals] = args.positionals;
  if (name === undefined || name === "help" || args.help) {
    io.out(USAGE);
    return name === undefined && !args.help ? EXIT.usage : EXIT.ok;
  }

  const session = createSession({ executor: createThreadExecutor() });
  const emit = (output: unknown) =>
    io.out(args.json ? JSON.stringify(output, null, 2) : formatOutput(name, output));
  try {
    if (name === "run") {
      const dir = positionals[0] ?? args.project;
      if (!dir) throw new UnbuiltError("invalid_input", "unbuilt run needs a project directory");
      await call(session, "project.open", { path: dir });
      const { horizon, warmup, ...input } = args.input;
      const started = (await call(session, "simulation.start", {
        ...input,
        ...(horizon === undefined ? {} : { horizon: duration("horizon", horizon) }),
        ...(warmup === undefined ? {} : { warmup: duration("warmup", warmup) }),
        wait: true,
      })) as { status: string; runId: string | null };
      if (started.runId === null) throw new UnbuiltError("cancelled", `Run ${started.status}`);
      emit(await call(session, "results.get", { runId: started.runId }));
      return started.status === "completed" ? EXIT.ok : EXIT.run;
    }
    if (name === "catalog") {
      const out = (await call(session, "catalog.list", {})) as {
        commands: { name: string; scope: string; title: string }[];
      };
      emit(
        args.json
          ? out
          : out.commands.map((c) => ({ command: c.name, scope: c.scope, title: c.title })),
      );
      return EXIT.ok;
    }
    if (name === "script") {
      const file = positionals[0];
      if (!file) throw new UnbuiltError("invalid_input", "unbuilt script needs a file");
      const parsed = Script.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (!parsed.success)
        throw new UnbuiltError("invalid_input", `Bad script: ${parsed.error.issues[0]?.message}`);
      const { project, steps } = scriptSteps(parsed.data);
      if (project) await call(session, "project.open", { path: project });
      const outputs: unknown[] = [];
      for (const step of steps) {
        outputs.push(await call(session, step.command, resolveRefs(step.input ?? {}, outputs)));
      }
      emit(
        args.json
          ? outputs
          : outputs
              .map((o, i) => `# ${steps[i]?.command}\n${formatOutput(steps[i]?.command ?? "", o)}`)
              .join("\n\n"),
      );
      return EXIT.ok;
    }
    if (args.project) await call(session, "project.open", { path: args.project });
    if (args.sample) await call(session, "sample.open", { name: args.sample });
    const output = await call(session, name, args.input);
    if (args.save) await call(session, "project.save", {});
    emit(output);
    const invalid = name === "model.validate" && (output as { ok: boolean }).ok === false;
    return invalid ? EXIT.validation : EXIT.ok;
  } catch (err) {
    const info: ErrorInfo =
      err instanceof Failure
        ? err.info
        : err instanceof UnbuiltError
          ? err.toInfo()
          : { code: "internal", message: err instanceof Error ? err.message : String(err) };
    if (args.json) io.out(JSON.stringify({ error: info }, null, 2));
    else
      io.err(
        `error (${info.code}): ${info.message}${
          info.issues
            ? `\n  ${info.issues
                .slice(0, 10)
                .map((i) => i.message)
                .join("\n  ")}`
            : ""
        }`,
      );
    return EXIT_CODE_FOR[info.code];
  } finally {
    await session.dispose();
  }
}
