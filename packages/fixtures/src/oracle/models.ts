import { solveChain } from "./ctmc.ts";

/** Steady-state measures shared by the open models. Times are in the rates' time unit. */
export interface QueueMeasures {
  readonly throughput: number;
  /** Mean number in the system (L). */
  readonly wip: number;
  /** Mean time in the system, W = L / throughput (Little's law). */
  readonly timeInSystem: number;
  /** Mean number waiting, not in service (Lq). */
  readonly waiting: number;
  /** Mean busy servers divided by the server count. */
  readonly utilization: number;
  /** Share of time the system is full, which for M/M/c/c is Erlang B. */
  readonly full: number;
}

const positive = (name: string, x: number) => {
  if (!(x > 0 && Number.isFinite(x))) throw new RangeError(`${name} must be positive, got ${x}`);
};
const count = (name: string, x: number, min: number) => {
  if (!(Number.isInteger(x) && x >= min))
    throw new RangeError(`${name} must be an integer ≥ ${min}`);
};

/**
 * M/M/c/K: Poisson arrivals at `arrivalRate`, `servers` exponential servers at
 * `serviceRate` each, at most `capacity` in the system; arrivals that find it
 * full are blocked.
 */
export function mmck(p: {
  readonly arrivalRate: number;
  readonly serviceRate: number;
  readonly servers: number;
  readonly capacity: number;
}): QueueMeasures {
  positive("arrivalRate", p.arrivalRate);
  positive("serviceRate", p.serviceRate);
  count("servers", p.servers, 1);
  count("capacity", p.capacity, p.servers);
  const busy = (n: number) => Math.min(n, p.servers);
  const pi = solveChain<number>({
    start: 0,
    key: String,
    transitions: (n) => [
      ...(n < p.capacity ? [{ to: n + 1, rate: p.arrivalRate }] : []),
      ...(n > 0 ? [{ to: n - 1, rate: busy(n) * p.serviceRate, event: "depart" }] : []),
    ],
  });
  const throughput = pi.flow("depart");
  const wip = pi.mean((n) => n);
  return {
    throughput,
    wip,
    timeInSystem: wip / throughput,
    waiting: pi.mean((n) => n - busy(n)),
    utilization: pi.mean(busy) / p.servers,
    full: pi.mean((n) => (n === p.capacity ? 1 : 0)),
  };
}

/**
 * Finite-source machine repair (M/M/r//N): `machines` machines each fail at
 * `failureRate` while up, `repairers` repair at `repairRate` each, FIFO.
 */
export function machineRepair(p: {
  readonly machines: number;
  readonly failureRate: number;
  readonly repairers: number;
  readonly repairRate: number;
}): {
  readonly meanUp: number;
  readonly meanDown: number;
  /** Mean machines waiting for a repairer. */
  readonly waitingForRepair: number;
  readonly failuresPerTime: number;
  readonly repairerUtilization: number;
  /** Mean time from failure to back up, by Little's law. */
  readonly meanDownTime: number;
} {
  count("machines", p.machines, 1);
  count("repairers", p.repairers, 1);
  positive("failureRate", p.failureRate);
  positive("repairRate", p.repairRate);
  const repairing = (down: number) => Math.min(down, p.repairers);
  const pi = solveChain<number>({
    start: 0,
    key: String,
    transitions: (down) => [
      ...(down < p.machines
        ? [{ to: down + 1, rate: (p.machines - down) * p.failureRate, event: "fail" }]
        : []),
      ...(down > 0 ? [{ to: down - 1, rate: repairing(down) * p.repairRate }] : []),
    ],
  });
  const meanDown = pi.mean((d) => d);
  const failuresPerTime = pi.flow("fail");
  return {
    meanUp: p.machines - meanDown,
    meanDown,
    waitingForRepair: pi.mean((d) => d - repairing(d)),
    failuresPerTime,
    repairerUtilization: pi.mean(repairing) / p.repairers,
    meanDownTime: meanDown / failuresPerTime,
  };
}

export type StationStatus = "starved" | "busy" | "blocked";

/** Long-run share of time a station spends in each status. */
export type LineStation = Readonly<Record<StationStatus, number>>;

export interface LineMeasures {
  readonly throughput: number;
  /** One entry per station, in line order. */
  readonly stations: readonly LineStation[];
  /** Mean parts in each buffer, in line order. */
  readonly buffers: readonly number[];
}

interface LineState {
  readonly status: readonly StationStatus[];
  readonly buffers: readonly number[];
}

/**
 * Serial line whose first station never starves (an endless supply), with
 * single-server stations at `rates` and finite buffers between them. Blocking
 * after service: a finished part stays on its station until there is room
 * downstream. The last station's parts leave at once.
 */
export function saturatedLine(p: {
  readonly rates: readonly number[];
  /** Buffer capacity between station i and i + 1; length rates.length − 1. */
  readonly buffers: readonly number[];
}): LineMeasures {
  if (p.rates.length < 1) throw new RangeError("a line needs a station");
  if (p.buffers.length !== p.rates.length - 1) {
    throw new RangeError(`need ${p.rates.length - 1} buffers, got ${p.buffers.length}`);
  }
  for (const [i, r] of p.rates.entries()) positive(`rates[${i}]`, r);
  for (const [i, k] of p.buffers.entries()) count(`buffers[${i}]`, k, 0);
  const last = p.rates.length - 1;

  /** Moves parts forward until nothing can move: unblock into room, then pull into starved stations. */
  const settle = (s: { status: StationStatus[]; buffers: number[] }): LineState => {
    for (let moved = true; moved; ) {
      moved = false;
      for (let i = last; i >= 0; i--) {
        if (s.status[i] === "blocked" && (s.buffers[i] as number) < (p.buffers[i] as number)) {
          s.buffers[i] = (s.buffers[i] as number) + 1;
          s.status[i] = "starved";
          moved = true;
        }
        if (s.status[i] !== "starved") continue;
        if (i === 0) s.status[i] = "busy";
        else if ((s.buffers[i - 1] as number) > 0) {
          s.buffers[i - 1] = (s.buffers[i - 1] as number) - 1;
          s.status[i] = "busy";
        } else if (s.status[i - 1] === "blocked") {
          s.status[i - 1] = "starved";
          s.status[i] = "busy";
        } else continue;
        moved = true;
      }
    }
    return s;
  };

  const pi = solveChain<LineState>({
    start: settle({ status: p.rates.map(() => "starved"), buffers: p.buffers.map(() => 0) }),
    key: (s) => `${s.status.join(",")}|${s.buffers.join(",")}`,
    transitions: (s) =>
      s.status.flatMap((st, i) => {
        if (st !== "busy") return [];
        const status = [...s.status];
        status[i] = i === last ? "starved" : "blocked";
        return [
          {
            to: settle({ status, buffers: [...s.buffers] }),
            rate: p.rates[i] as number,
            ...(i === last ? { event: "exit" } : {}),
          },
        ];
      }),
  });
  const share = (i: number, st: StationStatus) => pi.mean((s) => (s.status[i] === st ? 1 : 0));
  return {
    throughput: pi.flow("exit"),
    stations: p.rates.map((_, i) => ({
      starved: share(i, "starved"),
      busy: share(i, "busy"),
      blocked: share(i, "blocked"),
    })),
    buffers: p.buffers.map((_, i) => pi.mean((s) => s.buffers[i] as number)),
  };
}
