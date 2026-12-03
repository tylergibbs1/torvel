import { describe, expect, it } from "vitest";
import { ServerError } from "../src/data/server/client.ts";
import messages from "../src/locales/en.json" with { type: "json" };
import { type SaveProblem, saveFailure } from "../src/workspace/save-errors.ts";

const desktop = { pickFolder: true, folder: "/projects/line" };
const browser = { pickFolder: false, folder: null };

describe("a failed save", () => {
  it("names the problem and offers steps that fit it, never the raw error", () => {
    expect(saveFailure(new ServerError("io_error", "EACCES: /x"), desktop)).toEqual({
      problem: "folder",
      steps: ["saveAs", "reveal", "retry"],
    });
    expect(saveFailure(new ServerError("conflict", "rev 3 != 4"), desktop)).toEqual({
      problem: "conflict",
      steps: ["retry"],
    });
    expect(saveFailure(new ServerError("disconnected", "socket"), browser).problem).toBe("offline");
    expect(saveFailure(new TypeError("boom"), browser)).toEqual({
      problem: "other",
      steps: ["retry"],
    });
  });

  it("only offers a folder picker or reveal where the desktop app can do them", () => {
    expect(saveFailure(new ServerError("io_error", ""), browser).steps).toEqual(["retry"]);
    expect(saveFailure(new ServerError("no_project", ""), browser).steps).toEqual(["retry"]);
    expect(
      saveFailure(new ServerError("io_error", ""), { pickFolder: true, folder: null }).steps,
    ).toEqual(["saveAs", "retry"]);
  });

  it("has a message for every problem", () => {
    const problems: SaveProblem[] = [
      "conflict",
      "offline",
      "folder",
      "noFolder",
      "invalid",
      "other",
    ];
    for (const p of problems) expect(messages).toHaveProperty([`save.problem.${p}`]);
  });
});
