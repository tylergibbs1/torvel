import {
  type ExperimentResult,
  Project,
  StudyDefinition,
  type StudyDefinitionInput,
} from "@torvel/contracts";
import { chain, exponential, PART, project, unbounded } from "@torvel/fixtures";
import { createInProcessExecutor, startStudy } from "../src/index.ts";

/** M/M/c: Poisson arrivals 3/min, exponential service of mean 1 min, `c` slots (Erlang C below). */
export const mmc = () =>
  Project.parse(
    project(
      "mmc-staffing",
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Arrivals",
            entityType: "part",
            interarrival: exponential(20),
          },
          { kind: "queue", id: "queue", name: "Queue", capacity: unbounded },
          {
            kind: "processor",
            id: "service",
            name: "Service",
            capacity: 4,
            processTime: exponential(60),
          },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "queue", "service", "exit"),
      },
      { horizon: { value: 8, unit: "h" }, warmup: { value: 1, unit: "h" } },
    ),
  );

export async function runStudy(input: StudyDefinitionInput, p = mmc()): Promise<ExperimentResult> {
  const started = startStudy({
    project: p,
    definition: StudyDefinition.parse(input),
    executor: createInProcessExecutor(),
  });
  if (!started.ok) throw new Error(JSON.stringify(started.issues));
  return started.job.result;
}
