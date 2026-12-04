import { createMcpServer } from "@torvel/mcp";
import { describe, expect, it } from "vitest";
import { runScripted } from "../src/harness.ts";
import { TASKS } from "../src/tasks.ts";

describe("agent eval tasks", () => {
  it("has unique ids", () => {
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
  });

  for (const task of TASKS) {
    it(`${task.id}: the scripted solution passes; doing nothing fails`, async () => {
      const solved = await runScripted(task, createMcpServer);
      expect(solved.verdict.reasons).toEqual([]);
      const idle = await runScripted({ ...task, solve: async () => "" }, createMcpServer);
      expect(idle.verdict.pass).toBe(false);
    }, 60_000);
  }
});
