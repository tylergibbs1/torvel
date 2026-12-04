import { Distribution, PositiveDuration } from "@torvel/contracts";
import { distributionTicks } from "@torvel/model";
import { z } from "zod";

const Id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/, "ids are lowercase letters, digits, - and _")
  .describe("Lowercase id.");
const Coord = z.number().finite().min(-100_000).max(100_000);
const PointSchema = z.tuple([Coord, Coord]).describe("[x, y] in metres.");
const Polygon = z.array(PointSchema).min(3).max(256).describe("Corners in order, metres.");
const Polyline = z.array(PointSchema).min(2).max(1024);

const AreaBase = { id: Id, polygon: Polygon };

/** Where walkers go. Every route leg names one of these. */
const PedArea = z.discriminatedUnion("kind", [
  z
    .object({ ...AreaBase, kind: z.literal("goal") })
    .strict()
    .describe("Walk until inside, then take the next leg."),
  z
    .object({ ...AreaBase, kind: z.literal("exit") })
    .strict()
    .describe("Walkers leave the model on reaching it; routes end here."),
  z
    .object({ ...AreaBase, kind: z.literal("wait"), dwell: Distribution })
    .strict()
    .describe("Walk in, stand for the dwell time, then go on."),
  z
    .object({
      ...AreaBase,
      kind: z.literal("service"),
      servers: z.array(PointSchema).min(1).max(64).describe("Where each server stands a walker."),
      queue: z
        .object({
          head: PointSchema.describe("First place in the line."),
          toward: PointSchema.describe("The line grows from head toward this point."),
          spacing: z.number().min(0.3).max(2).default(0.6).describe("Metres between places."),
        })
        .strict()
        .refine((q) => q.head[0] !== q.toward[0] || q.head[1] !== q.toward[1], {
          message: "toward must differ from head",
        }),
      serviceTime: Distribution,
    })
    .strict()
    .describe("A counter: one FIFO line feeding identical servers."),
]);
export type PedArea = z.infer<typeof PedArea>;

const Arrivals = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("rate"),
      perHour: z.number().positive().max(200_000),
      until: PositiveDuration.optional().describe("Stop creating walkers after this time."),
    })
    .strict()
    .describe("Poisson arrivals at a constant rate."),
  z
    .object({ kind: z.literal("batch"), count: z.number().int().positive().max(20_000) })
    .strict()
    .describe("This many walkers placed at time 0."),
]);

const PedSource = z
  .object({
    id: Id,
    polygon: Polygon.describe("Walkers appear at random free spots inside."),
    arrivals: Arrivals,
    route: z.array(Id).min(1).max(32).describe("Area ids in order; the last is an exit."),
    speed: z
      .object({
        mean: z.number().min(0.2).max(3).default(1.34),
        sd: z.number().min(0).max(1).default(0.26),
      })
      .strict()
      .default({ mean: 1.34, sd: 0.26 })
      .describe("Free walking speed, m/s: normal, clipped to mean ± 2 sd (Weidmann 1993)."),
  })
  .strict();

const PedCounter = z
  .object({ id: Id, from: PointSchema, to: PointSchema })
  .strict()
  .describe("A line that counts crossings: + from its left to its right (facing from→to).");

export const PedScenario = z
  .object({
    duration: PositiveDuration,
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
    stepMs: z.number().int().min(10).max(100).default(50).describe("Fixed step, ms."),
    walls: z.array(Polyline).max(10_000).default([]),
    areas: z.array(PedArea).min(1).max(256),
    sources: z.array(PedSource).min(1).max(64),
    counters: z.array(PedCounter).max(64).default([]),
    densityCell: z.number().min(0.25).max(10).default(1).describe("Density map cell, m."),
  })
  .strict()
  .superRefine((s, ctx) => {
    const areas = new Map(s.areas.map((a) => [a.id, a]));
    const ids = [...s.areas.map((a) => a.id), ...s.sources.map((x) => x.id)];
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    if (dup) ctx.addIssue({ code: "custom", message: `id ${dup} is used twice`, path: ["areas"] });
    s.areas.forEach((a, i) => {
      const d = a.kind === "wait" ? a.dwell : a.kind === "service" ? a.serviceTime : null;
      if (d && distributionTicks(d) === null)
        ctx.addIssue({
          code: "custom",
          message: "time too large to represent",
          path: ["areas", i],
        });
    });
    s.sources.forEach((src, i) => {
      src.route.forEach((leg, j) => {
        const area = areas.get(leg);
        if (!area)
          ctx.addIssue({
            code: "custom",
            message: `no area ${leg}`,
            path: ["sources", i, "route", j],
          });
        else if ((area.kind === "exit") !== (j === src.route.length - 1))
          ctx.addIssue({
            code: "custom",
            message: "a route ends at an exit area, and only there",
            path: ["sources", i, "route", j],
          });
      });
    });
  });
export type PedScenario = z.infer<typeof PedScenario>;
export type PedScenarioInput = z.input<typeof PedScenario>;
