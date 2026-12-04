import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  agentError,
  type CatalogEntry,
  type CommandResult,
  type JobStatus,
  ViewImage,
} from "@torvel/commands";
import type { ErrorInfo } from "@torvel/contracts";
import type { AgentIdentity, CommandCaller } from "./backend.ts";
import { toolName, withAgentDefaults } from "./tools.ts";

/**
 * One tool call, the way an agent should experience it: agent defaults filled
 * in, a progress message while the user is asked for approval, progress and
 * cancellation for long-running jobs, errors that say what to do next, and a
 * resource link to any run or experiment the call produced.
 */

/** About 25k tokens: what Claude Code accepts from one tool result by default. */
export const MAX_RESULT_CHARS = 100_000;
/**
 * How long a `wait: true` call follows its job before answering still_running.
 * Below the 300 s many clients allow a tool call, so the agent hears from us
 * rather than from its own timeout.
 */
export const WAIT_LIMIT_MS = 240_000;
const POLL_MS = 200;
const HEARTBEAT_MS = 10_000;

/** Job a waited call started, by tool and arguments, so a repeat follows it instead of starting another. */
export type InFlight = Map<string, Record<string, unknown>>;

export interface CallContext {
  readonly caller: CommandCaller;
  readonly identity: AgentIdentity;
  readonly rename: (text: string) => string;
  readonly signal: AbortSignal;
  /** Sends a progress notification; a no-op when the client asked for none. */
  readonly progress: (message: string, completed?: number, total?: number) => Promise<void>;
  readonly waitLimitMs: number;
  readonly inFlight: InFlight;
}

export function errorResult(
  error: ErrorInfo,
  rename: (text: string) => string,
  extra: Record<string, unknown> = {},
): CallToolResult {
  const e = agentError(error);
  const payload = { ...e, message: rename(e.message), next: rename(e.next) };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error: payload, ...extra }) }],
  };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });

const TERMINAL = new Set(["completed", "cancelled", "failed"]);

/**
 * Runs the call; when the agent's scope needs approval, tells the client it
 * is waiting for the user and keeps telling it (which also keeps clients that
 * reset their timeout on progress from giving up). A cancelled wait withdraws
 * the request, so the user cannot approve a call nobody is waiting for.
 */
async function callAwaitingApproval(
  entry: CatalogEntry,
  input: Record<string, unknown>,
  ctx: CallContext,
): Promise<CommandResult> {
  const call = ctx.caller.call(entry.name, input);
  if (!ctx.identity.requireApproval.has(entry.scope)) return call;
  const message = `Waiting for the user to approve ${toolName(entry.name)} in the Torvel app (Agent activity). The call continues when they accept; it fails with approval_rejected or approval_timeout otherwise.`;
  // Aborted once the call has settled: it ends the withdraw loop and wakes the heartbeat, so
  // the reply goes out at once instead of after the heartbeat's sleep.
  const settled = new AbortController();
  const quiet = AbortSignal.any([ctx.signal, settled.signal]);
  // The request may not have reached the approval queue yet when the call is cancelled, so keep
  // withdrawing this call (and only this one) until it is withdrawn or the call settles. A
  // backend that cannot be reached ends the attempt; the call then fails on its own.
  const withdraw = async () => {
    const call = { command: entry.name, input };
    while (!settled.signal.aborted) {
      const r = await ctx.caller.call("approval.withdraw", { call }).catch(() => null);
      if (r === null || (r.ok && (r.output as { withdrawn: unknown[] }).withdrawn.length > 0)) {
        return;
      }
      await sleep(POLL_MS, settled.signal);
    }
  };
  const onAbort = () => void withdraw();
  ctx.signal.addEventListener("abort", onAbort, { once: true });
  const heartbeat = (async () => {
    await ctx.progress(message);
    while (!quiet.aborted) {
      await sleep(HEARTBEAT_MS, quiet);
      if (!quiet.aborted) await ctx.progress(message);
    }
  })();
  try {
    return await call;
  } finally {
    settled.abort();
    ctx.signal.removeEventListener("abort", onAbort);
    await heartbeat;
  }
}

/**
 * `wait: true` on a job command: start it without waiting, then follow it
 * with job.status so progress reaches the client and a cancelled call
 * stops the job. Works the same against a local session and a remote server.
 * The result has the command's own output shape, with the final status.
 */
