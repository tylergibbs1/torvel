import { colors, STATE_TOKEN, type ThemeName } from "@torvel/ui";
import { useEffect, useState } from "react";
import type { BlockState, ModelDocument } from "../../data/types.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import { latestExperimentResults, subscribeExperimentResults } from "../results/results-store.ts";
import { type ColourField, colourField } from "./field.ts";
import { type ColourCanvas, type ColourMode, choiceFor, resolveMode } from "./modes.ts";

/** The mode a canvas draws now. */
export function currentMode(canvas: ColourCanvas): ColourMode {
  return resolveMode(
    choiceFor(canvas, useSpatial.getState().colourBy, useViewLayout.getState().split),
    useRun.getState().slow !== null,
  );
}

export function useColourMode(canvas: ColourCanvas): ColourMode {
  const split = useViewLayout((s) => s.split);
  const choice = useSpatial((s) => choiceFor(canvas, s.colourBy, split));
  const live = useRun((s) => s.slow !== null);
  return resolveMode(choice, live);
}

function compute(canvas: ColourCanvas, doc: ModelDocument, theme: ThemeName): ColourField {
  const stateColour = (s: BlockState) => colors[theme][STATE_TOKEN[s]];
  return colourField(currentMode(canvas), {
    doc,
    frame: useRun.getState().slow,
    results: latestExperimentResults(),
    compare: useUi.getState().scenario,
    stateColour,
  });
}

/**
 * Calls `paint` with the canvas's colour field now and whenever its inputs change: the run
 * readout (≈8×/s while running), new experiment results, the scenario or the canvas's choice.
 * For imperative painters; nothing re-renders.
 */
export function watchColourField(
  canvas: ColourCanvas,
  doc: ModelDocument,
  theme: ThemeName,
  paint: (field: ColourField) => void,
): () => void {
  let last: ColourField | null = null;
  const run = () => {
    const next = compute(canvas, doc, theme);
    // Clay stays clay: skip repaints while nothing is encoded.
    if (last && last.mode === "none" && next.mode === "none") return;
    last = next;
    paint(next);
  };
  run();
  const unsubs = [
    useRun.subscribe((s, p) => {
      if (s.slow !== p.slow) run();
    }),
    useSpatial.subscribe((s, p) => {
      if (s.colourBy !== p.colourBy) run();
    }),
    useViewLayout.subscribe((s, p) => {
      if (s.split !== p.split) run();
    }),
    useUi.subscribe((s, p) => {
      if (s.scenario !== p.scenario) run();
    }),
    subscribeExperimentResults(run),
  ];
  return () => {
    for (const u of unsubs) u();
  };
}

/** The colour field for React overlays (legend, hover value); re-renders on readout cadence. */
export function useColourField(
  canvas: ColourCanvas,
  doc: ModelDocument,
  theme: ThemeName,
): ColourField {
  const [field, setField] = useState(() => compute(canvas, doc, theme));
  useEffect(() => watchColourField(canvas, doc, theme, setField), [canvas, doc, theme]);
  return field;
}
