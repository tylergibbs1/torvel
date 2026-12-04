// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ExperimentDefinition } from "../src/data/types.ts";
import { useExperimentDraft } from "../src/workspace/experiments/draft-store.ts";

const initial: ExperimentDefinition = {
  id: "exp",
  name: "Compare",
  kind: "compare",
  baseline: "baseline",
  candidates: ["a"],
  replications: 5,
  horizon: { value: 24, unit: "h" },
  warmup: { value: 2, unit: "h" },
  seedPolicy: "common",
  baseSeed: 1,
  objectives: {},
};

let edit: ((def: ExperimentDefinition) => void) | null = null;
function Settings({ from }: { from: ExperimentDefinition }) {
  const [def, setDef] = useExperimentDraft(from);
  edit = setDef;
  return <output>{`${def.replications} runs · ${def.horizon.value} h`}</output>;
}

afterEach(cleanup);

describe("experiment settings draft", () => {
  // The bug: settings lived in useState, so switching to Results and back reset them silently.
  it("keeps edited settings when the view unmounts and mounts again", () => {
    const first = render(<Settings from={initial} />);
    act(() => edit?.({ ...initial, replications: 200, horizon: { value: 8000, unit: "h" } }));
    expect(screen.getByRole("status").textContent).toBe("200 runs · 8000 h");
    first.unmount();
    render(<Settings from={initial} />);
    expect(screen.getByRole("status").textContent).toBe("200 runs · 8000 h");
  });

  it("starts clean for a different starting definition", () => {
    render(<Settings from={{ ...initial, id: "other" }} />);
    expect(screen.getByRole("status").textContent).toBe("5 runs · 24 h");
  });
});