async function callJob(
  entry: CatalogEntry & { job: NonNullable<CatalogEntry["job"]> },
  input: Record<string, unknown>,
  ctx: CallContext,
): Promise<CommandResult> {
  const key = `${entry.name} ${JSON.stringify(input)}`;
  let start = ctx.inFlight.get(key) as
    | ({ jobId: string; status: string } & Record<string, unknown>)
    | undefined;
  if (start === undefined) {
    const started = await callAwaitingApproval(entry, { ...input, wait: false }, ctx);
    if (!started.ok) return started;
    start = started.output as { jobId: string; status: string } & Record<string, unknown>;
    ctx.inFlight.set(key, start);
  }
  const { jobId } = start;
  const deadline = performance.now() + ctx.waitLimitMs;
  let last = -1;
  for (;;) {
    if (ctx.signal.aborted) {
      ctx.inFlight.delete(key);
      await ctx.caller.call(entry.job.cancel, { jobId: start.jobId });
      return {
        ok: false,
        error: {
          code: "cancelled",
          message: `Stopped ${start.jobId} because the call was cancelled.`,
        },
      };
    }
    const polled = await ctx.caller.call("job.status", { jobId });
    if (!polled.ok) {
      ctx.inFlight.delete(key);
      return polled;
    }
    const job = (polled.output as { job: JobStatus }).job;
    if (job.progress.completed > last) {
      last = job.progress.completed;
      await ctx.progress(
        `${start.jobId}: ${job.progress.completed} of ${job.progress.total} replications done`,
        job.progress.completed,
        job.progress.total,
      );
    }
    if (TERMINAL.has(job.status)) {
      ctx.inFlight.delete(key);
      if (job.status === "failed" && job.error) return { ok: false, error: job.error };
      return {
        ok: true,
        output: {
          ...start,
          status: job.status,
          ...("runId" in start ? { runId: job.runIds[0] ?? null } : {}),
          ...(job.expectation === null ? {} : { expectation: job.expectation, alert: job.alert }),
        },
      };
    }
    if (performance.now() >= deadline) {
      return {
        ok: false,
        error: {
          code: "still_running",
          jobId,
          message: `${jobId} is still running after ${Math.round(ctx.waitLimitMs / 1000)} s (${job.progress.completed} of ${job.progress.total} replications done). It was not cancelled and will finish and keep its results; calling ${toolName(entry.name)} again with the same arguments follows this job instead of starting another.`,
        },
      };
    }
    await sleep(POLL_MS, ctx.signal);
  }
}

/** The `alert` a command's output carries when a check built into it failed (see checks.ts). */
function alertOf(output: unknown): string | null {
  if (typeof output !== "object" || output === null) return null;
  const alert = (output as { alert?: unknown }).alert;
  return typeof alert === "string" && alert !== "" ? alert : null;
}

/** Links to the run or experiment a result names, readable as torvel://results/<id>. */
function resultLinks(output: unknown): CallToolResult["content"] {
  if (typeof output !== "object" || output === null) return [];
  const o = output as Record<string, unknown>;
  const ids = [o.runId, o.experimentId].filter((x): x is string => typeof x === "string");
  return ids.map((id) => ({
    type: "resource_link" as const,
    uri: `torvel://results/${id}`,
    name: id,
    mimeType: "application/json",
    description: `Concise results of ${id}`,
  }));
}

/**
 * A picture as an MCP image block, then the rest of the output as text and structured content
 * with the image's size and type but not its pixels, so the caption costs a few hundred tokens.
 */
function imageResult(output: unknown): CallToolResult {
  const { image, ...rest } = output as { image: unknown } & Record<string, unknown>;
  const { data, ...meta } = ViewImage.parse(image);
  const described = { ...rest, image: meta };
  return {
    content: [
      { type: "image", data, mimeType: meta.mimeType },
      { type: "text", text: JSON.stringify(described) },
    ],
    structuredContent: described,
  };
}

export async function callTool(
  entry: CatalogEntry,
  args: Record<string, unknown>,
  ctx: CallContext,
): Promise<CallToolResult> {
  if (!ctx.identity.granted.has(entry.scope)) {
    return errorResult(
      {
        code: "permission_denied",
        message: `${entry.name} needs the "${entry.scope}" scope, which ${ctx.identity.actor} was not granted.`,
      },
      ctx.rename,
    );
  }
  const input = withAgentDefaults(entry, args);
  // Interactive playback ignores wait: it returns at once and is stepped by the agent.
  const result =
    entry.job && input.wait === true && input.mode !== "interactive"
      ? await callJob({ ...entry, job: entry.job }, input, ctx)
      : await callAwaitingApproval(entry, input, ctx);
  if (!result.ok) return errorResult(result.error, ctx.rename);
  const alert = alertOf(result.output);
  if (alert !== null) {
    // The call did its work, but a check on it failed: an error the agent cannot mistake for
    // success, that still says the change or run was kept so it is not sent again.
    const flagged = errorResult(
      { code: "check_failed", message: alert, applied: true },
      ctx.rename,
      { result: result.output },
    );
    return {
      ...flagged,
      content: [...flagged.content, ...resultLinks(result.output)],
      structuredContent: result.output as Record<string, unknown>,
    };
  }
  if (entry.media === "image") return imageResult(result.output);
  const text = JSON.stringify(result.output);
  // Only reads are refused for size: they changed nothing, so asking again for less is safe.
  if (entry.annotations.readOnly && text.length > MAX_RESULT_CHARS) {
    return errorResult(
      {
        code: "too_large",
        message: `${entry.name} would return ${text.length} characters, more than an agent should read at once (${MAX_RESULT_CHARS}).`,
      },
      ctx.rename,
    );
  }
  return {
    content: [{ type: "text", text }, ...resultLinks(result.output)],
    structuredContent: result.output as Record<string, unknown>,
  };
}
