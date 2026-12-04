/**
 * One queueing-network spec that both Torvel and Ciw can express identically.
 * Every time is in minutes. `defineModel` is the only way to get a
 * `ValidModel`, and both emitters accept only that, so a spec that one of the
 * simulators would read differently cannot reach them.
 */

/** Time distributions both simulators sample the same way (minutes). */
export type Dist =
  | { readonly kind: "exponential"; readonly mean: number }
  | { readonly kind: "constant"; readonly value: number }
  | { readonly kind: "uniform"; readonly min: number; readonly max: number }
  /** Mean and standard deviation of the time itself (Ciw takes the log-space mu, sigma). */
  | { readonly kind: "lognormal"; readonly mean: number; readonly sd: number }
  /** `k` exponential phases with total mean `mean` (Ciw: rate k / mean per phase). */
  | { readonly kind: "erlang"; readonly k: number; readonly mean: number }
  | {
      readonly kind: "triangular";
      readonly min: number;
      readonly mode: number;
      readonly max: number;
    }
  | {
      readonly kind: "empirical";
      readonly values: readonly number[];
      /** Probabilities, one per value, summing to 1. */
      readonly probs: readonly number[];
    };

export type Target = string; // a station id or "exit"
export const EXIT = "exit";

export interface Branch {
  readonly to: Target;
  readonly p: number;
}

/** A Ciw node: a FIFO queue in front of `servers` parallel servers (Torvel: Queue -> Processor). */
export interface StationSpec {
  readonly id: string;
  readonly name: string;
  readonly servers: number;
  /** Waiting places, not counting customers in service or blocked after service. 0 = none. */
  readonly queueCapacity: number | "unbounded";
  readonly service: Dist;
  /** Servers work during [0, onUntil) of every `cycle` minutes; non-preemptive. */
  readonly shift?: { readonly cycle: number; readonly onUntil: number };
}

export interface ClassSpec {
  readonly id: string;
  readonly name: string;
  readonly interarrival: Dist;
  /** Station that external arrivals of this class join. */
  readonly entry: string;
  /** Routing after service, per station this class visits. Probabilities sum to 1. */
  readonly routes: Readonly<Record<string, readonly Branch[]>>;
  /**
   * Ciw priority class: lower is served first at every station, non-preemptive,
   * FIFO within a class. Either every class of a model has one or none does.
   */
  readonly priority?: number;
}

export interface ModelSpec {
  readonly id: string;
  readonly title: string;
  /** What this model adds over the others. */
  readonly purpose: string;
  readonly horizon: number;
  readonly warmup: number;
  readonly replications: number;
  readonly stations: readonly StationSpec[];
  readonly classes: readonly ClassSpec[];
}

declare const validBrand: unique symbol;
export type ValidModel = ModelSpec & { readonly [validBrand]: true };

const SLUG = /^[a-z][a-z0-9]{0,19}$/;
const EPS = 1e-9;

export class SpecError extends Error {
  override name = "SpecError";
}

function checkDist(where: string, d: Dist): string[] {
  const bad = (msg: string) => [`${where}: ${msg}`];
  const finite = (...xs: number[]) => xs.every((x) => Number.isFinite(x) && x >= 0);
  switch (d.kind) {
    case "exponential":
      return d.mean > 0 && Number.isFinite(d.mean) ? [] : bad("exponential mean must be > 0");
    case "constant":
      return d.value > 0 && Number.isFinite(d.value) ? [] : bad("constant must be > 0");
    case "uniform":
      return finite(d.min, d.max) && d.min < d.max ? [] : bad("uniform needs 0 <= min < max");
    case "lognormal":
      return finite(d.mean, d.sd) && d.mean > 0 && d.sd > 0
        ? []
        : bad("lognormal needs mean > 0 and sd > 0");
    case "erlang":
      return Number.isInteger(d.k) && d.k >= 1 && d.k <= 1000 && d.mean > 0 && finite(d.mean)
        ? []
        : bad("erlang needs an integer k in 1..1000 and mean > 0");
    case "triangular":
      return finite(d.min, d.mode, d.max) && d.min <= d.mode && d.mode <= d.max && d.min < d.max
        ? []
        : bad("triangular needs 0 <= min <= mode <= max, min < max");
    case "empirical": {
      if (d.values.length === 0 || d.values.length !== d.probs.length)
        return bad("empirical needs one probability per value");
      if (!finite(...d.values) || d.probs.some((p) => !(p > 0)))
        return bad("empirical values must be >= 0 and probabilities > 0");
      const sum = d.probs.reduce((a, b) => a + b, 0);
      return Math.abs(sum - 1) < EPS ? [] : bad(`empirical probabilities sum to ${sum}, not 1`);
    }
  }
}

/** Stations reachable from `start` along this class's routes. */
function reachable(c: ClassSpec): Set<string> {
  const seen = new Set<string>();
  const todo = [c.entry];
  while (todo.length > 0) {
    const s = todo.pop() as string;
    if (s === EXIT || seen.has(s)) continue;
    seen.add(s);
    for (const b of c.routes[s] ?? []) todo.push(b.to);
  }
  return seen;
}

/**
 * Validates a spec against the rules that keep the two simulators' semantics
 * identical, and returns it typed as valid. Throws `SpecError` listing every problem.
 */
