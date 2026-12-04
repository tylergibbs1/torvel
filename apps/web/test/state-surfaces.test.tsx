import { readFileSync } from "node:fs";
import { TooltipProvider } from "@torvel/ui";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BootFailureCard, BootScreen } from "../src/boot/BootScreen.tsx";
import {
  type BootFailure,
  type BootPhase,
  bootReducer,
  initialBootPhase,
} from "../src/boot/boot-phase.ts";
import { ServerError } from "../src/data/server/client.ts";
import type { ServerConnection } from "../src/data/source.ts";
import type { ExperimentProgress, ExperimentStatus } from "../src/data/types.ts";
import { t } from "../src/locales/t.ts";
import { RUN_PHASE_KINDS, type RunPhase, type RunPhaseKind } from "../src/state/run-phase.ts";
import { consoleEmptyCopy } from "../src/workspace/dock/ConsoleLog.tsx";
import { problemsEmptyCopy } from "../src/workspace/dock/ProblemsList.tsx";
import { ConnectionView, RunStatusIndicator } from "../src/workspace/dock/RunStatus.tsx";
import { StatusLine } from "../src/workspace/experiments/ExperimentProgress.tsx";
import { resultsPendingCopy } from "../src/workspace/results/ResultsView.tsx";
import { RAN_WITH } from "./experiment-fixtures.ts";

/** Static markup with entities decoded, so copy can be compared with the catalog as written. */
const html = (node: ReactNode) =>
  renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>).replaceAll("&#x27;", "'");

const phase = (kind: RunPhaseKind): RunPhase =>
  kind === "failed"
    ? { kind, failure: { reason: "mismatch", message: "simulation.advance answered oddly" } }
    : { kind };

const counts = {
  arms: [
    { scenario: "baseline", done: 10, total: 10 },
    { scenario: "b", done: 2, total: 10 },
  ],
  completed: 12,
  total: 20,
};
const RUNNING = {
  status: "running",
  startedAt: 0,
  settings: RAN_WITH,
  workers: 6,
  ...counts,
} as const;
const EXPERIMENT: Readonly<Record<ExperimentStatus, ExperimentProgress>> = {
  idle: { status: "idle" },
  starting: { status: "starting", startedAt: 0, settings: RAN_WITH, ...counts, completed: 0 },
  running: RUNNING,
  summarizing: {
    status: "summarizing",
    startedAt: 0,
    settings: RAN_WITH,
    ...counts,
    completed: 20,
  },
  completed: {
    status: "completed",
    startedAt: 0,
    settings: RAN_WITH,
    finishedAt: 80_000,
    ...counts,
    completed: 20,
  },
  cancelled: {
    status: "cancelled",
    partialResults: false,
    startedAt: 0,
    settings: RAN_WITH,
    finishedAt: 9_000,
    ...counts,
  },
  failed: {
    status: "failed",
    startedAt: 0,
    settings: RAN_WITH,
    finishedAt: 9_000,
    message: "worker died",
    ...counts,
  },
};
const EXPERIMENT_STATUSES = Object.keys(EXPERIMENT) as ExperimentStatus[];

describe("run status", () => {
  it.each(RUN_PHASE_KINDS)("renders %s with its own run glyph, or Ready when idle", (kind) => {
    const out = html(<RunStatusIndicator phase={phase(kind)} />);
    expect(out).toContain(`data-phase="${kind}"`);
    if (kind === "idle") {
      // The strip never reads empty with no run.
      expect(out).toContain(t("run.phase.idle"));
      return;
    }
    expect(out).toContain(`data-run-status="${kind}"`);
    // Run status never borrows a block-state shape (paused is not "blocked").
    expect(out).not.toContain("data-state=");
  });

  it("says why a run failed and offers the full message in Console", () => {
    const out = html(<RunStatusIndicator phase={phase("failed")} />);
    expect(out).toContain(t("run.failure.mismatch"));
    expect(out).toContain(t("run.showInConsole"));
  });
});

describe("connection indicator", () => {
  const STATES: readonly ServerConnection[] = ["connected", "reconnecting", "offline", "local"];
  it.each(STATES)("%s", (state) => {
    const out = html(<ConnectionView state={state} onRetry={() => {}} />);
    // Connected is the norm and shows nothing; every other state is spelled out in words.
    if (state === "connected") expect(out).toBe("");
    else expect(out).toContain(t(`dock.connection.${state === "local" ? "sample" : state}`));
    // Offline is the one state the user can act on.
    expect(out.includes('data-handle="dock:connection:retry"')).toBe(state === "offline");
  });
});

describe("Problems and Console copy follows the run", () => {
  it.each(RUN_PHASE_KINDS)("%s", (kind) => {
    const problems = problemsEmptyCopy(phase(kind));
    const console = consoleEmptyCopy(phase(kind));
    expect(problems.length).toBeGreaterThan(0);
    expect(console.text.length).toBeGreaterThan(0);
    // "Ready to run" and the Run button only make sense with no run.
    expect(problems === t("problems.none")).toBe(kind === "idle");
    expect(console.offerRun).toBe(kind === "idle");
  });
});

describe("experiment status line", () => {
  it.each(EXPERIMENT_STATUSES)("renders %s", (status) => {
    const out = html(<StatusLine progress={EXPERIMENT[status]} />);
    expect(out).toContain(`data-status="${status}"`);
    expect(out).toMatch(/role="status"/);
  });

  it("reports a failure as a failure, never as cancelled", () => {
    const out = html(<StatusLine progress={EXPERIMENT.failed} />);
    expect(out).toContain("worker died");
    expect(out).not.toMatch(/cancel/i);
  });

  it("gives elapsed time, and an estimate once enough replications finished", () => {
    const out = html(<StatusLine progress={{ ...RUNNING, startedAt: Date.now() - 60_000 }} />);
    expect(out).toContain("12 of 20 replications");
    expect(out).toMatch(/1 min 00 s elapsed · about 40 s left/);
  });
});

