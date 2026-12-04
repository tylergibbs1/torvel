import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { loadSample, SAMPLE_NAMES } from "../src/index.ts";

/**
 * The samples' headline numbers at fixed seeds. They move only when the engine's results move:
 * a changed default (queue discipline, tie-break, warm-up convention, seed derivation) or a
 * changed algorithm. Updating this snapshot needs a `Test change:` line in the pull request
 * saying why the numbers changed; a changed default also needs PROJECT_RESULT_DEFAULTS
 * (packages/persistence/src/migrations.ts) so saved projects keep their old results.
 */
const round = (x: number | null | undefined) =>
  x === null || x === undefined ? null : Number(x.toPrecision(6));

describe.each(SAMPLE_NAMES)("golden run of %s", (name) => {
  it("keeps its headline KPIs", async () => {
    const { project } = loadSample(name);
    const planned = planRun(project, {
      settings: {
        ...project.runSettings,
        replications: 2,
        seedPolicy: { kind: "sequential", baseSeed: 7 },
      },
    });
    if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
    const kpis = executeRun(planned.plan).outcomes.map((o) => {
      if (o.status !== "completed") throw new Error(`replication ${o.status}`);
      const s = o.result.system;
      return {
        seed: o.result.seed,
        arrivals: s.arrivals,
        completions: s.completions,
        scrapped: s.scrapped,
        throughputPerHour: round(s.throughputPerHour),
        meanWip: round(s.wip.mean),
        meanQueueWaitSeconds: round(s.queueWait?.mean),
      };
    });
    await expect(`${JSON.stringify(kpis, null, 2)}\n`).toMatchFileSnapshot(`./golden/${name}.json`);
  });
});
