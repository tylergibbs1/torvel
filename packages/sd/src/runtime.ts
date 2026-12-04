import { DetMath } from "@torvel/contracts";
import type { Expr } from "./expr.ts";
import type { DelayNode, Resolved, Var } from "./resolve.ts";
import type { LookupTable } from "./schema.ts";

/**
 * Evaluates a resolved model: equations become closures over a frame of slot values.
 * Only IEEE `+ - * /`, `Math.sqrt` (exactly rounded) and DetMath run here, so the
 * same model gives the same bits on every runtime.
 */

type Fn = (f: Frame) => number;

export class InitialLoopError extends Error {
  override readonly name = "InitialLoopError";
  readonly path: string;
  constructor(path: string) {
    super(`the initial values loop through ${path}; give a stock or delay an explicit initial`);
    this.path = path;
  }
}

class Frame {
  vals: Float64Array;
  state: Float64Array;
  time = 0;
  /** Start of the step being integrated (PULSE fires per step, not per stage). */
  stepStart = 0;
  /** When set, references evaluate lazily for initial values. */
  initial: ((slot: number) => number) | null = null;
  delayInitial: ((d: DelayNode) => number) | null = null;

  constructor(vars: number, state: number) {
    this.vals = new Float64Array(vars);
    this.state = new Float64Array(state);
  }
  get(slot: number): number {
    return this.initial === null ? (this.vals[slot] as number) : this.initial(slot);
  }
}

/** Point `i` of a table; the schema guarantees two finite numbers per point. */
const xy = (t: LookupTable, i: number) => t.points[i] as unknown as readonly [number, number];

function interpolate(t: LookupTable, x: number): number {
  const n = t.points.length;
  const [x0, y0] = xy(t, 0);
  const [xn, yn] = xy(t, n - 1);
  let i = 1;
  if (x <= x0) {
    if (!t.extrapolate) return y0;
  } else if (x >= xn) {
    if (!t.extrapolate) return yn;
    i = n - 1;
  } else {
    while (xy(t, i)[0] < x) i++;
  }
  const [xa, ya] = xy(t, i - 1);
  const [xb, yb] = xy(t, i);
  return ya + ((yb - ya) * (x - xa)) / (xb - xa);
}

/** x^y: exact repeated squaring for integer y (deterministic), else exp(y ln x). */
function pow(x: number, y: number): number {
  if (Number.isInteger(y) && Math.abs(y) <= 1024) {
    let result = 1;
    let base = x;
    for (let n = Math.abs(y); n > 0; n = Math.floor(n / 2)) {
      if (n % 2 === 1) result *= base;
      base *= base;
    }
    return y < 0 ? 1 / result : result;
  }
  if (x > 0) return DetMath.exp(y * DetMath.log(x));
  return x === 0 && y > 0 ? 0 : Number.NaN;
}

const LN10 = DetMath.log(10);

export interface Clock {
  readonly start: number;
  readonly stop: number;
  readonly dt: number;
}

function compileExpr(e: Expr, r: Resolved, clock: Clock): Fn {
  const c = (x: Expr) => compileExpr(x, r, clock);
  switch (e.kind) {
    case "num": {
      const v = e.value;
      return () => v;
    }
    case "ref": {
      switch (e.name) {
        case "time":
          return (f) => f.time;
        case "dt":
          return () => clock.dt;
        case "starttime":
          return () => clock.start;
        case "stoptime":
          return () => clock.stop;
        case "pi":
          return () => Math.PI;
      }
      const slot = (r.byKey.get(e.name) as Var).slot;
      return (f) => f.get(slot);
    }
    case "unary": {
      const a = c(e.arg);
      if (e.op === "-") return (f) => -a(f);
      if (e.op === "+") return a;
      return (f) => (a(f) === 0 ? 1 : 0);
    }
    case "if": {
      const [k, t, o] = [c(e.cond), c(e.then), c(e.else)];
      return (f) => (k(f) !== 0 ? t(f) : o(f));
    }
    case "binary": {
      const [a, b] = [c(e.left), c(e.right)];
      const ops: Record<typeof e.op, Fn> = {
        "+": (f) => a(f) + b(f),
        "-": (f) => a(f) - b(f),
        "*": (f) => a(f) * b(f),
        "/": (f) => a(f) / b(f),
        "^": (f) => pow(a(f), b(f)),
        mod: (f) => {
          const [x, y] = [a(f), b(f)];
          return x - y * Math.floor(x / y);
        },
        "<": (f) => (a(f) < b(f) ? 1 : 0),
        "<=": (f) => (a(f) <= b(f) ? 1 : 0),
        ">": (f) => (a(f) > b(f) ? 1 : 0),
        ">=": (f) => (a(f) >= b(f) ? 1 : 0),
        "=": (f) => (a(f) === b(f) ? 1 : 0),
        "<>": (f) => (a(f) !== b(f) ? 1 : 0),
        and: (f) => (a(f) !== 0 && b(f) !== 0 ? 1 : 0),
        or: (f) => (a(f) !== 0 || b(f) !== 0 ? 1 : 0),
      };
      return ops[e.op];
    }
    case "call":
      return compileCall(e, r, clock, c);
  }
}

