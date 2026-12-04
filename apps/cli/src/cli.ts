import { readFile } from "node:fs/promises";
import {
  type Actor,
  agentError,
  createSession,
  DesignSpec,
  DoctorReport,
  type Session,
} from "@torvel/commands";
import { type ErrorInfo, TorvelError } from "@torvel/contracts";
import { createThreadExecutor } from "@torvel/experiments/thread-executor";
import { parseDurationExpr } from "@torvel/model";
import { parseArgs } from "./args.ts";
import { formatDoctor } from "./doctor-format.ts";
import { EXIT, EXIT_CODE_FOR } from "./exit-codes.ts";
import { formatOutput } from "./format.ts";
import { resolveRefs, Script, scriptSteps } from "./script.ts";

export const CLI: Actor = { kind: "cli" };

export interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /**
   * Whether `out` is a terminal a person reads. When it is not (a pipe, an
   * agent's shell tool), output is JSON as if --json was passed.
   */
  readonly terminal: boolean;
  /** Standard input as lines, for `torvel env`. */
  readonly lines?: () => AsyncIterable<string> | Iterable<string>;
}

export const USAGE = `torvel — run it before you build it.

Usage:
  torvel <command> [--field value ...] [--input '<json>'] [--project <dir> [--read-only] | --sample <name>] [--save] [--json]
  torvel run <projectDir> [--read-only] [--scenario id] [--replications n] [--seed n] [--horizon "8 h"] [--warmup "1 h"] [--json]
  torvel catalog [--name <command>] every command with scope and use; --name gives its schemas
  torvel doctor [--json]            check Node, the CLI, agent client configs, the app's server,
                                     tokens (never shown), the project folder, mesh pack and ports
  torvel design [--json]            the design system (DESIGN.md; --json adds the tokens as JSON)
  torvel skill [<name> [file]]      agent skills (workflows, worked examples, known traps);
                                     no name lists them, file defaults to SKILL.md
  torvel script <file.json> [--json] run a JSON list of {command, input} in one session
  torvel env <projectDir> | --sample <name>
                                     JSON lines on stdin: {"op":"reset","seed":1} then
                                     {"op":"step","action":0}; one JSON reply per line
  torvel mcp [--allow write,run,export] [--connect url --token t]
  torvel mcp setup <claude-code|claude-desktop|cursor|codex> [--root dir] [--connect url]
                                     add Torvel to an agent client's MCP config
  torvel serve [server options]     local HTTP/WebSocket server for the GUI
  torvel worker --key-file <file> --identity <file>
                                     run replications for remote coordinators over TLS
                                     (workers.connect); see torvel worker --help

Commands are the registry's (see \`torvel catalog\`), e.g. model.validate, model.apply, simulation.start.
Flags become input fields (--expected-revision 3 → expectedRevision: 3; values are JSON when they parse).
Write commands get expectedRevision filled in from the opened project; --save saves after success.
Output is JSON whenever stdout is not a terminal (pipes, agents) or with --json; JSON errors are
{error: {code, message, retry, next}}.

Exit codes: 0 ok · 1 internal/io · 2 usage or invalid input · 3 validation or a check failed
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
  if (!r.ok) throw new TorvelError("invalid_input", `--${flag}: ${r.message}`);
  return r.value;
}

/** Writes a command's `alert` (a failed built-in check) to stderr; true when there was one. */
function reportAlert(output: unknown, io: Io): boolean {
  const alert = (output as { alert?: unknown } | null)?.alert;
  if (typeof alert !== "string" || alert === "") return false;
  io.err(`check failed (kept): ${alert}`);
  return true;
}

/** `torvel skill [name [file]]`: the same skill text the MCP skill_reference tool serves. */
async function runSkill(argv: readonly string[], io: Io): Promise<number> {
  const { SKILL_NAMES, skillReference } = await import("@torvel/mcp");
  const [skill, file, ...extra] = argv;
  if (skill === undefined) {
    io.out(SKILL_NAMES.join("\n"));
    return EXIT.ok;
  }
  if (extra.length > 0) {
    io.err("torvel skill takes a skill name and at most one file");
    return EXIT.usage;
  }
  const r = skillReference({ skill, ...(file === undefined ? {} : { file }) });
  if (!r.ok) {
    io.err(r.message);
    return EXIT.usage;
  }
  io.out(r.text);
  return EXIT.ok;
}

/** Runs one CLI invocation and returns the exit code. */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const [first, ...rest] = argv;
  if (first === "mcp" && rest[0] === "setup") {
    const { runMcpSetup } = await import("./mcp-setup.ts");
    return runMcpSetup(rest.slice(1), io);
  }
  if (first === "mcp") {
    const { runMcp } = await import("@torvel/mcp");
    await runMcp(rest);
    return EXIT.ok;
  }
  if (first === "skill") return runSkill(rest, io);
  if (first === "worker") {
    const { runWorker } = await import("./worker.ts");
    return runWorker(rest, io);
  }
  if (first === "serve") {
    const { main } = await import("@torvel/server/main");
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

  const json = args.json || !io.terminal;
  const session = createSession({ executor: createThreadExecutor() });
  const emit = (output: unknown) =>
    io.out(
      json
        ? JSON.stringify(output, null, 2)
        : formatOutput(name, output, session.document?.files.project.model),
    );
  try {
    if (name === "run") {
      const dir = positionals[0] ?? args.project;
      if (!dir) throw new TorvelError("invalid_input", "torvel run needs a project directory");
      await call(session, "project.open", { path: dir, readOnly: args.readOnly });
      const { horizon, warmup, ...input } = args.input;
      const started = (await call(session, "simulation.start", {
        ...input,
        ...(horizon === undefined ? {} : { horizon: duration("horizon", horizon) }),
        ...(warmup === undefined ? {} : { warmup: duration("warmup", warmup) }),
        wait: true,
      })) as { status: string; runId: string | null };
      if (started.runId === null) throw new TorvelError("cancelled", `Run ${started.status}`);
      emit(await call(session, "results.get", { runId: started.runId }));
      if (reportAlert(started, io)) return EXIT.validation;
      return started.status === "completed" ? EXIT.ok : EXIT.run;
    }
    if (name === "catalog") {
      // Concise by default (names, scopes, one-line use); --name <command> gives its schemas.
      const out = (await call(session, "catalog.list", {
        responseFormat: "concise",
        ...args.input,
      })) as { commands: { name: string; scope: string; title: string }[] };
      emit(
        json ? out : out.commands.map((c) => ({ command: c.name, scope: c.scope, title: c.title })),
      );
      return EXIT.ok;
    }
    if (name === "doctor") {
      if (args.project) await call(session, "project.open", { path: args.project });
      const report = DoctorReport.parse(await call(session, "system.doctor", {}));
      io.out(json ? JSON.stringify(report, null, 2) : formatDoctor(report));
      return report.ok ? EXIT.ok : EXIT.validation;
    }
    if (name === "design") {
      const out = DesignSpec.parse(await call(session, "design.get", {}));
      io.out(json ? JSON.stringify(out, null, 2) : out.markdown);
      return EXIT.ok;
    }
    if (name === "script") {
      const file = positionals[0];
      if (!file) throw new TorvelError("invalid_input", "torvel script needs a file");
      const parsed = Script.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (!parsed.success)
        throw new TorvelError("invalid_input", `Bad script: ${parsed.error.issues[0]?.message}`);
      const { project, steps } = scriptSteps(parsed.data);
      if (project) await call(session, "project.open", { path: project });
      const outputs: unknown[] = [];
      for (const step of steps) {
        outputs.push(await call(session, step.command, resolveRefs(step.input ?? {}, outputs)));
      }
      emit(
        json
          ? outputs
          : outputs
              .map(
                (o, i) =>
                  `# ${steps[i]?.command}\n${formatOutput(steps[i]?.command ?? "", o, session.document?.files.project.model)}`,
              )
              .join("\n\n"),
      );
      return EXIT.ok;
    }
    if (args.project)
      await call(session, "project.open", { path: args.project, readOnly: args.readOnly });
    if (args.sample) await call(session, "sample.open", { name: args.sample });
    if (name === "env") {
      if (positionals[0]) await call(session, "project.open", { path: positionals[0] });
      const { runEnv } = await import("./env.ts");
      await runEnv(io.lines?.() ?? [], (c, input) => session.dispatch(c, input, CLI), io.out);
      return EXIT.ok;
    }
    const output = await call(session, name, args.input);
    if (args.save) await call(session, "project.save", {});
    emit(output);
    const invalid = name === "model.validate" && (output as { ok: boolean }).ok === false;
    // A change or run that succeeded but failed a check built into it (new validation
    // issues, a missed expect) is kept, and still must not pass for success in a script.
    return invalid || reportAlert(output, io) ? EXIT.validation : EXIT.ok;
  } catch (err) {
    const info: ErrorInfo =
      err instanceof Failure
        ? err.info
        : err instanceof TorvelError
          ? err.toInfo()
          : { code: "internal", message: err instanceof Error ? err.message : String(err) };
    if (json) io.out(JSON.stringify({ error: agentError(info) }, null, 2));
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
