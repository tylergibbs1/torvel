import { describe, expect, it } from "vitest";
import { AbmLivelockError, AbmModel, simulateAbm } from "../src/index.ts";
import { issuesOf, run } from "./models.ts";

describe("statechart semantics", () => {
  it("times states exactly and accounts agent-time per state", () => {
    // Each of 3 agents: A for 2 days, B for 3 days, then C until day 10.
    // Hand calculation: A 3·2 = 6, B 3·3 = 9, C 3·5 = 15 agent-days; total 30 = 3·10.
    const r = run({
      time: { units: "day", stop: 10, sampleEvery: 1 },
      agentTypes: [
        {
          name: "machine",
          states: ["A", "B", "C"],
          initial: "A",
          transitions: [
            { from: "A", to: "B", trigger: { kind: "timeout", after: 2 } },
            { from: "B", to: "C", trigger: { kind: "timeout", after: 3 } },
          ],
        },
      ],
      populations: [{ type: "machine", count: 3 }],
    });
    expect(r.timeInState).toEqual({ machine: { A: 6, B: 9, C: 15 } });
    // Samples are the left limit: at t = 2 the agents are still in A.
    expect(r.counts.machine?.A?.slice(0, 4)).toEqual([3, 3, 3, 0]);
    expect(r.final).toEqual({ machine: { A: 0, B: 0, C: 3 } });
    expect(r.transitions).toBe(6);
  });

  it("keeps a state's timers running across an internal transition, and re-arms the internal one", () => {
    // Every day the agent counts a tick (internal); after 3.5 days it leaves.
    // Ticks at 1, 2, 3 → count 3; the 3.5-day timeout is not reset by the ticks.
    const r = run(
      {
        time: { units: "day", stop: 6, sampleEvery: 1 },
        agentTypes: [
          {
            name: "clock",
            variables: { ticks: 0 },
            states: ["running", "done"],
            initial: "running",
            transitions: [
              {
                from: "running",
                trigger: { kind: "timeout", after: 1 },
                actions: [{ kind: "add", variable: "ticks", value: 1 }],
              },
              { from: "running", to: "done", trigger: { kind: "timeout", after: 3.5 } },
            ],
          },
        ],
        populations: [{ type: "clock", count: 1 }],
      },
      1,
      true,
    );
    expect(r.agents?.[0]).toMatchObject({ state: "done", variables: { ticks: 3 } });
    expect(r.timeInState.clock?.running).toBe(3.5);
  });

  it("delivers messages after the sender's transition, drops unmatched ones, and honours guards", () => {
    // The caller pings everyone at day 1. Listener 0 has go = 1 and moves; listener 1
    // has go = 0, so its guarded transition is not taken and the message is dropped.
    const r = run(
      {
        time: { units: "day", stop: 2 },
        agentTypes: [
          {
            name: "caller",
            states: ["idle", "called"],
            initial: "idle",
            transitions: [
              {
                from: "idle",
                to: "called",
                trigger: { kind: "timeout", after: 1 },
                actions: [{ kind: "send", message: "ping", to: "all" }],
              },
            ],
          },
          {
            name: "listener",
            variables: { go: 0 },
            states: ["waiting", "moved"],
            initial: "waiting",
            transitions: [
              {
                from: "waiting",
                to: "moved",
                trigger: {
                  kind: "message",
                  message: "ping",
                  guard: [{ quantity: { kind: "variable", name: "go" }, op: "=", value: 1 }],
                },
              },
            ],
          },
        ],
        populations: [
          { type: "caller", count: 1 },
          { type: "listener", count: 1, variables: { go: 1 } },
          { type: "listener", count: 1 },
        ],
      },
      1,
      true,
    );
    expect(r.agents?.map((a) => a.state)).toEqual(["called", "moved", "waiting"]);
    expect(r.messages).toEqual({ sent: 2, delivered: 1, dropped: 1 });
  });

  it("fires condition transitions in the same instant, in agent order, until none fires", () => {
    // Agent 0 starts "on"; agent i turns on when it has a neighbour that is on.
    // On a ring of 4 (wrapping lattice), everyone turns on at t = 0 in one instant.
    const r = run({
      time: { units: "day", stop: 1 },
      environment: { kind: "network", graph: { kind: "ring", degree: 2 } },
      agentTypes: [
        {
          name: "lamp",
          states: ["off", "on"],
          initial: "off",
          transitions: [
            {
              from: "off",
              to: "on",
              trigger: {
                kind: "condition",
                when: [{ quantity: { kind: "neighbors", state: "on" }, op: ">=", value: 1 }],
              },
            },
          ],
        },
      ],
      populations: [
        { type: "lamp", count: 1, state: "on" },
        { type: "lamp", count: 3 },
      ],
    });
    expect(r.final).toEqual({ lamp: { off: 0, on: 4 } });
    expect(r.timeInState.lamp?.off).toBe(0);
  });

  it("names a livelock instead of hanging", () => {
    const model = AbmModel.parse({
      time: { units: "day", stop: 1 },
      agentTypes: [
        {
          name: "flip",
          variables: { x: 0 },
          states: ["a", "b"],
          initial: "a",
          transitions: [
            {
              from: "a",
              to: "b",
              trigger: {
                kind: "condition",
                when: [{ quantity: { kind: "variable", name: "x" }, op: "=", value: 0 }],
              },
            },
            {
              from: "b",
              to: "a",
              trigger: {
                kind: "condition",
                when: [{ quantity: { kind: "variable", name: "x" }, op: "=", value: 0 }],
              },
            },
          ],
        },
      ],
      populations: [{ type: "flip", count: 1 }],
    });
    expect(() => simulateAbm(model, { seed: 1 })).toThrow(AbmLivelockError);
  });
});

describe("model checks", () => {
  it("reports unknown states, variables, types and environment mismatches with paths", () => {
    const issues = issuesOf({
      time: { units: "day", stop: 10, sampleEvery: 3 },
      agentTypes: [
        {
          name: "t",
          states: ["a"],
          initial: "b",
          transitions: [
            {
              from: "a",
              to: "c",
              trigger: { kind: "timeout", after: 1 },
              actions: [{ kind: "set", variable: "v", value: 1 }, { kind: "move" }],
            },
            {
              from: "a",
              trigger: {
                kind: "condition",
                when: [{ quantity: { kind: "neighbors" }, op: ">", value: 0 }],
              },
            },
          ],
        },
      ],
      populations: [{ type: "u", count: 1 }],
    });
    expect(issues.map((i) => [i.code, i.path])).toEqual([
      ["unknown_state", "agentTypes.t.initial"],
      ["unknown_state", "agentTypes.t.transitions.0.to"],
      ["unknown_variable", "agentTypes.t.transitions.0.actions.0"],
      ["environment", "agentTypes.t.transitions.0.actions.1"],
      ["condition_internal", "agentTypes.t.transitions.1"],
      ["environment", "agentTypes.t.transitions.1.trigger.when.0"],
      ["unknown_type", "populations.0.type"],
      ["time", "time.sampleEvery"],
    ]);
  });

  it("refuses more agents than grid cells", () => {
    const issues = issuesOf({
      time: { units: "day", stop: 1 },
      environment: { kind: "grid", columns: 2, rows: 2 },
      agentTypes: [{ name: "t", states: ["a"], initial: "a" }],
      populations: [{ type: "t", count: 5 }],
    });
    expect(issues.map((i) => i.code)).toEqual(["too_many_agents"]);
  });
});