function compileCall(
  e: Extract<Expr, { kind: "call" }>,
  r: Resolved,
  clock: Clock,
  c: (x: Expr) => Fn,
): Fn {
  const table = r.tables.get(e.fn);
  const args = e.args.map(c);
  const [a, b, d] = [args[0] as Fn, args[1] as Fn, args[2]];
  if (table !== undefined) return (f) => interpolate(table, a(f));
  const delay = r.delayOf.get(e);
  if (delay !== undefined) {
    const { base, order, spec } = delay;
    const last = base + order - 1;
    return (f) => {
      if (f.delayInitial !== null) return f.delayInitial(delay);
      const s = f.state[last] as number;
      return spec.material ? s / (b(f) / order) : s;
    };
  }
  switch (e.fn) {
    case "ABS":
      return (f) => Math.abs(a(f));
    case "EXP":
      return (f) => DetMath.exp(a(f));
    case "LN":
      return (f) => DetMath.log(a(f));
    case "LOG10":
      return (f) => DetMath.log(a(f)) / LN10;
    case "SQRT":
      return (f) => Math.sqrt(a(f));
    case "INT":
      return (f) => Math.floor(a(f));
    case "MIN":
      return (f) => Math.min(a(f), b(f));
    case "MAX":
      return (f) => Math.max(a(f), b(f));
    case "IF_THEN_ELSE":
      return (f) => (a(f) !== 0 ? b(f) : (d as Fn)(f));
    case "STEP":
      // Switches at step boundaries only, so RK4 integrates a step input exactly.
      return (f) => (f.stepStart >= b(f) ? a(f) : 0);
    case "RAMP":
      return (f) => {
        const end = d === undefined ? f.time : Math.min(f.time, d(f));
        return f.time > b(f) ? a(f) * (end - b(f)) : 0;
      };
    case "PULSE":
      // One step wide, magnitude/DT, at first + k·interval (XMILE §3.5.6).
      return (f) => {
        const first = b(f);
        const every = d === undefined ? 0 : d(f);
        const since = f.stepStart - first;
        const half = clock.dt / 2;
        if (since < -half) return 0;
        const k = every > 0 ? Math.round(since / every) : 0;
        return Math.abs(since - k * every) < half ? a(f) / clock.dt : 0;
      };
  }
  throw new Error(`unresolved call ${e.fn}`);
}

/** A resolved model ready to evaluate: initial state and the derivative. */
export class SdRuntime {
  readonly frame: Frame;
  private readonly equations: readonly { slot: number; fn: Fn }[];
  private readonly all: readonly Fn[];
  private readonly delays: readonly {
    node: DelayNode;
    input: Fn;
    time: Fn;
    init: Fn | undefined;
  }[];

  readonly resolved: Resolved;
  readonly clock: Clock;

