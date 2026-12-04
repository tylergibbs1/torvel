import { describe, expect, it } from "vitest";
import { solveChain } from "../src/oracle/ctmc.ts";
import { machineRepair, mmck, saturatedLine } from "../src/oracle/models.ts";

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

/** M/M/1/K from P(n) = ρⁿ(1−ρ)/(1−ρ^(K+1)). */
function mm1kClosedForm(lambda: number, mu: number, k: number) {
  const rho = lambda / mu;
  const p = Array.from({ length: k + 1 }, (_, n) =>
    rho === 1 ? 1 / (k + 1) : (rho ** n * (1 - rho)) / (1 - rho ** (k + 1)),
  );
  const l = p.reduce((s, pn, n) => s + n * pn, 0);
  const throughput = lambda * (1 - (p[k] as number));
  return { throughput, l, w: l / throughput, full: p[k] as number };
}

/** Erlang B by the stable recursion B(0) = 1, B(c) = aB(c−1)/(c + aB(c−1)). */
function erlangB(a: number, c: number): number {
  let b = 1;
  for (let k = 1; k <= c; k++) b = (a * b) / (k + a * b);
  return b;
}

describe("CTMC solver", () => {
  it("solves a two-state chain whose rates differ by 18 orders of magnitude", () => {
    const pi = solveChain<0 | 1>({
      start: 0,
      key: String,
      transitions: (s) => [{ to: s === 0 ? 1 : 0, rate: s === 0 ? 1e-9 : 1e9 }],
    });
    expect(pi.probabilities[1]).toBeCloseTo(1e-18, 30);
    expect(pi.probabilities[0]).toBe(1);
  });

  it("rejects a chain the start cannot return to", () => {
    expect(() =>
      solveChain<number>({
        start: 0,
        key: String,
        transitions: (s) => (s === 0 ? [{ to: 1, rate: 1 }] : []),
      }),
    ).toThrow(/not irreducible/);
  });

  it("rejects non-positive rates", () => {
    expect(() =>
      solveChain<number>({ start: 0, key: String, transitions: () => [{ to: 1, rate: 0 }] }),
    ).toThrow(/positive/);
  });
});

describe("M/M/c/K", () => {
  it.each([
    [1, 1.25, 4],
    [1.2, 1, 6],
    [1, 1, 3],
  ])("matches the M/M/1/K closed form (λ=%f, μ=%f, K=%i)", (lambda, mu, k) => {
    const exact = mm1kClosedForm(lambda, mu, k);
    const m = mmck({ arrivalRate: lambda, serviceRate: mu, servers: 1, capacity: k });
    expect(m.throughput).toBeCloseTo(exact.throughput, 12);
    expect(m.wip).toBeCloseTo(exact.l, 12);
    expect(m.timeInSystem).toBeCloseTo(exact.w, 12);
    expect(m.full).toBeCloseTo(exact.full, 12);
  });

  it.each([
    [2.4, 3],
    [10, 12],
    [0.5, 1],
  ])("blocks with Erlang B probability when there is no queue (a=%f, c=%i)", (a, c) => {
    const m = mmck({ arrivalRate: a, serviceRate: 1, servers: c, capacity: c });
    expect(m.full).toBeCloseTo(erlangB(a, c), 12);
    expect(m.throughput).toBeCloseTo(a * (1 - erlangB(a, c)), 12);
  });

  it("approaches Erlang C as the queue grows (F1: λ=2.4, μ=1, c=3)", () => {
    const a = 2.4;
    const c = 3;
    let sum = 0;
    for (let k = 0; k < c; k++) sum += a ** k / factorial(k);
    const tail = a ** c / (factorial(c) * (1 - a / c));
    const pWait = tail / (sum + tail);
    const lq = (pWait * (a / c)) / (1 - a / c);
    const m = mmck({ arrivalRate: a, serviceRate: 1, servers: c, capacity: 400 });
    expect(m.waiting).toBeCloseTo(lq, 10);
    expect(m.timeInSystem).toBeCloseTo(lq / a + 1, 10);
    expect(m.utilization).toBeCloseTo(0.8, 10);
  });

  it("keeps L = Lq + busy servers (Little's law at the server)", () => {
    const m = mmck({ arrivalRate: 3, serviceRate: 1, servers: 2, capacity: 7 });
    expect(m.wip).toBeCloseTo(m.waiting + 2 * m.utilization, 12);
    expect(2 * m.utilization).toBeCloseTo(m.throughput / 1, 12);
  });
});

describe("machine repair", () => {
  it("matches M/M/1//5 with run mean 10 and repair mean 2 (validation-data §5)", () => {
    const m = machineRepair({ machines: 5, failureRate: 0.1, repairers: 1, repairRate: 0.5 });
    expect(m.meanDown).toBeCloseTo(1.424_339, 6);
    expect(m.meanUp).toBeCloseTo(3.575_661, 6);
    expect(m.failuresPerTime).toBeCloseTo(0.357_566, 6);
    expect(m.repairerUtilization).toBeCloseTo(0.715_132, 6);
    expect(m.meanDownTime).toBeCloseTo(3.983_429, 6);
    expect(m.waitingForRepair).toBeCloseTo(m.meanDown - m.repairerUtilization, 12);
  });
});

describe("saturated line with blocking after service", () => {
  it.each([0, 1, 2, 5])("gives (K+2)/(K+3) for two equal stations and buffer K=%i", (k) => {
    const m = saturatedLine({ rates: [1, 1], buffers: [k] });
    expect(m.throughput).toBeCloseTo((k + 2) / (k + 3), 12);
    expect(m.stations[0]?.blocked).toBeCloseTo(1 / (k + 3), 12);
    expect(m.stations[1]?.starved).toBeCloseTo(1 / (k + 3), 12);
  });

  it("matches the unequal-rate value from validation-data §5 (μA=1, μB=1.25, K=1)", () => {
    const m = saturatedLine({ rates: [1, 1.25], buffers: [1] });
    expect(m.throughput).toBeCloseTo(0.826_558, 6);
    expect(m.stations[0]?.blocked).toBeCloseTo(0.173_442, 6);
  });

  it("conserves flow: every station's busy share times its rate is the throughput", () => {
    const rates = [1, 1.25, 0.9];
    const m = saturatedLine({ rates, buffers: [1, 2] });
    rates.forEach((r, i) => {
      expect((m.stations[i]?.busy ?? 0) * r).toBeCloseTo(m.throughput, 12);
    });
  });

  it("runs a single station at its own rate", () => {
    expect(saturatedLine({ rates: [2], buffers: [] }).throughput).toBe(2);
  });
});
