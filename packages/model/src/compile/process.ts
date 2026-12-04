import type { AttributeAssignment, ObjectOfKind, QueueDiscipline } from "@torvel/contracts";
import {
  cumulativeWeights,
  type EngineAssignment,
  type EngineQueueDiscipline,
  type EngineRouterRule,
} from "@torvel/engine";
import { durationTicks } from "../ticks.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the process family (packages/contracts/src/objects/process.ts) to engine nodes.

const assignedValue = (
  v: AttributeAssignment["value"],
  where: string,
  cx: CompileContext,
): EngineAssignment["value"] => {
  switch (v.kind) {
    case "fixed":
      return v;
    case "choice":
      return {
        kind: "choice",
        values: v.options.map((x) => x.value),
        cumulative: cumulativeWeights(v.options.map((x) => x.weight)),
      };
    case "expression":
      return { kind: "expression", field: cx.expr(v.expr, where) };
  }
};

const discipline = (d: QueueDiscipline, cx: CompileContext): EngineQueueDiscipline =>
  typeof d === "string" ? { kind: d } : { kind: "priority", ...cx.priority(d) };

/** Listed pairs first; any other pair of different types takes `otherwise`. */
const setupMatrix = (
  rule: NonNullable<ObjectOfKind<"processor">["setup"]>,
  id: string,
  cx: CompileContext,
) =>
  cx.model.entityTypes.map((from, i) =>
    cx.model.entityTypes.map((to, j) => {
      const listed = rule.changeovers.find((c) => c.from === from.id && c.to === to.id);
      if (listed) return cx.dist(listed.time, `${id}.setup ${from.id}>${to.id}`);
      return i === j || rule.otherwise === undefined
        ? null
        : cx.dist(rule.otherwise, `${id}.setup.otherwise`);
    }),
  );

const routerRule = (o: ObjectOfKind<"router">, cx: CompileContext): EngineRouterRule => {
  const r = o.rule;
  switch (r.kind) {
    case "probability":
      return {
        kind: "probability",
        targets: r.branches.map((b) => cx.node(b.to)),
        cumulative: cumulativeWeights(r.branches.map((b) => b.weight)),
      };
    case "roundRobin":
      return { kind: "roundRobin", targets: r.to.map(cx.node) };
    case "shortestQueue":
      return { kind: "shortestQueue", targets: r.to.map(cx.node) };
    case "external":
      return { kind: "external", targets: r.to.map(cx.node) };
    case "condition":
      return {
        kind: "condition",
        cases: r.cases.map((c, i) => ({
          when: cx.expr(c.when, `${o.id}.rule.cases[${i}].when`),
          target: cx.node(c.to),
        })),
        defaultTarget: cx.node(r.default),
      };
    case "byAttribute":
      return {
        kind: "byAttribute",
        attributeIndexByType: cx.entityTypes.map((_, t) => cx.attrIndex(t, r.attribute)),
        cases: r.cases.map((c) => ({ equals: c.equals, target: cx.node(c.to) })),
        defaultTarget: cx.node(r.default),
      };
  }
};