  constructor(resolved: Resolved, clock: Clock) {
    this.resolved = resolved;
    this.clock = clock;
    this.frame = new Frame(resolved.vars.length, resolved.stateSize);
    const fnOf = (v: Var): Fn => {
      const fn = compileExpr(v.expr, resolved, clock);
      const table = v.lookup;
      return table === undefined ? fn : (f) => interpolate(table, fn(f));
    };
    this.all = resolved.vars.map(fnOf);
    this.equations = resolved.order.map((slot) => ({ slot, fn: this.all[slot] as Fn }));
    this.delays = resolved.delays.map((node) => {
      const [input, time] = node.call.args.map((x) => compileExpr(x, resolved, clock));
      const initArg = node.call.args[node.spec.order === null ? 3 : 2];
      return {
        node,
        input: input as Fn,
        time: time as Fn,
        init: initArg && compileExpr(initArg, resolved, clock),
      };
    });
  }

  /** Initial state (user stocks then delay stocks); throws InitialLoopError on a loop. */
  initialState(): Float64Array {
    const f = this.frame;
    const { vars } = this.resolved;
    const memo = new Map<number, number>();
    const doing = new Set<number>();
    const delayMemo = new Map<DelayNode, number>();
    const delayDoing = new Set<DelayNode>();
    f.time = this.clock.start;
    f.stepStart = this.clock.start;
    f.initial = (slot) => {
      const known = memo.get(slot);
      if (known !== undefined) return known;
      if (doing.has(slot)) throw new InitialLoopError((vars[slot] as Var).path);
      doing.add(slot);
      const value = (this.all[slot] as Fn)(f);
      doing.delete(slot);
      memo.set(slot, value);
      return value;
    };
    const byNode = new Map(this.delays.map((d) => [d.node, d]));
    f.delayInitial = (node) => {
      const known = delayMemo.get(node);
      if (known !== undefined) return known;
      if (delayDoing.has(node)) throw new InitialLoopError(`${node.call.fn}(…)`);
      delayDoing.add(node);
      const d = byNode.get(node) as (typeof this.delays)[number];
      const value = (d.init ?? d.input)(f);
      delayDoing.delete(node);
      delayMemo.set(node, value);
      return value;
    };
    try {
      const state = new Float64Array(this.resolved.stateSize);
      for (const s of this.resolved.stocks) state[s.slot] = f.initial(s.slot);
      // Parameters live in the frame from here on; equations read them by slot.
      for (const v of vars) if (v.kind === "parameter") f.vals[v.slot] = f.initial(v.slot);
      for (const d of this.delays) {
        const out = f.delayInitial(d.node);
        const { order, base, spec } = d.node;
        // Equilibrium: each stage holds out·D/n (material) or out (smooth).
        const each = spec.material ? out * (d.time(f) / order) : out;
        for (let i = 0; i < order; i++) state[base + i] = each;
      }
      return state;
    } finally {
      f.initial = null;
      f.delayInitial = null;
    }
  }

  /** Fills every flow and aux for `state` at `time`; `out` gets d(state)/dt. */
  derivative(state: Float64Array, time: number, stepStart: number, out: Float64Array): void {
    const f = this.frame;
    f.state = state;
    f.time = time;
    f.stepStart = stepStart;
    for (const s of this.resolved.stocks) f.vals[s.slot] = state[s.slot] as number;
    for (const { slot, fn } of this.equations) f.vals[slot] = fn(f);
    for (const s of this.resolved.stocks) {
      let net = 0;
      for (const i of s.inflows) net += f.vals[i] as number;
      for (const o of s.outflows) net -= f.vals[o] as number;
      out[s.slot] = net;
    }
    for (const d of this.delays) {
      const { base, order, spec } = d.node;
      const stage = d.time(f) / order;
      let upstream = d.input(f);
      for (let i = 0; i < order; i++) {
        const s = state[base + i] as number;
        if (spec.material) {
          const outflow = s / stage;
          out[base + i] = upstream - outflow;
          upstream = outflow;
        } else {
          out[base + i] = (upstream - s) / stage;
          upstream = s;
        }
      }
    }
  }

  /** Changes a parameter from now on (a discrete event acting on the model). */
  setParameter(slot: number, value: number): void {
    this.frame.vals[slot] = value;
  }

  /** A variable's value as of the last `derivative` or `initialState` call. */
  value(slot: number): number {
    return this.frame.vals[slot] as number;
  }
}
