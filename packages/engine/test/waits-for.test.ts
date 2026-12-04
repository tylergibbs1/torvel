import { type ObjectState, TorvelError } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { FlowNode } from "../src/nodes/flow-node.ts";
import { WaitGraph, type Waits, type WaitsFor } from "../src/waits-for.ts";

/** A waiter whose waits a test sets by hand: null while it can move by itself. */
class Stub implements WaitsFor {
  on: WaitsFor[] | null = null;
  readonly label: string;

  constructor(name: string) {
    this.label = `"${name}"`;
  }

  waitsFor(): Waits {
    const [first, ...rest] = (this.on ?? []).map((on) => ({ kind: "room" as const, on }));
    return first === undefined ? null : [first, ...rest];
  }
}

const settle = (graph: WaitGraph): unknown => {
  try {
    graph.settle();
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
    const graph = new WaitGraph();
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
    const graph = new WaitGraph();
    graph.stall(tail);
    expect((settle(graph) as TorvelError).message).toMatch(
      /^Deadlock: "a" waits for "b"; "b" waits for "a"\./,
    );
  });

  it("lets a waiter go while any one thing it waits for can still move", () => {
    const [a, b, way] = [new Stub("a"), new Stub("b"), new Stub("way out")];
    a.on = [b, way];
    b.on = [a];
    const graph = new WaitGraph();
    graph.stall(a);
    expect(settle(graph)).toBeUndefined();
    // Once the way out is stuck on the loop too, nothing can move.
    way.on = [b];
    graph.stall(way);
    expect(settle(graph)).toBeInstanceOf(TorvelError);
  });

  it("checks only waiters that stalled since the last instant", () => {
    const [a, b] = [new Stub("a"), new Stub("b")];
    a.on = [b];
    const graph = new WaitGraph();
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
