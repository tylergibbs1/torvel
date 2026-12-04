import { describe, expect, it } from "vitest";
import { agentMarker, fitSpace } from "../src/workspace/dynamics/AgentsLayer.tsx";
import { type AgentTrack, useAgentPlayback } from "../src/workspace/dynamics/agent-playback.ts";

const track: AgentTrack = {
  log: {
    fromMs: 0,
    toMs: 2_000,
    sampleMs: 1_000,
    complete: true,
    frameMs: [0, 1_000, 2_000],
    frameStart: [0, 1, 2, 3],
    agent: [0, 0, 0],
    xMm: [500, 1500, 2500],
    yMm: [500, 500, 500],
    lane: [0, 1, 1],
  },
  states: ["person.S", "person.I"],
  extent: { width: 4, height: 2 },
};

describe("agents on the floor", () => {
  it("fits the agents' space into 90 % of the floor, centred, keeping its shape", () => {
    const space = fitSpace({ width: 40, depth: 40 }, track.extent);
    expect(space.scale).toBeCloseTo(9, 12);
    // The 4 × 2 space becomes 36 × 18 m, centred on the 40 × 40 m floor.
    expect(space.at(0, 0)).toEqual({ x: 2, y: 11 });
    expect(space.at(4_000, 2_000)).toEqual({ x: 38, y: 29 });
  });

  it("sizes markers to the spacing, so a crowd stays a carpet the equipment shows above", () => {
    // 1000 agents in a 32 × 32 lattice on a 15 m deep floor: about 0.4 m between neighbours.
    const crowd = agentMarker(0.42, false);
    expect(2 * crowd.radius).toBeLessThan(0.42);
    expect(crowd.height).toBeLessThanOrEqual(4 * crowd.radius);
    // A few agents far apart stand at a person's height.
    expect(agentMarker(5, false)).toEqual({ radius: 0.4, height: 1.2 });
    // On Layout every marker is a sliver above the floor.
    expect(agentMarker(0.42, true).height).toBe(0.02);
  });

  it("plays a loaded run from the start, stops at its end and seeks within it", () => {
    const s = useAgentPlayback.getState();
    s.load(track, 2, "day");
    expect(useAgentPlayback.getState().playback).toMatchObject({ tMs: 0, endMs: 2_000 });
    // The whole run plays in 20 s of wall time.
    s.tick(10_000);
    expect(useAgentPlayback.getState().playback).toMatchObject({ tMs: 1_000, playing: true });
    s.tick(60_000);
    expect(useAgentPlayback.getState().playback).toMatchObject({ tMs: 2_000, playing: false });
    s.seek(-5);
    expect(useAgentPlayback.getState().playback).toMatchObject({ tMs: 0, playing: false });
    s.clear();
    expect(useAgentPlayback.getState().playback.kind).toBe("none");
  });
});
