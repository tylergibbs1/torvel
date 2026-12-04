import { describe, expect, it } from "vitest";
import { gridSetup, pastedCells, pasteInto, setupGrid, withUnit } from "../src/data/changeovers.ts";
import type { Setup } from "../src/data/types.ts";

const TYPES = ["red", "blue"];
const setup: Setup = {
  changeovers: [
    { from: "red", to: "blue", time: { value: 3, unit: "min" } },
    { from: "blue", to: "red", time: { value: 90, unit: "s" } },
  ],
  otherwise: null,
};

describe("changeover table", () => {
  it("shows every pair in one unit and gives the same changeovers back", () => {
    const grid = setupGrid(setup, TYPES);
    expect(grid).toEqual({
      unit: "min",
      cells: [
        [null, 3],
        [1.5, null],
      ],
      otherwise: null,
    });
    expect(gridSetup(grid, TYPES).changeovers).toEqual([
      { from: "red", to: "blue", time: { value: 3, unit: "min" } },
      { from: "blue", to: "red", time: { value: 1.5, unit: "min" } },
    ]);
  });

  it("keeps durations when the unit changes", () => {
    expect(withUnit(setupGrid(setup, TYPES), "s").cells).toEqual([
      [null, 180],
      [90, null],
    ]);
  });

  it("takes a block pasted from a spreadsheet, dropping type names and skipping text", () => {
    const copied = "\tRed\tBlue\nRed\t0\t4\nBlue\tn/a\t\n";
    expect(pastedCells(copied)).toEqual([
      [0, 4],
      ["invalid", null],
    ]);
    const grid = pasteInto(setupGrid(setup, TYPES), pastedCells(copied), 0, 0);
    expect(grid.cells).toEqual([
      [0, 4],
      [1.5, null],
    ]);
  });

  it("lays a paste over from the focused cell and drops what falls off the edge", () => {
    const grid = pasteInto(setupGrid(setup, TYPES), pastedCells("7\t8\n9\t10"), 1, 1);
    expect(grid.cells).toEqual([
      [null, 3],
      [1.5, 7],
    ]);
  });
});
