import { ServerError } from "../data/server/client.ts";
import type { MisconfiguredProblem, SourceChoice } from "../data/server/connection.ts";
import type { ProbeResult } from "../data/server/probe.ts";

/** Why the workspace cannot open. Each kind has its own explanation and actions on the boot screen. */
export type BootFailure =
  /** Nothing answers at the server's address. */
  | { readonly kind: "unreachable"; readonly address: string }
  /** The server answers but refused this window's token. */
  | { readonly kind: "unauthorized"; readonly address: string }
  /** The window was opened with a server address it cannot use. */
  | {
      readonly kind: "misconfigured";
      readonly problem: MisconfiguredProblem;
      readonly address: string;
    }
  /** The server answered the project request with an error of its own. */
  | { readonly kind: "server-error"; readonly message: string }
  /** The server's answer arrived, but the project in it could not be opened. */
  | { readonly kind: "load-failed"; readonly message: string }
  /** The app's own code failed to load (a broken build or update): nothing to do with the project. */
  | { readonly kind: "app-failed"; readonly message: string };

/** Which step of opening the workspace failed: reading the project, or loading the app's code. */
export type LoadStage = "project" | "app";

/**
 * How long the boot has waited, as the screen shows it: `quiet` is the skeleton alone (most
 * boots end here), `status` adds one line naming the step, `slow` adds Retry and the sample.
 */
export type BootWait = "quiet" | "status" | "slow";

export type BootPhase =
  | { readonly kind: "connecting"; readonly wait: BootWait }
  | { readonly kind: "failed"; readonly failure: BootFailure }
  | { readonly kind: "ready" };

export type BootEvent =
  | { readonly type: "waited"; readonly wait: Exclude<BootWait, "quiet"> }
  | { readonly type: "probed"; readonly result: ProbeResult }
  | { readonly type: "loaded" }
  | { readonly type: "load-failed"; readonly stage: LoadStage; readonly error: unknown };

/** When the status line and then Retry appear (house rules, docs/audits/inspo.md §1.0). */
export const STATUS_AFTER_MS = 1000;
export const SLOW_AFTER_MS = 10_000;

/** The server's address as people read it: `127.0.0.1:4100`. */
export function displayAddress(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export function initialBootPhase(choice: SourceChoice): BootPhase {
  if (choice.kind !== "misconfigured") return { kind: "connecting", wait: "quiet" };
  return {
    kind: "failed",
    failure: {
      kind: "misconfigured",
      problem: choice.problem,
      address: displayAddress(choice.server),
    },
  };
}

/** Errors that mean nothing answered, as opposed to an answer that was an error. */
const TRANSPORT: ReadonlySet<ServerError["code"]> = new Set(["timeout", "disconnected", "closed"]);

export function bootReducer(phase: BootPhase, event: BootEvent, address: string): BootPhase {
  switch (event.type) {
    case "loaded":
      // A server that comes up after "unreachable" was shown still opens the workspace.
      return { kind: "ready" };
    case "waited":
      return phase.kind === "connecting" && rank(event.wait) > rank(phase.wait)
        ? { kind: "connecting", wait: event.wait }
        : phase;
    case "probed":
      if (phase.kind === "ready" || event.result === "ok" || event.result === "silent")
        return phase;
      if (event.result === "unauthorized")
        return { kind: "failed", failure: { kind: "unauthorized", address } };
      return phase.kind === "connecting"
        ? { kind: "failed", failure: { kind: "unreachable", address } }
        : phase;
    case "load-failed":
      if (phase.kind !== "connecting") return phase;
      return { kind: "failed", failure: loadFailure(event.stage, event.error, address) };
  }
}

function loadFailure(stage: LoadStage, error: unknown, address: string): BootFailure {
  const message = messageOf(error);
  if (stage === "app") return { kind: "app-failed", message };
  if (!(error instanceof ServerError)) return { kind: "load-failed", message };
  return TRANSPORT.has(error.code)
    ? { kind: "unreachable", address }
    : { kind: "server-error", message };
}

function rank(wait: BootWait): number {
  return wait === "quiet" ? 0 : wait === "status" ? 1 : 2;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
