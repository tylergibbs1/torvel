import type { StoreApi } from "zustand";
import { create } from "zustand";
import { source } from "../data/source.ts";
import type { Problem } from "../data/types.ts";
import type { ModelState } from "./model-store.ts";

export const useProblems = create<{ problems: readonly Problem[] }>()(() => ({ problems: [] }));

/** Re-validates whenever the document changes; the latest request wins. */
export function wireValidation(store: StoreApi<ModelState>) {
  let ticket = 0;
  const run = (doc: ModelState["history"]["present"]) => {
    const mine = ++ticket;
    void source.validate(doc).then((problems) => {
      if (mine === ticket) useProblems.setState({ problems });
    });
  };
  run(store.getState().history.present);
  return store.subscribe((s, prev) => {
    if (s.history.present !== prev.history.present) run(s.history.present);
  });
}
