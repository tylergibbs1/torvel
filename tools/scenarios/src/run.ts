import { type Actor, createSession, policy, type Session } from "@torvel/commands";
import type { Scenario, Step } from "./scenario.ts";

export interface Run {
  readonly name: string;
  /** Why the scenario failed; empty when every step met its expectation. */
  readonly reasons: readonly string[];
}

export type Outcome =
  | { readonly kind: "pass" }
  | { readonly kind: "fail"; readonly reasons: readonly string[] }
  | { readonly kind: "pending"; readonly why: string }
  | { readonly kind: "unexpected-pass"; readonly why: string };

/** A run read against its pending entry (null when it is not pending). */
export function judge(run: Run, pending: string | null): Outcome {
  const passed = run.reasons.length === 0;
  if (pending === null) return passed ? { kind: "pass" } : { kind: "fail", reasons: run.reasons };
  return passed ? { kind: "unexpected-pass", why: pending } : { kind: "pending", why: pending };
}

const ACTORS: Record<Step["as"], Actor> = {
  gui: { kind: "gui" },
  agent: { kind: "mcp", client: "scenario-agent" },
  colleague: { kind: "mcp", client: "scenario-colleague" },
};

export async function runScenario(scenario: Scenario): Promise<Run> {
  const session = createSession();
  session.agentPolicy = policy(scenario.grant);
  const reasons: string[] = [];
  const saved = new Map<string, unknown>();
  const opened = await session.dispatch("sample.open", { name: scenario.sample }, ACTORS.gui);
  if (!opened.ok) return { name: scenario.name, reasons: [`sample.open: ${opened.error.message}`] };
  for (const [i, step] of scenario.steps.entries()) {
    const where = `step ${i + 1} (${step.command})`;
    let input: unknown;
    try {
      input = resolve(step.input, session, saved);
    } catch (e) {
      reasons.push(`${where}: ${(e as Error).message}`);
      break;
    }
    const r = await session.dispatch(step.command, input, ACTORS[step.as]);
    if ("error" in step.expect) {
      if (r.ok) reasons.push(`${where}: expected ${step.expect.error}, but it succeeded`);
      else if (r.error.code !== step.expect.error) {
        reasons.push(
          `${where}: expected ${step.expect.error}, got ${r.error.code}: ${r.error.message}`,
        );
      } else if (step.expect.applied !== undefined && r.error.applied !== step.expect.applied) {
        reasons.push(`${where}: expected applied: ${step.expect.applied}, got ${r.error.applied}`);
      }
    } else if (!r.ok) {
      reasons.push(`${where}: ${r.error.code}: ${r.error.message}`);
    } else if (step.expect.output !== undefined) {
      reasons.push(
        ...mismatches(step.expect.output, r.output, "output").map((m) => `${where}: ${m}`),
      );
    }
    if (step.save !== undefined && r.ok) saved.set(step.save, r.output);
    if (reasons.length > 0) break;
  }
  return { name: scenario.name, reasons };
}

function resolve(value: unknown, session: Session, saved: ReadonlyMap<string, unknown>): unknown {
  if (typeof value === "string" && value.startsWith("$")) {
    if (value === "$revision") return session.revision;
    const [name = "", ...path] = value.slice(1).split(".");
    if (!saved.has(name)) throw new Error(`${value}: no earlier step saved "${name}"`);
    let current = saved.get(name);
    for (const key of path) {
      if (current === null || typeof current !== "object" || !(key in current)) {
        throw new Error(`${value}: "${key}" is not in the saved output`);
      }
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, session, saved));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolve(v, session, saved)]),
    );
  }
  return value;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Where `actual` departs from the partial `expected`, as readable paths. */
export function mismatches(expected: unknown, actual: unknown, at: string): string[] {
  const show = (v: unknown) => JSON.stringify(v)?.slice(0, 120) ?? "undefined";
  if (isObject(expected) && "$exists" in expected) {
    return (actual !== undefined) === expected.$exists
      ? []
      : [`${at}: expected it to ${expected.$exists ? "" : "not "}exist`];
  }
  if (isObject(expected) && "$approx" in expected) {
    const target = expected.$approx as number;
    const rel = (expected.rel as number | undefined) ?? 0.01;
    return typeof actual === "number" && Math.abs(actual - target) <= Math.abs(target) * rel
      ? []
      : [`${at}: expected about ${target} (±${rel * 100}%), got ${show(actual)}`];
  }
  if (isObject(expected) && "$between" in expected) {
    const [lo, hi] = expected.$between as [number, number];
    return typeof actual === "number" && actual >= lo && actual <= hi
      ? []
      : [`${at}: expected between ${lo} and ${hi}, got ${show(actual)}`];
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      return [`${at}: expected ${expected.length} item(s), got ${show(actual)}`];
    }
    return expected.flatMap((e, i) => mismatches(e, actual[i], `${at}[${i}]`));
  }
  if (isObject(expected)) {
    // An object of index keys (`{"0": ...}`) checks chosen items of an array.
    if (!isObject(actual) && !Array.isArray(actual)) {
      return [`${at}: expected an object, got ${show(actual)}`];
    }
    const field = (k: string) => (actual as Record<string, unknown>)[k];
    return Object.entries(expected).flatMap(([k, e]) => mismatches(e, field(k), `${at}.${k}`));
  }
  return Object.is(expected, actual)
    ? []
    : [`${at}: expected ${show(expected)}, got ${show(actual)}`];
}