describe("Results with no results yet", () => {
  it.each(EXPERIMENT_STATUSES)("%s", (status) => {
    const copy = resultsPendingCopy(EXPERIMENT[status]);
    const inFlight = (["starting", "running", "summarizing"] as const).some((s) => s === status);
    // "No experiment has finished" is never said while one is under way.
    if (inFlight) expect(copy).not.toBe(t("results.empty"));
    expect(copy.length).toBeGreaterThan(0);
  });

  it("says how far a running experiment is", () => {
    expect(resultsPendingCopy(EXPERIMENT.running)).toContain("12 of 20");
  });
});

describe("boot", () => {
  const actions = { retry: () => {}, openSample: () => {} };
  const FAILURES: readonly BootFailure[] = [
    { kind: "unreachable", address: "127.0.0.1:4100" },
    { kind: "unauthorized", address: "127.0.0.1:4100" },
    { kind: "misconfigured", problem: "token-missing", address: "127.0.0.1:4100" },
    { kind: "misconfigured", problem: "token-invalid", address: "127.0.0.1:4100" },
    { kind: "misconfigured", problem: "address-invalid", address: "example.com" },
    { kind: "load-failed", message: "project.get answered in an unexpected shape" },
    { kind: "server-error", message: "internal" },
    { kind: "app-failed", message: "does not provide an export named 'OverlayBand'" },
  ];

  it.each(FAILURES)("explains $kind with a way out", (failure) => {
    const out = html(<BootFailureCard failure={failure} actions={actions} />);
    expect(out).toContain(`data-handle="boot:${failure.kind}"`);
    // The sample runs on the same app code, so it is no way out when that code failed.
    expect(out.includes('data-handle="boot:open-sample"')).toBe(failure.kind !== "app-failed");
    // A link that can never work (a bad address, a refused token) has no Retry.
    expect(out.includes('data-handle="boot:retry"')).toBe(
      failure.kind !== "misconfigured" && failure.kind !== "unauthorized",
    );
  });

  it.each(["quiet", "status", "slow"] as const)("draws the workspace shape while %s", (wait) => {
    const out = html(
      <BootScreen
        phase={{ kind: "connecting", wait }}
        address="127.0.0.1:4100"
        actions={actions}
      />,
    );
    expect(out).toContain('data-handle="boot"');
    // The status line is text only once the wait is noticeable; before that, the skeleton alone.
    expect(out.includes(`>${t("boot.connecting")}<`)).toBe(wait === "status");
    expect(out.includes('data-handle="boot:retry"')).toBe(wait === "slow");
  });

  const step = (p: BootPhase, e: Parameters<typeof bootReducer>[1]) =>
    bootReducer(p, e, "127.0.0.1:4100");

  it("shows a refused token as soon as the probe tells, and stays there", () => {
    let p = initialBootPhase({
      kind: "server",
      endpoint: { url: "http://127.0.0.1:4100", token: "x" },
    });
    p = step(p, { type: "waited", wait: "status" });
    p = step(p, { type: "probed", result: "unauthorized" });
    expect(p).toEqual({
      kind: "failed",
      failure: { kind: "unauthorized", address: "127.0.0.1:4100" },
    });
    p = step(p, {
      type: "load-failed",
      stage: "project",
      error: new ServerError("timeout", "No connection"),
    });
    expect(p).toMatchObject({ failure: { kind: "unauthorized" } });
  });

  it("opens the workspace when a server that was unreachable comes up", () => {
    let p = step({ kind: "connecting", wait: "status" }, { type: "probed", result: "unreachable" });
    expect(p).toMatchObject({ kind: "failed", failure: { kind: "unreachable" } });
    p = step(p, { type: "loaded" });
    expect(p).toEqual({ kind: "ready" });
  });

  it("tells a dropped connection from a project that did not load", () => {
    const connecting: BootPhase = { kind: "connecting", wait: "quiet" };
    expect(
      step(connecting, {
        type: "load-failed",
        stage: "project",
        error: new ServerError("timeout", "x"),
      }),
    ).toMatchObject({
      failure: { kind: "unreachable" },
    });
    expect(
      step(connecting, { type: "load-failed", stage: "project", error: new Error("bad project") }),
    ).toEqual({
      kind: "failed",
      failure: { kind: "load-failed", message: "bad project" },
    });
  });

  it("never starts loading a misconfigured link", () => {
    expect(
      initialBootPhase({
        kind: "misconfigured",
        problem: "token-missing",
        server: "http://127.0.0.1:4100",
      }),
    ).toMatchObject({
      kind: "failed",
      failure: { kind: "misconfigured", problem: "token-missing" },
    });
  });
});

/**
 * The state renderers switch over their unions with no `default:`, so a new state is a type
 * error until it has a designed rendering. This keeps a catch-all from creeping back in.
 */
describe("state renderers stay exhaustive", () => {
  const FILES = [
    "src/boot/BootScreen.tsx",
    "src/boot/boot-phase.ts",
    "src/state/run-phase.ts",
    "src/workspace/dock/RunStatus.tsx",
    "src/workspace/dock/ProblemsList.tsx",
    "src/workspace/dock/ConsoleLog.tsx",
    "src/workspace/experiments/ExperimentProgress.tsx",
    "src/workspace/experiments/progress.ts",
    "src/data/server/select.ts",
  ];
  it.each(FILES)("%s has no default branch", (file) => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    expect(source).not.toMatch(/\bdefault\s*:/);
  });
});
