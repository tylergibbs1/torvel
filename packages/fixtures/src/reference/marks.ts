import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

type ModelInput = NonNullable<ProjectInput["model"]>;
type ObjectInput = NonNullable<ModelInput["objects"]>[number];

const GRADED: ModelInput["entityTypes"] = [
  {
    id: "part",
    name: "Part",
    attributes: {
      weight: { type: "number", default: 0 },
      grade: { type: "number", default: 0 },
    },
  },
];

const source = (id: string, weight: number, start: number, max?: number): ObjectInput => ({
  kind: "source",
  id,
  name: id,
  entityType: "part",
  interarrival: constant(2),
  startAt: seconds(start),
  ...(max === undefined ? {} : { maxArrivals: max }),
  assign: [{ attribute: "weight", value: { kind: "fixed", value: weight } }],
});

/**
 * Light parts (weight 5) at 0, 2, ..., 8 s and heavy ones (weight 15) at 1,
 * 3, ..., 9 s pass an Assign that sets grade 1, then a router: grade 0 goes to
 * Reject (so a part the Assign missed would show there), weight above 10 to
 * Heavy, the rest to Light. Five each reach Heavy and Light, none Reject.
 */
export const assignThenCondition: ReferenceFixture = {
  id: "assign-then-condition",
  title: "An Assign sets attributes before the router after it decides",
  kind: "deterministic",
  project: project(
    "assign then condition",
    {
      entityTypes: GRADED,
      objects: [
        source("light_in", 5, 0),
        source("heavy_in", 15, 1),
        {
          kind: "assign",
          id: "tag",
          name: "Tag",
          assign: [{ attribute: "grade", value: { kind: "fixed", value: 1 } }],
        },
        {
          kind: "router",
          id: "sort",
          name: "Sort",
          rule: {
            kind: "condition",
            cases: [
              { when: { attribute: "grade", op: "=", value: 0 }, to: "reject" },
              { when: { attribute: "weight", op: ">", value: 10 }, to: "heavy" },
            ],
            default: "light",
          },
        },
        { kind: "sink", id: "reject", name: "Reject" },
        { kind: "sink", id: "heavy", name: "Heavy" },
        { kind: "sink", id: "light", name: "Light" },
      ],
      connections: [
        ...chain("light_in", "tag", "sort", "light"),
        { id: "c_heavy_in_tag", from: "heavy_in", to: "tag" },
        { id: "c_sort_heavy", from: "sort", to: "heavy" },
        { id: "c_sort_reject", from: "sort", to: "reject" },
      ],
    },
    { horizon: seconds(10) },
  ),
  expected: {
    completions: 10,
    objects: {
      tag: { entered: 10 },
      reject: { entered: 0 },
      heavy: { entered: 5 },
      light: { entered: 5 },
    },
  },
};

/**
 * Five parts, every 2 s from 0, are stamped at a Measure start, then wait for
 * a 3 s station and pass a Measure end. The station takes them at 0, 3, 6, 9
 * and 12 s and lets them go at 3, 6, 9, 12 and 15 s: measured 3, 4, 5, 6 and
 * 7 s, mean 5 s.
 */
export const measureStartToEnd: ReferenceFixture = {
  id: "measure-start-to-end",
  title: "A Measure end records the time since the Measure start",
  kind: "deterministic",
  project: project(
    "measure start to end",
    {
      entityTypes: GRADED,
      objects: [
        source("src", 0, 0, 5),
        { kind: "measureStart", id: "mark", name: "Mark" },
        { kind: "queue", id: "q", name: "Queue", capacity: unbounded },
        { kind: "processor", id: "p", name: "Station", processTime: constant(3) },
        { kind: "measureEnd", id: "tally", name: "Tally", starts: ["mark"] },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "mark", "q", "p", "tally", "exit"),
    },
    { horizon: seconds(20) },
  ),
  expected: {
    completions: 5,
    objects: { tally: { entered: 5, meanMeasuredSeconds: 5 } },
  },
};
