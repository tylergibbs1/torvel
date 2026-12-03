import {
  type Candidate,
  type GridFactor,
  type GridSearch,
  gridCandidateId,
  gridSize,
  ScenarioId,
} from "@unbuilt/contracts";

/**
 * Full factorial expansion, last factor varying fastest. The definition schema
 * already rejected grids above `maxCandidates`, so the size here is bounded.
 */
export function expandGrid(grid: GridSearch): Candidate[] {
  const size = gridSize(grid);
  const out: Candidate[] = [];
  for (let index = 0; index < size; index++) {
    let rest = index;
    const patches = grid.factors
      .toReversed()
      .map((f) => {
        const value = f.values[rest % f.values.length] as GridFactor["values"][number];
        rest = Math.floor(rest / f.values.length);
        return { objectId: f.objectId, path: f.path, value };
      })
      .reverse();
    out.push({
      id: ScenarioId.parse(gridCandidateId(grid.idPrefix, index)),
      label: patches
        .map((p) => `${p.objectId}.${p.path.join(".")}=${JSON.stringify(p.value)}`)
        .join(", "),
      scenario: grid.scenario,
      patches,
    });
  }
  return out;
}
