import { type ObjectState, TorvelError } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { FlowNode } from "../src/nodes/flow-node.ts";
import { type Verdict, WaitGraph, type Waits, type WaitsFor } from "../src/waits-for.ts";

/** A waiter whose waits a test sets by hand: null while it can move by itself. */
class Stub implements WaitsFor {
  on: WaitsFor[] | null = null;
  readonly label: string;
  readonly object: string;

  constructor(name: string) {
    this.label = `"${name}"`;
    this.object = name;
  }

  waitsFor(): Waits {
    const [first, ...rest] = (this.on ?? []).map((on) => ({ kind: "room" as const, on }));
    return first === undefined ? null : [first, ...rest];
  }
}

const DEAD: Verdict = { kind: "dead" };
const MOVES: Verdict = { kind: "moves" };

const settle = (graph: WaitGraph, now = 0): unknown => {
  try {
    graph.settle(now);
  } catch (e) {
    return e;
  }
  return undefined;
};

describe("wait-for graph", () => {
  it("stops on a loop of stuck waiters, naming each wait of the loop from the one that stalled", () => {
    const [a, b, c] = [new Stub("a"), new Stub("b"), new Stub("c")];
    a.on = [b];
    b.on = [c];
    c.on = [a];
    const graph = new WaitGraph(() => DEAD);
    graph.stall(b);
    const error = settle(graph);
    expect(error).toBeInstanceOf(TorvelError);
    expect((error as TorvelError).code).toBe("deadlock");
    expect((error as TorvelError).message).toBe(
      'Deadlock: "b" waits for "c"; "c" waits for "a"; "a" waits for "b". Each waits for the ' +
        "next round the loop, so none can move again. Give the loop an exit or more room, or " +
        "let fewer entities in.",
    );
  });

  it("names only the loop when the one that stalled waits into it from outside", () => {
    const [tail, a, b] = [new Stub("tail"), new Stub("a"), new Stub("b")];
    tail.on = [a];
    a.on = [b];
    b.on = [a];
    const graph = new WaitGraph(() => DEAD);
    graph.stall(tail);
    expect((settle(graph) as TorvelError).message).toMatch(
      /^Deadlock: "a" waits for "b"; "b" waits for "a"\./,
    );
  });

  it("lets a waiter go while any one thing it waits for can still move", () => {
    const [a, b, way] = [new Stub("a"), new Stub("b"), new Stub("way out")];
    a.on = [b, way];
    b.on = [a];
    const graph = new WaitGraph(() => DEAD);
    graph.stall(a);
    expect(settle(graph)).toBeUndefined();
    // Once the way out is stuck on the loop too, nothing can move.
    way.on = [b];
    graph.stall(way);
    expect(settle(graph)).toBeInstanceOf(TorvelError);
  });

  it("leaves a loop alone while something may still move it, and checks it again after", () => {
    const [a, b, tail] = [new Stub("a"), new Stub("b"), new Stub("tail")];
    a.on = [b];
    b.on = [a];
    tail.on = [a];
    let pending = true;
    const seen: ReadonlySet<WaitsFor>[] = [];
    const graph = new WaitGraph((stuck) => {
      seen.push(stuck);
      return pending ? MOVES : DEAD;
    });
    graph.stall(tail);
    expect(settle(graph)).toBeUndefined();
    // Only the loop counts: a future event of the waiter queued into it frees nothing.
    expect([...(seen[0] ?? [])]).toEqual([a, b]);
    pending = false;
    // An event of an owner that moves `b` sends it back for a check.
    graph.moved({ waiters: () => [b] });
    expect(settle(graph)).toBeInstanceOf(TorvelError);
  });

  it("keeps a loop only the coupled model can open, until one of it moves", () => {
    const [a, b] = [new Stub("a"), new Stub("b")];
    a.on = [b];
    b.on = [a];
    const graph = new WaitGraph(() => ({ kind: "resizable", objects: ["b"] }));
    graph.stall(a);
    expect(settle(graph, 4000)).toBeUndefined();
    expect(graph.openLoops()).toEqual([{ loop: [a, b], since: 4000, resizable: ["b"] }]);
    // Found again later, it keeps the time it was first blocked.
    graph.stall(b);
    expect(settle(graph, 9000)).toBeUndefined();
    expect(graph.openLoops().map((o) => o.since)).toEqual([4000]);
    // Opened (b moves), then blocked again: it counts from the new block.
    b.on = null;
    graph.stall(b);
    settle(graph, 10_000);
    expect(graph.openLoops()).toEqual([]);
    b.on = [a];
    graph.stall(a);
    settle(graph, 12_000);
    expect(graph.openLoops().map((o) => o.since)).toEqual([12_000]);
    // Free at the end without a check: not reported.
    a.on = null;
    expect(graph.openLoops()).toEqual([]);
  });

  it("checks every waiter it knows after an event that may move any", () => {
    const [a, b] = [new Stub("a"), new Stub("b")];
    a.on = [b];
    const graph = new WaitGraph(() => DEAD);
    graph.stall(a);
    expect(settle(graph)).toBeUndefined();
    b.on = [a];
    graph.moved({ waiters: () => null });
    expect(settle(graph)).toBeInstanceOf(TorvelError);
  });

  it("checks only waiters that stalled since the last instant", () => {
    const [a, b] = [new Stub("a"), new Stub("b")];
    a.on = [b];
    const graph = new WaitGraph(() => DEAD);
    graph.stall(a);
    expect(settle(graph)).toBeUndefined();
    b.on = [a];
    expect(settle(graph)).toBeUndefined();
    graph.stall(b);
    expect(settle(graph)).toBeInstanceOf(TorvelError);
  });

  it("is required of every node kind: a flow object without waitsFor does not compile", () => {
    // @ts-expect-error: a node kind must say what it waits for (abstract member waitsFor)
    class Forgetful extends FlowNode {
      canAccept(): boolean {
        return false;
      }
      protected accept(): void {}
      state(): ObjectState {
        return "idle";
      }
      contents(): void {}
      capacity(): number | null {
        return null;
      }
      protected remove(): void {}
    }
    expect(Forgetful).toBeTypeOf("function");
  });
});
