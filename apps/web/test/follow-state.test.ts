import { type Cell, checkTransitions } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import type { RemoteChange } from "../src/data/source.ts";
import { type Follow, type FollowEvent, nextFollow } from "../src/state/follow-state.ts";

const changes: readonly RemoteChange[] = [
  { revision: 2, actor: "mcp:agent", command: "model.apply", diff: [] },
];

describe("following the shared model", () => {
  it("answers every state × event pair", () => {
    const states = {
      inStep: { kind: "inStep" },
      following: { kind: "following" },
      conflicted: { kind: "conflicted", changes },
      resolving: { kind: "resolving", changes },
    } as const satisfies { [K in Follow["kind"]]: Extract<Follow, { kind: K }> };
    const events = {
      follow: { type: "follow" },
      adopted: { type: "adopted" },
      diverged: { type: "diverged", changes },
      resolve: { type: "resolve" },
      resolved: { type: "resolved" },
      resolveFailed: { type: "resolveFailed" },
    } as const satisfies { [T in FollowEvent["type"]]: Extract<FollowEvent, { type: T }> };
    type K = Follow["kind"];
    const expected: Record<K, Record<FollowEvent["type"], Cell<K>>> = {
      inStep: {
        follow: "following",
        adopted: "same",
        diverged: "conflicted",
        resolve: "same",
        resolved: "same",
        resolveFailed: "same",
      },
      following: {
        follow: "same",
        adopted: "inStep",
        diverged: "conflicted",
        resolve: "same",
        resolved: "same",
        resolveFailed: "same",
      },
      conflicted: {
        follow: "same",
        adopted: "inStep",
        diverged: "conflicted",
        resolve: "resolving",
        resolved: "same",
        resolveFailed: "same",
      },
      resolving: {
        follow: "same",
        adopted: "same",
        diverged: "same",
        resolve: "same",
        resolved: "inStep",
        resolveFailed: "conflicted",
      },
    };
    expect(checkTransitions({ transition: nextFollow, states, events, expected })).toEqual([]);
  });

  it("is in step again when the editor kept edits but nobody else changed anything", () => {
    expect(nextFollow({ kind: "following" }, { type: "diverged", changes: [] })).toEqual({
      kind: "inStep",
    });
  });
});
