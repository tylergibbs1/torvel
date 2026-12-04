import type { Act, Demo } from "./stage.ts";

const FLAGS = ["placed", "running", "blocked", "util", "propose", "accepted", "drag"] as const;
type Flag = (typeof FLAGS)[number];

/** Sets exactly the given flags on the stage and clears the rest. */
function only(stage: HTMLElement, on: readonly Flag[]) {
  for (const f of FLAGS) stage.toggleAttribute(`data-${f}`, on.includes(f));
}

function strip(stage: HTMLElement, clock: string, tput: string, wip: string) {
  const v = (name: string) => stage.querySelector<HTMLElement>(`[data-v="${name}"]`);
  const set = (name: string, text: string) => {
    const el = v(name);
    if (el) el.textContent = text;
  };
  set("clock", clock);
  set("tput", tput);
  set("wip", wip);
  set("buf", wip === "0" ? "0" : "10");
}

/** Ticks the run clock from `h` hours for `ms`, at a few hundred model seconds per frame. */
async function tick(a: Act, h: number, ms: number) {
  const el = a.stage.querySelector<HTMLElement>(`[data-v="clock"]`);
  const steps = Math.round(ms / 80);
  for (let i = 0; i < steps; i++) {
    const s = Math.round(h * 3600 + i * 157);
    const hh = String(Math.floor(s / 3600)).padStart(2, "0");
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    if (el) el.textContent = `${hh}:${mm}:${ss}`;
    await a.wait(80);
  }
}

/** The poster: the bottleneck lit and the agent's change waiting (HeroStage renders the same). */
function poster(stage: HTMLElement) {
  only(stage, ["placed", "running", "blocked", "util", "propose"]);
  stage.dataset.view = "process";
  strip(stage, "06:41:12", "10.7", "24");
}

/**
 * One loop, about 17 s, starting from the poster: accept the change, read the verdict, go back
 * to Process, build the line, run it, colour by utilization, and the agent proposes the change
 * again.
 */
async function script(a: Act) {
  poster(a.stage);
  await a.wait(1400);

  await a.click("accept");
  a.set("accepted", true);
  await a.wait(1700);

  a.set("view", "results");
  a.rest();
  await a.wait(3600);

  await a.click("tab-process");
  only(a.stage, []);
  a.set("view", "process");
  strip(a.stage, "00:00:00", "0.0", "0");
  await a.wait(700);

  if (a.has("palette-service")) {
    await a.move("palette-service");
    a.set("drag", true);
    await a.move("slot");
    a.set("drag", false);
  } else {
    await a.move("slot");
  }
  a.set("placed", true);
  await a.wait(800);

  await a.click("run");
  a.set("running", true);
  const counting = Promise.all([
    a.count("tput", 0, 10.7, 2600),
    a.count("wip", 0, 24, 3200, 0),
    a.count("buf", 0, 10, 1300, 0),
    tick(a, 0, 3200),
  ]);
  await a.wait(1300);
  a.set("blocked", true);
  await counting;

  await a.click("colour");
  a.set("util", true);
  a.rest();
  await a.wait(1500);
  a.set("propose", true);
  await a.wait(1600);
}

export const heroDemo: Demo = { script, poster };