export const PROCESS_COMPILERS: NodeCompilers<FamilyFlowObject<"process">> = {
  source: (o, cx) => {
    const t = cx.type(o.entityType);
    return {
      kind: "source",
      id: o.id,
      next: cx.next(o),
      entityType: t,
      interarrival: cx.dist(o.interarrival, `${o.id}.interarrival`),
      startAt: must(durationTicks(o.startAt), `${o.id}.startAt`),
      maxArrivals: o.maxArrivals ?? null,
      whenBlocked: o.whenBlocked,
      assign: o.assign.map((a, i) => ({
        attribute: must(cx.attrIndex(t, a.attribute), `${o.id} attribute ${a.attribute}`),
        value: assignedValue(a.value, `${o.id}.assign[${i}]`, cx),
      })),
    };
  },
  sink: (o) => ({ kind: "sink", id: o.id, disposition: o.disposition }),
  queue: (o, cx) => {
    const divert = o.timeout?.kind === "divert" ? o.timeout.to : null;
    const main = cx.graph.outputs.get(o.id)?.find((to) => to !== divert);
    return {
      kind: "queue",
      id: o.id,
      next: cx.node(must(main, `${o.id} has no output`)),
      capacity: cx.cap(o.capacity),
      discipline: discipline(o.discipline, cx),
      whenFull: o.whenFull,
      timeout:
        o.timeout === undefined
          ? null
          : {
              after: cx.dist(o.timeout.after, `${o.id}.timeout.after`),
              divert: divert === null ? null : cx.node(divert),
            },
    };
  },
  delay: (o, cx) => ({
    kind: "delay",
    id: o.id,
    next: cx.next(o),
    duration: cx.timing(o.duration, `${o.id}.duration`),
    capacity: cx.cap(o.capacity),
  }),
  processor: (o, cx) => ({
    kind: "processor",
    id: o.id,
    next: cx.next(o),
    slots: o.capacity,
    processTime: cx.timing(o.processTime, `${o.id}.processTime`),
    resources: o.resources.map((r) => ({ pool: cx.pool(r.pool), quantity: r.quantity })),
    schedule: cx.schedule(o.schedule),
    downtime: o.downtime
      ? {
          timeBetweenFailures: cx.dist(o.downtime.timeBetweenFailures, `${o.id}.tbf`),
          timeToRepair: cx.dist(o.downtime.timeToRepair, `${o.id}.ttr`),
          clock: o.downtime.clock,
          preemption: o.downtime.preemption,
        }
      : null,
    maintenance: o.maintenance
      ? {
          timeBetweenFailures: {
            kind: "constant",
            ticks: must(durationTicks(o.maintenance.every), `${o.id}.maintenance.every`),
          },
          timeToRepair: cx.dist(o.maintenance.duration, `${o.id}.maintenance.duration`),
          clock: o.maintenance.clock,
          preemption: "none",
        }
      : null,
    setup: o.setup === undefined ? null : setupMatrix(o.setup, o.id, cx),
    releaseOn: o.releaseOn,
    resourcePriority: o.resourcePriority === undefined ? null : cx.priority(o.resourcePriority),
  }),
  router: (o, cx) => ({ kind: "router", id: o.id, rule: routerRule(o, cx) }),
  gate: (o, cx) => ({
    kind: "gate",
    id: o.id,
    next: cx.next(o),
    control:
      o.control.kind === "schedule"
        ? { kind: "schedule", schedule: must(cx.schedule(o.control.schedule), o.id) }
        : {
            kind: "takt",
            interval: must(durationTicks(o.control.interval), `${o.id}.control.interval`),
            count: o.control.count,
          },
  }),
  batch: (o, cx) => ({
    kind: "batch",
    id: o.id,
    next: cx.next(o),
    size: o.size,
    outputType: cx.type(o.outputEntityType),
  }),
  split: (o, cx) => ({
    kind: "split",
    id: o.id,
    next: cx.next(o),
    count: o.count,
    outputType: cx.type(o.outputEntityType),
  }),
  match: (o, cx) => {
    const [first, second] = o.entityTypes;
    const types = [
      cx.type(must(first, `${o.id} first type`)),
      cx.type(must(second, `${o.id} second type`)),
    ] as const;
    const key = o.key;
    return {
      kind: "match",
      id: o.id,
      next: cx.next(o),
      types,
      keys:
        key === undefined
          ? null
          : [
              must(cx.attrIndex(types[0], key), `${o.id} key ${key}`),
              must(cx.attrIndex(types[1], key), `${o.id} key ${key}`),
            ],
      capacity: cx.cap(o.capacity),
    };
  },
  assemble: (o, cx) => ({
    kind: "assemble",
    id: o.id,
    next: cx.next(o),
    parts: o.parts.map((p) => ({ type: cx.type(p.entityType), quantity: p.quantity })),
    outputType: cx.type(o.outputEntityType),
  }),
  unbatch: (o, cx) => ({ kind: "unbatch", id: o.id, next: cx.next(o) }),
  assign: (o, cx) => ({
    kind: "assign",
    id: o.id,
    next: cx.next(o),
    assign: o.assign.map((a, i) => ({
      attributeIndexByType: cx.entityTypes.map((_, t) => cx.attrIndex(t, a.attribute)),
      value: assignedValue(a.value, `${o.id}.assign[${i}]`, cx),
    })),
  }),
  measureStart: (o, cx) => ({ kind: "measureStart", id: o.id, next: cx.next(o) }),
  measureEnd: (o, cx) => ({
    kind: "measureEnd",
    id: o.id,
    next: cx.next(o),
    starts: o.starts.map(cx.node),
  }),
};
