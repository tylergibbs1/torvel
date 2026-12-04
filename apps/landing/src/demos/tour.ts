import type { Act, Demo } from "./stage.ts";
import { TOUR, type TourStep } from "./tour-calls.ts";

const STEPS = [1, 2, 3, 4, 5] as const;

/**
 * Stage flags for one step: p1 the ask, p2 the tool call, p3 the app shows the change, p4 the
 * person's response (accepting the scenario) or the result arriving, p5 the agent's report.
 */
export function showStep(stage: HTMLElement, id: TourStep["id"], upTo: number) {
  stage.dataset.step = id;
  for (const n of STEPS) {
    if (n <= upTo) stage.setAttribute(`data-p${n}`, "");
    else stage.removeAttribute(`data-p${n}`);
  }
  for (const line of stage.querySelectorAll<HTMLElement>(`[data-transcript] .tr-line`))
    line.toggleAttribute("data-shown", upTo >= 3);
}

async function playStep(a: Act, step: TourStep) {
  showStep(a.stage, step.id, 0);
  a.rest();
  await a.wait(350);
  a.set("p1", true);
  await a.wait(1100);
  a.set("p2", true);
  const lines = a.stage.querySelectorAll<HTMLElement>(`[data-transcript="${step.id}"] .tr-line`);
  for (const line of lines) {
    line.dataset.shown = "";
    await a.wait(55);
  }
  await a.wait(350);
  a.set("p3", true);
  if (step.id === "scenario") {
    await a.wait(900);
    await a.click("accept");
    a.set("p4", true);
    await a.wait(500);
  } else if (step.id === "experiment") {
    await a.wait(2000);
    a.set("p4", true);
    await a.wait(500);
  } else {
    await a.wait(900);
  }
  a.set("p5", true);
  await a.wait(2600);
}

/**
 * Plays the tour from `from`, then every step after it, round and round. Its poster is the
 * selected step finished, so a paused tour always shows the call and what it changed.
 */
export function tourDemo(from: () => number, onStep: (index: number) => void): Demo {
  return {
    async script(a) {
      for (let i = from(); i < TOUR.length; i++) {
        const step = TOUR[i];
        if (!step) return;
        onStep(i);
        await playStep(a, step);
      }
      onStep(-1);
    },
    poster(stage) {
      const step = TOUR[from()] ?? TOUR[0];
      if (step) showStep(stage, step.id, 5);
    },
  };
}