export function defineModel(spec: ModelSpec): ValidModel {
  const problems: string[] = [];
  const stations = new Map(spec.stations.map((s) => [s.id, s]));
  if (!SLUG.test(spec.id)) problems.push(`model id "${spec.id}" must match ${SLUG}`);
  if (!(spec.warmup >= 0 && spec.warmup < spec.horizon))
    problems.push("warm-up must be in [0, horizon)");
  if (!(Number.isInteger(spec.replications) && spec.replications >= 2))
    problems.push("replications must be an integer >= 2");
  if (stations.size !== spec.stations.length) problems.push("station ids must be unique");
  if (new Set(spec.classes.map((c) => c.id)).size !== spec.classes.length)
    problems.push("class ids must be unique");
  if (spec.classes.length === 0) problems.push("at least one class is required");

  for (const s of spec.stations) {
    const at = `station ${s.id}`;
    if (!SLUG.test(s.id) || s.id === EXIT) problems.push(`${at}: id must match ${SLUG}`);
    if (!(Number.isInteger(s.servers) && s.servers >= 1))
      problems.push(`${at}: servers must be a positive integer`);
    if (
      s.queueCapacity !== "unbounded" &&
      !(Number.isInteger(s.queueCapacity) && s.queueCapacity >= 0)
    )
      problems.push(`${at}: queue capacity must be "unbounded" or an integer >= 0`);
    problems.push(...checkDist(`${at} service`, s.service));
    if (s.shift !== undefined) {
      const { cycle, onUntil } = s.shift;
      if (!(onUntil > 0 && onUntil < cycle))
        problems.push(`${at}: shift needs 0 < onUntil < cycle`);
      // Ciw sizes a node as queue + current servers; with servers changing, only an
      // unbounded queue keeps the two simulators' admission rule identical.
      if (s.queueCapacity !== "unbounded")
        problems.push(`${at}: a station with a shift must have an unbounded queue`);
    }
  }

  const feeders = new Map<string, Set<string>>();
  for (const c of spec.classes) {
    const at = `class ${c.id}`;
    if (!SLUG.test(c.id)) problems.push(`${at}: id must match ${SLUG}`);
    problems.push(...checkDist(`${at} interarrival`, c.interarrival));
    const entry = stations.get(c.entry);
    if (entry === undefined) problems.push(`${at}: entry station "${c.entry}" does not exist`);
    for (const id of Object.keys(c.routes))
      if (!stations.has(id)) problems.push(`${at}: routes from unknown station "${id}"`);
    for (const s of reachable(c)) {
      const branches = c.routes[s];
      if (branches === undefined || branches.length === 0) {
        problems.push(`${at}: no route out of station "${s}"`);
        continue;
      }
      const targets = branches.map((b) => b.to);
      if (new Set(targets).size !== targets.length)
        problems.push(`${at}: station "${s}" lists a target twice`);
      for (const b of branches) {
        if (b.to !== EXIT && !stations.has(b.to))
          problems.push(`${at}: station "${s}" routes to unknown "${b.to}"`);
        if (!(b.p > 0 && b.p <= 1)) problems.push(`${at}: probability ${b.p} out of (0, 1]`);
        if (b.to !== EXIT) {
          const set = feeders.get(b.to) ?? new Set<string>();
          set.add(s);
          feeders.set(b.to, set);
        }
      }
      const sum = branches.reduce((a, b) => a + b.p, 0);
      if (Math.abs(sum - 1) > EPS) problems.push(`${at}: routes out of "${s}" sum to ${sum}`);
    }
  }

  const ranked = spec.classes.filter((c) => c.priority !== undefined);
  if (ranked.length > 0) {
    if (ranked.length !== spec.classes.length)
      problems.push("either every class has a priority or none does");
    for (const c of ranked)
      if (!(Number.isInteger(c.priority) && (c.priority as number) >= 0))
        problems.push(`class ${c.id}: priority must be an integer >= 0`);
    // Priorities order a Queue; a station without one (capacity 0) or a finite one
    // would also need the blocked-feeder order to respect priority, which Ciw does not.
    for (const s of spec.stations)
      if (s.queueCapacity !== "unbounded")
        problems.push(`station ${s.id}: with priorities every queue must be unbounded`);
  }

  for (const s of spec.stations) {
    if (s.queueCapacity === "unbounded") continue;
    const from = feeders.get(s.id) ?? new Set();
    const external = spec.classes.some((c) => c.entry === s.id);
    if (external) {
      // Ciw rejects an arrival finding the node full and blocks a transfer; an
      // Torvel queue that drops does the first, so it may take arrivals only.
      if (from.size > 0)
        problems.push(
          `station ${s.id}: a finite entry queue (arrivals are dropped when full) must not also be fed by stations`,
        );
      if (s.shift !== undefined)
        problems.push(`station ${s.id}: a finite entry queue cannot have a shift`);
    } else if (from.has(s.id)) {
      // Both block feeders in order of block time (Torvel's WaitList, Ciw's
      // blocked_queue), but a station blocked on itself can deadlock in Ciw.
      problems.push(`station ${s.id}: a finite queue must not be fed by its own station`);
    } else if (from.size === 0) {
      problems.push(`station ${s.id}: a finite queue must be fed by a station or by arrivals`);
    }
  }

  if (problems.length > 0)
    throw new SpecError(`Model "${spec.id}" is invalid:\n  ${problems.join("\n  ")}`);
  return spec as ValidModel;
}

/** Index of a station in the spec, which is also its Ciw node number minus one. */
export function stationIndex(model: ValidModel, id: string): number {
  return model.stations.findIndex((s) => s.id === id);
}
