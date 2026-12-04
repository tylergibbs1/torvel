import { COMMANDS } from "@torvel/commands";
import { describe, expect, test } from "vitest";
import { TOUR } from "../src/demos/tour-calls.ts";

describe("the feature tour shows only real commands", () => {
  for (const step of TOUR) {
    test(`${step.id}: ${step.call.command} accepts the input the page shows`, () => {
      const command = COMMANDS.find((c) => c.name === step.call.command);
      expect(command, `${step.call.command} is not in the command registry`).toBeDefined();
      const parsed = command?.input.safeParse(step.call.input);
      expect(parsed?.error?.issues ?? []).toEqual([]);
    });
  }
});
