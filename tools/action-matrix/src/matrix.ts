import { type Actor, createSession, type Session } from "@torvel/commands";
import { loadSample, SAMPLE_NAMES, type SampleName } from "@torvel/fixtures";

/**
 * Tries every ordinary edit on every object of every sample through model.apply, then validates
 * and runs one short replication, and records how far each got. The recorded baseline is a
 * ratchet: an action that used to get further and now stops earlier is a regression.
 */

export const ACTIONS = [
  "delete",
  "duplicate",
  "rename",
  "capacity",
  "distribution",
  "reconnect",
] as const;
export type Action = (typeof ACTIONS)[number];

/** How far an action got, worst first: the ratchet compares by this order. */
export const OUTCOMES = ["refused", "invalid", "run_failed", "ok"] as const;
export type Outcome = (typeof OUTCOMES)[number];
const rank = (o: Outcome) => OUTCOMES.indexOf(o);

/** `<sample>/<object id>/<action>` → outcome, sorted by key. */
export type Matrix = Readonly<Record<string, Outcome>>;

type Json = Record<string, unknown>;
type EditOp = Json & { op: string };

const CLI: Actor = { kind: "cli" };
/** Long enough for work to flow through each sample, short enough for ~150 runs in seconds. */
const SHORT_RUN = {
  replications: 1,
  horizon: { value: 2, unit: "h" },
  warmup: { value: 0, unit: "s" },
  wait: true,
};

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isDistribution = (v: unknown): v is Json =>
  isObject(v) && typeof v.kind === "string" && typeof v.unit === "string";

/** A distribution's mean, from whichever parameters its kind has. */
function meanOf(d: Json): number {
  if (typeof d.mean === "number") return d.mean;
  if (typeof d.value === "number") return d.value;
  const parts = [d.min, d.mode, d.max].filter((x): x is number => typeof x === "number");
  return parts.reduce((a, b) => a + b, 0) / Math.max(parts.length, 1);
}

/** The edits each action makes to `object`; an action that does not apply to it is left out. */
export function editsFor(
  object: Json,
  connections: readonly Json[],
): Partial<Record<Action, EditOp[]>> {
  const id = String(object.id);
  const edits: Partial<Record<Action, EditOp[]>> = {
    delete: [{ op: "remove_object", id }],
    duplicate: [
      { op: "add_object", object: { ...object, id: `${id}_copy`, name: `${object.name} copy` } },
    ],
    rename: [{ op: "update_object", id, changes: { name: `${object.name} renamed` } }],
  };
  const capacity = object.capacity;
  if (typeof capacity === "number") {
    edits.capacity = [
      { op: "set_parameter", objectId: id, path: ["capacity"], value: capacity + 1 },
    ];
  } else if (isObject(capacity) && typeof capacity.value === "number") {
    edits.capacity = [
      { op: "set_parameter", objectId: id, path: ["capacity", "value"], value: capacity.value + 1 },
    ];
  }
  const field = Object.keys(object).find((k) => isDistribution(object[k]));
  if (field !== undefined) {
    const d = object[field] as Json;
    const mean = meanOf(d);
    const swapped =
      d.kind === "exponential"
        ? { kind: "constant", value: mean, unit: d.unit }
        : { kind: "exponential", mean, unit: d.unit };
    edits.distribution = [{ op: "set_parameter", objectId: id, path: [field], value: swapped }];
  }
  const out = connections.find((c) => c.from === id);
  if (out !== undefined) {
    edits.reconnect = [
      { op: "disconnect", id: out.id },
      { op: "connect", from: out.from, to: out.to },
    ];
  }
  return edits;
}

async function call(session: Session, command: string, input: unknown) {
  return session.dispatch(command, input, CLI);
}

async function tryAction(session: Session, sample: SampleName, ops: EditOp[]): Promise<Outcome> {
  const opened = await call(session, "sample.open", { name: sample, discardUnsaved: true });
  if (!opened.ok) throw new Error(`Could not open ${sample}: ${opened.error.message}`);
  const applied = await call(session, "model.apply", { ops, expectedRevision: session.revision });
  if (!applied.ok) return "refused";
  const validated = await call(session, "model.validate", {});
  if (!validated.ok || (validated.output as { errors: number }).errors > 0) return "invalid";
  const run = await call(session, "simulation.start", SHORT_RUN);
  return run.ok && (run.output as { status: string }).status === "completed" ? "ok" : "run_failed";
}

export async function runMatrix(samples: readonly SampleName[] = SAMPLE_NAMES): Promise<Matrix> {
  const session = createSession({});
  try {
    const out: Record<string, Outcome> = {};
    for (const sample of samples) {
      const { model } = loadSample(sample).project;
      const objects = model.objects as unknown as Json[];
      const connections = model.connections as unknown as Json[];
      for (const object of objects) {
        for (const [action, ops] of Object.entries(editsFor(object, connections))) {
          out[`${sample}/${object.id}/${action}`] = await tryAction(session, sample, ops);
        }
      }
    }
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
  } finally {
    await session.dispose();
  }
}

export interface Comparison {
  /** Got less far than the baseline says it did. */
  readonly regressed: readonly string[];
  /** Got further than the baseline; `--bless` records it. */
  readonly improved: readonly string[];
  /** In the baseline but no longer tried (an object or sample went away). */
  readonly missing: readonly string[];
  /** Tried but not in the baseline yet. */
  readonly added: readonly string[];
}

export function compare(baseline: Matrix, now: Matrix): Comparison {
  const keys = (m: Matrix) => Object.keys(m);
  const both = keys(baseline).filter((k) => k in now);
  return {
    regressed: both.filter((k) => rank(now[k] as Outcome) < rank(baseline[k] as Outcome)),
    improved: both.filter((k) => rank(now[k] as Outcome) > rank(baseline[k] as Outcome)),
    missing: keys(baseline).filter((k) => !(k in now)),
    added: keys(now).filter((k) => !(k in baseline)),
  };
}

const isOutcome = (v: unknown): v is Outcome => (OUTCOMES as readonly unknown[]).includes(v);

/** Reads baseline.json at the boundary: every value must be a known outcome. */
export function parseMatrix(raw: unknown, file: string): Matrix {
  if (!isObject(raw)) throw new Error(`${file} must be a JSON object`);
  for (const [k, v] of Object.entries(raw)) {
    if (!isOutcome(v)) throw new Error(`${file}: ${k} has unknown outcome ${JSON.stringify(v)}`);
  }
  return raw as Matrix;
}

export const BASELINE_FILE = new URL("../baseline.json", import.meta.url);
